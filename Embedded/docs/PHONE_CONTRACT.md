# Phone Contract — RVT-Edge BLE GATT (F2)

Contract between the ESP32 edge device ("RVT-Edge") and the Android phone app.
This document is authoritative for the phone side. Example byte dumps in
§6 are **produced by running the host encoder** (`tools/host_encoder.c`,
built against the real wire structs in `main/include/system_contracts.h`
and the real chunker in `main/ble/record_chunker.c`) — never hand-typed.
Reproduce with:

```
gcc -std=c11 -Wall -Wextra -DRVT_NATIVE_HOST=1 -Imain -Imain/include -Iinclude \
    tools/host_encoder.c main/ble/record_chunker.c -o /tmp/host_encoder
/tmp/host_encoder
```

Status labels: items verified only on the host are marked **host-tested**;
nothing in this contract has been verified against a physical phone/board
pair yet (**untested on board**).

## 1. Device identity and advertising

- Advertised name: `RVT-Edge` (set via `ble_svc_gap_device_name_set`).
- Advertised service UUID: `0xFFE0` (complete 16-bit UUID list).
- The device advertises only after the NimBLE host has synced, and
  re-advertises with the same parameters after any disconnect, failed
  connection, or advertising completion.
- On connect the device requests ATT MTU 247 and a 7.5–15 ms connection
  interval (units of 1.25 ms: min 6, max 12, latency 0, supervision
  timeout 1000 ms). **The phone should also request MTU 247** (Android:
  `requestMtu(247)`), since the negotiated MTU is the minimum of the two
  requests — and it determines record chunk sizes (§4).

## 2. UUIDs

16-bit UUIDs and their 128-bit Bluetooth-base forms
(`0000XXXX-0000-1000-8000-00805F9B34FB`):

| Role | 16-bit | 128-bit |
|---|---|---|
| Service | 0xFFE0 | 0000ffe0-0000-1000-8000-00805f9b34fb |
| DeviceInfo | 0xFFE1 | 0000ffe1-0000-1000-8000-00805f9b34fb |
| TimeSync | 0xFFE2 | 0000ffe2-0000-1000-8000-00805f9b34fb |
| MeasureControl | 0xFFE3 | 0000ffe3-0000-1000-8000-00805f9b34fb |
| LiveVitals | 0xFFE4 | 0000ffe4-0000-1000-8000-00805f9b34fb |
| ManualInputs | 0xFFE5 | 0000ffe5-0000-1000-8000-00805f9b34fb |
| TriageResult | 0xFFE6 | 0000ffe6-0000-1000-8000-00805f9b34fb |
| CardWrite | 0xFFE7 | 0000ffe7-0000-1000-8000-00805f9b34fb |
| RulesWrite | 0xFFE8 | 0000ffe8-0000-1000-8000-00805f9b34fb |
| EcgStream | 0xFFE9 | 0000ffe9-0000-1000-8000-00805f9b34fb |
| Glucose | 0xFFEA | 0000ffea-0000-1000-8000-00805f9b34fb |
| BpExtra | 0xFFEB | 0000ffeb-0000-1000-8000-00805f9b34fb |
| EcgStatus | 0xFFEC | 0000ffec-0000-1000-8000-00805f9b34fb |
| AuxAlerts | 0xFFED | 0000ffed-0000-1000-8000-00805f9b34fb |
| SelfTest | 0xFFEE | 0000ffee-0000-1000-8000-00805f9b34fb |
| Ack | 0xFFEF | 0000ffef-0000-1000-8000-00805f9b34fb |
| Context | 0xFFF0 | 0000fff0-0000-1000-8000-00805f9b34fb |

## 3. Characteristics and byte layouts

All multi-byte integers are **little-endian**. Every write must be
**exactly** the length below or the device returns an ATT error
(`BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN`) and the handler is not called.
Writes are forwarded to the device handler only when length-valid.

