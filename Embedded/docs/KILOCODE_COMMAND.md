# KILOCODE COMMAND — Rural Vital Tele Embedded RTOS (ESP32 Edge Triage Kit)

Target folder: `~/rural-vital-tele/Embedded/`
Date context: Thu 2026-12-10. Hardware per the shopping PDF (ESP32, MAX30102, DS18B20, AD8232, DS3231; Omron Evolv via laptop bridge; glucose manual; NFC dud).

## HOW TO USE (human)
1. Copy this file to `~/rural-vital-tele/Embedded/docs/KILOCODE_COMMAND.md`. Also copy the v2 plan and the shopping PDF into `Embedded/docs/`.
2. In KiloCode use **Orchestrator** mode (or Architect first, then Code). Optionally also save this file as a project rule (`.kilocode/rules/` or `AGENTS.md`, check your Kilo version) so it survives context resets.
3. Paste ONLY this kickoff:

> Read `/home/rohit/rural-vital-tele/Embedded/docs/KILOCODE_COMMAND.md` completely and execute it end to end, stage by stage, in order. Do not ask me questions; when something is ambiguous, pick the safest option, write it to `Embedded/docs/ASSUMPTIONS.md`, and continue. Do not claim any stage passed without pasting its real command output into `Embedded/PROGRESS.md`. Start with Stage P (preflight + dependency install). Commit locally after every green stage.

---
---
# THE COMMAND (agent reads everything below)

## 0. Mission and definition of done

Build the complete FreeRTOS firmware for the ESP32 Edge Triage Kit in `Embedded/`, plus the host tools and smoke tests that prove it works against the **live backend** (`Backend/`, `http://localhost:4000/api/v1`).

Done means ALL of these are true, with evidence in `Embedded/SMOKE_RESULTS.md`:
1. `tools/preflight.sh` exits 0 (environment verified, dependencies installed).
2. `tools/run_all.sh` exits 0: zero FAIL, and every SKIPPED item is explained (hardware absent) and listed.
3. Firmware-built, signed encounters are `accepted` by the live backend, and reading them back from the backend returns **field-for-field identical** vitals/NEWS2 (round-trip check).
4. NEWS2 output matches the golden vectors AND the backend's own scoring with **0 mismatches**.
5. Two latency-optimization passes completed and reported in `LATENCY_REPORT.md`.
6. Final report printed (Section 13).

## 1. Non-negotiable rules

1. **Evidence or it didn't happen.** Never say "passed" unless the command ran and its output is saved under `Embedded/logs/`. Never fake a hardware pass; if hardware is absent mark `SKIPPED(no hw)`, not PASS.
2. **Do not modify `Backend/` or `frontend/`.** If the backend cannot accept something, log it in `Embedded/docs/BACKEND_GAPS.md`, degrade gracefully (send supported fields only, keep extras in a sidecar), and continue.
3. **Never guess the backend contract.** Read `BACKEND_INTEGRATION_REPORT.md`, `status.md`, and the actual code in `Backend/src/app/module/` (encounters, sync, auth, verify, patients, device-keys/JWKS, rulesets). Where docs and code disagree, code wins; log it.
4. **Secrets:** add `Embedded/secrets/` and `Embedded/logs/` to `.gitignore` BEFORE creating anything there. Dev private key and WiFi/backend credentials live only in `secrets/`. Never print private keys in logs.
5. **Git:** create branch `embedded/rtos-v1`; commit locally after each green stage (`stage-N: <summary>`). Never push, never force, never delete files outside `Embedded/`.
6. **Unattended mode:** do not stop to ask questions. Log the assumption, take the safest path, continue. Only stop for: destructive actions outside `Embedded/`, or a required sudo password (print the exact commands for the human and continue with what you can).
7. **Retry cap for yourself:** any stuck step gets max 3 attempts with a different approach each time; log every attempt in `Embedded/logs/agent_stuck.log`; then mark the item BLOCKED, move on, and list it in the final report. (This applies to Section 11 "if stuck, log and repeat" too.)
8. Every payload struct is packed with `static_assert(sizeof(...) == N)`. No `malloc/new` in the hot path after boot (static pools). No blocking calls in ISRs. No `delay()` in tasks (use `vTaskDelayUntil`).
9. Safety: kit is powered from a USB power bank/LiPo whenever any electrode/probe touches a person. Put this in README and print it in the serial boot banner when ECG is enabled.

## 2. Scope today

