# Frontend Architecture & Status Guide

**Project:** Rural Vitals — Cryptographic Triage System  
**Frontend:** Next.js 14.2.0 (App Router), React 18.3.0, TypeScript ^5.4.5  
**Backend Ground Truth:** ./BACKEND_INTEGRATION_REPORT.md (backend on http://localhost:4000/api/v1)  
**Generated:** 2026-12-01  
**Audit Mode:** Strict read-only — zero modifications to any application code

---

## 1. Executive Overview & Completion Snapshot

### Tech Stack Summary

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| Framework | Next.js | 14.2.0 | App Router, SSR/SSG, API routes, middleware |
| UI Library | React | 18.3.0 | Component model, hooks, client-side rendering |
| TypeScript | TypeScript | ^5.4.5 | Static typing, strict: true, noUncheckedIndexedAccess: true |
| Server State | TanStack Query | v5.28.0 | Caching, invalidation, optimistic updates, background refetch |
| Crypto | cbor-x | 1.5.0 | CBOR encode/decode for ESP32 card payloads |
| Crypto | Web Crypto API | Browser native | ECDSA P-256 (secp256r1), SHA-256, raw 64-byte r||s verify |
| Offline Storage | idb | 8.0.0 | IndexedDB wrapper for JWKS + formulary + mutation queue |
| Styling | Tailwind CSS | 3.4.0 | Utility-first CSS, design system tokens |
| Forms | react-hook-form | ^7.92.0 | Form state + validation |
| Schema Validation | zod | 3.23.0 | Runtime form/API schema validation |
| Cookies | js-cookie | 3.0.5 | JWT access/refresh token + user cookie storage |
| Icons | lucide-react | 0.378.0 | Clinical UI iconography |
| QR/NFC | html5-qrcode | 2.3.8 | Webcam QR scanning (dynamically imported, SSR-off) |
| PWA | manifest.json + sw.js | — | Offline resilience, service worker caches JWKS + static assets |

### Structural UI & Crypto Foundations — DONE

The frontend is structurally complete: every route, layout, component, hook, API module, crypto utility, and middleware guard exists and is internally consistent. TypeScript compiles cleanly (per AGENTS.md/STATUS.md historical record: tsc --noEmit 0 errors, npm run build 0 errors, 14 pages generated). The design system, NEWS2 scoring engine, CBOR verifier, JWKS IndexedDB cache, TanStack Query hook layer, and role-based route guards are all built.

### Live Backend Wiring & Contract Alignment — TO BE DONE

Zero authenticated screens are wired to live backend APIs. Every admin page and every doctor detail page uses hardcoded mock arrays (mockUsers, mockDevices, mockRulesets, mockTemplates, mockAuditLogs, gatewayRejections, mockReferrals, mockPatient, mockEncounters, mockPrescriptions, mockReferral, mockSmsTemplates) with setTimeout-based stub mutation handlers. Additionally, multiple API contracts mismatch the live backend at http://localhost:4000/api/v1 (login payload shape, WS path/message type, device enrollment fields, JWKS revoked-kids, sync/pull cursor, environment URLs/ports).

---

## 2. Complete Directory Tree & Layer-by-Layer Anatomy

### Directory Map

```
frontend/
├── AGENTS.md                              # Architectural & clinical UI rules (Kilo Code)
├── DESIGN.md                              # Clinical Slate & Deep Teal design system tokens
├── RuralVitals_STITCH_SOURCE_OF_TRUTH_v1.0.md  # Screen manifest, role routes, crypto & WS contracts
├── README.md
├── package.json                           # Next.js 14.2.0, React 18.3.0, TanStack Query v5, cbor-x, zod, etc.
├── package-lock.json
├── next.config.mjs                        # Next.js configuration
├── postcss.config.js                      # PostCSS (CommonJS for Windows/Node 26 compat)
├── tailwind.config.ts                     # Tailwind design tokens
├── tsconfig.json                          # strict: true, noUncheckedIndexedAccess: true, @/* alias
├── next-env.d.ts
├── .env.example                           # NEXT_PUBLIC_API_URL, NEXT_PUBLIC_WS_URL (WRONG host/port — see section 4)
├── public/
│   ├── manifest.json                      # PWA manifest (standalone, Clinical Slate theme)
│   ├── sw.js                              # Service Worker: cache-first static, SWR JWKS/formulary, network-only auth
│   └── icons/
│       ├── logo.svg
│       └── favicon.ico
└── src/
    ├── api/                               # 9 typed REST API client modules, mapped 1:1 to /api/v1 endpoints
    │   ├── index.ts                       # Barrel re-export of all api modules
    │   ├── auth.api.ts                    # POST /auth/login, /auth/refresh, /auth/logout
    │   ├── user.api.ts                    # GET/POST/PATCH /users, GET /facilities
    │   ├── device.api.ts                  # GET /.well-known/jwks.json, POST /devices, POST /devices/:id/revoke, GET /devices
    │   ├── ruleset.api.ts                 # GET/POST /triage/ruleset, GET /triage/ruleset/history
    │   ├── patient.api.ts                 # GET/POST/PATCH /patients, GET /patients?cardUid=, PATCH /patients/:id/sms-prefs, POST /patients/verify-card
    │   ├── referral.api.ts                # GET /referrals, GET/PATCH /referrals/:id, PATCH /referrals/:id/resolve
    │   ├── prescription.api.ts            # GET /formulary, POST /prescriptions, GET /patients/:id/prescriptions, GET /prescriptions/:id
    │   ├── sync.api.ts                    # GET /sync/pull?since=, POST /verify, POST /sync/push
    │   └── sms.api.ts                     # GET /sms/templates, POST/PATCH/DELETE /sms/templates/:id, POST /sms/dispatch, GET /sms/audit-logs
    ├── app/                               # Next.js App Router
    │   ├── layout.tsx                     # Root shell: Providers, GoeyToaster, OfflineStatusBanner, metadata
    │   ├── globals.css                    # Tailwind + NEWS2 semantic CSS variables (--news2-red/yellow/green)
    │   ├── loading.tsx                    # Next.js loading UI
    │   ├── error.tsx                      # Next.js error boundary
    │   ├── global-error.tsx               # Next.js global error boundary
    │   ├── not-found.tsx                  # Next.js 404 page ('use client')
    │   ├── unauthorized/page.tsx          # Role violation / RLS scope rejection fallback screen
    │   ├── (public)/(marketing)/page.tsx  # Landing page (PUB-01)
    │   ├── (public)/(authentication)/
    │   │   ├── login/page.tsx             # Unified login portal (PUB-02) -> renders LoginForm
    │   │   └── forgot-password/page.tsx   # Password reset (PUB-03) — TODO stub, no API call
    │   ├── (dashboard)/admin/             # ROLE 1: SYSTEM ADMINISTRATOR WORKSPACE
    │   │   ├── layout.tsx                 # RoleGuard(['ADMIN']) + DashboardShell + 6 nav items
    │   │   ├── page.tsx                   # A-01 System Health — ALL MOCKED
    │   │   ├── users/page.tsx             # A-02 User Provisioning — ALL MOCKED (mockUsers)
    │   │   ├── devices/page.tsx           # A-03 Device Enrollment — ALL MOCKED (mockDevices)
    │   │   ├── rulesets/page.tsx          # A-04 NEWS2 Ruleset Editor — ALL MOCKED (mockRulesets)
    │   │   ├── sms-governance/page.tsx    # A-05 SMS Governance — ALL MOCKED (mockTemplates, mockAuditLogs)
    │   │   └── audit/page.tsx             # A-06 Audit Ledger — ALL MOCKED (mockAuditLogs)
    │   └── (dashboard)/doctor/            # ROLE 2: REFERRAL PHYSICIAN / DOCTOR WORKSPACE
    │       ├── layout.tsx                 # RoleGuard(['DOCTOR']) + DashboardShell + 4 nav items
    │       ├── page.tsx                   # D-01 Live Triage Queue — HYBRID (WS live + mockReferrals fallback)
    │       ├── patients/[patientId]/page.tsx  # D-02 Patient Clinical View — ALL MOCKED (mockPatient, mockEncounters, mockPrescriptions)
    │       └── referrals/[referralId]/page.tsx # D-03 Referral Resolution — ALL MOCKED (mockReferral, mockSmsTemplates, setTimeout stubs)
    ├── asset/svg/                         # SVG assets
    │   ├── Logo.tsx
    │   └── ShieldVerifiedIcon.tsx
    ├── components/
    │   ├── common/
    │   │   ├── RoleGuard.tsx              # Client-side role isolation (ADMIN | DOCTOR only)
    │   │   ├── ThemeToggle.tsx            # Dark/light theme switch
    │   │   ├── UserAvatar.tsx             # User initials avatar
    │   │   ├── OfflineStatusBanner.tsx    # Online/offline state, JWKS/formulary cache freshness, manual sync
    │   │   └── CryptoSignatureBadge.tsx   # ECDSA P-256 verification status + DS3231 RTC timestamp badge
    │   ├── form/
    │   │   ├── login-form.tsx             # Login form (react-hook-form + zod, calls useLogin)
    │   │   ├── forgot-password-form.tsx   # (referenced in blueprint; not present as separate file — logic inline in page)
    │   │   ├── enroll-device-form.tsx     # Admin ESP32 JWK enrollment form (zod + JWK JSON paste)
    │   │   ├── user-provision-form.tsx    # Admin user creation (DOCTOR/CAREGIVER/PATIENT roles, BMDC reg for doctors)
    │   │   ├── ruleset-editor-form.tsx    # Admin NEWS2 threshold matrix editor (zod nested schemas)
    │   │   └── rapid-rx-form.tsx          # Doctor fast prescription composer (formulary autocomplete + 1+0+1 chips + SMS toggle)
    │   ├── clinical/
    │   │   ├── News2TierBadge.tsx         # High-contrast RED/YELLOW/GREEN urgency badge (pulsing dot)
    │   │   ├── VitalsBreakdownGrid.tsx    # Atomic SpO2/HR/Temp/BP/RR/ACVPU/O2 display with SQI bar
    │   │   ├── CardScannerModal.tsx       # Webcam QR (html5-qrcode) + Web NFC (NDEFReader) offline card verifier
    │   │   ├── RedAlertToastBanner.tsx    # Real-time WS audio-visual banner for RED referrals (aria-live assertive)
    │   │   └── SmsDispatchDrawer.tsx      # Doctor 1-click Zero-PHI SMS dispatch drawer
    │   ├── layouts/
    │   │   ├── dashboard/
    │   │   │   ├── DashboardShell.tsx     # Sidebar + header + user block + sign-out (client component)
    │   │   │   ├── DashboardHeader.tsx    # Page title/subtitle/actions header strip
    │   │   │   ├── DashboardSidebar.tsx   # (declared in blueprint; not present as separate file — nav inlined in shell)
    │   │   │   ├── dashboard.types.ts     # Dashboard-specific type exports
    │   │   │   └── index.ts               # Barrel export
    │   │   └── public/
    │   │       ├── AuthLayout.tsx         # Public auth page wrapper
    │   │       ├── Footer.tsx             # Public footer
    │   │       ├── Header.tsx             # Public header
    │   │       └── index.ts               # Barrel export
    │   └── ui/                            # shadcn-style primitive UI components
    │       ├── badge.tsx, button.tsx, card.tsx, dialog.tsx, drawer.tsx, field.tsx
    │       ├── input.tsx, select.tsx, spinner.tsx, table.tsx, textarea.tsx
    │       ├── goey-toaster.tsx, toast.tsx
    ├── hooks/                             # TanStack Query hooks (server state)
    │   ├── index.ts                       # Barrel export
    │   ├── auth.hooks.ts                  # useLogin, useLogout, useCurrentUser, useRequireAuth
    │   ├── admin.hooks.ts                 # useUsers, useDevices, useEnrollDevice, useRevokeDevice, useRuleset, usePublishRuleset, useAuditLogs, useCreateSmsTemplate, useUpdateSmsTemplate, useDeleteSmsTemplate, useSmsAuditLogs
    │   ├── referral.hooks.ts              # useReferralQueue, useReferralDetail, useResolveReferral, useUpdateReferral
    │   ├── patient.hooks.ts               # usePatientClinicalView, useCardLookup, usePatientByCardUid, usePatients, useCreatePatient, useUpdatePatient
    │   ├── prescription.hooks.ts          # useFormulary, useCreatePrescription, usePatientPrescriptions, usePrescription
    │   ├── sms.hooks.ts                   # useSmsTemplates, useDispatchSms, useSmsDispatchLogs
    │   ├── useRedAlertSocket.ts           # Persistent WebSocket hook: WS /ws/alerts/{facilityId}?token=, reconnect backoff, 30s ping
    │   └── useToast.ts                    # Toast notification hook
    ├── lib/                               # Core utilities
    │   ├── apiClient.ts                   # Fetch wrapper: JWT Bearer injection, auto token refresh, ApiError class, cookie storage (rv_access_token, rv_refresh_token, rv_user)
    │   ├── authUtils.ts                   # JWT decode, token expiry, role/facility extraction, route access helpers (ADMIN | DOCTOR only)
    │   ├── webCryptoVerifier.ts           # CBOR decode (cbor-x), JWKS cached key lookup, revoked-kid check, ECDSA P-256 raw r||s verify, NEWS2 scoring engine
    │   ├── offlineJwksCache.ts            # IndexedDB schema (jwks, formulary, mutations stores), TTL 7d/30d, revokedKids + revokedAt tracking
    │   └── utils.ts                       # cn(), date formatters, debounce/throttle, generateId, JSON safe helpers
    ├── providers/
    │   ├── index.tsx                      # Barrel export
    │   ├── authProvider.tsx               # React Context: user, login, logout, refreshUser
    │   ├── queryProvider.tsx              # TanStack QueryClient (staleTime 5m, retry 1, devtools in dev)
    │   └── themeProvider.tsx              # Theme context (dark/light)
    ├── middleware.ts                      # Next.js middleware: cookie auth (rv_access_token, rv_user), role isolation ADMIN/DOCTOR, redirect to /login or /unauthorized
    ├── proxy.ts                           # (declared in blueprint; middleware.ts fulfills this role)
    ├── types/                             # TypeScript DTOs & interfaces
    │   ├── index.ts                       # Barrel re-export of all type modules
    │   ├── auth.types.ts                  # User (role: ADMIN|DOCTOR), Facility, LoginRequest {email, password}, LoginResponse, JwtPayload
    │   ├── clinical.types.ts              # Vitals, News2Score, Patient, Encounter, Referral, ReferralSummary, CBORPayload, VerificationResult, Device, Ruleset, WSAlertMessage {type: RED_ALERT|YELLOW_ALERT|GREEN_ALERT|QUEUE_UPDATE|SYNC_COMPLETE|ERROR}
    │   ├── rx.types.ts                    # Diagnosis, DrugFormulary, Prescription, PrescriptionItem, DosageChip
    │   ├── sms.types.ts                   # SmsTemplate, SmsDispatchRequest, SmsDispatchLog, SmsAuditLog, SMS_CHAR_LIMITS, validateSmsContent()
    │   └── dashboard.types.ts             # DashboardMetric, SyncTelemetry, GatewayRejectionMetric, AuditLogEntry, UserProvisionData, DeviceEnrollData, RulesetPublishData, SmsTemplateFormData, NavItem
    └── validation/                        # Zod validation schemas
        ├── index.ts
        ├── auth.validation.ts
        ├── admin.validation.ts
        ├── clinical.validation.ts
        └── rx.validation.ts
```

### Layer Responsibilities

#### Config & Environment

- **package.json**: Declares all dependencies. typecheck script = tsc --noEmit. build = next build. No node_modules present locally (cannot run npx tsc without package install, which is outside read-only scope).
- **tsconfig.json**: strict: true, noUncheckedIndexedAccess: true, noEmit, @/* path alias → ./src/*, ESNext modules, bundler resolution.
- **next.config.mjs**: Next.js configuration.
- **.env.example**: NEXT_PUBLIC_API_URL=https://api.rural-vitals.example.com/api/v1, NEXT_PUBLIC_WS_URL=wss://api.rural-vitals.example.com/ws — WRONG host/port vs backend http://localhost:4000. Must be corrected in .env.local (see section 4).
- **middleware.ts** (src/middleware.ts): Next.js middleware enforcing cookie-based auth (rv_access_token, rv_user) and role isolation. Only accepts ADMIN or DOCTOR roles. Redirects unauthenticated to /login, unauthorized role to /unauthorized. Matcher: /admin/:path*, /doctor/:path*, /login, /forgot-password, /unauthorized.

#### App Router Pages & Layouts

- **Root layout** (src/app/layout.tsx): HTML shell, Providers (Auth + Query + Theme), GoeyToaster, OfflineStatusBanner, metadata, viewport. lang="en-GB", suppressHydrationWarning.
- **Public routes** ((public) route group):
  - / — Landing (PUB-01), system overview + sign-in CTA.
  - /login — Unified login portal (PUB-02), renders LoginForm. Admin & Doctor login; role detected post-auth, redirect to /admin or /doctor.
  - /forgot-password — Password reset (PUB-03). Stub: setTimeout mock, "TODO: Call forgot password API" comment.
  - /unauthorized — Access denied (PUB-04), role violation / RLS scope rejection fallback.
- **Admin routes** ((dashboard)/admin): All wrapped in RoleGuard(['ADMIN']) + DashboardShell. 6 screens (A-01 through A-06), all mocked.
- **Doctor routes** ((dashboard)/doctor): All wrapped in RoleGuard(['DOCTOR']) + DashboardShell. 3 screens (D-01 through D-03). D-01 is hybrid (WS live + mock fallback); D-02/D-03 fully mocked.

#### UI & Clinical Components

| Component | Path | Purpose |
|-----------|------|---------|
| RoleGuard | src/components/common/RoleGuard.tsx | Client-side role isolation. allowedRoles: ('ADMIN'|'DOCTOR')[]. Redirects to /unauthorized on mismatch. |
| OfflineStatusBanner | src/components/common/OfflineStatusBanner.tsx | Online/offline detector, JWKS + formulary cache freshness (FRESH/STALE/EXPIRED/MISSING), manual "Sync Now" button calling fetch('/api/sync/pull?since=...'). |
| CryptoSignatureBadge | src/components/common/CryptoSignatureBadge.tsx | ECDSA P-256 verification status badge (verified/failed/pending/revoked) + keyId + DS3231 RTC timestamp. |
| News2TierBadge | src/components/clinical/News2TierBadge.tsx | High-contrast RED/YELLOW/GREEN urgency badge with pulsing dot. News2TierBadgeFromScore() helper. |
| VitalsBreakdownGrid | src/components/clinical/VitalsBreakdownGrid.tsx | Atomic SpO2/HR/Temp/BP/RR/ACVPU/O2 display cards with SQI progress bars. Calculates NEWS2 score if not provided. |
| CardScannerModal | src/components/clinical/CardScannerModal.tsx | Webcam QR (html5-qrcode, dynamic import ssr: false) + Web NFC (NDEFReader). Decodes base64 CBOR, calls verifyCborCardPayload(). |
| RedAlertToastBanner | src/components/clinical/RedAlertToastBanner.tsx | Full-screen RED alert toast (aria-live="assertive"), audio beep, auto-dismiss 10s, View/Dismiss actions. |
| SmsDispatchDrawer | src/components/clinical/SmsDispatchDrawer.tsx | Zero-PHI SMS dispatch: template select, recipient phone, variable interpolation, dispatch via onDispatch callback. |
| DashboardShell | src/components/layouts/dashboard/DashboardShell.tsx | Sidebar navigation, header, user block, sign-out. Filters nav items by userRole. |
| DashboardHeader | src/components/layouts/dashboard/DashboardHeader.tsx | Page title/subtitle/actions strip. |
| LoginForm | src/components/form/login-form.tsx | react-hook-form + zod (email/password), calls useLogin(). Demo credentials shown. |
| EnrollDeviceForm | src/components/form/enroll-device-form.tsx | ESP32 JWK enrollment: kid, publicKey (JWK JSON), facilityId, name. Parses JWK JSON. |
| UserProvisionForm | src/components/form/user-provision-form.tsx | User creation: DOCTOR/CAREGIVER/PATIENT roles, BMDC reg required for doctors. |
| RulesetEditorForm | src/components/form/ruleset-editor-form.tsx | NEWS2 threshold matrix editor with zod nested schemas, range inputs, ACVPU checkboxes, O2 toggles. |
| RapidRxForm | src/components/form/rapid-rx-form.tsx | Prescription composer: formulary autocomplete, 1+0+1 frequency chips, SMS toggle, multi-item field array. |

#### Data Fetching & Realtime Layer

- **src/lib/apiClient.ts**: Fetch wrapper with API_BASE = process.env.NEXT_PUBLIC_API_URL ?? '/api/v1'. JWT Bearer injection from rv_access_token cookie. Automatic token refresh on 401 (refresh token from rv_refresh_token). ApiError class with status/code/message/details. Cookie keys: rv_access_token, rv_refresh_token, rv_user. authApi.login(email, password) — note: uses email field (backend expects identifier).
- **src/hooks/**: 8 hook modules, all TanStack Query v5. Each hook maps to one /api/v1/* endpoint (per AGENTS.md rule #9). Key hooks: useLogin, useUsers, useDevices, useEnrollDevice, useRevokeDevice, useRuleset, usePublishRuleset, useReferralQueue, useReferralDetail, useResolveReferral, usePatientClinicalView, useCardLookup, useFormulary, useCreatePrescription, useSmsTemplates, useDispatchSms, useSmsDispatchLogs, useRedAlertSocket.
- **src/lib/webCryptoVerifier.ts**: verifyCborCardPayload(cborBytes) — CBOR decode via cbor-x, JWKS cached lookup, revoked-kid check (isKeyRevoked + revokedAt timestamp comparison), ECDSA P-256 raw r||s verify via crypto.subtle.verify. NEWS2 scoring engine (calculateNews2Score, getNews2Tier, getNews2Color) matching STITCH v1.0 threshold matrix exactly.
- **src/lib/offlineJwksCache.ts**: IndexedDB schema (jwks, formulary, mutations stores). JWKSEntry includes keys, fetchedAt, revokedKids: string[], revokedAt: Record<string, number>. TTL: 7 days JWKS, 30 days formulary. queueMutation/getPendingMutations for offline background sync.
- **src/types/**: 5 type modules + index. auth.types.ts (User.role: 'ADMIN'|'DOCTOR', LoginRequest {email, password}), clinical.types.ts (WSAlertMessage.type: 'RED_ALERT'|..., Device {kid, publicKey: JsonWebKey, facilityId, name}), rx.types.ts, sms.types.ts, dashboard.types.ts.

#### Offline Cryptographic Verification Engine

Flow in verifyCborCardPayload():
1. CBOR decode via cbor-x decode(). Extracts patient_uid, vitals (spo2, hr, temp, bp_sys, bp_dia, rr, acvpu, o2_therapy), timestamp (Unix seconds from DS3231 RTC), kid, sig (Uint8Array or number[]).
2. Structure validation: requires patient_uid, kid, sig; signature must be exactly 64 bytes.
3. Vitals range validation: SpO2 0-100, HR 30-250, Temp 30-45°C, BP Sys 50-300, BP Dia 30-200, RR 0-60, ACVPU in {A,C,V,P,U}.
4. Timestamp validation: payload timestamp (×1000 to ms) must be within 5 min ago to 1 hour future vs Date.now().
5. Revocation check: isKeyRevoked(kid) → if revoked, fetch full JWKS, compare revokedAt[kid] ≤ payload timestamp → reject if revoked before/at signing time.
6. JWKS lookup: getCachedJWKS() → find key by kid. If not cached → error "JWKS not cached. Online verification required."
7. Signature verify: crypto.subtle.importKey('jwk', key, {ECDSA, P-256}, true, ['verify']), then crypto.subtle.verify({ECDSA, SHA-256}, publicKey, sig, reconstructUnsignedCborBytes(payload)). The unsigned CBOR is re-encoded in deterministic key order (patient_uid, vitals, timestamp, kid) to match ESP32 signing.

---

## 3. Screen-by-Screen & Module-by-Module Inventory (Done vs. Mocked vs. Missing)

### All 14 Routes

| # | Route | Screen ID | Role | File Path | UI State | Data Source | Hooks/Mutations Needed to Go Live |
|---|-------|-----------|------|-----------|----------|-------------|-----------------------------------|
| 1 | / | PUB-01 | Public | src/app/(public)/(marketing)/page.tsx | Built (static) | None (marketing) | None |
| 2 | /login | PUB-02 | Public | src/app/(public)/(authentication)/login/page.tsx + src/components/form/login-form.tsx | Built (structural) | useLogin() → POST /auth/login — wired but contract-mismatched ({email,password} vs {identifier,password}) | Fix login payload field email→identifier; fix NEXT_PUBLIC_API_URL |
| 3 | /forgot-password | PUB-03 | Public | src/app/(public)/(authentication)/forgot-password/page.tsx | Stub | setTimeout mock (1s), "TODO: Call forgot password API" | Implement forgot-password API call (endpoint not in backend report — verify if exists) |
| 4 | /unauthorized | PUB-04 | Public | src/app/unauthorized/page.tsx | Built (static fallback) | None | None |
| 5 | /admin | A-01 | ADMIN | src/app/(dashboard)/admin/page.tsx | Stub — fully mocked | metrics array + gatewayRejections array (hardcoded) | useSyncTelemetry/useGatewayRejections (no exact hook exists; may need new hook) + GET /.well-known/jwks.json + GET /api/v1/formulary |
| 6 | /admin/users | A-02 | ADMIN | src/app/(dashboard)/admin/users/page.tsx | Stub — fully mocked | mockUsers array (5 users incl. CAREGIVER/PATIENT roles), mockFacilities array; handleSubmit = setTimeout 1s | useUsersQuery + useCreateUser + useUpdateUser (exist in admin.hooks.ts but not called by page) |
| 7 | /admin/devices | A-03 | ADMIN | src/app/(dashboard)/admin/devices/page.tsx | Stub — fully mocked | mockDevices array (5 devices), mockFacilities; handleSubmit = setTimeout 1s; revoke/activate = alert() stubs | useDevicesQuery + useEnrollDevice + useRevokeDevice (exist but not called) |
| 8 | /admin/rulesets | A-04 | ADMIN | src/app/(dashboard)/admin/rulesets/page.tsx | Stub — fully mocked | mockRulesets array; handleSubmit = setTimeout 1.5s | useRuleset + usePublishRuleset (exist but not called); GET /triage/ruleset/history exists in ruleset.api.ts |
| 9 | /admin/sms-governance | A-05 | ADMIN | src/app/(dashboard)/admin/sms-governance/page.tsx | Stub — fully mocked | mockTemplates (5 templates, some violate Zero-PHI — include patientUid, facility in body), mockAuditLogs; handleTemplateSubmit = setTimeout 1s | useSmsTemplates + useSmsAuditLogs (exist but not called); remove POST/PATCH/DELETE template mutations (backend only has GET) |
| 10 | /admin/audit | A-06 | ADMIN | src/app/(dashboard)/admin/audit/page.tsx | Stub — fully mocked | mockAuditLogs array (8 entries incl. CAREGIVER role); export CSV = stub button | useAuditLogs (exists but calls syncApi.pullDelta — wrong endpoint for audit logs; should be GET /sms/audit-logs or dedicated audit endpoint) |
| 11 | /doctor | D-01 | DOCTOR | src/app/(dashboard)/doctor/page.tsx | Partial — hybrid | mockReferrals fallback when queueData absent; useRedAlertSocket (WS live, contract-mismatched); useReferralQueue (called but data ignored if absent); useResolveReferral (instantiated but handleAccept/handleReject = setTimeout stubs, NOT calling mutation) | Wire useResolveReferral.mutate() into handleAccept/handleReject; remove mockReferrals fallback; fix WS message type (RED_ALERT → TRIAGE_ALERT/NEW_RED_REFERRAL); fix WS URL |
| 12 | /doctor/patients/[patientId] | D-02 | DOCTOR | src/app/(dashboard)/doctor/patients/[patientId]/page.tsx | Stub — fully mocked | mockPatient, mockEncounters (3), mockPrescriptions (2); usePatientClinicalView called but data ignored (const p = patient \|\| mockPatient) | Wire usePatientClinicalView data; remove mock fallback |
| 13 | /doctor/referrals/[referralId] | D-03 | DOCTOR | src/app/(dashboard)/doctor/referrals/[referralId]/page.tsx | Stub — fully mocked | mockReferral, mockSmsTemplates (2); handleAccept/handleReject/handleOverride/handleSmsDispatch = setTimeout 1s stubs | Wire useResolveReferral + useSmsDispatch; remove mocks |
| 14 | /doctor/sms (nav item only) | — | DOCTOR | Referenced in doctor/layout.tsx nav (/doctor/sms) | Missing — route not implemented | No page file exists | Create page + wire useSmsTemplates + useDispatchSms |

### Mock Variable Inventory (exact names, where found)

| Mock Variable | File | Used By |
|---------------|------|---------|
| mockUsers | admin/users/page.tsx | A-02 user table |
| mockFacilities | admin/users/page.tsx, admin/devices/page.tsx | Form selects |
| mockDevices | admin/devices/page.tsx | A-03 device table |
| mockRulesets | admin/rulesets/page.tsx | A-04 ruleset list |
| mockTemplates | admin/sms-governance/page.tsx | A-05 template table |
| mockAuditLogs | admin/sms-governance/page.tsx, admin/audit/page.tsx | A-05 audit tab, A-06 ledger |
| gatewayRejections | admin/page.tsx | A-01 rejection metrics table |
| metrics | admin/page.tsx | A-01 stat cards |
| mockReferrals | doctor/page.tsx | D-01 fallback queue |
| mockPatient | doctor/patients/[patientId]/page.tsx | D-02 fallback patient |
| mockEncounters | doctor/patients/[patientId]/page.tsx | D-02 encounter history |
| mockPrescriptions | doctor/patients/[patientId]/page.tsx | D-02 prescription history |
| mockReferral | doctor/referrals/[referralId]/page.tsx | D-03 referral details |
| mockSmsTemplates | doctor/referrals/[referralId]/page.tsx | D-03 SMS drawer templates |

### setTimeout Stub Mutation Handlers

| Page | Handler | Stub Implementation |
|------|---------|---------------------|
| admin/users/page.tsx | handleSubmit | await new Promise(r => setTimeout(r, 1000)) |
| admin/devices/page.tsx | handleSubmit | await new Promise(r => setTimeout(r, 1000)) |
| admin/rulesets/page.tsx | handleSubmit | await new Promise(r => setTimeout(r, 1500)) |
| admin/sms-governance/page.tsx | handleTemplateSubmit | await new Promise(r => setTimeout(r, 1000)) |
| doctor/page.tsx | handleAccept/handleReject | setTimeout stubs — useResolveReferral instantiated but .mutate() NOT called |
| doctor/referrals/[referralId]/page.tsx | handleAccept/handleReject/handleOverride/handleSmsDispatch | await new Promise(r => setTimeout(r, 1000)) |

---

## 4. Backend Integration Gap Summary

Cross-referenced with ./BACKEND_INTEGRATION_REPORT.md (backend base: http://localhost:4000/api/v1).

### 4.1 Environment URLs & Ports (BLOCKER)

| Item | Frontend (.env.example) | Backend (actual) | Status |
|------|-------------------------|------------------|--------|
| API base URL | https://api.rural-vitals.example.com/api/v1 | http://localhost:4000/api/v1 | Wrong host + protocol + missing port alignment |
| WS URL | wss://api.rural-vitals.example.com/ws | ws://localhost:4000/ws/alerts/:facility_id | Wrong host/scheme/port; missing facility path segment |
| useRedAlertSocket.ts fallback | ws://localhost:8080/ws | N/A (no backend on 8080) | Wrong port |
| WS path construction | ${WS_BASE}/alerts/${facilityId}?token= | ws://localhost:4000/ws/alerts/{facilityId}?token=<JWT> | Path has /ws/ prefix missing from base; base is ws://localhost:8080/ws |

Fix: Update .env.example/.env.local to http://localhost:4000/api/v1 and ws://localhost:4000. Update useRedAlertSocket.ts to construct ws://localhost:4000/ws/alerts/${facilityId}?token=${jwt} and remove 8080 fallback.

### 4.2 Authentication Payload (BLOCKER)

| Item | Frontend | Backend | Status |
|------|----------|---------|--------|
| Login request | {email: string, password: string} (LoginRequest in auth.types.ts) | {identifier: string, password: string} | Field name mismatch: email → identifier |
| Login response | {accessToken, refreshToken, user: {id, role, facilityId}} | Same shape | Compatible |
| Token cookies | rv_access_token, rv_refresh_token, rv_user | Backend sets cookies (per report) | Compatible |
| User.role union | 'ADMIN' \| 'DOCTOR' | 'ADMIN' \| 'DOCTOR' \| 'CAREGIVER' \| 'PATIENT' | Missing CAREGIVER/PATIENT |
| RoleGuard/middleware role check | ADMIN|DOCTOR only | Should accept all 4 roles | Blocks CAREGIVER/PATIENT |

Fix: Change LoginRequest.email → LoginRequest.identifier in auth.types.ts, LoginForm, apiClient.authApi.login. Extend User.role, JwtPayload.role, RoleGuard.allowedRoles, middleware.parseUser, authUtils (getRoleFromToken, canAccessRoute, requireRole, formatRoleDisplay, getRouteForRole, getRedirectPath) to include CAREGIVER\|PATIENT.

### 4.3 WebSocket & Real-Time Alerts (BLOCKER — blocks AGENTS.md rule #1: 100ms RED render)

| Item | Frontend | Backend | Status |
|------|----------|---------|--------|
| WS message type | {type: 'RED_ALERT' \| 'YELLOW_ALERT' \| 'GREEN_ALERT' \| ...} | {type: 'TRIAGE_ALERT', event: 'NEW_RED_REFERRAL', ...} | Frontend listens for RED_ALERT; backend emits TRIAGE_ALERT/NEW_RED_REFERRAL |
| WS path | /alerts/:facilityId?token= | /ws/alerts/:facility_id?token=<JWT> | Missing /ws/ segment in path |
| WS auth | JWT in query param ?token= | JWT in query param | Compatible |
| Reconnect | Exponential backoff (1s→30s max) | Exponential backoff (1s, 2s, 4s, 8s, max 30s) | Compatible |
| Heartbeat | Ping every 30s | Ping every 30s, pong within 10s | Compatible |
| RedAlertToastBanner props | ReferralSummary | Backend ReferralSummary shape | Shape unverified against backend report |

Fix: Update WSAlertMessage.type discriminator in clinical.types.ts to include 'TRIAGE_ALERT'; update useRedAlertSocket.ts switch to handle type: 'TRIAGE_ALERT' with event: 'NEW_RED_REFERRAL'; construct correct WS URL with /ws/ prefix.

### 4.4 Device Enrollment & JWKS / Crypto (BLOCKER — blocks AGENTS.md rule #1: revoked-kid check)

| Item | Frontend | Backend | Status |
|------|----------|---------|--------|
| Enroll payload | DeviceEnrollData {kid, publicKey: JsonWebKey, facilityId, name} | {hardware_serial, assigned_facility_id, public_key_pem, firmware_version, ...} | Field names + types differ completely |
| JWKS response | {keys: JsonWebKey[]} | {keys[], revoked_kids[], per-key status/revoked_at} | Frontend getJWKS returns {keys: JsonWebKey[]} — missing revoked_kids[] and per-key metadata |
| offlineJwksCache.ts JWKSEntry | {keys, fetchedAt, revokedKids: string[], revokedAt: Record<string,number>} | Backend provides revoked_kids[] + per-key status/revoked_at | Frontend has the fields but cacheJWKS() does NOT populate revokedKids/revokedAt from network response (preserves existing values only) |
| webCryptoVerifier.ts revocation check | isKeyRevoked(kid) → boolean; then compares revokedAt ≤ payloadTimestampMs | Backend provides revocation timestamps | Logic present but depends on revokedAt being populated from network (see above) |
| Timestamp source | payload.timestamp * 1000 (DS3231 RTC seconds) | DS3231 RTC Unix seconds | Compatible |
| Signature format | Raw 64-byte r||s, ECDSA P-256, SHA-256 | Raw 64-byte r||s | Compatible |
| CBOR library | cbor-x decode/encode | ESP32 CBOR | Compatible |

Fix: Remap DeviceEnrollData payload to backend fields (kid→hardware_serial, publicKey→public_key_pem PEM string, facilityId→assigned_facility_id, add firmware_version). Update deviceApi.getJWKS() response type to include revoked_kids[] and per-key status/revoked_at. Update cacheJWKS() to accept and store revokedKids/revokedAt from network response.

### 4.5 Sync / Delta (BLOCKER — blocks offline-first architecture, AGENTS.md rule #3)

| Item | Frontend | Backend | Status |
|------|----------|---------|--------|
| syncApi.pullDelta(since: number) | GET /sync/pull?since=<number> | GET /sync/pull?since=<bigint cursor> + per-entity since_* params | since is number, not bigint cursor; no per-entity params; GET should not have body |
| syncApi.pushMutations(mutations) | POST /sync/push {mutations} | Backend sync push contract | Unverified |
| syncApi.verifyOfflinePayload(payload) | POST /verify {payload} | POST /verify | Payload shape unverified |
| OfflineStatusBanner.handleSync | fetch('/api/sync/pull?since=...') | Same path but relative (not via apiClient) | Bypasses apiClient (no auth token, no base URL) |

Fix: Change since param type to bigint (or string-encoded bigint). Send per-entity since_users, since_devices, etc. Use apiClient.get instead of raw fetch for auth. Remove {mutations} body from GET.

### 4.6 SMS Templates & Endpoints (BLOCKER — blocks BTRC Zero-PHI compliance, AGENTS.md rule #1)

| Item | Frontend | Backend | Status |
|------|----------|---------|--------|
| GET /sms/templates | Exists | Exists | Compatible |
| POST /sms/templates | Exists (createTemplate) | Not in backend | Frontend has endpoint backend doesn't |
| PATCH /sms/templates/:id | Exists (updateTemplate) | Not in backend | Frontend has endpoint backend doesn't |
| DELETE /sms/templates/:id | Exists (deleteTemplate) | Not in backend | Frontend has endpoint backend doesn't |
| POST /sms/dispatch | Exists | Exists | Compatible |
| GET /sms/audit-logs | Exists (getDispatchLogs + getAuditLogs) | Exists | Compatible |
| Zero-PHI validation | validateSmsContent() (≤70 BN / ≤160 EN) | BTRC rules | Logic present but mock templates in sms-governance/page.tsx include patientUid and facility in body — violates Zero-PHI |

Fix: Remove createTemplate, updateTemplate, deleteTemplate from sms.api.ts and useCreateSmsTemplate/useUpdateSmsTemplate/useDeleteSmsTemplate from admin.hooks.ts. Fix mock templates to exclude patient identifiers from body (use generic codes only).

### 4.7 Other Endpoint Mismatches

| Item | Frontend | Backend | Status |
|------|----------|---------|--------|
| PATCH /referrals/:id/resolve | referralApi.resolveReferral() | PATCH /referrals/:id | Path has /resolve suffix; backend resolves via PATCH /referrals/:id |
| POST /patients/verify-card | patientApi.verifyCard() | GET /patients?cardUid= | /verify-card is non-existent; backend uses query param lookup |
| GET /triage/ruleset/history | rulesetApi.listRulesets() | Not clearly in backend report | Unverified |
| Response envelopes | {users: User[]; total}, {patients: Patient[]; total}, {referrals: ReferralSummary[]; total} | {data: [...], meta: {total, page, limit}} | Envelope mismatch — frontend uses custom envelopes, backend uses {data, meta} |

---

## 5. Step-by-Step Roadmap to Finish the Frontend

### Phase 1: Dependencies & Environment Configuration

1. Restore node_modules in ./frontend (run npm install) — required before any typecheck/build.
2. Create .env.local with correct values:
   NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
   NEXT_PUBLIC_WS_URL=ws://localhost:4000
   NEXT_PUBLIC_APP_ENV=development
   NEXT_PUBLIC_ENABLE_NFC=true
   NEXT_PUBLIC_ENABLE_CAMERA_QR=true
3. Verify src/lib/apiClient.ts reads process.env.NEXT_PUBLIC_API_URL (it does: ?? '/api/v1' fallback).
4. Verify useRedAlertSocket.ts reads process.env.NEXT_PUBLIC_WS_URL (it does: ?? 'ws://localhost:8080/ws' fallback — must change).

### Phase 2: Auth, RBAC & API DTO Alignment

1. Login payload: Change LoginRequest.email → LoginRequest.identifier in src/types/auth.types.ts. Update src/components/form/login-form.tsx (field label/name email→identifier, zod schema). Update src/lib/apiClient.ts authApi.login(email, password) → authApi.login(identifier, password).
2. Roles: Extend User.role, JwtPayload.role to 'ADMIN' \| 'DOCTOR' \| 'CAREGIVER' \| 'PATIENT' in auth.types.ts. Update middleware.ts parseUser(), RoleGuard.tsx allowedRoles, authUtils.ts (getRoleFromToken, canAccessRoute, requireRole, formatRoleDisplay, getRouteForRole, getRedirectPath), dashboard.types.ts NavItem.roles and AuditLogEntry.userRole.
3. Response envelopes: Align all apiClient.get<T>() response types to backend {data: T[]; meta: {total, page, limit}} or create adapter layer. Update user.api.ts, patient.api.ts, referral.api.ts, sms.api.ts accordingly.
4. /verify-card: Remove or redirect to GET /patients?cardUid= per backend contract.

### Phase 3: WebSocket & Crypto Verifier Alignment

1. WS message type: Add 'TRIAGE_ALERT' to WSAlertMessage.type union in clinical.types.ts. Update useRedAlertSocket.ts switch to handle type: 'TRIAGE_ALERT' with event: 'NEW_RED_REFERRAL' (plus YELLOW_ALERT/GREEN_ALERT/QUEUE_UPDATE/SYNC_COMPLETE per STITCH §4.2).
2. WS URL: Change WS_BASE fallback from ws://localhost:8080/ws to ws://localhost:4000. Construct path ${WS_BASE}/ws/alerts/${facilityId}?token=${token} (add /ws/ segment).
3. JWKS revoked-kids: Update deviceApi.getJWKS() return type to include revoked_kids: string[] and per-key status/revoked_at. Update cacheJWKS() to accept and persist revokedKids/revokedAt from network response (currently only preserves existing IndexedDB values).
4. RedAlertToastBanner: Verify props match backend ReferralSummary shape emitted in TRIAGE_ALERT. Confirm <100ms render per AGENTS.md rule #1 (no debounce/throttling).

### Phase 4: Replace Admin & Doctor Mocks with Live TanStack Query Hooks

1. Admin A-01 (/admin): Replace metrics + gatewayRejections mocks with live hooks. May need new hooks for sync telemetry and gateway rejections (no exact hook exists yet).
2. Admin A-02 (/admin/users): Replace mockUsers with useUsersQuery. Wire handleSubmit → useCreateUser.mutate(). Wire edit/delete → useUpdateUser/useDeactivateUser.
3. Admin A-03 (/admin/devices): Replace mockDevices with useDevicesQuery. Wire handleSubmit → useEnrollDevice.mutate(). Wire revoke/activate → useRevokeDevice.mutate().
4. Admin A-04 (/admin/rulesets): Replace mockRulesets with useRuleset/usePublishRuleset. Wire handleSubmit → usePublishRuleset.mutate().
5. Admin A-05 (/admin/sms-governance): Replace mockTemplates with useSmsTemplates. Remove POST/PATCH/DELETE template mutations. Fix Zero-PHI mock template content. Wire useSmsAuditLogs for audit tab.
6. Admin A-06 (/admin/audit): Replace mockAuditLogs with proper audit hook (currently useAuditLogs incorrectly calls syncApi.pullDelta).
7. Doctor D-01 (/doctor): Remove mockReferrals fallback. Wire useResolveReferral.mutate() into handleAccept/handleReject. Ensure useReferralQueue is sole data source.
8. Doctor D-02 (/doctor/patients/[patientId]): Remove mockPatient/mockEncounters/mockPrescriptions. Wire usePatientClinicalView data + usePatientPrescriptions.
9. Doctor D-03 (/doctor/referrals/[referralId]): Remove mockReferral/mockSmsTemplates. Wire useResolveReferral + useSmsDispatch into handleAccept/handleReject/handleOverride/handleSmsDispatch.
10. Doctor /doctor/sms: Create missing page (referenced in nav but not implemented).

### Phase 5: Device Enrollment, Sync & SMS Contract Fixes

1. Device enrollment: Remap DeviceEnrollData payload to backend fields (hardware_serial, assigned_facility_id, public_key_pem, firmware_version). Update enroll-device-form.tsx accordingly (PEM string input instead of JWK JSON).
2. Sync/pull: Change since to bigint cursor. Add per-entity since_* params. Use apiClient.get instead of raw fetch in OfflineStatusBanner.handleSync.
3. SMS: Remove POST/PATCH/DELETE template endpoints from sms.api.ts and admin.hooks.ts.

### Phase 6: Verification

1. Run npx tsc --noEmit inside ./frontend — target: 0 errors.
2. Run npm run build — target: 0 errors, 14 pages generated.
3. Run E2E test vectors per AGENTS.md §10:
   - verifyCborCardPayload: happy path, revoked key, malformed CBOR, clock skew > 5 min.
   - WS /ws/alerts/{facilityId}: inject RED-tier NEWS2 payload, verify <100ms render in RedAlertToastBanner.
   - E2E: Admin device enrollment → Doctor card scan → Verified vitals display.

---

## Document Integrity

This document was generated strictly from read-only inspection of the ./frontend codebase. No application code, package files, or .env files were modified, created, renamed, or deleted. The only file created by this audit is ./FRONTEND_ARCHITECTURE_AND_STATUS.md itself (this document).
