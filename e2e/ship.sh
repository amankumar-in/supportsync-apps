#!/bin/bash
# Runs every check, then commits (message in $1, files already staged), pushes and deploys both apps. Stops at the first failure.
set -euo pipefail
cd "$(dirname "$0")/.."
(cd api && npx tsc --noEmit -p .)
(cd web && npx tsc --noEmit -p tsconfig.app.json && npx eslint src --quiet && node scripts/check-style.mjs)
out=$(cd api && TEST_REPORTS_DATABASE_URL=postgres://localhost:5432/supportsync_test_reports TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_main npx vitest run --no-file-parallelism 2>&1 || true)
if ! echo "$out" | grep -qE "Tests .* passed"; then echo "$out" | tail -15; echo "STOPPED: the tests did not run, nothing was committed or deployed"; exit 1; fi
echo "$out" | grep -E "Test Files|Tests " | head -3
if echo "$out" | grep -qE "FAIL| failed"; then echo "$out" | grep -E "FAIL|×" | head -10; echo "STOPPED: tests failed, nothing was committed or deployed"; exit 1; fi
git commit -q -m "$1

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
git push -q origin HEAD
set -a; . ./.env; . ~/.config/secrets.env; set +a
# The web server's settings travel with the release: which pages other websites may show inside themselves, what is cached (web/server/site.conf).
curl -sf -X PATCH -H "Authorization: Bearer $COOLIFY_API_TOKEN" -H "Content-Type: application/json" "$COOLIFY_URL/api/v1/applications/$COOLIFY_WEB_APP_UUID" \
  -d "{\"custom_nginx_configuration\":\"$(base64 < web/server/site.conf | tr -d '\n')\"}" >/dev/null || { echo "STOPPED: the web server's settings were not accepted, nothing was deployed"; exit 1; }
# A new version takes over only after it answers at its health address; until then, and when it never does, the running one stays. The old one has 40 seconds to finish (api/src/lib/leaving.ts).
healthy() { curl -sf -X PATCH -H "Authorization: Bearer $COOLIFY_API_TOKEN" -H "Content-Type: application/json" "$COOLIFY_URL/api/v1/applications/$1" \
  -d "{\"health_check_enabled\":true,\"health_check_path\":\"$2\",\"health_check_return_code\":200,\"health_check_interval\":5,\"health_check_timeout\":5,\"health_check_retries\":10,\"health_check_start_period\":$3,\"stop_grace_period\":40}" >/dev/null || { echo "STOPPED: the health check was not accepted, nothing was deployed"; exit 1; }; }
healthy "$COOLIFY_API_APP_UUID" /health 300; healthy "$COOLIFY_WEB_APP_UUID" /up 10
for u in $COOLIFY_API_APP_UUID $COOLIFY_WEB_APP_UUID; do curl -s -X POST -H "Authorization: Bearer $COOLIFY_API_TOKEN" "$COOLIFY_URL/api/v1/deploy?uuid=$u" >/dev/null; done
for i in $(seq 1 45); do sleep 20; s=""; for u in $COOLIFY_API_APP_UUID $COOLIFY_WEB_APP_UUID; do s="$s $(curl -s -H "Authorization: Bearer $COOLIFY_API_TOKEN" "$COOLIFY_URL/api/v1/deployments/applications/$u?take=1" | python3 -c "import sys,json; d=json.load(sys.stdin); d=d.get('deployments',d) if isinstance(d,dict) else d; x=d[0]; print(x.get('status'), (x.get('commit') or '')[:7])" 2>/dev/null || echo 'in_progress (no answer)')"; done; case "$s" in *in_progress*|*queued*) ;; *) echo "deployed:$s"; break;; esac; done
# Every release leaves about 1.5 GB of images behind, and a full disk stops the databases. Keep this app's last three releases.
if [ -n "${COOLIFY_SSH:-}" ]; then
  keep=$(git log -3 --format=%H | paste -sd'|' -)
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$COOLIFY_SSH" "for r in $COOLIFY_API_APP_UUID $COOLIFY_WEB_APP_UUID; do sudo -n docker images \$r --format '{{.Repository}}:{{.Tag}}' | grep -vE ':($keep)' | xargs -r sudo -n docker rmi >/dev/null 2>&1; done; df -h / | tail -1 | awk '{print \"server disk: \" \$4 \" free, \" \$5 \" used\"}'" || echo "Old images were not removed"
fi
