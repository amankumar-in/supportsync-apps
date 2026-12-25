#!/usr/bin/env bash
# A copy of the app on this computer with a fictional agency in it. docs/demo-copy.md
#   scripts/demo.sh            start it with the saved, filled agency (fills one only when there is no saved copy)
#   scripts/demo.sh --fresh    fill it again around today, then start
#   scripts/demo.sh --fill     get the data ready only, start nothing
#   scripts/demo.sh --tidy     move the agency to an ordinary working day: plans approved, late work and claims moved on
#   scripts/demo.sh --save     also put this computer's data in the saved copy, keeping the one it replaces
# Without --save nothing is ever written to the saved copy.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
dir=${DEMO_DIR:-/var/tmp/supportsync-demo-$(id -u)}
api_port=${API_PORT:-4310}; web_port=${WEB_PORT:-5183}; pg_port=${PG_PORT:-5439}
fresh=; only_fill=; save=; tidy=
for a in "$@"; do case $a in --fresh) fresh=1 ;; --fill) only_fill=1 ;; --save) save=1 ;; --tidy) tidy=1 ;; *) echo "Unknown option $a" >&2; exit 1 ;; esac; done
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
# A saved copy of a filled agency, restored in about a minute. It is loaded whenever there is one, also after the filling code
# changed or days went by: its dates are those of the day it was filled. Only --fresh fills again, around today.
copy=${DEMO_COPY:-}; [ -z "$copy" ] && [ -d /mnt/project-files/one-app ] && copy=/mnt/project-files/one-app/demo-copy
# Only a copy that matches its checksums is loaded. When it does not, the newest kept one that does is loaded instead.
intact() { [ -f "$1/SHA256" ] && [ -f "$1/filled-on" ] && (cd "$1" && sha256sum --status -c SHA256 2>/dev/null); }
from=$copy
if [ -n "$copy" ] && [ -d "$copy" ] && ! intact "$copy"; then
  from=
  for kept in $(ls -1d "$copy"-kept/*/ 2>/dev/null | sort -r); do if intact "${kept%/}"; then from=${kept%/}; break; fi; done
  echo "The saved copy in $copy does not match its checksums. ${from:+Loading $from instead.}" >&2
  [ -n "$from" ] || { [ -n "$fresh" ] || { echo "No kept copy is intact either. Use --fresh to fill again." >&2; exit 1; }; }
fi
version=$(cat "$root"/api/src/scripts/demo-agency.ts "$root"/api/src/scripts/demo/*.ts | cksum | cut -d' ' -f1)
stamp="$today $version"
saved=; [ -z "$fresh" ] && [ -n "$own" ] && [ -n "$copy" ] && saved=$(cat "$from/filled-on" 2>/dev/null || true)
dump_tool() { if [ -n "$own" ]; then "$bin/$1" -h 127.0.0.1 -p "$pg_port" -U demo "${@:2}"; else "$1" "${@:2}"; fi; }
had=$(cat "$dir/filled-on" 2>/dev/null || true)
if [ -n "$save" ]; then
  [ -n "$own" ] && [ -n "$copy" ] || { echo "--save needs this script's own database and a folder for the copy (DEMO_COPY)." >&2; exit 1; }
  [ -z "$had" ] || saved= # what is here is what gets saved, so it is not loaded over
fi
if [ -z "$had" ] || { [ -n "$saved" ] && [ "$saved" != "$had" ]; }; then need=1; fi
if [ -n "$fresh${need:-}" ]; then
  rm -rf "$dir/filled-on" "$dir/uploads" "$dir/kept"; mkdir -p "$dir/uploads" "$dir/kept"
  run_sql "drop database if exists $db with (force)"; run_sql "create database $db"
  if [ -n "$saved" ]; then
    stamp=$saved; echo "Restoring the saved copy, filled for ${stamp%% *} ..."
    for role in "${db}_app" "${db}_app_system"; do run_sql "select 1 from pg_roles where rolname = '$role'" | grep -q 1 || run_sql "create role $role"; done
    dump_tool pg_restore -d "$db" --exit-on-error "$from/database.dump"
    tar -C "$dir" -xzf "$from/files.tar.gz"
  else
    echo "Filling the demonstration agency (about 10 minutes) ..."
    (cd "$root/api" && npx tsx src/scripts/demo-agency.ts)
  fi
  echo "$stamp" > "$dir/filled-on"
fi
if [ -n "$tidy" ]; then (cd "$root/api" && DEMO_TIDY=1 npx tsx src/scripts/demo-agency.ts); fi
if [ -n "$save" ]; then
  now=$(date -u +%FT%H%M%SZ)
  # A new stamp, so that other computers load this copy although the filling code and day may be the same.
  stamp="$(cut -d' ' -f1,2 "$dir/filled-on") $now"
  dump_tool pg_dump -Fc -f "$dir/database.dump" "$db"
  tar -C "$dir" -czf "$dir/files.tar.gz" uploads kept
  mkdir -p "$copy"
  if [ -f "$copy/database.dump" ]; then
    old=$copy/replaced-$now; mkdir "$old"
    for f in filled-on database.dump files.tar.gz saved-by SHA256; do [ ! -e "$copy/$f" ] || mv "$copy/$f" "$old/"; done
    echo "The copy that was there is in $old"
  fi
  cp "$dir/database.dump" "$dir/files.tar.gz" "$copy/"
  echo "branch $(git -C "$root" rev-parse --abbrev-ref HEAD), commit $(git -C "$root" rev-parse --short HEAD), saved $now" > "$copy/saved-by"
  echo "$stamp" > "$copy/filled-on"; echo "$stamp" > "$dir/filled-on"
  (cd "$copy" && sha256sum database.dump files.tar.gz filled-on > SHA256)
  mkdir -p "$copy-kept/$now" && cp "$copy"/{database.dump,files.tar.gz,filled-on,saved-by,SHA256} "$copy-kept/$now/"
  echo "Saved to $copy"
fi
[ -n "$only_fill" ] && exit 0

for port in "$api_port" "$web_port"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "Port $port is taken, probably by another copy. Stop that one, or set API_PORT and WEB_PORT." >&2; exit 1; fi
done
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
echo "Ctrl+C stops it. The database keeps running."
wait
