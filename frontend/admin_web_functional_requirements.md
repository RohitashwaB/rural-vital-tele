# Functional Requirements Specification: System Administrator (`ADMIN` Role — Web Workstation)

**System:** Rural Vitals & Cryptographic Triage System (RVT)  
**Platform:** Next.js Web Application (`/admin/*`)  
**Target Role:** `ADMIN` (Highest Institutional, Cryptographic & Governance Authority)  
**Backend API Base:** `/api/v1` | **Public Key Distribution:** `/.well-known/jwks.json`

---

## 1. Role Overview & Governance Scope

The System Administrator workspace provides centralized governance across all district hospitals, Upazila health complexes, union sub-centres, and village community clinics. Unlike facility-scoped clinical roles, `ADMIN` operates cross-facility with exclusive authority over user provisioning, ECDSA hardware key enrollment/revocation, NEWS2 clinical ruleset signing, SMS template governance, and compliance auditing.

---

## 2. Functional Requirements

### FR-ADM-01: Authentication & Administrative Route Guarding
* **FR-ADM-01.1 (Admin Authentication):** Authenticate via `POST /api/v1/auth/login` using `identifier` and `password`.
* **FR-ADM-01.2 (Workspace Isolation):** Enforce `role === 'ADMIN'` in both Next.js edge middleware and client-side `RoleGuard`, redirecting sessions to `/admin` and blocking non-admin roles (`/unauthorized`).

### FR-ADM-02: System Health & Cryptographic Sync Telemetry (`/admin`)
* **FR-ADM-02.1 (Infrastructure Health Monitoring):** Poll `GET /api/v1/healthz` to display live operational metrics:
  * PostgreSQL database connectivity status
  * Redis cache/pub-sub connectivity status
  * Active WebSocket client count across facilities
  * Process memory usage (`rssMb`, `heapUsedMb`) and server uptime
* **FR-ADM-02.2 (Facility & Sync Batch Oversight):** Display active facility counts across all four healthcare tiers (`VILLAGE_CC`, `UNION_SUBCENTRE`, `UPAZILA_UHC`, `DISTRICT_HOSPITAL`) via `GET /api/v1/facilities` and monitor batch ingestion throughput (`sync_audit.sync_batches`).
* **FR-ADM-02.3 (Gateway Rejection Telemetry):** Surface cryptographic and payload rejection counters (`sync_audit.gateway_rejections`) categorized by `RejectionReason`:
  * `INVALID_ECDSA_SIG` (tampered CBOR or invalid P-256 signature)
  * `REVOKED_DEVICE` (encounters signed by revoked edge kits)
  * `STALE_RULESET` (outdated NEWS2 threshold version)
  * `CLOCK_SKEW` (DS3231 RTC drift exceeding `±600s` or `>90 days`)
  * `SCORE_MISMATCH` (edge NEWS2 calculation diverging from server ruleset)
  * `INVALID_PAYLOAD` (malformed CBOR or schema failure)

### FR-ADM-03: User, Role & Facility Scope Provisioning (`/admin/users`)
* **FR-ADM-03.1 (User Directory & Filtering):** List and paginate all system users (`GET /api/v1/users`) with filtering by `role` (`ADMIN`, `DOCTOR`, `CAREGIVER`, `PATIENT`), `facility_id`, and search query (name, username, phone).
* **FR-ADM-03.2 (Role-Aware Account Creation):** Provision new accounts via `POST /api/v1/users` enforcing strict validation rules:
  * `username` (`3–64` chars, alphanumeric/dot/underscore/hyphen), `phone_e164` (valid E.164 format), optional `email`, and Argon2id-hashed `password` (`≥10` chars containing at least one letter and one digit).
  * **Clinical Licensing Rule:** Require `bmdc_reg_no` (`4–64` chars) when creating `DOCTOR` accounts.
  * **Facility Binding Rule:** Require a valid, active `facility_id` for all staff roles (`DOCTOR`, `CAREGIVER`, `ADMIN`).
* **FR-ADM-03.3 (Credential Suspension):** Enable/disable user accounts (`is_active` flag). Deactivating an account must immediately invalidate subsequent API requests and revoke active refresh token families.