| Item | Today | Notes |
|---|---|---|
| FreeRTOS core, BLE GATT 0xFFE0 service, scheduler, journal, uplink, supervisor, logging | BUILD | |
| BP + pulse (Omron Evolv) | Laptop bridge `omron_bridge.py` → GATT 0xFFE5 + 0xFFEB (src=1), with `--sim-omron` | Native ESP32 Omron port: NOT today |
| SpO2 + optical HR (MAX30102) | Real driver, SIM fallback | |
| Temperature (DS18B20 module on GPIO4) | Real driver, SIM fallback | |
| ECG (AD8232) | SIM PQRST first, real driver second, auto-detected | |
| Glucose | Manual injection via GATT 0xFFEA (src=0) (`fake_phone.py glucose 95 --ctx fasting`) | Bionime GM700SB BLE: NOT today; interface kept |
| RTC (DS3231) + clock | Real driver, SIM fallback | |
| NFC (PN532 + NTAG215) | **DUD (see Section 9)** | endpoints present, disabled |
| Android app, SMS relay, OTA, native Omron | OUT | |

## 3. Hardware facts (from the shopping PDF) and wiring

| Device | Interface | Pins / address |
|---|---|---|
| ESP32 NodeMCU (ESP-WROOM-32) | | Verify at boot: `ESP.getChipModel()` must be ESP32, else abort with a clear error |
| MAX30102 | I2C | **0x57**. Verify Part ID register 0xFF == 0x15 (0x11 means the older MAX30100: reject with a clear log) |
| DS3231 (module with AT24C32 EEPROM) | I2C | RTC **0x68**; the AT24C32 on that module usually sits at **0x57 = same as MAX30102** |
| DS18B20 module (onboard 4.7k pull-up) | 1-Wire | GPIO4; family code 0x28; verify CRC8 |
| AD8232 | analog | OUT=GPIO34 (ADC1), LO+=GPIO32, LO-=GPIO33, SDN=3.3 V |
| Omron Evolv HEM-7600T | BLE via laptop | MAC `28:FF:B2:C4:EE:C6`; single pairing key: unpair from the phone app first |

### I2C address collision (important, fix by default)
The PDF puts MAX30102 and the DS3231 module on one bus, but the DS3231 module's AT24C32 EEPROM normally answers at 0x57, the same address as the MAX30102 → corrupt reads. Default design: **two I2C buses.**
* Bus A (`Wire`): DS3231 on SDA=GPIO21, SCL=GPIO22.
* Bus B (`Wire1`): MAX30102 on SDA=GPIO25, SCL=GPIO26.
All pins live in `include/pins.h` so the human can revert to a shared bus by flipping one macro (`I2C_SHARED_BUS=1`) after changing the EEPROM address pads. Preflight/boot self-test must scan both buses and log the collision explicitly if detected. Tell the human the wiring change in the README.
Also note in README: the ZS-042-style DS3231 board may try to charge a non-rechargeable CR2032; the human should remove the charging diode/resistor or use a LIR2032.

## 4. STAGE P — Full system check + dependency install (do this BEFORE anything else)

Create `Embedded/tools/preflight.sh` (idempotent, safe to rerun). It prints a PASS/FAIL/FIXED table and logs to `Embedded/logs/preflight.log`. It must check, and where possible fix by installing:

1. **OS/user:** Linux version; current user in `dialout` (needed for serial); udev rules for CH340/CP210x/FTDI; list `/dev/ttyUSB*` `/dev/ttyACM*`. If missing, print the exact `sudo` commands and continue.
2. **Toolchain:** `python3 >= 3.9`, create venv `Embedded/.venv`; `pip install`: `platformio bleak cbor2 cryptography requests pytest pyserial pyyaml`; `gcc/g++ make` for native tests. PlatformIO: install `espressif32` platform, board `esp32dev`; libraries: `NimBLE-Arduino`, a MAX3010x library (SparkFun MAX3010x or equivalent), `OneWire` + `DallasTemperature`, `RTClib`; use built-in LittleFS, mbedTLS, HTTPClient. Native unit tests: PlatformIO `native` env + Unity; if unavailable fall back to plain `g++` with a vendored minimal test header.
3. **Bluetooth (laptop):** adapter present, powered (`bluetoothctl show`, `rfkill list`), `bleak` can scan for 5 s.
4. **Backend stack:** docker containers `postgres-rvt` and `redis-rvt` running; ports 5434, 6379, 4000 listening; `GET http://localhost:4000/api/v1/healthz` returns OK; `GET /.well-known/jwks.json` returns JSON; CHW login works (`chw@ruralvital.health` / `Chw@12345`, verify against the report) and returns a token. If not running, try `~/rural-vital-tele/start-rvt.sh` (and `docker start postgres-rvt redis-rvt`), recheck. Note: run services from a persistent terminal, not a KiloCode subshell, or they die when the shell exits; if started from Kilo, tell the human.
5. **Clock:** laptop clock sane (NTP synced) because TimeSync pushes it to the RTC.
6. **omblepy:** clone/locate; `pip install` its deps; `omblepy --help` works. If no internet, mark SKIPPED and use `--sim-omron`.
7. **Disk/RAM:** at least 2 GB free.
8. **Hardware probe (informational):** serial port present? If yes, try `pio device list` and report chip. Absent hardware is NOT a failure; it selects SIM mode.
9. **Network install failures:** log, mark which stages are BLOCKED because of it, and continue with everything not blocked.

