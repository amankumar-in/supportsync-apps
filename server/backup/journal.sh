#!/bin/bash
# Keeps every change of the database as it happens, so that a restore can stop at any minute. Runs all the time (supportsync-journal.service).
# It is one more reader of the database over its own connection: the database needs no restart and no new setting, and goes on when this stops.
. "$(dirname "$0")/lib.sh"
c=$(db); [ -n "$c" ] || { say "the database is not running"; exit 1; }
u=$(db_user "$c")
# The database keeps for this reader what it has not fetched yet. More than 2 GB of it is dropped, so that a stopped reader never fills the disk; the next daily copy starts again from there.
docker exec "$c" psql -U "$u" -d postgres -qAtc "alter system set max_slot_wal_keep_size = '2GB'" -c "select pg_reload_conf()" >/dev/null
# Stopped for so long that the database dropped its part: there is a gap, so a new full copy is made at once.
gap=$(docker exec "$c" psql -U "$u" -d postgres -qAtc "select count(*) from pg_replication_slots where slot_name = '$SLOT' and wal_status = 'lost'")
if [ "$gap" = 1 ]; then docker exec "$c" psql -U "$u" -d postgres -qAtc "select pg_drop_replication_slot('$SLOT')" >/dev/null; say "the journal has a gap; a new full copy follows"; (sleep 60; "$(dirname "$0")/daily.sh") & fi
docker rm -fv supportsync-journal >/dev/null 2>&1 || true
run() { docker run --rm --name supportsync-journal --network "container:$c" --memory 96m -v "$HOME_DIR/journal:/journal" "$IMAGE" pg_receivewal -h 127.0.0.1 -U "$u" --slot "$SLOT" -D /journal "$@"; }
run --create-slot --if-not-exists
say "reading the journal of the database"
# Ends when the connection ends (a restarted database has another network); the service starts it again.
# Written to the disk with every change (--synchronous). Never compressed here: a compressed part stays in memory until it is full, and a crash would lose hours of a quiet day. The daily run compresses the finished parts.
run --no-loop --synchronous
