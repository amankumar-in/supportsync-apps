#!/usr/bin/env bash
# A copy of the app on this computer with a fictional agency in it. docs/demo-copy.md
#   scripts/demo.sh            start it (fills the agency first when it is empty or was filled on an earlier day)
#   scripts/demo.sh --fresh    fill it again, then start
#   scripts/demo.sh --fill     fill only, start nothing
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
dir=${DEMO_DIR:-/var/tmp/supportsync-demo-$(id -u)}
api_port=${API_PORT:-4310}; web_port=${WEB_PORT:-5183}; pg_port=${PG_PORT:-5439}
fresh=; only_fill=
for a in "$@"; do case $a in --fresh) fresh=1 ;; --fill) only_fill=1 ;; *) echo "Unknown option $a" >&2; exit 1 ;; esac; done
mkdir -p "$dir"; chmod 711 "$dir"

[ -d "$root/api/node_modules" ] || (cd "$root/api" && npm ci --no-audit --no-fund)
[ -d "$root/web/node_modules" ] || (cd "$root/web" && npm ci --no-audit --no-fund)

# The database: one of our own, or the one in DEMO_DATABASE_URL (an account that may make tables and accounts).
own=; [ -z "${DEMO_DATABASE_URL:-}" ] && own=1
url=${DEMO_DATABASE_URL:-postgres://demo:demo@127.0.0.1:$pg_port/supportsync_demo}
if [ -z "${DEMO_DATABASE_URL:-}" ]; then
  bin=$(dirname "$(command -v pg_ctl || ls -d /usr/lib/postgresql/*/bin/pg_ctl /opt/homebrew/opt/postgresql*/bin/pg_ctl /usr/local/opt/postgresql*/bin/pg_ctl 2>/dev/null | tail -1)")
  [ -x "$bin/pg_ctl" ] || { echo "PostgreSQL 15 or newer is needed (or set DEMO_DATABASE_URL)." >&2; exit 1; }
  # PostgreSQL does not run as root, so there it runs as its own user.
  pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
  if [ ! -f "$dir/pg/PG_VERSION" ]; then
    mkdir -p "$dir/pg"; [ "$(id -u)" = 0 ] && chown postgres "$dir/pg"
    pg "$bin/initdb" -D "$dir/pg" -U demo --auth=trust -E UTF8 >/dev/null
  fi
  pg "$bin/pg_ctl" -D "$dir/pg" status >/dev/null || pg "$bin/pg_ctl" -D "$dir/pg" -l "$dir/pg/server.log" -o "-p $pg_port -c listen_addresses=127.0.0.1 -c unix_socket_directories=$dir/pg -c max_connections=200" -w start >/dev/null
  run_sql() { "$bin/psql" -h 127.0.0.1 -p "$pg_port" -U demo -d postgres -v ON_ERROR_STOP=1 -Atc "$1"; }
else
  run_sql() { psql "${DEMO_DATABASE_URL%/*}/postgres" -v ON_ERROR_STOP=1 -Atc "$1"; }
fi
db=${url##*/}; db=${db%%\?*}

export NODE_ENV=development DATABASE_URL=$url DEMO_DATABASE_URL=$url PORT=$api_port
export BETTER_AUTH_SECRET=local-demo-secret-0123456789-0123456789
export SENSITIVE_RECORDS_KEY=local-demo-records-key-0123456789-0123456789
export BETTER_AUTH_URL=http://localhost:$api_port WEB_ORIGINS=http://localhost:$web_port PUBLIC_WEB_URL=http://localhost:$web_port
export UPLOAD_DIR=$dir/uploads KEPT_DIR=$dir/kept
export PLATFORM_ADMIN_EMAIL=admin@harbor.example.test OPERATOR_TWO_STEP=off
# Nothing leaves this computer.
unset ZEPTOMAIL_TOKEN ZEPTOMAIL_API_URL MAIL_FROM MAIL_TEST_RECIPIENTS RESEND_API_KEY STEDI_API_KEY DEEPSEEK_API_KEY

today=$(TZ=America/Los_Angeles date +%F)
# A saved copy of a filled agency, restored in about a minute. It serves the code that filled it, for up to a week: its dates
# are those of the day it was filled, and --fresh fills it again around today.
copy=${DEMO_COPY:-}; [ -z "$copy" ] && [ -d /mnt/project-files/one-app ] && copy=/mnt/project-files/one-app/copy
version=$(cat "$root"/api/src/scripts/demo-agency.ts "$root"/api/src/scripts/demo/*.ts | cksum | cut -d' ' -f1)
stamp="$today $version"
oldest=$(node -e "console.log(new Date(Date.now() - 7 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }))")
# Whether what is written in a "filled-on" file (day, then the version of the filling code) is still good to use.
usable() { local had; had=$(cat "$1" 2>/dev/null) || return 1; [ "${had#* }" = "$version" ] && [[ ! "${had%% *}" < "$oldest" ]]; }
dump_tool() { if [ -n "$own" ]; then "$bin/$1" -h 127.0.0.1 -p "$pg_port" -U demo "${@:2}"; else "$1" "${@:2}"; fi; }
usable "$dir/filled-on" || need=1
if [ -n "$fresh${need:-}" ]; then
  rm -rf "$dir/filled-on" "$dir/uploads" "$dir/kept"; mkdir -p "$dir/uploads" "$dir/kept"
  run_sql "drop database if exists $db with (force)"; run_sql "create database $db"
  if [ -z "$fresh" ] && [ -n "$own" ] && [ -n "$copy" ] && usable "$copy/filled-on"; then
    stamp=$(cat "$copy/filled-on"); echo "Restoring the saved copy, filled for ${stamp%% *} ..."
    for role in "${db}_app" "${db}_app_system"; do run_sql "select 1 from pg_roles where rolname = '$role'" | grep -q 1 || run_sql "create role $role"; done
    dump_tool pg_restore -d "$db" --exit-on-error "$copy/database.dump"
    tar -C "$dir" -xzf "$copy/files.tar.gz"
  else
    echo "Filling the demonstration agency (about 10 minutes) ..."
    (cd "$root/api" && npx tsx src/scripts/demo-agency.ts)
    if [ -n "$own" ] && [ -n "$copy" ]; then
      mkdir -p "$copy"; rm -f "$copy/filled-on"
      dump_tool pg_dump -Fc -f "$dir/database.dump" "$db"; cp "$dir/database.dump" "$copy/database.dump"
      tar -C "$dir" -czf "$dir/files.tar.gz" uploads kept; cp "$dir/files.tar.gz" "$copy/files.tar.gz"
      echo "$stamp" > "$copy/filled-on"
    fi
  fi
  echo "$stamp" > "$dir/filled-on"
fi
[ -n "$only_fill" ] && exit 0

echo "Building the pages ..."
(cd "$root/web" && VITE_API_URL=http://localhost:$api_port npx vite build --logLevel error)
(cd "$root/api" && exec npx tsx src/index.ts > "$dir/api.log" 2>&1) & api=$!
(cd "$root/web" && exec npx vite preview --port "$web_port" --strictPort > "$dir/web.log" 2>&1) & web=$!
trap 'kill $api $web 2>/dev/null || true' EXIT INT TERM
for _ in $(seq 120); do curl -sf "http://localhost:$api_port/health" >/dev/null && break; kill -0 $api 2>/dev/null || { tail -30 "$dir/api.log"; exit 1; }; sleep 1; done
echo
echo "  App:       http://localhost:$web_port"
echo "  Sign in:   admin@harbor.example.test   (or supervisor, care_manager, intake, clinician, nurse, prescriber, billing, privacy, safety, director, grants, outreach, trainee, auditor)"
echo "  Password:  ${DEMO_PASSWORD:-Harbor-demo-lamp-2026}"
echo "  Logs:      $dir/api.log"
echo "Ctrl+C stops it."
wait
