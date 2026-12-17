#!/usr/bin/env bash
# Turns on automatic deployment from GitHub Actions. Run once from the laptop (Git Bash):
#   ./infrastructure/deploy/setup-github-deploy.sh <VPS_IP>
# Creates a new SSH key that can only run ci-deploy.sh on the VPS, stores it as a GitHub Actions secret and
# deletes the local copy. Run it again to replace the key. Needs Python and a GitHub login saved in git.
set -euo pipefail
VPS_IP="${1:-}"
[ -n "$VPS_IP" ] || { sed -n '2,5p' "$0"; exit 1; }
VPS_USER="${VPS_USER:-root}"
VPS_KEY="${VPS_KEY:-$HOME/.ssh/duriancare_vps}"
export REPO="${REPO:-kltn2627/DurianCare-IoT-Backend}" VPS_IP VPS_USER
TARGET=/opt/duriancare
remote() { ssh -i "$VPS_KEY" -o IdentitiesOnly=yes -o BatchMode=yes "$VPS_USER@$VPS_IP" "$@"; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
GH_TOKEN="$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill | sed -n 's/^password=//p')"
[ -n "$GH_TOKEN" ] || { echo "No GitHub login saved in git" >&2; exit 1; }
export GH_TOKEN
python -m pip install -q --disable-pip-version-check --target "$tmp/py" pynacl

echo "== Key on the VPS"
remote "test -f $TARGET/infrastructure/deploy/ci-deploy.sh" || { echo "The VPS code is too old: ci-deploy.sh is missing" >&2; exit 1; }
ssh-keygen -q -t ed25519 -N "" -C duriancare-github-actions -f "$tmp/key"
printf 'command="bash %s/infrastructure/deploy/ci-deploy.sh",restrict %s\n' "$TARGET" "$(cat "$tmp/key.pub")" |
  remote 'set -e; umask 077; f=~/.ssh/authorized_keys; new="$(cat)"; { grep -v " duriancare-github-actions$" "$f" || true; echo "$new"; } > "$f.new"; mv "$f.new" "$f"'
# Host key read over the already trusted connection, so the workflow does not have to trust the first answer.
KNOWN_HOSTS="$VPS_IP $(remote 'cut -d" " -f1,2 /etc/ssh/ssh_host_ed25519_key.pub')"
API_DOMAIN="$(remote "grep -E '^API_DOMAIN=' $TARGET/infrastructure/.env | cut -d= -f2-" | tr -d '\r')"
export KNOWN_HOSTS API_DOMAIN

echo "== GitHub secrets and variables"
PYTHONPATH="$tmp/py" python - "$(cygpath -w "$tmp/key" 2>/dev/null || echo "$tmp/key")" <<'PY'
import base64, json, os, sys, urllib.error, urllib.request
from nacl.public import PublicKey, SealedBox

env = os.environ
base = f"https://api.github.com/repos/{env['REPO']}/actions/"

def call(method, path, body=None):
    request = urllib.request.Request(base + path, method=method, data=json.dumps(body).encode() if body else None,
                                     headers={"Authorization": "Bearer " + env["GH_TOKEN"], "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(request) as response:
        text = response.read()
        return json.loads(text) if text else {}

public = call("GET", "secrets/public-key")
box = SealedBox(PublicKey(base64.b64decode(public["key"])))
with open(sys.argv[1], newline="") as file:
    key = file.read()
for name, value in {"VPS_HOST": env["VPS_IP"], "VPS_USER": env["VPS_USER"], "VPS_SSH_KEY": key}.items():
    call("PUT", "secrets/" + name, {"encrypted_value": base64.b64encode(box.encrypt(value.encode())).decode(), "key_id": public["key_id"]})
    print("secret  ", name)
# DEPLOY_ENABLED last: nothing can start before the rest is in place.
for name, value in {"VPS_KNOWN_HOSTS": env["KNOWN_HOSTS"], "API_DOMAIN": env["API_DOMAIN"], "DEPLOY_ENABLED": "true"}.items():
    body = {"name": name, "value": value}
    try:
        call("PATCH", "variables/" + name, body)
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise
        call("POST", "variables", body)
    print("variable", name)
PY
echo "✔ Every push to main now deploys to $VPS_IP after CI passes"
