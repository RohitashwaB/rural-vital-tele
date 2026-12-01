# Rural Vital Tele - Backend

Offline-first telemedicine gateway for rural Bangladesh. Community health workers (CHWs) use
ESP32-based edge kits to record vitals. Each encounter is CBOR-encoded, hashed, and ECDSA P-256
signed on-device, then pushed to this gateway. The gateway independently verifies the signature,
recomputes the deterministic NEWS2 score, persists the encounter across four PostgreSQL schemas,
creates referrals, raises real-time RED alerts over WebSocket, and queues Zero-PHI SMS.

## Stack

- TypeScript (strict) + Node.js 20
- Express 4, Helmet, CORS
- Prisma ORM 6.16.2 (pinned; multi-file, multi-schema) + PostgreSQL 16+
- Redis (idempotency locks, SMS dispatch queue, RED-alert pub/sub)
- Argon2id password hashing, JWT access/refresh tokens
- `ws` WebSocket server at `/ws`
- `cborg` 1.10.2 for CBOR (pinned to the CommonJS build)
- Zod request validation

## Layout

```text
Backend/
├── agents.md
├── package.json
├── tsconfig.json
├── .env.example
├── prisma.config.ts
├── knip.json
├── scripts/
│   ├── latency-benchmark.ts        # S0-S6 stress/SLA harness (BENCH_ tagged + purged)
│   └── contract-verify.ts          # System-5 wire-contract E2E suite (CONTRACT_ tagged + purged)
├── prisma/
│   ├── migrations/                 # baseline SQL (created from the schema, applied in tests)
│   └── schema/
│       ├── schema.prisma           # datasource + prisma-client generator -> src/generated/prisma
│       ├── enums.prisma            # all database enums
│       ├── auth_sec.prisma
│       ├── clinical_core.prisma
│       ├── rx_ops.prisma
│       └── sync_audit.prisma
└── src/
    ├── app.ts
    ├── server.ts
    └── app/
        ├── config/index.ts
        ├── lib/{prisma,redis,websocket}.ts
        ├── middleware/{checkAuth,validateRequest,auditLogger,globalErrorHandler,notFound}.ts
        ├── utils/{AppError,catchAsync,jwt,sendResponse,ecdsaVerifier,news2Engine,smsGateway,seed}.ts
        └── module/{auth,user,device,ruleset,patient,sync,referral,prescription,sms}/
```

Each module follows `*.route.ts`, `*.controller.ts`, `*.service.ts`, `*.validation.ts`,
`*.interface.ts`.

## Setup

Prerequisites: Node 20+, PostgreSQL 16+, Redis 6+.

```bash
cd Backend
cp .env.example .env          # set real secrets and DATABASE_URL
npm install
npx prisma generate
npx prisma migrate deploy     # or: npx prisma migrate dev
npm run seed
npm run dev                   # tsx watch src/server.ts
```

Production:

```bash
npm run build
node dist/server.js
```

Useful scripts: `npm run typecheck`, `npm run prisma:validate`, `npm run prisma:push`,
`npm run prisma:studio`, `npm run seed`, `npm run prisma:deploy`, `npm run bench:latency`.

`npm run typecheck` checks both `src/` and `scripts/` with `noUnusedLocals` and
`noUnusedParameters` enabled. `npm run bench:latency` expects the compiled server to already be
running and reads `BENCH_BASE_URL` (default `http://127.0.0.1:4100`) plus the `SEED_*` passwords.
`npm run test:contract` runs the System-5 wire-contract suite against the same live server.

### Environment

See `.env.example`. Required: `DATABASE_URL`, `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`
(each >= 32 chars). Seeding additionally requires `SEED_ADMIN_PASSWORD`, `SEED_DOCTOR_PASSWORD`,
`SEED_CHW_PASSWORD` and `SEED_PATIENT_PASSWORD`; demo credentials are never hardcoded in source.
Redis is optional at boot: the gateway degrades to process-local idempotency locks and DB-polled SMS
dispatch when Redis is unavailable. BTRC SMS credentials are optional; with no API key the gateway
runs in simulation mode and still records dispatch logs.

