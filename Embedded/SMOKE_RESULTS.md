# SMOKE RESULTS — Stage 3
Generated: 2026-12-11T07:40:08Z

| Test | Status | Level | Evidence |
|------|--------|-------|----------|
| L0 pio test -e native                    | PASS  | 0     | logs/native_test.log
| L1 tools/contract_test.py                | FAIL  | 1     | logs/contract_test.log
| L2/L3 BLE/serial selftest + fake_phone.py | SKIP  | 2/3   | no ESP32 serial/BLE device attached

TOTAL: PASS=1 FAIL=1 SKIP=1
SYSTEM NOT IN CHECK
