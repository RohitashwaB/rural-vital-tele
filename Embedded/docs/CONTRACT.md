# CONTRACT.md — Backend Contract Lock (Rural Vital Tele)

Source of truth: `Backend/src/app/module/sync/sync.service.ts`, `sync.validation.ts`, `sync.controller.ts`, `sync.route.ts`; `Backend/src/app/utils/news2Engine.ts`; `Backend/src/app/utils/ecdsaVerifier.ts`; `Backend/src/app/config/index.ts`; `Backend/src/app/module/device/device.controller.ts`; `Backend/src/app/module/auth/auth.controller.ts`.

Base URL: `http://localhost:4000/api/v1`  (dev, HTTP; production HTTPS+pinning is a TODO)

---

## 1. Auth & tokens

| Endpoint | Method | Auth | Notes |
|---|---|---|---|
| `POST /api/v1/auth/login` | POST | None | Body: `{identifier, password, device_fingerprint?}`. Returns `accessToken`/`refreshToken` (aliases `access_token`/`refresh_token`). CHW creds: `chw@ruralvital.health` / `Chw@12345` |
| `POST /api/v1/auth/refresh` | POST | None | Body: `{refresh_token, device_fingerprint?}`. Token rotation. |
| `POST /api/v1/auth/logout` | POST | None | Body: `{refresh_token}` |

Offline grace (72 h, `OFFLINE_GRACE_SECONDS=259200`): expired-but-validly-signed access token accepted on `/api/v1/encounters`, `/api/v1/sync/push`, `/api/v1/sync/pull` **only** for `role === 'CAREGIVER'`. Other roles: strict expiry. Source: `checkAuth.ts` line ~177.

JWT claims: `{sub, userId, role, facilityId, username, fullName, iat, exp, iss, aud, jti}`, issuer `rural-vital-tele`, audience `rvt-clients`.

---

## 2. Device enrollment & JWKS

| Endpoint | Method | Auth | Source |
|---|---|---|---|
| `POST /api/v1/devices` | POST | ADMIN | `device.controller.ts` |
| `GET /api/v1/devices` | GET | ADMIN | |
| `POST /api/v1/devices/:id/revoke` | POST | ADMIN | |
| `GET /.well-known/jwks.json` | GET | Public | `ecdsaVerifier.ts` `pemToPublicJwk` |

`POST /api/v1/devices` body:
```json
{
  "hardware_serial": "string (4-96)",
  "assigned_facility_id": "uuid",
  "assigned_chw_id": "uuid (optional; CAREGIVER/DOCTOR at same facility)",
  "public_key_pem": "string (50-4000, PEM-encoded EC P-256 public key)",
  "firmware_version": "string (1-48)"
}
```
Response `DeviceView`: `{deviceId, hardwareSerial, assignedFacilityId, assignedChwId, firmwareVersion, status, enrolledAt, revokedAt, revocationReason, jwkThumbprint}`.

`GET /.well-known/jwks.json` returns `{keys: [{kty:'EC', crv:'P-256', x, y, kid: device_id (uuid), use:'sig', alg:'ES256', status, revoked_at, serial}], revoked_kids: [...]}`. Source: `ecdsaVerifier.ts:136-172`, `device.controller.ts` JWKS mapping.

Device public key is stored as `public_key_pem` (SPKI PEM) and `public_key_jwk` (JSONB). Signature verification uses this PEM.

---

## 3. Encounter CBOR schema (encounterPayloadSchema)

Source: `sync.validation.ts:89-118`. `.passthrough()` — extra keys allowed but not required.