Gate: Stage 0 does not start until preflight prints "PREFLIGHT OK" or a documented list of BLOCKED items.

## 5. STAGE 0 — Backend recon and contract lock

Produce `Embedded/docs/ASSUMPTIONS.md` and `Embedded/docs/CONTRACT.md` containing, with file/line citations from Backend code:
* Encounter CBOR: exact keys, types, key order, canonical encoding rules, size limits.
* **Signature:** which bytes are signed (raw CBOR? hash?), algorithm, signature format (raw 64-byte r||s), `kid`/`did` format, how a device's public key becomes an active JWKS key (admin route/seed script), `status`/`revoked_at` logic.
* **NEWS2 as implemented by the backend:** thresholds, tier rules, trigger bits, how `latest_ruleset` is shaped, whether the backend recomputes NEWS2 or trusts the device value. Extract the backend's scoring function and use it as the oracle for Stage 1 (call it via a small `ts-node/tsx` script or replicate exactly and diff).
* `POST /api/v1/patients` (client UUIDv4 upsert), `POST /api/v1/sync/push` (body field names `encounters[{uuid,cbor_b64,sig_b64}]`, response `accepted/duplicate/retry/rejected`, HTTP 409 handling, 1 MB `MAX_PAYLOAD_BYTES`), `POST /api/v1/verify`, `POST /api/v1/auth/login` and `/refresh`, `GET /api/v1/patients/:id` (read-back path), the 72-hour expired-token grace on sync routes.
* Whether extra vitals keys (glucose, ECG summary, BP extras) are accepted. If not, record in `BACKEND_GAPS.md`.
Acceptance: CONTRACT.md exists, every claim cited, and a throwaway script `tools/contract_probe.py` successfully pushes one hand-built signed encounter that the backend marks `accepted`.

## 6. Architecture

### 6.1 Build environments (`platformio.ini`)
* `esp32_auto` (default): probe each sensor at boot; real driver if the probe passes, else SIM for that sensor; log the decision per sensor (`SENSOR_MODE hr=REAL temp=SIM ecg=SIM rtc=REAL`).
* `esp32_sim`: everything simulated (`-DSIM_SENSORS=1`).
* `native`: host unit tests of `lib/core` only.
Compile flags in `include/config.h` (all overridable with `-D`): `RETRY_INTERVAL_S=30`, `SJF_MAX_WAIT_MS=2000`, `UPLINK_BATCH_MAX=20`, `OUTBOX_MAX=256`, `LOG_RING_KB=128`, `NFC_ENABLED=0`, `SJF_CRITICAL_BYPASS=1`, `DEBUG_CLI=1`, `BACKEND_URL` (dev: `http://<laptop-ip>:4000/api/v1`; production uses HTTPS with a pinned CA: leave a clearly marked TODO), `WIFI_SSID/PASS` from `secrets/`.

### 6.2 Data pipeline (the heart of the system)

    Producers (never block)                 Scheduler                 Workers                  Sinks
    ECG timer ISR/EcgTask ┐
    SensorTask (HR/SpO2/Temp)├─► qIngest ─► SJF SchedulerTask ─► handlers ─► Journal (LittleFS) ─► UplinkTask ─► Backend
    BLE writes (manual/BP/gluc)┤        (min-heap by est. burst)   (triage,     (CRC'd, outbox)      (WiFi, batch,
    RtcTask / DS3231           ┘                                    cbor, sign)                         retry 30 s)

Every unit of incoming data becomes a `Job { id, type, arrival_us, est_burst_us, critical, payload_ref }` pushed to `qIngest` by its producer (producers do no processing).

