#!/usr/bin/env bash
# run_all.sh — Stage 3 smoke suite.
# L0: pio test -e native (host unit tests, 100% pass required)
# L1: tools/contract_test.py against localhost:4000 (SKIPPED if backend down)
# L2/L3: fake_phone.py + serial selftest (SKIPPED if no ESP32 attached)
# Writes Embedded/SMOKE_RESULTS.md and prints SYSTEM IN CHECK when FAIL == 0.
set -u
E=/home/rohit/rural-vital-tele/Embedded
PIO="$E/.venv/bin/pio"
RESULTS="$E/SMOKE_RESULTS.md"
mkdir -p "$E/logs"
cd "$E"
FAIL=0; PASS=0; SKIP=0

result() {
  case "$2" in
    PASS) PASS=$((PASS + 1));;
    FAIL) FAIL=$((FAIL + 1));;
    SKIP) SKIP=$((SKIP + 1));;
  esac
  printf "| %-40s | %-5s | %-5s | %s\n" "$1" "$2" "$3" "$4" >> "$RESULTS"
}

{
echo "# SMOKE RESULTS — Stage 3"
echo "Generated: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo ""
echo "| Test | Status | Level | Evidence |"
echo "|------|--------|-------|----------|"
} > "$RESULTS"

# ---- L0: native unit tests ----
if "$PIO" test -e native > "$E/logs/native_test.log" 2>&1; then
  if grep -qiE "test cases: [0-9]+ succeeded" "$E/logs/native_test.log" && \
     ! grep -qiE "\bFAIL|\bfailed: [1-9]" "$E/logs/native_test.log"; then
    result "L0 pio test -e native" PASS "0" "logs/native_test.log"
  else
    result "L0 pio test -e native" FAIL "0" "logs/native_test.log"; FAIL=1
  fi
else
  result "L0 pio test -e native" FAIL "0" "logs/native_test.log"; FAIL=1
fi

# ---- L1: backend contract ----
if curl -s -m 4 http://localhost:4000/api/v1/healthz > /dev/null 2>&1; then
  if python3 "$E/tools/contract_test.py" > "$E/logs/contract_test.log" 2>&1; then
    result "L1 tools/contract_test.py" PASS "1" "logs/contract_test.log"
  else
    result "L1 tools/contract_test.py" FAIL "1" "logs/contract_test.log"; FAIL=1
  fi
else
  result "L1 tools/contract_test.py" SKIP "1" "backend not up at localhost:4000"
fi

# ---- L2/L3: BLE/serial hardware ----
HW=0
if compgen -c > /dev/null 2>&1; then :; fi
for dev in /dev/ttyUSB* /dev/ttyACM*; do
  [ -e "$dev" ] && HW=1
done
if [ "$HW" = "1" ]; then
  if python3 "$E/tools/fake_phone.py" > "$E/logs/fake_phone.log" 2>&1; then
    result "L2/L3 fake_phone.py + serial selftest" PASS "2/3" "logs/fake_phone.log"
  else
    result "L2/L3 fake_phone.py + serial selftest" FAIL "2/3" "logs/fake_phone.log"; FAIL=1
  fi
else
  result "L2/L3 BLE/serial selftest + fake_phone.py" SKIP "2/3" "no ESP32 serial/BLE device attached"
fi

{
echo ""
echo "TOTAL: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
if [ "$FAIL" = "0" ]; then
  echo "SYSTEM IN CHECK"
else
  echo "SYSTEM NOT IN CHECK"
fi
} >> "$RESULTS"

cat "$RESULTS"
exit "$FAIL"
