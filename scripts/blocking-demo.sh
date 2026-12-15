#!/usr/bin/env bash
# Event-loop blocking demo. Start the API first (`pnpm dev`), then: pnpm demo:block
#
# For each endpoint we fire the slow request in the background, wait a moment
# so it is definitely running, then time a /health call. If the event loop is
# blocked, /health has to wait for the CPU work to finish.
set -euo pipefail
BASE="${BASE_URL:-http://localhost:3000}"

measure() {
  local endpoint="$1"
  curl -s "$BASE/pitfalls/$endpoint" > /dev/null &   # slow request in background
  local bg=$!
  sleep 0.2                                           # let it start burning CPU
  local t
  t=$(curl -s -o /dev/null -w '%{time_total}' "$BASE/health")
  wait "$bg"
  printf '  /health while /pitfalls/%-5s → %ss\n' "$endpoint" "$t"
}

curl -sf "$BASE/health" > /dev/null || { echo "API not reachable at $BASE — run 'pnpm dev' first"; exit 1; }
echo "Timing GET /health during CPU-heavy work:"
measure block   # expect: seconds (event loop blocked by hashSync)
measure ok      # expect: milliseconds (async hash yields between slices)
