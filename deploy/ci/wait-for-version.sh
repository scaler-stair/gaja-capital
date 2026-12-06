#!/usr/bin/env bash
# Wait until a server runs the commit that was just released. The server checks for a new release
# every minute, runs the database setup, starts the new version and keeps the old one if the new one
# fails its health check. Only after a healthy start does it record the commit in Parameter Store
# (/gaja-board/<env>/running-version), so success here means the new version is live and healthy.
# The public health check is also confirmed. It does not say which version runs, on purpose.
#
#   deploy/ci/wait-for-version.sh <staging|prod> <site URL> <commit SHA> [timeout in seconds, default 900]
#
# Needs AWS credentials for the deploy role (deploy/ci/aws-credentials.sh), which may read the parameter.
set -euo pipefail
usage="usage: wait-for-version.sh <staging|prod> <site URL> <commit> [timeout]"
env=${1:?$usage}
url=${2:?$usage}
want=${3:?$usage}
deadline=$((SECONDS + ${4:-900}))
case "$env" in staging | prod) ;; *) echo "$usage" >&2; exit 1 ;; esac
param=/gaja-board/$env/running-version

while [ "$SECONDS" -lt "$deadline" ]; do
  got=$(aws ssm get-parameter --name "$param" --query Parameter.Value --output text 2>/dev/null || true)
  if [ "$got" = "$want" ]; then
    if curl -fsS --max-time 10 "${url%/}/api/health" 2>/dev/null | jq -e '.ok == true' >/dev/null 2>&1; then
      echo "Live: $env is running $want and $url answers"
      exit 0
    fi
    echo "Waiting: $env runs $want, but $url does not answer yet"
  else
    echo "Waiting: $env reports ${got:-no version yet} in $param"
  fi
  sleep 20
done
echo "Timed out: $env did not report $want. On the server: sudo gaja status, then sudo gaja logs app." >&2
echo "If the server log says it could not record the running version, run deploy/provision.sh again (deploy/README.md)." >&2
exit 1
