#!/usr/bin/env bash
# Replaces every CHANGE_ME_* value in infrastructure/.env with a random secret. Safe to run again: values that
# were already replaced are left alone. Secrets are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=.env
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE: cp deploy/env.production.example .env first" >&2; exit 1; }

random_secret() {
  # URL/HOCON-safe characters only (secrets end up in URLs and in EMQX's HOCON config).
  # 192 characters before filtering, so 64 always remain (the auth service rejects a shorter JWT secret).
  openssl rand -base64 144 | tr -d '\n' | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"
}

count=0
tmp="$(mktemp)"
while IFS= read -r line || [ -n "$line" ]; do
  if [[ "$line" =~ ^([A-Z0-9_]+)=CHANGE_ME_[A-Z0-9_]*$ ]]; then
    key="${BASH_REMATCH[1]}"
    length=40
    [ "$key" = "JWT_SECRET" ] && length=64
    printf '%s=%s\n' "$key" "$(random_secret "$length")" >> "$tmp"
    count=$((count + 1))
  else
    printf '%s\n' "$line" >> "$tmp"
  fi
done < "$ENV_FILE"
mv "$tmp" "$ENV_FILE"
chmod 600 "$ENV_FILE"
echo "Generated $count secret(s) in $ENV_FILE (permissions 600)."
grep -q '^GEMINI_API_KEY=$' "$ENV_FILE" && echo "Reminder: GEMINI_API_KEY is still empty (AI chat and analysis need it)."
grep -q '^SPRING_MAIL_USERNAME=$' "$ENV_FILE" && echo "Reminder: SMTP is empty; set it or MAIL_ENABLED=false."
exit 0
