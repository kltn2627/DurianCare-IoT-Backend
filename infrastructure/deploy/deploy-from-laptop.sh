#!/usr/bin/env bash
# Deploys the backend to a fresh Ubuntu VPS from the laptop (Git Bash), in one command:
#   ./infrastructure/deploy/deploy-from-laptop.sh <VPS_IP> [step ...]
# Steps, in order (default: all): key code bootstrap model env deploy verify backup
# Safe to run again: each step skips what is already done and never overwrites secrets that exist on the VPS.
# Environment: VPS_USER (root), VPS_PORT (22), BRANCH (main), VPS_KEY (~/.ssh/duriancare_vps).
# Secrets are sent over SSH through stdin and are never printed.
set -euo pipefail
cd "$(dirname "$0")/../.."         # repository root
VPS_IP="${1:-}"
[ -n "$VPS_IP" ] || { sed -n '2,8p' "$0"; exit 1; }
shift
STEPS=("$@"); [ "${#STEPS[@]}" -gt 0 ] || STEPS=(key code bootstrap model env deploy verify backup)
VPS_USER="${VPS_USER:-root}"
VPS_PORT="${VPS_PORT:-22}"
BRANCH="${BRANCH:-main}"
VPS_KEY="${VPS_KEY:-$HOME/.ssh/duriancare_vps}"
REPO_URL="${REPO_URL:-https://github.com/kltn2627/DurianCare-IoT-Backend.git}"
TARGET=/opt/duriancare
SSH_OPTS=(-i "$VPS_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -o ServerAliveInterval=30)

fail() { echo "✖ $*" >&2; exit 1; }
remote() { ssh "${SSH_OPTS[@]}" -p "$VPS_PORT" "$VPS_USER@$VPS_IP" "$@"; }

step_key() {
  if [ ! -f "$VPS_KEY" ]; then
    mkdir -p "$(dirname "$VPS_KEY")"
    ssh-keygen -q -t ed25519 -N "" -C duriancare-deploy -f "$VPS_KEY"
    echo "Created SSH key $VPS_KEY"
  fi
  if ! remote true; then
    echo "The VPS does not accept this key yet. Run once in PowerShell and type the VPS password when asked:"
    echo "  Get-Content \"$(cygpath -w "$VPS_KEY.pub" 2>/dev/null || echo "$VPS_KEY.pub")\" | ssh -p $VPS_PORT $VPS_USER@$VPS_IP \"mkdir -p ~/.ssh; tr -d '\\r' >> ~/.ssh/authorized_keys; chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys\""
    exit 2
  fi
  remote '. /etc/os-release; echo "$PRETTY_NAME | $(nproc) vCPU | $(free -h | awk "/Mem:/{print \$2}") RAM | $(df -h / | awk "NR==2{print \$4}") free"'
}

step_code() {
  remote "set -e
    command -v git >/dev/null || { apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git ca-certificates >/dev/null; }
    [ -d $TARGET/.git ] || git clone -q '$REPO_URL' $TARGET
    cd $TARGET; git fetch -q --prune origin; git checkout -q -B '$BRANCH' 'origin/$BRANCH'; git log --oneline -1"
}

step_bootstrap() { remote "DEBIAN_FRONTEND=noninteractive bash $TARGET/infrastructure/deploy/bootstrap-vps.sh"; }

# Only the YOLO model is missing from git (too large); the classifier is cloned with the code.
step_model() {
  local name=leaf_detector_best.pt file sum
  file="duriancare-ai-service/models/$name"
  [ -s "$file" ] || fail "Missing on this computer: $file"
  sum="$(sha256sum < "$file" | cut -d' ' -f1)"
  if [ "$(remote "cat $TARGET/$file 2>/dev/null | sha256sum | cut -d' ' -f1" || true)" = "$sum" ]; then echo "$name already on the VPS"; return; fi
  scp "${SSH_OPTS[@]}" -P "$VPS_PORT" "$file" "$VPS_USER@$VPS_IP:$TARGET/$file.part"
  remote "cd $TARGET && [ \"\$(sha256sum < $file.part | cut -d' ' -f1)\" = $sum ] && mv $file.part $file" || fail "$name was corrupted in transfer"
  echo "$name copied and verified"
}

# Random passwords are generated on the VPS; only the Gemini and SMTP values come from the local infrastructure/.env.
step_env() {
  remote "set -e; cd $TARGET/infrastructure; umask 077; [ -f .env ] || cp deploy/env.production.example .env; bash deploy/generate-secrets.sh >/dev/null"
  grep -E '^(GEMINI_API_KEY|SPRING_MAIL_(HOST|PORT|USERNAME|PASSWORD)|MAIL_FROM_(ADDRESS|NAME))=.+' infrastructure/.env | tr -d '\r' |
    remote "python3 $TARGET/infrastructure/deploy/merge_env.py $TARGET/infrastructure/.env"
}

# Runs detached on the VPS, so a dropped connection does not stop the build.
step_deploy() {
  remote "cd $TARGET/infrastructure; rm -f /var/log/duriancare-deploy.exit
    nohup bash -c './deploy/deploy.sh --no-pull > /var/log/duriancare-deploy.log 2>&1; echo \$? > /var/log/duriancare-deploy.exit' >/dev/null 2>&1 < /dev/null &"
  echo "Building on the VPS (15–30 minutes the first time). Log: /var/log/duriancare-deploy.log"
  local code=""
  until [ -n "$code" ]; do
    sleep 20
    code="$(remote 'cat /var/log/duriancare-deploy.exit 2>/dev/null' || true)"
  done
  remote 'tail -n 40 /var/log/duriancare-deploy.log'
  [ "$code" = 0 ] || fail "deploy.sh failed on the VPS (exit $code)"
}

step_verify() {
  local domain resolved
  domain="$(remote "grep -E '^API_DOMAIN=' $TARGET/infrastructure/.env | cut -d= -f2-" | tr -d '\r')"
  resolved="$(remote "getent ahostsv4 $domain | awk 'NR==1{print \$1}'" || true)"
  [ "$resolved" = "$VPS_IP" ] || fail "DNS: $domain -> '${resolved:-nothing}', expected $VPS_IP. Add the A record, wait a few minutes, then run: $0 $VPS_IP verify"
  for _ in $(seq 1 30); do curl -fsS -o /dev/null "https://$domain/actuator/health" 2>/dev/null && break; sleep 10; done
  curl -fsS "https://$domain/actuator/health" >/dev/null || fail "https://$domain is not healthy (docker logs duriancare-caddy)"
  echo "✔ Gateway  https://$domain"
  curl -fsS "https://$domain/iot/actuator/health" >/dev/null || fail "IoT service is not healthy"
  echo "✔ IoT      https://$domain/iot"
  for _ in $(seq 1 12); do
    if openssl s_client -connect "$domain:8883" -servername "$domain" -verify_hostname "$domain" -verify_return_error </dev/null >/dev/null 2>&1; then
      echo "✔ MQTT TLS $domain:8883"; return
    fi
    sleep 10
  done
  fail "MQTT over TLS on $domain:8883 is not reachable (docker logs duriancare-mqtt-tls)"
}

step_backup() {
  remote "line='30 2 * * * $TARGET/infrastructure/deploy/backup.sh >> /var/log/duriancare-backup.log 2>&1'
    { crontab -l 2>/dev/null | grep -vF deploy/backup.sh || true; echo \"\$line\"; } | crontab -"
  echo "Nightly backup at 02:30 -> /var/backups/duriancare"
}

for s in "${STEPS[@]}"; do
  declare -F "step_$s" >/dev/null || fail "Unknown step: $s"
  echo "== $s"
  "step_$s"
done
echo "== Done"
