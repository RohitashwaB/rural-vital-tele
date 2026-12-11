# ASSUMPTIONS.md — Documented assumptions (Stage 0 + ongoing)

Generated: 2026-12-10. All ambiguities resolved per rule #3 of the command (code wins; log deviations).

## A-01: Two I2C buses (fix for address collision)
The shopping PDF lists MAX30102 at 0x57 and the DS3231 module's AT24C32 EEPROM also commonly at 0x57 → collision on one bus. Default design uses **two I2C buses**: Bus A (Wire): DS3231 on SDA=GPIO21/SCL=GPIO22; Bus B (Wire1): MAX30102 on SDA=GPIO25/SCL=GPIO26. A shared-bus macro `I2C_SHARED_BUS=1` is provided in `include/pins.h` for humans who re-pad the EEPROM address. Preflight/boot self-test scans both buses and logs collisions explicitly.

## A-02: Temperature sensor
The existing firmware referenced MLX90614 (0x5A), but the shopping PDF specifies DS18B20 (1-Wire, GPIO4). **Fully implemented**: DS18B20 driver in `main/drivers/i2c_sensors.c` with CRC8 (Dallas/Maxim polynomial), non-blocking conversion (750 ms for 12-bit), plausibility gate (30.0–43.0 °C), power-on reset rejection (0x0550 = 85.0 °C), and stability locking (10 consecutive 1 Hz samples within ±0.1 °C). MLX90614 references removed from `system_contracts.h`, `i2c_sensors.h`, `i2c_sensors.c`.

## A-03: ECG
AD8232 is SIM-first (PQRST generator) with real driver second, auto-detected. Leads-off pins LO+/LO- on GPIO32/33, OUT on GPIO34 (ADC1), SDN tied to 3.3 V. Real ECG driver enabled only when probe passes; otherwise SIM.

## A-04: SpO2/HR
MAX30102 real driver with SIM fallback. Probe checks Part ID register 0xFF == 0x15 (0x11 = older MAX30100 → reject with clear log).

## A-05: BP / pulse
Omron Evolv via laptop bridge (`omron_bridge.py --sim-omron`) → GATT 0xFFE5 + 0xFFEB (src=1). Native ESP32 Omron port NOT today. Pulse source order: ECG HR → MAX30102 HR → BP-cuff pulse (<10 min) → missing.

## A-06: Glucose
Manual injection via GATT 0xFFEA (src=0) using `fake_phone.py glucose <mg_dl> --ctx fasting`. Bionime GM700SB BLE: NOT today; interface kept.

## A-07: NFC = DUD
`NFC_ENABLED=0`. `NfcStub.write_ndef` returns 0x04 NoTag immediately, logs `NFC_DISABLED`. `Pn532Writer` is a compile-gated skeleton. `CardWrite (0xFFE7)` still works fully in dud mode (signs + indicates status=0x04 + CBOR + sig).

## A-08: Network / backend
Backend is `http://localhost:4000/api/v1` (dev HTTP). Production HTTPS + CA pinning is a clearly marked TODO (not implemented today). WiFi credentials come from `Embedded/secrets/`. Dev private key + WiFi/backend credentials live only in `secrets/`, added to `.gitignore`.

## A-09: PlatformIO available
PlatformIO is installed and functional in the project venv (`.venv/bin/pio`). ESP32 firmware builds (`pio run -e esp32_auto`, `pio run -e esp32_sim`, `pio run -e native`) complete successfully. Native host unit tests (g++ + Unity) are the primary verification path; ESP32 builds verify compile-time correctness.

## A-10: BLE scan permission
`bleak` BLE scan is BLOCKED (needs `sudo hciconfig hci0 up` / root). Host tools `fake_phone.py` and `omron_bridge.py` use `--sim-omron` / simulation by default. Real BLE requires root or adapter bring-up.

## A-11: NEWS2 backend oracle is authoritative
Firmware NEWS2 engine (`lib/core/news2.c`) is replicated exactly from `Backend/src/app/utils/news2Engine.ts`: HR subscore included, O2=2 (not 1), temp thresholds <=35.0/35.1-36.0/36.1-38.0/38.1-39.0/>=39.1, total = sum of all 7 subscores (0-21), singleParamRed → RED.

Diffs vs the command's hand-computed golden vectors (Section 10.1), resolved in favor of the backend oracle:
- Vector 2 (RR22 SpO2 94 SBP105 Temp38.5 HR95): hand=6/Y, backend=7/Y (HR subscore adds 1).
- Vector 3 (RR26 SpO2 90 O2=1 SBP85 Temp39.5 HR135 ACVPU=PAIN): hand=19/R, backend=20/R (temp 39.5→3 not 2; HR adds 3).
- Vector 4 (RR14 SpO2 97 SBP125 Temp35.0 HR72): hand=3/Y, backend=3/RED (single param temp=3 → RED via singleParamRed).