### 6.3 SJF scheduler (spec; implement in `lib/core/sjf.*`, pure C++, host-testable)
* Non-preemptive **Shortest-Job-First** over a static-array min-heap (no malloc). Key = `effective_burst = est_burst_us - aging_credit`, where `aging_credit = wait_ms * AGING_US_PER_MS`. Choose `AGING_US_PER_MS` so that **no job waits longer than `SJF_MAX_WAIT_MS`** (starvation guard: a job past the limit is promoted to run next).
* `est_burst_us` per job type = EWMA (alpha 0.5) of measured execution time; seeded by static defaults in `config.h`. After each job, record actual burst, wait, turnaround.
* Job types (example order of typical burst, shortest to longest): `SENSOR_SAMPLE` < `MANUAL_INPUT` < `GLUCOSE_INPUT` < `BP_INPUT` < `TRIAGE_COMPUTE` < `ECG_BATCH` < `CBOR_ENCODE` < `JOURNAL_COMMIT` < `ECDSA_SIGN` < `UPLINK_BATCH`. Do not hard-code this order, let measurements decide.
* **Critical bypass (our safety addition, on by default):** jobs with `critical=1` (RED tier, glucose critical bits, ECG leads-off during an active measurement) run before the SJF order. Strict-SJF mode: `-DSJF_CRITICAL_BYPASS=0`. Log whenever the bypass is used. Mention this deviation in README.
* Real-time acquisition (ECG ADC timer, BLE host, WiFi stack) stays OUTSIDE the scheduler as producers.
* Expose scheduler stats (queue depth, mean/p95 wait, per-type EWMA, starvation promotions) via debug CLI `sched`.

### 6.4 Tasks (FreeRTOS)
| Task | Prio | Core | Role |
|---|---|---|---|
| `BleTask` (NimBLE) | 5 | 0 | GATT server; writes → Jobs |
| `EcgTask` | 5 | 1 | 250 Hz hardware timer sampling ADC1; batches of 20 samples; R-peak detector; leads-off |
| `SensorTask` | 4 | 1 | 500 ms: SpO2/HR/Temp; sqi |
| `SchedulerTask` | 3 | 1 | SJF dispatch |
| `CryptoTask` | 2 | 1 | ECDSA P-256 sign (≥ 8 KB stack) |
| `UplinkTask` | 2 | 0 | WiFi + HTTP to backend; drains journal |
| `NfcTask` | 2 | 1 | DUD (Section 9) |
| `RtcTask` | 1 | 1 | DS3231 / TimeSync |
| `SupervisorTask` | 6 | 0 | watchdog feeding, health checks, 30 s restart policy (Section 7) |
| `LogTask` | 1 | 1 | single serialized logger |
Rules: queues/notify between tasks; mutex-protect shared state; each task registers with the task watchdog; print stack high-water marks at boot+60 s and in `status`.

### 6.5 Pulse arbitration and plausibility gating
Pulse source order: ECG HR (leads on, sqi ok) → MAX30102 HR (sqi ≥ 80) → BP-cuff pulse (< 10 min old) → missing (flag, never score as 0). Record `pulse_src`.
Plausibility gates before scoring: SpO2 50-100, HR 20-250, temp 30.0-43.0 °C, SBP 50-300, DBP 20-200, RR 4-60, glucose 20-600 mg/dL. Out-of-range → reject + log + request re-measure; never score garbage.

### 6.6 Storage: journal / outbox (`/outbox.jrnl` on LittleFS)
Append-only records `[magic u32 | len u16 | crc32 u32 | eid[16] | state u8 | ts u64 | cbor | sig[64]]`. States `PENDING|SENT|RETRY|REJECTED`. State changes are new small records or an index file (choose one, document). Crash-safe: on boot scan, truncate any partial tail record (bad CRC/length), rebuild index. When full: evict oldest `SENT` first; **never evict `PENDING`/`RETRY`**; if still full raise AuxAlerts bit and log. Dedupe by `eid` (UUIDv4 from `esp_random()`, hardware RNG, radio on).

### 6.7 Uplink (to backend, seamless with BLE)
* Two delivery paths feed one outbox, backend dedupes on UUID so both are safe: (a) `UplinkTask` direct over WiFi (primary today); (b) phone/laptop path via `CardWrite` indication + `/sync/push` (fake_phone).
* Auth: try push with stored token first (72 h grace on expired CAREGIVER tokens); on 401 → login (`device_fingerprint` = chip MAC-derived) → retry; refresh token rotation stored in NVS.
* Batch up to `UPLINK_BATCH_MAX` and ≤ 1 MB; base64; keep-alive + `TCP_NODELAY`; `esp_wifi_set_ps(WIFI_PS_NONE)`.
* Response handling EXACTLY per contract: `accepted`+`duplicate` → mark SENT; `retry[]` or HTTP 409 → keep PENDING/RETRY (not failed); `rejected[]` → REJECTED permanently with reason, logged, never retried; network error/5xx/timeouts → retry policy.

## 7. Resilience, auto-restart, and logging

