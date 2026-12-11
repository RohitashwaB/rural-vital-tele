# MobileApp — Rural Vitals & Cryptographic Triage System

Native Android project using Kotlin, Jetpack Compose and Material 3. The current build is a UI-first demonstration and must not be used for clinical decisions.

## Demo accounts
- Caregiver: Rahima Akter — Village Community Clinic
- Doctor: Dr. Tanvir Ahmed — Upazila Health Complex
- Patient: Abdul Karim

Choose a role card on the login screen; no password or backend is required.

## Requirements
- Android Studio with Android Gradle Plugin 8.7.3 support
- JDK 17
- Android SDK Platform 36
- Android 8.0 / API 26 or newer device or emulator

## Open and build
1. Extract `MobileApp.zip`.
2. Open the `MobileApp` folder in Android Studio.
3. Allow Gradle sync and install the Android SDK Platform 36 if prompted.
4. Select an emulator or USB-connected Android device.
5. Run the `app` configuration.

To build a debug APK from a terminal with Gradle installed:
```bash
gradle :app:assembleDebug
```
The APK will be written to `app/build/outputs/apk/debug/app-debug.apk`.

## Demo mode and safety
`app/build.gradle.kts` defines `BuildConfig.DEMO_MODE = true`; `DemoModeConfig.DEMO_MODE` is also true. The app does not invoke the configured backend URL. BLE connection and synchronization are simulated. QR display is a placeholder and does not perform cryptographic verification. NEWS2 scoring is illustrative and requires clinical validation before any real-world use.

## Backend integration
The future base URL is in `config/AppConfig.kt`. `data/remote/RuralVitalsApi.kt` contains starter Retrofit contract definitions. Add a Retrofit converter, authenticated token storage, refresh authenticator, remote repository implementations, and integration tests before switching away from demo mode. Do not enable cleartext traffic globally; configure development-only network security when a backend is introduced.

## Current implementation scope
This starter includes role selection, role-specific bottom navigation, demo dashboards, patient directory/search, local-session patient registration, patient detail, vitals entry and illustrative NEWS2 scoring, prescription composition/preview, triage filtering, patient diagnosis timeline, QR placeholder, and simulated sync. Room schema/DAO and dummy seeder, Hilt database module, Retrofit contract, hardware simulation and crypto verifier interface are included as integration foundations. Some advanced workflows in the master specification remain integration work; see `IMPLEMENTATION_STATUS.md`.

## Clinical disclaimer
All people, records, vitals, prescriptions, triage results and QR details are fictional demo content. The app is not a medical device, does not verify identities or signatures, and must not guide diagnosis, treatment or emergency decisions.
