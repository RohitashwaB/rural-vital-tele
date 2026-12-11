#!/usr/bin/env python3
"""fake_phone.py — Stage 3 L2/L3 phone/laptop bridge over BLE.

Scans for "RVT-Edge" (service 0xFFE0), reads 0xFFE1/0xFFE4/0xFFE6, writes a
manual override to 0xFFE5, optionally forwards a signed CBOR encounter to the
backend /api/v1/sync/push, and sends an ACK (0x01 -> 0xFFEE) back to the ESP32.

SKIPPED when no BLE adapter or RVT-Edge device is present.
"""
import argparse
import asyncio
import base64
import hashlib
import json
import struct
import sys
import uuid

try:
    from bleak import BleakScanner, BleakClient
    HAVE_BLEAK = True
except Exception:  # bleak not installed or no bluez adapter
    HAVE_BLEAK = False

try:
    import cbor2
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives import hashes, serialization
    HAVE_CRYPTO = True
except Exception:
    HAVE_CRYPTO = False

try:
    import requests
    HAVE_REQUESTS = True
except Exception:
    HAVE_REQUESTS = False

SVC = "0000ffe0-0000-1000-8000-00805f9b34fb"
CHR_DEVICE_INFO = "0000ffe1-0000-1000-8000-00805f9b34fb"
CHR_TIME_SYNC = "0000ffe2-0000-1000-8000-00805f9b34fb"
CHR_LIVE_VITALS = "0000ffe4-0000-1000-8000-00805f9b34fb"
CHR_MANUAL_INPUTS = "0000ffe5-0000-1000-8000-00805f9b34fb"
CHR_TRIAGE_RESULT = "0000ffe6-0000-1000-8000-00805f9b34fb"
CHR_SELF_TEST = "0000ffee-0000-1000-8000-00805f9b34fb"
BASE = "http://localhost:4000/api/v1"

PATIENT_ID = "11111111-1111-4111-4111-111111111111"
FACILITY_ID = "0926ebe6-6949-42bc-a893-7899ec09e794"
CHW_USER_ID = "92c581b5-027f-44dd-9d1c-970dde9c994b"
RULESET_ID = "f4d990ae-53ca-4f18-9779-773dad0dd35c"


def der_to_raw(der: bytes) -> bytes:
    i = 2
    assert der[i] == 0x02
    i += 1
    r = der[i + 1:i + 1 + der[i]]
    i += 1 + der[i]
    assert der[i] == 0x02
    i += 1
    s = der[i + 1:i + 1 + der[i]]

    def pad(b: bytes) -> bytes:
        b = b.lstrip(b"\x00")
        if b and b[0] & 0x80:
            b = b"\x00" + b
        return b.rjust(32, b"\x00")[-32:]

    return pad(r) + pad(s)


def canonical_cbor(payload):
    def sort_recursive(o):
        if isinstance(o, dict):
            return {k: sort_recursive(v) for k, v in sorted(o.items())}
        if isinstance(o, list):
            return [sort_recursive(v) for v in o]
        return o
    return cbor2.dumps(sort_recursive(payload))


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--addr", help="BLE MAC address of RVT-Edge (skips scan)")
    ap.add_argument("--manual", nargs=9, type=int,
                    metavar=("SBP", "DBP", "HR", "SPO2", "TEMP_X10", "RR", "ACVPU", "O2", "GLUCOSE"),
                    help="manual override values")
    ap.add_argument("--push", action="store_true", help="forward signed CBOR to backend")
    ap.add_argument("--ack", action="store_true", help="send ACK to ESP32 (write 0xFFEE)")
    args = ap.parse_args()

    if not HAVE_BLEAK:
        print("fake_phone: SKIPPED (bleak unavailable)")
        return 0

    device = await BleakScanner.find_device_by_filter(
        lambda d, adv: (d.name or "") == "RVT-Edge", timeout=10.0)
    if device is None:
        if args.addr:
            from bleak import BLEDevice
            device = BLEDevice(args.addr, args.addr)
        else:
            print("fake_phone: SKIPPED (no RVT-Edge BLE device found)")
            return 0

    print(f"fake_phone: connecting to {device.address}")
    async with BleakClient(device) as client:
        print(f"fake_phone: connected={client.is_connected}")
        for uuid_, name in [(CHR_DEVICE_INFO, "0xFFE1 DeviceInfo"),
                            (CHR_LIVE_VITALS, "0xFFE4 LiveVitals"),
                            (CHR_TRIAGE_RESULT, "0xFFE6 TriageResult")]:
            try:
                val = await client.read_gatt_char(uuid_)
                print(f"fake_phone: read {name}: {len(val)} bytes {val[:16].hex()}")
            except Exception as exc:
                print(f"fake_phone: read {name} failed: {exc}")

    if args.manual:
        sbp, dbp, hr, spo2, temp_x10, rr, acvpu, o2, glucose = args.manual
        # news2_total/triage_tier are computed by the device from these values.
        buf = struct.pack("<bBBhhbb4x", rr, o2, acvpu, sbp, dbp, 0, 0)
        async with BleakClient(device) as client:
            await client.write_gatt_char(CHR_MANUAL_INPUTS, buf, response=True)
            print(f"fake_phone: wrote manual override to 0xFFE5: sbp={sbp} dbp={dbp} "
                  f"hr={hr} spo2={spo2} temp_x10={temp_x10} rr={rr} acvpu={acvpu} o2={o2}")

    if args.push and HAVE_CRYPTO and HAVE_REQUESTS:
        priv = ec.generate_private_key(ec.SECP256R1())
        vitals = {"spo2_pct": 98, "heart_rate_bpm": 72, "body_temp_c": 36.8,
                  "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80}
        payload = {
            "encounter_id": str(uuid.uuid4()), "patient_id": PATIENT_ID,
            "card_id": None, "device_id": str(uuid.uuid4()),
            "facility_id": FACILITY_ID, "chw_user_id": CHW_USER_ID,
            "ruleset_id": RULESET_ID, "recorded_at_rtc": "2026-12-11T10:54:00Z",
            "vitals": {**vitals, "bp_source": "BLE_GATT_0x1810",
                       "signal_quality_idx": 85, "measured_at": "2026-12-11T10:54:00Z"},
            "news2_inputs": {"respiratory_rate_bpm": 16, "supplemental_oxygen": False,
                             "consciousness_acvpu": "ALERT"},
            "news2_total_score": 0, "triage_tier": "GREEN",
            "notes": "fake_phone smoke",
        }
        raw = canonical_cbor(payload)
        sig_raw = der_to_raw(priv.sign(hashlib.sha256(raw).digest(), ec.ECDSA(hashes.SHA256())))
        item = {
            "encounter_id": payload["encounter_id"], "device_id": payload["device_id"],
            "cbor_payload_b64": base64.b64encode(raw).decode(),
            "payload_sha256_hex": hashlib.sha256(raw).hexdigest(),
            "ecdsa_sig_raw_hex": sig_raw.hex(),
            "recorded_at_rtc": payload["recorded_at_rtc"], "ruleset_id": RULESET_ID,
        }
        try:
            r = requests.post(f"{BASE}/sync/push", json={"encounters": [item]}, timeout=20)
            print(f"fake_phone: push HTTP {r.status_code} {r.text[:200]}")
        except Exception as exc:
            print(f"fake_phone: push failed: {exc}")

    if args.ack:
        async with BleakClient(device) as client:
            await client.write_gatt_char(CHR_SELF_TEST, bytes([0x01]), response=True)
            print("fake_phone: ACK written to 0xFFEE")

    print("fake_phone: DONE")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
