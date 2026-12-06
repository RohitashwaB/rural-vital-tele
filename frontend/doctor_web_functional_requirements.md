# Functional Requirements Specification: Referral Physician (`DOCTOR` Role — Web Workstation)

**System:** Rural Vitals & Cryptographic Triage System (RVT)  
**Platform:** Next.js Web Application (`/doctor/*`)  
**Target Role:** `DOCTOR` (Upazila Health Complex / District Hospital Referral Physician)  
**Backend API Base:** `/api/v1` | **Realtime Stream:** `ws://<host>/ws/alerts/:facility_id`

---

## 1. Role Overview & Security Invariants

The Referral Physician web portal is a NEWS2-scoped clinical workstation designed for high-urgency hospital triage, cryptographic verification of offline village encounters, referral resolution, and rapid prescribing.

* **Facility & Referral Row-Level Security (RLS):** A `DOCTOR` account is strictly bound to an assigned `facility_id` and a verified Bangladesh Medical and Dental Council registration number (`bmdc_reg_no`). The doctor may only view patients, encounters, and referrals routed to their receiving facility (`to_facility_id`) or explicitly assigned to their `user_id`.
* **Zero-Trust Cryptographic Verification:** Every encounter originating from a village edge kit or caregiver app must be verified against ECDSA P-256 device public keys and active revocation lists (`/.well-known/jwks.json`) before clinical reliance.
* **Mandatory Audit Trail:** Every sensitive patient record view, referral mutation, prescription issuance, and SMS dispatch writes an immutable, Zero-PHI entry to `sync_audit.clinical_audit_logs`.

---

## 2. Functional Requirements

### FR-DOC-01: Authentication, Session Lifecycle & Role Isolation
* **FR-DOC-01.1 (Unified Login):** Doctors must authenticate via `POST /api/v1/auth/login` using `identifier` (username, case-insensitive email, or E.164 phone) and `password`.
* **FR-DOC-01.2 (Role & BMDC Enforcement):** Upon login, the client must inspect `user.role === 'DOCTOR'`, route the session to `/doctor`, and block access to `/admin/*` routes (redirecting unauthorized attempts to `/unauthorized`).
* **FR-DOC-01.3 (Token Rotation & Strict Expiry):** Store `access_token` (HS256 JWT) and rotating `refresh_token` securely. Automatically refresh expired access tokens via `POST /api/v1/auth/refresh`. Unlike `CAREGIVER` accounts, `DOCTOR` accounts do **not** receive the 72-hour offline grace window on sync endpoints and must maintain valid tokens when online.

### FR-DOC-02: Real-Time NEWS2 Priority Triage Queue (`/doctor`)
* **FR-DOC-02.1 (WebSocket Subscription):** On dashboard mount, establish a persistent WebSocket connection to `ws://<host>/ws/alerts/:facility_id?token=<JWT>` scoped to the doctor's `facility_id`.
* **FR-DOC-02.2 (Heartbeat & Reconnection):** Respond to server `ping` frames every 30 seconds with `pong` frames, and automatically reconnect using exponential backoff (`1s` → `30s` max) upon connection drop.
* **FR-DOC-02.3 (Sub-200ms Red Alert Fanout & UI Render):** Listen for `TRIAGE_ALERT` (`event: "NEW_RED_REFERRAL"`) frames. Render an immediate, high-contrast audio-visual alert banner (`aria-live="assertive"`) within `<100 ms` of frame receipt and pin the Red referral to row #1 of the triage queue.
* **FR-DOC-02.4 (Deterministic Severity Ordering):** Fetch the facility referral queue via `GET /api/v1/referrals` and enforce strict clinical sorting:
  1. Primary sort by `effectiveTier`: `RED` (`NEWS2 >= 7` or any single parameter `= 3`) $\rightarrow$ `YELLOW` (`NEWS2 5–6`) $\rightarrow$ `GREEN` (`NEWS2 0–4`).
  2. Secondary sort by wait time: `referredAt` ascending (longest-waiting patients first within the same tier).
* **FR-DOC-02.5 (Queue Filtering):** Allow doctors to filter the queue by `status` (`OPEN`, `IN_CONSULTATION`, `REASSIGNED`, `COMPLETED`, `CANCELLED`), `tier` (`RED`, `YELLOW`, `GREEN`), and `assigned_doctor_id`.

### FR-DOC-03: Offline Walk-In Smart Card Scanning & Local Verification
* **FR-DOC-03.1 (Dual-Mode Hardware Capture):** Provide a `[Scan Walk-In QR/NFC Card]` modal supporting:
  * **Webcam QR Scanning:** Dynamic client-side QR reader (`html5-qrcode`) decoding base64 CBOR payloads or QR serial codes (`qr_serial_code`).
  * **Web NFC Reading:** Browser `NDEFReader` listener reading NTAG215 `nfc_uid_hex` and signed CBOR records.
* **FR-DOC-03.2 (Offline Cryptographic Verification `<15 ms`):** When an offline walk-in patient arrives before village-to-cloud sync completes, verify the CBOR payload locally using Web Crypto API and IndexedDB-cached JWKS (`/.well-known/jwks.json`):
  1. Decode CBOR bytes and verify SHA-256 payload digest.
  2. Check `kid` (device ID) against `revoked_kids` and compare `revoked_at` against the payload's DS3231 RTC timestamp (`recorded_at_rtc`). Reject if revoked prior to signing.
  3. Validate RTC timestamp against clock-skew bounds (`±600s` future tolerance, `≤90 days` age).
  4. Verify raw 64-byte `r||s` ECDSA P-256 signature against the device's cached public key.
