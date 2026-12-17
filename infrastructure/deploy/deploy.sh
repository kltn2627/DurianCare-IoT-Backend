#!/usr/bin/env bash
# Build and start (or update) the whole DurianCare backend on the VPS.
#   ./infrastructure/deploy/deploy.sh            pull the current branch, rebuild, restart changed services
#   ./infrastructure/deploy/deploy.sh --no-pull  use the checked-out code as is
# Checks the prerequisites first and stops with a clear message if one is missing.
set -euo pipefail
cd "$(dirname "$0")/.."            # infrastructure/
REPO_ROOT="$(cd .. && pwd)"
COMPOSE=(docker compose -p duriancare -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env)

fail() { echo "✖ $*" >&2; exit 1; }

echo "== Checks"
[ -f .env ] || fail ".env missing: cp deploy/env.production.example .env && ./deploy/generate-secrets.sh"
# Assignments only: the template's comments mention CHANGE_ME_ too.
grep -qE '^[A-Z0-9_]+=CHANGE_ME_' .env && fail ".env still has CHANGE_ME_ values: run ./deploy/generate-secrets.sh"
for key in API_DOMAIN WEB_DOMAIN ACME_EMAIL POSTGRES_PASSWORD MONGO_INITDB_ROOT_PASSWORD REDIS_PASSWORD JWT_SECRET INTERNAL_SERVICE_TOKEN; do
  grep -qE "^${key}=.+" .env || fail "$key is empty in .env"
done
[ "$(grep -E '^JWT_SECRET=' .env | cut -d= -f2- | tr -d '\r\n' | wc -c)" -ge 64 ] || fail "JWT_SECRET must have at least 64 characters"
for model in leaf_detector_best.pt mobilenetv2_classifier_high_acc.pth; do
  [ -s "$REPO_ROOT/duriancare-ai-service/models/$model" ] || fail "AI model missing: duriancare-ai-service/models/$model (copy it with scp, see docs/DEPLOY_VPS.md)"
done
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin not installed (run deploy/bootstrap-vps.sh)"
"${COMPOSE[@]}" config -q || fail "compose configuration is invalid"

if [ "${1:-}" != "--no-pull" ] && git -C "$REPO_ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  echo "== Pull $(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD)"
  git -C "$REPO_ROOT" pull --ff-only
fi

echo "== Build images (first run takes 15–30 minutes)"
# One image at a time: nine parallel Maven builds exhaust the RAM of an 8–12 GB server.
for service in $("${COMPOSE[@]}" config --format json | python3 -c 'import json,sys; print(*[n for n,s in json.load(sys.stdin)["services"].items() if s.get("build")])'); do
  echo "-- $service"
  "${COMPOSE[@]}" build --quiet "$service"
done

echo "== Start"
"${COMPOSE[@]}" up -d --remove-orphans
# git replaces the Caddyfile instead of editing it, so a running Caddy keeps the old one until it restarts.
if ! docker exec duriancare-caddy cat /etc/caddy/Caddyfile | cmp -s - deploy/Caddyfile; then
  "${COMPOSE[@]}" restart caddy
fi

echo "== Wait for the Gateway to be healthy (up to 10 minutes)"
for _ in $(seq 1 120); do
  status="$(docker inspect -f '{{.State.Health.Status}}' duriancare-gateway 2>/dev/null || true)"
  [ "$status" = "healthy" ] && break
  sleep 5
done
[ "$status" = "healthy" ] || { "${COMPOSE[@]}" ps; fail "Gateway did not become healthy; check: docker logs duriancare-gateway"; }

echo "== Status"
"${COMPOSE[@]}" ps --format 'table {{.Name}}\t{{.Status}}'
API_DOMAIN="$(grep -E '^API_DOMAIN=' .env | cut -d= -f2-)"
echo
echo "Public checks (DNS must already point here; the first HTTPS certificate takes ~1 minute):"
echo "  curl -fsS https://${API_DOMAIN}/actuator/health"
echo "  curl -fsS https://${API_DOMAIN}/iot/actuator/health"
echo "  openssl s_client -connect ${API_DOMAIN}:8883 -servername ${API_DOMAIN} -brief </dev/null   # MQTT over TLS"
docker image prune -f >/dev/null
