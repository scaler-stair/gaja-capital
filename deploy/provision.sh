#!/usr/bin/env bash
# One-time setup of a Board Intelligence environment. Run it from AWS CloudShell in Mumbai, inside a
# fresh clone of the repository (the new server installs its files from GitHub at this commit):
#
#   git clone https://github.com/scaler-stair/gaja-capital.git && cd gaja-capital
#   bash deploy/provision.sh staging --domain <staging address> --admin-email <first admin's email>
#   bash deploy/provision.sh prod    --domain <production address> --admin-email <first admin's email>
#
# Optional: --admin-name "<name>"  --privacy-contact "<name, title and email>"  --ram <1|2|4> (GB)
#           --alert-email <address>   email alarms when the server fails its status check or runs hot
#
# It creates what is missing and leaves what exists alone, so it is safe to run again:
#   shared:     ECR repository gaja-board; GitHub OIDC provider; role gaja-board-github-deploy (pushes
#               images, reads which commit each server runs)
#   per server: IAM user gaja-board-<env>-server (pull images, read its own settings, record the commit
#               it runs); settings under /gaja-board/<env>/ in Parameter Store; a Lightsail server with
#               an 8 GB encrypted data disk, a fixed IP, a firewall (web only, SSH only from the
#               Lightsail console) and daily automatic snapshots; with --alert-email, email alarms
set -euo pipefail

usage() { sed -n '2,18p' "$0"; exit 1; }
ENV=${1:-}
[ $# -gt 0 ] && shift
case "$ENV" in staging | prod) ;; *) usage ;; esac
DOMAIN="" ADMIN_EMAIL="" ADMIN_NAME="Super Admin" RAM="" PRIVACY_CONTACT="" ALERT_EMAIL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN=${2:-}; shift 2 ;;
    --admin-email) ADMIN_EMAIL=${2:-}; shift 2 ;;
    --admin-name) ADMIN_NAME=${2:-}; shift 2 ;;
    --privacy-contact) PRIVACY_CONTACT=${2:-}; shift 2 ;;
    --ram) RAM=${2:-}; shift 2 ;;
    --alert-email) ALERT_EMAIL=${2:-}; shift 2 ;;
    *) usage ;;
  esac
done
{ [ -n "$DOMAIN" ] && [ -n "$ADMIN_EMAIL" ]; } || usage

REGION=ap-south-1
AZ=ap-south-1a
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
GITHUB_REPO=scaler-stair/gaja-capital
# GitHub's OIDC tokens name the owner and the repository with their numeric IDs
# (repo:OWNER@OWNER_ID/REPO@REPO_ID:...), so the name of a deleted or renamed repository cannot be
# reused to get this role. The IDs never change; they are the owner.id and id fields of
# https://api.github.com/repos/scaler-stair/gaja-capital.
GITHUB_OIDC_REPO=scaler-stair@304399296/gaja-capital@1438877593
RAW_BASE=https://raw.githubusercontent.com/$GITHUB_REPO
NAME=gaja-board-$ENV
REPO_NAME=gaja-board
if [ "$ENV" = prod ]; then CHANNEL=prod; URL_VARIABLE=PRODUCTION_URL; : "${RAM:=2}"; else CHANNEL=staging; URL_VARIABLE=STAGING_URL; : "${RAM:=1}"; fi
if [ "$RAM" -ge 2 ]; then PG_BUFFERS=256MB; else PG_BUFFERS=128MB; fi

say() { echo; echo "== $*"; }

GIT_REF=$(git rev-parse HEAD)
curl -fsS -o /dev/null "$RAW_BASE/$GIT_REF/deploy/server/bootstrap.sh" ||
  { echo "Commit $GIT_REF is not on GitHub. Push it, then clone again and re-run."; exit 1; }
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REGISTRY=$ACCOUNT.dkr.ecr.$REGION.amazonaws.com
REPOSITORY=$REGISTRY/$REPO_NAME

say "Image registry: ECR repository $REPO_NAME"
if ! aws ecr describe-repositories --repository-names "$REPO_NAME" >/dev/null 2>&1; then
  aws ecr create-repository --repository-name "$REPO_NAME" \
    --image-scanning-configuration scanOnPush=true --encryption-configuration encryptionType=AES256 >/dev/null
fi
# The images that staging and production run are never expired; otherwise keep the 10 newest builds.
aws ecr put-lifecycle-policy --repository-name "$REPO_NAME" --lifecycle-policy-text '{
  "rules": [
    {"rulePriority": 1, "description": "Keep the image production runs",
     "selection": {"tagStatus": "tagged", "tagPrefixList": ["prod"], "countType": "imageCountMoreThan", "countNumber": 1},
     "action": {"type": "expire"}},
    {"rulePriority": 2, "description": "Keep the image staging runs",
     "selection": {"tagStatus": "tagged", "tagPrefixList": ["staging"], "countType": "imageCountMoreThan", "countNumber": 1},
     "action": {"type": "expire"}},
    {"rulePriority": 3, "description": "Keep the 10 newest builds",
     "selection": {"tagStatus": "any", "countType": "imageCountMoreThan", "countNumber": 10},
     "action": {"type": "expire"}}
  ]
}' >/dev/null

