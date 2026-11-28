#!/usr/bin/env bash
# First-boot setup of a Board Intelligence server: Ubuntu 24.04 on AWS Lightsail in Mumbai.
#
# The launch script that deploy/provision.sh gives the server writes /etc/gaja/config and the
# server's AWS credentials, then runs this file as root. Safe to run again: sudo bash bootstrap.sh
# Progress is logged to /var/log/gaja-bootstrap.log.
set -euo pipefail
# shellcheck source=/dev/null
source /etc/gaja/config
: "${GAJA_RAW_BASE:?}" "${GAJA_GIT_REF:?}"
export DEBIAN_FRONTEND=noninteractive
log() { echo "[bootstrap $(date -u +%Y-%m-%dT%H:%M:%SZ)] $*"; }
# A new server often runs its own package updates in the first minutes; wait for them instead of failing.
pkg() { apt-get -y -q -o DPkg::Lock::Timeout=600 "$@"; }

log "Updating the system and installing Docker"
pkg update
pkg -o Dpkg::Options::=--force-confold upgrade
pkg install ca-certificates curl jq openssl unattended-upgrades
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
# shellcheck source=/dev/null
codename=$(. /etc/os-release && echo "$VERSION_CODENAME")
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $codename stable" \
  > /etc/apt/sources.list.d/docker.list
pkg update
pkg install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

log "Automatic security updates, including Docker, with a reboot at 03:00 IST when one is needed"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
cat > /etc/apt/apt.conf.d/52gaja-unattended-upgrades <<'EOF'
Unattended-Upgrade::Origins-Pattern {
        "origin=Docker,archive=${distro_codename}";
};
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "21:30";
EOF

log "Docker: rotate container logs, keep containers running while Docker itself is upgraded"
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "live-restore": true
}
EOF
systemctl restart docker

# Swap only on small servers (staging, 1 GB). It lives on the system disk, which is acceptable
# there because staging holds sample reports only.
mem_mb=$(awk '/MemTotal/ { print int($2 / 1024) }' /proc/meminfo)
if [ "$mem_mb" -lt 1600 ] && ! swapon --show | grep -q /swapfile; then
  log "Adding 2 GB of swap (${mem_mb} MB of memory)"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-gaja.conf
  sysctl -q -p /etc/sysctl.d/90-gaja.conf
fi

log "Waiting for the data disk (attached by provision.sh)"
if ! mountpoint -q /srv/data; then
  root_disk=/dev/$(lsblk -no PKNAME "$(findmnt -no SOURCE /)")
  # The data disk is a whole disk that is not the system disk, has no partitions and is not mounted.
  pick_data_disk() {
    local d
    for d in $(lsblk -dpno NAME,TYPE | awk '$2 == "disk" { print $1 }'); do
      [ "$d" = "$root_disk" ] && continue
      [ "$(lsblk -no NAME "$d" | wc -l)" -eq 1 ] || continue
      findmnt -rno SOURCE | grep -qx "$d" && continue
      echo "$d"
      return 0
    done
    return 1
  }
  data_dev=""
  for _ in $(seq 1 90); do
    data_dev=$(pick_data_disk || true)
    [ -n "$data_dev" ] && break
    sleep 10
  done
  [ -n "$data_dev" ] || { log "No data disk appeared within 15 minutes. Attach it, then run this script again."; exit 1; }
  if ! blkid "$data_dev" >/dev/null 2>&1; then
    log "Formatting $data_dev (new disk)"
    mkfs.ext4 -q -L gaja-data "$data_dev"
  fi
  mkdir -p /srv/data
  uuid=$(blkid -s UUID -o value "$data_dev")
  grep -q "$uuid" /etc/fstab || echo "UUID=$uuid /srv/data ext4 defaults,nofail,noatime 0 2" >> /etc/fstab
  mount /srv/data
fi

log "Folders and secrets on the data disk"
install -d -m 0700 /srv/data/secrets /srv/data/secrets/aws /srv/data/state /srv/data/backups
install -d -m 0755 /srv/data/postgres /srv/data/caddy /srv/data/caddy/data /srv/data/caddy/config
if [ -f /etc/gaja/aws-credentials ]; then
  install -m 0600 /etc/gaja/aws-credentials /srv/data/secrets/aws/credentials
  rm -f /etc/gaja/aws-credentials
fi
# Generated here and never leave the server: the database passwords and the session signing key.
for name in db-owner-password db-app-password session-secret; do
  if [ ! -s "/srv/data/secrets/$name" ]; then
    (umask 077; openssl rand -hex 32 > "/srv/data/secrets/$name")
  fi
done

log "Installing the server files from GitHub at $GAJA_GIT_REF"
mkdir -p /opt/gaja/bin /opt/gaja/caddy
curl -fsSL --retry 5 "$GAJA_RAW_BASE/$GAJA_GIT_REF/deploy/server/gaja" -o /opt/gaja/bin/gaja
chmod 0755 /opt/gaja/bin/gaja
ln -sf /opt/gaja/bin/gaja /usr/local/bin/gaja
gaja install-files "$GAJA_GIT_REF"
systemctl daemon-reload
systemctl enable --now gaja-update.timer gaja-backup.timer

log "Done. This server deploys the '$GAJA_CHANNEL' release as soon as CI publishes one (checked every minute)."
gaja update || log "First update did not complete; it is retried every minute. See: journalctl -u gaja-update"
