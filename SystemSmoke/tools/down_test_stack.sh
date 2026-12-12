#!/usr/bin/env bash
set -euo pipefail
SMOKE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$SMOKE_DIR/test_backend.pid" ]; then
  kill "$(cat "$SMOKE_DIR/test_backend.pid")" >/dev/null 2>&1 || true
  rm -f "$SMOKE_DIR/test_backend.pid"
fi
docker rm -f postgres-rvt-smoke redis-rvt-smoke >/dev/null 2>&1 || true
echo "[down_test_stack] Isolated stack stopped."
