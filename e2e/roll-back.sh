#!/bin/bash
# Puts an earlier release back in one step: ./e2e/roll-back.sh <commit of that release>. The host still has the images of the last three releases, so nothing is built.
# The database is not taken back: every release leaves it readable for the one before. The exception is a version from before December 24, 2026: docs/setup/encryption-keys.md, "Going back to an earlier version".
set -euo pipefail
cd "$(dirname "$0")/.."
to=$(git rev-parse --verify "${1:?Say the commit of the release to put back}^{commit}")
set -a; . ./.env; . ~/.config/secrets.env; set +a
for u in $COOLIFY_API_APP_UUID $COOLIFY_WEB_APP_UUID; do
  curl -sf -X PATCH -H "Authorization: Bearer $COOLIFY_API_TOKEN" -H "Content-Type: application/json" "$COOLIFY_URL/api/v1/applications/$u" -d "{\"git_commit_sha\":\"$to\"}" >/dev/null || { echo "STOPPED: the host did not accept the commit"; exit 1; }
  curl -sf -X POST -H "Authorization: Bearer $COOLIFY_API_TOKEN" "$COOLIFY_URL/api/v1/deploy?uuid=$u" >/dev/null
done
echo "Going back to ${to:0:9}. The running version stays until the earlier one is healthy. Before the next release set git_commit_sha to HEAD again."
