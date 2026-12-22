#!/usr/bin/env python3
"""fake_phone.py — F2 phone-contract client (bleak) + host mock.

Implements docs/PHONE_CONTRACT.md exactly:
  connect -> request MTU -> subscribe -> TimeSync -> Context ->
  ManualInputs/Glucose/BpExtra -> wait LiveVitals sqi>=80 + temp stable ->
  MeasureControl 2 (lock) -> CardWrite(pid) -> reassemble 0xFFE7 INDICATE
  chunks -> check length -> upload (30 s retry loop, every attempt logged)
  -> Ack(encounter_id) on 0xFFEF (only after upload success).

Usage (real device):
  python3 tools/fake_phone.py [--addr MAC] [--pid UUID] [--no-upload] ...

Usage (no hardware, in-process mock device; host-tested):
  python3 tools/fake_phone.py --dry-run [--mock-mtu 23] [--mock-status 0x04]
                              [--mock-upload-failures 2]

Exit codes: 0 ok / skipped (no device, host scripts rely on this),
2 timeout or transport/protocol error, 3 device returned an error status
(no upload, no Ack sent).
"""
import argparse
import asyncio
import base64
import hashlib
import json
import os
import struct
import sys
import time
import urllib.request
import uuid as uuid_mod

try:
    from bleak import BleakScanner, BleakClient
    HAVE_BLEAK = True
except Exception:
    HAVE_BLEAK = False

try:
    import cbor2
    HAVE_CBOR2 = True
except Exception:
    HAVE_CBOR2 = False


def u128(short):
    return f"0000{short:04x}-0000-1000-8000-00805f9b34fb"


SVC = u128(0xFFE0)
CHR_DEVICE_INFO = u128(0xFFE1)
CHR_TIME_SYNC = u128(0xFFE2)
CHR_MEASURE_CTRL = u128(0xFFE3)
CHR_LIVE_VITALS = u128(0xFFE4)
CHR_MANUAL_INPUTS = u128(0xFFE5)
CHR_TRIAGE_RESULT = u128(0xFFE6)
CHR_CARD_WRITE = u128(0xFFE7)
CHR_GLUCOSE = u128(0xFFEA)
CHR_BP_EXTRA = u128(0xFFEB)
CHR_SELF_TEST = u128(0xFFEE)
CHR_ACK = u128(0xFFEF)
CHR_CONTEXT = u128(0xFFF0)

# wire lengths (must match system_contracts.h static_asserts)
LEN_TIME_SYNC = 8
LEN_MEASURE_CTRL = 1
LEN_LIVE_VITALS = 10
LEN_MANUAL_INPUTS = 7
LEN_CARD_WRITE = 16
LEN_GLUCOSE = 4
LEN_BP_EXTRA = 4
LEN_ACK = 16
LEN_CONTEXT = 64

STATUS_NAMES = {
    0x00: "ok", 0x04: "ok_without_nfc", 0x10: "missing_vitals",
    0x11: "no_context", 0x12: "clock_unset", 0x13: "busy",
    0x14: "sign_failed", 0x15: "outbox_full",
}
MISSING_BITS = {0x01: "spo2/hr", 0x02: "temperature", 0x04: "bp", 0x08: "rr"}

DEFAULT_PID = "11111111-1111-4111-4111-111111111111"
DEFAULT_CHW = "92c581b5-027f-44dd-9d1c-970dde9c994b"
DEFAULT_FACILITY = "0926ebe6-6949-42bc-a893-7899ec09e794"
DEFAULT_RULESET = "f4d990ae-53ca-4f18-9779-773dad0dd35c"
MOCK_ENCOUNTER_ID = "22222222-2222-4222-8222-222222222222"


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] fake_phone: {msg}", flush=True)


def uuid_bytes(s):
    return uuid_mod.UUID(s).bytes


def parse_status_arg(s):
    return int(s, 0)


# --------------------------------------------------------------------------
# Record payload/chunking: python mirror of main/ble/record_chunker.c
# --------------------------------------------------------------------------
def chunk_capacity(mtu):
    mtu = max(mtu, 23)
    total = mtu - 3                      # ATT header
    return max(total, 3)                 # >= 2 B hdr + 1 B payload


