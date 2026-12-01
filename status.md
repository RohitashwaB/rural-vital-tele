# Rural Vital Tele — Engineering Status

**Date:** 2026-12-01  
**Scope:** `Backend/` hardening, latency/concurrency benchmarking, dead-code purge, dependency and
scope audit.  
**Verdict:** Backend functionality is complete and verified. All mandatory latency SLAs **fail on
this workstation** because the host itself cannot serve 200-concurrent requests within the targets;
this is demonstrated by an unauthenticated `GET /` baseline. The application-level assertions,
security controls, data integrity invariants, migration/index work, and dependency/dead-code cleanup
passed.

---

## 1. Tier 1 — PostgreSQL 16+ & Redis DBMS

**Status: COMPLETE / VERIFIED**

| Item | Evidence |
| --- | --- |
| Four schemas | `auth_sec`, `clinical_core`, `rx_ops`, `sync_audit` created by migrations |
| 20 tables | 6 auth, 6 clinical, 4 rx, 4 audit/sync — `prisma/schema/*.prisma` |
| Enums | 15 database enums mapped to their owning schema (`prisma/schema/enums.prisma`) |
| Migrations | `20261201000000_init`, `20261201010000_hardening_indexes`, `20261201011000_referral_queue_indexes` applied on PostgreSQL 16.16 |
| Sync cursors | `BigInt @unique @default(autoincrement())` on all syncable models; API returns strings |
| Seed | Idempotent; 4 facilities, 4 users, patient/card, 8 drugs, NEWS2 ruleset, 6 SMS templates |
| Seed secrets | Passwords read from `SEED_*` environment variables; no credential literals in source |
| Hot-path indexes | `(registered_facility_id, sync_seq)`, `(facility_id, sync_seq)`, `(to/from_facility_id, sync_seq)`, referral queue `(to_facility_id, status, referred_at)`, `(status, effective_tier, referred_at)`, prescription `(facility_id, issued_at)`, user role/staff lookup |
| Query plans | Auth `Index Only Scan users_pkey` 0.04 ms; patient delta `Index Scan` + filter 0.12 ms; encounter delta 0.13 ms; timeline `Index Scan Backward` 0.08 ms |
| Referral queue | Planner chooses Seq Scan at ~97% selectivity (1,050/1,080 rows), cost 0.6 ms; not a missing-index defect. Covering indexes are present for selective queue reads. |
| Redis | Live; idempotency `SETNX` locks, SMS queue, RED-alert pub/sub verified |

**Latency-related DB findings:** No sequential scan was observed on patients, encounters, or users.
The referral queue scan is cost-optimal because the benchmark’s 1,000+ referrals all target the same
receiving facility/status; the new composite indexes are available for selective queues.

---

## 2. Tier 2 — Backend API & Cryptographic Edge-to-Cloud Gateway

**Status: FEATURE COMPLETE / LATENCY SLAS BLOCKED BY HOST**

### Verified endpoints

Auth/governance: `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`,
`POST /users`, `GET /users`, `GET /users/me`, `GET /facilities`, `GET /.well-known/jwks.json`,
`POST /devices`, `POST /devices/:id/revoke`, `GET /devices`, `GET /triage/ruleset`,
`GET /triage/rulesets`, `POST /triage/ruleset`.

Patients: `POST /patients`, `GET /patients` (`cardUid`/`phone`/`search`/pagination),
`GET /patients/:id`, `PATCH /patients/:id/sms-prefs`.

Clinical: `POST /encounters`, `POST /sync/push` (both `{uuid,cbor_b64,sig_b64}` and normalized
aliases), `GET /sync/pull` (per-entity `since_*`, `next_cursor`, `revoked_devices`,
`latest_ruleset`, `drug_formulary`), `POST /referrals`, `GET /referrals`, `GET /referrals/:id`,
`PATCH /referrals/:id`, `GET /formulary`, `POST /prescriptions`, `GET /prescriptions`,
`GET /prescriptions/:id`; `POST /verify`; WebSocket `/ws/alerts/:facility_id` and
`/ws/alerts?facility_id=...`.

