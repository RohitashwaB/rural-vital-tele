# Frontend Build Status — 2026-12-05

## ✅ Quality Gates Passed (all exit 0)
| Check | Status | Details |
|-------|--------|---------|
| ESLint (`npm run lint`) | **PASS** | 0 errors (3 font warnings only) |
| TypeScript (`npx tsc --noEmit`) | **PASS** | 0 errors |
| Production Build (`npm run build`) | **PASS** | 0 errors, 15 pages generated |
| Middleware | **ACTIVE** | `middleware.ts` enforces ADMIN/DOCTOR role isolation |

> Lint is now non-interactive: `.eslintrc.json` (`next/core-web-vitals` +
> `plugin:@typescript-eslint/recommended-type-checked`) was added because Next 14.2
> `next lint` ignores flat `eslint.config.mjs` and prompts interactively.

## 📦 First Load JS Bundle Sizes (Next.js 14.2.0)
### Public Routes
| Route | Size | First Load JS |
|-------|------|---------------|
| `/` | 4 kB | 105 kB |
| `/login` | 4.46 kB | 134 kB |
| `/forgot-password` | 3.7 kB | 132 kB |
| `/unauthorized` | 3.43 kB | 104 kB |

### Admin Routes (all static)
| Route | Size | First Load JS |
|-------|------|---------------|
| `/admin` | 2.06 kB | 107 kB |
| `/admin/audit` | 1.14 kB | 106 kB |
| `/admin/devices` | 2.73 kB | 108 kB |
| `/admin/rulesets` | 2.63 kB | 108 kB |
| `/admin/sms-governance` | 1.2 kB | 106 kB |
| `/admin/users` | 3.06 kB | 136 kB |

### Doctor Routes
| Route | Size | First Load JS |
|-------|------|---------------|
| `/doctor` | 5.18 kB | 107 kB |
| `/doctor/patients/[patientId]` | 4.48 kB | 137 kB (dynamic) |
| `/doctor/referrals/[referralId]` | 10.8 kB | 151 kB (dynamic) |
| `/doctor/profile` | 3.1 kB | 115 kB |

### Shared
- **Total shared**: 87 kB (`23-…js` 31.3 kB + `fd9d…js` 53.6 kB + 2.04 kB other)
- **Middleware**: 27.2 kB

## 🔍 Screen-by-Screen Audit (live API wiring)
### Admin (6 screens)
| Screen | Data source | Status |
|--------|-------------|--------|
| `/admin` (overview) | `useHealthzQuery`, `useFacilitiesQuery`, `useGatewayRejectionsQuery` | Live |
| `/admin/users` | `useUsersQuery` + `UserProvisionForm` (zod, conditional BMDC/facility) | Live |
| `/admin/devices` | `useDevicesQuery`, `useEnrollDevice`, `useRevokeDevice`, live facilities | Live |
| `/admin/rulesets` | `useRuleset`, `useRulesets`, `usePublishRuleset` | Live |
| `/admin/sms-governance` | `useSmsTemplatesQuery`, status filter | Live |
| `/admin/audit` | `useAuditLogsQuery` | Live* |

### Login (1 screen)
| Screen | Data source | Status |
|--------|-------------|--------|
| `/login` | `useLogin` → routes by role | Live |

### Doctor (5 screens)
| Screen | Data source | Status |
|--------|-------------|--------|
| `/doctor` | live `user.facilityId`, `useReferralQueue`, `useRedAlertSocket` | Live |
| `/doctor/patients/[patientId]` | `usePatientClinicalView`, `usePatientPrescriptions`, `CardScannerModal` (ECDSA verify) | Live |
| `/doctor/referrals/[referralId]` | `useReferralDetail`, `useUpdateReferral`, live SMS, tier override, `RapidRxForm` | Live |
| `/doctor/profile` | current user, shift toggle, sign out | Live |

\* `/admin/audit`, `/audit/gateway-rejections`, `/healthz` are called per the
integration-report contract but are **not yet exposed by the backend** (backend gap,
not a frontend mock). UI renders empty/error states gracefully.

## 🔧 Fixes Applied This Pass
1. **Lint cleanup (172 → 0 errors)**: removed unused imports/vars, typed `JSON.parse`
   results to eliminate `no-unsafe-*`, prefixed floating promises with `void`, wrapped
   async form `onSubmit`/`onClick` handlers to satisfy `no-misused-promises`, converted
   type-only imports, escaped `'` as `&apos;`, fixed `react-hooks/rules-of-hooks` in
   `drawer.tsx` (moved early return after `useEffect`).
2. **Build fix**: `app/layout.tsx` used `<style jsx>` (styled-jsx) in a Server Component —
   replaced with a plain `<style>` tag.
3. **Honest reset flow**: `forgot-password` no longer fakes a send; directs user to
   facility administrator (no self-service reset endpoint exists).

## 📋 Next Agent Queue (Backend Integration)
1. **Backend endpoints**: expose `/audit/logs`, `/audit/gateway-rejections`, `/healthz`
   so the admin overview/audit screens show live data.
2. **Environment**: set `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` in `.env.local`.
3. **E2E test vectors** for `verifyCborCardPayload` (happy path, revoked key, malformed
   CBOR, clock skew) and `WS /ws/alerts/{facilityId}` RED-tier `<100ms` render.

## 📝 Notes
- Clinical types enforce zero `any` with `noUncheckedIndexedAccess: true`.
- NEWS2 semantic tokens meet WCAG 2.1 AA on Clinical Slate.
- Service worker (`public/sw.js`) caches JWKS + formulary for offline resilience.
- `CardScannerModal` (`html5-qrcode`) dynamically imported with `ssr: false`.