Default behavior (all intervals configurable, **default 30 s**):
* **Network/system error → retry every `RETRY_INTERVAL_S` (30 s) from exactly where it stopped.** "Where it stopped" = persisted cursor (`last_eid`, journal offset, in-flight batch id) in NVS, updated after each state change. Retries are idempotent (UUID dedupe) so resuming never duplicates or loses data.
* Failure classes:
  * WiFi down / DNS / connect timeout / 5xx / 409 / `retry[]` → backoff-free fixed retry (30 s). Reconnect WiFi, then resume uplink.
  * 401 → re-login then continue immediately, count as one attempt.
  * 4xx validation / `rejected[]` → no retry; mark REJECTED.
  * Task hung (missed watchdog) or sensor bus error → restart that subsystem (reinit I2C/1-Wire/ADC/BLE adverts), retry every 30 s.
  * Panic/WDT/brownout → reboot; on boot log `esp_reset_reason()`, load cursor, resume. A deliberate reboot after an unrecoverable error waits `RESTART_DELAY_S` (30 s) and logs first.
* **Boot-loop guard:** more than 5 reboots within 10 minutes → SAFE MODE (BLE + log + journal only, no further self-reboots; uplink retries still run every 30 s). Leaving safe mode requires CLI `safe clear` or a clean 10-minute run.
* **Log every event** to a rotating ring in LittleFS (`/log/a.log`, `/log/b.log`, `LOG_RING_KB` total) AND serial. Line format: `rtc_iso,mono_ms,LEVEL,SUBSYS,EVENT,key=value ...`. Mandatory events: BOOT (reset reason, boot count, fw version, sensor modes), NET_DOWN, NET_RETRY(attempt, next_in_s, cursor), NET_UP, RESUMED(cursor), JOB_DONE (type, wait_us, burst_us), SJF_PROMOTE, CRIT_BYPASS, JOURNAL_RECOVER, ENCOUNTER_SIGNED(eid), PUSH_RESULT(accepted/duplicate/retry/rejected counts), SENSOR_FAULT, WDT, SAFE_MODE. Log entries never contain private keys, tokens, or patient names.
* Debug CLI over serial (`DEBUG_CLI=1`): `status`, `selftest`, `scenario g|y|r`, `sched`, `outbox`, `log dump|tail N|clear`, `net off|on` (fault injection), `panic` (forced crash test), `safe clear`, `reboot`.
* Power-on self-test (POST): I2C scan both buses (flag collisions), MAX30102 Part ID, DS18B20 CRC, DS3231 oscillator-stopped flag, ADC sanity (AD8232 mid-rail check), LittleFS mount, **ECDSA known-answer test** with a fixed key, WiFi stack init. Results as bitmask in new GATT `0xFFEE SelfTest` (READ) and in the BOOT log.

## 8. NEWS2, signing, and encryption: what each actually does (write this as `docs/SECURITY.md`)

* **NEWS2 is not encrypted.** It is a deterministic clinical scoring algorithm computed on-device from vitals; the score, tier and trigger bits are stored in the encounter in the clear.
* **What protects it is signing (integrity + authenticity):** the encounter (canonical CBOR containing vitals, `news2`, `ts`, `did`, `pid`, `eid`) is signed with **ECDSA P-256 / SHA-256**, output as raw 64-byte `r||s`. Any change to the score or vitals invalidates the signature; the backend (`/sync/push`, `/verify`) and phones (offline, against cached JWKS) verify it, honoring `status`/`revoked_at` vs the record's RTC time.
* **Ruleset updates (`RulesWrite 0xFFE8`)** must be signature-verified before being stored; reject unsigned/oversized/older-`rules_v`.
* **Transport:** HTTP in dev only; production = HTTPS with certificate pinning (TODO marker). **At rest:** dev unencrypted; document ESP32 flash encryption + NVS encryption as the production step. **PHI:** nothing but opaque `pid` leaves the device. No names, no diagnoses.
* **Determinism for testing:** use deterministic ECDSA (RFC 6979, `mbedtls_ecdsa_sign_det_ext` or equivalent) if the library allows it, so signatures over fixed inputs are reproducible and can be compared byte-for-byte against a Python `cryptography` reference. If unavailable, verify by round-trip instead and say so.
* Dev key: `tools/keygen.py` generates the P-256 key, writes `secrets/dev_key.h` (+ PEM) and the public JWK; `tools/enroll_key.py` registers it by the documented backend path.

### NEWS2 rules (default; backend implementation is authoritative; load thresholds as data)
RR ≤8:3, 9-11:1, 12-20:0, 21-24:2, ≥25:3 · SpO2(scale 1) ≤91:3, 92-93:2, 94-95:1, ≥96:0 · supplemental O2 yes:2 · SBP ≤90:3, 91-100:2, 101-110:1, 111-219:0, ≥220:3 · Pulse ≤40:3, 41-50:1, 51-90:0, 91-110:1, 111-130:2, ≥131:3 · ACVPU (0=A,1=C,2=V,3=P,4=U) A:0 else 3 · Temp ≤35.0:3, 35.1-36.0:1, 36.1-38.0:0, 38.1-39.0:1, ≥39.1:2.
Tier: R if total ≥7; Y if total 5-6 or any single param = 3; else G.
Glucose/ECG/BP-extra do NOT change NEWS2; they set `AuxAlerts` (below).

