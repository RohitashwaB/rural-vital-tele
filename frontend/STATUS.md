# Frontend Build Status — 2026-12-01

## ✅ Quality Gates Passed
| Check | Status | Details |
|-------|--------|---------|
| TypeScript (`npx tsc --noEmit`) | **PASS** | 0 errors |
| Production Build (`npm run build`) | **PASS** | 0 errors, 14 pages generated |
| Middleware | **ACTIVE** | `middleware.ts` enforces ADMIN/DOCTOR role isolation |

## 📦 First Load JS Bundle Sizes (Next.js 14.2.0)

### Public Routes
| Route | Size | First Load JS |
|-------|------|---------------|
| `/` | 3.81 kB | 104 kB |
| `/login` | 6.75 kB | **140 kB** |
| `/forgot-password` | 3.55 kB | 130 kB |
| `/unauthorized` | 3.24 kB | 104 kB |

### Admin Routes (all static)
| Route | Size | First Load JS |
|-------|------|---------------|
| `/admin` | 4.94 kB | **106 kB** |
| `/admin/audit` | 6.06 kB | **107 kB** |
| `/admin/devices` | 4.57 kB | **135 kB** |
| `/admin/rulesets` | 4.64 kB | **135 kB** |
| `/admin/sms-governance` | 4.95 kB | **109 kB** |
| `/admin/users` | 4.57 kB | **135 kB** |

### Doctor Routes (dynamic)
| Route | Size | First Load JS |
|-------|------|---------------|
| `/doctor` | 12.1 kB | **141 kB** |
| `/doctor/patients/[patientId]` | 5.38 kB | **135 kB** |
| `/doctor/referrals/[referralId]` | 4.27 kB | **130 kB** |

### Shared Chunks
- **Total shared**: 87 kB
  - `chunks/23-9083f6b4171f18e7.js`: 31.3 kB
  - `chunks/fd9d1056-9ad55f5ca174cbd3.js`: 53.6 kB
  - Other: 2.06 kB

### Middleware
- `ƒ Middleware`: 27.2 kB

## 🔧 Key Fixes Applied
1. **Layout files** (`admin/layout.tsx`, `doctor/layout.tsx`): Added `'use client'` — were Server Components passing `onLogout` function to Client Component `DashboardShell`.
2. **Not-found page** (`not-found.tsx`): Added `'use client'` — Server Component passing `onClick` to `Button`.
3. **Dynamic import**: `CardScannerModal` in `/doctor` page now uses `next/dynamic` with `{ ssr: false }` — `html5-qrcode` excluded from initial bundle (bundle dropped from 12.6 kB → 12.1 kB).
4. **next/font removed**: Replaced with CSS variables (`--font-sans`, `--font-mono`) in `globals.css` — fixed `ERR_UNSUPPORTED_ESM_URL_SCHEME` on Windows/Node 26.
5. **PostCSS config**: Converted `postcss.config.mjs` → `postcss.config.js` (CommonJS) for Windows/Node 26 compatibility.
6. **TypeScript fixes**: 18+ files corrected across hooks, forms, clinical components, admin pages.

## 📋 Next Agent Queue (Backend Integration)

### 1. Replace Mock Data with TanStack Query Hooks
Replace static mock arrays in all `/admin/*` and `/doctor/*` pages with typed hooks from `src/hooks/`:
- **Admin**: `useUsersQuery`, `useDevicesQuery`, `useRulesetsQuery`, `useSmsTemplatesQuery`, `useAuditLogsQuery`
- **Doctor**: `useReferralQueue`, `usePatientClinicalView`, `useResolveReferral`, `useSmsDispatch`
- Each hook mirrors exactly one `/api/v1/*` endpoint (see `src/api/*.api.ts`)

### 2. Configure Environment Variables
Create `.env.local` with:
```bash
NEXT_PUBLIC_API_URL=https://api.rural-vitals.example.com/api/v1
NEXT_PUBLIC_WS_URL=wss://api.rural-vitals.example.com/ws
```
Update `src/lib/apiClient.ts` and `src/hooks/useRedAlertSocket.ts` to read these.

### 3. E2E Test Vectors
| Component | Test Case | Expected |
|-----------|-----------|----------|
| `webCryptoVerifier.ts::verifyCborCardPayload` | Happy path (valid ECDSA P-256, CBOR payload) | Returns `VerificationResult { ok: true, vitals, timestamp }` |
| | Revoked key ID (`revoked_kids` includes `kid`) | Returns `{ ok: false, error: 'REVOKED_KEY' }` |
| | Malformed CBOR | Returns `{ ok: false, error: 'CBOR_DECODE_ERROR' }` |
| | Clock skew > 5 min vs DS3231 RTC | Returns `{ ok: false, error: 'TIMESTAMP_SKEW' }` |
| `useRedAlertSocket.ts` → `WS /ws/alerts/{facilityId}` | Inject RED-tier NEWS2 payload (SpO₂ 85%, HR 135, etc.) | `RedAlertToastBanner` renders within **<100ms** (assertive ARIA live) |
| | WebSocket reconnection on drop | Auto-reconnect with exponential backoff, no duplicate alerts |

## 📝 Notes
- All clinical types in `src/types/clinical.types.ts` enforce zero `any` with `noUncheckedIndexedAccess: true`.
- NEWS2 semantic tokens (`--news2-red`, `--news2-yellow`, `--news2-green`) meet WCAG 2.1 AA on Clinical Slate background.
- Service worker (`public/sw.js`) caches JWKS + formulary for offline clinic tablet resilience.
- `ReactQueryDevtools` conditionally rendered only in `development` mode (see `src/providers/queryProvider.tsx:25`).