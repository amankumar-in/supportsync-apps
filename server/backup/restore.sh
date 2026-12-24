#!/bin/bash
# Brings the database of any minute back, in a container of its own beside the running one. Nothing that runs is touched, and nothing has to run: it works from the folder of backups alone.
#   restore.sh "2026-12-24 09:15:00+00" [name]   to that moment (without a time: to the last change kept)
# Afterwards the container <name> holds the database, and the folder <name>/files the files of that day. The time it took is written down.
. "$(dirname "$0")/lib.sh"
at=${1:-}; name=${2:-supportsync-restore}; work="$HOME_DIR/$name"; start=$(date +%s)
[ -z "$(docker ps -aq --filter "name=^${name}$")" ] && [ ! -e "$work" ] || { echo "$name exists already. Take another name, or remove the container and $work first."; exit 1; }
key=$([ -n "$at" ] && date -u -d "$at" +%Y%m%dT%H%M%SZ || echo 99999999T999999Z)
from=$(ls -1 "$HOME_DIR/base" | grep -v part | awk -v k="$key" '$0 <= k' | tail -1); [ -n "$from" ] || { echo "No copy is old enough for $at."; exit 1; }
mkdir -p "$work/data" "$work/journal"; tar -xzf "$HOME_DIR/base/$from/base.tar.gz" -C "$work/data"
# A copy of the journal, with the segment that is still being written under its final name.
for f in "$HOME_DIR"/journal/*; do n=$(basename "$f"); case $n in *.gz.partial) (gzip -dc "$f" 2>/dev/null || true) > "$work/journal/${n%.gz.partial}"; truncate -s 16M "$work/journal/${n%.gz.partial}";; *.partial) cp "$f" "$work/journal/${n%.partial}";; *.gz) gzip -dc "$f" > "$work/journal/${n%.gz}";; *) cp "$f" "$work/journal/$n";; esac; done
image=$(cat "$HOME_DIR/base/$from/image")
{ echo "restore_command = 'cp /journal/%f %p'"; echo "archive_mode = off"; echo "listen_addresses = 'localhost'"; echo "recovery_target_action = 'promote'"; [ -n "$at" ] && echo "recovery_target_time = '$at'"; } >> "$work/data/postgresql.auto.conf"
touch "$work/data/recovery.signal"
own=$(docker run --rm --entrypoint id "$image" -u postgres); chown -R "$own" "$work/data" "$work/journal"; chmod 700 "$work/data"
docker run -d --name "$name" --network none --memory "${RESTORE_MEMORY:-512m}" -v "$work/data:/var/lib/postgresql/data" -v "$work/journal:/journal" "$image" >/dev/null
u=$(cat "$HOME_DIR/base/$from/user")
for _ in $(seq 1 600); do [ "$(docker exec "$name" psql -U "$u" -d postgres -qAtc 'select pg_is_in_recovery()' 2>/dev/null || true)" = f ] && break
  [ "$(docker inspect "$name" --format '{{.State.Running}}')" = true ] || { docker logs --tail 15 "$name"; echo "The restore stopped."; exit 1; }; sleep 1; done
[ "$(docker exec "$name" psql -U "$u" -d postgres -qAtc 'select pg_is_in_recovery()')" = f ]
day=$(ls -1 "$HOME_DIR/files" | grep -v part | awk -v k="$key" '$0 <= k' | tail -1); [ -n "$day" ] && cp -a "$HOME_DIR/files/$day" "$work/files"
upto=$(docker logs "$name" 2>&1 | sed -nE 's/.*last completed transaction was at log time (.*)/\1/p' | tail -1); took=$(( $(date +%s) - start ))
say "restored from $from up to ${upto:-the copy itself} in ${took} s, container $name"; echo "$(date -u +%FT%TZ) asked ${at:-latest}, last change ${upto:-none}, ${took} s" >> "$HOME_DIR/drills.log"
