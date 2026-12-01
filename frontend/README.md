# Rural Vitals Triage System - Frontend

Offline-capable NEWS2 triage & cryptographic referral system for rural clinics.

## Stack

- **Framework**: Next.js 14 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS
- **State Management**: TanStack Query (React Query)
- **Forms**: React Hook Form + Zod
- **Cryptography**: Web Crypto API (ECDSA P-256)
- **Offline**: IndexedDB + Service Worker (PWA)

## Features

### Role 1: System Administrator (`/admin/*`)
- System health monitoring & sync telemetry
- User provisioning (Doctors with BMDC reg, CHWs, Patients)
- ESP32 ECDSA P-256 device enrollment & revocation
- NEWS2 ruleset editor with cryptographic signing
- BTRC Zero-PHI SMS template governance (≤70 BN / ≤160 EN)
- Immutable clinical audit ledger

### Role 2: Referral Physician (`/doctor/*`)
- Live NEWS2 priority triage queue (RED → YELLOW → GREEN)
- Real-time WebSocket alerts with audio-visual notifications
- Walk-in card verification (QR code + NFC)
- Patient clinical view with verified vitals & Rx history
- Referral resolution with tier override (mandatory reason)
- Rapid prescription composer with formulary search
- 1-click Zero-PHI SMS dispatch

### Offline-First Architecture
- Cached JWKS & formulary in IndexedDB
- Service Worker for static asset caching
- Manual delta sync capability
- CBOR payload verification offline

## Getting Started

```bash
# Install dependencies
npm install

# Copy environment variables
cp .env.example .env.local

# Run development server
npm run dev

# Type check
npm run typecheck

# Build for production
npm run build

# Run production server
npm start
```

## Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `NEXT_PUBLIC_API_URL` | Backend API base URL (/api/v1) | Yes |
| `NEXT_PUBLIC_WS_URL` | WebSocket URL for real-time alerts | Yes |
| `NEXT_PUBLIC_APP_ENV` | Application environment | No |
| `NEXT_PUBLIC_ENABLE_NFC` | Enable Web NFC scanning | No |
| `NEXT_PUBLIC_ENABLE_CAMERA_QR` | Enable camera QR scanning | No |

## Project Structure

```
frontend/
├── AGENTS.md                          # Architectural & clinical UI rules
├── DESIGN.md                          # Clinical Slate & Deep Teal design system
├── RuralVitals_STITCH_SOURCE_OF_TRUTH_v1.0.md  # Screen manifest & contracts
├── public/
│   ├── manifest.json                  # PWA manifest
│   ├── sw.js                          # Service Worker
│   └── icons/
├── src/
│   ├── api/                           # Typed REST & WebSocket API clients
│   ├── app/                           # Next.js App Router pages
│   │   ├── (public)/                  # Public routes (landing, login)
│   │   ├── (dashboard)/               # Protected dashboard routes
│   │   │   ├── admin/                 # Admin workspace
│   │   │   └── doctor/                # Doctor workspace
│   │   └── unauthorized/              # Access denied fallback
│   ├── asset/                         # Static assets (SVG components)
│   ├── components/
│   │   ├── clinical/                  # NEWS2 badges, vitals, card scanner, alerts
│   │   ├── common/                    # RoleGuard, OfflineStatus, CryptoBadge
│   │   ├── form/                      # Domain-specific forms
│   │   ├── layouts/                   # Dashboard & public layouts
│   │   └── ui/                        # Base UI components (Button, Card, etc.)
│   ├── hooks/                         # Custom React hooks (TanStack Query)
│   ├── lib/                           # Core utilities (crypto, cache, auth)
│   ├── providers/                     # React Context providers
│   ├── types/                         # TypeScript type definitions
│   └── validation/                    # Zod schemas
```

## Clinical Safety

- **NEWS2 Integrity**: RED tier referrals render within 100ms of WebSocket receipt
- **Zero-PHI SMS**: All templates validated against BTRC limits
- **Cryptographic Verification**: Every card scan verified against cached JWKS
- **Role Isolation**: Strict route guards with audit logging
- **WCAG 2.1 AA**: Accessible NEWS2 badges, keyboard navigation, screen readers

## Cryptographic Standards

- **Algorithm**: ECDSA P-256 (secp256r1) with SHA-256
- **Signature Format**: Raw 64-byte `r || s` (no DER encoding)
- **CBOR Decoding**: `cbor-x` library
- **Timestamp Source**: DS3231 hardware RTC from ESP32 payload
- **Revocation Checking**: Cached `revoked_kids` with timestamps

## Compliance

- NEWS2 clinical scoring (Royal College of Physicians)
- BTRC Zero-PHI SMS (≤70 Bangla UCS-2 / ≤160 English GSM-7)
- ECDSA P-256 / SHA-256 (Web Crypto API)
- WCAG 2.1 AA accessibility
- PWA for offline clinic tablet resilience

## License

Proprietary - Rural Vitals Triage System