# RuralVitals STITCH Source of Truth v1.0

## 1. Screen Manifest

| Screen ID | Route | Role | Title | Description |
|-----------|-------|------|-------|-------------|
| PUB-01 | `/` | Public | Landing | System overview, quick sign-in CTA |
| PUB-02 | `/login` | Public | Unified Login | Admin & Doctor portal (role detected post-auth) |
| PUB-03 | `/forgot-password` | Public | Password Reset | Email-based reset flow |
| PUB-04 | `/unauthorized` | Public | Access Denied | Role violation / RLS scope rejection fallback |

| Screen ID | Route | Role | Title | Description |
|-----------|-------|------|-------|-------------|
| A-01 | `/admin` | ADMIN | System Health | Sync telemetry, gateway rejection metrics, JWKS freshness |
| A-02 | `/admin/users` | ADMIN | User Provisioning | Create Doctor (BMDC reg), Caregiver (CHW), Patient, Facility scopes |
| A-03 | `/admin/devices` | ADMIN | Device Enrollment | ESP32 ECDSA P-256 public key enroll / revoke lost/stolen kits |
| A-04 | `/admin/rulesets` | ADMIN | NEWS2 Ruleset Editor | Edit threshold matrix, cryptographically sign, publish versioned rulesets |
| A-05 | `/admin/sms-governance` | ADMIN | SMS Governance | BTRC Zero-PHI templates (≤70 BN / ≤160 EN), DLR audit logs |
| A-06 | `/admin/audit` | ADMIN | Audit Ledger | Immutable clinical confidentiality & RLS access audit trail |

| Screen ID | Route | Role | Title | Description |
|-----------|-------|------|-------|-------------|
| D-01 | `/doctor` | DOCTOR | Live Triage Queue | NEWS2 priority queue (RED→YELLOW→GREEN), walk-in card scan, WS alerts |
| D-02 | `/doctor/patients/[patientId]` | DOCTOR | Patient Clinical View | NEWS2-scoped vitals, verified readings, Rx history |
| D-03 | `/doctor/referrals/[referralId]` | DOCTOR | Referral Resolution | Tier override (mandatory reason), rapid Rx composer, SMS dispatch |

## 2. Role Routes & Guards

```typescript
// Route → Required Role
const ROLE_ROUTES = {
  '/admin*': ['ADMIN'],
  '/doctor*': ['DOCTOR'],
} as const;

// Middleware enforcement (proxy.ts)
export function roleGuard(pathname: string, userRole: string): boolean {
  for (const [pattern, roles] of Object.entries(ROLE_ROUTES)) {
    const regex = new RegExp('^' + pattern.replace('*', '.*') + '$');
    if (regex.test(pathname)) return roles.includes(userRole);
  }
  return true; // Public routes
}
```

## 3. Offline Crypto Verifier Contract

### 3.1 JWKS Cache (`offlineJwksCache.ts`)
```typescript
interface CachedJWKS {
  keys: JsonWebKey[];
  fetchedAt: number;           // Unix ms
  revokedKids: string[];       // kid values with revocation timestamp
  revokedAt: Record<string, number>; // kid -> revokedAt timestamp
}

const DB_NAME = 'rural-vitals-offline';
const STORE_JWKS = 'jwks';
const STORE_FORMULARY = 'formulary';
const STORE_REVOKED = 'revoked-kids';

// TTL: 7 days for JWKS, 30 days for formulary
const JWKS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FORMULARY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
```

### 3.2 CBOR Payload Structure (from ESP32)
```typescript
interface CBORPayload {
  patient_uid: string;         // 16-char alphanumeric
  vitals: {
    spo2: number;              // 0-100
    hr: number;                // 30-250
    temp: number;              // 30.0-45.0 °C
    bp_sys: number;            // 50-300
    bp_dia: number;            // 30-200
    rr: number;                // 0-60
    acvpu: 'A' | 'C' | 'V' | 'P' | 'U';
    o2_therapy: boolean;
  };
  timestamp: number;           // DS3231 RTC Unix seconds
  kid: string;                 // Key ID matching JWKS
  sig: Uint8Array;             // 64-byte raw r||s ECDSA P-256 signature
}
```

