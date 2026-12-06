# Admin Web Workstation — Stitch Source of Truth (`ADMIN_WEB_STITCH_v2.0`)

**System:** Rural Vitals & Cryptographic Triage System (RVT)

**Target Role:** `ADMIN` (System Administrator — Institutional, Hardware & Clinical Governance)

**Platform:** Next.js Web Workstation (`/admin/*`)

**Backend API Base:** `/api/v1` | **Public Key Distribution:** `/.well-known/jwks.json`

**Theme:** Minimalist, Spacious, Non-Compact White & Clinical Green

---

## 1. Core Objectives & Design Principles

1. **Instant Operational Clarity First:**
   * Every screen prioritizes unmistakable system state—who is enrolled, which devices are trusted or revoked, what clinical ruleset is active, and whether any security rejections occurred—without cluttered dashboards or decorative charts.
2. **Spacious, Non-Compact Layout:**
   * Generous whitespace (`24px–32px` card padding, `20px` vertical gaps between rows/cards, clean single- or 2-column reading grids) matching the Doctor workstation so administrators never squint at dense grids.
3. **Large, Accessible Typography:**
   * Minimum `16px` (`1rem`) body text, `18px–20px` primary row values, `24px–28px` section headings, and `48px+` tall clickable buttons, inputs, and dropdowns.
4. **Classic White & Clinical Green Palette (Identical Theme):**
   * **Primary Canvas:** `#FFFFFF` (Pure White) for cards, forms, and tables; `#F6FAF7` (Soft Mint-White) for subtle background separation.
   * **Primary Brand & Action Green:** `#15803D` (Clinical Forest Green) for primary buttons, active tabs, and healthy/active badges; `#DCFCE7` (Light Sage Green) for subtle row highlights and active states.
   * **Text & Borders:** `#0F172A` (High-Contrast Ink) for primary text, `#475569` (Slate) for secondary labels, `#CBD5E1` for clean `1px` card borders.
   * **Alert Accents (Strictly Scoped to Revocations & Rejections):** High-contrast Red (`#DC2626`) for `REVOKED` devices, `BLOCKED_NO_CONSENT`, and gateway signature rejections.
5. **Straightforward Password Authentication:**
   * Strictly password-based login (`identifier` + `password` via `POST /api/v1/auth/login`), keeping authentication minimal and consistent across web roles.
6. **Zero-Bloat Governance:**
   * Only endpoints and controls backed by verified server contracts—no fake metrics, no unsupported template creation/deletion mutations, and zero PHI exposure in audit or SMS logs.

---

## 2. Complete User Flow Architecture

```text
[1. LOGIN (/login)]
   │  (Simple Identifier + Password -> POST /api/v1/auth/login)
   ▼
[2. ADMIN WORKSPACE (/admin)] ─── Clean Top Navigation Bar ───┐
   │                                                          │
   ├── [A. OVERVIEW (/admin)]                                 │
   │     ├── Live Infrastructure Status (DB, Redis, WS)       │
   │     ├── Active Facilities Directory                      │
   │     └── Gateway Rejection Log Summary                    │
   │                                                          │
   ├── [B. USERS (/admin/users)]                              │
   │     ├── Filterable Directory (Role, Facility, Search)    │
   │     └── Provision User Form (BMDC & Facility Enforced)   │
   │                                                          │
   ├── [C. DEVICES & KEYS (/admin/devices)]                   │
   │     ├── Enrolled ESP32 / Edge Hardware Registry          │
   │     ├── Enroll ECDSA P-256 Public Key (PEM)              │
   │     └── Immediate Key Revocation (-> /.well-known/jwks)  │
   │                                                          │
   ├── [D. NEWS2 RULESETS (/admin/rulesets)]                  │
   │     ├── Active Ruleset Banner & Version History          │
   │     └── Publish Signed Thresholds (SHA-256 + Admin Sig)  │
   │                                                          │
   ├── [E. SMS GOVERNANCE (/admin/sms-governance)]            │
   │     ├── Approved Zero-PHI Templates (BN & EN)            │
   │     └── SMS Delivery & Consent Audit Logs                │
   │                                                          │
   └── [F. AUDIT LEDGER (/admin/audit)] ────► [LOGOUT]        │
         └── Immutable Append-Only Access Log (Zero-PHI) ─────┘
```

---

## 3. Screen-by-Screen Specification

### Screen 1: Login (`/login`)
* **Route:** `/login` (Shared Public Auth Shell)
* **Purpose:** Clean, distraction-free password sign-in for system administrators.
* **UI Layout & Components:**
  * Centered pure white card (`max-width: 480px`, `32px` padding) on `#F6FAF7` background with a `#15803D` green top accent bar.
  * **Field 1 — Identifier:** Label *"Username, Email, or Phone"*, height `52px`, font size `18px`.
  * **Field 2 — Password:** Label *"Password"*, height `52px`, font size `18px`, with show/hide toggle.
  * **Primary CTA:** Full-width `#15803D` green **`Sign In`** button (`52px` height, `18px` bold white text).
