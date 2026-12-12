# EMBEDDED_NEEDS_FROM_MOBILE.md — what the ESP32 firmware requires from the Android app (MobileApp/)

Audience: Android (MobileApp/) developers. This is the mobile-side checklist
for operating the Rural Vital Tele edge device end-to-end with the current
firmware. It is derived from the firmware sources
(`main/ble/gatt_triage_service.c`, `main/ble/record_chunker.h`,
`main/include/system_contracts.h`, `main/app_main.c`,
`main/crypto/ecdsa_signer.c`) and `docs/PROVISIONING.md`.
`docs/PHONE_CONTRACT.md` remains the byte-level contract; this file is the
operational summary of what the phone must do.

Note on sources: `KILO_FIX_PROMPTS.md` (F1–F3) was **not present anywhere in
the workspace** at the time this document was written, so F3 mobile-side
items could not be cross-checked against it. Everything below is verified
against firmware code or `docs/PROVISIONING.md`; §5 flags the one place
where that matters.

## 1. BLE discovery & connection

The firmware (NimBLE, `gatt_triage_service.c`):

- Advertises the complete name **`RVT-Edge`** and the complete 16-bit
  service UUID list **`0xFFE0`** (`adv_start`), connectable
  (undirected, general-discoverable), advertising interval 100–150 ms.
  Advertising starts only after the host has synced, and the device
  re-advertises with the same parameters after every disconnect, failed
  connection, or advertising completion — so the phone may simply
  reconnect whenever the device reappears.
- On connect the device sets preferred ATT MTU **247**
  (`ble_att_set_preferred_mtu(REC_TARGET_MTU)`) and requests a
  **7.5–15 ms** connection interval (1.25 ms units 6–12, latency 0,
  supervision timeout 1000 ms).

The phone must:

- Scan for name `RVT-Edge` / service `0xFFE0`; connect (GATT over LE).
- **Request MTU 247** (Android `requestMtu(247)`). The negotiated MTU is
  the minimum of both sides' requests and determines 0xFFE7 chunk sizes
  (§3). Before negotiation the firmware assumes MTU 23 (20-byte chunks);
  chunking is correct at any MTU, just slower.
- Discover the primary service and subscribe (enable CCCD) to:
  - **Indications on 0xFFE7** (CardWrite record transfer — §3),
  - **Notifications on 0xFFE4** (LiveVitals), **0xFFE6** (TriageResult),
    **0xFFEC** (EcgStatus), **0xFFED** (AuxAlerts).
  (0xFFE9 EcgStream is NOTIFY-only and is a shell until a later firmware
  stage; the phone does not need it for the F2 flow.)

128-bit Bluetooth-base forms: replace `0xFFE0`…`0xFFF0` in
`0000XXXX-0000-1000-8000-00805F9B34FB` (e.g. service
`0000ffe0-0000-1000-8000-00805f9b34fb`, CardWrite
`0000ffe7-0000-1000-8000-00805f9b34fb`, Ack
`0000ffef-0000-1000-8000-00805f9b34fb`, Context
`0000fff0-0000-1000-8000-00805f9b34fb`).

## 2. Mandatory pre-capture writes

All multi-byte integers are **little-endian**. Every write must be
**exactly** the specified length: the GATT layer returns an ATT error
(`INVALID_ATTR_VALUE_LEN`) and does not call the handler otherwise.
UUID fields are the **16 raw bytes** obtained by parsing the hyphenated
UUID string left-to-right, hex pair by hex pair (no dashes, no byte swap).
Required order per session: connect → MTU → subscribe → TimeSync →
Context → ManualInputs/Glucose/BpExtra → capture (§3).

### 2.1 TimeSync — 0xFFE2 (WRITE, 8 B)

| Offset | Size | Field |
|---|---|---|
| 0 | 8 | `unix_utc` — `uint64_t` little-endian, seconds since epoch |

Effect (firmware): rebases the device UTC clock and leaves the `UNSET`
state (`g_time_synced = true`; also set at boot if the DS3231 RTC reads).
Until this is done (or an RTC base exists), CardWrite is refused with
status `0x12` clock_unset.

### 2.2 Context — 0xFFF0 (WRITE, 64 B)

| Offset | Size | Field |
|---|---|---|
| 0 | 16 | `patient_id[16]` (raw UUID bytes) |
| 16 | 16 | `chw_user_id[16]` |
| 32 | 16 | `facility_id[16]` |
| 48 | 16 | `ruleset_id[16]` |

Effect: persisted to NVS (`rvt_prov/*`) and used verbatim as the encounter
context. These values must satisfy backend validation
(`docs/PROVISIONING.md` §1): `facility_id` must equal the enrolled
device's `assigned_facility_id` and the submitting CHW account's facility;
`chw_user_id` must equal `assigned_chw_id` (if set) and the submitting
account's `userId`; `ruleset_id` must be the currently active ruleset;
`patient_id` must exist. Until all four keys are written, CardWrite is
refused with status `0x11` no_context.