`DATABASE_URL` should use `?schema=public` (migrations create and own `auth_sec`,
`clinical_core`, `rx_ops`, `sync_audit`). The default schema only affects the migrations table and
raw SQL; every Prisma model is schema-qualified. Delivery callbacks use
`BTRC_SMS_CALLBACK_SECRET` (falling back to `BTRC_SMS_API_KEY`) and fail closed when neither is set.
The JSON body limit is derived from `MAX_PAYLOAD_BYTES`; a batch's total CBOR payload must fit that
same budget.

### Demo accounts (from seed)

| Username | Role | Password source | Facility |
| --- | --- | --- | --- |
| `admin` | ADMIN | `SEED_ADMIN_PASSWORD` | Kurigram District Hospital |
| `dr.rahman` | DOCTOR | `SEED_DOCTOR_PASSWORD` | Char Rajibpur Upazila Health Complex |
| `chw.hasina` | CAREGIVER | `SEED_CHW_PASSWORD` | Char Rajibpur Village Community Clinic |
| `patient.demo` | PATIENT | `SEED_PATIENT_PASSWORD` | - |

Passwords are supplied through the environment so no credential literal lives in `src/`.

Seed also creates four facilities (VILLAGE_CC -> UNION_SUBCENTRE -> UPAZILA_UHC ->
DISTRICT_HOSPITAL), a NEWS2 ruleset `NEWS2-BD-1.0.0`, eight essential formulary drugs, six
approved SMS templates (BN/EN) and a demo patient card (`NFC 04A1B2C3D4E5F6`, QR `RVT-QR-0001`).
The seeder is idempotent; reruns do not rotate existing passwords.

## Database schemas

| Schema | Tables |
| --- | --- |
| `auth_sec` | facilities, users, refresh_tokens, edge_devices, triage_rulesets, sms_templates |
| `clinical_core` | patients, patient_cards, encounters, encounter_vitals, encounter_news2_inputs, referrals |
| `rx_ops` | diagnoses, drug_formulary, prescriptions, prescription_items |
| `sync_audit` | sync_batches, gateway_rejections, clinical_audit_logs, sms_dispatch_logs |

Every syncable model carries `sync_seq BIGSERIAL UNIQUE` for monotonic delta pulls.
`GET /api/v1/sync/pull?since=<cursor>&limit=<n>` returns a per-entity `cursors` object
(`patients`, `cards`, `encounters`, `referrals`, `prescriptions`) plus a conservative global
`cursor`; clients should persist the per-entity cursors. Optional `since_patients`,
`since_cards`, `since_encounters`, `since_referrals`, and `since_prescriptions` parameters allow
independent resumption. Encounters in a pull omit the signed CBOR/signature blobs to bound response
size. `sync_seq` is serialized as a string in API responses because JSON cannot represent `BigInt`.

Prisma 6.16.2 is pinned deliberately: PostgreSQL allows a column in one schema to use an enum type
from another schema (used here for `SmsLanguage`, `Role`, `TriageTier`), and this version accepts
that. Prisma 7 rejects the same layout with `PSL.PRISMA7_ENUM_NAMESPACE_MISMATCH`; upgrading requires
moving or duplicating those enum types.

## Cryptographic sync gateway

`POST /api/v1/sync/push` (CAREGIVER/DOCTOR/ADMIN) accepts up to 50 encounter envelopes:

```json
{
  "client_device_uuid": "<device uuid>",
  "encounters": [
    {
      "encounter_id": "<uuid>",
      "device_id": "<uuid>",
      "cbor_payload_b64": "<base64 CBOR>",
      "payload_sha256_hex": "<64 hex>",
      "ecdsa_sig_raw_hex": "<128 hex, raw r||s>",
      "recorded_at_rtc": "2026-12-01T09:00:00.000Z",
      "ruleset_id": "<uuid>"
    }
  ]
}
```

