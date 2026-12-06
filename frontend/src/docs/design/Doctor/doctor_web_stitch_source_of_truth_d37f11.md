# Doctor Web Workstation — Stitch Source of Truth (`DOCTOR_WEB_STITCH_v2.0`)

**System:** Rural Vitals & Cryptographic Triage System (RVT)  
**Target Role:** `DOCTOR` (Upazila Health Complex / District Hospital Referral Physician)  
**Platform:** Next.js Web Workstation (`/doctor/*`)  
**Backend API Base:** `/api/v1` | **Realtime Stream:** `ws://<host>/ws/alerts/:facility_id`  
**Theme:** Spacious, Non-Compact, High-Contrast White & Clinical Green

---

## 1. Core Objectives & Design Principles

1. **Instant Patient Clarity First:**
   * Every screen prioritizes human-readable patient identity (**Who is the patient?** Name, Age/Sex, Village, Phone), clinical urgency (**Why are they here?** NEWS2 Tier + abnormal vitals summary), and clear next steps (**What action does the doctor take?**).
2. **Spacious, Non-Compact Layout:**
   * Generous whitespace (`24px–32px` card padding, `20px` vertical gaps between patient cards, maximum 2-column reading grids) so busy referral physicians never squint at cramped data tables or cluttered dashboards.
3. **Large, Accessible Typography:**
   * Minimum `16px` (`1rem`) body text, `18px–22px` patient names and clinical values, `24px–28px` section headings, and `48px+` tall clickable buttons and dropdowns.
4. **Simple White & Clinical Green Palette:**
   * **Primary Canvas:** `#FFFFFF` (Pure White) for cards, forms, and reading surfaces; `#F6FAF7` (Soft Mint-White) for subtle page background separation.
   * **Primary Brand & Action Green:** `#15803D` (Clinical Forest Green) for primary buttons, active tabs, and verified badges; `#DCFCE7` (Light Sage Green) for subtle row highlights and active states.
   * **Text & Borders:** `#0F172A` (High-Contrast Ink) for primary text, `#475569` (Slate) for secondary labels, `#CBD5E1` for clean `1px` card borders.
   * **Clinical Urgency Accents (Strictly Scoped to NEWS2 Tiers):** Red (`#DC2626`) for `RED`, Amber (`#D97706`) for `YELLOW`, and Green (`#15803D`) for `GREEN`.
5. **Straightforward Password Authentication:**
   * Strictly password-based login (`identifier` + `password` via `POST /api/v1/auth/login`), designed cleanly so MFA or biometric authentication can be layered in later without altering the core clinical workflow.
6. **Zero-Typing Treatment Ordering:**
   * Clinical tests, ICD-10 diagnoses, and formulary medicines use structured, searchable dropdowns and 1-tap chips—reserving free-text typing exclusively for clinical notes.

---

## 2. Complete Extended User Flow Architecture