### 2.3 ManualInputs — 0xFFE5 (WRITE, 7 B)

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | `rr` u8 (breaths/min) |
| 1 | 1 | `acvpu` u8 (**RVT_ACVPU_* enum**: 0 ALERT, 1 VOICE, 2 PAIN, 3 UNRESPONSIVE) |
| 2 | 1 | `o2` u8 (supplemental oxygen 0/1) |
| 3 | 2 | `sbp` u16 LE (mmHg) |
| 5 | 2 | `dbp` u16 LE (mmHg) |

These are the vitals the ESP32 sensors do not measure; they are applied to
the locked snapshot at lock/CardWrite time (BP recorded with
`bp_source=MANUAL_CUFF_ENTRY`). A missing RR also trips the
missing-vitals mask (§3).

### 2.4 Optional inputs

- **Glucose — 0xFFEA (WRITE, 4 B):** `mg_dl u16 LE`, `ctx u8`
  (0 fasting, 1 pre-meal, 2 post-meal, 3 random), `src u8`
  (0 manual, 1 BLE meter, 2 UART).
- **BpExtra — 0xFFEB (WRITE, 4 B):** `pulse u8`, `map u8`, `irr u8`
  (irregular heartbeat 0/1), `src u8` (0 manual, 1 bridge, 2 native).

Both are stored and logged by the device but are **not** part of the
signed CBOR record (no backend field exists for them yet). Send them when
collected; do not expect them in the uploaded payload.

## 3. Capture & record-transfer handshake

1. **Wait for sensor readiness on 0xFFE4 LiveVitals** (NOTIFY, 5 B:
   `spo2 u8`, `hr u8`, `temp_x10 u16 LE`, `sqi u8` — no BP in this
   characteristic): `sqi >= 80` **and** temperature locked. The device
   internally locks temperature only after a stability window; the agreed
   phone-side rule (PHONE_CONTRACT.md) is `sqi >= 80` plus a plausible
   (300–430 °C×10), stable temperature across consecutive notifications.
2. **Lock:** write **`0x02`** (1 B) to **0xFFE3 MeasureControl**
   (`1`=start, `2`=lock snapshot, `0`=reset). The lock snapshots the last
   vitals and applies pending ManualInputs.
3. **Request the record:** write **`patient_id[16]`** to **0xFFE7
   CardWrite**. The written pid becomes the encounter `patient_id`
   (and is persisted, replacing the Context patient for the encounter).
4. **Reassemble 0xFFE7 Indications.** The device replies (one confirmed
   indication at a time) in chunks:

   ```
   chunk   = [seq u8][flags u8 (bit0 = last)][payload bytes]
   payload = [status u8][extra?][len u16 LE][body]
   body    = cbor || sig[64]        (ok statuses only; len = body bytes)
   ```

   Chunk total size = negotiated MTU − 3 (20 B fallback at MTU 23);
   `seq` starts at 0. Verify the reassembled length:
   `payload.size == header + len`, and for ok statuses `len >= 64`
   (last 64 bytes = signature). `extra` (1 B bitmask) is present **only**
   for status `0x10`.
5. **Handle error statuses** (payload byte 0; no upload, no Ack — fix the
   cause and retry the capture):

   | Code | Name | Phone action |
   |---|---|---|
   | 0x00 | ok (NFC written) | Upload → Ack (§4) |
   | 0x04 | ok_without_nfc | Upload → Ack (§4). The current NFC-dud hardware always returns this. |
   | 0x10 | missing_vitals | Next byte is a bitmask: 0x01 SpO2/HR (or sqi=0), 0x02 temperature, 0x04 BP, 0x08 RR. Collect the missing inputs, re-lock, retry. |
   | 0x11 | no_context | Write Context (§2.2), retry. |
   | 0x12 | clock_unset | Write TimeSync (§2.1), retry. |
   | 0x13 | busy | A transfer is in flight; wait for its LAST chunk/timeout, then retry. (If both device TX slots are busy the busy reply itself may be dropped — retrying CardWrite again is the recovery path.) |
   | 0x14 | sign_failed | Device signing failed; retry, persistent failure = device fault. |
   | 0x15 | outbox_full | Device outbox (50 records) full; upload/Ack pending records first (§4). |

   Only one transfer runs at a time (one more may queue). Do not write
   CardWrite again for an encounter whose transfer/upload is still
   pending — that would mint a new `encounter_id` on the device.

## 4. Cloud sync & outbox acknowledgment

### 4.1 Device key enrollment (one-time, before first push)

- The firmware generates a P-256 private scalar once (first boot, stored
  in NVS `rvt_keys/priv_key`) and signs with real ES256
  (`rvt_ecdsa_sign`: SHA-256 + PSA ECDSA, raw `r‖s` 64-byte signature).