* **API & Auth Contract:**
  * Submits `POST /api/v1/auth/login` with `{ identifier, password }`.
  * Verifies `user.role === 'ADMIN'`; stores `access_token` and rotating `refresh_token`; redirects to `/admin`.
  * Blocks non-admin roles via middleware and `RoleGuard` (`/unauthorized`).

---

### Screen 2: System Health & Overview (`/admin`)
* **Route:** `/admin`
* **Purpose:** At-a-glance confirmation that core services, facilities, and cryptographic ingestion are healthy.
* **Top Navigation Header:**
  * System title (*Rural Vitals — Admin Governance*), live health pill (`Healthy` in green), clean horizontal tab bar (`Overview`, `Users`, `Devices`, `Rulesets`, `SMS`, `Audit`), and a **`Logout`** button (`POST /api/v1/auth/logout`).
* **Spacious Content Sections (`24px` Padding, `20px` Gaps):**
  1. **Core Service Health (`GET /api/v1/healthz`):** Four large white status cards showing PostgreSQL status, Redis status, active WebSocket connections, and server uptime/memory.
  2. **Facility Directory (`GET /api/v1/facilities`):** Clean list showing active facilities grouped by tier (`VILLAGE_CC`, `UNION_SUBCENTRE`, `UPAZILA_UHC`, `DISTRICT_HOSPITAL`), Upazila, District, and `ACTIVE` green badge.
  3. **Gateway Rejection Watch (`sync_audit.gateway_rejections`):** Clear summary of rejected edge packets categorized by `INVALID_ECDSA_SIG`, `REVOKED_DEVICE`, `STALE_RULESET`, `CLOCK_SKEW`, `SCORE_MISMATCH`, and `INVALID_PAYLOAD`.

---

### Screen 3: User & Role Provisioning (`/admin/users`)
* **Route:** `/admin/users`
* **Purpose:** Create and manage `DOCTOR`, `CAREGIVER`, `PATIENT`, and `ADMIN` accounts with strict licensing and facility rules.
* **Section 3A — Filter & User List (`GET /api/v1/users`):**
  * Large search input (`48px` height) + Role dropdown (`All Roles`, `DOCTOR`, `CAREGIVER`, `PATIENT`, `ADMIN`) + Facility dropdown.
  * Spacious user cards/rows (`18px` full name, username, E.164 phone, assigned facility, BMDC reg number for doctors, and green `ACTIVE` / red `INACTIVE` badge).
* **Section 3B — Provision New User Drawer / Card (`POST /api/v1/users`):**
  * **Role Dropdown (`48px`):** `DOCTOR`, `CAREGIVER`, `PATIENT`.
  * **Identity Fields:** `full_name`, `username` (`3–64` chars), `phone_e164` (`+[1-9]\d{7,14}`), optional `email`, and `password` (`≥10` chars with at least 1 letter and 1 digit).
  * **Conditional Governance Fields:**
    * **Assigned Facility Dropdown (`facility_id`):** Required for `DOCTOR` and `CAREGIVER`.
    * **BMDC Registration Number (`bmdc_reg_no`):** Strictly required when `role === 'DOCTOR'`.
  * **Submit CTA:** Solid `#15803D` green **`Create Account`** button (`52px` height).

---

### Screen 4: Edge Hardware & Cryptographic Key Lifecycle (`/admin/devices`)
* **Route:** `/admin/devices`
* **Purpose:** Enroll ESP32 vitals kits / mobile signing keys and immediately revoke compromised hardware.
* **Section 4A — Device Registry (`GET /api/v1/devices`):**
  * Filter dropdown by status (`All`, `ACTIVE`, `SUSPENDED`, `REVOKED`) and facility.
  * Spacious cards displaying `hardware_serial` (`20px` bold), assigned facility, assigned CHW, `firmware_version`, `jwkThumbprint`, enrollment timestamp, and green `ACTIVE` or red `REVOKED` badge.
* **Section 4B — Enroll New Device (`POST /api/v1/devices`):**
  * **Inputs (`48px` height):** `hardware_serial`, `assigned_facility_id` dropdown, optional `assigned_chw_id` dropdown (filtered to staff at that facility), `firmware_version`, and SPKI PEM ECDSA P-256 public key textarea (`public_key_pem`).
  * **Submit CTA:** Solid `#15803D` green **`Enroll Device Key`** button (`52px` height), immediately publishing the JWK to `/.well-known/jwks.json`.
* **Section 4C — Immediate Key Revocation (`POST /api/v1/devices/:id/revoke`):**
  * Clicking **`Revoke Key`** on an active device opens a simple confirmation dialog requiring a mandatory `reason` (`3–500` chars).
  * Immediately marks the device `REVOKED` with a `revoked_at` timestamp in `/.well-known/jwks.json` (`revoked_kids`) and delta sync pulls so offline apps reject new signatures from that hardware.

---

