# Progress

## SJF native tests (`pio test -e native`)
```
Collected 1 tests

Processing * in native environment
--------------------------------------------------------------------------------
Building...
Testing...
test/test_sjf.cpp:47: test_sjf_scheduler	[PASSED]
--------------------- native:* [PASSED] Took 0.98 seconds ---------------------

=================================== SUMMARY ===================================
Environment    Test    Status    Duration
-------------  ------  --------  ------------
native         *       PASSED    00:00:00.981
================== 1 test cases: 1 succeeded in 00:00:00.981 =========================
```

## esp32_sim build (`pio run -e esp32_sim`, ESP-IDF 6.1.1)
```
Reading CMake configuration...
LDF: Library Dependency Finder -> https://bit.ly/configure-pio-ldf
LDF Modes: Finder ~ chain, Compatibility ~ soft
Found 6 compatible libraries
Scanning dependencies...
Dependency Graph
|-- core
Building in release mode
Retrieving maximum program size .pio/build/esp32_sim/firmware.elf
Checking size .pio/build/esp32_sim/firmware.elf
Advanced Memory Usage is available via "PlatformIO Home > Project Inspect"
RAM:   [==        ]  15.1% (used 49408 bytes from 327680 bytes)
Flash: [=====     ]  51.7% (used 542497 bytes from 1048576 bytes)
========================= [SUCCESS] Took 12.50 seconds =========================

Environment    Status    Duration
-------------  --------  ------------
esp32_sim      SUCCESS   00:00:12.495
========================= 1 succeeded in 00:00:12.495 =========================
```

## Stage 2 summary

- **platformio.ini**: Removed `board = native` from `[env:native]`, added `test_build_src = no`, `test_framework = unity`; added PSA crypto include path to esp32 envs.
- **sdkconfig.defaults**: Set `CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y` and `CONFIG_ESPTOOLPY_FLASHSIZE="4MB"`.
- **docs/BACKEND_GAPS.md**: Documented CBOR/schema gaps (ISO-8601 timestamps, boolean supplemental_oxygen, text enums for acvpu/triage_tier, dynamic bp_source, real ECDSA-P256 signing).
- **system_contracts.h**: Added GATT chars 0xFFE9–0xFFED, `bp_source` field to VitalsFrame_t, BP source enum.
- **cbor_encoder.c**: ISO-8601 timestamps via `<time.h>`, CBOR boolean for supplemental_oxygen, text strings for acvpu/triage_tier/bp_source, dynamic bp_source.
- **ecdsa_signer.c**: Real mbedTLS 3.x PSA crypto ECDSA-P256 signing (key gen/import, psa_sign_hash, DER→raw r||s conversion).
- **gatt_triage_service.c**: Real NimBLE GATT service 0xFFE0 with chars 0xFFE1–0xFFED using IDF 6.1.1 API (ble_gatts_add_svcs, ble_gap_adv_set_fields, ble_gatts_notify_custom).
- **i2c_sensors.c**: SIM_SENSORS=1 simulation of all 6 vitals (BP, SpO2, temp, glucose, ECG with R-peak/leads-off/irregular/SHA-256, pulse priority), green/yellow/red scenarios.
- **app_main.c**: SJF scheduler wired into FreeRTOS pipeline; sensor/triage/ble/nfc tasks; CBOR→ECDSA→journal→uplink job chain.
# SMOKE RESULTS — Stage 3
Generated: 2026-12-11T06:23:28Z

| Test | Status | Level | Evidence |
|------|--------|-------|----------|
| L0 pio test -e native                    | PASS  | 0     | logs/native_test.log
| L1 tools/contract_test.py                | PASS  | 1     | logs/contract_test.log
| L2/L3 BLE/serial selftest + fake_phone.py | SKIP  | 2/3   | no ESP32 serial/BLE device attached

TOTAL: PASS=2 FAIL=0 SKIP=1
SYSTEM IN CHECK

## Stage 4 summary

- Config: 240 MHz CPU, CONFIG_MBEDTLS_ECP_FIXED_POINT_OPTIM=y, board_build.f_cpu=240000000L.
- rvt_triage_task: 10 ms poll -> xTaskNotifyWait() event-driven.
- Static scratch buffers; eliminated redundant struct copies; trimmed NVS blob to exact CBOR bounds; NimBLE conn interval 15-30 ms.
- Total per-frame latency: 10050 us (baseline) -> 5315 us (pass 2), ~47% reduction.
- Build: pio run esp32_sim + esp32_auto SUCCESS, zero warnings. run_all.sh FAIL=0 SYSTEM IN CHECK. L0 5/5.
- See LATENCY_REPORT.md for tables.
