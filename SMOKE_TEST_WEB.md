# Web Smoke Test Log (2026-12-08)

## Verified & Fixed
### Backend (`http://localhost:4000`)
- **Database seeding (`Backend/scripts/smoke-seed.ts`):** Idempotent re-runs via upsert. `EncounterVitals` (SpO₂, HR, temp, systolic/diastolic BP, resp rate, BP source, SQI) and `EncounterNews2Input` (respiratory rate, O₂ therapy, ACVPU, subscores) are seeded alongside each encounter so `NEWS2 Vitals Breakdown` cards render physiological metrics instead of `No data`. All seeded referrals reset to `status: 'OPEN'`; active OPEN referrals exist across RED, YELLOW, and GREEN tiers for both `Char Rajibpur Upazila Health Complex` and `Char Rajibpur Village Community Clinic`. Stale test prescriptions deleted from prior smoke runs. Verification doctor `dr.ayesha@ruralvital.health` / `Doctor@12345` provisioned at UHC.
- **User soft-deactivation (`PATCH /api/v1/users/:id/status`):** ADMIN-only endpoint accepting `{ is_active }` (snake_case). Blocks self-deactivation (`currentUser.id === targetUser.id`), returns 404 for unknown users, and records `USER_DEACTIVATED` / `USER_REACTIVATED` in `clinical_audit_logs` inside the same transaction. `limit: 50` applied on `/admin/users` list query (backend Zod caps `limit` at 100).
- **INACTIVE account enforcement:** `checkAuth` rejects `!user.is_active` (401 `Account is inactive or no longer exists`) on every authenticated request; `login` rejects `!user.is_active` (401 `Invalid credentials`); `refreshSession` rejects deactivated users (403 `User account is deactivated`). Deactivated accounts cannot log in or continue sessions.
- **Referral back end:** `PATCH /api/v1/referrals/:id` accepts snake_case keys (`assigned_doctor_id`, `to_facility_id`, `reason`) for ASSIGN/REASSIGN/MARK_SEEN/COMPLETE/CANCEL. `GET /api/v1/referrals/:id` now includes `vitals` + `news2` (SpO₂, HR, temp, BP, resp rate, ACVPU, O₂, SQI). `POST /api/v1/prescriptions` permits any authenticated DOCTOR stationed at `from_facility_id`, `to_facility_id`, or assigned to the referral.

### Frontend (`http://localhost:3000`)
- **Array unwrapping:** `apiClient` unwraps `{ success, data }` envelopes so `/admin/facilities`, `/admin/users`, `/admin/sms-governance`, `/doctor` referral queues all render seeded rows instead of empty/"No data" states.
- **RBAC & auth routing:** `middleware.ts` `parseUser` supports all roles (not just ADMIN/DOCTOR), breaking the `/login` ↔ `/doctor` loop. `CAREGIVER`/`CHW`/`NURSE`/`PATIENT` credentials route to `/unauthorized` (mobile-app notice) instead of bouncing; `/unauthorized` allows unauthenticated render and redirects `!user` to `/login`. Dashboard logout now uses `window.location.replace('/login')` to avoid flashing `/unauthorized`.
- **Admin User Directory (`/admin/users`):** All roles (`ADMIN`, `DOCTOR`, `CAREGIVER`, `PATIENT`) render in cards with role badges. ACTIVE badge = emerald/green `success`; INACTIVE badge = muted/gray `outline` with dashed border + tinted background. Each card has a **Deactivate** (ACTIVE) / **Reactivate** (INACTIVE) button aligned right, hidden on the signed-in admin's own card. Deactivation requires a two-step "Confirm deactivate?" tap; list revalidates immediately via React Query cache invalidation. `limit: 50` avoids backend `limit` cap validation error.
- **Per-field Zod errors:** Forms on `/admin/users`, `/admin/devices`, and `/doctor/referrals/[referralId]` (Dispatch Zero-PHI SMS) surface `err.details` per-field instead of generic "Validation failed" banners.
- **Web Crypto ECDSA P-256:** `/admin/devices` device-enrollment PEM generation helper (`P-256` SPKI PEM) wired with per-field validation and clean feedback.
- **Publish Active Ruleset:** `/admin/rulesets` publish mutation handler wired.
- **Referral detail actions:** Assign to Me / Reassign (doctor + facility `z-50` modal, facility-coupled doctor picker — doctors filtered to selected facility, doctor excluded unless transferring facility, facility-only transfers allowed) / Mark In Consultation / Complete / Cancel Referral all wired with exact snake_case payloads, React Query cache invalidation (`['referral', id]` and `['referrals']`), and inline success/error alert banners inside the Case Assignment card.
- **Live `Personal` tab badge:** Doctor layout badge shows live count of referrals assigned to the logged-in doctor (hidden at `0`).
- **Rapid Prescription:** `snake_case` payload mapping (`camelCase` → `snake_case`) so `POST /api/v1/prescriptions` returns `201 Created`; `createPrescription` API errors render above the Cancel / Prescribe & Auto-Print footer buttons and scroll into view on failure.
- **Rx Print Layout:** `window.print()` renders dedicated single-page `#rx-print-slip` slip via `createPortal` + `@media print` (`print:hidden` / `print:block`).
- **SMS Governance:** `/admin/sms-governance` dispatch logs unwrap `GET /api/v1/sms/logs` array properly so `RVT-####` codes, `EN`/`BN` language, and delivery status render.

### Live API Verification (`curl`, http://localhost:4000)
Verified as `admin@ruralvital.health` / `Admin@12345` and `dr.ayesha@ruralvital.health` / `Doctor@12345`:
- `GET /api/v1/users` → all users array, unwrapped, renders in User Directory
- `GET /api/v1/users?role=DOCTOR` (doctor token) → 200, doctor list, no 403
- `GET /api/v1/referrals` → 4 OPEN referrals (RED/YELLOW/GREEN × both facilities) with vitals
- `GET /api/v1/referrals/:id` → `vitals` + `news2` present
- `PATCH /api/v1/referrals/:id` (ASSIGN/REASSIGN/MARK_SEEN/COMPLETE) → 200, snake_case accepted
- `POST /api/v1/prescriptions` → `201 Created` (RX-4236)

### Build
- `cd frontend && npm run build` → 0 errors, 15 pages generated. No dev server left running.

## Remaining Known Issues
- **Hardware & live telemetry hooks:** ECDSA P-256 provenance badge stays at `pending` until ESP32 signed telemetry is connected; JWKS cache status stays `Verifying` until `/.well-known/jwks.json` is served; `WS /ws/alerts/{facilityId}` remains `Offline` until the WebSocket alert gateway is live.
