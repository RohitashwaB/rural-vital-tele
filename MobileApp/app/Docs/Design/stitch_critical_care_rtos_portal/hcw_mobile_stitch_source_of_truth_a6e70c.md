# Healthcare Worker (HCW) Mobile App — Stitch Source of Truth (`HCW_MOBILE_STITCH_v2.0`)

**System:** Rural Vitals & Cryptographic Triage System (RVT)  
**Target Roles:** `CAREGIVER` (Village CC / Union Sub-Centre CHW) & `DOCTOR` (Clinic / Hospital Mobile Rounds)  
**Platform:** Native Android Application (Kotlin + Jetpack Compose + Room SQLite + CameraX ML Kit + BLE GATT + Android Keystore)  
**Backend API Base:** `/api/v1` | **Offline Grace:** Up to `72 Hours` (`OFFLINE_GRACE_SECONDS = 259200`)  
**Theme:** Spacious, Non-Compact, High-Contrast White & Clinical Green

---

## 1. Core Objectives & Visual Design System

1. **Speed & Offline Resilience in Rural Clinics:**
   * Engineered for zero-connectivity village visits and busy Upazila clinic intake, pairing over BLE with the ESP32 + FreeRTOS vitals kit, verifying/burning NTAG215 NFC smart cards in `<80 ms`, and routing critical patients to doctors in seconds.
2. **Classic White & Clinical Green Palette (Unified UI Plan):**
   * **Primary Canvas:** `#FFFFFF` (Pure White) for cards and intake forms; `#F8FAF7` (Soft Mint-White) for subtle page background separation.
   * **Primary Brand & Action Green:** `#15803D` (Clinical Forest Green) for primary CTAs, active workspace switches, and verified ECDSA badges; `#DCFCE7` (Light Sage) for subtle highlights.
   * **Text & Borders:** `#0F172A` (High-Contrast Ink) for primary text, `#475569` (Slate) for secondary labels, `#E2E8F0` for clean `1px` borders.
   * **Urgency Badges (Strictly Scoped to NEWS2):** Red (`#DC2626`) for `RED`, Amber (`#D97706`) for `YELLOW`, and Green (`#15803D`) for `GREEN`.
3. **Large Typography & High-Visibility Controls:**
   * Minimum `16px` (`16sp`) body text, `20px–24px` live vital readings, and `52px`-tall primary action buttons.

---

## 2. User Flow Architecture

```text
[H-01: HCW LOGIN SCREEN]
   │  (HCW ID / Phone + Password + Facility -> 72h Offline Grace Supported)
   ▼
[H-02: MAIN LANDING — CLINIC / HOSPITAL WORKSPACE] ── Top Switcher ──┐
   │                                                                 │
   ├── [BRANCH A: AT HOME OR AT CLINIC? (VILLAGE TRIAGE)]            ▼
   │     ├── Scan NFC Card / QR (`GET /patients?cardUid=`)    [H-05: PERSONAL & DOCTOR INFO]
   │     │     ├── Yes NFC -> Authenticate & Load Patient       ├── 1. Name & Role
   │     │     └── No NFC  -> Check DB / Issue New Card         ├── 2. Nurse / CHW ID
   │     │                    (50 Tk Fee -> POST /patients)     ├── 3. Duty Time & Shift
   │     ├── Take Embedded RTOS Vitals Check (ESP32 BLE)        ├── 4. Patients Routed Count
   │     ├── Lock NEWS2 Score + ECDSA P-256 Sign & Burn NFC     ├── 5. Generic Reports & Rx
   │     ├── Counsel Patient (Green / Yellow / Red Tier)        ├── 6. Message to Admin
   │     └── Refer to Clinic / Home Care -> Return to Landing   ├── 7. Enter Doctor NFC Code
   │                                                            ├── 8. View Doctor Patient Roll
   └── [BRANCH B: PATIENT ENTRY & CLINIC ROUTING]               └── 9. Logout
         ├── Patient Intake & Review Criticalities (NEWS2)
         ├── Assign Room & Relevant Specialty Doctor
         ├── Send Room Details & Patient Roll (`POST /referrals`)
         └── Return to Patient Entry
```

---

## 3. Screen-by-Screen Specification

### Screen H-01: HCW Login (`/login`)
* **Purpose:** Fast authentication with support for 72-hour offline field operations.
* **UI Layout & Components:**
  * White login card on `#F8FAF7` canvas with green Rural Vitals emblem and *"Healthcare Worker & Clinic Portal"* subtitle.
  * **Inputs (`52px` height):** `HCW ID / Username` (`identifier`), `Password`, and `Duty Facility` selector.
  * **Primary CTA:** Full-width `#15803D` green **`Login to Workspace`** button (`POST /api/v1/auth/login`), caching encrypted refresh tokens in Android Keystore for up to 72 hours of offline grace.

