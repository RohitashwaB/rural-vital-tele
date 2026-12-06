# Functional Requirements Specification: Healthcare Providers (`CAREGIVER` & `DOCTOR` Roles — Android Mobile App)

**System:** Rural Vitals & Cryptographic Triage System (RVT)  
**Platform:** Native Android Application (Kotlin + Jetpack Compose + Room SQLite + CameraX ML Kit + Android Keystore + BLE GATT)  
**Target Roles:**
* **Ground-Level Caregiver (`CAREGIVER`):** Community Health Workers (CHWs) at Village Community Clinics (`VILLAGE_CC`) and Union Sub-Centres (`UNION_SUBCENTRE`).
* **Hospital-Level Physician (`DOCTOR`):** Referral Doctors at Upazila Health Complexes (`UPAZILA_UHC`) and District Hospitals (`DISTRICT_HOSPITAL`).

---

## 1. Role Overview & Latency-Budgeted Engineering Scope

The Healthcare Provider mobile application operates as an offline-first distributed edge client. Ground-level `CAREGIVER` users rely on it in zero-connectivity villages to pair with ESP32 vitals hardware, score NEWS2 urgency, cryptographically burn patient NFC/QR smart cards, and issue prescriptions in under 15 seconds. Hospital-level `DOCTOR` users rely on it for mobile ward rounds, instant walk-in card verification, real-time Red triage alerts, and referral resolution.

### Deterministic Mobile Latency Budgets
* **App Cold Start to QR Scanner Ready:** `< 450 ms`
* **New Offline Patient UUIDv4 Registration:** `< 5 ms`
* **QR/NFC Frame Decode + ECDSA P-256 Verification:** `< 80 ms` (`~12 ms` crypto verify)
* **Local Drug Formulary Autocomplete:** `< 16 ms` (`60 fps` via SQLite FTS5 + in-memory prefix trie)
* **End-to-End Rapid Prescription Workflow:** `< 15 seconds` (`< 60 ms` SQLite WAL commit + QR receipt render)

---

## 2. Functional Requirements — Shared & Ground-Level Caregiver (`CAREGIVER`)

### FR-PRV-01: Offline-First Authentication & 72-Hour Caregiver Grace Policy
* **FR-PRV-01.1 (Credential & Biometric Login):** Authenticate via `POST /api/v1/auth/login` using username/phone (`identifier`) and password. Cache encrypted tokens in Android Keystore and support biometric unlock (`BiometricPrompt`) for rapid offline re-entry during clinic hours.
* **FR-PRV-01.2 (Role-Aware Navigation Dispatch):** Route `CAREGIVER` sessions to `CaregiverNavGraph` (Patient Lookup/Scanner, Vitals & NEWS2 Bridge, Rapid Rx Composer, Sync Outbox) and `DOCTOR` sessions to `DoctorMobileNavGraph` (Hospital Triage Queue, Card Scanner, Clinical Review & Rx, Sync Monitor).
* **FR-PRV-01.3 (72-Hour Offline Grace Window):** For `CAREGIVER` roles, support uninterrupted offline encounter capture and deferred sync submission for up to `72 hours` (`OFFLINE_GRACE_SECONDS = 259200`) on sync endpoints (`/api/v1/encounters`, `/api/v1/sync/push`, `/api/v1/sync/pull`).
* **FR-PRV-01.4 (Hardware Key Enrollment):** Generate a non-exportable EC P-256 (`prime256v1`) key pair inside Android Keystore and enroll the SPKI PEM public key via `POST /api/v1/devices` so local caregiver records and prescriptions are cryptographically signed.