say "GitHub Actions access: OIDC provider and role (no stored AWS keys in GitHub)"
OIDC_ARN=arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com
if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$OIDC_ARN" >/dev/null 2>&1; then
  aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com \
    --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1 1c58a3a8518e8759bf075b76b750d4f2df264fcd >/dev/null
fi
DEPLOY_ROLE=gaja-board-github-deploy
# Only this repository's main branch and its two deployment environments can use the role.
TRUST=$(cat <<EOF
{"Version": "2012-10-17", "Statement": [{
  "Effect": "Allow",
  "Principal": {"Federated": "$OIDC_ARN"},
  "Action": "sts:AssumeRoleWithWebIdentity",
  "Condition": {
    "StringEquals": {"token.actions.githubusercontent.com:aud": "sts.amazonaws.com"},
    "StringLike": {"token.actions.githubusercontent.com:sub": [
      "repo:$GITHUB_OIDC_REPO:ref:refs/heads/main",
      "repo:$GITHUB_OIDC_REPO:environment:staging",
      "repo:$GITHUB_OIDC_REPO:environment:production"
    ]}
  }
}]}
EOF
)
if aws iam get-role --role-name "$DEPLOY_ROLE" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$DEPLOY_ROLE" --policy-document "$TRUST"
else
  aws iam create-role --role-name "$DEPLOY_ROLE" --assume-role-policy-document "$TRUST" \
    --description "GitHub Actions in $GITHUB_REPO: build and release Board Intelligence images" >/dev/null
fi
aws iam put-role-policy --role-name "$DEPLOY_ROLE" --policy-name push-and-release-images --policy-document "$(cat <<EOF
{"Version": "2012-10-17", "Statement": [
  {"Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*"},
  {"Effect": "Allow", "Action": ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
    "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:DescribeImages"],
   "Resource": "arn:aws:ecr:$REGION:$ACCOUNT:repository/$REPO_NAME"},
  {"Effect": "Allow", "Action": "ssm:GetParameter",
   "Resource": "arn:aws:ssm:$REGION:$ACCOUNT:parameter/gaja-board/*/running-version"}
]}
EOF
)"
DEPLOY_ROLE_ARN=$(aws iam get-role --role-name "$DEPLOY_ROLE" --query Role.Arn --output text)

say "The server's AWS user: $NAME-server (pulls images, reads /gaja-board/$ENV/ settings, records the commit it runs)"
SERVER_USER=$NAME-server
if ! aws iam get-user --user-name "$SERVER_USER" >/dev/null 2>&1; then
  aws iam create-user --user-name "$SERVER_USER" --tags Key=Project,Value=gaja-board Key=Environment,Value="$ENV" >/dev/null
fi
aws iam put-user-policy --user-name "$SERVER_USER" --policy-name pull-images-read-settings --policy-document "$(cat <<EOF
{"Version": "2012-10-17", "Statement": [
  {"Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*"},
  {"Effect": "Allow", "Action": ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"],
   "Resource": "arn:aws:ecr:$REGION:$ACCOUNT:repository/$REPO_NAME"},
  {"Effect": "Allow", "Action": "ssm:GetParameter", "Resource": "arn:aws:ssm:$REGION:$ACCOUNT:parameter/gaja-board/$ENV/*"},
  {"Effect": "Allow", "Action": "ssm:PutParameter",
   "Resource": "arn:aws:ssm:$REGION:$ACCOUNT:parameter/gaja-board/$ENV/running-version"}
]}
EOF
)"

say "Settings in Parameter Store under /gaja-board/$ENV/ (encrypted, free)"
put_secret_if_missing() { # name, value, description
  if aws ssm get-parameter --name "$1" >/dev/null 2>&1; then
    echo "  kept:    $1"
  else
    aws ssm put-parameter --name "$1" --type SecureString --value "$2" --description "$3" >/dev/null
    echo "  created: $1"
  fi
}
put_secret_if_missing "/gaja-board/$ENV/anthropic-api-key" "REPLACE_WITH_ANTHROPIC_KEY" \
  "Anthropic API key for Board Intelligence $ENV. Replace the placeholder with the real key."
put_secret_if_missing "/gaja-board/$ENV/first-super-admin-password" "A$(openssl rand -hex 11)7" \
  "Initial password of the first super admin on $ENV. Change it after the first sign-in."