### 3.3 Verification Function (`webCryptoVerifier.ts`)
```typescript
async function verifyCborCardPayload(cborBytes: Uint8Array): Promise<VerificationResult> {
  // 1. Decode CBOR
  const payload = cbor.decode(cborBytes) as CBORPayload;

  // 2. Fetch JWKS from IndexedDB (or network fallback)
  const jwks = await getCachedJWKS();
  const key = jwks.keys.find(k => k.kid === payload.kid);
  if (!key) throw new Error(`Key ID ${payload.kid} not found in JWKS`);

  // 3. Check revocation
  if (jwks.revokedKids.includes(payload.kid)) {
    const revokedAt = jwks.revokedAt[payload.kid];
    throw new Error(`Key ${payload.kid} revoked at ${new Date(revokedAt).toISOString()}`);
  }

  // 4. Verify signature (raw r||s, ECDSA P-256, SHA-256)
  const publicKey = await crypto.subtle.importKey(
    'jwk', key, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']
  );

  // Reconstruct signed data (payload without sig)
  const { sig, ...unsignedPayload } = payload;
  const dataToVerify = new TextEncoder().encode(JSON.stringify(unsignedPayload));

  const isValid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    payload.sig,  // raw 64-byte r||s
    dataToVerify
  );

  return {
    valid: isValid,
    payload: isValid ? payload : null,
    verifiedAt: Date.now(),
    keyId: payload.kid,
  };
}
```

## 4. WebSocket Alert Contract

### 4.1 Connection
```
WS /ws/alerts/{facilityId}?token=<JWT>
```
- Auth: JWT in query param (browser WS limitation)
- Reconnect: Exponential backoff (1s, 2s, 4s, 8s, max 30s)
- Heartbeat: Ping every 30s, expect pong within 10s

### 4.2 Server → Client Messages
```typescript
type WSAlertMessage =
  | { type: 'RED_ALERT'; referral: ReferralSummary; timestamp: number }
  | { type: 'YELLOW_ALERT'; referral: ReferralSummary; timestamp: number }
  | { type: 'GREEN_ALERT'; referral: ReferralSummary; timestamp: number }
  | { type: 'QUEUE_UPDATE'; queue: ReferralSummary[] }
  | { type: 'SYNC_COMPLETE'; since: number }
  | { type: 'ERROR'; code: string; message: string };
```

### 4.3 Client Handling (`useRedAlertSocket.ts`)
- **RED_ALERT**: Immediate `RedAlertToastBanner` (audio + visual, `aria-live="assertive"`)
- **YELLOW/GREEN_ALERT**: Queue re-sort, subtle toast
- **QUEUE_UPDATE**: Full queue replace (TanStack Query `setQueryData`)

## 5. REST API Contract (Mapped 1:1 to `src/api/*.api.ts`)

