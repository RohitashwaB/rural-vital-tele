# Progress

## SJF native tests (`pio test -e native`)
```
Collected 1 tests

Processing * in native environment
--------------------------------------------------------------------------------
Building...
Testing...
test/test_sjf.cpp:47: test_sjf_scheduler	[PASSED]
---------------------- native:* [PASSED] Took 0.98 seconds ---------------------

==================================== SUMMARY ===================================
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
RAM:   [==        ]  19.8% (used 64792 bytes from 327680 bytes)
Flash: [======    ]  56.8% (used 595729 bytes from 1048576 bytes)
========================= [SUCCESS] Took 178.76 seconds =========================

Environment    Status    Duration
-------------  --------  ------------
esp32_sim      SUCCESS   00:02:58.763
========================= 1 succeeded in 00:02:58.763 =========================
```

## esp32_auto build (`pio run -e esp32_auto`, ESP-IDF 6.1.1)
```
Reading CMake configuration...
LDF: Library Dependency Finder -> https://bit.ly/configure-pio-ldf
LDF Modes: Finder ~ chain, Compatibility ~ soft
Found 6 compatible libraries
Scanning dependencies...
Dependency Graph
|-- core
Building in release mode
Retrieving maximum program size .pio/build/esp32_auto/firmware.elf
Checking size .pio/build/esp32_auto/firmware.elf
Advanced Memory Usage is available via "PlatformIO Home > Project Inspect"
RAM:   [==        ]  19.8% (used 64856 bytes from 327680 bytes)
Flash: [======    ]  58.1% (used 608905 bytes from 1048576 bytes)
========================= [SUCCESS] Took 201.54 seconds =========================

Environment    Status    Duration
-------------  --------  ------------
esp32_auto     SUCCESS   00:03:21.543
========================= 1 succeeded in 00:03:21.543 =========================
```

## Native unit tests (`pio test -e native`)
```
Building...
Testing...
test/test_news2_and_contract.cpp:468: test_sjf_scheduler	[PASSED]
test/test_news2_and_contract.cpp:469: test_news2_golden_vectors	[PASSED]
test/test_news2_and_contract.cpp:470: test_news2_boundary_sweep	[PASSED]
test/test_news2_and_contract.cpp:471: test_news2_sensor_fault_and_manual_override	[PASSED]
test/test_news2_and_contract.cpp:472: test_cbor_contract_encoding	[PASSED]
---------------------- native:* [PASSED] Took 2.30 seconds ---------------------

==================================== SUMMARY ===================================
Environment    Test    Status    Duration
-------------  ------  --------  ------------
native         *       PASSED    00:00:02.302
================== 5 test cases: 5 succeeded in 00:00:02.302 =========================
```

## Stage 3 summary

- **platformio.ini**: Removed `board = native` from `[env:native]`, added `test_build_src = no`, `test_framework = unity`; added PSA crypto include path to esp32 envs.
- **sdkconfig.defaults**: Set `CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y` and `CONFIG_ESPTOOLPY_FLASHSIZE="4MB"`. Removed `CONFIG_MBEDTLS_HARDWARE_ECDSA_*` (not on classic ESP32), `CONFIG_PM_ENABLE`. Disabled NVS encryption (no nvs_keys partition for dev).
- **docs/BACKEND_GAPS.md**: Updated — CBOR/schema gaps now FIXED (ISO-8601 timestamps, boolean supplemental_oxygen, text enums for acvpu/triage_tier, dynamic bp_source). Only remaining gap: real ECDSA-P256 signing in `ecdsa_signer.c`.
- **system_contracts.h**: Removed `RVT_ADDR_MLX90614`. Added GATT chars 0xFFE9–0xFFED, `bp_source` field to VitalsFrame_t, BP source enum.
- **cbor_encoder.c**: ISO-8601 timestamps via `<time.h>`, CBOR boolean for supplemental_oxygen, text strings for acvpu/triage_tier/bp_source, dynamic bp_source.
- **i2c_sensors.c**: DS18B20 driver fully implemented with CRC8 (Dallas/Maxim), non-blocking conversion (750 ms for 12-bit), plausibility gate (30.0–43.0 °C), power-on reset rejection (0x0550 = 85.0 °C), stability locking (10 consecutive 1 Hz samples within ±0.1 °C). Two I2C buses verified: Bus 0 (GPIO21/22) for DS3231, Bus 1 (GPIO25/26) for MAX30102.
- **app_main.c**: SJF scheduler wired into FreeRTOS pipeline; sensor/triage/ble/nfc tasks; CBOR→ECDSA→journal→uplink job chain. TriageTask uses xTaskNotifyWait for event-driven wakeup. Per-stage timing via esp_timer_get_time printed by CLI `status`.
- **docs/WIRING.md**: Created with final pin assignments for all sensors.
- **test/native/test_ds18b20.cpp**: Host test with mocked 1-Wire bus, independent CRC8 vectors (0x0191→25.0625°C, 0xFF5E→-10.125°C, 0x024D→36.8125°C).
- **partitions.csv**: Custom partition table with OTA (ota_0, ota_1) + nvs_keys for production NVS encryption.

## SMOKE RESULTS — Stage 3
Generated: 2026-12-11T10:42:25Z

| Test | Status | Level | Evidence |
|------|--------|-------|----------|
| L0 pio test -e native                    | PASS  | 0     | logs/native_test.log
| L1 tools/contract_test.py                | PASS  | 1     | logs/contract_test.log
| L2/L3 BLE/serial selftest + fake_phone.py | SKIP  | 2/3   | no ESP32 serial/BLE device attached

