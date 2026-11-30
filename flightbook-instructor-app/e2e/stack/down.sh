#!/usr/bin/env bash
# Stops the API and the fake Keycloak started by up.sh and removes the e2e
# Postgres container.
HERE="$(cd "$(dirname "$0")" && pwd)"
for name in api keycloak; do
  PID_FILE="$HERE/../out/$name.pid"
  if [ -f "$PID_FILE" ]; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    rm -f "$PID_FILE"
  fi
done
docker rm -f fb-e2e-instructor-pg >/dev/null 2>&1 || true
echo "✓ stack is down"
