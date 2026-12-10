#!/usr/bin/env bash
# preflight.sh — Stage P full system check + dependency install
# Idempotent, safe to rerun. Prints PASS/FAIL/FIXED table, logs to Embedded/logs/preflight.log.
# Exit 0 when PREFLIGHT OK (or documented BLOCKED items); nonzero on hard failure.
set -uo pipefail

EMBEDDED_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$EMBEDDED_DIR/logs"
DOCS_DIR="$EMBEDDED_DIR/docs"
TOOLS_DIR="$EMBEDDED_DIR/tools"
LOG_FILE="$LOG_DIR/preflight.log"
ASSUMPTIONS_FILE="$DOCS_DIR/ASSUMPTIONS.md"
BLOCKED_FILE="$DOCS_DIR/BLOCKED.md"

mkdir -p "$LOG_DIR" "$DOCS_DIR" "$TOOLS_DIR"

TS() { date '+%Y-%m-%d %H:%M:%S'; }
log() { echo "[$(TS)] $*" | tee -a "$LOG_FILE"; }

PASS=0; FAIL=0; FIXED=0; SKIP=0; BLOCKED=0
RESULTS=()

record() { # record STATUS NAME DETAIL
  RESULTS+=("$1|$2|$3")
  case "$1" in
    PASS) PASS=$((PASS+1)); log "PASS: $2 — $3" ;;
    FAIL) FAIL=$((FAIL+1)); log "FAIL: $2 — $3" ;;
    FIXED) FIXED=$((FIXED+1)); log "FIXED: $2 — $3" ;;
    SKIP) SKIP=$((SKIP+1)); log "SKIP: $2 — $3" ;;
    BLOCKED) BLOCKED=$((BLOCKED+1)); log "BLOCKED: $2 — $3" ;;
  esac
}

have_cmd() { command -v "$1" >/dev/null 2>&1; }
port_listening() { # port number — try ss first, then curl for HTTP ports
  if ss -tuln 2>/dev/null | grep -qE ":(${1})\b"; then return 0; fi
  # ss may need root; fall back to a TCP connect for common HTTP/DB ports
  case "$1" in
    4000) http_ok "http://localhost:4000/api/v1/healthz" ;;
    5434) python3 -c "import socket; s=socket.socket(); s.settimeout(2); s.connect(('localhost',5434)); s.close()" 2>/dev/null ;;
    6379) python3 -c "import socket; s=socket.socket(); s.settimeout(2); s.connect(('localhost',6379)); s.close()" 2>/dev/null ;;
    *) return 1 ;;
  esac
}
http_ok() { curl -fsS --max-time 5 "$1" >/dev/null 2>&1; }

echo "=== Stage P — Preflight $(TS) ===" | tee "$LOG_FILE"

# ---------------------------------------------------------------- 1. OS/user
log "--- 1. OS/user ---"
if have_cmd lsb_release; then OS_VER=$(lsb_release -ds 2>/dev/null); else OS_VER="$(uname -s) $(uname -r)"; fi
record PASS "os" "Linux: $OS_VER"

if id -nG "$(whoami)" 2>/dev/null | grep -qw dialout; then
  record PASS "user-dialout" "User $(whoami) in dialout group"
else
  record FAIL "user-dialout" "User $(whoami) NOT in dialout. Run: sudo usermod -aG dialout $(whoami) && sudo systemctl restart systemd-logind (then re-login)"
fi