### Screen H-02: Main Landing — Clinic / Hospital Workspace (`/hcw/home`)
* **Purpose:** Unified operational hub separating village/home triage from hospital/clinic room routing.
* **Top Bar & Switcher:**
  * `#15803D` green top bar showing HCW Name, Facility Name, and sync status (`Online` / `Pending Outbox Count`).
  * Two large top navigation pills: **`Clinic / Hospital Workspace`** (Active Green) | **`Personal & Doctor Info`** (White with green border).
* **Two Primary Action Hubs:**
  1. **At Home or At Clinic? (Village Triage):** Large card with **`Patient Entry — Scan NFC Card`** button (foreground `NfcAdapter` + CameraX QR) and a secondary **`No NFC Card? Check Database / Issue New Card (50 Tk)`** action.
  2. **Clinic & Hospital Patient Entry:** Large card with **`Patient Entry & Clinic Routing`** button to assess incoming criticalities and assign doctor rooms.
* **Emergency Footer Banner:** Highlights any active `RED` triage referral awaiting physician review.

### Screen H-03: Village Triage & Embedded RTOS Vitals Flow (`/hcw/village-triage`)
* **Purpose:** Verify/issue patient smart cards, capture ESP32 vitals over BLE, score NEWS2, and cryptographically sign the NTAG215 card.
* **Workflow Sections:**
  1. **Card Verification or New Card Issuance:**
     * **Yes NFC:** Verifies ECDSA P-256 signature and JWKS revocation status in `<80 ms`, displaying patient demographics.
     * **No NFC:** Checks local SQLite FTS5 / cloud database (`GET /api/v1/patients`); if unregistered, creates an idempotent `UUIDv4` patient record (`POST /api/v1/patients`), records the `50 Tk` card issuance fee, and binds a new NTAG215 NFC UID + QR code.
  2. **Embedded RTOS Vitals Check (ESP32 BLE GATT):**
     * Pairs with the ESP32 + FreeRTOS kit to stream live $SpO_2\%$, Heart Rate, and Body Temp (`0xFFE4`), input BP, Respiratory Rate, ACVPU, and Supplemental $O_2$ (`0xFFE5`), and lock the deterministic NEWS2 score (`0xFFE6`).
  3. **Cryptographic Card Burn & Counseling:**
     * Triggers hardware ECDSA P-256 signing + DS3231 RTC timestamp (`0xFFE7`) to write the tamper-proof CBOR payload onto the NTAG215 card, queues the encounter (`POST /api/v1/sync/push`), displays plain-language counseling for the patient (`GREEN` / `YELLOW` / `RED`), and returns to **Main Landing**.

### Screen H-04: Patient Entry & Clinic Routing (`/hcw/clinic-routing`)
* **Purpose:** Rapid hospital/clinic intake, criticality review, and room assignment to the right specialty doctor.
* **Workflow Sections:**
  1. **Intake & Criticality Assessment:** Displays patient identity, verified NEWS2 score (`RED` / `YELLOW` / `GREEN`), and triggered abnormal parameters.
  2. **Room & Specialty Doctor Assignment:** Searchable dropdown to assign a **Consultation Room** and **Doctor of Relevant Specialty** at the receiving facility (`POST /api/v1/referrals` / `PATCH /api/v1/referrals/:id`).
  3. **Dispatch & Loop:** Tapping **`Send Room Details & Route to Doctor`** pushes the prioritized patient into the doctor's live triage queue (triggering WebSocket `TRIAGE_ALERT` for `RED` cases) and automatically returns to **Patient Entry** for the next arrival.

### Screen H-05: Personal & Doctor Info (`/hcw/profile`)
* **Purpose:** Complete personal hub, clinical telemetry, admin escalation, and doctor-mode quick access.
* **Spacious White-and-Green Cards:**
  1. **Name & Role:** Full name and clinical role (`Community Health Worker` / `Nurse`).
  2. **Nurse / CHW ID:** Assigned staff identifier (`RVT-CHW-####`) and username.
  3. **Duty Time:** Active shift schedule and assigned facility (`GET /api/v1/facilities`).
  4. **Patients Routed & Generic Reports / Prescriptions:** Daily count of patients visited/routed plus access to issued reports and prescriptions (`GET /api/v1/prescriptions`).
  5. **Message to Admin:** Direct issue-reporting form for hardware/NFC kit support or supply requests.
  6. **Doctor NFC Code & Patient Roll Access:** Quick buttons to **`Enter Doctor NFC Code`** and **`View Doctor Patient Roll`** (`GET /api/v1/referrals` sorted `RED` $\rightarrow$ `YELLOW` $\rightarrow$ `GREEN`) for authorized clinical handoffs.
  7. **Logout:** Prominent sign-out button (`POST /api/v1/auth/logout`).