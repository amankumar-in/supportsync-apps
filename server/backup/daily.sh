#!/bin/bash
# Once a day: a full copy of the database to start a restore from, a copy of the files, a check that both can be read, and the removal of what is older than KEEP_DAYS.
. "$(dirname "$0")/lib.sh"
trap 'say "the daily backup FAILED"; report backup false "The daily backup stopped before its end."' ERR
c=$(db); [ -n "$c" ]; u=$(db_user "$c"); t=$(date -u +%Y%m%dT%H%M%SZ); new="$HOME_DIR/base/$t"
mkdir "$new.part"
docker run --rm --network "container:$c" --memory 192m -v "$new.part:/base" "$IMAGE" pg_basebackup -h 127.0.0.1 -U "$u" -D /base -Ft -z -X fetch --checkpoint=spread --max-rate=20M
# The copy carries a list of its files with their checksums.
gzip -t "$new.part/base.tar.gz"; [ -s "$new.part/backup_manifest" ]
docker inspect "$c" --format '{{.Config.Image}}' > "$new.part/image"; echo "$u" > "$new.part/user"; mv "$new.part" "$new"
# Files: one folder per day. What did not change since the day before is the same file on the disk and takes no room.
last=$(ls -1 "$HOME_DIR/files" | grep -v part | tail -1 || true); mkdir "$HOME_DIR/files/$t.part"
for v in $VOLUMES; do from=$(docker volume inspect "$v" --format '{{.Mountpoint}}'); link=(); [ -n "$last" ] && [ -d "$HOME_DIR/files/$last/$v" ] && link=(--link-dest="$HOME_DIR/files/$last/$v")
  rsync -a "${link[@]}" "$from/" "$HOME_DIR/files/$t.part/$v/"; done
mv "$HOME_DIR/files/$t.part" "$HOME_DIR/files/$t"
find "$HOME_DIR/journal" -type f -regextype posix-extended -regex '.*/[0-9A-F]{24}' -mmin +10 -exec gzip -6 {} +
# The journal has to be running and close behind.
behind=$(docker exec "$c" psql -U "$u" -d postgres -qAtc "select coalesce((select pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)::bigint / 1048576 from pg_replication_slots where slot_name = '$SLOT' and active), -1)")
[ "$behind" -ge 0 ] || { say "the journal is NOT running"; false; }
# Older days go, but always one copy older than KEEP_DAYS stays: a restore to the first of those days starts from it.
edge=$(date -u -d "$KEEP_DAYS days ago" +%Y%m%dT%H%M%SZ)
for kind in base files; do old=$(ls -1 "$HOME_DIR/$kind" | grep -v part | awk -v e="$edge" '$0 < e' | sed '$d'); for d in $old; do rm -rf -- "${HOME_DIR:?}/$kind/${d:?}"; done; done
first=$(ls -1 "$HOME_DIR/base" | grep -v part | head -1); need=$(tar -xOzf "$HOME_DIR/base/$first/base.tar.gz" backup_label | sed -nE 's/^START WAL LOCATION: .*file ([0-9A-F]{24}).*/\1/p')
[ ${#need} -eq 24 ] && for f in "$HOME_DIR"/journal/*; do n=$(basename "$f" | cut -c1-24); [[ $n =~ ^[0-9A-F]{24}$ ]] && [[ "$n" < "$need" ]] && rm -f -- "$f"; done || true
size=$(du -sh "$HOME_DIR" | cut -f1); say "daily backup $t done, $size in all, journal ${behind} MB behind"
report backup true "Database and files, $size kept, back to $first."