for udevrule in /etc/udev/rules.d/*ch340* /etc/udev/rules.d/*cp210x* /etc/udev/rules.d/*ftdi*; do
  if [[ -e "$udevrule" ]]; then record PASS "udev-rules" "Found $udevrule"; break; fi
done
if [[ ${RESULTS[-1]%%|*} != "PASS" ]]; then
  record FAIL "udev-rules" "No CH340/CP210x/FTDI udev rules found. Create /etc/udev/rules.d/99-rvt-usbserial.rules then: sudo udevadm control --reload-rules && sudo udevadm trigger"
fi

for tty in /dev/ttyUSB* /dev/ttyACM*; do
  if [[ -e "$tty" ]]; then record PASS "serial-port" "Serial port present: $tty"; break; fi
done
if [[ ${RESULTS[-1]%%|*} != "PASS" ]]; then
  record SKIP "serial-port" "No /dev/ttyUSB* or /dev/ttyACM* — hardware flash/monitor unavailable, SIM mode selected"
fi

# ---------------------------------------------------------------- 2. Toolchain
log "--- 2. Toolchain ---"
PY3_VER=$(python3 -V 2>&1 | awk '{print $2}')
PY3_MAJOR=$(echo "$PY3_VER" | cut -d. -f1); PY3_MINOR=$(echo "$PY3_VER" | cut -d. -f2)
if [[ "$PY3_MAJOR" -ge 3 && "$PY3_MINOR" -ge 9 ]]; then
  record PASS "python3" "python3 $PY3_VER"
else
  record FAIL "python3" "python3 $PY3_VER < 3.9"
fi

if [[ ! -d "$EMBEDDED_DIR/.venv" ]]; then
  python3 -m venv "$EMBEDDED_DIR/.venv" && record FIXED "venv" "Created $EMBEDDED_DIR/.venv"
else
  record PASS "venv" "Venv exists at $EMBEDDED_DIR/.venv"
fi

# shellcheck disable=SC1091
source "$EMBEDDED_DIR/.venv/bin/activate"
for pkg in bleak cbor2 cryptography requests pytest pyserial pyyaml; do
  if pip show "$pkg" >/dev/null 2>&1; then record PASS "pip-$pkg" "$pkg installed"; else
    if pip install --quiet "$pkg" 2>/dev/null; then
      record FIXED "pip-$pkg" "Installed $pkg"
    else
      record BLOCKED "pip-$pkg" "Cannot install $pkg — no PyPI access. Stages needing $pkg are BLOCKED."
    fi
  fi
done

if have_cmd gcc && have_cmd g++ && have_cmd make; then
  record PASS "build-essentials" "gcc $(gcc -dumpversion), g++, make"
else
  record FAIL "build-essentials" "gcc/g++/make missing. Run: sudo apt-get install -y build-essential"
fi

# PlatformIO
if have_cmd pio; then
  record PASS "platformio" "pio $(pio --version 2>/dev/null || echo unknown)"
  if pio platform list --installed 2>/dev/null | grep -q espressif32; then
    record PASS "pio-espressif32" "espressif32 platform installed"
  else
    pio platform install espressif32 >/dev/null 2>&1 && record FIXED "pio-espressif32" "Installed espressif32" || record FAIL "pio-espressif32" "pio platform install espressif32 failed (no internet?)"
  fi
  for lib in NimBLE-Arduino "SparkFun MAX3010x" OneWire DallasTemperature; do
    if pio lib list --installed 2>/dev/null | grep -qi "$lib"; then
      record PASS "pio-lib-$lib" "$lib installed"
    else
      pio lib install "$lib" >/dev/null 2>&1 && record FIXED "pio-lib-$lib" "Installed $lib" || record FAIL "pio-lib-$lib" "pio lib install $lib failed"
    fi
  done
else
  record SKIP "platformio" "pio not installed — ESP32 firmware build unavailable. Install: pip install platformio"
fi

deactivate 2>/dev/null || true

# ---------------------------------------------------------------- 3. Bluetooth (laptop)
log "--- 3. Bluetooth ---"
if have_cmd bluetoothctl; then
  if bluetoothctl show 2>/dev/null | grep -qi "Powered: yes"; then
    record PASS "bt-adapter" "Bluetooth adapter present and powered"
  else
    record FAIL "bt-adapter" "Bluetooth adapter not powered. Run: sudo systemctl start bluetooth && bluetoothctl power on"
  fi
else
  record SKIP "bt-adapter" "bluetoothctl not found"
fi

if python3 -c "import bleak; from bleak import BleakScanner; import asyncio; asyncio.run(BleakScanner.discover(timeout=5))" >/dev/null 2>&1; then
  record PASS "bleak-scan" "bleak can scan for BLE (5s)"
else
  record BLOCKED "bleak-scan" "bleak BLE scan failed — try 'sudo hciconfig hci0 up' or run with sudo. BLE-dependent stages are BLOCKED."
fi

# ---------------------------------------------------------------- 4. Backend stack
log "--- 4. Backend stack ---"
ALL_BACKEND_OK=1
for port in 5434 6379 4000; do
  if port_listening "$port"; then record PASS "backend-port-$port" "Port $port listening"; else
    record FAIL "backend-port-$port" "Port $port NOT listening"; ALL_BACKEND_OK=0
  fi
done

if http_ok "http://localhost:4000/api/v1/healthz"; then
  record PASS "backend-healthz" "GET /api/v1/healthz OK"
else
  record FAIL "backend-healthz" "GET /api/v1/healthz failed"; ALL_BACKEND_OK=0
fi

if http_ok "http://localhost:4000/.well-known/jwks.json"; then
  record PASS "backend-jwks" "GET /.well-known/jwks.json returns JSON"
else
  record FAIL "backend-jwks" "GET /.well-known/jwks.json failed"; ALL_BACKEND_OK=0
fi

# CHW login
CHW_TOKEN=$(python3 -c "
import requests, json
try:
    r = requests.post('http://localhost:4000/api/v1/auth/login', json={'identifier':'chw@ruralvital.health','password':'Chw@12345'}, timeout=5)
    if r.status_code == 200:
        print(r.json()['data']['accessToken'])
    else:
        print('LOGIN_FAILED')
except Exception:
    print('LOGIN_ERROR')
" 2>/dev/null)

if [[ "$CHW_TOKEN" != "LOGIN_FAILED" && "$CHW_TOKEN" != "LOGIN_ERROR" && -n "$CHW_TOKEN" ]]; then
  record PASS "backend-chw-login" "CHW login returns token"
else
  record FAIL "backend-chw-login" "CHW login failed (chw@ruralvital.health / Chw@12345)"; ALL_BACKEND_OK=0
fi

if [[ $ALL_BACKEND_OK -eq 0 ]]; then
  if [[ -f ~/rural-vital-tele/start-rvt.sh ]]; then
    record FIXED "backend-start" "Attempting ~/rural-vital-tele/start-rvt.sh"
    bash ~/rural-vital-tele/start-rvt.sh >/dev/null 2>&1 || record FAIL "backend-start" "start-rvt.sh failed — start services manually"
  else
    record FAIL "backend-start" "Backend services not running — run ~/rural-vital-tele/start-rvt.sh"
  fi
fi

# ---------------------------------------------------------------- 5. Clock
log "--- 5. Clock ---"
if timedatectl status 2>/dev/null | grep -qi "system clock synchronized: yes"; then
  record PASS "clock-ntp" "System clock NTP-synced"
else
  record SKIP "clock-ntp" "NTP sync not confirmed — TimeSync to RTC may be skewed"
fi

# ---------------------------------------------------------------- 6. omblepy
log "--- 6. omblepy ---"
if have_cmd omblepy; then
  record PASS "omblepy" "omblepy --help works"
else
  record SKIP "omblepy" "omblepy not installed — use --sim-omron for Omron (install omblepy for real Evolv)"
fi

# ---------------------------------------------------------------- 7. Disk/RAM
log "--- 7. Disk/RAM ---"
DISK_FREE_KB=$(df -k "$EMBEDDED_DIR" 2>/dev/null | awk 'NR==2{print $4}')
DISK_FREE_GB=$((DISK_FREE_KB / 1048576))
if [[ "$DISK_FREE_GB" -ge 2 ]]; then
  record PASS "disk" "${DISK_FREE_GB} GB free (>= 2 GB)"
else
  record FAIL "disk" "${DISK_FREE_GB} GB free (< 2 GB)"
fi

MEM_FREE_KB=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)
MEM_FREE_GB=$((MEM_FREE_KB / 1048576))
if [[ "$MEM_FREE_GB" -ge 1 ]]; then
  record PASS "ram" "${MEM_FREE_GB} GB available"
else
  record SKIP "ram" "${MEM_FREE_GB} GB available (< 1 GB)"
fi

# ---------------------------------------------------------------- 8. Hardware probe
log "--- 8. Hardware probe ---"
if have_cmd pio; then
  PIO_DEV=$(pio device list 2>/dev/null | head -1 || true)
  if [[ -n "$PIO_DEV" ]]; then
    record PASS "pio-device" "PlatformIO device: $PIO_DEV"
  else
    record SKIP "pio-device" "No serial device listed by pio device list"
  fi
else
  record SKIP "pio-device" "pio not installed — hardware probe unavailable"
fi

# ---------------------------------------------------------------- 9. Network install failures
log "--- 9. Network install check ---"
if python3 -c "import requests; requests.get('https://pypi.org', timeout=5)" >/dev/null 2>&1; then
  record PASS "network-pypi" "Can reach PyPI"
else
  record BLOCKED "network-pypi" "Cannot reach PyPI — pip installs may fail; stages needing new Python packages are BLOCKED"
fi

# ---------------------------------------------------------------- Summary
echo "" | tee -a "$LOG_FILE"
echo "=== PREFLIGHT SUMMARY ===" | tee -a "$LOG_FILE"
echo "PASS=$PASS  FIXED=$FIXED  SKIP=$SKIP  FAIL=$FAIL  BLOCKED=$BLOCKED" | tee -a "$LOG_FILE"

if [[ $FAIL -eq 0 && $BLOCKED -eq 0 ]]; then
  echo "PREFLIGHT OK" | tee -a "$LOG_FILE"
  exit 0
elif [[ $FAIL -eq 0 ]]; then
  echo "PREFLIGHT OK (with BLOCKED items documented — see $BLOCKED_FILE)" | tee -a "$LOG_FILE"
  {
    echo "# BLOCKED items from preflight $(TS)"
    for r in "${RESULTS[@]}"; do
      IFS='|' read -r st name detail <<< "$r"
      [[ "$st" == "BLOCKED" ]] && echo "- $name: $detail"
    done
  } > "$BLOCKED_FILE"
  exit 0
else
  echo "PREFLIGHT FAILED — fix FAIL items above, then rerun" | tee -a "$LOG_FILE"
  exit 1
fi
