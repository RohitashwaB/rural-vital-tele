# Patient Mobile App — Stitch Source of Truth (`PATIENT_MOBILE_STITCH_v2.0`)

**System:** Rural Vitals & Cryptographic Triage System (RVT)  
**Target Role:** `PATIENT` (Rural Citizen / Patient Portal)  
**Platform:** Native Android Application (Kotlin + Jetpack Compose + Room SQLite)  
**Backend API Base:** `/api/v1` | **Offline Storage:** Room SQLite (`StateFlow` `<30 ms` tab switches)  
**Theme:** Spacious, Non-Compact, High-Contrast White & Clinical Green

---

## 1. Core Objectives & Visual Design System

1. **Maximum Clarity & Simplicity:**
   * Strictly bounded two-tab home layout (`Diagnosis` and `Info`) backed by instant NFC/password login so patients of all literacy levels can check their triage status, contact nearby providers, and view prescriptions effortlessly.
2. **Classic White & Clinical Green Palette (Unified UI Plan):**
   * **Primary Canvas:** `#FFFFFF` (Pure White) for cards and reading panels; `#F8FAF7` (Soft Mint-White) for subtle screen background separation.
   * **Primary Brand & Action Green:** `#15803D` (Clinical Forest Green) for top bars, active tab indicators, and emergency call buttons; `#F0FDF4` / `#DCFCE7` (Light Sage) for subtle callout cards.
   * **Text & Borders:** `#0F172A` (High-Contrast Ink) for primary text, `#475569` (Slate) for secondary labels, `#E2E8F0` for clean `1px` card borders.
   * **Urgency Badges (Strictly Scoped to NEWS2):** Red (`#DC2626`) for `RED`, Amber (`#D97706`) for `YELLOW`, and Green (`#15803D`) for `GREEN`.
3. **Large, Accessible Typography & Touch Targets:**
   * Minimum `16px` (`16sp`) body text, `18px–22px` headings and vitals, and `52px`-tall primary buttons and tabs.
4. **Strict Self-Scoped Privacy (RLS) & Offline Portability:**
   * Patients only access their own `patient_id` records, cached locally in Room SQLite for full offline availability.

---

## 2. User Flow Architecture

```text
[P-01: LOGIN SCREEN]
   ├── Option A: User ID / Phone + Password (POST /api/v1/auth/login)
   └── Option B: Tap NFC Smart Card / Token on Phone Back
         │
         ▼ (Role === 'PATIENT' -> Room SQLite Cache Sync)
[MAIN LANDING: TWO-TAB DASHBOARD]
   ├── Top Header: Patient Greeting + Verified Smart Card Badge
   │
   ├── [TAB 1: DIAGNOSIS (/patient/diagnosis)]
   │     ├── Get Care Now: Nearest Healthcare Provider + Direct Call Button
   │     ├── Get Care at Home: Request Home Visit Action
   │     └── History & Triage Records (Past NEWS2 Tiers, Vitals & Prescriptions)
   │
   └── [TAB 2: INFO (/patient/info)]
         ├── Patient Identity (Name, Age/Sex, Home Village, Blood Group)
         ├── Current State & Care Status (Active NEWS2 Badge & Referral Room)
         ├── Current Medications (Bangla/English 1+0+1 Dosage Schedules)
         └── Active Smart Card Status & Portable QR/NFC Code
```

---

## 3. Screen-by-Screen Specification

### Screen P-01: Login (`/login`)
* **Purpose:** Frictionless entry via password credentials or physical NFC smart card tap.
* **UI Layout & Components:**
  * Clean white card on `#F8FAF7` canvas with Rural Vitals green emblem and *"Patient Mobile Portal"* title.
  * **Password Entry:** `User ID / Phone Number` input (`52px` height), `Password` input (`52px` height), and full-width `#15803D` green **`Login with Password`** button (`POST /api/v1/auth/login`).
  * **NFC Token Tap Card:** High-contrast card with green NFC tap icon (*"Tap NFC Smart Card / Token on Device"*) allowing instant local session unlock via Android `NfcAdapter`.

### Screen P-02: Main Landing — Diagnosis Tab (`/patient/diagnosis`)
* **Purpose:** Immediate access to emergency care contacts and longitudinal triage/prescription history.
* **Header & Tab Switcher:**
  * `#15803D` green top bar displaying patient greeting (*"Hello, Rahima Khatun"*) and `Card Status: Verified` badge.
  * Equal-width `52px` segmented tab bar: **`Diagnosis`** (Active Green) | **`Info`** (Inactive).
* **Content Sections:**
  1. **Get Care Now (Emergency & Home Care):**
     * Soft sage card (`#F0FDF4` with green border) showing the **Nearest Healthcare Provider** (e.g., *Char Rajibpur Upazila Health Complex*), a large `#15803D` **`Call Now`** direct dial button, and a **`Get Care at Home`** request action.
  2. **History & Triage Records:**
     * Reverse-chronological cards showing past encounters (`GET /api/v1/patients/:id`) with color-coded `RED` / `YELLOW` / `GREEN` NEWS2 badges, key vitals ($SpO_2$, Temp, BP), and linked prescriptions (`RX-####` via `GET /api/v1/prescriptions`).

### Screen P-03: Main Landing — Info Tab (`/patient/info`)
* **Purpose:** Clear personal health identity, current care state, active medicines, and portable smart card status.
* **Content Sections:**
  1. **Patient Info Card:** Pure white card with `#15803D` left accent border displaying **Name**, **Age / Sex**, **Home Village / Upazila**, **Blood Group**, and **Emergency Contact**.
  2. **Current State & Care Status:** Displays active NEWS2 triage tier badge and active hospital referral status/room assignment.
  3. **Current Medications:** Expandable list of active medicines showing generic/brand name, visual `1+0+1` schedule, meal timing (`After Meal`), and duration.
  4. **Smart Card & QR Status:** Displays active `nfc_uid_hex`, card status (`ACTIVE` / `REVOKED`), and a high-brightness scannable QR code for offline clinic/pharmacy verification.