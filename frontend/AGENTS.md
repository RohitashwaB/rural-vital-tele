# Kilo Code Architectural & Clinical UI Rules

## 1. Clinical Safety First
- **NEWS2 Triage Integrity**: RED tier referrals MUST render within 100ms of WebSocket receipt. No debounce, no throttling.
- **Zero-PHI SMS**: All outbound SMS templates MUST pass BTRC validation (<=70 Bangla UCS-2 chars / <=160 English GSM-7 chars). Zero patient identifiers in message body.
- **Cryptographic Verification**: Every walk-in card scan MUST verify ECDSA P-256 signature against cached JWKS before displaying vitals. Revoked key IDs (`revoked_kids`) MUST be checked.

## 2. Role Isolation (Strict)
- **ADMIN routes** (`/admin/*`): Enforced by `RoleGuard(['ADMIN'])` in layout. Zero access for DOCTOR role.
- **DOCTOR routes** (`/doctor/*`): Enforced by `RoleGuard(['DOCTOR'])` in layout. Zero access for ADMIN role.
- **Route Violations**: Redirect to `/unauthorized` with audit log entry.

## 3. Offline-First Architecture
- **IndexedDB Caching**: `/.well-known/jwks.json` and `/api/v1/formulary` cached via `offlineJwksCache.ts`.
- **Service Worker**: `public/sw.js` caches static assets + JWKS + formulary for clinic tablet resilience.
- **Manual Delta Sync**: `OfflineStatusBanner` provides "Sync Now" button triggering `GET /sync/pull?since=<timestamp>`.

## 4. Design System Compliance (DESIGN.md)
- **Clinical Slate** (`#1E2D3D`) + **Deep Teal** (`#0D5D5E`) primary palette.
- **NEWS2 Semantic Tokens**: `--news2-red: #DC2626`, `--news2-yellow: #F59E0B`, `--news2-green: #16A34A` (WCAG AA on Clinical Slate).
- **Typography**: Inter (UI), JetBrains Mono (vitals, crypto timestamps).
- **Spacing**: 4px base unit. Touch targets >= 44x44px for clinical tablet use.

## 5. Code Quality Gates
- **TypeScript**: `strict: true`, `noUncheckedIndexedAccess: true`. Zero `any` in clinical types.
- **ESLint**: `next/core-web-vitals` + `plugin:@typescript-eslint/recommended-type-checked`.
- **Build Must Pass**: `npm run build` zero errors before merge.

## 6. Web Crypto Standards
- **Algorithm**: ECDSA P-256 (secp256r1), SHA-256 hash.
- **Signature Format**: Raw 64-byte `r || s` (no DER encoding).
- **CBOR Decoding**: `cbor-x` library for `CBORPayload` parsing.
- **Timestamp Source**: DS3231 hardware RTC from ESP32 payload (not `Date.now()`).

## 7. Accessibility (WCAG 2.1 AA)
- **Color Contrast**: NEWS2 badges meet 4.5:1 on Clinical Slate.
- **Keyboard Navigation**: All interactive elements reachable and operable.
- **Screen Readers**: `aria-live="assertive"` for `RedAlertToastBanner`, `role="status"` for queue updates.
- **Focus Management**: Modal traps focus, restores on close.

## 8. State Management
- **TanStack Query**: Server state (caching, invalidation, optimistic updates).
- **React Context**: Auth (JWT, role), Theme, Toaster.
- **NO Redux/Zustand**: Keep bundle lean for offline clinic tablets.

## 9. API Contract Adherence
- **1:1 Mapping**: Each `src/api/*.api.ts` mirrors exactly one backend `/api/v1/*` endpoint.
- **Typed Responses**: Return types match backend OpenAPI schema.
- **Error Handling**: `ApiError` class with `status`, `code`, `message` for UI translation.

## 10. Testing Requirements
- **Unit**: `webCryptoVerifier.ts` (happy path, revoked key, malformed CBOR, clock skew).
- **Integration**: `CardScannerModal` (QR + NFC mock), `RedAlertToastBanner` (WS message injection).
- **E2E**: Admin device enrollment -> Doctor card scan -> Verified vitals display.

---

## Build Status (2026-12-01)
- **TypeScript**: `npx tsc --noEmit` ✅ 0 errors
- **Production Build**: `npm run build` ✅ 0 errors, 14 pages generated
- **Middleware**: `middleware.ts` active (role isolation ADMIN/DOCTOR)
- **Dynamic Imports**: `CardScannerModal` (`html5-qrcode`) dynamically imported with `ssr: false` — excluded from `/doctor` initial bundle

### First Load JS Bundle Sizes (Next.js 14.2.0)
| Route | Size | First Load JS |
|-------|------|---------------|
| `/` | 3.81 kB | 104 kB |
| `/login` | 6.75 kB | **140 kB** |
| `/forgot-password` | 3.55 kB | 130 kB |
| `/unauthorized` | 3.24 kB | 104 kB |
| `/admin` | 4.94 kB | **106 kB** |
| `/admin/audit` | 6.06 kB | **107 kB** |
| `/admin/devices` | 4.57 kB | **135 kB** |
| `/admin/rulesets` | 4.64 kB | **135 kB** |
| `/admin/sms-governance` | 4.95 kB | **109 kB** |
| `/admin/users` | 4.57 kB | **135 kB** |
| `/doctor` | 12.1 kB | **141 kB** |
| `/doctor/patients/[patientId]` | 5.38 kB | **135 kB** |
| `/doctor/referrals/[referralId]` | 4.27 kB | **130 kB** |
| `/_not-found` | 137 B | 87.2 kB |

**Shared**: 87 kB (chunks: 31.3 kB + 53.6 kB + 2.06 kB)

---

## Next Agent Queue (Backend Integration)
1. **Replace mock arrays** in `/admin/*` and `/doctor/*` pages with typed TanStack Query hooks from `src/hooks/`:
   - `useUsersQuery`, `useDevicesQuery`, `useRulesetsQuery`, `useSmsTemplatesQuery`, `useAuditLogsQuery`
   - `useReferralQueue`, `usePatientClinicalView`, `useResolveReferral`, `useSmsDispatch`
2. **Configure environment variables** in `.env.local`:
   - `NEXT_PUBLIC_API_URL` → FastAPI gateway base (e.g., `https://api.rural-vitals.example.com/api/v1`)
   - `NEXT_PUBLIC_WS_URL` → WebSocket gateway (e.g., `wss://api.rural-vitals.example.com/ws`)
3. **Run E2E test vector** against:
   - `verifyCborCardPayload` in `src/lib/webCryptoVerifier.ts` (happy path, revoked key, malformed CBOR, clock skew)
   - `WS /ws/alerts/{facilityId}` — inject RED-tier NEWS2 payload, verify `<100ms` render in `RedAlertToastBanner`