```text
[1. LOGIN (/login)]
   │  (Simple Identifier + Password -> POST /api/v1/auth/login)
   ▼
[2. DOCTOR LANDING (/doctor)] ─── Top Navigation Switcher ───┐
   │                                                        │
   ▼                                                        ▼
[BRANCH A: PATIENT ROLL (/doctor)]                 [BRANCH B: PERSONAL (/doctor/profile)]
   ├── Live WebSocket Red Alert Banner               ├── 1. Doctor Name
   ├── [Scan Walk-In QR / NFC Card] Button           ├── 2. Doc ID / BMDC Reg Number
   ├── Severity Dropdown / Filter Sections:          ├── 3. Notifications (Live WS & Referral Alerts)
   │     1. RED (Top Priority)                       ├── 4. Assigned Hospital (Facility Name & Tier)
   │     2. YELLOW (Latter / Urgent)                 ├── 5. Patient Records:
   │     3. GREEN (Below Red & Yellow)               │       ├── Patients Visited (History)
   │                                                 │       └── Prescriptions Given (History)
   ▼ (Select Patient)                                ├── 6. Logout (POST /api/v1/auth/logout)
[3. PATIENT PORTAL (/doctor/patients/:id)]           └── 7. Message to Admin (Support / Escalation)
   ├── Patient Identity Header & Audit Log Trigger
   ├── Report from HCW (Verified Vitals, NEWS2 Breakdown,
   │   Cryptographic Signature Badge, Historical Trends)
   ├── Referral Action Bar (Assign, Mark Seen, Override Tier + Reason)
   │
   ▼ (Proceed to Treatment)
[4. PATIENT TREATMENT (/doctor/patients/:id/treat)]
   ├── Zero-Typing Dropdown Selectors:
   │     1. Test (Lab / Diagnostic Test Dropdown)
   │     2. Diagnosis (ICD-10 Dropdown + Follow-Up Date)
   │     3. Medicines (Formulary Dropdown + 1+0+1 & Duration Chips)
   ├── Typed Field:
   │     4. Notes (Free-text Clinical Notes & Advice)
   ├── Action: [Prescribe] Button (POST /api/v1/prescriptions)
   │
   ▼ (On Submit)
[5. AUTO PRINTS & LOOP BACK]
   ├── Auto-generates & triggers print dialog for Rx Slip (RX-#### + QR Code)
   ├── Optionally dispatches Zero-PHI SMS (RX_READY -> POST /api/v1/sms/dispatch)
   ├── Marks Referral COMPLETED (PATCH /api/v1/referrals/:id)
   └── Automatically returns Doctor to [BRANCH A: PATIENT ROLL]
```

---

## 3. Screen-by-Screen Specification

### Screen 1: Login (`/login`)
* **Route:** `/login` (Public Auth Shell)
* **Purpose:** Fast, distraction-free password entry for referral doctors.
* **UI Layout & Components:**
  * Centered pure white card (`max-width: 480px`, `32px` padding) on a `#F6FAF7` background with a `#15803D` green top accent bar.
  * **Field 1 — Identifier:** Label *"Username, Email, or Phone"*, input height `52px`, font size `18px`.
  * **Field 2 — Password:** Label *"Password"*, input height `52px`, font size `18px`, with a clear show/hide toggle.
  * **Primary CTA:** Full-width `#15803D` green **`Sign In`** button (`52px` height, `18px` bold white text).
* **API & Auth Contract:**
  * Submits `POST /api/v1/auth/login` with `{ identifier, password }`.
  * Validates `user.role === 'DOCTOR'` and `bmdcRegNo` presence; stores `access_token` and rotating `refresh_token`; redirects to `/doctor`.
  * Blocks `/admin/*` routes via middleware and `RoleGuard` (redirecting to `/unauthorized`).

---

### Screen 2: Doctor Landing — Branch A: Patient Roll (`/doctor`)
* **Route:** `/doctor`
* **Purpose:** Primary workspace where doctors immediately see prioritized patients waiting for consultation.
* **Top Navigation Header:**
  * Displays assigned hospital name (e.g., *Char Rajibpur UHC*) and live connection status pill (`Online` in green).
  * Two large top navigation switches (`48px` height):
    * **`Patient Roll`** (Active: solid `#15803D` green fill, white text)
    * **`Personal`** (Inactive: white fill, `1px` green border, displays unread notification badge)
  * Prominent **`Scan Walk-In QR / NFC Card`** button (`48px` height) for offline walk-in patients.
* **Severity Filter & Ordered Patient Roll:**
  * Large dropdown selector (`48px` height) to filter by tier (`All Priorities`, `Red Only`, `Yellow Only`, `Green Only`) and status (`Open`, `In Consultation`, `Completed`).
  * **Deterministic Severity Ordering (`GET /api/v1/referrals`):**
    1. **RED Section (Pinned at Top):** Spacious white cards (`24px` padding, `20px` gap) with a `6px` solid `#DC2626` left border, large `RED — NEWS2: 9` badge, **Patient Full Name (`22px` bold)**, Age/Sex, Village, wait duration (*e.g., Waiting 12 mins*), and abnormal vital highlights (*e.g., $SpO_2$ 88%, Temp $39.2^\circ\text{C}$*).
    2. **YELLOW Section (Middle):** Cards with amber left border and `YELLOW` badge, Patient Name, Age/Sex, Village, wait time, and triggered parameters.
    3. **GREEN Section (Below Red & Yellow):** Cards with green left border and `GREEN` badge, Patient Name, Age/Sex, Village, and wait time.
  * Clicking any patient card opens **Screen 3: Patient Portal**.