- The corresponding **SPKI PEM public key**
  (`-----BEGIN PUBLIC KEY-----`, from `rvt_ecdsa_device_pubkey_pem`) must
  be enrolled with the backend: **`POST /api/v1/devices`** with
  `hardware_serial`, `assigned_facility_id`, optional `assigned_chw_id`,
  `public_key_pem`, `firmware_version` (ADMIN token;
  `docs/PROVISIONING.md` §3). The server assigns `device_id` — the client
  cannot choose it. Verification of pushed encounters is against this
  enrolled PEM, which is what makes `/.well-known/jwks.json` resolve the
  device `kid` backend-side.
- ⚠️ **How the phone obtains the PEM / device_id today:** the firmware
  exposes the PEM **only over the serial CLI** (`pubkey` command) and
  `device_id` provisioning is likewise CLI (`provision <device_id>
  <hardware_serial>`); neither is readable over BLE (0xFFE1 DeviceInfo
  carries only the first 12 bytes of `device_id`). Enrollment therefore
  still requires the out-of-band CLI step in PROVISIONING.md until a BLE
  read path for the PEM/`device_id` is added. The phone must use the
  server-assigned `device_id` from enrollment — never a locally invented
  one (all-zero/unprovisioned devices are rejected as unknown).

### 4.2 Upload (opaque bytes, 30 s retry)

- Split the reassembled body into `cbor = body[0 .. len-64)` and
  `sig = body[len-64 .. len)`; send `ecdsa_sig_raw_hex` as the
  **128-char lowercase hex** of `sig[64]`, with the CBOR **base64-encoded
  byte-for-byte unchanged** (`cbor_payload_b64`), plus `encounter_id`,
  `device_id`, `payload_sha256_hex`, `recorded_at_rtc`, `ruleset_id` —
  **`POST /api/v1/sync/push`**.
- **Never alter or re-encode the CBOR bytes**: any changed byte
  invalidates the ES256 signature. (Known pre-existing gap, PROVISIONING.md
  §5: the firmware encoder currently emits UUIDs as 16-byte bstr while the
  backend schema expects UUID strings, so pushes may be rejected
  `INVALID_PAYLOAD` at schema validation until the encoder emits text
  UUIDs — the phone must still forward the signed bytes unchanged and must
  not "fix" them locally.)
- Retry offline with a **30 s retry loop**, logging every attempt; keep
  the record on the phone until the backend confirms. Do not re-request
  the record from the device for a retry (see §3).

### 4.3 Ack — 0xFFEF (WRITE, 16 B)

Only after backend **`ACCEPTED`/`DUPLICATE`** confirmation for that
encounter, write the record's **`encounter_id[16]`** (raw UUID bytes,
taken from the decoded CBOR) to **0xFFEF Ack**. The firmware then marks
the record synced in its NVS outbox (50-record ring) and it will not be
re-offered. Acking early permanently deletes unsent data — never Ack on
notification delivery or upload attempt alone. (0xFFEE is read-only
SelfTest and must not be used as an ACK sink.)

## 5. Implementation status (firmware side)

**Already implemented in firmware (F1)** — see `docs/PROVISIONING.md`:
real ES256 signing over the CBOR with a persistent NVS P-256 key
(`ecdsa_signer.c`), SPKI PEM export (`rvt_ecdsa_device_pubkey_pem`),
server-assigned `device_id` provisioning, encounter context in NVS
(`rvt_prov/*`), fresh UUIDv4 `encounter_id` per encounter, and the
50-record NVS outbox with `mark_synced` on Ack.

**BLE characteristic table (F2)** — `0xFFE0` with `0xFFE1`–`0xFFF0` is
present in current firmware source and host-builds (both ESP32 envs):
single NimBLE init with advertising in `sync_cb`, `RVT-Edge` name,
MTU-247/7.5–15 ms requests, struct-sized exact-length writes, chunked
0xFFE7 record transfer with the §3 status codes, and the §2 pre-capture
writes handled in `app_main.c`'s GATT handler. This is **host-tested
only** — none of it has been verified against a physical board/phone
pair, so treat §1–§4 as "implemented in firmware, pending on-board
verification," and re-check byte layouts against `docs/PHONE_CONTRACT.md`
(if they ever disagree, the contract + `system_contracts.h` asserts win).

**Mobile app (the work this document requests):** everything in §1–§4 —
discovery/connection/MTU/subscriptions, TimeSync/Context/ManualInputs
writes, LiveVitals gating, lock + CardWrite, chunk reassembly and status
handling, enrollment-aware upload with 30 s retry, and Ack on
ACCEPTED/DUPLICATE. The reference implementation is
`Embedded/tools/fake_phone.py` (`--dry-run` exercises the full flow
against a mock device). Any F3 mobile items beyond this list could not be
verified because `KILO_FIX_PROMPTS.md` is absent from the workspace —
please confirm against that file when it is restored.