say "Lightsail server $NAME in $AZ"
if aws lightsail get-instance --instance-name "$NAME" >/dev/null 2>&1; then
  echo "  exists; left as it is"
  BUNDLE=$(aws lightsail get-instance --instance-name "$NAME" --query instance.bundleId --output text)
else
  # The cheapest active Linux bundle with this much memory and a public IPv4 address (not IPv6-only).
  BUNDLE=$(aws lightsail get-bundles --output text --query \
    "sort_by(bundles[?ramSizeInGb==\`$RAM.0\` && isActive && contains(supportedPlatforms, 'LINUX_UNIX') && !contains(bundleId, 'ipv6')], &price)[0].bundleId")
  BLUEPRINT=$(aws lightsail get-blueprints --output text --query \
    "blueprints[?isActive && platform=='LINUX_UNIX' && starts_with(blueprintId, 'ubuntu_24')].blueprintId | [0]")
  if [ "$BUNDLE" = None ] || [ "$BLUEPRINT" = None ]; then
    echo "Could not find a ${RAM} GB Linux bundle or an Ubuntu 24.04 image in $REGION."
    exit 1
  fi
  echo "  bundle $BUNDLE, image $BLUEPRINT"

  # A fresh access key for the server user; any older key is removed, since only this server uses it.
  for key in $(aws iam list-access-keys --user-name "$SERVER_USER" --query 'AccessKeyMetadata[].AccessKeyId' --output text); do
    aws iam delete-access-key --user-name "$SERVER_USER" --access-key-id "$key"
  done
  KEY_JSON=$(aws iam create-access-key --user-name "$SERVER_USER" --query AccessKey --output json)

  # The launch script: settings and the server user's key, then the bootstrap from GitHub.
  # Lightsail appends it to its own /bin/sh script, so it must be plain POSIX sh (no pipefail).
  USER_DATA=$(mktemp)
  chmod 600 "$USER_DATA"
  {
    echo 'set -eu'
    echo 'install -d -m 0700 /etc/gaja'
    echo "cat > /etc/gaja/config <<'GAJA_CONFIG'"
    printf '%s=%q\n' \
      GAJA_ENV "$ENV" GAJA_DOMAIN "$DOMAIN" GAJA_CHANNEL "$CHANNEL" \
      GAJA_REGISTRY "$REGISTRY" GAJA_REPOSITORY "$REPOSITORY" GAJA_RAW_BASE "$RAW_BASE" GAJA_GIT_REF "$GIT_REF" \
      AWS_REGION "$REGION" SUPERADMIN_EMAIL "$ADMIN_EMAIL" SUPERADMIN_NAME "$ADMIN_NAME" MAX_USERS 5 \
      PG_SHARED_BUFFERS "$PG_BUFFERS" PRIVACY_CONTACT "$PRIVACY_CONTACT"
    echo 'GAJA_CONFIG'
    echo "cat > /etc/gaja/aws-credentials <<'GAJA_AWS'"
    echo '[default]'
    echo "aws_access_key_id = $(jq -r .AccessKeyId <<<"$KEY_JSON")"
    echo "aws_secret_access_key = $(jq -r .SecretAccessKey <<<"$KEY_JSON")"
    echo 'GAJA_AWS'
    echo 'chmod 600 /etc/gaja/config /etc/gaja/aws-credentials'
    echo "curl -fsSL --retry 5 '$RAW_BASE/$GIT_REF/deploy/server/bootstrap.sh' -o /root/gaja-bootstrap.sh"
    echo 'bash /root/gaja-bootstrap.sh >> /var/log/gaja-bootstrap.log 2>&1'
  } > "$USER_DATA"
  unset KEY_JSON

  if ! aws lightsail get-disk --disk-name "$NAME-data" >/dev/null 2>&1; then
    aws lightsail create-disk --disk-name "$NAME-data" --availability-zone "$AZ" --size-in-gb 8 \
      --tags key=Project,value=gaja-board key=Environment,value="$ENV" >/dev/null
  fi
  aws lightsail create-instances --instance-names "$NAME" --availability-zone "$AZ" \
    --blueprint-id "$BLUEPRINT" --bundle-id "$BUNDLE" --ip-address-type ipv4 \
    --user-data "file://$USER_DATA" --tags key=Project,value=gaja-board key=Environment,value="$ENV" >/dev/null
  rm -f "$USER_DATA"
fi

say "Waiting for the server and its data disk"
for _ in $(seq 1 60); do
  [ "$(aws lightsail get-instance-state --instance-name "$NAME" --query state.name --output text)" = running ] && break
  sleep 5
done
for _ in $(seq 1 60); do
  case "$(aws lightsail get-disk --disk-name "$NAME-data" --query disk.state --output text)" in available | in-use) break ;; esac
  sleep 5