### Encounter CBOR
Start from the backend's schema; add (only if accepted, else sidecar): `glu, glu_ctx, ecg_hr, ecg_flag, ecg_sha256_8, bp_map, bp_irr, pulse_src, aux`. Canonical (sorted keys, definite lengths, shortest ints). **CBOR ≤ 380 bytes** (NTAG215 budget 504 B incl. 64 B signature), enforced by a test. Raw ECG waveform never goes in CBOR: save the 30 s snapshot to `/ecg/<eid>.bin` (and host `tools/out/`), only the hash in CBOR.

## 9. GATT map and NFC dud

Service `0xFFE0` (128-bit Bluetooth-base UUIDs, little-endian payloads). Request MTU 247 and connection interval 7.5 ms.
* 0xFFE1 DeviceInfo READ `dev_id[12], fw_ver[4], rules_v u16, batt u8` · 0xFFE2 TimeSync WRITE `unix_utc u64` (RTC set only if drift > ±2 s) · 0xFFE3 MeasureControl WRITE `0x01 start / 0x02 lock / 0x00 reset` · 0xFFE4 LiveVitals NOTIFY `spo2 u8, hr u8, temp_x10 u16, sqi u8` every 500 ms · 0xFFE5 ManualInputs WRITE `rr u8, acvpu u8, o2 u8, sbp u16, dbp u16` · 0xFFE6 TriageResult NOTIFY/READ `score u8, tier char, triggers u16` · 0xFFE7 CardWrite WRITE/INDICATE `pid[16]` → indicate `status u8` + CBOR + 64 B sig (document fragmentation framing in PROTOCOL.md) · 0xFFE8 RulesWrite WRITE signed CBOR ≤ 240 B.
* Extensions: 0xFFE9 EcgStream NOTIFY `seq u16, int16[20]` · 0xFFEA GlucoseInput WRITE `mg_dl u16, ctx u8 (0 fasting,1 pre,2 post,3 random), src u8 (0 manual,1 BLE meter,2 UART)` · 0xFFEB BpExtra WRITE `pulse u8, map u8, irregular u8, src u8 (0 manual,1 omron bridge,2 native)` · 0xFFEC EcgStatus NOTIFY/READ `leads_off u8, ecg_hr u8, rhythm_flag u8 (0 regular,1 irregular,2 noisy), ecg_sqi u8` · 0xFFED AuxAlerts NOTIFY/READ `u16` · 0xFFEE SelfTest READ `u32`.
* AuxAlerts bits: 0 glucose <70 · 1 glucose <54 · 2 glucose >250 · 3 glucose >400 · 4 ECG irregular · 5 ECG leads off · 6 cuff irregular heartbeat · 7 pulse missing · 8 outbox full.

### NFC = dud, wired for later (`NFC_ENABLED=0`)
* Define `INfcWriter { init(); status(); write_ndef(mime, bytes, len); read_ndef(); }` in `lib/hal/nfc.h`.
* Implement `NfcStub` (default): `write_ndef` returns status **0x04 NoTag** immediately, logs `NFC_DISABLED`.
* Add `Pn532Writer` as a compile-gated skeleton (`#if NFC_ENABLED`) with the I2C address (0x24), the NDEF MIME `application/vnd.ruralhealth.cbor`, NTAG215 pages 4..129 / 504-byte limit, and TODO markers, so enabling later = flip the flag and fill the driver.
* `CardWrite (0xFFE7)` **still works fully** in dud mode: it signs and indicates `status=0x04` followed by CBOR + signature (the phone/laptop/uplink path continues unaffected).
* Keep PN532 pins/documentation in `pins.h` and `PROTOCOL.md`; unit-test that with NFC disabled the status is 0x04 and no I2C traffic to 0x24 occurs.

## 10. SMOKE TESTS and golden data (system "in check")

Create `tools/run_all.sh` → runs all levels, writes `SMOKE_RESULTS.md` (table: ID, level, name, PASS/FAIL/SKIPPED(reason), evidence file) and exits non-zero on any FAIL. At the end print one banner: `SYSTEM IN CHECK: 0 FAIL, N PASS, M SKIPPED(no hw)` or `SYSTEM NOT IN CHECK`.