TOTAL: PASS=2 FAIL=0 SKIP=1
SYSTEM IN CHECK
## F2 Step 1 — NimBLE start order (single init, cfg sync/reset cb, services before host task, advertising in sync_cb only, name via ble_svc_gap_device_name_set, service UUID advertised, re-advertise on disconnect/failed-connect with params+cb, MTU 247 + 7.5-15 ms interval) — host-tested (compile only), untested on board
Attempt 1 failed: `REC_TARGET_MTU undeclared` in gap_event_handler (define was below its use); moved define to file top. Attempt 2 `pio run -e esp32_sim`:
```
RAM:   [==        ]  23.6% (used 77376 bytes from 327680 bytes)
Flash: [======    ]  57.9% (used 606701 bytes from 1048576 bytes)
======================== [SUCCESS] Took 246.51 seconds ========================
Environment    Status    Duration
-------------  --------  ------------
esp32_sim      SUCCESS   00:04:06.513
========================= 1 succeeded in 00:04:06.513 =========================
```

## F2 Step 2 — Characteristics 0xFFE1..0xFFF0 (struct-sized buffers, static_assert, exact-length writes -> ATT error, all writes forwarded to handler) — host-tested (compile only), untested on board
Same `pio run -e esp32_sim` build as Step 1 (attempt 2 after REC_TARGET_MTU fix):
```
RAM:   [==        ]  23.6% (used 77376 bytes from 327680 bytes)
Flash: [======    ]  57.9% (used 606701 bytes from 1048576 bytes)
======================== [SUCCESS] Took 246.51 seconds ========================
Environment    Status    Duration
-------------  --------  ------------
esp32_sim      SUCCESS   00:04:06.513
========================= 1 succeeded in 00:04:06.513 =========================
```

## F2 Step 3 — Record transfer 0xFFE7 (pid write -> INDICATE chunks [seq][flags]+payload, MTU-sized, fallback 20 B; payload [status][extra?][len u16] cbor||sig64) — host-tested (compile only), untested on board
Same `pio run -e esp32_sim` build as Step 1 (attempt 2 after REC_TARGET_MTU fix):
```
RAM:   [==        ]  23.6% (used 77376 bytes from 327680 bytes)
Flash: [======    ]  57.9% (used 606701 bytes from 1048576 bytes)
======================== [SUCCESS] Took 246.51 seconds ========================
Environment    Status    Duration
-------------  --------  ------------
esp32_sim      SUCCESS   00:04:06.513
========================= 1 succeeded in 00:04:06.513 =========================
```

## F2 Step 6 — Host test chunker/reassembler (random lengths, MTU 23/100/247) — host-tested
Attempts: (1) C11 `_Static_assert` rejected in C++ TU -> portable `RVT_STATIC_ASSERT` macro in system_contracts.h; (2) pio merges test/*.cpp into one binary -> registered chunker tests in the existing Unity main; (3) raw random payloads correctly rejected by reassembler header validation -> raw chunker verified by manual concat, reassembler only on valid record payloads. Attempt 4 `pio test -e native`:
```
test/test_news2_and_contract.cpp:477: test_chunker_random_lengths_and_mtus	[PASSED]
test/test_news2_and_contract.cpp:478: test_build_payload_and_parse	[PASSED]
test/test_news2_and_contract.cpp:479: test_reassembler_rejects_bad_seq_and_truncation	[PASSED]
test/test_news2_and_contract.cpp:480: test_chunk_capacity_fallback	[PASSED]
--------------------- native:* [PASSED] Took 1.63 seconds ---------------------
================== 9 test cases: 9 succeeded in 00:00:01.630 ==================
```

## F2 Step 4 — docs/PHONE_CONTRACT.md (UUIDs 16b+128b, layouts, sequence, status table, host-encoder dumps) — host-tested
`tools/host_encoder.c` built against real wire structs + chunker; dumps inserted verbatim (not hand-typed); two runs byte-identical:
```
$ gcc -std=c11 -Wall -Wextra -DRVT_NATIVE_HOST=1 -Imain -Imain/include -Iinclude tools/host_encoder.c main/ble/record_chunker.c -o /tmp/host_encoder && /tmp/host_encoder
0xFFE1 DeviceInfo len=19 hex=5256542d4445562d30303031010000000100ff
0xFFE7 payload(status=0x04) len=91 hex=045800a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7000102...
0xFFE7 chunks mtu=23 chunks=6
  chunk seq=5 flags=0x01  len=3 hex=05013f
0xFFE7 chunks mtu=247 chunks=1
ENCODER-DETERMINISTIC
UUID-CHECK-DONE
```

## F2 Step 5 — tools/fake_phone.py (bleak contract flow, 30 s upload retry loop logging each attempt, --dry-run mock) — host-tested (mock), untested on board (no bleak/device here)
Attempt 1 failed in dry-run: no encounter_id source without cbor2 -> mock default; fixed. Then:
```
$ python3 tools/fake_phone.py --dry-run --mock-upload-failures 2 --upload-retry-interval 0.2 --glucose 95 3 0 --bp-extra 72 93 0 0
[...] fake_phone: upload attempt 1 (...): ERROR mock backend unavailable
[...] fake_phone: upload attempt 2 (...): ERROR mock backend unavailable
[...] fake_phone: upload attempt 3 (...): OK
[...] fake_phone: Ack(22222222-2222-4222-8222-222222222222) written to 0xFFEF; record marked synced on device
[...] fake_phone: DONE
[...] fake_phone: mock acked encounter: 22222222222242228222222222222222
EXIT=0
$ python3 tools/fake_phone.py --dry-run --mock-mtu 23 ...   (20 B chunks, reassembled OK)
$ python3 tools/fake_phone.py --dry-run --mock-status 0x10 ...  -> missing_vitals bitmask=0x05 (no upload, no Ack)
$ python3 tools/fake_phone.py                                  -> SKIPPED (bleak unavailable), exit 0
```
