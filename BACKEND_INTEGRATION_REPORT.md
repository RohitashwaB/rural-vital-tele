# Backend Integration & API Specification Report

**Project:** Rural Vital Tele (RVT) — Offline-First Telemedicine Gateway  
**Backend:** `rural-vital-tele-backend` v1.0.0  
**Runtime:** Node.js >= 20, TypeScript 5.9.2, Express 4, Prisma 6.16.2 (CJS client), PostgreSQL 16, Redis  
**Base URL:** `http://localhost:4000/api/v1`  
**WebSocket:** `ws://localhost:4000/ws/alerts/:facility_id`  
**JWKS:** `http://localhost:4000/.well-known/jwks.json`  
**Generated from:** 100% TypeScript source, Prisma schemas, and Zod validators — zero guesswork.

---

## Table of Contents

1. [Runtime, Ports, Environment & Boot Sequence](#1-runtime-ports-environment--boot-sequence)
2. [Auth, RBAC, Offline Grace & Error Envelope](#2-auth-rbac-offline-grace--error-envelope)
3. [Enum & Domain Data Dictionary](#3-enum--domain-data-dictionary)
4. [Exhaustive REST API Reference (10 Modules)](#4-exhaustive-rest-api-reference-10-modules)
5. [WebSocket Protocol](#5-websocket-protocol)
6. [Cryptographic Card & Offline Sync Integration Guide](#6-cryptographic-card--offline-sync-integration-guide)
7. [Frontend & Mobile Quick-Start Checklist](#7-frontend--mobile-quick-start-checklist)

---

## 1. Runtime, Ports, Environment & Boot Sequence

### 1.1 Runtime Stack

| Layer | Technology | Version | Notes |
|---|---|---|---|
| Runtime | Node.js | >=20.0.0 | Engine constraint in package.json |
| Language | TypeScript | 5.9.2 | Strict mode, CommonJS module |
| Web Framework | Express | 4.22.3 | `app.ts` + `server.ts` |
| ORM | Prisma | 6.16.2 | Multi-schema (4 schemas), CJS output |
| Database | PostgreSQL | 16+ | 4 schemas: auth_sec, clinical_core, rx_ops, sync_audit |
| Cache/Queue | Redis | ioredis 5.8.1 | Idempotency locks, SMS queue, RED-alert pub/sub |
| JWT | jsonwebtoken | 9.0.2 | HS256 access tokens |
| Password Hashing | argon2 | 0.45.2 | argon2id, 19456 KiB memory, 2 time, 1 parallelism |
| CBOR | cborg | ^1.10.2 | Signed edge payloads |
| WebSocket | ws | ^8.23.1 | Triage alert fanout |
| Validation | Zod | ^4.6.7 | Request schemas |
| SMS | fetch (native) | — | BTRC gateway or simulated |

### 1.2 Ports & Endpoints

| Service | Port | Path | Protocol |
|---|---|---|---|
| HTTP API | 4000 | `/api/v1/*` | REST (JSON) |
| JWKS | 4000 | `/.well-known/jwks.json` | GET JSON |
| Health | 4000 | `/api/v1/healthz` | GET JSON |
| Root | 4000 | `/` | GET JSON (service banner) |
| WebSocket | 4000 | `/ws/alerts/:facility_id` | WSS (via ws) |
| PostgreSQL | 5432 | `rural_vital` DB | TCP |
| Redis | 6379 | — | TCP |

### 1.3 Environment Variables (`.env` / `.env.example`)

| Variable | Default | Required | Description |
|---|---|---|---|
| `NODE_ENV` | `development` | No | `development\|test\|production` |
| `PORT` | `4000` | No | HTTP listen port |
| `DATABASE_URL` | — | Yes | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379` | No | Redis connection string |
| `JWT_ACCESS_SECRET` | — | Yes (min 32 chars) | HS256 access-token signing secret |
| `JWT_REFRESH_SECRET` | — | Yes (min 32 chars) | Refresh-token HMAC key |
| `ACCESS_TOKEN_TTL` | `24h` | No | Access token lifetime |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | No | Refresh token lifetime |
| `OFFLINE_GRACE_SECONDS` | `259200` (72h) | No | Expired-token tolerance for offline CHW sync |
| `CLOCK_SKEW_TOLERANCE_SECONDS` | `600` (10 min) | No | Encounter `recorded_at_rtc` skew window |
| `MAX_PAYLOAD_BYTES` | `1048576` (1 MiB) | No | Per-batch CBOR character budget |
| `SYNC_IDEMPOTENCY_TTL_SECONDS` | `86400` (24h) | No | Redis lock TTL for encounter dedup |
| `BTRC_SMS_BASE_URL` | `https://sms-api.example.gov.bd` | No | BTRC SMS gateway (empty = simulated) |
| `BTRC_SMS_API_KEY` | `` | No | SMS gateway bearer/API key |
| `BTRC_SMS_CALLBACK_SECRET` | `` | No | Delivery-callback shared secret |
| `BTRC_SMS_SENDER_ID` | `RURALVTL` | No | SMS sender ID |
| `BTRC_SMS_REQUEST_TIMEOUT_MS` | `10000` | No | Gateway request timeout |
| `CORS_ORIGINS` | `*` | No | Comma-separated CORS origins |
| `SEED_ADMIN_PASSWORD` | — | Yes (seed only) | Seed admin password |
| `SEED_DOCTOR_PASSWORD` | — | Yes (seed only) | Seed doctor password |
| `SEED_CHW_PASSWORD` | — | Yes (seed only) | Seed CHW password |
| `SEED_PATIENT_PASSWORD` | — | Yes (seed only) | Seed patient password |

### 1.4 Boot Sequence (`src/server.ts`)

1. `http.createServer(app)` — Express app wrapped in Node HTTP server.
2. `wsManager.init(server)` — WebSocket server attaches to the same HTTP server via `upgrade` handler (`/ws`, `/ws/alerts`, `/ws/alerts/*`).
3. `connectPrisma()` — Prisma client `$connect()`.
4. `connectRedis()` — Redis `ping()`; returns boolean availability (non-fatal if down; local lock fallback activates).
5. `createSubscriber()` — Redis subscriber on `rvt:triage:red` channel; re-subscribes on `ready` events.
6. `startSmsWorker()` — Starts 5s sweep timer + Redis BLPOP consumer on `rvt:sms:dispatch`.
7. `server.listen(PORT)` — Binds to port 4000 (configurable via `PORT` env).
8. Signal handlers: `SIGINT`/`SIGTERM` → graceful shutdown (15s force-exit timeout); `unhandledRejection`/`uncaughtException` → log + shutdown.

**Boot commands:**
```bash
npm install
npx prisma migrate deploy        # or prisma db push
npm run seed                     # idempotent seed (SEED_* passwords required)
npm run build                    # tsc -p tsconfig.json -> dist/
npm start                        # node dist/server.js
# or
npm run dev                      # tsx watch src/server.ts
```

### 1.5 Prisma Schema Layout

File: `prisma/schema/schema.prisma` — single datasource, 4 schemas, CJS client output at `../../src/generated/prisma`.

| Schema File | Owning Schema | Models | Enums |
|---|---|---|---|
| `enums.prisma` | auth_sec / clinical_core / sync_audit | — | FacilityTier, Role, DeviceStatus, SmsLanguage, SmsEncoding, Sex, BloodGroup, PhoneOwnership, CardStatus, TriageTier, BpSource, ConsciousnessAcvpu, ReferralStatus, RejectionReason, SmsDeliveryStatus |
| `auth_sec.prisma` | auth_sec | Facility, User, RefreshToken, EdgeDevice, TriageRuleset, SmsTemplate | — |
| `clinical_core.prisma` | clinical_core | Patient, PatientCard, Encounter, EncounterVitals, EncounterNews2Input, Referral | — |
| `rx_ops.prisma` | rx_ops | Diagnosis, DrugFormulary, Prescription, PrescriptionItem | — |
| `sync_audit.prisma` | sync_audit | SyncBatch, GatewayRejection, ClinicalAuditLog, SmsDispatchLog | — |

Migrations: `prisma/migrations/20261201000000_init/` (baseline), `20261201010000_hardening_indexes/`, `20261201011000_referral_queue_indexes/`.

---

## 2. Auth, RBAC, Offline Grace & Error Envelope

### 2.1 Response Envelope (`src/app/utils/sendResponse.ts`)

Every successful response:
```json
{
  "success": true,
  "statusCode": 200,
  "message": "Human-readable status",
  "data": { ... },
  "meta": null | { ... }
}
```

Every error response (`src/app/middleware/globalErrorHandler.ts`):
```json
{
  "success": false,
  "statusCode": 400|401|403|404|409|422|500,
  "message": "Human-readable error",
  "data": null,
  "meta": { "details": ... },
  "stack": "..."  // only in non-production, status >= 500
}
```

### 2.2 Authentication — JWT Access + Rotating Refresh

File: `src/app/utils/jwt.ts`, `src/app/module/auth/auth.service.ts`, `src/app/module/auth/auth.controller.ts`.

| Endpoint | Method | Auth | Body | 200 Response |
|---|---|---|---|---|
| `/api/v1/auth/login` | POST | None | `{ identifier, password, device_fingerprint? }` | `{ access_token, refresh_token, tokenType: "Bearer", accessTokenExpiresIn, refreshTokenExpiresAt, user: UserSummary }` |
| `/api/v1/auth/refresh` | POST | None | `{ refresh_token, device_fingerprint? }` | Same shape as login (token rotation) |
| `/api/v1/auth/logout` | POST | None | `{ refresh_token }` | `{ revoked: boolean }` |

- `identifier` accepts username, email (case-insensitive), or E.164 phone.
- Password: argon2id, min 8 chars (login), min 10 chars + letter + digit (create user).
- Refresh tokens: 48-byte base64url random, HMAC-SHA256 hash stored, single-use rotation (revoking a used token revokes the whole family).
- Access token: HS256, claims `{ sub, userId, role, facilityId, username, fullName, iat, exp, iss, aud, jti }`, issuer `rural-vital-tele`, audience `rvt-clients`.
- Wire aliases: `accessToken` → `access_token`, `refreshToken` → `refresh_token`, `user.role` → `role`.

### 2.3 Authorization — Role-Based Access Control

File: `src/app/middleware/checkAuth.ts`.

Roles: `ADMIN`, `DOCTOR`, `CAREGIVER`, `PATIENT`.

Middleware `checkAuth(...allowedRoles)`:
1. Requires `Authorization: Bearer <token>` header.
2. Verifies HS256 signature, issuer, audience.
3. Re-fetches user from DB; rejects if `!is_active`.
4. If roles provided and user's role not in list → 403.
5. Sets `req.user` (`AuthenticatedUser`: `userId, role, facilityId, username, fullName`).

**Offline grace:** For paths `/api/v1/encounters`, `/api/v1/sync/push`, `/api/v1/sync/pull` only, an expired-but-validly-signed access token is accepted within `OFFLINE_GRACE_SECONDS` (default 72h) **if** `claims.role === 'CAREGIVER'`. Other roles get strict expiry on these paths too.

### 2.4 Permission Matrix by Endpoint

| Endpoint | Method | Required Roles | Notes |
|---|---|---|---|
| `/.well-known/jwks.json` | GET | Public | No auth |
| `/api/v1/healthz` | GET | Public | No auth |
| `/api/v1/` | GET | Public | Service banner |
| `/api/v1/auth/login` | POST | None | — |
| `/api/v1/auth/refresh` | POST | None | — |
| `/api/v1/auth/logout` | POST | None | — |
| `/api/v1/users/me` | GET | Any authenticated | Returns caller profile |
| `/api/v1/users` | POST | ADMIN | Create staff/patient account |
| `/api/v1/users` | GET | ADMIN | Paginated user list |
| `/api/v1/facilities` | GET | Any authenticated | Active facility list |
| `/api/v1/devices` | POST | ADMIN | Enroll edge device |
| `/api/v1/devices` | GET | ADMIN | List devices (filter status/facility) |
| `/api/v1/devices/:id/revoke` | POST | ADMIN | Revoke/suspend device |
| `/api/v1/verify` | POST | ADMIN, DOCTOR, CAREGIVER | Verify ECDSA/CBOR payload |
| `/api/v1/triage/ruleset` | GET | Any authenticated | Active ruleset (cached 60s) |
| `/api/v1/triage/rulesets` | GET | ADMIN | List recent rulesets |
| `/api/v1/triage/ruleset` | POST | ADMIN | Publish new ruleset |
| `/api/v1/patients` | POST | ADMIN, DOCTOR, CAREGIVER | Register patient (+ optional card) |
| `/api/v1/patients` | GET | Any authenticated | Paginated, facility-scoped |
| `/api/v1/patients/:id` | GET | Any authenticated | Facility-scoped; PATIENT=self only; DOCTOR=referral scope |
| `/api/v1/patients/:id/sms-prefs` | PATCH | ADMIN, DOCTOR, CAREGIVER | Update SMS consent/language/pin |
| `/api/v1/encounters` | POST | CAREGIVER, DOCTOR, ADMIN | Single signed encounter ingest |
| `/api/v1/sync/push` | POST | CAREGIVER, DOCTOR, ADMIN | Batch signed encounter ingest (max 50) |
| `/api/v1/sync/pull` | GET | CAREGIVER, DOCTOR, ADMIN | Delta pull (cursors per entity) |
| `/api/v1/referrals` | POST | ADMIN, DOCTOR, CAREGIVER | Create referral from encounter |
| `/api/v1/referrals` | GET | ADMIN, DOCTOR, CAREGIVER | Queue list (scoped) |
| `/api/v1/referrals/:id` | GET | ADMIN, DOCTOR, CAREGIVER | Get referral |
| `/api/v1/referrals/:id` | PATCH | ADMIN, DOCTOR, CAREGIVER | ASSIGN/REASSIGN/MARK_SEEN/OVERRIDE_TIER/COMPLETE/CANCEL |
| `/api/v1/formulary` | GET | Any authenticated | Drug formulary list |
| `/api/v1/prescriptions` | POST | DOCTOR, ADMIN | Issue prescription |
| `/api/v1/prescriptions` | GET | Any authenticated | Paginated, scoped |
| `/api/v1/prescriptions/:id` | GET | Any authenticated | Get prescription |
| `/api/v1/sms/dispatch` | POST | ADMIN, DOCTOR, CAREGIVER | Request SMS dispatch (Zero-PHI) |
| `/api/v1/sms/logs` | GET | ADMIN, DOCTOR, CAREGIVER | SMS dispatch logs |
| `/api/v1/sms/templates` | GET | ADMIN, DOCTOR | List active SMS templates |
| `/api/v1/sms/gateway-callback` | POST | None (secret header) | BTRC delivery receipt |

### 2.5 Error Codes

| HTTP | Condition | Source |
|---|---|---|
| 400 | Malformed JSON, invalid CBOR, invalid PEM, bad signature format | globalErrorHandler, ecdsaVerifier |
| 401 | Missing/invalid Bearer token, expired token (non-grace), inactive account, missing callback secret | checkAuth, jwt, sms service |
| 403 | Role not permitted, facility scope violation, patient=self-only, doctor-not-assigned | checkAuth, service layer |
| 404 | Resource not found (user, facility, device, patient, encounter, referral, prescription, card) | Service layer (AppError) |
| 409 | Unique constraint (username, email, phone, prescription_code, ruleset version), token already rotated, referral already completed/cancelled | globalErrorHandler (P2002/P2003), service layer |
| 422 | Validation failed (Zod), business-rule violation (SMS consent + NONE ownership, missing BMDC for DOCTOR, stale ruleset, score mismatch) | validateRequest, service layer |
| 500 | Internal server error (stack hidden in production) | globalErrorHandler |
| 502 | SMS gateway unreachable / rejected | smsGateway |
| 503 | SMS callback not configured | sms service |
| 4400 | WebSocket: facilityId required | WebSocket handshake |
| 4401 | WebSocket: unauthorized | WebSocket handshake |
| 4403 | WebSocket: forbidden role or facility scope | WebSocket handshake |

### 2.6 Audit Logging

File: `src/app/middleware/auditLogger.ts`.

Every sensitive read/write is recorded in `sync_audit.clinical_audit_logs` (`audit_id BIGSERIAL PK`) on response finish (only when `res.statusCode < 400` and `req.user` exists). Fields: `actor_user_id`, `actor_role`, `action_type`, `target_schema`, `target_table`, `target_record_id`, `metadata_jsonb` (method, path, ip, statusCode — **no PHI**), `occurred_at`.

Audit-triggering endpoints: patient lookup/read/sms-prefs, referral create/read/update, prescription create/read, SMS dispatch, ruleset publish.

---

## 3. Enum & Domain Data Dictionary

All enums are PostgreSQL schema-qualified (Prisma 6 multi-schema; Prisma 7 rejected shared enums → pinned at 6.16.2).

### 3.1 Schema: `auth_sec`

| Enum | Values | Used By |
|---|---|---|
| `FacilityTier` | `VILLAGE_CC`, `UNION_SUBCENTRE`, `UPAZILA_UHC`, `DISTRICT_HOSPITAL` | Facility.tier_level |
| `Role` | `ADMIN`, `DOCTOR`, `CAREGIVER`, `PATIENT` | User.role |
| `DeviceStatus` | `ACTIVE`, `SUSPENDED`, `REVOKED` | EdgeDevice.status |
| `SmsLanguage` | `BN`, `EN` | SmsTemplate.language, Patient.sms_language |
| `SmsEncoding` | `UCS2_BN`, `GSM7_EN` | SmsTemplate.encoding_type |

### 3.2 Schema: `clinical_core`

| Enum | Values | Used By |
|---|---|---|
| `Sex` | `MALE`, `FEMALE`, `OTHER`, `UNKNOWN` | Patient.sex |
| `BloodGroup` | `A_POS`, `A_NEG`, `B_POS`, `B_NEG`, `AB_POS`, `AB_NEG`, `O_POS`, `O_NEG`, `UNKNOWN` | Patient.blood_group |
| `PhoneOwnership` | `PERSONAL`, `SHARED_HOUSEHOLD`, `NONE` | Patient.phone_ownership |
| `CardStatus` | `ACTIVE`, `LOST`, `REVOKED`, `REPLACED` | PatientCard.card_status |
| `TriageTier` | `GREEN`, `YELLOW`, `RED` | Encounter.triage_tier, Referral.initial_tier/effective_tier |
| `BpSource` | `BLE_GATT_0x1810`, `MANUAL_CUFF_ENTRY` | EncounterVitals.bp_source |
| `ConsciousnessAcvpu` | `ALERT`, `CONFUSION`, `VOICE`, `PAIN`, `UNRESPONSIVE` | EncounterNews2Input.consciousness_acvpu |
| `ReferralStatus` | `OPEN`, `IN_CONSULTATION`, `COMPLETED`, `REASSIGNED`, `CANCELLED` | Referral.status |

### 3.3 Schema: `sync_audit`

| Enum | Values | Used By |
|---|---|---|
| `RejectionReason` | `INVALID_ECDSA_SIG`, `REVOKED_DEVICE`, `STALE_RULESET`, `CLOCK_SKEW`, `SCORE_MISMATCH`, `INVALID_PAYLOAD` | GatewayRejection.rejection_reason |
| `SmsDeliveryStatus` | `QUEUED`, `SENT_TO_GATEWAY`, `DELIVERED`, `FAILED`, `BLOCKED_NO_CONSENT` | SmsDispatchLog.delivery_status |

### 3.4 Domain Models (Prisma → JSON field mapping)

**Facility** (`auth_sec.facilities`): `facility_id` (UUID), `facility_code` (VARCHAR 32, unique), `name` (160), `tier_level` (FacilityTier), `upazila` (96), `district` (96), `division` (96), `latitude`/`longitude` (Float), `is_active` (bool), `created_at` (timestamptz6), `sync_seq` (BIGSERIAL unique).

**User** (`auth_sec.users`): `user_id` (UUID), `username` (64, unique), `email` (160, unique, nullable), `phone_e164` (20, unique), `password_hash` (255), `role` (Role), `facility_id` (UUID, nullable, SET NULL), `bmdc_reg_no` (64, unique, nullable), `full_name` (160), `is_active` (bool), `last_login_at` (nullable), `created_at`/`updated_at` (timestamptz6), `sync_seq` (BIGSERIAL unique).

**EdgeDevice** (`auth_sec.edge_devices`): `device_id` (UUID), `hardware_serial` (96, unique), `assigned_facility_id` (UUID), `assigned_chw_id` (UUID, nullable), `public_key_pem` (TEXT), `public_key_jwk` (JSONB), `firmware_version` (48), `status` (DeviceStatus), `enrolled_at`/`revoked_at` (timestamptz6), `revocation_reason` (TEXT, nullable), `sync_seq` (BIGSERIAL unique).

**TriageRuleset** (`auth_sec.triage_rulesets`): `ruleset_id` (UUID), `version_tag` (64, unique), `thresholds_jsonb` (JSONB), `sha256_digest` (64), `admin_signature_b64` (TEXT), `signed_by_user_id` (UUID), `is_active` (bool), `published_at` (timestamptz6), `sync_seq` (BIGSERIAL unique).

**SmsTemplate** (`auth_sec.sms_templates`): `template_id` (UUID), `template_code` (48), `language` (SmsLanguage), `body_template` (TEXT), `encoding_type` (SmsEncoding), `char_count` (Int), `segment_count` (Int), `is_active` (bool), `approved_by_user_id` (UUID), `updated_at` (timestamptz6), unique(`template_code`, `language`).

**Patient** (`clinical_core.patients`): `patient_id` (UUID), `nid_or_brn_hash` (64, unique, nullable — HMAC-SHA256 of NID), `full_name` (160), `date_of_birth` (DATE), `sex` (Sex), `blood_group` (BloodGroup, default UNKNOWN), `phone_e164` (20), `village_name` (120), `upazila` (96), `emergency_contact_phone` (20, nullable), `sms_consent` (bool, default false), `phone_ownership` (PhoneOwnership, default PERSONAL), `sms_language` (SmsLanguage, default BN), `sms_pin_hash` (255, nullable), `user_id` (UUID, unique, nullable), `registered_by_user_id` (UUID), `registered_facility_id` (UUID), `created_at`/`updated_at` (timestamptz6), `sync_seq` (BIGSERIAL unique).

**PatientCard** (`clinical_core.patient_cards`): `card_id` (UUID), `patient_id` (UUID), `nfc_uid_hex` (32, unique), `qr_serial_code` (64, unique), `card_status` (CardStatus, default ACTIVE), `issued_by_user_id` (UUID), `issued_at`/`revoked_at` (timestamptz6), `sync_seq` (BIGSERIAL unique).

**Encounter** (`clinical_core.encounters`): `encounter_id` (UUID), `patient_id` (UUID), `card_id` (UUID, nullable), `device_id` (UUID), `chw_user_id` (UUID), `facility_id` (UUID), `ruleset_id` (UUID), `recorded_at_rtc` (timestamptz6), `received_at_server` (timestamptz6, default now), `news2_total_score` (Int), `triage_tier` (TriageTier), `triggered_params` (JSONB), `cbor_payload_b64` (TEXT), `payload_sha256_hex` (64), `ecdsa_sig_raw_hex` (128), `signature_verified` (bool), `sync_seq` (BIGSERIAL unique).

**EncounterVitals** (`clinical_core.encounter_vitals`): `vital_id` (UUID), `encounter_id` (UUID, unique), `spo2_pct` (Decimal 5,2), `heart_rate_bpm` (Int), `body_temp_c` (Decimal 4,1), `systolic_bp_mmhg` (Int), `diastolic_bp_mmhg` (Int), `bp_source` (BpSource), `signal_quality_idx` (Int), `measured_at` (timestamptz6).

**EncounterNews2Input** (`clinical_core.encounter_news2_inputs`): `news2_input_id` (UUID), `encounter_id` (UUID, unique), `respiratory_rate_bpm` (Int), `supplemental_oxygen` (Bool), `consciousness_acvpu` (ConsciousnessAcvpu), `resp_subscore`..`acvpu_subscore` (Int each).

**Referral** (`clinical_core.referrals`): `referral_id` (UUID), `encounter_id` (UUID, unique), `patient_id` (UUID), `from_facility_id` (UUID), `to_facility_id` (UUID), `assigned_doctor_id` (UUID, nullable), `initial_tier`/`effective_tier` (TriageTier), `override_reason` (TEXT, nullable), `status` (ReferralStatus, default OPEN), `referred_at`/`seen_at`/`resolved_at` (timestamptz6), `sync_seq` (BIGSERIAL unique).

**Diagnosis** (`rx_ops.diagnoses`): `diagnosis_id` (UUID), `encounter_id` (UUID), `referral_id` (UUID, nullable), `patient_id` (UUID), `doctor_user_id` (UUID), `icd10_code` (16), `diagnosis_title` (200), `clinical_notes` (TEXT, nullable), `follow_up_date` (DATE, nullable), `diagnosed_at` (timestamptz6), `sync_seq` (BIGSERIAL unique).

**DrugFormulary** (`rx_ops.drug_formulary`): `drug_id` (UUID), `generic_name` (160), `brand_example` (160, nullable), `dosage_form` (64), `strength_label` (64), `default_sig_code` (32), `is_essential_list` (bool, default true), `is_active` (bool, default true), `sync_seq` (BIGSERIAL unique), unique(`generic_name`, `strength_label`).

**Prescription** (`rx_ops.prescriptions`): `prescription_id` (UUID), `diagnosis_id` (UUID), `patient_id` (UUID), `doctor_user_id` (UUID), `facility_id` (UUID), `prescription_code` (32, unique, format `RX-####`), `doctor_notes` (TEXT, nullable), `doctor_sig_hex` (256, nullable), `issued_at` (timestamptz6), `valid_until` (DATE), `sync_seq` (BIGSERIAL unique).

**PrescriptionItem** (`rx_ops.prescription_items`): `item_id` (UUID), `prescription_id` (UUID), `drug_id` (UUID), `dosage_schedule` (64), `duration_days` (Int), `route` (32), `meal_instruction` (64), `quantity_dispensed` (Int).

**SyncBatch** (`sync_audit.sync_batches`): `batch_id` (UUID), `client_device_uuid` (96), `user_id` (UUID), `records_submitted/accepted/duplicate/rejected` (Int, default 0), `synced_at` (timestamptz6).

**GatewayRejection** (`sync_audit.gateway_rejections`): `rejection_id` (UUID), `device_id` (UUID, nullable), `encounter_uuid` (64), `rejection_reason` (RejectionReason), `raw_payload_hash` (64), `client_ip` (64, nullable), `rejected_at` (timestamptz6).

**ClinicalAuditLog** (`sync_audit.clinical_audit_logs`): `audit_id` (BIGSERIAL PK), `actor_user_id` (UUID), `actor_role` (16), `action_type` (64), `target_schema` (32), `target_table` (64), `target_record_id` (64), `metadata_jsonb` (JSONB, nullable), `occurred_at` (timestamptz6).

**SmsDispatchLog** (`sync_audit.sms_dispatch_logs`): `sms_log_id` (UUID), `patient_id` (UUID), `encounter_id` (UUID, nullable), `prescription_id` (UUID, nullable), `triggered_by_user_id` (UUID), `template_code` (48), `recipient_phone_hash` (64), `masked_phone_preview` (20), `opaque_ref_code` (32), `gateway_provider` (48), `gateway_message_id` (128, unique, nullable), `segment_count` (Int, default 1), `delivery_status` (SmsDeliveryStatus, default QUEUED), `failure_reason` (TEXT, nullable), `queued_at`/`delivered_at` (timestamptz6).

---

## 4. Exhaustive REST API Reference (10 Modules)

Base path: `/api/v1`. Content-Type: `application/json`. All timestamps ISO-8601. UUIDs are lowercase hex. BigInt `sync_seq` values are serialized as strings in responses.

### Module 1: Auth (`src/app/module/auth/`)

Routes defined in `auth.route.ts`; validation in `auth.validation.ts`; controller `auth.controller.ts`; service `auth.service.ts`; interface `auth.interface.ts`.

#### POST `/api/v1/auth/login`
**Auth:** None  
**Body (Zod):**
```json
{
  "identifier": "string (3-160, optional if username present)",
  "username": "string (3-160, optional if identifier present)",
  "password": "string (8-200, required)",
  "device_fingerprint": "string (1-160, optional)"
}
```
At least one of `identifier`/`username` required.  
**Success (200):**
```json
{
  "success": true,
  "statusCode": 200,
  "message": "Login successful",
  "data": {
    "accessToken": "JWT string",
    "refreshToken": "base64url string",
    "tokenType": "Bearer",
    "accessTokenExpiresIn": 86400,
    "refreshTokenExpiresAt": "ISO-8601",
    "user": {
      "userId": "uuid",
      "username": "string",
      "fullName": "string",
      "role": "ADMIN|DOCTOR|CAREGIVER|PATIENT",
      "facilityId": "uuid|null",
      "facilityName": "string|null",
      "bmdcRegNo": "string|null"
    },
    "access_token": "JWT string (alias)",
    "refresh_token": "base64url string (alias)",
    "role": "ADMIN|DOCTOR|CAREGIVER|PATIENT (alias)"
  },
  "meta": null
}
```
**Errors:** 401 Invalid credentials (user not found, inactive, or wrong password — same message to prevent enumeration).

#### POST `/api/v1/auth/refresh`
**Auth:** None  
**Body:** `{ refresh_token: string (20-512), device_fingerprint?: string (1-160) }`  
**Success (200):** Same shape as login with rotated tokens.  
**Errors:** 401 token not recognised / revoked / expired; 403 user deactivated; 401 token already rotated (theft/replay → whole family revoked).

#### POST `/api/v1/auth/logout`
**Auth:** None  
**Body:** `{ refresh_token: string (20-512) }`  
**Success (200):** `{ revoked: boolean }`  
**Errors:** 422 validation.

### Module 2: User & Facility Governance (`src/app/module/user/`)

Routes: `user.route.ts`; validation `user.validation.ts`; controller `user.controller.ts`; service `user.service.ts`; interface `user.interface.ts`.

#### GET `/api/v1/users/me`
**Auth:** Any authenticated  
**Success (200):** `{ userId, username, fullName, role, facilityId }`

#### POST `/api/v1/users`
**Auth:** ADMIN  
**Body:**
```json
{
  "username": "string (3-64, /^[A-Za-z0-9._-]+$/)",
  "email": "string (email, max 160, optional)",
  "phone_e164": "string (E.164: +[1-9]\\d{7,14})",
  "password": "string (10-128, must contain letter + digit)",
  "role": "DOCTOR|CAREGIVER|PATIENT",
  "facility_id": "uuid (optional; required for non-PATIENT)",
  "bmdc_reg_no": "string (4-64, required for DOCTOR)",
  "full_name": "string (2-160)",
  "is_active": "boolean (optional, default true)"
}
```
**Success (201):** `UserView` object.  
**Errors:** 422 missing bmdc_reg_no for DOCTOR / missing facility_id for staff; 404 facility not found/inactive.

#### GET `/api/v1/users`
**Auth:** ADMIN  
**Query:** `role?`, `facility_id? (uuid)`, `search? (1-120)`, `page (default 1)`, `limit (default 20, max 100)`  
**Success (200):** `{ data: UserView[], meta: { total, page, limit } }`

#### GET `/api/v1/facilities`
**Auth:** Any authenticated  
**Success (200):** `FacilityView[]` sorted by tier_level asc, district asc, name asc.  
**Fields:** `facilityId, facilityCode, name, tierLevel, upazila, district, division, latitude, longitude, isActive`.

### Module 3: Device Enrollment & JWKS (`src/app/module/device/`)

Routes: `device.route.ts`; validation `device.validation.ts`; controller `device.controller.ts`; service `device.service.ts`; interface `device.interface.ts`.

#### POST `/api/v1/devices`
**Auth:** ADMIN  
**Body:**
```json
{
  "hardware_serial": "string (4-96)",
  "assigned_facility_id": "uuid",
  "assigned_chw_id": "uuid (optional; must be CAREGIVER or DOCTOR at same facility)",
  "public_key_pem": "string (50-4000, PEM-encoded EC P-256 public key)",
  "firmware_version": "string (1-48)"
}
```
**Success (201):** `DeviceView`: `{ deviceId, hardwareSerial, assignedFacilityId, assignedChwId, firmwareVersion, status, enrolledAt, revokedAt, revocationReason, jwkThumbprint }`

#### GET `/api/v1/devices`
**Auth:** ADMIN  
**Query:** `status? (ACTIVE\|SUSPENDED\|REVOKED)`, `facility_id? (uuid)`  
**Success (200):** `DeviceView[]`

#### POST `/api/v1/devices/:id/revoke`
**Auth:** ADMIN  
**Params:** `id: uuid`  
**Body:** `{ reason: string (3-500) }`  
**Success (200):** `DeviceView` with status REVOKED. Idempotent if already REVOKED.

#### POST `/api/v1/verify`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Body:** `{ device_id: uuid, cbor_b64? / cbor_payload_b64?, sig_b64? / sig_hex? / ecdsa_sig_raw_hex?, payload_sha256_hex? }`  
At least one CBOR field and one signature field required.  
**Success (200):** `{ valid: boolean, digest: string, device_status: string, revoked_at: string|null, reason?: string }`

#### GET `/.well-known/jwks.json`
**Auth:** Public (route registered outside `/api/v1` in `app.ts`)  
**Cache-Control:** `public, max-age=300`  
**Response:**
```json
{
  "keys": [
    {
      "kty": "EC",
      "crv": "P-256",
      "x": "base64url",
      "y": "base64",
      "kid": "device_id (uuid)",
      "use": "sig",
      "alg": "ES256",
      "status": "ACTIVE|SUSPENDED|REVOKED",
      "revoked_at": "ISO-8601|null",
      "serial": "hardware_serial"
    }
  ],
  "revoked_kids": ["device_id", ...]
}
```
All devices (active, suspended, revoked) are listed with explicit status; revoked_kids is the subset with status REVOKED. Offline clients should download this and drop trust for any kid in `revoked_kids`.

### Module 4: Triage Rulesets (`src/app/module/ruleset/`)

Routes: `ruleset.route.ts`; validation `ruleset.validation.ts`; controller `ruleset.controller.ts`; service `ruleset.service.ts`; interface `ruleset.interface.ts`.

#### GET `/api/v1/triage/ruleset`
**Auth:** Any authenticated  
**Cache-Control:** `public, max-age=60`  
**Success (200):** `RulesetView`: `{ rulesetId, versionTag, thresholds, sha256Digest, adminSignatureB64, signedByUserId, signedByName, isActive, publishedAt }`  
Returns the single active ruleset (most recent `published_at`).

#### GET `/api/v1/triage/rulesets`
**Auth:** ADMIN  
**Success (200):** `RulesetView[]` (most recent 50, by published_at desc).

#### POST `/api/v1/triage/ruleset`
**Auth:** ADMIN  
**Body:**
```json
{
  "version_tag": "string (3-64, /^[A-Za-z0-9._-]+$/)",
  "thresholds": {
    "redScoreThreshold": "int (1-20, default 7)",
    "yellowScoreThreshold": "int (1-19, default 5)",
    "singleParamRed": "boolean (default true)"
  },
  "admin_signature_b64": "string (8-4096)",
  "is_active": "boolean (optional, default true)"
}
```
Constraint: `yellowScoreThreshold < redScoreThreshold`.  
Digest: SHA-256 over canonically-sorted JSON of thresholds (sorted keys, stable arrays).  
Publishing with `is_active: true` deactivates all other rulesets.  
**Success (201):** `RulesetView`.  
**Errors:** 409 version_tag already exists.

**Default seeded ruleset:** `NEWS2-BD-1.0.0`, thresholds `{ redScoreThreshold: 7, yellowScoreThreshold: 5, singleParamRed: true }`.

### Module 5: Patients & Cards (`src/app/module/patient/`)

Routes: `patient.route.ts`; validation `patient.validation.ts`; controller `patient.controller.ts`; service `patient.service.ts`; interface `patient.interface.ts`.

#### POST `/api/v1/patients`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Body:**
```json
{
  "patient_id": "uuid (optional; client-generated UUIDv4 enables idempotent replay)",
  "full_name": "string (2-160)",
  "date_of_birth": "ISO date (not in future)",
  "sex": "MALE|FEMALE|OTHER|UNKNOWN",
  "blood_group": "A_POS|...|UNKNOWN (optional, default UNKNOWN)",
  "phone_e164": "string (E.164)",
  "village_name": "string (1-120)",
  "upazila": "string (1-96)",
  "emergency_contact_phone": "string (E.164, optional)",
  "nid_or_brn": "string (6-32, [0-9A-Za-z-], optional; stored as HMAC-SHA256 hash)",
  "sms_consent": "boolean (optional, default false)",
  "phone_ownership": "PERSONAL|SHARED_HOUSEHOLD|NONE (optional, default PERSONAL)",
  "sms_language": "BN|EN (optional, default BN)",
  "sms_pin": "string (exactly 4 digits, optional)",
  "registered_facility_id": "uuid (optional; defaults to actor's facility)",
  "card": { "nfc_uid_hex": "string (8-32 hex)", "qr_serial_code": "string (4-64)" } (optional)
}
```
Constraint: `sms_consent=true` requires `phone_ownership !== NONE`.  
Non-ADMIN actors may only register at their own facility.  
**Success (201):** `PatientView` (see below). Idempotent: re-posting same `patient_id` returns existing record without modification.

#### GET `/api/v1/patients`
**Auth:** Any authenticated  
**Query:** `cardUid? (4-64)`, `phone? (8-20)`, `search? (1-120)`, `facility_id? (uuid)`, `page (default 1)`, `limit (default 20, max 100)`  
- `cardUid`: looks up by `nfc_uid_hex` or `qr_serial_code`; returns single patient with matched card status + last 20 encounters.
- `phone`: substring match on `phone_e164`.
- `search`: OR match on `full_name`, `village_name`, `phone_e164` (case-insensitive for name/village).
- Facility scope: ADMIN may filter by any facility; DOCTOR/CAREGIVER limited to own facility; PATIENT sees only own record (`user_id` match).
**Success (200):** `{ data: PatientView[], meta: { total, page, limit } }`

#### GET `/api/v1/patients/:id`
**Auth:** Any authenticated  
**Params:** `id: uuid`  
**Access:** ADMIN=any; PATIENT=own record only (`user_id` match); DOCTOR=own facility or referral-scope (open referral to doctor's facility); CAREGIVER=own facility.  
**Success (200):** `PatientView`

#### PATCH `/api/v1/patients/:id/sms-prefs`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Params:** `id: uuid`  
**Body:** at least one of: `sms_consent? (boolean)`, `phone_ownership?`, `sms_language?`, `sms_pin? (4 digits or null to clear)`, `emergency_contact_phone? (E.164 or null)`  
**Success (200):** `PatientView`

### PatientView (response shape)
```json
{
  "patientId": "uuid",
  "fullName": "string",
  "dateOfBirth": "ISO date",
  "sex": "MALE|FEMALE|OTHER|UNKNOWN",
  "bloodGroup": "A_POS|...|UNKNOWN",
  "phoneE164": "string",
  "villageName": "string",
  "upazila": "string",
  "emergencyContactPhone": "string|null",
  "smsConsent": "boolean",
  "phoneOwnership": "PERSONAL|SHARED_HOUSEHOLD|NONE",
  "smsLanguage": "BN|EN",
  "hasSmsPin": "boolean",
  "userId": "uuid|null",
  "registeredByUserId": "uuid",
  "registeredFacilityId": "uuid",
  "facilityName": "string|null",
  "cards": [
    { "cardId": "uuid", "nfcUidHex": "string", "qrSerialCode": "string", "cardStatus": "ACTIVE|LOST|REVOKED|REPLACED", "issuedAt": "ISO", "revokedAt": "ISO|null" }
  ],
  "createdAt": "ISO",
  "updatedAt": "ISO",
  "syncSeq": "string (bigint)"
}
```

### Module 6: Signed Encounter Sync (`src/app/module/sync/`)

Routes: `sync.route.ts`; validation `sync.validation.ts`; controller `sync.controller.ts`; service `sync.service.ts`; interface `sync.interface.ts`.

**Note:** Encounter ingest lives under the `sync` module (routes `/api/v1/encounters`, `/api/v1/sync/push`, `/api/v1/sync/pull`).

#### POST `/api/v1/encounters` (single)
**Auth:** CAREGIVER, DOCTOR, ADMIN  
**Body:** `EncounterSyncItemInput`:
```json
{
  "encounter_id": "uuid (optional if uuid present)",
  "uuid": "uuid (optional if encounter_id present)",
  "device_id": "uuid (optional; inferred from CBOR payload)",
  "cbor_payload_b64": "string (base64 CBOR, optional if cbor_b64)",
  "cbor_b64": "string (base64 CBOR, optional)",
  "payload_sha256_hex": "64-hex string (optional; auto-computed if absent)",
  "ecdsa_sig_raw_hex": "128-hex string (raw r||s, optional if sig_hex/sig_b64)",
  "sig_b64": "string (base64 signature, optional)",
  "sig_hex": "string (hex signature, optional)",
  "recorded_at_rtc": "ISO-8601 (optional; inferred from CBOR)",
  "ruleset_id": "uuid (optional; inferred from CBOR)"
}
```
**Success:** 201 ACCEPTED, 200 DUPLICATE, 422 REJECTED.  
**Body:** `SyncItemResult`: `{ uuid, encounterId, status: ACCEPTED|DUPLICATE|REJECTED, reason?, message?, retryable?, tier?, news2TotalScore?, referralId?, duplicateOf? }`

#### POST `/api/v1/sync/push` (batch, max 50)
**Auth:** CAREGIVER, DOCTOR, ADMIN  
**Body:**
```json
{
  "client_device_uuid": "string (4-96, optional)",
  "encounters": [ EncounterSyncItemInput, ... ] (min 1, max 50)
}
```
Total CBOR characters across all items must not exceed `MAX_PAYLOAD_BYTES` (default 1 MiB).  
**Success (200):** `SyncPushResult`:
```json
{
  "batchId": "uuid",
  "submitted": 50,
  "counts": { "accepted": N, "duplicate": N, "retry": N, "rejected": N },
  "accepted": [ SyncItemResult ],
  "duplicate": [ SyncItemResult ],
  "retry": [ SyncItemResult ],
  "rejected": [ SyncItemResult ],
  "results": [ SyncItemResult ]
}
```
Status 409 if any `retry > 0` (idempotency lock contention).  
Intra-batch duplicate UUIDs: second occurrence reported as DUPLICATE linking to the first.

#### GET `/api/v1/sync/pull`
**Auth:** CAREGIVER, DOCTOR, ADMIN  
**Query:**
```
since: string (digits, default "0")              -- base cursor
since_patients?: string (bigint cursor)
since_cards?: string
since_encounters?: string
since_referrals?: string
since_prescriptions?: string
limit: int (1-200, default 100)
facility_id?: uuid (ADMIN only; required for ADMIN)
```
**Success (200):** `PullResult`:
```json
{
  "cursor": "string (bigint)",
  "next_cursor": "string (bigint)",
  "cursors": { "patients", "cards", "encounters", "referrals", "prescriptions" },
  "since": "string",
  "hasMore": boolean,
  "patients": [ { ...patient fields..., "sync_seq": "string" } ],
  "cards": [ { ...card fields..., "sync_seq": "string" } ],
  "encounters": [ { encounter_id, patient_id, card_id, device_id, chw_user_id, facility_id, ruleset_id, recorded_at_rtc, received_at_server, news2_total_score, triage_tier, triggered_params, payload_sha256_hex, signature_verified, sync_seq, vitals, news2 } ],
  "referrals": [ { ...referral fields..., "sync_seq": "string" } ],
  "prescriptions": [ { ...prescription fields with items..., "sync_seq": "string" } ],
  "revoked_devices": [ { device_id, hardware_serial, status, revoked_at } ],
  "latest_ruleset": { ruleset_id, version_tag, sha256_digest, published_at, thresholds } | null,
  "drug_formulary": [ { drug_id, generic_name, brand_example, dosage_form, strength_label, default_sig_code, is_essential_list } ]
}
```
Encounter/pull rows exclude `cbor_payload_b64` and `ecdsa_sig_raw_hex` (blobs not sent on delta pull).  
Cursor semantics: `safeCursor` = lowest saturated page boundary across all entities (never skips unread rows).

### Encounter Payload CBOR Schema (signed, verified by gateway)

The CBOR payload (decoded via `cborg`) must validate against `encounterPayloadSchema`:
```json
{
  "encounter_id": "uuid",
  "patient_id": "uuid",
  "card_id": "uuid|null",
  "device_id": "uuid",
  "facility_id": "uuid",
  "chw_user_id": "uuid",
  "ruleset_id": "uuid",
  "recorded_at_rtc": "ISO-8601",
  "vitals": {
    "spo2_pct": "number (0-100)",
    "heart_rate_bpm": "int (10-300)",
    "body_temp_c": "number (25-45)",
    "systolic_bp_mmhg": "int (40-300)",
    "diastolic_bp_mmhg": "int (20-200)",
    "bp_source": "BLE_GATT_0x1810|MANUAL_CUFF_ENTRY",
    "signal_quality_idx": "int (0-100)",
    "measured_at": "ISO-8601"
  },
  "news2_inputs": {
    "respiratory_rate_bpm": "int (4-60)",
    "supplemental_oxygen": "boolean",
    "consciousness_acvpu": "ALERT|CONFUSION|VOICE|PAIN|UNRESPONSIVE"
  },
  "news2_total_score": "int (0-20)",
  "triage_tier": "GREEN|YELLOW|RED",
  "notes": "string (max 2000, optional)"
}
```
Gateway verification steps (in order):
1. Device exists and is not REVOKED/SUSPENDED (recorded_at_rtc >= revoked_at exception for SUSPENDED).
2. CBOR decodes; `payload_sha256_hex` matches SHA-256 of raw CBOR bytes.
3. ECDSA P-256 signature (raw r||s, 64 bytes) verifies against device's `public_key_pem` over SHA-256(CBOR). Tries sign-then-hash then pre-hashed digest fallback.
4. Parsed payload validates against Zod `encounterPayloadSchema`.
5. Consistency: envelope `encounter_id`/`device_id`/`ruleset_id`/`recorded_at_rtc` match CBOR payload; `facility_id` matches device's assigned facility; `chw_user_id` matches device's assigned CHW (if any).
6. Clock skew: `recorded_at_rtc` within ±600s of server time and not older than 90 days.
7. Ruleset: `payload.ruleset_id` must equal the currently active ruleset.
8. Patient exists; card (if present) belongs to patient and is ACTIVE.
9. NEWS2 recomputed from thresholds; must match `news2_total_score` and `triage_tier` exactly (else SCORE_MISMATCH).
10. Actor scope: non-ADMIN must submit for own facility and own `chw_user_id`.

On ACCEPT: encounter row + vitals + news2_inputs inserted; referral auto-created for non-GREEN tiers (routes to next tier up with active doctor, same upazila/district preference); RED triggers SMS (`REFERRAL_URGENT` template, if consent) + WebSocket broadcast + Redis pub/sub.  
Rejection reasons logged in `gateway_rejections`: `INVALID_ECDSA_SIG`, `REVOKED_DEVICE`, `STALE_RULESET`, `CLOCK_SKEW`, `SCORE_MISMATCH`, `INVALID_PAYLOAD`.

### Module 7: Referrals (`src/app/module/referral/`)

Routes: `referral.route.ts`; validation `referral.validation.ts`; controller `referral.controller.ts`; service `referral.service.ts`; interface `referral.interface.ts`.

#### POST `/api/v1/referrals`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Body:** `{ encounter_id: uuid, to_facility_id?: uuid, reason?: string (3-500) }`  
Encounter must exist and not already have a referral. Non-ADMIN must be at encounter's facility.  
Target facility: explicit `to_facility_id` (must be active) or auto-resolved to next tier up with an active DOCTOR (same upazila → same district → any).  
**Success (201):** `ReferralView`. Status OPEN, `initial_tier`/`effective_tier` from encounter.

#### GET `/api/v1/referrals`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Query:** `status?`, `tier?`, `facility_id?`, `facility? (alias)`, `assigned_doctor_id?`, `page`, `limit`  
**Scope:** ADMIN=any (filter by from/to facility); DOCTOR=to_facility=own OR assigned_doctor=own; CAREGIVER=from_facility=own.  
**Sorting:** RED → YELLOW → GREEN, then `referred_at` asc.  
**Success (200):** `{ data: ReferralView[], meta }`

#### GET `/api/v1/referrals/:id`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Access:** ADMIN=any; DOCTOR=to_facility=own OR assigned_doctor=own; CAREGIVER=from_facility=own.  
**Success (200):** `ReferralView`

#### PATCH `/api/v1/referrals/:id`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Body:**
```json
{
  "action": "ASSIGN|REASSIGN|MARK_SEEN|OVERRIDE_TIER|COMPLETE|CANCEL",
  "assigned_doctor_id": "uuid (required for ASSIGN/REASSIGN)",
  "effective_tier": "GREEN|YELLOW|RED (required for OVERRIDE_TIER)",
  "override_reason": "string (3-500, required for OVERRIDE_TIER)"
}
```
- ASSIGN/REASSIGN: DOCTOR/ADMIN only; doctor must belong to receiving facility; status → IN_CONSULTATION/REASSIGNED.
- MARK_SEEN: DOCTOR/ADMIN only; status → IN_CONSULTATION.
- OVERRIDE_TIER: DOCTOR/ADMIN only; requires tier + reason.
- COMPLETE: DOCTOR/ADMIN only; status → COMPLETED, `resolved_at` set.
- CANCEL: DOCTOR/ADMIN only; status → CANCELLED, `resolved_at` set.
- Cannot modify COMPLETED/CANCELLED referrals (409).
**Success (200):** `ReferralView`

### ReferralView
```json
{
  "referralId": "uuid",
  "encounterId": "uuid",
  "patientId": "uuid",
  "patient": { "fullName", "ageYears": int|null, "sex", "villageName", "upazila", "phoneE164" },
  "fromFacility": { "facilityId", "name", "tierLevel" },
  "toFacility": { "facilityId", "name", "tierLevel" },
  "assignedDoctorId": "uuid|null",
  "assignedDoctorName": "string|null",
  "initialTier": "GREEN|YELLOW|RED",
  "effectiveTier": "GREEN|YELLOW|RED",
  "overrideReason": "string|null",
  "status": "OPEN|IN_CONSULTATION|COMPLETED|REASSIGNED|CANCELLED",
  "news2TotalScore": "int",
  "referredAt": "ISO",
  "seenAt": "ISO|null",
  "resolvedAt": "ISO|null",
  "syncSeq": "string"
}
```

### Module 8: Prescriptions & Formulary (`src/app/module/prescription/`)

Routes: `prescription.route.ts`; validation `prescription.validation.ts`; controller `prescription.controller.ts`; service `prescription.service.ts`; interface `prescription.interface.ts`.

#### GET `/api/v1/formulary`
**Auth:** Any authenticated  
**Query:** `search? (1-120)`, `essentialOnly? (boolean|"true"|"false")`  
**Success (200):** `FormularyView[]` (max 500):
```json
{ "drugId", "genericName", "brandExample", "dosageForm", "strengthLabel", "defaultSigCode", "isEssentialList" }
```

#### POST `/api/v1/prescriptions`
**Auth:** DOCTOR, ADMIN  
**Body:**
```json
{
  "encounter_id": "uuid",
  "diagnosis_id": "uuid (optional)",
  "diagnosis": { "icd10_code": "string (2-16, /^[A-Za-z][0-9A-Za-z.]*$/) ", "diagnosis_title": "string (2-200)", "clinical_notes? (max 4000)", "follow_up_date? (ISO date)" } (optional),
  "items": [ { "drug_id": "uuid", "dosage_schedule? (1-64)", "duration_days": "int (1-365)", "route? (1-32, default ORAL)", "meal_instruction? (1-64, default AFTER_MEAL)", "quantity_dispensed? (int 1-1000)" } ] (min 1, max 20),
  "doctor_notes? (max 4000)",
  "doctor_sig_hex? (8-256)",
  "valid_days": "int (1-90, default 7)"
}
```
Provide `diagnosis_id` (existing diagnosis on this encounter) or `diagnosis` object (creates new diagnosis).  
All drug_ids must exist in active formulary.  
Encounter scope: DOCTOR must be at encounter's facility or at referral's `to_facility_id`.  
`prescription_code` auto-generated `RX-####` with retry-on-conflict (8 attempts).  
`valid_until` = issued_at + valid_days.  
Dosage schedule default: drug's `default_sig_code`.  
Quantity default: `max(1, duration_days * doseSlots)` where doseSlots = count of positive integers in `dosage_schedule` split by `+`.  
**Success (201):** `PrescriptionView`.

#### GET `/api/v1/prescriptions`
**Auth:** Any authenticated  
**Query:** `patientId? (uuid)`, `page`, `limit`  
**Scope:** ADMIN=any; PATIENT=own prescriptions; DOCTOR/CAREGIVER=own facility.  
**Success (200):** `{ data: PrescriptionView[], meta }`

#### GET `/api/v1/prescriptions/:id`
**Auth:** Any authenticated  
**Access:** ADMIN=any; PATIENT=own; DOCTOR=own facility or referral-scope or prescribing doctor; CAREGIVER=own facility.  
**Success (200):** `PrescriptionView`

### PrescriptionView
```json
{
  "prescriptionId": "uuid",
  "prescriptionCode": "RX-####",
  "encounterId": "uuid",
  "diagnosisId": "uuid",
  "patientId": "uuid",
  "doctorUserId": "uuid",
  "facilityId": "uuid",
  "doctorNotes": "string|null",
  "issuedAt": "ISO",
  "validUntil": "ISO date",
  "diagnosis": { "icd10Code", "diagnosisTitle", "clinicalNotes", "followUpDate" },
  "items": [ { "itemId", "drugId", "genericName", "strengthLabel", "dosageSchedule", "durationDays", "route", "mealInstruction", "quantityDispensed" } ],
  "syncSeq": "string"
}
```

### Module 9: Zero-PHI SMS (`src/app/module/sms/`)

Routes: `sms.route.ts`; validation `sms.validation.ts`; controller `sms.controller.ts`; service `sms.service.ts`; interface `sms.interface.ts`.

#### POST `/api/v1/sms/dispatch`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Body:** `{ patient_id: uuid, encounter_id? (uuid), prescription_id? (uuid), template_code: string (3-48, /^[A-Z0-9_]+$/), language?: BN|EN }`  
Encounter/prescription must belong to the patient if provided.  
Zero-PHI guard: SMS body never contains phone numbers, NIDs, names, or diagnoses — only opaque ref codes (`RVT-####`, 8 hex chars max).  
**Success (201):** `SmsLogView`. If no consent → status `BLOCKED_NO_CONSENT`, message "SMS dispatch blocked: patient consent is not on file".

#### GET `/api/v1/sms/logs`
**Auth:** ADMIN, DOCTOR, CAREGIVER  
**Query:** `patientId?`, `status? (QUEUED|SENT_TO_GATEWAY|DELIVERED|FAILED|BLOCKED_NO_CONSENT)`, `page`, `limit`  
**Success (200):** `{ data: SmsLogView[], meta }`

#### GET `/api/v1/sms/templates`
**Auth:** ADMIN, DOCTOR  
**Success (200):** `SmsTemplateView[]`:
```json
{ "templateId", "templateCode", "language", "bodyTemplate", "encodingType", "charCount", "segmentCount", "isActive" }
```

#### POST `/api/v1/sms/gateway-callback`
**Auth:** None (requires `X-Gateway-Secret` header matching `BTRC_SMS_CALLBACK_SECRET` or `BTRC_SMS_API_KEY`)  
**Body:** `{ gateway_message_id: string (1-128), status: DELIVERED|FAILED, failure_reason? (max 500), delivered_at? (ISO) }`  
**Success (200):** Updated `SmsLogView`.

### SmsLogView
```json
{
  "smsLogId": "uuid",
  "patientId": "uuid",
  "encounterId": "uuid|null",
  "prescriptionId": "uuid|null",
  "templateCode": "string",
  "maskedPhonePreview": "string",
  "opaqueRefCode": "string",
  "gatewayProvider": "BTRC_GATEWAY|SIMULATED",
  "gatewayMessageId": "string|null",
  "segmentCount": "int",
  "deliveryStatus": "QUEUED|SENT_TO_GATEWAY|DELIVERED|FAILED|BLOCKED_NO_CONSENT",
  "failureReason": "string|null",
  "queuedAt": "ISO",
  "deliveredAt": "ISO|null"
}
```

### Built-in SMS Templates (seeded, BN + EN)

| Template | BN | EN |
|---|---|---|
| `RX_READY` | আপনার ওষুধ প্রস্তুত। সংগ্রহ কোড: {ref}। Rural Vital Tele। | Your medicine is ready. Collection code: {ref}. Rural Vital Tele. |
| `REFERRAL_URGENT` | জরুরি রেফারেল। কোড: {ref}। অনুগ্রহ করে এখনই নিকটস্থ স্বাস্থ্য কেন্দ্রে যান। | Urgent referral. Code: {ref}. Please go to the nearest health facility now. |
| `FOLLOWUP` | আপনার ফলো-আপ পরিদর্শনের সময় হয়েছে। কোড: {ref}। | Your follow-up visit is due. Code: {ref}. |

Encoding: GSM7 if all chars in GSM7 basic set (160/153-segment rules), else UCS2_BN (70/67-segment). Segment counts stored at template creation.

### Module 10: Health & Root (no separate module directory)

Defined in `app.ts`.

#### GET `/api/v1/healthz`
**Auth:** Public  
**Success (200):** `{ success, statusCode, message, data: { status, database, redis, websocketClients, memory: { rssMb, heapUsedMb }, uptimeSeconds, timestamp }, meta }`  
**503** if database down.

#### GET `/`
**Auth:** Public  
**Success (200):** Service banner with `apiBase`, `jwks`, `health`, `websocket` hints.

---

## 5. WebSocket Protocol

File: `src/app/lib/websocket.ts`.

### Connection
```
ws://localhost:4000/ws/alerts/:facility_id?token=<JWT>
```
or with query facility:
```
ws://localhost:4000/ws?facilityId=<uuid>&token=<JWT>
```
or `/ws/alerts` with `facility_id` query param.

**Handshake:** JWT passed as `?token=` query param or `Authorization: Bearer` header. Verified with `graceSeconds: 0` (no offline grace on WS). Role must be `ADMIN`, `DOCTOR`, or `CAREGIVER` (4403 otherwise).

**Facility scope:** `facility_id` from URL path segment → `?facility_id=` → `?facilityId=` → JWT `facilityId`. Non-ADMIN cannot subscribe to a facility different from their own (4403 "Facility scope violation"). ADMIN may subscribe to any facility. No facilityId → 4400.

**Welcome frame** (sent immediately after accept):
```json
{ "type": "CONNECTED", "facilityId": "uuid", "role": "ADMIN|DOCTOR|CAREGIVER", "serverTime": "ISO-8601" }
```

### Heartbeat
Server sends `ping` every 30s; client must respond with `pong`. Missing pong → connection terminated (1001).

### Server-to-Client Frame: Triage Alert

Sent when a RED encounter is accepted (in `sync.service.ts` `verifyAndPersist`, after DB commit). Broadcast to all clients subscribed to the encounter's facility and the referral's `to_facility`, plus Redis publish on `rvt:triage:red` for cross-process fanout.

```json
{
  "type": "TRIAGE_ALERT",
  "event": "NEW_RED_REFERRAL",
  "encounterId": "uuid",
  "patientId": "uuid",
  "facilityId": "uuid",
  "tier": "RED",
  "news2TotalScore": 19,
  "news2_score": 19,
  "triggeredParams": [ { "param", "label", "value", "subscore" }, ... ],
  "vitals": { ... },
  "recordedAt": "ISO-8601",
  "referralId": "uuid|null",
  "referral_id": "uuid|null",
  "patient_id": "uuid",
  "emittedAt": "ISO-8601"
}
```

**Client contract:** Subscribe to `/ws/alerts/:facility_id` for the facility you manage. Expect `TRIAGE_ALERT` frames within ~200ms of RED ingest (measured S6 p95 target < 200ms). Handle `CONNECTED` welcome, `ping`/`pong` heartbeat, and reconnect on close.

---

## 6. Cryptographic Card & Offline Sync Integration Guide

### 6.1 Edge Device Enrollment (Android / CHW tablet)

1. Generate an EC P-256 (prime256v1) key pair on the device.
2. POST `/api/v1/devices` (admin token) with:
   - `hardware_serial` — unique device serial
   - `assigned_facility_id` — facility UUID
   - `assigned_chw_id` — CHW user UUID (optional)
   - `public_key_pem` — SPKI PEM of the public key
   - `firmware_version` — device firmware string
3. Store returned `deviceId` and keep the **private key** in Android Keystore (non-exportable).
4. On app startup, GET `/.well-known/jwks.json` and cache keys; check `revoked_kids` before trusting any device key.

### 6.2 Offline-First Sync Flow

**Prerequisites:** User logged in (access token + refresh token), device enrolled, active ruleset known.

1. **Get active ruleset:** `GET /api/v1/triage/ruleset` → `versionTag`, `sha256Digest`, `thresholds`. Cache locally; the same thresholds must be used to compute NEWS2 on the device so scores match the gateway.
2. **Generate encounter payload** (CBOR):
   - Build the encounter payload object (see schema in Module 6).
   - Sign: ECDSA P-256 over SHA-256(CBOR bytes), producing raw 64-byte `r||s` signature (IEEE-P1363 format, not DER).
   - Encode CBOR to base64 (`cbor_payload_b64`).
   - Compute `payload_sha256_hex` = SHA-256 hex of raw CBOR bytes.
3. **Submit:** POST `/api/v1/sync/push` with envelope:
   ```json
   {
     "encounter_id": "<client-generated UUIDv4>",
     "device_id": "<enrolled device id>",
     "cbor_payload_b64": "<base64 CBOR>",
     "payload_sha256_hex": "<hex>",
     "ecdsa_sig_raw_hex": "<hex of 64-byte r||s>",
     "recorded_at_rtc": "<ISO-8601>",
     "ruleset_id": "<active ruleset id>"
   }
   ```
   Or use System-5 aliases: `uuid`, `cbor_b64`, `sig_b64`.
4. **Interpret result:**
   - `ACCEPTED` → encounter persisted, referral auto-created if non-GREEN.
   - `DUPLICATE` → same `encounter_id` already ingested; use existing `referralId`.
   - `RETRY` → idempotency lock held; retry with same `encounter_id` after backoff.
   - `REJECTED` → inspect `reason`: `INVALID_ECDSA_SIG`, `REVOKED_DEVICE`, `STALE_RULESET`, `CLOCK_SKEW`, `SCORE_MISMATCH`, `INVALID_PAYLOAD`.

### 6.3 ECDSA P-256 Signature Details

- Curve: prime256v1 / secp256r1.
- Hash: SHA-256.
- Signature encoding on wire: raw 64-byte `r || s` (IEEE-P1363), hex-encoded as `ecdsa_sig_raw_hex`.
- Server converts raw → DER internally (handles leading-zero trimming, 0x00 padding for high-bit integers).
- Server verifies: `crypto.verify('sha256', payload, { key, dsaEncoding: 'der' }, derSig)` first, then pre-hashed digest fallback.
- Reference implementation: `scripts/contract-verify.ts` `buildEncounter()` + `derSignatureToRaw()`.

### 6.4 Delta Pull (Offline Resume)

`GET /api/v1/sync/pull?since=<last_sync_seq>&limit=100&since_patients=...&since_cards=...&since_encounters=...&since_referrals=...&since_prescriptions=...`

- `since` = last known `sync_seq` (bigint, from previous pull's `cursor`).
- Returns rows with `sync_seq > since` for each entity, scoped to the caller's facility.
- `cursors` object gives per-entity cursors for incremental resume.
- `hasMore` = true if any entity hit the `limit`.
- `revoked_devices` — full list of revoked devices (client should remove trust).
- `latest_ruleset` — current active ruleset (re-check if `sha256_digest` changed).
- `drug_formulary` — active formulary (max 500).
- Encounters exclude CBOR/signature blobs on pull (bandwidth saving).

### 6.5 Idempotency & Deduplication

- Client-generated `encounter_id` (UUIDv4) enables safe offline replay: retrying the same encounter_id returns `DUPLICATE` with the original result.
- Redis lock `encounter:<id>` with TTL `SYNC_IDEMPOTENCY_TTL_SECONDS` (24h) prevents concurrent double-ingest; local Map fallback if Redis down.
- PostgreSQL uniqueness on `encounter_id` is the source of truth.
- Intra-batch duplicates: second occurrence of same UUID in one push is marked `DUPLICATE`.

### 6.6 Clock & Tolerance

- `CLOCK_SKEW_TOLERANCE_SECONDS` = 600 (10 min): `recorded_at_rtc` must not be more than 10 min in the future.
- `MAX_OFFLINE_AGE_MS` = 90 days: encounter must not be older than 90 days.
- `OFFLINE_GRACE_SECONDS` = 259200 (72h): expired access tokens accepted for CAREGIVER on sync endpoints only.

### 6.7 Contract Verification Reference

File: `scripts/contract-verify.ts`. Tests (against running server on port 4100 by default):
- Login for all 4 roles; snake_case wire aliases returned.
- Facility listing; ruleset fetch.
- Device enrollment with P-256 key.
- Patient UUIDv4 idempotency (double-submit same id → same patient).
- Batch sync: duplicate UUID → DUPLICATE; tampered CBOR (1-bit flip) → `INVALID_ECDSA_SIG` rejection.
- Yellow + green encounters accepted.
- Manual referral creation; WS alert for RED (< 200ms latency).
- Card lookup (NFC/QR) returns patient + encounter history.
- Referral queue ordering RED→YELLOW→GREEN.
- PATCH referral ASSIGN + OVERRIDE_TIER with reason.
- Audit log written for referral resolution.
- Formulary lookup; prescription creation.
- Device revocation → post-revocation encounter → `REVOKED_DEVICE`.
- JWKS lists revoked device with status + P-256 coordinates.
- Delta pull: excludes CBOR/signature blobs; includes revoked devices + latest ruleset + formulary.
- Gateway rejections persisted.
- Refresh token rotation.
- Cleanup of CONTRACT_ rows.

---

## 7. Frontend & Mobile Quick-Start Checklist

### Next.js Admin & Referral Doctor Web (`frontend/`)

- [ ] **Base config:** `NEXT_PUBLIC_API_BASE=http://localhost:4000/api/v1`
- [ ] **Auth:** Implement login POST `/auth/login`; store `access_token`/`refresh_token`; send `Authorization: Bearer <access_token>` on all authenticated requests; handle 401 by calling `/auth/refresh`; on refresh failure, clear session and redirect to login.
- [ ] **Wire aliases:** Read `access_token`, `refresh_token`, `role` from `data` (snake_case aliases are returned alongside camelCase).
- [ ] **Facilities:** `GET /facilities` to populate facility pickers (tier levels: VILLAGE_CC → UNION_SUBCENTRE → UPAZILA_UHC → DISTRICT_HOSPITAL).
- [ ] **Ruleset:** `GET /triage/ruleset`; cache `versionTag` and `sha256Digest`; re-fetch if digest changes.
- [ ] **Patients:** `POST /patients` (register + optional card NFC/QR); `GET /patients?cardUid=<nfc\|qr>` for card-tap lookup; `GET /patients/:id/sms-prefs` for consent management.
- [ ] **Referrals (doctor):** `GET /referrals?tier=RED&status=OPEN` for queue (already sorted RED→YELLOW→GREEN); `PATCH /referrals/:id` with `action: ASSIGN` (doctor must belong to receiving facility), `OVERRIDE_TIER` + `override_reason`, `COMPLETE`, `CANCEL`.
- [ ] **Prescriptions:** `GET /formulary` for drug list; `POST /prescriptions` (provide `diagnosis` object or `diagnosis_id`; items reference `drug_id` from formulary).
- [ ] **SMS:** `GET /sms/templates` for approved templates; `POST /sms/dispatch` for manual sends (respect `BLOCKED_NO_CONSENT`).
- [ ] **Error handling:** Match on `statusCode` (401/403/404/409/422/500); read `message` and `meta.details` for Zod validation errors (`path` + `message` array).
- [ ] **Dates:** All ISO-8601 strings; `sync_seq` values are strings (bigints) — do not parse as JavaScript Number.
- [ ] **Pagination:** Use `meta.total/page/limit`; `GET /sync/pull` uses cursor-based `since` + per-entity cursors.

### Android Kotlin / Room / Retrofit (`MobileApp/`)

- [ ] **Base config:** `BASE_URL = http://<server>:4000/api/v1`
- [ ] **Retrofit:** Gson converter; `Authorization: Bearer` interceptor; 401 → refresh token interceptor (rotate tokens).
- [ ] **Auth:** POST `/auth/login` with `identifier` (phone/username) + `password`; store tokens in EncryptedSharedPreferences.
- [ ] **Device enrollment (one-time):** Generate EC P-256 key pair in Android Keystore; POST `/devices` with PEM public key; store `deviceId`.
- [ ] **Offline encounter ingest:**
  1. Build NEWS2 payload locally using same thresholds as cached ruleset (`redScoreThreshold=7`, `yellowScoreThreshold=5`, `singleParamRed=true`).
  2. CBOR-encode payload; sign with ECDSA P-256 raw r||s (64 bytes); base64-encode CBOR and signature.
  3. POST `/sync/push` (batch up to 50 encounters; total CBOR < 1 MiB).
  4. Handle `ACCEPTED`/`DUPLICATE`/`RETRY`/`REJECTED`; store `sync_seq` from pull for resume.
- [ ] **Delta pull:** `GET /sync/pull?since=<last_seq>`; store `cursors` per entity; apply Room upserts for patients/cards/encounters/referrals/prescriptions; process `revoked_devices` to drop trust.
- [ ] **JWKS:** Periodically GET `/.well-known/jwks.json`; reject signatures from any `kid` in `revoked_kids`.
- [ ] **WebSocket:** `ws://<server>:4000/ws/alerts/<facility_id>?token=<access_token>`; parse `TRIAGE_ALERT`/`NEW_RED_REFERRAL`; show urgent referral notification. Handle `ping`/`pong` heartbeats.
- [ ] **SMS (Zero-PHI):** Never send patient name/phone/NID/diagnosis in SMS bodies. Use `opaque_ref_code` (`RVT-XXXXXXXX`) as the only reference. Display masked phone preview from `SmsLogView` only.
- [ ] **Card tap:** Read NFC UID hex or QR serial; call `GET /patients?cardUid=<value>`; handle 410 if card status is LOST/REVOKED/REPLACED.
- [ ] **Encoding:** Bangla SMS = UCS2_BN (70 chars/segment, 67 for multipart); English = GSM7 (160/153).
- [ ] **Dependencies:** Retrofit, Gson, kotlinx-coroutines, Room, OkHttp (WebSocket), Android Keystore, Bouncy Castle (if P-256 not available via Conscrypt).

### Server Integration Test Sequence (for client teams)

1. `npm install && npx prisma migrate deploy && npm run seed`
2. `npm run build && npm start` (or `npm run dev`)
3. `GET http://localhost:4000/` → service banner
4. `GET http://localhost:4000/api/v1/healthz` → healthy
5. `POST /api/v1/auth/login` (admin / `SEED_ADMIN_PASSWORD`) → token
6. `GET /api/v1/facilities` → 4 facilities
7. `GET /api/v1/triage/ruleset` → NEWS2-BD-1.0.0
8. `GET http://localhost:4000/.well-known/jwks.json` → JWKS
9. `POST /api/v1/sync/push` with signed CBOR → ACCEPTED
10. `ws://localhost:4000/ws/alerts/<facility>?token=<jwt>` → TRIAGE_ALERT on RED

### Seed Credentials (development `.env`)

| Username | Role | Password | Facility |
|---|---|---|---|
| `admin` | ADMIN | `SEED_ADMIN_PASSWORD` (`Admin@12345`) | Kurigram District Hospital |
| `dr.rahman` | DOCTOR | `SEED_DOCTOR_PASSWORD` (`Doctor@12345`) | Char Rajibpur UHC |
| `chw.hasina` | CAREGIVER | `SEED_CHW_PASSWORD` (`Chw@12345`) | Char Rajibpur Village CC |
| `patient.demo` | PATIENT | `SEED_PATIENT_PASSWORD` (`Patient@12345`) | — |

Seed patient: `Rahima Khatun`, patient_id `11111111-1111-4111-8111-111111111111`, card NFC `04A1B2C3D4E5F6`, QR `RVT-QR-0001`, phone `+8801712345678`, SMS consent=true, language=BN.

---

**End of report.** Generated from `Backend/src/app/**`, `Backend/prisma/schema/**`, `Backend/scripts/contract-verify.ts`, `Backend/package.json`, `Backend/.env.example`. All values extracted from source — zero placeholders.