Canonical encoding rules: sorted keys (lexicographic), definite lengths, shortest integers, UUIDs as 16-byte bstr, timestamps as ISO-8601 text.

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
    "bp_source": "BLE_GATT_0x1810 | MANUAL_CUFF_ENTRY",
    "signal_quality_idx": "int (0-100)",
    "measured_at": "ISO-8601"
  },
  "news2_inputs": {
    "respiratory_rate_bpm": "int (4-60)",
    "supplemental_oxygen": "boolean",
    "consciousness_acvpu": "ALERT | CONFUSION | VOICE | PAIN | UNRESPONSIVE"
  },
  "news2_total_score": "int (0-20)",
  "triage_tier": "GREEN | YELLOW | RED",
  "notes": "string (max 2000, optional)"
}
```

Extra vitals keys (glucose, ECG summary, BP extras): **not in schema**, `.passthrough()` allows them but they are ignored by validation. Recommendation: send supported fields only in CBOR; keep extras in a sidecar (see `BACKEND_GAPS.md`).

Size limit: `MAX_PAYLOAD_BYTES=1048576` (1 MiB) per batch; per-item `cbor_b64` max 1 MiB characters. Source: `sync.validation.ts:4-8`, `config/index.ts:20`.

---

## 4. Signature

Algorithm: **ECDSA P-256 / SHA-256**. Sign raw 32-byte SHA-256 digest of canonical CBOR bytes. Output: raw 64-byte IEEE-P1363 `r||s` (big-endian, zero-padded to 32 bytes each).

Wire format: `ecdsa_sig_raw_hex` = 128-char lowercase hex of the 64 raw bytes. Also accepted: `sig_hex` (hex), `sig_b64` (base64).

Verification (backend `ecdsaVerifier.ts:84-117`):
1. Convert raw 64-byte r||s to DER (`rawEcdsaSignatureToDer`).
2. `crypto.verify('sha256', cbor_raw_bytes, {key: publicKeyPem, dsaEncoding: 'der'}, derSignature)` — sign-then-hash.
3. Fallback: pre-hashed digest `crypto.verify(null, sha256(cbor), ...)`.

Device key becomes trusted via `POST /api/v1/devices` (ADMIN) — public_key_pem stored. JWKS reflects `status`/`revoked_at`. Backend checks device not `REVOKED`/`SUSPENDED` (unless `recorded_at_rtc >= revoked_at` for SUSPENDED). Source: `sync.service.ts:211-221`.

Deterministic signing: RFC 6979 (`mbedtls_ecdsa_sign_det_ext`) recommended for byte-for-byte reproducibility. If unavailable, verify by round-trip.

---

## 5. Gateway verification steps (in order)

Source: `sync.service.ts:207-337`, `sync.service.ts:480-527` (`normalizeSyncItem`).

1. Device exists (`edgeDevices.findUnique(device_id)`); not REVOKED/SUSPENDED.
2. CBOR decodes (`cborg.decode`); `payload_sha256_hex` == SHA-256(raw CBOR bytes).
3. ECDSA P-256 signature verifies against device `public_key_pem`.
4. `encounterPayloadSchema.safeParse(decoded.value)` — Zod validation.
5. `ensureConsistency`: envelope `encounter_id`/`device_id`/`ruleset_id`/`recorded_at_rtc` match CBOR; `facility_id` == device's `assigned_facility_id`; `chw_user_id` == device's `assigned_chw_id` (if set); envelope `recorded_at_rtc` within ±1000 ms of CBOR `recorded_at_rtc`.
6. Non-ADMIN: `actor.facilityId == payload.facility_id`; `payload.chw_user_id == actor.userId`.
7. Clock skew: `recorded_at_rtc` within ±600 s of server time (`CLOCK_SKEW_TOLERANCE_SECONDS`); not older than 90 days (`MAX_OFFLINE_AGE_MS`).
8. Ruleset: `payload.ruleset_id` == currently active ruleset (`triageRulesets` where `is_active=true`, most recent `published_at`). Else `STALE_RULESET`.
9. Patient exists; card (if present) belongs to patient and is ACTIVE.
10. **NEWS2 recompute**: `computeNews2({rr, spo2, o2, acvpu, sbp, hr, temp}, thresholds)` must equal `payload.news2_total_score` and `payload.triage_tier` exactly. Else `SCORE_MISMATCH`.

Response statuses: `ACCEPTED` (201 single / 200 batch), `DUPLICATE` (200), `REJECTED` (422 single / in batch results), `RETRY` (409 single / in batch results, idempotency lock contention).

Batch: `POST /api/v1/sync/push`, body `{client_device_uuid?, encounters:[...]}`, max 50 items, total CBOR chars <= 1 MiB. Response: `{batchId, submitted, counts:{accepted,duplicate,retry,rejected}, accepted[], duplicate[], retry[], rejected[], results[]}`. HTTP 409 if any `retry > 0`.

Idempotency: dedupe by `encounter_id` (UUIDv4). Re-posting same `encounter_id` returns `DUPLICATE`. Intra-batch duplicates: second occurrence → DUPLICATE linking to first.

---

## 6. NEWS2 as implemented by the backend (authoritative oracle)

Source: `Backend/src/app/utils/news2Engine.ts:128-225`.

Subscores (integer-only):
- **RR**: <=8→3, 9-11→1, 12-20→0, 21-24→2, >=25→3
- **SpO2** (scale 1): <=91→3, 92-93→2, 94-95→1, >=96→0
- **Supplemental O2**: yes→2, no→0
- **SBP**: <=90→3, 91-100→2, 101-110→1, 111-219→0, >=220→3
- **HR**: <=40→3, 41-50→1, 51-90→0, 91-110→1, 111-130→2, >=131→3
- **ACVPU**: ALERT→0, else→3
- **Temp**: <=35.0→3, 35.1-36.0→1, 36.1-38.0→0, 38.1-39.0→1, >=39.1→2

Total = sum of all 7 subscores (0-21).
Tier: **RED** if total >= 7 OR any single subscore == 3 (singleParamRed); **YELLOW** if total >= 5; else **GREEN`.

