#!/usr/bin/env bash
# One-time preparation of a fresh Ubuntu 22.04/24.04 VPS. Run as root (or with sudo):
#   curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/<branch>/infrastructure/deploy/bootstrap-vps.sh | sudo bash
# or after cloning:  sudo bash infrastructure/deploy/bootstrap-vps.sh
# Installs Docker Engine + Compose, opens only SSH/HTTP/HTTPS/MQTT-TLS, adds swap, rotates container logs, and sets the
# kernel limit Elasticsearch needs. Idempotent.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }

echo "== Packages"
apt-get update -y
apt-get install -y ca-certificates curl git ufw openssl python3 cron

echo "== Docker Engine + Compose plugin"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

echo "== Container log rotation"
mkdir -p /etc/docker
if [ ! -f /etc/docker/daemon.json ]; then
  cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "3" }
}
JSON
  systemctl restart docker
fi

echo "== Swap (4 GB) for an 8 GB VPS"
if ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
sysctl -w vm.swappiness=10 >/dev/null
grep -q '^vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf

echo "== Elasticsearch kernel limit"
sysctl -w vm.max_map_count=262144 >/dev/null
grep -q '^vm.max_map_count' /etc/sysctl.conf || echo 'vm.max_map_count=262144' >> /etc/sysctl.conf

echo "== Firewall: SSH, HTTP, HTTPS, MQTT over TLS only"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw allow 8883/tcp
ufw --force enable
# Docker publishes ports outside ufw; the production override publishes only 80/443 (Caddy) and 8883 (mqtt-tls).

echo "== Done. Docker: $(docker --version) | Compose: $(docker compose version --short)"
echo "Next: clone the repository, copy the AI models, then run infrastructure/deploy/deploy.sh (see docs/DEPLOY_VPS.md)."