* **Realtime WebSocket & Offline Walk-In Capabilities:**
  * **WebSocket Stream:** Connects to `ws://<host>/ws/alerts/:facility_id?token=<JWT>` with 30-second `ping`/`pong` heartbeats and exponential-backoff reconnection (`1s` $\rightarrow$ `30s`). Upon receiving `TRIAGE_ALERT` (`event: "NEW_RED_REFERRAL"`), plays an alert chime, displays an `aria-live="assertive"` banner within `<100 ms`, and pins the Red patient to row #1.
  * **Walk-In Card Scanner Modal:** Captures webcam QR (`html5-qrcode`) or Web NFC (`NDEFReader`), decodes CBOR locally, verifies raw 64-byte `r||s` ECDSA P-256 signature against IndexedDB-cached JWKS (`/.well-known/jwks.json`) in `<15 ms`, rejects keys in `revoked_kids` (checking `revoked_at` vs. DS3231 RTC timestamp), or queries `GET /api/v1/patients?cardUid=<uid>` when online.

---

### Screen 3: Patient Portal (`/doctor/patients/[patientId]`)
* **Route:** `/doctor/patients/:patientId` (also reachable via `/doctor/referrals/:referralId`)
* **Purpose:** Provide complete clinical clarity on the patient's identity, the Community Health Worker (HCW) field report, and referral status before treatment.
* **Section 3A — Patient Identity Header & Audit Guard:**
  * Displays **Full Name (`26px` bold)**, Age, Sex, Blood Group, Village/Upazila, E.164 Phone, and Smart Card status (`ACTIVE`, `LOST`, `REVOKED`, `REPLACED`).
  * Loading `GET /api/v1/patients/:id` automatically records an immutable `VIEW_VITALS` audit entry in `sync_audit.clinical_audit_logs`.
* **Section 3B — Report from HCW (Cryptographically Verified):**
  * **Cryptographic Provenance Banner:** Large green **`ECDSA P-256 Verified`** badge displaying Device Serial, recording HCW name, and exact DS3231 RTC timestamp.
  * **Spacious Vitals Grid (`20px` bold values):**
    * Peripheral Oxygen Saturation ($SpO_2\%$)
    * Heart Rate (`bpm`)
    * Body Temperature ($^\circ\text{C}$)
    * Systolic & Diastolic Blood Pressure (`mmHg` + `BLE_GATT_0x1810` or `MANUAL_CUFF_ENTRY` badge)
    * Respiratory Rate (`bpm`)
    * Consciousness Level (`ACVPU`: `ALERT`, `CONFUSION`, `VOICE`, `PAIN`, `UNRESPONSIVE`)
    * Supplemental Oxygen (`Yes` / `No`)
    * Signal Quality Index (`SQI`, `0–100`)
  * **NEWS2 Subscore Breakdown & History:** Highlights parameters that triggered Yellow/Red thresholds, plus expandable cards showing previous encounters and prior caregiver/doctor prescriptions (`GET /api/v1/prescriptions?patientId=:id`).
* **Section 3C — Referral Action Bar:**
  * **`Assign to Me`** / **`Reassign`** (`PATCH /api/v1/referrals/:id` with `ASSIGN` / `REASSIGN` + `MARK_SEEN`).
  * **`Override Tier`** (`PATCH /api/v1/referrals/:id` with `OVERRIDE_TIER` selecting `RED`, `YELLOW`, or `GREEN` + mandatory clinical `override_reason`).
  * Primary Green CTA (`52px` height): **`Proceed to Patient Treatment`** $\rightarrow$ navigates to Screen 4.

