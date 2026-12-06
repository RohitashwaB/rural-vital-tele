# Functional Requirements Specification: Patient Portal (`PATIENT` Role — Android Mobile App)

**System:** Rural Vitals & Cryptographic Triage System (RVT)  
**Platform:** Native Android Application (Kotlin + Jetpack Compose + Room SQLite)  
**Target Role:** `PATIENT` (Rural Citizen / Patient)  
**Architecture Invariant:** Strictly Bounded 4-Tab Navigation (`<30 ms` tab switching) & Offline-First Local Cache

---

## 1. Role Overview & Design Principles

The Patient Android application is engineered for maximum clarity, low-literacy accessibility (Bangla/English localization), and full offline utility in rural Bangladesh where cellular connectivity is intermittent.

* **Strict 4-Landing-Page Boundary:** To prevent navigation confusion, the patient experience is strictly bounded to four primary destinations backed by reactive Room SQLite `StateFlow` observables.
* **Strict Patient Self-Scoping (RLS):** A `PATIENT` account may only read records linked to its own `patient_id` (`user_id` match). Cross-patient queries are blocked at both the API and PostgreSQL Row-Level Security layers.
* **Offline Portability:** Even with zero internet connectivity, a patient can view their cached triage status, review medication schedules, and present a full-brightness, cryptographically signed QR Smart Card at any clinic or pharmacy.

---

## 2. Functional Requirements

### FR-PAT-01: Authentication & Privacy-Scoped Access
* **FR-PAT-01.1 (Patient Login):** Authenticate via `POST /api/v1/auth/login` using registered phone number (`phone_e164`) or `username` (`identifier`) and `password`/PIN.
* **FR-PAT-01.2 (Role Dispatch & Encrypted Session):** Detect `user.role === 'PATIENT'` on login and launch `PatientFourTabNavGraph`. Store access and refresh tokens in Android `EncryptedSharedPreferences` / Android Keystore so cached health records remain accessible offline.
* **FR-PAT-01.3 (Self-Only Data Isolation):** All API requests (`GET /api/v1/patients/:id`, `GET /api/v1/prescriptions`) are strictly scoped to the authenticated patient's own profile (`patient_id`), returning `HTTP 403` for any mismatched identifier.

### FR-PAT-02: Landing Page 1 — Health Summary & Active Triage Status (`/patient/home`)
* **FR-PAT-02.1 (Digital Patient Identity Card):** Display the patient's verified identity summary (`fullName`, `age`/date of birth, `sex`, `bloodGroup`, `villageName`, `upazila`, and active NFC/QR card serial number).
* **FR-PAT-02.2 (Latest Verified NEWS2 Triage Badge):** Display the patient's most recent triage urgency tier (`GREEN`, `YELLOW`, or `RED`) with high-contrast color coding, plain-language status explanation in Bangla/English, and the timestamp of the last clinical encounter.
* **FR-PAT-02.3 (Active Hospital Referral Banner):** When an encounter results in an open referral (`OPEN`, `IN_CONSULTATION`, or `REASSIGNED`), display a prominent referral banner indicating the receiving facility name (`toFacility`), facility tier (e.g., Upazila Health Complex), referral urgency tier, and opaque reference code.

### FR-PAT-03: Landing Page 2 — All Prescriptions Vault (`/patient/prescriptions`)
* **FR-PAT-03.1 (Unified Chronological Prescription Feed):** Retrieve and cache all prescriptions (`GET /api/v1/prescriptions`) issued by both village-level Community Health Workers (`CAREGIVER`) and hospital referral physicians (`DOCTOR`), ordered reverse-chronologically by `issuedAt`.
* **FR-PAT-03.2 (Expandable Medication Cards):** Allow patients to expand any prescription (`RX-####`) to inspect:
  * Prescribing clinician name, role, facility, issue date, and validity expiration date (`validUntil`).
  * Drug generic name, brand example, dosage form, and strength label (e.g., `500mg Tablet`).
  * Clear localized dosage schedules (e.g., `1+0+1` rendered visually as Morning / Noon / Night) and meal instructions (`AFTER_MEAL`, `BEFORE_MEAL`).
  * Duration in days (`durationDays`), administration route (`ORAL`, etc.), total quantity dispensed (`quantityDispensed`), and clinician notes.

### FR-PAT-04: Landing Page 3 — Diagnosis & Vitals History (`/patient/diagnosis`)
* **FR-PAT-04.1 (Plain-Language Diagnosis Summaries):** Display confirmed clinical diagnoses linked to encounters and prescriptions, showing the `diagnosisTitle`, `icd10Code`, physician `clinicalNotes`, and scheduled `followUpDate`.
* **FR-PAT-04.2 (Historical Vital Sign Records):** Display a chronological history of verified vital sign measurements captured by edge devices:
  * Oxygen saturation ($SpO_2\%$)
  * Heart rate (`bpm`)
  * Body temperature ($^\circ\text{C}$)
  * Blood pressure (`systolic / diastolic mmHg`)
  * Respiratory rate (`bpm`) and NEWS2 total score

### FR-PAT-05: Landing Page 4 — Portable QR Smart Card (`/patient/qr-card`)
* **FR-PAT-05.1 (Full-Brightness QR Rendering):** Automatically maximize screen brightness when `/patient/qr-card` is active to ensure reliable optical scanning under harsh outdoor or dim clinic lighting.
* **FR-PAT-05.2 (Cryptographically Signed Offline Payload):** Render a high-contrast QR code encoding the patient's `qr_serial_code` alongside their latest signed CBOR encounter and prescription summary, allowing any hospital doctor, caregiver, or pharmacist to scan and verify the record offline in `<80 ms`.
* **FR-PAT-05.3 (Card Status Indicator):** Display the physical/digital card status (`ACTIVE`, `LOST`, `REVOKED`, `REPLACED`) and alert the patient if a lost card has been revoked and requires replacement at a clinic.

### FR-PAT-06: Offline Cache, Background Sync & Performance Budgets
* **FR-PAT-06.1 (Sub-30ms Tab Switching):** Read all four landing destinations directly from local Room SQLite `StateFlow` observables so switching between Home, Prescriptions, Diagnosis, and QR Card completes in `<30 ms` with zero network blocking.
* **FR-PAT-06.2 (Background Delta Refresh):** Whenever internet connectivity is restored, silently refresh patient demographics, cards, encounters, referrals, and prescriptions in the background without interrupting active screen usage.
* **FR-PAT-06.3 (Zero-PHI SMS Alignment):** Reflect the patient's configured SMS preferences (`sms_consent`, `sms_language` `BN`/`EN`, `phone_ownership`) so basic feature-phone alerts (`RX_READY`, `REFERRAL_URGENT`, `FOLLOWUP`) match the reference codes (`RVT-####`) shown in the app.