| UUID | Properties | Layout (in order) | Len |
|---|---|---|---|
| 0xFFE1 DeviceInfo | READ | `dev_id[12]`, `fw_ver[4]` (major,minor,patch,reserved), `rules_v u16 LE`, `batt u8` (0xFF = unknown) | 19 |
| 0xFFE2 TimeSync | WRITE | `unix_utc u64 LE` (seconds since epoch) | 8 |
| 0xFFE3 MeasureControl | WRITE | `cmd u8`: 1=start, 2=lock snapshot, 0=reset. Other values are logged and ignored by the handler (the write itself is length-valid). | 1 |
| 0xFFE4 LiveVitals | NOTIFY | `spo2 u8` (%), `hr u8` (bpm), `temp_x10 u16 LE` (°C×10), `sqi u8` (0–100). **No BP in this characteristic.** | 5 |
| 0xFFE5 ManualInputs | WRITE | `rr u8`, `acvpu u8`, `o2 u8` (supplemental O2 0/1), `sbp u16 LE`, `dbp u16 LE` | 7 |
| 0xFFE6 TriageResult | NOTIFY, READ | `score u8`, `tier u8` ASCII `'G'`/`'Y'`/`'R'`, `triggers u16 LE` | 4 |
| 0xFFE7 CardWrite | WRITE, INDICATE | Write: `pid[16]` (patient UUID raw bytes; becomes `patient_id`). Indicate: record chunks, §4. | 16 / var |
| 0xFFE8 RulesWrite | WRITE | Legacy handling, unchanged (not part of the F2 flow). | — |
| 0xFFE9 EcgStream | NOTIFY | `seq u16 LE`, `samples int16[20] LE` — shell only until F4. | 42 |
| 0xFFEA Glucose | WRITE | `mg_dl u16 LE`, `ctx u8` (0 fasting, 1 pre-meal, 2 post-meal, 3 random), `src u8` (0 manual, 1 BLE meter, 2 UART) | 4 |
| 0xFFEB BpExtra | WRITE | `pulse u8`, `map u8`, `irr u8` (irregular heartbeat 0/1), `src u8` (0 manual, 1 bridge, 2 native) | 4 |
| 0xFFEC EcgStatus | READ, NOTIFY | `leads_off u8`, `ecg_hr u8`, `rhythm u8` (0 regular, 1 irregular, 2 noisy), `ecg_sqi u8` | 4 |
| 0xFFED AuxAlerts | READ, NOTIFY | `alerts u16 LE` bitmask | 2 |
| 0xFFEE SelfTest | READ | `bitmask u32 LE`: bit0 RTC, bit1 MAX30102, bit2 DS18B20, bit3 AD8232 leads OK, bit4 ECDSA key ready, bit5 context set, bit6 time synced, bit7 NFC present | 4 |
| 0xFFEF Ack | WRITE | `encounter_id[16]` (raw UUID bytes of the uploaded encounter) → marks the record synced and deletes it from the device outbox | 16 |
| 0xFFF0 Context | WRITE | `patient_id[16]`, `chw_user_id[16]`, `facility_id[16]`, `ruleset_id[16]` (raw UUID bytes each) | 64 |

Notes:

- 0xFFEE is **read-only** SelfTest. It is *not* an ACK sink; ACKs go to
  0xFFEF only.
- UUIDs on the wire are the 16 raw bytes in canonical byte order
  (the order produced by parsing the hyphenated string left-to-right,
  hex pair by pair — e.g. `11111111-1111-4111-4111-111111111111` →
  `11 11 11 11 11 11 41 11 41 11 11 11 11 11 11 11`).
- Glucose (0xFFEA) and BpExtra (0xFFEB) are stored and logged by the
  device; they are not part of the signed CBOR record (no backend field
  exists for them yet). ManualInputs BP (0xFFE5) *is* recorded
  (`bp_source=MANUAL_CUFF_ENTRY`).
- ACVPU enum (`0xFFE5.acvpu`): 0=ALERT, 1=VOICE, 2=PAIN, 3=UNRESPONSIVE
  (verify against firmware enum before shipping UI labels).