---

### Screen 4: Patient Treatment (`/doctor/patients/[patientId]/treat`)
* **Route:** `/doctor/patients/:patientId/treat`
* **Purpose:** Ultra-fast, zero-typing clinical ordering using structured dropdowns for tests, diagnoses, and medicines, followed by typed clinical notes and one-click prescribing.
* **Zero-Typing Dropdown Section (Items 1–3, `48px` Tall Selects):**
  1. **Test (Searchable Dropdown):** Multi-select dropdown of standard lab and diagnostic investigations (e.g., *Complete Blood Count (CBC)*, *Chest X-Ray*, *Random Blood Glucose*, *Malaria RDT*, *Urine R/M/E*, *ECG*), rendered as removable green chips.
  2. **Diagnosis (Searchable ICD-10 Dropdown):** Dropdown combining `icd10_code` and `diagnosis_title` (e.g., *J18.9 — Pneumonia, unspecified*), plus an optional `Follow-Up Date` picker.
  3. **Medicines (Formulary Dropdown + Quick Regimen Chips):**
     * Searchable dropdown backed by `GET /api/v1/formulary` (and 30-day IndexedDB offline cache) showing generic name, brand example, dosage form, strength, and essential drug badge.
     * **Dosage Schedule Dropdown / 1-Tap Chips:** `1+0+1`, `1+1+1`, `0+0+1`, `1+0+0` (or drug `default_sig_code`).
     * **Duration Dropdown:** `3 Days`, `5 Days`, `7 Days`, `14 Days`, `30 Days` (`1–365`).
     * **Meal & Route Dropdowns:** `After Meal` / `Before Meal` (`AFTER_MEAL` / `BEFORE_MEAL`), Route (`ORAL`, etc.), and auto-calculated `quantity_dispensed`.
     * **`+ Add Another Medicine`** button to add up to 20 items cleanly.
* **Typed Clinical Notes Section (Item 4):**
  4. **Notes (Free-Text Textarea):** Spacious `16px` text area for physician instructions, warning signs, and patient counseling.
* **Zero-PHI SMS Notification Toggle:**
  * Checkbox (enabled when `patient.smsConsent === true`) to send an `RX_READY` alert (`POST /api/v1/sms/dispatch`) containing only the opaque reference code (`RVT-####`) in Bangla (`BN`) or English (`EN`).
* **Primary Submit Action:**
  * Large `#15803D` green **`Prescribe`** button (`54px` height, `18px` bold text).

---

### Screen 5: Auto Prints & Return Loop
* **Trigger:** Clicking **`Prescribe`** on Screen 4.
* **Automated Execution Sequence:**
  1. **Persist Prescription:** Calls `POST /api/v1/prescriptions` to save the ICD-10 diagnosis, ordered tests, medication items, and notes, generating a unique `prescriptionCode` (`RX-####`) and `validUntil` date.
  2. **Auto-Print Prescription Slip:** Immediately opens a clean, high-contrast black-on-white print layout and invokes `window.print()`. The printed slip includes:
     * Hospital Name, Upazila/District, Date, and `RX-####` Code
     * Doctor Full Name & BMDC Registration Number (`bmdc_reg_no`)
     * Patient Full Name, Age, Sex, and Village
     * Confirmed ICD-10 Diagnosis & Ordered Diagnostic Tests
     * Clear Medication Table (Drug Name, Strength, `1+0+1` Schedule, Meal Timing, Duration, Total Quantity)
     * Typed Clinical Notes & Follow-Up Date
     * Scannable QR Code encoding the `RX-####` verification payload
  3. **Complete Referral & Dispatch SMS:** Marks the patient's referral `COMPLETED` (`PATCH /api/v1/referrals/:id`) and dispatches the Zero-PHI `RX_READY` SMS if toggled.
  4. **Automatic Return Loop:** Automatically navigates the doctor back to **Screen 2: Patient Roll (`/doctor`)** so the next prioritized patient is immediately visible.

---

