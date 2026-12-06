# HANDOFF PROMPT — RuralVitals

You are collaborating with me on **RuralVitals**, an offline-first Rural Health Referral & Triage system. The monorepo is at `~/rural-vital-tele` (git branch `main`). Continue seamlessly from the state below. Do not re-derive what is already done; verify the "Verify first" items, then proceed to Prioritized Next Steps.

## 1. System Architecture & Active Services
- **Monorepo**: `~/rural-vital-tele` — subdirs: `Backend/`, `frontend/`, `MobileApp/`, `Embedded/`.
- **Database**: PostgreSQL 16 — **as configured**: Dockerized container `postgres-rvt` on `localhost:5434`, migrated via Prisma (`prisma/migrations/`: init + hardening + referral-queue indexes) and seeded (`npm run seed`). Connection string in `Backend/.env` (`DATABASE_URL`).
- **Backend**: Node.js + Express + TypeScript + Prisma on `http://localhost:4000`, API base `/api/v1`. Scripts: `npm run dev` (tsx watch), `build`, `typecheck`, `prisma:deploy`, `seed`, `test:contract`, `bench:latency`.
- **Frontend**: Next.js 14.2 App Router on `http://localhost:3000`, 15 pages. `npm run lint`, `npx tsc --noEmit`, `npm run build` **all pass (exit 0)**.
- **MobileApp**: Native Android (Kotlin + Jetpack Compose) edge/patient app — details in §4.

## 2. Resolved Auth & Proxy Configuration
- `frontend/next.config.mjs` `rewrites()` proxies `/api/v1/:path*` and `/.well-known/jwks.json` to `BACKEND_ORIGIN` (default `http://localhost:4000`). `frontend/.env.local` sets `NEXT_PUBLIC_API_URL=/api/v1` (same-origin) and `NEXT_PUBLIC_WS_URL=ws://localhost:4000`. This eliminates CORS preflights.
- `frontend/src/middleware.ts` gates `/admin/*` and `/doctor/*` on two cookies: `rv_access_token` (JWT) and `rv_user` (URI-encoded JSON `{role,...}`).
- `frontend/src/lib/apiClient.ts` writes/expires both cookies via `document.cookie` (`path=/; SameSite=Lax; max-age=86400`; `max-age=0` on logout/401). `authApi.login` now persists tokens+user (the original redirect-loop cause). `login-form.tsx` mirrors to `localStorage`, resets `isLoading` in `finally`, renders errors in the alert box, and navigates to a safe internal `redirect` param or `/admin` (ADMIN) / `/doctor` (DOCTOR).
- Login lands cleanly on `/doctor` and `/admin` (no loop, no stuck spinner).

## 3. Seeded Test Credentials
- Doctor (`/doctor`): `doctor@ruralvital.health` / `Doctor@12345`
- Admin (`/admin`): `admin@ruralvital.health` / `Admin@12345`
- CHW: `chw@ruralvital.health` / `Chw@12345`
- Patient: `patient.demo` (`+8801700000004`) / `Patient@12345`

## 4. Live Inspection — MobileApp/ & Backend
### MobileApp/ (Android edge + patient app)
- **Stack**: Kotlin 1.9.22, AGP 8.2.0, Jetpack Compose (BOM 2024.03.00, compiler 1.5.4), Hilt 2.50 (KSP), Room 2.6.1, Retrofit 9.0.0 + OkHttp 5.0.0-alpha.12, kotlinx-serialization 1.6.3 (json + **cbor**), WorkManager 2.9.0, CameraX 1.3.1, ML Kit Barcode 16.1.0.
- **Build files**: `settings.gradle.kts` (rootProject `RuralVitalsMobile`), `build.gradle.kts`, `app/build.gradle.kts` (namespace `org.ruralvitals.mobile`, minSdk 26, target/compileSdk 36, ABI flavors `arm7`/`arm8`, debug-signed release), `gradle/libs.versions.toml`, `gradle.properties`.
- **Package `org.ruralvitals.mobile`**:
  - Entry/nav: `MainActivity.kt`, `RuralVitalsApp.kt`, `ui/navigation/AppNavGraph.kt`.
  - Screens: `ui/chw/ChwTriageScreen.kt` + `ChwTriageViewModel.kt`, `ui/patient/PatientPortalScreen.kt` + `PatientPortalViewModel.kt`.
  - Remote: `data/remote/RuralVitalsApi.kt` (Retrofit), `data/remote/ApiDtos.kt`, `di/NetworkModule.kt` (**BASE_URL = `http://10.0.2.2:4000/api/v1`**, emulator loopback), `di/DatabaseModule.kt`.
  - Local: `data/local/AppDatabase.kt`, `EncounterDao.kt` (Room outbox).
  - Hardware: `data/hardware/DualBleGattManager.kt` (ESP32 `0xFFE0` + BP cuff `0x1810`), `NfcCardManager.kt` (MIME `application/vnd.ruralhealth.cbor`), `QrFallbackScanner.kt`.
  - Domain: `domain/crypto/OfflineCardVerifier.kt` (ECDSA P-256, Android Keystore), `domain/model/ClinicalModels.kt`, `SyncModels.kt`.
  - Sync/repo: `data/sync/OutboxSyncWorker.kt` (WorkManager), `data/repository/TriageRepository.kt`.
  - Resources: `res/xml/network_security_config.xml` (cleartext for 10.0.2.2), `AndroidManifest.xml`, `res/values/strings.xml`, `themes.xml`.