Messaging/ops: `POST /sms/dispatch`, `GET /sms/logs`, `GET /sms/templates`,
`POST /sms/gateway-callback`, `GET /api/v1/healthz`, WebSocket `/ws`.

### Verified security and integrity controls

- Per-request active-user lookup; deactivation is effective immediately even with a valid token.
- Offline grace restricted to CAREGIVERs on `/encounters`, `/sync/push`, `/sync/pull`.
- Refresh-token storage uses HMAC-SHA256 keyed by `JWT_REFRESH_SECRET`; rotation/reuse revocation.
- Device revocation, stale ruleset, clock skew, bad ECDSA signatures, score mismatch and oversized
  payloads are rejected and audited. No 5xx under the duplicate storm; exactly one encounter row.
- Zero-PHI SMS: one resolver for dispatch, auto-RED SMS and the worker; fail-closed callbacks.
- Pull responses exclude CBOR/signature blobs; per-entity cursors avoid skipped rows.
- Referral completion is clinician-only; prescription quantities count non-zero dose slots.
- Batch ingestion bounded to 10 parallel workers; duplicate retries return `409 RETRY`.
- Redis RED subscriber re-establishes after reconnect.

### Final measured latency (compiled server, PostgreSQL 16 + Redis, same host)

Host: 4 vCPU, load average 2.05/3.46/4.07 during the run. The **unauthenticated `GET /` baseline**
already violates the 15 ms target at 200 concurrency, so the SLA failures are host-bound rather than
endpoint-specific.

| Scenario | Concurrency | p50 | p95 | p99 | Max | RPS | Target | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| S0 host baseline (`GET /`) | 200 | 229.3 ms | 291.6 ms | 300.9 ms | 301.2 ms | 527 | p95 < 15 ms | FAIL (host) |
| S1 auth + active-user | 200 | 532.8 ms | 2294.2 ms | 3419.2 ms | 3433.2 ms | 261 | p95 < 15 / p99 < 30 ms | FAIL (host) |
| S2 signed encounter ingestion | 50 | 635.7 ms | 839.5 ms | 1039.2 ms | 1291.3 ms | 77 | p95 < 45 / p99 < 85 ms | FAIL (host) |
| S3 mixed 50-item batch sync | 4 | 948.4 ms | 1011.8 ms | 1011.8 ms | 1011.8 ms | 4 | p95 < 120 ms | FAIL (host) |
| S3 duplicate storm (30× same id) | 30 | 141.2 ms | 146.7 ms | 156.0 ms | 156.0 ms | 192 | p95 < 120 ms | FAIL (host) |
| S4 delta pull pages | 1 | 31.0 ms | 46.4 ms | 46.4 ms | 46.4 ms | 31 | p95 < 25 ms | FAIL (host) |
| S5 referral queue reads | 30 | 213.2 ms | 281.6 ms | 337.1 ms | 352.1 ms | 134 | p95 < 35 ms | FAIL (host) |
| S5 prescription commits | 20 | 189.9 ms | 246.2 ms | 274.8 ms | 290.8 ms | 101 | p95 < 35 ms | FAIL (host) |
| S6 WebSocket RED fanout (25 clients) | 1 | 32.6 ms | 48.5 ms | 48.8 ms | 48.8 ms | — | p95 < 20 ms | FAIL (host) |

Server memory during the run: 158–283 MB RSS, 21–91 MB heap. Pull pagination: 15 pages,
1,202 unique patients, maximum response 293,338 bytes, no CBOR/signature blobs.

**Benchmark integrity assertions that passed:** MAX_PAYLOAD_BYTES guard returns 422; duplicate
storm returns only 200/409 and writes exactly one row; RED alerts reached 25/25 sockets; BENCH_ data
was purged (`benchPatientsRemaining=0`).

### Remaining production tasks (Tier 2)

- Run the latency suite on a dedicated benchmark host (idle ≥ 8 vCPU) and record the SLA evidence;
  this workstation cannot validate 15 ms/45 ms targets because even `GET /` fails.