### FR-PRV-02: Instant Patient Lookup, Offline Registration & NFC/QR Smart Card Operations
* **FR-PRV-02.1 (Pre-Warmed CameraX QR & Foreground NFC):** Pre-warm `ProcessCameraProvider` asynchronously on app boot (`<450 ms`) and register foreground `NfcAdapter` dispatch to immediately read NTAG215 `nfc_uid_hex` or ML Kit QR barcodes (`<80 ms`).
* **FR-PRV-02.2 (Offline Cryptographic Card Verification):** Decode scanned CBOR payloads locally and verify against the cached JWKS (`/.well-known/jwks.json` stored in Room/EncryptedPrefs):
  1. Reject any signature whose `kid` appears in `revoked_kids` at or after `revoked_at`.
  2. Validate DS3231 RTC timestamp (`recorded_at_rtc`) against skew bounds (`±600s` future, `≤90 days` age).
  3. Verify raw 64-byte `r||s` ECDSA P-256 signature over SHA-256(CBOR) via Android Keystore / Conscrypt.
  4. When online, query `GET /api/v1/patients?cardUid=<value>` and block operations on `LOST`, `REVOKED`, or `REPLACED` cards.
* **FR-PRV-02.3 (Instant Local FTS5 Patient Search):** Search cached patient records offline in `<16 ms` by prefix matching on `full_name`, `phone_e164`, `village_name`, or `patient_id`.
* **FR-PRV-02.4 (Idempotent Offline Patient Registration):** Register new patients offline in `<5 ms` by generating a client-side `UUIDv4` (`patient_id`), capturing demographics (`full_name`, `date_of_birth`, `sex`, `blood_group`, `phone_e164`, `village_name`, `upazila`, `emergency_contact_phone`), hashing optional `nid_or_brn`, binding an NTAG215 NFC UID / QR serial code, and recording `sms_consent` (`phone_ownership !== NONE`), `sms_language` (`BN`/`EN`), and optional 4-digit `sms_pin`. Queue for idempotent `POST /api/v1/patients` sync.

### FR-PRV-03: Ground-Level ESP32 BLE Vitals Bridge & Smart Card Signing (`CAREGIVER`)
* **FR-PRV-03.1 (BLE GATT Peripheral Pairing):** Connect over Bluetooth Low Energy to the ESP32 + FreeRTOS vitals kit:
  * **Stream Live Vitals (`Characteristic 0xFFE4`):** Receive real-time $SpO_2\%$, heart rate (`bpm`), body temperature ($^\circ\text{C}$), and Signal Quality Index (`SQI`).
  * **Write Manual Clinical Inputs (`Characteristic 0xFFE5`):** Transmit caregiver-measured systolic/diastolic BP (`BLE_GATT_0x1810` or `MANUAL_CUFF_ENTRY`), respiratory rate (`bpm`), consciousness level (`ACVPU`), and supplemental oxygen flag (`boolean`) to the edge kit.
* **FR-PRV-03.2 (Deterministic NEWS2 Triage Scoring):** Compute and lock the NEWS2 total score (`0–20`) and urgency tier (`GREEN`, `YELLOW`, `RED`) using the locally cached active ruleset thresholds (`redScoreThreshold = 7`, `yellowScoreThreshold = 5`, `singleParamRed = true`, `Characteristic 0xFFE6`) so edge scores match server validation 100%.
* **FR-PRV-03.3 (Hardware ECDSA Signing & NTAG215 Card Burn):** Trigger `Characteristic 0xFFE7` on the ESP32 kit to sign the canonical CBOR encounter payload with its hardware ECDSA P-256 key + DS3231 RTC timestamp (`r||s` 64-byte signature) and write the tamper-proof artifact onto the patient's NTAG215 NFC card while saving a copy to the mobile Room outbox.

### FR-PRV-04: Ultra-Fast Prescription Composer (`<15 Seconds` End-to-End)
* **FR-PRV-04.1 (Zero-Latency FTS5 Formulary Autocomplete):** Search the locally synced `drug_formulary` (`~1,200` essential medicines) via an in-memory prefix trie backed by SQLite FTS5 in `<16 ms` with zero network dependency.
* **FR-PRV-04.2 (1-Tap Clinical Primitives):** Accelerate prescribing for high-volume rural clinics using:
  * Pre-built ICD-10 diagnosis macros (`icd10_code`, `diagnosis_title`, `follow_up_date`).
  * 1-tap regimen chips (`1+0+1`, `1+1+1`, `0+0+1`).
  * 1-tap duration chips (`3d`, `5d`, `7d`, `14d`) and meal instruction toggles (`AFTER_MEAL`, `BEFORE_MEAL`).