- **API surface used** (`RuralVitalsApi`): `auth/login|refresh|logout`, `devices` (POST), `.well-known/jwks.json`, `triage/ruleset`, `patients` (POST/GET), `sync/push`, `sync/pull`, `referrals` (POST/GET), `healthz`.
- **Docs present**: `README.md`, `healthcare_provider_mobile_functional_requirements.md`, `patient_mobile_functional_requirements.md`, `Patient_mobile.txt`.

### Backend/ (verified routes)
- Modules: `auth`, `user`, `device`, `ruleset`, `patient`, `sync`, `referral`, `prescription`, `sms`.
- Present endpoints: `/auth/login|refresh|logout`; `/users/me`, `/users` (GET/POST, ADMIN), `/facilities` (auth); `/devices` (GET ADMIN, POST enroll); `/.well-known/jwks.json`; `/triage/ruleset`, `/triage/rulesets` (ADMIN), ruleset publish; `/patients` (POST/GET/PATCH); `/encounters`, `/sync/push`, `/sync/pull` (CAREGIVER/DOCTOR/ADMIN); `/referrals` (POST/GET/PATCH); `/prescriptions` + `/formulary`; `/sms/templates` (ADMIN/DOCTOR), SMS dispatch + logs; **`/api/v1/healthz`** (defined in `app.ts`).
- **Backend gaps (missing routes)**: `/audit/logs` and `/audit/gateway-rejections` are **not implemented** (no `audit` module). The frontend admin overview/audit screens call these per the integration-report contract and currently render empty/error states.
- **Note**: `healthz` and JWKS **do exist** backend-side (STATUS.md's "healthz not exposed" line is outdated). `/facilities` requires auth, so the login page uses its static fallback list when unauthenticated.

### frontend/STATUS.md — remaining gaps
- Wire `/audit/logs` and `/audit/gateway-rejections` once backend exposes them.
- E2E test vectors for `verifyCborCardPayload` (happy path, revoked key, malformed CBOR, clock skew) and `WS /ws/alerts/{facilityId}` RED-tier `<100ms` render.
- Service worker (`public/sw.js`) caches JWKS + formulary for offline resilience (verify it still matches current routes).

## 5. Verify First (do not assume)
- **DB port discrepancy**: `Backend/.env` points at `localhost:5434`, but on this host nothing was listening on 5434 during inspection; system PostgreSQL 16/17 clusters were on `5432`/`5433` and `docker` was not available. Confirm the DB is actually up (`pg_isready -h localhost -p 5434` or `docker ps | grep postgres-rvt`) before E2E. If 5434 is empty, fix `DATABASE_URL` to the live cluster and run `npm run prisma:deploy && npm run seed`.
- Confirm `frontend/.env.local` and `BACKEND_ORIGIN` match the running backend port.
- `git status` shows many modified `frontend/**` files plus untracked `frontend/.eslintrc.json`, `frontend/src/api/facility.api.ts`, `frontend/src/api/health.api.ts`, `frontend/src/app/(dashboard)/doctor/profile/`, `frontend/src/docs/`, and `MobileApp/*.md` — all uncommitted. Commit when ready.

## 6. Prioritized Next Steps
1. **E2E smoke test — Doctor & Admin web portals**: start DB + backend (`:4000`) + frontend (`:3000`); log in with seeded creds; verify `/doctor` (queue, patient card scan/ECDSA, referral detail, RapidRx, SMS drawer) and `/admin` (overview, users, devices, rulesets, sms-governance, audit) render live data with no redirect loop.
2. **Close backend gaps**: implement `/api/v1/audit/logs` and `/api/v1/audit/gateway-rejections` (ADMIN-scoped) so admin screens show live data; keep `/healthz` and JWKS intact.
3. **Build & test the Android MobileApp**: `./gradlew :app:assembleArm8Debug` (or `assembleArm7Debug`), resolve any Compose/Hilt/KSP build errors, then run against backend at `10.0.2.2:4000` and validate CHW triage + patient portal + outbox sync.
4. Re-run frontend gates (`npm run lint`, `npx tsc --noEmit`, `npm run build`) after any change; keep all at exit 0.