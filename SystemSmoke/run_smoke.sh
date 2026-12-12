#!/usr/bin/env bash
set -euo pipefail
SMOKE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"$SMOKE_DIR/tools/up_test_stack.sh"
trap '"$SMOKE_DIR/tools/down_test_stack.sh"' EXIT
export SMOKE_BASE_URL="http://localhost:4001/api/v1"
python3 "$SMOKE_DIR/run_smoke.py" "$@"
