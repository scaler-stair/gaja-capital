#!/usr/bin/env bash
# GitHub Actions: trade this job's GitHub OIDC token for AWS credentials that last one hour.
# No AWS keys are stored in GitHub. Needs AWS_ROLE_ARN and AWS_REGION, and the job permission
# "id-token: write". The role only trusts this repository's main branch and its two environments.
set -euo pipefail
: "${AWS_ROLE_ARN:?Set the repository variable AWS_DEPLOY_ROLE_ARN (printed by deploy/provision.sh)}"
: "${ACTIONS_ID_TOKEN_REQUEST_URL:?The job needs permissions: id-token: write}"

token=$(curl -fsS -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq -r .value)
creds=$(aws sts assume-role-with-web-identity --role-arn "$AWS_ROLE_ARN" \
  --role-session-name "github-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" --web-identity-token "$token" \
  --duration-seconds 3600 --query Credentials --output json)

key_id=$(jq -r .AccessKeyId <<<"$creds")
secret=$(jq -r .SecretAccessKey <<<"$creds")
session=$(jq -r .SessionToken <<<"$creds")
echo "::add-mask::$secret"
echo "::add-mask::$session"
{
  echo "AWS_ACCESS_KEY_ID=$key_id"
  echo "AWS_SECRET_ACCESS_KEY=$secret"
  echo "AWS_SESSION_TOKEN=$session"
} >> "$GITHUB_ENV"
echo "Signed in to AWS as $(AWS_ACCESS_KEY_ID=$key_id AWS_SECRET_ACCESS_KEY=$secret AWS_SESSION_TOKEN=$session aws sts get-caller-identity --query Arn --output text)"
