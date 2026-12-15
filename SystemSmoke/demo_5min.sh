#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if [ -f .venv/bin/activate ]; then source .venv/bin/activate; fi

echo "=== [1/4] ESP32 BLE GATT Chunking (MTU 23/100/247) ==="
python3 ../Embedded/tools/fake_phone.py --dry-run

echo "=== [2-4] Live E2E Pipeline (:4001/:5435/:6380) ==="
rm -f ledger.jsonl
./run_smoke.sh --only T10,T12,T16,T19,T26,T27,T29,T32,T33,T35,T49

echo "=== VERIFIED DEMO LEDGER SUMMARY ==="
python3 -c '
import json
rows = [json.loads(l) for l in open("ledger.jsonl") if l.strip()]
print(f"Total verified ledger events: {len(rows)}")
for r in rows[:12]:
    print(r.get("test"), r.get("status"), r.get("entity"), r.get("tier"))
'