The CBOR payload contains `encounter_id`, `patient_id`, `card_id`, `device_id`, `facility_id`,
`chw_user_id`, `ruleset_id`, `recorded_at_rtc`, `vitals`, `news2_inputs`, `news2_total_score` and
`triage_tier`.

Verification order (`src/app/module/sync/sync.service.ts`):

1. Idempotency: Redis `SET NX` lock per `encounter_id`; PostgreSQL rows are authoritative.
   Duplicates return in `results[]` with status `DUPLICATE`, never as an error.
2. Device lookup. `REVOKED`/`SUSPENDED` devices are rejected unless the signed `recorded_at_rtc`
   predates `revoked_at` (offline capture before revocation).
3. Decode CBOR, compare SHA-256 against `payload_sha256_hex`.
4. Convert the 64-byte raw `r||s` signature to DER and verify ECDSA P-256 (SHA-256), with a
   pre-hashed fallback (`src/app/utils/ecdsaVerifier.ts`).
5. Validate payload schema and envelope/device/facility/CHW/timestamp consistency.
6. Reject `CLOCK_SKEW` for future timestamps (tolerance configurable) or captures older than 90 days.
7. Require the active ruleset (`STALE_RULESET` otherwise).
8. Recompute NEWS2 deterministically and require the claimed score and tier to match
   (`SCORE_MISMATCH`).
9. Atomically insert encounter + vitals + NEWS2 inputs. YELLOW/RED create a referral to the nearest
   upper-tier facility that has an active doctor (same upazila, then district, then any). RED also
   broadcasts a WebSocket alert, publishes on Redis (`rvt:triage:red`) and queues a Zero-PHI SMS
   (or records `BLOCKED_NO_CONSENT`).

Every rejection is persisted to `sync_audit.gateway_rejections` with a reason code.

`POST /api/v1/encounters` accepts a single envelope and returns 201/200/422 based on the result.

The device public key is enrolled via `POST /api/v1/devices` and published for offline verifiers at
`GET /.well-known/jwks.json` as `{ keys: [...ES256...], revoked_kids: [...] }`.

### NEWS2 engine (`src/app/utils/news2Engine.ts`)

Subscores: respiratory rate, SpO2, supplemental oxygen (+2), systolic BP, heart rate, consciousness
(non-ALERT = 3), temperature. Defaults: RED when total >= 7 or any single subscore is 3; YELLOW when
total >= 5; otherwise GREEN. Thresholds are overridable by the active ruleset
(`redScoreThreshold`, `yellowScoreThreshold`, `singleParamRed`). The engine is pure and deterministic;
it is the source of truth for both the gateway check and the stored subscores.

## API surface

All routes are under `/api/v1` unless noted. `Authorization: Bearer <accessToken>` is required
except for login, refresh, health, JWKS, and the gateway callback.