* **FR-DOC-03.3 (Online Patient Lookup):** When online, query `GET /api/v1/patients?cardUid=<nfc|qr>` to retrieve the patient's profile, active card status, and last 20 encounters. Flag cards marked `LOST`, `REVOKED`, or `REPLACED`.

### FR-DOC-04: NEWS2-Scoped Patient Clinical View (`/doctor/patients/[patientId]`)
* **FR-DOC-04.1 (Audited Record Access):** Fetch patient details via `GET /api/v1/patients/:id`, triggering a backend `VIEW_VITALS` audit log entry.
* **FR-DOC-04.2 (Cryptographic Provenance Banner):** Display a `CryptoSignatureBadge` indicating signature validity (`VERIFIED`, `FAILED`, `REVOKED_DEVICE`), hardware serial/key ID, and exact DS3231 RTC measurement timestamp.
* **FR-DOC-04.3 (Atomic Vitals & NEWS2 Breakdown):** Display all 8 physiological inputs and subscores:
  * Peripheral oxygen saturation ($SpO_2\%$)
  * Heart rate (`bpm`)
  * Body temperature ($^\circ\text{C}$)
  * Systolic & diastolic blood pressure (`mmHg`) and source (`BLE_GATT_0x1810` vs. `MANUAL_CUFF_ENTRY`)
  * Respiratory rate (`bpm`)
  * Consciousness level (`ACVPU`: `ALERT`, `CONFUSION`, `VOICE`, `PAIN`, `UNRESPONSIVE`)
  * Supplemental oxygen flag (`boolean`)
  * Signal Quality Index (`SQI`, `0–100`)
* **FR-DOC-04.4 (Longitudinal History):** Display historical vital sign trends, prior caregiver/doctor encounters, and active/past prescriptions (`GET /api/v1/prescriptions?patientId=:id`).

### FR-DOC-05: Referral Lifecycle & Triage Tier Resolution (`/doctor/referrals/[referralId]`)
* **FR-DOC-05.1 (Case Assignment):** Claim an open referral or reassign it to another active doctor at the same receiving facility via `PATCH /api/v1/referrals/:id` with `action: "ASSIGN"` or `"REASSIGN"` and `assigned_doctor_id`.
* **FR-DOC-05.2 (Consultation State Transitions):** Transition referrals through `MARK_SEEN` (`IN_CONSULTATION`), `COMPLETE` (`COMPLETED`, setting `resolved_at`), or `CANCEL` (`CANCELLED`). Prevent edits to already `COMPLETED` or `CANCELLED` referrals (`HTTP 409`).
* **FR-DOC-05.3 (Mandatory-Reason Tier Override):** Allow doctors to upgrade or downgrade `effective_tier` (`GREEN`, `YELLOW`, `RED`) via `action: "OVERRIDE_TIER"`, strictly requiring a non-empty clinical justification (`override_reason`, 3–500 chars) while preserving the immutable `initial_tier`.

### FR-DOC-06: Diagnosis & Rapid E-Prescribing
* **FR-DOC-06.1 (Formulary Search & Offline Caching):** Query `GET /api/v1/formulary` (with IndexedDB 30-day offline cache) to search drugs by generic name, brand example, dosage form, strength, and essential drug status (`is_essential_list`).
* **FR-DOC-06.2 (ICD-10 Diagnosis Entry):** Attach an existing `diagnosis_id` or create a new diagnosis inline with `icd10_code` (validated pattern `^[A-Za-z][0-9A-Za-z.]*$`), `diagnosis_title`, `clinical_notes`, and optional `follow_up_date`.
* **FR-DOC-06.3 (Rapid Prescription Composition):** Issue prescriptions via `POST /api/v1/prescriptions` with 1–20 medication items:
  * Support 1-tap dosage schedule chips (`1+0+1`, `1+1+1`, `0+0+1`, or drug `default_sig_code`).
  * Specify `duration_days` (`1–365`), `route` (default `ORAL`), `meal_instruction` (default `AFTER_MEAL`), and auto-calculated `quantity_dispensed`.
  * Generate a unique prescription reference code (`RX-####`) and validity expiration date (`valid_days`, default `7`).

### FR-DOC-07: Zero-PHI Patient SMS Notifications
* **FR-DOC-07.1 (Consent & Ownership Enforcement):** Respect patient `sms_consent` and `phone_ownership` (`PERSONAL`, `SHARED_HOUSEHOLD`, `NONE`) preferences (`PATCH /api/v1/patients/:id/sms-prefs`).
* **FR-DOC-07.2 (Zero-PHI Dispatch):** Send approved notifications (`RX_READY`, `REFERRAL_URGENT`, `FOLLOWUP`) in Bangla (`BN`) or English (`EN`) via `POST /api/v1/sms/dispatch`. Ensure SMS bodies contain **only** opaque reference codes (`RVT-####`) and never patient names, diagnoses, or phone numbers.