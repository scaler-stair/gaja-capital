#!/usr/bin/env bash
# Wait until a site reports the commit that was just released. The server checks for a new release
# every minute, runs the database setup, starts the new version and keeps the old one if the new one
# fails its health check, so success here means the new version is live and healthy.
#
#   deploy/ci/wait-for-version.sh <site URL> <commit SHA> [timeout in seconds, default 900]
set -euo pipefail
url=${1:?usage: wait-for-version.sh <site URL> <commit> [timeout]}
want=${2:?usage: wait-for-version.sh <site URL> <commit> [timeout]}
deadline=$((SECONDS + ${3:-900}))

while [ "$SECONDS" -lt "$deadline" ]; do
  got=$(curl -fsS --max-time 10 "${url%/}/api/health" 2>/dev/null | jq -r '.version // empty' 2>/dev/null || true)
  if [ "$got" = "$want" ]; then
    echo "Live: $url is running $want"
    exit 0
  fi
  echo "Waiting: $url reports ${got:-no version yet}"
  sleep 20
done
echo "Timed out: $url did not report $want. On the server: sudo gaja status, then sudo gaja logs app" >&2
exit 1