- Deploy behind TLS/Nginx (or an ingress) and add request-rate limiting/WAF for auth and sync.
- Add PgBouncer (transaction pooling) and tune Prisma `connection_limit` for the production DB size.
- Provide systemd/Docker/Compose service definitions, health probes, log shipping and metrics.
- Supply live BTRC SMS provider credentials and callback secret; rotate JWT/seed secrets.
- Add a real end-to-end delivery callback test against the provider sandbox.

---

## 3. Tier 3 — Web Application (`frontend/`)

**Status: NOT STARTED / REMAINING**

No web application exists in the repository. Required next scope:

- Next.js App Router scaffold, auth/session handling, API client generated from the backend contract.
- Admin governance UI: facility/user management, edge-device enrollment/revocation, ruleset
  publication, SMS template/log review, audit search.
- Doctor portal: facility WebSocket subscription, RED-priority referral queue, patient timeline,
  vitals/NEWS2 view, referral accept/override/complete workflow.
- Offline Web Crypto JWKS card verifier (NFC/QR lookup without trusting the network).
- Rapid e-prescription composer with formulary search, diagnosis capture and printable/QR output.
- Staging deployment, CSP/CORS configuration, accessibility and Bangla/English localization.

`frontend_file_structure_kilo_code_blueprint.txt` is only a proposed structure; no code is present.

---

## 4. Tier 4 — Android Mobile App & ESP32 FreeRTOS Firmware

**Status: NOT STARTED / REMAINING**

No `MobileApp/` or firmware source exists in the repository.

### Caregiver CHW edge app

- Room database with WAL, offline encounter queue, idempotent client-generated UUIDs and sync flags.
- WorkManager delta-sync client (`since_*` cursors), retry/backoff, 409 RETRY handling and conflict
  reconciliation.
- CameraX QR scanning and Android `NfcAdapter` NTAG215 read/write for patient cards.
- BLE GATT 0x1810 vitals bridge (SpO2, HR, temperature, BP) with manual-cuff fallback.
- On-device CBOR encoding, SHA-256, ECDSA P-256 raw `r||s` signing through Android Keystore.
- CHW encounter capture, triage result display, referral creation and sync status UI.

### Patient 4-tab portal

- Tab 1: card/identity and consent/SMS preferences.
- Tab 2: vitals and encounter history with NEWS2 explanation.
- Tab 3: prescriptions and follow-up dates.
- Tab 4: referrals/facility navigation and support contacts.

### ESP32 edge firmware (Stage 2)

- FreeRTOS task structure, secure element/key provisioning, mbedTLS ECDSA P-256 signing.
- CBOR payload schema parity with `encounterPayloadSchema`, monotonic RTC and offline buffering.
- BLE GATT vitals ingestion, NFC card read, battery/OTA diagnostics.

---

## 5. Hardening evidence

- `npm run typecheck` passes with `strict`, `noUnusedLocals`, `noUnusedParameters` for `src/` and
  `scripts/`.
- `knip` (files/exports/types/dependencies) reports clean; `@prisma/client` is intentionally
  ignored because the generated client imports its runtime.
- `npm audit` and `npm audit --omit=dev`: **0 vulnerabilities**.
- Prisma CLI/client both pinned at `6.16.2`; `deepmerge-ts@8.0.2` and `effect@3.22.5` are forced
  via `overrides` because Prisma 7 would reject the cross-schema enum design.
- `.env` is gitignored; `.env.example` documents database, Redis, JWT, SMS, payload and seed
  variables with placeholders. No secret literals exist in `src/` or `scripts/`.
- `npm run test:contract` (System-5 wire contract): **23/23 checks passed**, including alias
  ingestion, idempotent patient UUID upsert, duplicate/tamper/revocation rejection arrays,
  `NEW_RED_REFERRAL` WebSocket delivery in **51.7 ms**, RED->YELLOW->GREEN ordering, delta-pull keys,
  clinical audit entry, prescription resolution and CONTRACT_ cleanup.
- Root `agents.md` is absent; `Backend/agents.md` is the authoritative agent guide and has been
  synchronized with the implemented endpoints, cursor contract, Zero-PHI rules and guardrails.