## 4. Record transfer on 0xFFE7

1. Phone writes `pid[16]` to 0xFFE7 (WRITE). The pid becomes the
   encounter `patient_id`.
2. Device replies by **INDICATE** on the same characteristic, in chunks:

   ```
   chunk   = [seq u8][flags u8][payload bytes]   flags bit0 (0x01) = last
   payload = [status u8][extra?][len u16 LE][body]
   body    = cbor || sig(64)        (only for ok statuses; len = body bytes)
   ```

   `extra` is present **only** for status `0x10` (1-byte missing-vitals
   bitmask, see §5). For error statuses `len = 0` and there is no body.
3. Chunk size: total chunk length = negotiated MTU − 3 (ATT header),
   including the 2-byte `[seq][flags]` header. Fallback before MTU
   negotiation: MTU 23 → 20-byte chunks. `seq` starts at 0 and increments
   by 1 per chunk; reassemble payload bytes in seq order until a chunk
   with the LAST flag arrives. Indications are confirmed one at a time —
   the device sends the next chunk only after the phone confirms the
   previous one (standard ATT indication flow; nothing to do app-side
   beyond enabling indications).
4. Only one transfer is in flight at a time (one more may queue). A
   CardWrite issued while a transfer is active is answered with status
   `0x13` (busy) when a TX slot is free; if both slots are occupied the
   busy reply itself is dropped and logged on the device — so **wait for
   the previous transfer to finish (LAST flag or timeout) before writing
   CardWrite again**, and retry after a timeout.
5. After reassembly: check `len` — the payload must be exactly
   `header + len` bytes (reassembler-validated device-side; on the phone,
   verify `payload.size == headerSize + len` and, for ok statuses,
   `len >= 64` with the last 64 bytes = signature). Then split body into
   `cbor = body[0 .. len-64)` and `sig = body[len-64 .. len)`, upload
   `cbor`+`sig` to the backend, and only on upload success write the
   encounter's `encounter_id` (from the decoded CBOR) to 0xFFEF Ack.

### Status codes (payload byte 0)

| Code | Name | Body | Meaning / phone action |
|---|---|---|---|
| 0x00 | ok | cbor‖sig | Record signed **and NFC written**. Upload, then Ack. |
| 0x04 | ok_without_nfc | cbor‖sig | Record signed, **no NFC** (the NFC-dud hardware always returns this). Upload, then Ack. |
| 0x10 | missing_vitals | none; next byte = bitmask | Refused: vitals incomplete. Bitmask: 0x01 SpO2/HR (or sqi=0), 0x02 temperature, 0x04 BP, 0x08 respiratory rate. Fix inputs, re-lock, retry. |
| 0x11 | no_context | none | Context (0xFFF0) not set. Write Context, retry. |
| 0x12 | clock_unset | none | TimeSync (0xFFE2) not received and no RTC base. Write TimeSync, retry. |
| 0x13 | busy | none | A transfer is already in progress. Wait and retry. |
| 0x14 | sign_failed | none | ECDSA signing failed on device. Retry; if persistent, device fault. |
| 0x15 | outbox_full | none | Device outbox (50 records) full. Upload/Ack pending records first. |

## 5. Session sequence (the flow the phone must follow)

```
connect -> request MTU 247 -> subscribe (LiveVitals NOTIFY,
           TriageResult NOTIFY, CardWrite INDICATE, optionally
           EcgStatus/AuxAlerts NOTIFY)
        -> TimeSync (0xFFE2)
        -> Context (0xFFF0, 64 B)
        -> ManualInputs (0xFFE5) / Glucose (0xFFEA) / BpExtra (0xFFEB)
           [as applicable to this encounter]
        -> wait for LiveVitals with sqi >= 80 AND temperature locked
           (temp_x10 plausible 300..430 and stable across consecutive
           notifications; the device's own stability gate is internal —
           the phone-side rule is sqi >= 80 plus a stable, plausible temp)
        -> MeasureControl 2 (lock snapshot, 0xFFE3)
        -> CardWrite(pid) (0xFFE7)
        -> reassemble INDICATE chunks (§4)
        -> check length / split cbor‖sig
        -> upload cbor+sig to backend (retry every 30 s until success;
           log every attempt)
        -> Ack(encounter_id) (0xFFEF)   [only after upload success]
```

