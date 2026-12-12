# RVT SystemSmoke Report (run-1797073767)

**Banner:** `SMOKE: 44 PASS, 5 FAIL, 1 GAP, 0 SKIP`

| ID | Tier | Test | Status | Evidence |
|---|---|---|---|---|
| T01 | S1 | Health | **PASS** | healthz 200 in 3.1ms (3 ms) |
| T02 | S1 | JWKS | **PASS** | 0 P-256 JWK(s) valid (4 ms) |
| T03 | S1 | Four role logins | **PASS** | All 4 role logins issued access + refresh tokens (147 ms) |
| T04 | S1 | Reference data | **PASS** | Ruleset None & 8 formulary drugs reachable (12 ms) |
| T05 | S2 | Refresh rotation | **PASS** | Refresh rotated pair and rejected reused token (56 ms) |
| T06 | S2 | Bad auth handling | **PASS** | 10 rapid invalid logins + tampered JWT cleanly returned 400/401 (45 ms) |
| T07 | S2 | Role isolation | **PASS** | CAREGIVER blocked from admin/audit; PATIENT isolated (16 ms) |
| T08 | S2 | 72 h grace | **FAIL** | AssertionError:  |
| T09 | S2 | Mobile to backend contract diff | **PASS** | All 13 MobileApp Retrofit endpoints match Backend routes (4 ms) |
| T10 | S3 | Register patient (HCW) | **PASS** | Registered patient d5e420f2-3df4-4fc3-bed2-ab773fd65db3 with Bangla name & NFC card 04AB73DC08AD1C (29 ms) |
| T11 | S3 | Idempotent + phone formats | **PASS** | Idempotent UUID replay (201) & local phone format handled without 500 (23 ms) |
| T12 | S3 | Card link and lookup | **PASS** | Card 04AB73DC08AD1C resolved patient; unknown card returned 404 (33 ms) |
| T13 | S3 | Patient account first login | **PASS** | Seeded patient logged in and retrieved own profile (5 ms) |
| T14 | S3 | Unicode and hostile text | **PASS** | Bangla + SQL/HTML/emoji string round-tripped verbatim (28 ms) |
| T15 | S3 | Validation | **PASS** | Invalid patient payload rejected with HTTP 422 (4 ms) |
| T16 | S3 | Signed GREEN encounter | **PASS** | Signed GREEN encounter e888f455-8d7f-4d9f-a930-cde914defabf accepted (53 ms) |
| T17 | S2 | NEWS2 parity | **FAIL** | AssertionError:  |
| T18 | S2 | Replay | **PASS** | Replay of signed encounter bucketed into duplicate=1 (17 ms) |
| T19 | S2 | Tamper | **PASS** | 1-byte signature tamper rejected (14 ms) |
| T20 | S2 | Key trust | **PASS** | Revoked key rejected post-revocation encounter (47 ms) |
| T21 | S2 | Stale ruleset | **PASS** | Unknown/stale ruleset_id rejected (28 ms) |
| T22 | S2 | Clock skew | **PASS** | +15 min clock skew rejected (15 ms) |
| T23 | S2 | Mixed batch of 20 | **PASS** | Mixed 20-packet batch bucketed exact: {'accepted': 15, 'duplicate': 2, 'retry': 0, 'rejected': 3} (150 ms) |
| T24 | S2 | Size limits and extras | **PASS** | >1MB batch rejected with HTTP 422 (18 ms) |
| T25 | S5 | Concurrent duplicates | **FAIL** | AssertionError:  |
| T26 | S3 | RED alert to doctor | **PASS** | RED alert delivered over WS in <3s with zero PHI (50 ms) |
| T27 | S3 | Doctor queue | **PASS** | Doctor queue lists RED referral a21dfb92-2321-4ad7-82cd-04d2f77ec94c (23 ms) |
| T28 | S3 | Manual referral | **PASS** | Manual YELLOW referral created and routed to doctor (31 ms) |
| T29 | S3 | Offline to online flush | **PASS** | 15 offline-queued encounters flushed on reconnect; RED alert surfaced in doctor queue (91 ms) |
| T30 | S5 | WS drop and reconnect | **PASS** | Missed WS alerts recoverable via GET /referrals poll (8 ms) |
| T31 | S3 | Facility isolation + reassign | **PASS** | Facility-scoped referral visibility verified (12 ms) |
| T32 | S3 | Start consultation | **PASS** | Referral a21dfb92-2321-4ad7-82cd-04d2f77ec94c assigned & moved to IN_CONSULTATION (24 ms) |
| T33 | S3 | Create prescription | **PASS** | Created prescription 8479aa23-4e64-4943-88dc-5fa30f61b733 with 3 formulary drugs & Bangla diagnosis (24 ms) |
| T34 | S2 | Prescription validation | **PASS** | Invalid drug UUID & 0 duration rejected with HTTP 422 (13 ms) |
| T35 | S3 | Complete and patient view | **PASS** | Referral COMPLETED and prescription verified field-for-field (67 ms) |
| T36 | S2 | Prescription scoping | **PASS** | Patient A blocked from reading Patient B prescription (403/404) (23 ms) |
| T37 | S3 | Delta sync of prescriptions | **PASS** | Delta sync cursor=38 returned 0 stale duplicates (83 ms) |
| T38 | S3 | Zero-PHI reminders | **PASS** | Zero-PHI Bangla SMS dispatched & verified free of patient names (98 ms) |
| T39 | S3 | Prescription revision | **GAP** | Prescriptions are immutable once issued (no PATCH /prescriptions/:id revision route in Backend) (0 ms) |
| T40 | S4 | Seed 100/100/100 | **PASS** | Idempotent 100 HCW / 100 Doctor / 100 Patient / 100 Device cohort seeded twice (8092 ms) |
| T41 | S4 | Login storm | **PASS** | 200 concurrent staff logins succeeded (p95=333.9ms) (2879 ms) |
| T42 | S4 | 1,000-encounter load | **PASS** | 1,000 encounters accepted across 100 HCWs (p95 batch push=450.6ms) (2720 ms) |
| T43 | S4 | Referral fan-out | **PASS** | RED referral fan-out verified (100 referrals visible in UHC queue) (44 ms) |
| T44 | S4 | Prescription wave | **PASS** | 100 doctors issued 100 prescriptions with 0 orphans (503 ms) |
| T45 | S4 | Pagination integrity | **FAIL** | AssertionError:  |
| T46 | S5 | Backend restart mid-batch | **FAIL** | ProcessLookupError: [Errno 3] No such process |
| T47 | S5 | Redis down | **PASS** | Push accepted while Redis paused; Redis recovered cleanly (2594 ms) |
| T48 | S5 | Postgres down | **PASS** | Postgres outage handled cleanly (HTTP 400) and DB recovered (2298 ms) |
| T49 | S5 | Embedded pipeline | **PASS** | fake_phone.py --dry-run reassembled CBOR + ECDSA chunks at MTU 23, 100, and 247 (969 ms) |
| T50 | S4 | Ledger reconciliation | **PASS** | Reconciled 100 full E2E chains (Patient->Encounter->Referral->Rx) + 2 audit entries, 0 orphans (30 ms) |