| Module | Endpoint | Method | Description |
|--------|----------|--------|-------------|
| `auth.api` | `/auth/login` | POST | Returns `{ accessToken, refreshToken, user: { id, role, facilityId } }` |
| `auth.api` | `/auth/refresh` | POST | Refresh access token |
| `auth.api` | `/auth/logout` | POST | Revoke refresh token |
| `user.api` | `/users` | GET/POST | List/create users (Admin) |
| `user.api` | `/facilities` | GET | List facilities |
| `device.api` | `/.well-known/jwks.json` | GET | Public JWKS (no auth) |
| `device.api` | `/devices` | POST | Enroll ESP32 public key |
| `device.api` | `/devices/:id/revoke` | POST | Revoke device |
| `ruleset.api` | `/triage/ruleset` | GET/POST | Get/publish signed NEWS2 ruleset |
| `patient.api` | `/patients` | GET/POST | List/create patients |
| `patient.api` | `/patients?cardUid=` | GET | Lookup by card UID |
| `patient.api` | `/patients/:id/sms-prefs` | PATCH | Update SMS preferences |
| `referral.api` | `/referrals?facility=&status=` | GET | Filtered referral list |
| `referral.api` | `/referrals/:id` | PATCH | Update referral (resolve, override) |
| `prescription.api` | `/formulary` | GET | Essential drug list |
| `prescription.api` | `/prescriptions` | POST | Create prescription |
| `prescription.api` | `/patients/:id/prescriptions` | GET | Patient Rx history |
| `sync.api` | `/sync/pull?since=` | GET | Delta sync for offline |
| `sync.api` | `/verify` | POST | Verify offline-signed payload |
| `sms.api` | `/sms/dispatch` | POST | Send Zero-PHI SMS |
| `sms.api` | `/sms/templates` | GET | List templates |
| `sms.api` | `/sms/audit-logs` | GET | DLR audit logs |

## 6. Zero-PHI SMS Rules (BTRC Compliance)

| Template Type | Max Chars (EN) | Max Chars (BN) | Encoding | PHI Allowed |
|---------------|----------------|----------------|----------|-------------|
| `REFERRAL_URGENT` | 160 | 70 | GSM-7 / UCS-2 | **NO** |
| `RX_READY` | 160 | 70 | GSM-7 / UCS-2 | **NO** |
| `APPOINTMENT_REMINDER` | 160 | 70 | GSM-7 / UCS-2 | **NO** |

**Forbidden in SMS body**: Patient name, UID, phone, diagnosis, drug names, facility name.
**Allowed**: Generic codes (e.g., "REF-1234", "RX-5678"), urgency tier (RED/YELLOW/GREEN), pickup location code.

## 7. NEWS2 Threshold Matrix (Ruleset v1)

| Parameter | RED (3) | YELLOW (1-2) | GREEN (0) |
|-----------|---------|--------------|-----------|
| SpO₂ (%) | ≤91 | 92-93 | ≥94 |
| HR (bpm) | ≤40 or ≥131 | 41-50 or 111-130 | 51-110 |
| Temp (°C) | ≤35.0 or ≥39.1 | 35.1-36.0 or 38.1-39.0 | 36.1-38.0 |
| BP Sys (mmHg) | ≤90 or ≥220 | 91-100 or 200-219 | 101-199 |
| RR (breaths/min) | ≤8 or ≥25 | 9-11 or 21-24 | 12-20 |
| ACVPU | U | V/P | A/C |
| O₂ Therapy | Yes | — | No |

**Score ≥5** → RED | **Score 1-4** → YELLOW | **Score 0** → GREEN

## 8. PWA Manifest (`public/manifest.json`)
```json
{
  "name": "Rural Vitals Triage",
  "short_name": "RuralVitals",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#1E2D3D",
  "theme_color": "#0D5D5E",
  "icons": [
    { "src": "/icons/logo.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any maskable" }
  ]
}
```

## 9. Service Worker Strategy (`public/sw.js`)
- **Cache First**: Static assets (JS, CSS, fonts, icons)
- **Stale While Revalidate**: `/.well-known/jwks.json`, `/api/v1/formulary`
- **Network Only**: All authenticated API calls
- **Background Sync**: Queue offline mutations (prescription create, referral resolve) for replay on reconnect

## 10. Environment Variables (`.env.example`)
```
NEXT_PUBLIC_API_URL=https://api.rural-vitals.example.com/api/v1
NEXT_PUBLIC_WS_URL=wss://api.rural-vitals.example.com/ws
NEXT_PUBLIC_APP_ENV=production
```

## 11. Version History
| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2026-12-01 | Kilo Code | Initial source of truth |