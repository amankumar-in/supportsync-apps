# Shared by the backup scripts. The settings stand in /etc/supportsync/backup.env, or in the file named by BACKUP_ENV:
#   DB        name of the database container (the start of it is enough)
#   VOLUMES   names of the volumes with files, separated by spaces
#   HOME_DIR  where the backups are kept
#   KEEP_DAYS how far back a restore must be possible (35)
#   IMAGE     the database's own image, so that the tools have its version
#   REPORT_URL and REPORT_TOKEN  where each run is reported (POST /api/public/ops/backup); without them nothing is sent
set -euo pipefail; umask 077
set -a; . "${BACKUP_ENV:-/etc/supportsync/backup.env}"; set +a
: "${DB:?}" "${VOLUMES:?}" "${HOME_DIR:?}"; KEEP_DAYS=${KEEP_DAYS:-35}; IMAGE=${IMAGE:-postgres:17-alpine}; SLOT=${SLOT:-supportsync_journal}
mkdir -p "$HOME_DIR/journal" "$HOME_DIR/base" "$HOME_DIR/files"
db() { docker ps -q --filter "name=^${DB}" | head -1; }
db_user() { docker exec "$1" printenv POSTGRES_USER; }
say() { echo "$(date -u +%H:%M:%SZ) $*"; logger -t supportsync-backup "$*" 2>/dev/null || true; }
# The report never holds a name or a value, only sizes and times.
report() { [ -n "${REPORT_URL:-}" ] && [ -n "${REPORT_TOKEN:-}" ] || return 0
  printf '{"kind":"%s","ok":%s,"detail":"%s"}' "$1" "$2" "${3//\"/}" | curl -sf -m 20 -H "x-backup-token: $REPORT_TOKEN" -H 'content-type: application/json' -H 'user-agent: supportsync-backup' -d @- "$REPORT_URL" >/dev/null || say "the report was not accepted"; }