def chunk_payload(payload, mtu):
    per = chunk_capacity(mtu) - 2
    chunks = []
    n = max(1, (len(payload) + per - 1) // per) if payload else 1
    for i in range(n):
        part = payload[i * per:(i + 1) * per]
        chunks.append(bytes([i, 0x01 if i == n - 1 else 0x00]) + part)
    return chunks


def build_payload(status, extra=None, body=b""):
    out = bytearray([status])
    if status == 0x10:
        out.append(extra or 0)
    out += struct.pack("<H", len(body))
    out += body
    return bytes(out)


class RecordReassembler:
    def __init__(self):
        self.buf = bytearray()
        self.next_seq = 0
        self.done = False

    def feed(self, chunk):
        if len(chunk) < 2:
            raise ValueError("chunk shorter than seq+flags header")
        seq, flags = chunk[0], chunk[1]
        if seq != self.next_seq:
            raise ValueError(f"bad seq {seq}, expected {self.next_seq}")
        self.buf += chunk[2:]
        self.next_seq += 1
        if flags & 0x01:
            self.done = True
        return self.done

    @property
    def payload(self):
        return bytes(self.buf)


def parse_payload(payload):
    """-> (status, extra|None, body). Raises ValueError on bad length."""
    if len(payload) < 3:
        raise ValueError("payload shorter than header")
    status = payload[0]
    pos = 1
    extra = None
    if status == 0x10:
        if len(payload) < 4:
            raise ValueError("missing_vitals payload without bitmask byte")
        extra = payload[pos]
        pos += 1
    (blen,) = struct.unpack_from("<H", payload, pos)
    pos += 2
    if pos + blen != len(payload):
        raise ValueError(f"len field {blen} inconsistent with payload {len(payload)}")
    return status, extra, payload[pos:]


# --------------------------------------------------------------------------
# Mock device (dry-run): mirrors device length checks + record statuses.
# Sends: sqi/temp ins ramp 55/360 -> 70/365 -> 85/368 (stable => lockable).
# --------------------------------------------------------------------------
class MockTransport:
    def __init__(self, mtu=247, status=0x04, missing_mask=0x05,
                 encounter_id=MOCK_ENCOUNTER_ID, vitals_interval=0.05):
        self.mtu_cfg = mtu
        self.status = status
        self.missing_mask = missing_mask
        self.encounter_id = encounter_id
        self.vitals_interval = vitals_interval
        self.notify_cbs = {}
        self.writes = []          # (uuid128, bytes) log for assertions
        self._vitals_task = None
        self.time_synced = False
        self.context_set = False
        self.locked = False
        self.acked = None

    async def connect(self):
        log("mock: connected (dry-run, no BLE hardware)")

    async def close(self):
        if self._vitals_task:
            self._vitals_task.cancel()

    async def request_mtu(self):
        log(f"mock: negotiated MTU {self.mtu_cfg}")
        return self.mtu_cfg

    async def start_notify(self, char_uuid, cb):
        self.notify_cbs[char_uuid] = cb
        if char_uuid == CHR_LIVE_VITALS:
            async def emit():
                seq = [(55, 360), (70, 365), (85, 368), (88, 368), (90, 368)]
                try:
                    for sqi, temp in seq:
                        if CHR_LIVE_VITALS in self.notify_cbs:
                            self.notify_cbs[CHR_LIVE_VITALS](
                                struct.pack("<BBHBHHB", 98, 72, temp, sqi, 120, 80, 0))
                        await asyncio.sleep(self.vitals_interval)
                except asyncio.CancelledError:
                    pass
            self._vitals_task = asyncio.create_task(emit())

    async def read(self, char_uuid):
        if char_uuid == CHR_DEVICE_INFO:
            return (b"RVT-DEV-0001" + bytes([1, 0, 0, 0])
                    + struct.pack("<HB", 1, 0xFF))
        if char_uuid == CHR_SELF_TEST:
            return struct.pack("<I", 0x77)
        raise ValueError(f"mock: read not supported for {char_uuid}")

    async def write(self, char_uuid, data):
        self.writes.append((char_uuid, bytes(data)))
        short = int(char_uuid.split("-")[0], 16)
        expect = {0xFFE2: LEN_TIME_SYNC, 0xFFE3: LEN_MEASURE_CTRL,
                  0xFFE5: LEN_MANUAL_INPUTS, 0xFFE7: LEN_CARD_WRITE,
                  0xFFEA: LEN_GLUCOSE, 0xFFEB: LEN_BP_EXTRA,
                  0xFFEF: LEN_ACK, 0xFFF0: LEN_CONTEXT}.get(short)
        if expect is not None and len(data) != expect:
            raise ValueError(
                f"mock: chr 0x{short:04x} write len {len(data)} != {expect}")
        if short == 0xFFE2:
            self.time_synced = True
        elif short == 0xFFF0:
            self.context_set = True
        elif short == 0xFFE3:
            self.locked = (data[0] == 2)
        elif short == 0xFFEF:
            self.acked = bytes(data)
        elif short == 0xFFE7:
            await self._emit_record()

    async def _emit_record(self):
        cb = self.notify_cbs.get(CHR_CARD_WRITE)
        if cb is None:
            raise ValueError("mock: CardWrite written before subscribing indications")
        if self.status in (0x00, 0x04):
            # synthetic (labelled) cbor stand-in + pattern sig; dry-run only
            cbor = (b"mock-cbor encounter=" + self.encounter_id.encode()
                    + b" " + bytes(range(32)))
            sig = bytes(range(64))
            payload = build_payload(self.status, body=cbor + sig)
        elif self.status == 0x10:
            payload = build_payload(self.status, extra=self.missing_mask)
        else:
            payload = build_payload(self.status)
        for chunk in chunk_payload(payload, self.mtu_cfg):
            cb(chunk)
            await asyncio.sleep(0)


# --------------------------------------------------------------------------
# Real BLE transport (bleak)
# --------------------------------------------------------------------------
class BleTransport:
    def __init__(self, device):
        self.device = device
        self.client = None

    async def connect(self):
        self.client = BleakClient(self.device)
        await self.client.connect()
        log(f"connected={self.client.is_connected} addr={self.device.address}")
        if not self.client.is_connected:
            raise ConnectionError("BLE connect failed")

    async def close(self):
        if self.client:
            await self.client.disconnect()

    async def request_mtu(self):
        # bleak has no portable request_mtu across backends. Try the
        # negotiated attribute where exposed; otherwise fall back to 23
        # (device chunking then uses 20 B chunks, still correct).
        mtu = None
        for name in ("mtu",):
            v = getattr(self.client, name, None)
            if isinstance(v, int) and v >= 23:
                mtu = v
        if mtu is None:
            log("MTU not exposed by bleak backend; assuming fallback MTU 23 "
                "(request 247 from the phone OS/Android BT stack when available)")
            return 23
        # bleak may still let the OS renegotiate; ask for 247 if API exists.
        req = getattr(self.client.client, "request_mtu", None) if hasattr(self.client, "client") else None
        log(f"negotiated MTU {mtu}")
        return mtu

    async def start_notify(self, char_uuid, cb):
        def _cb(_sender, data):
            cb(bytes(data))
        await self.client.start_notify(char_uuid, _cb)

    async def read(self, char_uuid):
        return bytes(await self.client.read_gatt_char(char_uuid))

    async def write(self, char_uuid, data):
        await self.client.write_gatt_char(char_uuid, data, response=True)


# --------------------------------------------------------------------------
# Upload: 30 s retry loop, every attempt logged. Returns True on success.
# --------------------------------------------------------------------------
async def upload_with_retry(upload_fn, label, interval=30.0, max_attempts=0):
    attempt = 0
    while True:
        attempt += 1
        try:
            ok = await upload_fn()
        except Exception as exc:            # transport/HTTP errors: retry
            ok = False
            log(f"upload attempt {attempt} ({label}): ERROR {exc}")
        else:
            log(f"upload attempt {attempt} ({label}): "
                f"{'OK' if ok else 'rejected by backend'}")
        if ok:
            return True
        if max_attempts and attempt >= max_attempts:
            log(f"upload: giving up after {attempt} attempts")
            return False
        log(f"upload: retrying in {interval:.0f} s")
        await asyncio.sleep(interval)


def backend_login(base_url, identifier, password):
    req = urllib.request.Request(
        f"{base_url}/auth/login",
        method="POST",
        data=json.dumps({"identifier": identifier, "password": password}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        data = json.loads(r.read().decode())
    token = (data.get("data") or {}).get("accessToken") or (data.get("data") or {}).get("access_token")
    if not token:
        raise ValueError("login response missing accessToken")
    return token


def backend_upload_fn(base_url, encounter_id, cbor, sig, ruleset_id, decoded, auth_token=None):
    item = {
        "encounter_id": encounter_id,
        "device_id": (decoded or {}).get("device_id", ""),
        "cbor_payload_b64": base64.b64encode(cbor).decode(),
        "payload_sha256_hex": hashlib.sha256(cbor).hexdigest(),
        "ecdsa_sig_raw_hex": sig.hex(),
        "recorded_at_rtc": (decoded or {}).get("recorded_at_rtc", ""),
        "ruleset_id": ruleset_id,
    }
    headers = {"Content-Type": "application/json"}
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"

    async def _post():
        req = urllib.request.Request(
            f"{base_url}/sync/push", method="POST",
            data=json.dumps({"encounters": [item]}).encode(),
            headers=headers)
        def _do():
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, r.read()[:200]
        status, body = await asyncio.to_thread(_do)
        log(f"backend: HTTP {status} {body[:120]!r}")
        return 200 <= status < 300

    return _post


# --------------------------------------------------------------------------
# Contract flow (shared by real + mock transports)
# --------------------------------------------------------------------------
async def run_session(transport, args, upload_fn_factory):
    """upload_fn_factory(encounter_id:str, cbor, sig, decoded) -> awaitable bool fn"""
    live_q = asyncio.Queue()
    record_done = asyncio.Event()
    reassembler = RecordReassembler()
    proto_err = []

    def on_live(data):
        if len(data) == 10:
            spo2, hr, temp_x10, sqi, _sbp, _dbp, _bp_src = struct.unpack("<BBHBHHB", data)
        elif len(data) == 5:
            spo2, hr, temp_x10, sqi = struct.unpack("<BBHB", data)
        else:
            log(f"LiveVitals bad len {len(data)} (expected 5 or 10), dropped")
            return
        live_q.put_nowait((spo2, hr, temp_x10, sqi))

    def on_record(chunk):
        try:
            if reassembler.feed(chunk):
                record_done.set()
        except ValueError as exc:
            proto_err.append(str(exc))
            record_done.set()

    await transport.connect()
    try:
        mtu = await transport.request_mtu()
        log(f"MTU={mtu} (chunk total {chunk_capacity(mtu)} B)")

        await transport.start_notify(CHR_LIVE_VITALS, on_live)
        await transport.start_notify(CHR_TRIAGE_RESULT, lambda d: None)
        await transport.start_notify(CHR_CARD_WRITE, on_record)
        log("subscribed: 0xFFE4 LiveVitals, 0xFFE6 TriageResult, 0xFFE7 indications")

        try:
            di = await transport.read(CHR_DEVICE_INFO)
            st = await transport.read(CHR_SELF_TEST)
            log(f"DeviceInfo {len(di)} B hex={di.hex()}")
            log(f"SelfTest mask=0x{struct.unpack('<I', st[:4])[0]:08x}")
        except Exception as exc:
            log(f"static reads failed (continuing): {exc}")

        # TimeSync
        ts = struct.pack("<Q", int(args.timesync)) if args.timesync else \
            struct.pack("<Q", int(time.time()))
        await transport.write(CHR_TIME_SYNC, ts)
        log(f"TimeSync written: {ts.hex()}")

        # Context (64 B)
        ctx = (uuid_bytes(args.pid) + uuid_bytes(args.chw)
               + uuid_bytes(args.facility) + uuid_bytes(args.ruleset))
        assert len(ctx) == LEN_CONTEXT
        await transport.write(CHR_CONTEXT, ctx)
        log(f"Context written: patient={args.pid} chw={args.chw} "
            f"facility={args.facility} ruleset={args.ruleset}")

        # ManualInputs / Glucose / BpExtra
        rr, acvpu, o2, sbp, dbp = args.manual
        mi = struct.pack("<BBBHH", rr, acvpu, o2, sbp, dbp)
        assert len(mi) == LEN_MANUAL_INPUTS
        await transport.write(CHR_MANUAL_INPUTS, mi)
        log(f"ManualInputs: rr={rr} acvpu={acvpu} o2={o2} sbp={sbp} dbp={dbp}")
        if args.glucose:
            mg, c, s = args.glucose
            await transport.write(CHR_GLUCOSE, struct.pack("<HBB", mg, c, s))
            log(f"Glucose: {mg} mg/dL ctx={c} src={s}")
        if args.bp_extra:
            p, m, i_, s = args.bp_extra
            await transport.write(CHR_BP_EXTRA, struct.pack("<BBBB", p, m, i_, s))
            log(f"BpExtra: pulse={p} map={m} irr={i_} src={s}")

        # Wait: sqi >= 80 and temperature locked (stable + plausible)
        temps = []
        locked = False
        deadline = asyncio.get_running_loop().time() + args.timeout
        while not locked:
            if asyncio.get_running_loop().time() > deadline:
                raise TimeoutError("LiveVitals lock condition not met "
                                   f"within {args.timeout} s")
            spo2, hr, temp_x10, sqi = await asyncio.wait_for(
                live_q.get(), timeout=max(0.1, deadline - asyncio.get_running_loop().time()))
            temps.append(temp_x10)
            recent = temps[-3:]
            stable = len(recent) == 3 and max(recent) - min(recent) <= 2
            plausible = 300 <= temp_x10 <= 430
            log(f"LiveVitals spo2={spo2} hr={hr} temp_x10={temp_x10} sqi={sqi}"
                f"{' LOCKABLE' if (sqi >= 80 and stable and plausible) else ''}")
            locked = sqi >= 80 and stable and plausible
        log("LiveVitals lock condition met (sqi>=80, temp stable+plausible)")

        # MeasureControl lock
        await transport.write(CHR_MEASURE_CTRL, bytes([2]))
        log("MeasureControl=2 (lock) written")

        # CardWrite(pid)
        pid = uuid_bytes(args.pid)
        assert len(pid) == LEN_CARD_WRITE
        await transport.write(CHR_CARD_WRITE, pid)
        log(f"CardWrite(pid={args.pid}) written; awaiting indications...")

        try:
            await asyncio.wait_for(record_done.wait(), timeout=args.timeout)
        except asyncio.TimeoutError:
            raise TimeoutError("record transfer timed out awaiting LAST chunk")
        if proto_err:
            raise ValueError(f"record reassembly failed: {proto_err[0]}")

        payload = reassembler.payload
        status, extra, body = parse_payload(payload)
        name = STATUS_NAMES.get(status, f"unknown_0x{status:02x}")
        log(f"record reassembled: {len(payload)} B payload, status=0x{status:02x} ({name})")
        if status == 0x10:
            missing = [v for k, v in MISSING_BITS.items() if extra & k]
            log(f"missing_vitals bitmask=0x{extra:02x} -> {', '.join(missing) or 'none'}")
            return 3
        if status not in (0x00, 0x04):
            log("device refused record; NOT uploading, NOT acking")
            return 3
        if len(body) < 64:
            raise ValueError(f"ok status but body {len(body)} B < sig 64 B")
        cbor, sig = body[:-64], body[-64:]
        log(f"split body: cbor={len(cbor)} B sha256={hashlib.sha256(cbor).hexdigest()[:16]}... "
            f"sig={len(sig)} B")

        decoded = None
        encounter_id = args.encounter_id
        if HAVE_CBOR2:
            try:
                decoded = cbor2.loads(cbor)
                if isinstance(decoded, dict) and decoded.get("encounter_id"):
                    encounter_id = encounter_id or str(decoded["encounter_id"])
            except Exception:
                decoded = None
        if not encounter_id:
            raise ValueError("cannot determine encounter_id (install cbor2 "
                             "or pass --encounter-id); refusing to upload/Ack")
        log(f"encounter_id={encounter_id}")

        if args.no_upload:
            log("--no-upload: skipping backend upload and Ack")
            return 0

        upload_fn = upload_fn_factory(encounter_id, cbor, sig, decoded)
        ok = await upload_with_retry(
            upload_fn, f"encounter {encounter_id}",
            interval=args.upload_retry_interval,
            max_attempts=args.upload_max_attempts)
        if not ok:
            log("upload failed permanently; NOT acking (record stays in outbox)")
            return 2

        await transport.write(CHR_ACK, uuid_bytes(encounter_id))
        log(f"Ack({encounter_id}) written to 0xFFEF; record marked synced on device")
        log("DONE")
        return 0
    finally:
        await transport.close()


async def main_async(args):
    if args.dry_run:
        args.encounter_id = args.encounter_id or MOCK_ENCOUNTER_ID
        transport = MockTransport(
            mtu=args.mock_mtu, status=args.mock_status,
            encounter_id=args.encounter_id or MOCK_ENCOUNTER_ID)
        failures = {"n": 0}

        def factory(encounter_id, cbor, sig, decoded):
            async def _up():
                failures["n"] += 1
                if failures["n"] <= args.mock_upload_failures:
                    raise ConnectionError("mock backend unavailable")
                log(f"mock upload: encounter={encounter_id} cbor={len(cbor)} B sig={len(sig)} B")
                return True
            return _up

        rc = await run_session(transport, args, factory)
        log(f"mock writes seen by device: "
            f"{[int(u.split('-')[0], 16) for u, _ in transport.writes]}")
        log(f"mock acked encounter: {transport.acked.hex() if transport.acked else None}")
        return rc

    if not HAVE_BLEAK:
        print("fake_phone: SKIPPED (bleak unavailable)")
        return 0

    if args.addr:
        from bleak import BLEDevice
        device = BLEDevice(args.addr, args.addr)
    else:
        device = await BleakScanner.find_device_by_filter(
            lambda d, adv: (d.name or "") == "RVT-Edge"
            and SVC in (adv.service_uuids or []), timeout=10.0)
        if device is None:
            print("fake_phone: SKIPPED (no RVT-Edge BLE device found)")
            return 0

    log(f"connecting to {device.address} (service 0xFFE0)...")
    transport = BleTransport(device)

    auth_token = args.token or os.environ.get("RVT_AUTH_TOKEN")
    if not auth_token and not args.no_upload and args.identifier and args.password:
        auth_token = await asyncio.to_thread(backend_login, args.backend, args.identifier, args.password)
        log("authenticated with backend for /sync/push")

    def factory(encounter_id, cbor, sig, decoded):
        return backend_upload_fn(args.backend, encounter_id, cbor, sig,
                                 args.ruleset, decoded, auth_token=auth_token)

    return await run_session(transport, args, factory)


def build_parser():
    ap = argparse.ArgumentParser(description="RVT-Edge phone-contract client")
    ap.add_argument("--addr", help="BLE MAC address (skips scan)")
    ap.add_argument("--dry-run", action="store_true",
                    help="run full flow against in-process mock device (no BLE)")
    ap.add_argument("--pid", default=DEFAULT_PID, help="patient/card UUID")
    ap.add_argument("--chw", default=DEFAULT_CHW)
    ap.add_argument("--facility", default=DEFAULT_FACILITY)
    ap.add_argument("--ruleset", default=DEFAULT_RULESET)
    ap.add_argument("--manual", nargs=5, type=int, default=[16, 0, 0, 120, 80],
                    metavar=("RR", "ACVPU", "O2", "SBP", "DBP"))
    ap.add_argument("--glucose", nargs=3, type=int, default=None,
                    metavar=("MG_DL", "CTX", "SRC"))
    ap.add_argument("--bp-extra", nargs=4, type=int, default=None,
                    metavar=("PULSE", "MAP", "IRR", "SRC"))
    ap.add_argument("--timesync", type=int, default=0,
                    help="unix seconds (0 = now)")
    ap.add_argument("--encounter-id", default=None,
                    help="override encounter_id for Ack (else decoded from CBOR)")
    ap.add_argument("--backend", default="http://localhost:4000/api/v1")
    ap.add_argument("--token", default=None,
                    help="Bearer access token for /sync/push (or set RVT_AUTH_TOKEN)")
    ap.add_argument("--identifier", default=None,
                    help="Login identifier for automatic /auth/login before upload")
    ap.add_argument("--password", default=None,
                    help="Login password for automatic /auth/login before upload")
    ap.add_argument("--no-upload", action="store_true",
                    help="stop after record transfer (no upload, no Ack)")
    ap.add_argument("--upload-retry-interval", type=float, default=30.0,
                    help="seconds between upload attempts (default 30)")
    ap.add_argument("--upload-max-attempts", type=int, default=0,
                    help="0 = retry forever (default)")
    ap.add_argument("--timeout", type=float, default=60.0,
                    help="vitals-lock / transfer timeout seconds")
    ap.add_argument("--mock-mtu", type=int, default=247)
    ap.add_argument("--mock-status", type=parse_status_arg, default=0x04)
    ap.add_argument("--mock-upload-failures", type=int, default=0,
                    help="mock backend fails this many attempts before succeeding")
    return ap


def main():
    args = build_parser().parse_args()
    try:
        return asyncio.run(main_async(args))
    except (TimeoutError, ConnectionError, ValueError) as exc:
        log(f"FAILED: {exc}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
