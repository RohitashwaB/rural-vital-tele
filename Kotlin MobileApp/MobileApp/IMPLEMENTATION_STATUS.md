# Implementation status

## Included in this project
- Kotlin single-activity Jetpack Compose application and Material 3 theme.
- Three demo role entry points and role-specific primary navigation.
- Caregiver/doctor dashboards, patient directory, search, registration and detail.
- Manual vitals entry, simulated BLE connect/disconnect and illustrative NEWS2 display.
- Prescription composition with 30 demo medicine choices and preview.
- Doctor triage queue with urgency filters.
- Patient diagnosis timeline and QR-card placeholder.
- Simulated sync with explicit no-network notice.
- Room database schema, DAO, database module and 20-record dummy seeder.
- Retrofit API interface starter, backend URL configuration, demo hardware manager and demo card verifier interface.
- English and Bangla resource string foundations.

## Not yet complete / not production-ready
- The visible patient and workflow state is currently held in Compose state; full Room-backed repository/ViewModel wiring and durable CRUD are still required.
- The full requested set of Room entities/DAOs, 10 encounter/prescription/referral/vital seed relationships, and reset workflow is not implemented.
- Hilt repository bindings, complete Retrofit converter/authentication/refresh implementation and remote repositories are not implemented.
- CameraX/ML Kit scanning, real NFC, BLE GATT, Android Keystore signatures, CBOR/JWKS verification and actual QR encoding are not implemented.
- Full localization of all UI text and complete light/dark preference persistence are not implemented.
- Referral assignment, override audit explanations, consultation completion, and all prescription/encounter state transitions need completion.
- Automated unit/UI tests and lint have not been run.

This status is deliberately explicit: demo operations are not represented as real cryptographic, hardware, clinical, or backend operations.