* **FR-PRV-04.3 (Atomic Outbox Commit & QR Receipt `<60 ms`):** Sign the prescription digest with the provider's Android Keystore key, commit `prescriptions`, `prescription_items`, and outbox entries in a single SQLite WAL transaction, and immediately display a scannable patient QR receipt (`RX-####`).

---

## 3. Functional Requirements — Hospital-Level Physician (`DOCTOR` Mobile Extensions)

### FR-PRV-05: Hospital Referral Queue, WebSocket Alerts & Escalation (`DOCTOR`)
* **FR-PRV-05.1 (Real-Time Red Alert Push Notifications):** When connected at an Upazila or District hospital, maintain a WebSocket connection (`ws://<host>/ws/alerts/:facility_id?token=<JWT>`) with 30-second heartbeats to receive `TRIAGE_ALERT` (`NEW_RED_REFERRAL`) events and trigger immediate high-priority mobile notifications.
* **FR-PRV-05.2 (Facility Triage Queue & Walk-In Verification):** View incoming referrals (`GET /api/v1/referrals`) sorted `RED` $\rightarrow$ `YELLOW` $\rightarrow$ `GREEN`, or scan walk-in patient NTAG215/QR cards at the bedside to verify village encounters offline before cloud sync finishes.
* **FR-PRV-05.3 (Referral Resolution & Counter-Prescribing):** Claim/assign referrals (`ASSIGN` / `REASSIGN`), mark patients seen (`MARK_SEEN`), override initial triage tiers with mandatory clinical reasons (`OVERRIDE_TIER`), issue hospital counter-prescriptions (`POST /api/v1/prescriptions`), and close referrals (`COMPLETE` / `CANCEL`).
* **FR-PRV-05.4 (Zero-PHI Family SMS Dispatch):** Trigger `REFERRAL_URGENT`, `RX_READY`, or `FOLLOWUP` SMS notifications (`POST /api/v1/sms/dispatch`) containing only opaque reference codes (`RVT-####`) when patient `sms_consent` is active.

---

## 4. Functional Requirements — Bidirectional Offline-to-Cloud Sync Engine (Both Roles)

### FR-PRV-06: Outbox Queue, Batch Push & Monotonic Delta Pull
* **FR-PRV-06.1 (Sync Outbox Monitor):** Display a persistent `PendingCountBadge`, last successful sync timestamp, and a manual `[Sync Now]` trigger alongside automated `WorkManager` background sync constraints.
* **FR-PRV-06.2 (Idempotent Batch Push):** Upload up to `50` signed CBOR encounters per request (`POST /api/v1/sync/push`, total payload `< 1 MiB`) using client-generated `encounter_id` UUIDv4 idempotency keys. Handle item-level statuses (`ACCEPTED`, `DUPLICATE`, `RETRY` with exponential backoff, and `REJECTED` with diagnostic reason display).
* **FR-PRV-06.3 (Monotonic `sync_seq` Delta Pull):** Execute incremental downstream sync via `GET /api/v1/sync/pull?since=<last_sync_seq>` (maintaining per-entity cursors for `patients`, `cards`, `encounters`, `referrals`, and `prescriptions` stored as 64-bit `Long`/strings to prevent precision loss).
* **FR-PRV-06.4 (Security & Ruleset Synchronization):** Automatically apply delta pull updates to local Room tables, update the cached `drug_formulary`, adopt any newly published `latest_ruleset` (`sha256_digest`), and immediately purge trust for any device listed in `revoked_devices` / `/.well-known/jwks.json`.