### FR-ADM-04: Edge Hardware & Cryptographic Key Lifecycle (`/admin/devices`)
* **FR-ADM-04.1 (Device Registry Inspection):** List all enrolled edge hardware kits (`GET /api/v1/devices`) filterable by `status` (`ACTIVE`, `SUSPENDED`, `REVOKED`) and `facility_id`, displaying `hardware_serial`, `firmware_version`, `jwkThumbprint`, `enrolled_at`, and `revoked_at`.
* **FR-ADM-04.2 (ECDSA P-256 Device Enrollment):** Enroll new ESP32 edge kits or caregiver signing devices via `POST /api/v1/devices`:
  * Input `hardware_serial`, `assigned_facility_id`, optional `assigned_chw_id` (validated to belong to the same facility), `firmware_version`, and SPKI PEM-encoded EC P-256 public key (`public_key_pem`).
  * Server derives JWK coordinates (`kty: "EC"`, `crv: "P-256"`, `x`, `y`, `kid: device_id`) and publishes the key to `/.well-known/jwks.json`.
* **FR-ADM-04.3 (Immediate Key Revocation):** Revoke lost, stolen, or compromised edge devices via `POST /api/v1/devices/:id/revoke` with a mandatory `reason` (`3–500` chars).
  * Revocation must immediately add the `device_id` to `revoked_kids` with a `revoked_at` timestamp in `/.well-known/jwks.json` and delta sync pulls (`GET /api/v1/sync/pull`), causing both the cloud gateway and offline mobile/web verifiers to reject any encounter signed at or after `revoked_at`.
* **FR-ADM-04.4 (Cryptographic Payload Diagnostic Verifier):** Allow admins to test and verify raw CBOR + ECDSA signature payloads against `POST /api/v1/verify` to troubleshoot field hardware issues.

### FR-ADM-05: Clinical NEWS2 Ruleset Versioning & Signing (`/admin/rulesets`)
* **FR-ADM-05.1 (Ruleset History & Active Version):** View the currently active ruleset (`GET /api/v1/triage/ruleset`) alongside up to 50 historical rulesets (`GET /api/v1/triage/rulesets`) to ensure historical encounters remain deterministically reproducible.
* **FR-ADM-05.2 (Threshold Configuration & Cryptographic Publishing):** Author and publish new NEWS2 clinical rulesets via `POST /api/v1/triage/ruleset`:
  * Configure `version_tag` (e.g., `NEWS2-BD-1.1.0`), `redScoreThreshold` (`1–20`, default `7`), `yellowScoreThreshold` (`1–19`, default `5`, constrained strictly `< redScoreThreshold`), and `singleParamRed` (`boolean`, default `true`).
  * Compute a canonical SHA-256 digest (`sha256_digest`) over sorted threshold JSON keys and attach an administrative signature (`admin_signature_b64`).
  * Publishing with `is_active: true` atomically deactivates prior rulesets and distributes the new digest via delta sync so field devices update before submitting encounters.

### FR-ADM-06: Zero-PHI SMS Governance & Delivery Logs (`/admin/sms-governance`)
* **FR-ADM-06.1 (Approved Template Inspection):** View active Bangla (`BN`) and English (`EN`) SMS templates (`GET /api/v1/sms/templates`) including `template_code` (`RX_READY`, `REFERRAL_URGENT`, `FOLLOWUP`), `encoding_type` (`UCS2_BN` vs. `GSM7_EN`), character count, and segment count (`70/67` chars for Bangla UCS-2; `160/153` chars for English GSM-7).
* **FR-ADM-06.2 (Zero-PHI Compliance Enforcement):** Ensure all templates contain only `{ref}` opaque reference placeholders (`RVT-####`) and zero Protected Health Information (no patient names, phone numbers, NIDs, or medical conditions).
* **FR-ADM-06.3 (SMS Dispatch & Gateway Audit):** Monitor outbound SMS delivery logs (`GET /api/v1/sms/logs`) filterable by `patientId` and `deliveryStatus` (`QUEUED`, `SENT_TO_GATEWAY`, `DELIVERED`, `FAILED`, `BLOCKED_NO_CONSENT`), displaying masked phone numbers, segment counts, and BTRC gateway failure reasons.

### FR-ADM-07: Immutable Clinical Audit Ledger (`/admin/audit`)
* **FR-ADM-07.1 (Compliance Trail Inspection):** Query the append-only `sync_audit.clinical_audit_logs` ledger to review who accessed or mutated clinical records (`actor_user_id`, `actor_role`, `action_type`, `target_schema`, `target_table`, `target_record_id`, client IP, and `occurred_at`).
* **FR-ADM-07.2 (PHI-Free Metadata Guarantee):** Verify that audit metadata logs operational context (`method`, `path`, `statusCode`, `ip`) without leaking raw clinical observations into system logs.