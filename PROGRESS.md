# SMOKE RESULTS — Stage 3
Generated: 2026-12-11T06:23:28Z

| Test | Status | Level | Evidence |
|------|--------|-------|----------|
| L0 pio test -e native                    | PASS  | 0     | logs/native_test.log
| L1 tools/contract_test.py                | PASS  | 1     | logs/contract_test.log
| L2/L3 BLE/serial selftest + fake_phone.py | SKIP  | 2/3   | no ESP32 serial/BLE device attached

TOTAL: PASS=2 FAIL=0 SKIP=1
SYSTEM IN CHECK

## F2 Step 7 — Build both envs + tests, commit — host-tested (compile), untested on board
Also fixed during final review: GATT read path used ble_hs_mbuf_to_flat (copies *from* the empty response mbuf) -> os_mbuf_append in handle_read.
```
pio run -e esp32_auto:  [SUCCESS] RAM 23.6% (77448 B) Flash 59.1% (619713 B) 00:00:23.627
pio run -e esp32_sim:   [SUCCESS] RAM 23.6% (77376 B) Flash 57.9% (606693 B) 00:00:24.665
pio test -e native:     9 test cases: 9 succeeded (incl. 4 chunker/reassembler tests)
```