Auth and governance:
- `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- `POST /users` (ADMIN; roles DOCTOR/CAREGIVER/PATIENT only; `bmdc_reg_no` required for DOCTOR),
  `GET /users` (ADMIN), `GET /users/me`, `GET /facilities`
- `GET /.well-known/jwks.json` (public)
- `POST /devices` (ADMIN), `POST /devices/:id/revoke` (ADMIN), `GET /devices` (ADMIN)
- `GET /triage/ruleset`, `GET /triage/rulesets` (ADMIN),
  `POST /triage/ruleset` (ADMIN, publishes signed versioned thresholds)

Patients:
- `POST /patients` (ADMIN/DOCTOR/CAREGIVER; accepts client-generated UUID and optional card)
- `GET /patients` (filters: `cardUid`, `phone`, `search`, `facility_id`, pagination)
- `GET /patients/:id`
- `PATCH /patients/:id/sms-prefs` (consent, ownership, language, 4-digit PIN)

Clinical:
- `POST /encounters`, `POST /sync/push`, `GET /sync/pull`
- `GET /referrals`, `GET /referrals/:id`, `PATCH /referrals/:id`
  (actions: `ASSIGN`, `REASSIGN`, `MARK_SEEN`, `OVERRIDE_TIER`, `COMPLETE`, `CANCEL`)
- `GET /formulary`, `POST /prescriptions` (DOCTOR/ADMIN), `GET /prescriptions`,
  `GET /prescriptions/:id`

Messaging:
- `POST /sms/dispatch` (ADMIN/DOCTOR/CAREGIVER), `GET /sms/logs`, `GET /sms/templates`
- `POST /sms/gateway-callback` (BTRC delivery receipts; `X-Gateway-Secret` must match the API key
  when configured)
- `POST /verify` (ADMIN/DOCTOR/CAREGIVER; verifies a CBOR payload and raw `r||s` signature against
  an enrolled device key without committing clinical data)

Ops:
- `GET /healthz` (DB required for 200; Redis reported separately)
- `GET /` (service metadata)

## Authorization and confidentiality

- JWT access tokens (HS256) expire per `ACCESS_TOKEN_TTL`. Expired tokens are accepted only for
  CAREGIVERs on `/encounters`, `/sync/push`, and `/sync/pull`, and only for `OFFLINE_GRACE_SECONDS`
  (signature still required). Every authenticated request re-reads the user row, so deactivation
  takes effect immediately.
- Refresh tokens are random 48-byte values; only SHA-256 hashes are stored. Rotation revokes the old
  token; replaying a revoked token revokes the user's whole refresh-token family.
- RBAC: `ADMIN`, `DOCTOR`, `CAREGIVER`, `PATIENT`. CAREGIVERs are facility-scoped; DOCTORs can read
  patients/prescriptions/SMS logs for their facility and for patients referred to it; patients can
  only read their own record and prescriptions.
- Sensitive reads/writes are audited to `sync_audit.clinical_audit_logs` via `auditLogger`
  (metadata excludes PHI).
- NID/BRN values are never stored raw; `nid_or_brn_hash` is an HMAC-SHA256 keyed with
  `JWT_ACCESS_SECRET`.
- Patient SMS PINs are Argon2id hashes.

## Zero-PHI SMS

`src/app/utils/smsGateway.ts` renders approved templates containing only an opaque reference code
(`RVT-XXXXXXXX`) and a neutral facility label. It refuses bodies containing 9+ digit runs or
patient-identifier placeholders. Encoding is auto-detected: GSM-7 (<=160 chars, 153/segment) or
UCS-2 (<=70 chars, 67/segment), with extension characters counted as two. Dispatch logs store a
phone hash and masked preview only. The worker sends via the BTRC gateway (or simulates when no key
is configured), recovers orphaned claims, and supports delivery callbacks.

## WebSocket

Connect: `wss://<host>/ws?facilityId=<uuid>&token=<accessToken>` (admin may subscribe to any
facility). Only ADMIN/DOCTOR/CAREGIVER tokens are accepted. RED encounters broadcast:

```json
{
  "type": "TRIAGE_ALERT",
  "encounterId": "...",
  "patientId": "...",
  "facilityId": "...",
  "tier": "RED",
  "news2TotalScore": 19,
  "triggeredParams": [{ "param": "spo2_pct", "value": 90, "subscore": 3 }],
  "recordedAt": "...",
  "referralId": "...",
  "emittedAt": "..."
}
```

Local broadcasts happen in-process; Redis pub/sub fans them out across gateway instances. A 30s
ping/pong heartbeat drops dead connections.

## Operational notes

- `server.ts` verifies PostgreSQL before listening, connects Redis best-effort, starts the SMS
  worker, and shuts down gracefully on SIGINT/SIGTERM (stops worker, closes WebSocket clients,
  closes HTTP, disconnects Prisma/Redis).
