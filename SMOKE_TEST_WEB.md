# Web Smoke Test Log (2026-12-08)

## Verified & Fixed
- **Local Infrastructure:** PostgreSQL (`5434`), Redis (`6379`), Backend Node.js (`4000`), and Next.js Frontend (`3000`) configured and running locally on Linux Mint.
- **Database Seeding (`Backend/scripts/smoke-seed.ts`):** Resolved Prisma schema mismatches (`sbp_subscore`), foreign key ordering (`P2003`), and unique constraint conflicts to seed facilities, users, edge devices, clinical encounters, NEWS2 inputs, referrals, audit logs, and SMS dispatch logs.
- **RBAC & Navigation:** Verified `/login`, cross-role `/unauthorized` guards, and fixed active tab highlighting (`pathname === '/doctor'` / `pathname === '/admin'`) so `Patient Roll` no longer stays stuck green on subpages.
- **API Array Unwrapping:** Fixed list unwrapping across `/admin/facilities`, `/admin/users`, and `/doctor` referral queue so seeded rows render cleanly.
- **Referral Detail & Rapid Prescription Flow:** Resolved `v.then is not a function` crash on `/doctor/referrals/[referralId]`, fixed modal backdrop/z-index stacking, fixed formulary drug search crashes, isolated per-row medicine search state with duplicate-selection prevention, and mapped `POST /api/v1/prescriptions` payload keys (`camelCase` → `snake_case`) so prescription creation succeeds (`201 Created`).

## Remaining Known Issues (Next Session)
1. **Rx Print Layout (`@media print`):** Clicking **Prescribe & Auto-Print** triggers `window.print()`, but currently prints the open modal/background page rather than a dedicated single-page clinical prescription slip (`print:hidden` / `print:block` layout needs final polish).
2. **Backend Field-Level Validation Surfacing:** Forms on `/admin/users` (Provision New User), `/admin/devices` (Enroll Device Key), and `/doctor/referrals/[referralId]` (Dispatch Zero-PHI SMS) display generic `"Validation failed"` banners instead of rendering per-field Zod validation errors from `err.details`.
3. **Admin Governance Actions:**
   - `/admin/devices`: **Enroll Device Key** requires valid SPKI PEM key formatting and clearer feedback on submission.
   - `/admin/rulesets`: **Publish Active Ruleset** button needs its mutation handler and validation feedback wired up.
4. **Doctor Referral Actions:**
   - **Reassign** button on `/doctor/referrals/[referralId]` needs a facility/doctor selector modal wired to the reassignment endpoint.
   - **Override Tier** needs payload key alignment and cache invalidation so tier updates reflect immediately without reload.
5. **Hardware & Live Telemetry Hooks:**
   - `NEWS2 Vitals Breakdown` cards currently show `No data` where `EncounterVitals` rows are unpopulated, and `ECDSA P-256 provenance` / `JWKS` cache / `WS /ws/alerts` stay in `Verifying...` / `Offline` state until ESP32 signed telemetry and `/api/v1/jwks` endpoints are connected.
