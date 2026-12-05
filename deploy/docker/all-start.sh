#!/bin/bash
# Runs the three services in one container. Only the api listens on the public port; ghost and settlement
# are reached over loopback, and the container exits when any of them dies so the host restarts it.
set -u
cd /app

: "${DATABASE_URL:?DATABASE_URL is required}"
PUBLIC_PORT="${PORT:-10000}"
export GHOST_URL="http://127.0.0.1:8001"
export SETTLEMENT_URL="http://127.0.0.1:8002"
export SETTLEMENT_PORT=8002
export API_PORT="$PUBLIC_PORT"
if [ -z "${GHOST_DATABASE_URL:-}" ]; then
  GHOST_DATABASE_URL="$(printf '%s' "$DATABASE_URL" | sed -E 's#^postgres(ql)?://#postgresql+psycopg://#')"
  export GHOST_DATABASE_URL
fi

(cd /app/services/ghost && exec uv run --no-sync uvicorn ghost.app:create_app --factory --host 127.0.0.1 --port 8001) &
node services/settlement/dist/main.js &
node services/api/dist/index.js &

# A free web service sleeps without inbound traffic, and a sleeping ghost misses its commit window.
# A request to its own public address goes through the host's router, so it counts as traffic.
if [ -n "${RENDER_EXTERNAL_URL:-}" ]; then
  (
    while true; do
      sleep 240
      python -c "import urllib.request,sys; urllib.request.urlopen(sys.argv[1] + '/api/health', timeout=15)" "$RENDER_EXTERNAL_URL" >/dev/null 2>&1 || true
    done
  ) &
fi

wait -n
echo "a service exited, stopping the container" >&2
exit 1