- Never Ack a record that has not been accepted by the backend: Ack
  deletes it from the device outbox permanently.
- If the upload fails, keep the record on the phone and retry the upload
  (30 s retry loop); do **not** write CardWrite again for the same
  encounter (that would create a new encounter_id on the device).
- `MeasureControl 0` (reset) clears the lock and pending phone inputs.

## 6. Example byte dumps (host-encoder output, verbatim)

Generated by `tools/host_encoder.c` (see header). All values are the
fixed examples documented in that file; the 0xFFE7 payload uses
**synthetic pattern bytes** for cbor/sig (labelled in the encoder),
not a real signed encounter.

```
0xFFE1 DeviceInfo len=19 hex=5256542d4445562d30303031010000000100ff
0xFFE2 TimeSync len=8 hex=245b3a6900000000
0xFFE3 MeasureControl(lock) len=1 hex=02
0xFFE4 LiveVitals len=5 hex=6248700155
0xFFE5 ManualInputs len=7 hex=10000078005000
0xFFE6 TriageResult len=4 hex=03590500
0xFFE7 CardWrite(pid) len=16 hex=11111111111141114111111111111111
0xFFE9 EcgStream len=42 hex=07004afcaefc12fd76fddafd3efea2fe06ff6affceff32009600fa005e01c20126028a02ee025203b603
0xFFEA Glucose len=4 hex=5f000300
0xFFEB BpExtra len=4 hex=485d0000
0xFFEC EcgStatus len=4 hex=00480058
0xFFED AuxAlerts len=2 hex=0400
0xFFEE SelfTest len=4 hex=77000000
0xFFEF Ack len=16 hex=22222222222242228222222222222222
0xFFF0 Context len=64 hex=1111111111114111411111111111111192939495969798999a9b9c9d9e9fa0a1000102030405060708090a0b0c0d0e0ff0f1f2f3f4f5f6f7f8f9fafbfcfdfeff
0xFFE7 payload(status=0x04) len=91 hex=045800a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f
0xFFE7 chunks mtu=23 chunks=6
  chunk seq=0 flags=0x00  len=20 hex=0000045800a0a1a2a3a4a5a6a7a8a9aaabacadae
  chunk seq=1 flags=0x00  len=20 hex=0100afb0b1b2b3b4b5b6b7000102030405060708
  chunk seq=2 flags=0x00  len=20 hex=0200090a0b0c0d0e0f101112131415161718191a
  chunk seq=3 flags=0x00  len=20 hex=03001b1c1d1e1f202122232425262728292a2b2c
  chunk seq=4 flags=0x00  len=20 hex=04002d2e2f303132333435363738393a3b3c3d3e
  chunk seq=5 flags=0x01  len=3 hex=05013f
0xFFE7 chunks mtu=247 chunks=1
  chunk seq=0 flags=0x01  len=93 hex=0001045800a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f
0xFFE7 payload(status=0x10,missing=0x05) len=4 hex=10050000
0xFFE7 chunks mtu=23 chunks=1
  chunk seq=0 flags=0x01  len=6 hex=000110050000
0xFFE7 payload(status=0x11) len=3 hex=110000
```

Reading the LiveVitals example `62 48 70 01 55`: spo2=0x62=98,
hr=0x48=72, temp_x10=0x0170=368 (36.8 °C), sqi=0x55=85.

## 7. Reference implementation

`tools/fake_phone.py` (bleak) implements this contract exactly, including
the 30 s upload retry loop and a `--dry-run` mode that runs the full flow
against an in-process mock device (no BLE hardware needed). Its mock
chunker mirrors `main/ble/record_chunker.c`.
