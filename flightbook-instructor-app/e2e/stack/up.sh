#!/usr/bin/env bash
# Starts a throwaway Postgres (Docker), a fake Keycloak on :8284
# (E2E_KEYCLOAK_PORT) and flightbook-api on :8283 (E2E_API_PORT), then seeds
# an instructor, a school and its students. Safe to re-run: the database
# container and the fake Keycloak are recreated each time, so every run starts
# from the same data.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
E2E="$(dirname "$HERE")"
API="$(cd "$E2E/../../flightbook-api" && pwd)"
OUT="$E2E/out"
mkdir -p "$OUT"

"$HERE/down.sh" >/dev/null 2>&1 || true

API_PORT="${E2E_API_PORT:-8283}"
KEYCLOAK_PORT="${E2E_KEYCLOAK_PORT:-8284}"
# If something else already listens there, ours can't bind and the suite would
# silently run against the wrong backend.
for p in "$API_PORT:E2E_API_PORT" "$KEYCLOAK_PORT:E2E_KEYCLOAK_PORT"; do
  if lsof -nP -iTCP:"${p%%:*}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "✘ port ${p%%:*} is already in use — stop that process or set ${p##*:}:"
    lsof -nP -iTCP:"${p%%:*}" -sTCP:LISTEN
    exit 1
  fi
done

echo "› postgres"
docker run -d --name fb-e2e-instructor-pg --platform linux/amd64 \
  -e POSTGRES_USER=fb -e POSTGRES_PASSWORD=fb -e POSTGRES_DB=flightbook_test \
  -p 55433:5432 \
  -v "$API/test/init-schema.sql:/docker-entrypoint-initdb.d/init.sql:ro" \
  postgis/postgis:15-3.4 >/dev/null
until docker logs fb-e2e-instructor-pg 2>&1 | grep -q "PostgreSQL init process complete"; do sleep 1; done
until docker exec fb-e2e-instructor-pg pg_isready -U fb -d flightbook_test >/dev/null 2>&1; do sleep 1; done

echo "› fake keycloak (log: out/keycloak.log)"
nohup node "$HERE/fake-keycloak.mjs" "$KEYCLOAK_PORT" >"$OUT/keycloak.log" 2>&1 &
echo $! >"$OUT/keycloak.pid"
until grep -q "fake keycloak on" "$OUT/keycloak.log" 2>/dev/null; do
  kill -0 "$(cat "$OUT/keycloak.pid")" 2>/dev/null || { echo "fake keycloak exited:"; cat "$OUT/keycloak.log"; exit 1; }
  sleep 0.2
done

echo "› api (log: out/api.log)"
[ -d "$API/node_modules" ] || (cd "$API" && npm ci --no-audit --no-fund)
(cd "$API" && npx nest build)
(
  cd "$API"
  # shellcheck source=/dev/null
  source "$HERE/api.env"
  nohup node dist/main >"$OUT/api.log" 2>&1 &
  echo $! >"$OUT/api.pid"
)
for _ in $(seq 1 60); do
  grep -q "EADDRINUSE" "$OUT/api.log" 2>/dev/null && { echo "API could not bind :$API_PORT"; exit 1; }
  grep -q "successfully started" "$OUT/api.log" 2>/dev/null && break
  if ! kill -0 "$(cat "$OUT/api.pid")" 2>/dev/null; then
    echo "API exited during startup:"; tail -20 "$OUT/api.log"; exit 1
  fi
  sleep 1
done
grep -q "successfully started" "$OUT/api.log" || { echo "API did not start in 60s"; tail -20 "$OUT/api.log"; exit 1; }

echo "› seed"
node "$HERE/seed.mjs"
echo "✓ stack is up — API on http://localhost:$API_PORT, fake Keycloak on :$KEYCLOAK_PORT"
