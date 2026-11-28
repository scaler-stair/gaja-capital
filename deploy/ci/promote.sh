#!/usr/bin/env bash
# Release an image that CI already built: point a channel tag ("staging" or "prod") at the image
# tagged with this commit. Nothing is rebuilt, so production runs the exact image staging tested.
# The servers check their channel every minute and deploy what it points to.
#
#   deploy/ci/promote.sh <staging|prod> [commit SHA, default $GITHUB_SHA]
set -euo pipefail
channel=${1:?usage: promote.sh <staging|prod> [commit]}
commit=${2:-${GITHUB_SHA:?}}
repo=${ECR_REPOSITORY:-gaja-board}
case "$channel" in staging | prod) ;; *) echo "Channel must be staging or prod" >&2; exit 1 ;; esac

target=$(aws ecr describe-images --repository-name "$repo" --image-ids imageTag="$commit" \
  --query 'imageDetails[0].imageDigest' --output text)
current=$(aws ecr describe-images --repository-name "$repo" --image-ids imageTag="$channel" \
  --query 'imageDetails[0].imageDigest' --output text 2>/dev/null || true)
if [ "$current" = "$target" ]; then
  echo "$channel already points at $commit ($target)"
  exit 0
fi

manifest=$(aws ecr batch-get-image --repository-name "$repo" --image-ids imageTag="$commit" \
  --query 'images[0].imageManifest' --output text)
media_type=$(aws ecr batch-get-image --repository-name "$repo" --image-ids imageTag="$commit" \
  --query 'images[0].imageManifestMediaType' --output text)
aws ecr put-image --repository-name "$repo" --image-tag "$channel" \
  --image-manifest "$manifest" --image-manifest-media-type "$media_type" >/dev/null
echo "Released $commit ($target) to $channel"
