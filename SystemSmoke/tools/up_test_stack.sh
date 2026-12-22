#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SMOKE_DIR="$ROOT/SystemSmoke"

docker rm -f postgres-rvt-smoke redis-rvt-smoke >/dev/null 2>&1 || true
docker run -d --name postgres-rvt-smoke -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=rural_vital -p 5435:5432 postgres:16 >/dev/null
docker run -d --name redis-rvt-smoke -p 6380:6379 redis:7-alpine >/dev/null

for i in $(seq 1 30); do
  docker exec postgres-rvt-smoke pg_isready -U postgres >/dev/null 2>&1 && break
  sleep 0.5
done

set -a
source "$ROOT/Backend/.env"
set +a

export PORT=4001
export DATABASE_URL="postgresql://postgres:postgres@localhost:5435/rural_vital?schema=public"
export REDIS_URL="redis://localhost:6380"
export NODE_ENV="test"
export SEED_ADMIN_PASSWORD="${SEED_ADMIN_PASSWORD:-Admin@12345}"
export SEED_DOCTOR_PASSWORD="${SEED_DOCTOR_PASSWORD:-Doctor@12345}"
export SEED_CHW_PASSWORD="${SEED_CHW_PASSWORD:-Chw@12345}"
export SEED_PATIENT_PASSWORD="${SEED_PATIENT_PASSWORD:-Patient@12345}"

cd "$ROOT/Backend"
npx prisma migrate deploy >/dev/null
npx tsx src/app/utils/seed.ts >/dev/null
npx tsx scripts/smoke-seed.ts >/dev/null

nohup ./node_modules/.bin/tsx src/server.ts > "$SMOKE_DIR/test_backend.log" 2>&1 &
echo $! > "$SMOKE_DIR/test_backend.pid"

for i in $(seq 1 40); do
  if curl -sf http://localhost:4001/api/v1/healthz >/dev/null; then
    echo "[up_test_stack] Ready on :4001 (PG :5435, Redis :6380)"
    exit 0
  fi
  sleep 0.5
done
echo "[up_test_stack] Backend failed to start. Tail log:"
tail -n 30 "$SMOKE_DIR/test_backend.log"
exit 1