### Screen 6: Doctor Personal Space (`/doctor/profile`)
* **Route:** `/doctor/profile`
* **Purpose:** Spacious, uncluttered personal hub containing all 7 doctor profile, notification, historical record, administrative messaging, and session controls.
* **Top Navigation Header:**
  * **`Patient Roll`** (Inactive: white fill, green border) | **`Personal`** (Active: solid `#15803D` green fill, white text).
* **7 Structured Cards (`24px` Padding, `20px` Vertical Spacing):**
  1. **Name:** Doctor's full clinical name (`fullName`, `24px` bold) and role badge (`Referral Physician`).
  2. **Doc-ID / Registration Number:** Verified BMDC Registration Number (`bmdcRegNo`) and system username.
  3. **Notifications:** Chronological feed of real-time WebSocket `TRIAGE_ALERT` notices, newly assigned referrals, and system status alerts.
  4. **Assigned Hospital:** Facility Name, Tier Level (`UPAZILA_UHC` / `DISTRICT_HOSPITAL`), Facility Code, Upazila, and District (`GET /api/v1/facilities`).
  5. **Patient Records (Two Clean Sub-Tabs):**
     * **Patients Visited:** Chronological list of patients consulted by this doctor, with one-click navigation to their **Patient Portal**.
     * **Prescriptions Given:** Chronological list of issued prescriptions (`RX-####`, date, patient name, diagnosis, medicine count) with a **`Re-Print Slip`** button.
  6. **Logout:** Prominent sign-out card/button (`POST /api/v1/auth/logout`) that revokes the refresh token, clears local session storage/cookies, and returns to `/login`.
  7. **Message to Admin:** Clean communication form with a **Topic Dropdown** (*Hardware / Card Reader Issue*, *Drug Formulary Request*, *Triage Queue / Routing Issue*, *General Support*) and **Message Textarea** to escalate operational issues to the System Administrator (`ADMIN`).

---

## 4. Flow Diagram Traceability Matrix

| Flow Diagram Node | Stitch Route / State | Key Functional & API Alignment |
| :--- | :--- | :--- |
| **Login** | `/login` | Password-based login (`POST /api/v1/auth/login`) with `DOCTOR` role check and token refresh. |
| **Landing** | `/doctor` | Top switcher between **Patient Roll** and **Personal**, plus **Walk-In QR/NFC Card Scanner**. |
| **Patient Roll $\rightarrow$ Dropdown of Red (Top), Yellow (Latter), Green (Below)** | `/doctor` Queue | Severity filter dropdown + strict ordering (`RED` $\rightarrow$ `YELLOW` $\rightarrow$ `GREEN`, then wait time) + live WebSocket `TRIAGE_ALERT` pinning. |
| **Patient Portal $\rightarrow$ Report from HCW** | `/doctor/patients/:id` | `GET /api/v1/patients/:id` (`VIEW_VITALS` audit log), ECDSA P-256 signature verification badge, 8-parameter NEWS2 vitals grid, and tier override. |
| **Patient Treatment $\rightarrow$ Dropdowns (1. Test, 2. Diagnosis, 3. Medicines) + Typed (4. Notes) $\rightarrow$ Prescribe** | `/doctor/patients/:id/treat` | Zero-typing searchable dropdowns for Tests, ICD-10 Diagnoses, and Formulary Medicines + typed Notes + `POST /api/v1/prescriptions`. |
| **Auto Prints $\rightarrow$ Return to Patient Roll** | Post-Submit Action | Auto-triggers `window.print()` with `RX-####` QR slip, sends Zero-PHI SMS if consented, marks referral `COMPLETED`, and redirects to `/doctor`. |
| **Personal $\rightarrow$ 1. Name, 2. Doc-ID Reg, 3. Notification, 4. Assigned Hospital, 5. Patient Records (Visited & Rx Given), 6. Logout, 7. Message to Admin** | `/doctor/profile` | Spacious white-and-green cards implementing all 7 items with prescription re-printing, admin messaging, and `POST /api/v1/auth/logout`. |