done
if [ "$(aws lightsail get-disk --disk-name "$NAME-data" --query disk.attachedTo --output text)" != "$NAME" ]; then
  aws lightsail attach-disk --disk-name "$NAME-data" --instance-name "$NAME" --disk-path /dev/xvdf >/dev/null
fi

say "Fixed IP address"
if ! aws lightsail get-static-ip --static-ip-name "$NAME-ip" >/dev/null 2>&1; then
  aws lightsail allocate-static-ip --static-ip-name "$NAME-ip" >/dev/null
fi
if [ "$(aws lightsail get-static-ip --static-ip-name "$NAME-ip" --query staticIp.attachedTo --output text)" != "$NAME" ]; then
  aws lightsail attach-static-ip --static-ip-name "$NAME-ip" --instance-name "$NAME" >/dev/null
fi
IP=$(aws lightsail get-static-ip --static-ip-name "$NAME-ip" --query staticIp.ipAddress --output text)

say "Firewall: HTTP and HTTPS from anywhere; SSH only from the Lightsail browser console"
aws lightsail put-instance-public-ports --instance-name "$NAME" --port-infos '[
  {"fromPort": 80, "toPort": 80, "protocol": "tcp"},
  {"fromPort": 443, "toPort": 443, "protocol": "tcp"},
  {"fromPort": 22, "toPort": 22, "protocol": "tcp", "cidrListAliases": ["lightsail-connect"]}
]' >/dev/null

say "Daily automatic snapshots of the server and the data disk at 01:30 IST (the last 7 are kept)"
for resource in "$NAME" "$NAME-data"; do
  aws lightsail enable-add-on --resource-name "$resource" \
    --add-on-request 'addOnType=AutoSnapshot,autoSnapshotAddOnRequest={snapshotTimeOfDay=20:00}' >/dev/null ||
    echo "  could not enable snapshots on $resource (perhaps already on); check it in the Lightsail console"
done

say "Instance metadata: tokens required, not reachable from containers"
aws lightsail update-instance-metadata-options --instance-name "$NAME" --http-tokens required \
  --http-put-response-hop-limit 1 >/dev/null || echo "  could not change the metadata options; do it in the Lightsail console"

if [ -n "$ALERT_EMAIL" ]; then
  say "Email alarms: server status check failed for 10 minutes, or CPU above 80% for 15 minutes"
  # Lightsail keeps one email address per region for all alarms. An address already set is never
  # replaced here; change it in the Lightsail console (Account, Notifications) if it should differ.
  current=$(aws lightsail get-contact-methods --protocols Email --query 'contactMethods[0].contactEndpoint' --output text 2>/dev/null || true)
  if [ -z "$current" ] || [ "$current" = None ]; then
    aws lightsail create-contact-method --protocol Email --contact-endpoint "$ALERT_EMAIL" >/dev/null
    echo "  AWS sends a confirmation email to $ALERT_EMAIL: open its link, or no alarm email is delivered."
  elif [ "$current" != "$ALERT_EMAIL" ]; then
    echo "  Alarms go to the address already set, $current (left unchanged)."
  fi
  aws lightsail put-alarm --alarm-name "$NAME-status-check" --monitored-resource-name "$NAME" \
    --metric-name StatusCheckFailed --comparison-operator GreaterThanOrEqualToThreshold --threshold 1 \
    --evaluation-periods 2 --datapoints-to-alarm 2 --treat-missing-data breaching \
    --contact-protocols Email --notification-triggers ALARM OK --notification-enabled >/dev/null
  aws lightsail put-alarm --alarm-name "$NAME-cpu" --monitored-resource-name "$NAME" \
    --metric-name CPUUtilization --comparison-operator GreaterThanOrEqualToThreshold --threshold 80 \
    --evaluation-periods 3 --datapoints-to-alarm 3 --treat-missing-data notBreaching \
    --contact-protocols Email --notification-triggers ALARM OK --notification-enabled >/dev/null
fi

cat <<EOF

Done: $ENV server $NAME (bundle $BUNDLE) at $IP. It finishes setting itself up over the next 5 to 10
minutes (log: /var/log/gaja-bootstrap.log), then deploys the "$CHANNEL" release whenever CI publishes one.

Next steps
1. DNS at GoDaddy (stair.digital): point $DOMAIN at $IP with an A record (TTL 600).
   For production, do this at cut-over: replace the existing CNAME record (see deploy/README.md).
2. Anthropic key: Systems Manager, Parameter Store, /gaja-board/$ENV/anthropic-api-key, Edit, paste the key.
3. First sign-in: $ADMIN_EMAIL, with the password in /gaja-board/$ENV/first-super-admin-password
   (Show decrypted value). Change it after signing in.
4. GitHub, Settings, Secrets and variables, Actions, Variables (once each):
     AWS_DEPLOY_ROLE_ARN = $DEPLOY_ROLE_ARN
     $URL_VARIABLE = https://$DOMAIN
EOF