**L0 native (no hardware, no backend):** NEWS2, aux alerts, plausibility gates, SJF scheduler, CBOR encode/size, journal CRC/recovery, retry state machine (fake clock), ECG R-peak detector, NFC stub.
**L1 contract (backend up):** key enroll, patient upsert, push accepted, duplicate, tamper → rejected, unenrolled key → rejected, `/verify` ok, round-trip readback, JWKS lists key.
**L2 sim end-to-end (ESP32 flashed, SIM or auto):** boot POST, GATT discovery of all characteristics, 10 min soak, fake_phone full flow, direct WiFi uplink flow.
**L3 hardware (only if detected, else SKIPPED):** MAX30102 Part ID 0x15 and finger-on/off transition; DS18B20 CRC valid and 10-45 °C; DS3231 after TimeSync within ±2 s of laptop and survives power cycle; AD8232 leads-off toggles when LO pins change and a live trace is non-flat; Omron real reading via `omron_bridge.py`.
**L4 fault injection:** see 10.5.

### 10.1 NEWS2 golden vectors (0 mismatches allowed)
Store as `test/golden/news2_vectors.json`. Expected values below were computed by hand from the table above; **Stage 5 must cross-check them against the backend oracle. The backend result is authoritative. If any differ, do not silently edit: log the diff in ASSUMPTIONS.md, use the backend's value, and report it.**

| # | RR | SpO2 | O2 | SBP | Pulse | ACVPU | Temp | Expected score | Tier |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 16 | 98 | 0 | 120 | 70 | 0 | 36.8 | 0 | G |
| 2 | 22 | 94 | 0 | 105 | 95 | 0 | 38.5 | 6 | Y |
| 3 | 26 | 90 | 1 | 85 | 135 | 3 | 39.5 | 19 | R |
| 4 | 14 | 97 | 0 | 125 | 72 | 0 | 35.0 | 3 | Y (single 3) |
| 5 | 12 | 96 | 0 | 111 | 51 | 0 | 36.1 | 0 | G (lowest zero-band edges) |
| 6 | 20 | 93 | 0 | 100 | 110 | 0 | 38.0 | 5 | Y |
| 7 | 24 | 92 | 0 | 110 | 110 | 0 | 36.0 | 7 | R (exactly 7) |
| 8 | 21 | 95 | 0 | 115 | 91 | 0 | 36.5 | 4 | G (4, no single 3) |
Plus an **exhaustive boundary sweep**: for each parameter, every integer (or 0.1 °C step) across its plausible range with the other parameters at neutral values; firmware must equal the backend oracle for every point.

### 10.2 Aux alert vectors (glucose mg/dL → AuxAlerts bits 0-3)
53→0x0003 · 54→0x0001 · 69→0x0001 · 70→0x0000 · 250→0x0000 · 251→0x0004 · 400→0x0004 · 401→0x000C.

### 10.3 SJF vectors
* Arrival all at t=0: A burst 400 ms, B 20, C 5, D 100 → exact order **C, B, D, A**.
* Starvation: A (400 ms) waiting while 100 jobs of 5 ms arrive every 5 ms → A must start within `SJF_MAX_WAIT_MS` (2000) and the log shows `SJF_PROMOTE`.
* Critical bypass: R-tier triage job (burst larger than others) arrives behind 10 tiny jobs → runs first when bypass on; runs in SJF order when `SJF_CRITICAL_BYPASS=0`.
* EWMA: job type with true burst 10 ms fed 20 times converges estimate to 10 ms ±1 ms.

### 10.4 ECG vectors
Deterministic synthetic generators (seeded): (a) 72 bpm clean PQRST 30 s @250 Hz → detected HR 72 ±2, rhythm regular; (b) flat line → leads-off/no-signal flag; (c) 72 bpm + 50 Hz mains + baseline wander → HR 72 ±3 after filters; (d) irregular RR (alternating 600/1000 ms) → rhythm_flag irregular; (e) heavy noise → noisy flag. Save 30 s snapshot, verify SHA-256 prefix in CBOR equals the saved file's.

### 10.5 Fault-injection and resilience tests
1. Backend down (stop it or point to a dead port): device logs `NET_DOWN`, then `NET_RETRY` at 30 s intervals (verify by timestamps with tolerance ±2 s: one real-time test at default 30 s; others may use `-DRETRY_INTERVAL_S=2` builds). Backend returns: outbox drains from the saved cursor, 0 lost, 0 duplicated (compare eids sent vs accepted).
2. WiFi off (`net off` CLI) mid-batch: same expectations.
3. Backend returns 409 / `retry[]` (mock server `tools/mock_backend.py`): entries stay PENDING/RETRY and are retried; `rejected[]` entries become REJECTED and never retried.
4. 401 expired token: re-login, continue.
5. Corrupt journal tail (truncate 7 bytes) → boot logs `JOURNAL_RECOVER`, all intact records survive.
6. `panic` CLI → reboot → BOOT log shows reset reason and resumed cursor.
7. 6 reboots in 10 min → SAFE_MODE logged; BLE and logging still alive.
8. Tamper CBOR byte → backend `rejected`; replay → `duplicate`.
9. Plausibility: spo2=0, hr=255, temp=60 → rejected with log, no encounter created.
10. Round-trip fidelity: for 10 random-but-seeded encounters, push, then GET back from backend; every vital/news2/aux field equals the source. 100% or FAIL.