### Screen 5: Clinical NEWS2 Ruleset Versioning (`/admin/rulesets`)
* **Route:** `/admin/rulesets`
* **Purpose:** Manage versioned NEWS2 scoring thresholds so field kits and the cloud gateway evaluate urgency identically.
* **Section 5A — Active Ruleset Banner (`GET /api/v1/triage/ruleset`):**
  * Prominent white-and-green card displaying the active `versionTag` (e.g., `NEWS2-BD-1.0.0`), `redScoreThreshold` (`7`), `yellowScoreThreshold` (`5`), `singleParamRed` (`true`), `publishedAt`, and canonical `sha256Digest`.
* **Section 5B — Publish New Ruleset Version (`POST /api/v1/triage/ruleset`):**
  * **Inputs:**
    * `version_tag` (`3–64` chars, e.g., `NEWS2-BD-1.1.0`)
    * `redScoreThreshold` (`1–20`, default `7`)
    * `yellowScoreThreshold` (`1–19`, default `5` — validated `< redScoreThreshold`)
    * `singleParamRed` toggle (`boolean`, default `true`)
    * `admin_signature_b64` cryptographic signature input
  * **Primary CTA:** Solid `#15803D` green **`Publish Active Ruleset`** button (`52px` height), atomically activating the new ruleset while preserving prior versions (`GET /api/v1/triage/rulesets`) for historical encounter audits.

---

### Screen 6: Zero-PHI SMS Governance (`/admin/sms-governance`)
* **Route:** `/admin/sms-governance`
* **Purpose:** Inspect approved Zero-PHI SMS templates and monitor BTRC gateway delivery without exposing patient health data.
* **Section 6A — Approved Templates (`GET /api/v1/sms/templates`):**
  * Read-only spacious cards displaying active Bangla (`BN`, `UCS2_BN`, `70/67`-char segment limit) and English (`EN`, `GSM7_EN`, `160/153`-char segment limit) templates (`RX_READY`, `REFERRAL_URGENT`, `FOLLOWUP`), showing exact `bodyTemplate` with `{ref}` opaque placeholder (`RVT-####`) and segment counts.
* **Section 6B — SMS Dispatch Audit Logs (`GET /api/v1/sms/logs`):**
  * Filter dropdown by `deliveryStatus` (`All`, `QUEUED`, `SENT_TO_GATEWAY`, `DELIVERED`, `FAILED`, `BLOCKED_NO_CONSENT`).
  * Clean rows showing `templateCode`, `opaqueRefCode`, `maskedPhonePreview`, `segmentCount`, `gatewayProvider`, status pill, and `queuedAt` / `deliveredAt`.

---

### Screen 7: Immutable Clinical Audit Ledger (`/admin/audit`)
* **Route:** `/admin/audit`
* **Purpose:** Verify regulatory confidentiality and inspect append-only access logs across the system.
* **Ledger Grid (`sync_audit.clinical_audit_logs`):**
  * Filter by `actor_role` (`DOCTOR`, `CAREGIVER`, `ADMIN`, `PATIENT`), `action_type`, and date range.
  * Displays `audit_id`, `occurred_at`, `actor_user_id`, `actor_role`, `action_type`, `target_schema.target_table`, `target_record_id`, and operational `metadata_jsonb` (method, path, IP, status code — strictly **Zero-PHI**).

---

## 4. Backend Contract & Design Alignment Checklist

| Screen | Backend Endpoint(s) | Key Contract Invariants |
| :--- | :--- | :--- |
| **Login** | `POST /api/v1/auth/login`, `POST /api/v1/auth/logout` | Sends `{ identifier, password }`; enforces `role === 'ADMIN'`. |
| **Overview** | `GET /api/v1/healthz`, `GET /api/v1/facilities` | Displays live DB/Redis/WS health, 4-tier facilities, and gateway rejection categories. |
| **Users** | `GET /api/v1/users`, `POST /api/v1/users` | Enforces `bmdc_reg_no` for `DOCTOR`, `facility_id` for staff, and `{ data, meta }` pagination. |
| **Devices & Keys** | `GET /api/v1/devices`, `POST /api/v1/devices`, `POST /api/v1/devices/:id/revoke`, `GET /.well-known/jwks.json` | Enrolls `public_key_pem` + `hardware_serial`; revokes with mandatory `reason` and updates `revoked_kids`. |
| **Rulesets** | `GET /api/v1/triage/ruleset`, `GET /api/v1/triage/rulesets`, `POST /api/v1/triage/ruleset` | Validates `yellowScoreThreshold < redScoreThreshold`, computes canonical SHA-256 digest, and signs with `admin_signature_b64`. |
| **SMS Governance** | `GET /api/v1/sms/templates`, `GET /api/v1/sms/logs` | Read-only inspection of approved `UCS2_BN`/`GSM7_EN` templates and Zero-PHI delivery logs. |
| **Audit Ledger** | `sync_audit.clinical_audit_logs` | Append-only operational access trail with zero patient health details in metadata. |