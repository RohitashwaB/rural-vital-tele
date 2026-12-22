#!/usr/bin/env bash
# start-rvt.sh — Start RuralVitals stack (DB on 5434, Backend on 4000, Frontend on 3000)
# Run from repo root: ~/rural-vital-tele

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/Backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

# 1) Database on 5434
log "Checking PostgreSQL on 5434..."
if ss -tulpn 2>/dev/null | grep -q ':5434\b'; then
  log "Port 5434 already listening."
else
  if docker ps -a --format '{{.Names}}' | grep -q '^postgres-rvt$'; then
    log "Starting existing container postgres-rvt..."
    docker start postgres-rvt
  else
    log "Creating postgres-rvt container from Backend/.env..."
    # shellcheck source=/dev/null
    [[ -f "$BACKEND_DIR/.env" ]] && source "$BACKEND_DIR/.env"
    POSTGRES_USER="${POSTGRES_USER:-rvt}"
    POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-postgres}"
    POSTGRES_DB="${POSTGRES_DB:-rural_vital}"
    docker run -d --name postgres-rvt \
      -e POSTGRES_USER="$POSTGRES_USER" \
      -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" \
      -e POSTGRES_DB="$POSTGRES_DB" \
      -p 5434:5432 \
      postgres:16
  fi
fi

log "Waiting for pg_isready on 5434..."
for i in {1..30}; do
  if pg_isready -h localhost -p 5434 -q; then
    log "PostgreSQL ready."
    break
  fi
  sleep 1
  [[ $i -eq 30 ]] && die "PostgreSQL did not become ready on 5434"
done

# 2) Backend on 4000
log "Checking Backend on 4000..."
if ss -tulpn 2>/dev/null | grep -q ':4000\b'; then
  log "Port 4000 already listening."
else
  log "Starting Backend (npm run dev)..."
  cd "$BACKEND_DIR"
  nohup npm run dev > /tmp/rvt-backend.log 2>&1 &
  echo $! > /tmp/rvt-backend.pid
fi

log "Polling http://localhost:4000/api/v1/healthz..."
for i in {1..60}; do
  if curl -fsS http://localhost:4000/api/v1/healthz | grep -q '"success":true'; then
    log "Backend healthy."
    break
  fi
  sleep 1
  [[ $i -eq 60 ]] && die "Backend did not become healthy on 4000"
done

# 3) Frontend on 3000
log "Checking Frontend on 3000..."
if ss -tulpn 2>/dev/null | grep -q ':3000\b'; then
  log "Port 3000 already listening."
else
  log "Ensuring production build exists..."
  cd "$FRONTEND_DIR"
  if [[ ! -d .next ]] || [[ ! -f .next/BUILD_ID ]]; then
    log "Building Frontend (npm run build)..."
    npm run build
  fi
  log "Starting Frontend (npm run start)..."
  nohup npm run start > /tmp/rvt-frontend.log 2>&1 &
  echo $! > /tmp/rvt-frontend.pid
fi

log "Polling http://localhost:3000/login..."
for i in {1..30}; do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/login || true)
  if [[ "$code" == "200" ]]; then
    log "Frontend ready."
    break
  fi
  sleep 1
  [[ $i -eq 30 ]] && die "Frontend did not return 200 on /login"
done

# 4) Verification
log "=== Verification ==="
ss -tulpn 2>/dev/null | grep -E ':(5434|4000|3000)\b' || log "No target ports found"
curl -s http://localhost:4000/api/v1/healthz | jq -r '.data | "DB: \(.database), Redis: \(.redis), WS clients: \(.websocketClients)"' 2>/dev/null || log "Backend health check failed"
curl -s -o /dev/null -w "Frontend /login: %{http_code}\n" http://localhost:3000/login

log "Logs:"
log "  Backend:  tail -f /tmp/rvt-backend.log"
log "  Frontend: tail -f /tmp/rvt-frontend.log"
log "All services up."