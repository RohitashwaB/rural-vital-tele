# MobileApp — Native Android Edge & Patient App

Rural Vitals & Cryptographic Triage — Android edge/patient application.
Kotlin + Jetpack Compose + Hilt + Room + Retrofit/OkHttp + kotlinx-serialization-cbor + WorkManager + CameraX + ML Kit.

Wired 1:1 to `./BACKEND_INTEGRATION_REPORT.md` at `http://10.0.2.2:4000/api/v1` (emulator loopback).

---

## 1. Hardware & OS Requirements

| Requirement | Spec |
|-------------|------|
| OS | Android 8.0+ (API 26+) |
| minSdk | 26 |
| targetSdk / compileSdk | 36 |
| BLE | Bluetooth 5.0, Dual-Peripheral GATT (ESP32 `0xFFE0` + SIG BP Cuff `0x1810`) |
| NFC | NDEF read/write, MIME `application/vnd.ruralhealth.cbor` |
| Camera | CameraX + ML Kit Barcode Scanning (Base45 QR -> raw CBOR) |
| Storage | Room SQLite (outbox), Android Keystore (ECDSA P-256, non-exportable) |
| RAM/CPU target | 2 GB RAM+, octa-core (rural device tier) |
| Network | Wi-Fi / mobile data to `10.0.2.2:4000` (emulator) or `http://<server>:4000/api/v1` |

---

## 2. Software Toolchain & Open-Source Dependencies

| Component | Version | License |
|-----------|---------|---------|
| Kotlin | 1.9.x | Apache-2.0 |
| Android Gradle Plugin | 8.x | Apache-2.0 |
| Compose Compiler / BOM | 2024.x | Apache-2.0 |
| Hilt / KSP | 2.5.x / 2.5.x | Apache-2.0 |
| Room | 2.6.x | Apache-2.0 |
| Retrofit / OkHttp | 9.x / 5.x | Apache-2.0 |
| kotlinx-serialization | 1.6.x (incl. cbor) | Apache-2.0 |
| WorkManager | 2.9.x | Apache-2.0 |
| CameraX | 1.3.x | Apache-2.0 |
| ML Kit Barcode Scanning | 16.x | Apache-2.0 |
| Conscrypt (Android Keystore JCA) | bundled | BSD-like |

Zero-bloat: R8 full mode, `minifyEnabled`, `shrinkResources`, ABI split (`armeabi-v7a`, `arm64-v8a`), nonTransitiveRClass.

---

## 3. Architecture & Low-Latency Pipeline

```
UI (Compose) -> ViewModel (StateFlow) -> TriageRepository
   -> Room outbox (pending encounters)
   -> WorkManager OutboxSyncWorker (delta sync, exp backoff)
   -> Retrofit /api/v1/sync/push | /sync/pull
Hardware layer:
   DualBleGattManager (ESP32 0xFFE0 + BP cuff 0x1810) -> StateFlows
   NfcCardManager (NDEF MIME <100ms)
   QrFallbackScanner (CameraX + ML Kit Base45)
   OfflineCardVerifier (CBOR decode + Keystore P-256 raw r||s verify + JWKS revocation)
```

- Clean Architecture + MVVM: UI ← ViewModel ← Repository ← (Local DataSource, Remote DataSource, Hardware DataSources).
- Single-activity Compose host with role-routed navigation (CAREGIVER vs PATIENT).
- Offline-first: encounters written to Room outbox immediately; synced when connected via WorkManager.
- CBOR payload + ECDSA P-256 raw `r||s` signature matches `BACKEND_INTEGRATION_REPORT.md` Module 6.
- Token rotation: 401 → `/auth/refresh` → retry.

---

## 4. Build & Run

Requires Android Studio / Gradle 8.x + JDK 17.

```bash
cd MobileApp
# Debug build
./gradlew assembleDebug

# Release build (R8 full mode, minified)
./gradlew assembleRelease

# Install on emulator (10.0.2.2 -> localhost)
./gradlew installDebug

# Run unit tests
./gradlew test

# Run lint
./gradlew lint
```

### Backend connection (emulator)
- Emulator loopback: `http://10.0.2.2:4000/api/v1`
- Physical device: `http://<host-ip>:4000/api/v1` (device & server on same LAN)
- Backend must be running: `cd Backend && npm install && npx prisma migrate deploy && npm run seed && npm start`

### Quick-start checklist (per BACKEND_INTEGRATION_REPORT.md §7)
1. `BASE_URL = http://10.0.2.2:4000/api/v1`
2. Login `POST /auth/login`; store `access_token`/`refresh_token`; `Authorization: Bearer`
3. 401 → `/auth/refresh` (token rotation)
4. Device enrollment: P-256 keypair in Android Keystore → `POST /devices`
5. Offline encounter: NEWS2 scoring → CBOR → ECDSA P-256 raw r||s → `POST /sync/push` (≤50, <1 MiB)
6. Delta pull `GET /sync/pull?since=<seq>`; Room upserts; apply `revoked_devices`
7. JWKS `GET /.well-known/jwks.json`; reject `kid` in `revoked_kids`
8. Card tap: NFC UID / QR → `GET /patients?cardUid=<value>`
9. WS `ws://10.0.2.2:4000/ws/alerts/<facility_id>?token=<jwt>` → `TRIAGE_ALERT`

---

## 5. File Map

```
MobileApp/
├── README.md
├── settings.gradle.kts
├── build.gradle.kts
├── gradle.properties
└── app/
    ├── build.gradle.kts
    ├── proguard-rules.pro
    └── src/main/
        ├── AndroidManifest.xml
        └── java/org/ruralvitals/mobile/
            ├── RuralVitalsApp.kt
            ├── MainActivity.kt
            ├── di/
            │   ├── NetworkModule.kt
            │   └── DatabaseModule.kt
            ├── domain/
            │   ├── model/
            │   │   ├── ClinicalModels.kt
            │   │   └── SyncModels.kt
            │   └── crypto/
            │       └── OfflineCardVerifier.kt
            ├── data/
            │   ├── local/
            │   │   ├── AppDatabase.kt
            │   │   └── EncounterDao.kt
            │   ├── remote/
            │   │   ├── RuralVitalsApi.kt
            │   │   └── ApiDtos.kt
            │   ├── hardware/
            │   │   ├── DualBleGattManager.kt
            │   │   ├── NfcCardManager.kt
            │   │   └── QrFallbackScanner.kt
            │   ├── sync/
            │   │   └── OutboxSyncWorker.kt
            │   └── repository/
            │       └── TriageRepository.kt
            └── ui/
                ├── navigation/
                │   └── AppNavGraph.kt
                ├── chw/
                │   ├── ChwTriageViewModel.kt
                │   └── ChwTriageScreen.kt
                └── patient/
                    ├── PatientPortalViewModel.kt
                    └── PatientPortalScreen.kt
```

---

## License

Apache-2.0