## 11. Latency optimization: TWO full passes (after all smoke tests are green)

For each pass N in {1, 2}:
1. **Measure first.** Instrument with `esp_timer_get_time()`: ingest→dispatch, triage, CBOR encode, journal commit, ECDSA sign, CardWrite request→first indication byte, uplink request→response, BLE notify jitter. Record p50/p95/max over ≥ 200 samples in `LATENCY_REPORT.md` (baseline column).
2. **Review the entire codebase** for latency and waste: allocations in hot paths, mutex hold times, logging inside hot loops (move to async), redundant copies, oversized stacks/queues, polling instead of notify, `delay()` use, JSON/string work, flash writes per sample (batch them), core pinning, ISR in IRAM, BLE connection params, MTU, `WIFI_PS_NONE`, `TCP_NODELAY`, HTTP keep-alive, `CONFIG_FREERTOS_HZ=1000`, CPU 240 MHz, mbedTLS hardware acceleration/MPI enabled, `-O2`, avoid float where integer works.
3. Apply changes one at a time. After each change run `tools/run_all.sh`; **any regression → revert that change** and log it.
4. Record after-numbers. Pass N must keep every golden vector at 0 mismatches.
5. **If stuck** (build/test failure, no measurable gain after 3 attempts, flaky result): write to `OPTIMIZE_LOG.md` (what, why, evidence), restore the last green commit (`git stash/checkout`), try a different approach, **repeat up to 3 attempts**, then mark the item BLOCKED and continue. Never leave the repo red.
Target budgets (targets, not assumptions, report actuals and causes of misses): LiveVitals jitter ≤ ±20 ms; ingest→dispatch p99 ≤ 5 ms; triage ≤ 2 ms; CBOR encode ≤ 5 ms; journal commit ≤ 40 ms; CardWrite→first indication ≤ 500 ms including signing; LAN uplink request ≤ 150 ms.

## 12. Host tools to create (all under `Embedded/tools/`)

`preflight.sh`, `keygen.py`, `enroll_key.py`, `contract_probe.py`, `contract_test.py`, `push_dummy.py`, `fake_phone.py` (BLE: full flow + `glucose`, `bp`, `scenario` subcommands), `omron_bridge.py` (wraps `omblepy` with `-d HEM-7600T -m 28:FF:B2:C4:EE:C6`, `-n` unread; `--sim-omron`), `mock_backend.py` (configurable 409/retry/rejected/401/delay), `serial_cli.py` (drive the debug CLI + capture logs), `pull_log.py`, `run_all.sh`, `soak.sh`.

## 13. Deliverables and final report

Files: `Embedded/README.md` (build/flash/wire/run, safety, the I2C two-bus note, NFC-enable steps), `docs/{CONTRACT,ASSUMPTIONS,BACKEND_GAPS,SECURITY,PROTOCOL}.md`, `PROGRESS.md`, `SMOKE_RESULTS.md`, `LATENCY_REPORT.md`, `OPTIMIZE_LOG.md`, `platformio.ini`, `include/`, `src/`, `lib/{core,hal,drivers,sim}/`, `test/`, `tools/`.
Final message must contain: (1) the SYSTEM IN CHECK banner, (2) PASS/FAIL/SKIPPED counts, (3) what is SIM vs REAL right now, (4) BLOCKED list, (5) before/after latency table, (6) every deviation from this command (e.g. critical bypass, two I2C buses, backend gaps), (7) exact commands for the human to flash and run the demo.

## 14. Extra ideas the agent should also implement (cheap, high value)
* Scenario player with deterministic seeds (`scenario g|y|r`, `--seed N`) so demos and tests are repeatable.
* Flight-recorder log (Section 7) + `status` one-screen summary: sensors REAL/SIM, queue depths, heap min-free, outbox counts, last push result, uptime, reset reason.
* Time integrity: tag each encounter's `ts` source (RTC / TimeSync / unsynced); warn if RTC lost power; never sign with an unset clock.
* Heap watchdog: log if min-free heap < 30 KB (WiFi+BLE+TLS are tight).
* Duplicate-measurement guard: same pid + same vitals within 60 s → one encounter.
* Demo mode `-DDEMO=1`: boot banner with checklist of the six vitals and green/red status for each, so a judge sees system health instantly.
