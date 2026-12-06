#!/usr/bin/env bash
# Read-only AWS facts for the security evidence pack (Annex B of the client document). Run it in
# AWS CloudShell in Mumbai, from a clone of the repository:
#
#   bash deploy/evidence/aws-evidence.sh > aws-evidence.txt
#
# It changes nothing. It prints settings, never secret values: Parameter Store entries appear by
# name and type only. The server-side half is "sudo gaja evidence" on each server.
set -uo pipefail
export AWS_REGION=ap-south-1 AWS_DEFAULT_REGION=ap-south-1
section() { echo; echo "== $*"; }

section "Account $(aws sts get-caller-identity --query Account --output text), region $AWS_REGION, $(date -u +%Y-%m-%dT%H:%M:%SZ)"

for env in staging prod; do
  name=gaja-board-$env
  section "$name: server"
  aws lightsail get-instance --instance-name "$name" --output table --query \
    'instance.{state:state.name,bundle:bundleId,image:blueprintId,zone:location.availabilityZone,metadataTokens:metadataOptions.httpTokens,addOns:addOns[].name}'
  section "$name: firewall (ports open to the internet)"
  aws lightsail get-instance-port-states --instance-name "$name" --output table
  section "$name: data disk"
  aws lightsail get-disk --disk-name "$name-data" --output table --query \
    'disk.{sizeGb:sizeInGb,attachedTo:attachedTo,path:path,state:state,addOns:addOns[].name}'
  echo "Lightsail encrypts every disk and disk snapshot at rest with keys it manages:"
  echo "https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-faq-block-storage.html"
  section "$name: automatic snapshots (the last 7 are kept)"
  for resource in "$name" "$name-data"; do
    aws lightsail get-auto-snapshots --resource-name "$resource" --output table --query \
      '{resource:resourceName,snapshots:autoSnapshots[].date}'
  done
  section "$name: alarms"
  aws lightsail get-alarms --monitored-resource-name "$name" --output table --query \
    'alarms[].{name:name,metric:metricName,threshold:threshold,state:state,notify:contactProtocols}' ||
    echo "no alarms"
  section "$name: what the server's AWS user may do"
  aws iam get-user-policy --user-name "$name-server" --policy-name pull-images-read-settings --query PolicyDocument --output json
  aws iam list-access-keys --user-name "$name-server" --output table --query \
    'AccessKeyMetadata[].{key:AccessKeyId,status:Status,created:CreateDate}'
  section "$name: settings in Parameter Store (names and types only)"
  aws ssm describe-parameters --output table \
    --parameter-filters "Key=Name,Option=BeginsWith,Values=/gaja-board/$env/" \
    --query 'Parameters[].{name:Name,type:Type,encryptedWith:KeyId,changed:LastModifiedDate}'
done

section "Release role used by GitHub Actions: who may use it, and what it may do"
aws iam get-role --role-name gaja-board-github-deploy --query Role.AssumeRolePolicyDocument --output json
aws iam get-role-policy --role-name gaja-board-github-deploy --policy-name push-and-release-images --query PolicyDocument --output json

section "Image registry"
aws ecr describe-repositories --repository-names gaja-board --output table --query \
  'repositories[].{scanOnPush:imageScanningConfiguration.scanOnPush,encryption:encryptionConfiguration.encryptionType,tags:imageTagMutability}'

section "Alarm email address"
aws lightsail get-contact-methods --output table --query 'contactMethods[].{protocol:protocol,address:contactEndpoint,status:status}'

section "Account audit trail and threat detection"
aws cloudtrail get-trail-status --name gaja-board-audit --output table --query '{logging:IsLogging,lastDelivery:LatestDeliveryTime}' ||
  echo "no trail named gaja-board-audit"
echo "GuardDuty detectors: $(aws guardduty list-detectors --query 'DetectorIds' --output text)"