- Request bodies are capped by `MAX_PAYLOAD_BYTES`. Helmet is enabled; CORS is controlled by
  `CORS_ORIGINS`.
- Login is intentionally not rate-limited in-process. Put the gateway behind an API gateway/WAF
  rate limiter in production.
- Placeholder secrets in `.env.example` must be replaced before any deployment.
- Prisma remains pinned at 6.16.2 because Prisma 7 rejects this schema's cross-schema enum mapping.
  Patched `deepmerge-ts`/`effect` versions are forced through npm `overrides`, so both full and
  production-only audits report zero vulnerabilities.
- The latency harness needs a dedicated host/CPU budget to validate the target SLAs; this
  workstation's own load average exceeded its 4 vCPU capacity during measurement (see `status.md`).

## Testing performed

The following flows were exercised against a throwaway PostgreSQL 16 + Redis instance:

- Seeder idempotency (rerun leaves accounts/ruleset intact).
- Login for all roles; JWKS publishing; device enrollment and revocation.
- Valid signed RED encounter accepted; duplicate push deduplicated; tampered signature rejected;
  falsified NEWS2 score rejected; stale ruleset, future clock skew and revoked device rejected.
  All rejections recorded in `gateway_rejections`.
- Referral routing to a staffed upper-tier facility, doctor assignment, tier override, completion.
- Prescription issuance with a new diagnosis and formulary items.
- SMS dispatch: queued then `SENT_TO_GATEWAY` in simulation mode; consent-less patient yields
  `BLOCKED_NO_CONSENT`; callbacks fail closed without a configured secret.
- NFC card lookup, per-entity delta pagination without skipped records, RBAC (401/403) and
  WebSocket RED alert delivery.
- Deactivated users rejected immediately; expired CAREGIVER tokens work only on sync paths while
  expired ADMIN tokens are rejected; batch payload budget and default prescription quantities.
- `npm run typecheck` (strict + unused checks for `src` and `scripts`), `npm run build`, and the
  compiled `dist/server.js` boot/health/login.
- `npm run test:contract`: 23/23 System-5 assertions passed, including alias ingestion, idempotent
  patient UUID upsert, duplicate/tamper/revocation arrays, `NEW_RED_REFERRAL` WebSocket delivery in
  51.7 ms, referral priority ordering, delta keys, prescription resolution and CONTRACT_ cleanup.
- `npm audit` and `npm audit --omit=dev` report 0 vulnerabilities (audited transitive versions are
  pinned via `overrides`); `knip` reports no dead files/exports/types.
- `scripts/latency-benchmark.ts` executed S0-S6 against the compiled server. Functional assertions
  (duplicate storm single-row invariant, no CBOR blobs in pulls, 25-socket fanout, payload guard)
  passed; latency SLAs did not pass on this shared 4-vCPU workstation (see root `status.md` for the
  measured numbers and the host-contention evidence).

## Conventions

- Directory lock: verify `pwd` is `/home/rohit/rural-vital-tele` before touching files.
- Keep module files named exactly as listed above; benchmark/support scripts live in `scripts/`.
- All new endpoints must validate input with Zod and wrap handlers in `catchAsync`.
- Any query returning clinical data must enforce facility/role scope and use `auditLogger` or
  `writeClinicalAudit`.
- Never return `BigInt` or raw PHI from controllers; map to strings/views.
- No `any` in application code; use `unknown` plus narrowing or generated Prisma types.
- Every authenticated request must preserve the active-user check and fail-closed callback auth.
- New hot-path filters need a matching composite index and a migration; run
  `EXPLAIN (ANALYZE, BUFFERS)` before claiming a query is optimized.
- Re-run `npm run typecheck`, `npx prisma validate`, `npm run build` and `npm run bench:latency`
  after schema, auth, sync, or latency-path changes.
