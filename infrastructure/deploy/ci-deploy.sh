#!/usr/bin/env bash
# Forced command of the GitHub Actions deploy key (see setup-github-deploy.sh). The key cannot open a shell:
# whatever it asks for, only this script runs, and it only accepts a commit that is already on origin/main.
set -euo pipefail
main() {
  local sha="${SSH_ORIGINAL_COMMAND:-}" log=/var/log/duriancare-ci-deploy.log pid code=0
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full commit SHA" >&2; exit 1; }
  cd "$(dirname "$0")/../.."
  exec 9>/var/lock/duriancare-deploy.lock
  flock -n 9 || { echo "Another deploy is still running" >&2; exit 1; }
  git fetch -q --prune origin
  git merge-base --is-ancestor "$sha" origin/main 2>/dev/null || { echo "$sha is not on origin/main" >&2; exit 1; }
  # Same state as deploy-from-laptop.sh leaves: local main at the deployed commit. Fails on local edits.
  git checkout -q -B main "$sha"
  git log --oneline -1
  # Output goes to a file so a dropped connection does not kill the deploy half-way.
  nohup ./infrastructure/deploy/deploy.sh --no-pull > "$log" 2>&1 < /dev/null &
  pid=$!
  tail -n +1 --pid="$pid" -f "$log" 9>&- || true
  wait "$pid" || code=$?
  exit "$code"
}
main "$@"