Thresholds (default `NEWS2-BD-1.0.0`): `redScoreThreshold=7`, `yellowScoreThreshold=5`, `singleParamRed=true`.

The backend **recomputes** NEWS2 and rejects mismatches (`SCORE_MISMATCH`). The device value must match exactly.

---

## 7. Read-back path

`GET /api/v1/sync/pull` — delta pull with per-entity `since_*` cursors. Returns encounters (without CBOR/signature blobs), plus `latest_ruleset`, `revoked_devices`, `drug_formulary`. Source: `sync.service.ts:713-885`.

`GET /api/v1/patients/:id` — patient record (facility-scoped). Source: `patient.controller.ts`.

---

## 8. Plausibility / validation ranges (Zod)

- `spo2_pct`: 0-100
- `heart_rate_bpm`: 10-300 (int)
- `body_temp_c`: 25-45
- `systolic_bp_mmhg`: 40-300 (int)
- `diastolic_bp_mmhg`: 20-200 (int)
- `signal_quality_idx`: 0-100 (int)
- `respiratory_rate_bpm`: 4-60 (int)
- `news2_total_score`: 0-20 (int)

The device **must** apply plausibility gates before scoring (Section 6.5 of the command): out-of-range → reject + log, never score garbage.

---

## 9. Errors

| HTTP | Condition |
|---|---|
| 400 | Malformed JSON, invalid CBOR, invalid PEM, bad signature format |
| 401 | Missing/invalid Bearer, expired (non-grace), inactive account |
| 403 | Role not permitted, facility scope, CHW != actor |
| 404 | Not found (device, patient, encounter...) |
| 409 | Retry contention (`/api/v1/encounters` single throws 409 on RETRY) |
| 422 | Validation failure, SCORE_MISMATCH, STALE_RULESET, CLOCK_SKEW, INVALID_PAYLOAD |
| 500 | Internal |

Rejection reasons: `INVALID_ECDSA_SIG`, `REVOKED_DEVICE`, `STALE_RULESET`, `CLOCK_SKEW`, `SCORE_MISMATCH`, `INVALID_PAYLOAD`.

---

## 10. Endpoints used by the device

| Path | Method | Auth | Role |
|---|---|---|---|
| `POST /api/v1/auth/login` | POST | None | CHW |
| `POST /api/v1/auth/refresh` | POST | None | CHW |
| `GET /.well-known/jwks.json` | GET | Public | — |
| `GET /api/v1/triage/ruleset` | GET | Any authenticated | — |
| `POST /api/v1/patients` | POST | ADMIN/DOCTOR/CAREGIVER | CAREGIVER (patient upsert, client UUIDv4) |
| `POST /api/v1/sync/push` | POST | CAREGIVER/DOCTOR/ADMIN | CAREGIVER |
| `GET /api/v1/sync/pull` | GET | CAREGIVER/DOCTOR/ADMIN | CAREGIVER |
| `POST /api/v1/verify` | POST | ADMIN/DOCTOR/CAREGIVER | — |