Aux alert vectors (Section 10.2) match exactly: 53→0x0003, 54→0x0001, 69→0x0001, 70→0x0000, 250→0x0000, 251→0x0004, 400→0x0004, 401→0x000C.

## A-12: Deterministic signing
RFC 6979 deterministic ECDSA (`mbedtls_ecdsa_sign_det_ext`) targeted. If the ESP-IDF mbedTLS build lacks `sign_det_ext`, verification is by round-trip (backend `/verify`) rather than byte-for-byte signature comparison. Logged here.

## A-13: Encounter CBOR key order
Lexicographic (sorted) canonical order per `rvt_cbor_key_t` enum: chw_user_id, card_id, device_id, encounter_id, facility_id, news2_inputs, news2_total_score, patient_id, recorded_at_rtc, ruleset_id, triage_tier, vitals. Matches backend `encounterPayloadSchema` field set (`.passthrough()` allows extras but they are omitted).

## A-14: `recorded_at_rtc` encoding
Encoded as ISO-8601 text in CBOR (Zod `z.coerce.date()` accepts ISO strings). Backend compares envelope `recorded_at_rtc` to CBOR `recorded_at_rtc` within ±1000 ms and to server time within ±600 s.

## A-15: Device enrollment path
The device P-256 public key (SPKI PEM) is enrolled via `POST /api/v1/devices` (ADMIN). `tools/enroll_key.py` performs this using the admin credentials. The device's `device_id` (UUID) is derived from the chip MAC (deterministic, stable across reboots) and passed as `hardware_serial` plus a stable UUID derived from MAC.

## A-16: `ruleset_id`
Device uses the active ruleset ID from `GET /api/v1/triage/ruleset` (fetched at boot / via TimeSync session). Hard-coded to the seeded `NEWS2-BD-1.0.0` ruleset UUID `f4d990ae-53ca-4f18-9779-773dad0dd35c` until dynamic fetch is wired. Stale ruleset → `STALE_RULESET` rejection.

## A-17: `patient_id` / `card_id` / `chw_user_id` / `facility_id`
- `chw_user_id` = the CAREGIVER account submitting (from login token).
- `facility_id` = the caregiver's assigned facility (`0926ebe6-...` for CHW Hasina).
- `patient_id` = a real seeded patient UUID (e.g. `11111111-1111-4111-8111-111111111111` Rahima Khatun) or a client-generated UUIDv4 upserted via `POST /api/v1/patients`.
- `card_id` = optional, must belong to patient and be ACTIVE; omitted in smoke tests unless a card is registered.

## A-18: Journal/outbox on LittleFS
ESP32 firmware uses LittleFS `/outbox.jrnl`. Native host tests use a file-backed journal with the same record format `[magic u32 | len u16 | crc32 u32 | eid[16] | state u8 | ts u64 | cbor | sig[64]]`.

## A-19: No `malloc` in hot path
Static pools / static FreeRTOS allocation throughout. CBOR encoder uses fixed stack buffer. Signer uses static mbedTLS context.

## A-20: `BP_SOURCE`
CBOR `vitals.bp_source` = `BLE_GATT_0x1810` when BP comes via Omron bridge BLE; `MANUAL_CUFF_ENTRY` when entered manually via GATT 0xFFE5.

## A-21: Extra vitals keys (glucose, ECG)
Not in `encounterPayloadSchema`; `.passthrough()` tolerates them but they are not validated/stored as structured fields. Kept in sidecar `/ecg/<eid>.bin` (SHA-256 prefix in CBOR as `ecg_sha256_8` if added later). For smoke tests, glucose/ECG extras are omitted from CBOR to avoid `BACKEND_GAPS`.

## A-22: Git / branch
Branch `embedded/rtos-v1` created from `main`. Commits locally after each green stage. No push, no force, no deletion outside `Embedded/`.

## A-23: SIM vs REAL today
No ESP32 hardware attached on this host (no `/dev/ttyUSB*`). All sensor drivers are written for REAL (ESP-IDF) but compile-gated behind `SIM_SENSORS` / probe. Host unit tests run SIM. Firmware `esp32_sim` build: everything simulated. `esp32_auto`: probe at boot, SIM fallback. Real hardware validation deferred to L3 (SKIPPED(no hw) until hardware present).
