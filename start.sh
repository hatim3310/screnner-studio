#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -f "dist-server/server/index.js" ] || [ ! -f "dist-client/index.html" ]; then
  npm run build
fi

export NODE_ENV=production
export SCRENNER_PORT="${SCRENNER_PORT:-4177}"

rm -f ".screnner/bootstrap.url"
node dist-server/server/index.js &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 40); do
  if [ -f ".screnner/bootstrap.url" ]; then
    URL="$(cat .screnner/bootstrap.url | tr -d '\r\n')"
    rm -f ".screnner/bootstrap.url"
    if command -v open >/dev/null 2>&1; then
      open "$URL"
    elif command -v xdg-open >/dev/null 2>&1; then
      xdg-open "$URL"
    else
      echo "Open in browser: $URL"
    fi
    break
  fi
  sleep 0.25
done

wait "$SERVER_PID"
