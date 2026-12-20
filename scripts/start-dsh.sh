#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${SKYDIVE_PORT:-3947}"
NODE_BIN="${SKYDIVE_NODE:-/Users/sd3/.nvm/versions/node/v26.13.0/bin/node}"
LOG_FILE="/tmp/skydive-dsh-host.log"
APP="$ROOT/dsh-native/bin/Skydive Desktop.app"

if [[ ! -x "$NODE_BIN" ]]; then
  NODE_BIN="$(command -v node)"
fi
if [[ ! -d "$APP" ]]; then
  "$ROOT/scripts/build-desktop-shell.sh"
fi

pkill -f "Skydive Desktop.app/Contents/MacOS/skydive-desktop" 2>/dev/null || true
if command -v lsof >/dev/null 2>&1; then
  OLD_PIDS="$(lsof -ti tcp:"$PORT" || true)"
  if [[ -n "$OLD_PIDS" ]]; then
    kill $OLD_PIDS 2>/dev/null || true
    sleep 0.3
  fi
fi

nohup "$NODE_BIN" --no-warnings "$ROOT/host/server.mjs" >"$LOG_FILE" 2>&1 </dev/null &
HOST_PID=$!

for _ in $(seq 1 40); do
  if curl -sf "http://127.0.0.1:${PORT}/api/sessions" >/dev/null 2>&1; then
    break
  fi
  sleep 0.15
done

echo "DSH Host running (PID $HOST_PID) at http://127.0.0.1:${PORT} (log: $LOG_FILE)"
open -n "$APP"
