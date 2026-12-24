# Sent to the server by server/release.py. The database and the files, then a restore beside the original with equal counts. Ends with "BACKUP OK …" or with an error.
umask 077; t=$(date -u +%Y%m%dt%H%M%Sz); d=@KEPT@/$t; mkdir -p "$d"; r=ss-release-check
c=$(docker ps -q --filter "name=^@DB@" | head -1); a=$(docker ps -q --filter "name=^@APP@-" | head -1); [ -n "$c" ] && [ -n "$a" ] || { echo "the database or the server is not running"; exit 1; }
free=$(df --output=avail -m @KEPT@ | tail -1); [ "$free" -ge 4000 ] || { echo "only $free MB left on the disk"; exit 1; }
m=$(docker volume inspect @APP@-uploads --format '{{.Mountpoint}}')
docker exec "$c" sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "${POSTGRES_DB:-postgres}"' > "$d/db.dump"
tar -C "$m" -czf "$d/uploads.tgz" .; docker inspect "$a" --format '{{.Config.Image}}' > "$d/version"
trap 'docker rm -fv $r >/dev/null 2>&1 || true' EXIT
docker rm -fv $r >/dev/null 2>&1 || true; docker run -d --name $r --network none --memory 700m -e POSTGRES_USER=check -e POSTGRES_PASSWORD=local-only "$(docker inspect "$c" --format '{{.Config.Image}}')" >/dev/null
for _ in $(seq 1 40); do docker exec $r psql -h 127.0.0.1 -U check -qAtc 'select 1' >/dev/null 2>&1 && break; sleep 1; done
# Only the rules for the two database accounts, which do not exist here, may be missing.
docker exec -i $r pg_restore -U check -d check --no-owner --no-privileges < "$d/db.dump" > "$d/restore.log" 2>&1 || true
if grep 'error:' "$d/restore.log" | grep -vE 'role "[a-z_]+" does not exist|errors ignored' | grep -q .; then echo "the restore has errors, see $d/restore.log"; exit 1; fi
q="select string_agg(t || '=' || n, ' ' order by t) from (select relname as t, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I', relname), false, true, '')))[1]::text::int as n from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname like 'o\_%' or relname in ('agency', 'membership', 'user', 'account', 'doc_blob', 'msg_message'))) x"
here=$(docker exec $r psql -U check -d check -qAtc "$q")
there=$(docker exec "$c" sh -c 'psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-postgres}" -qAtc "$1"' _ "$q")
# People go on working while this runs: what is in the backup may be a little less than what is there now, never nothing.
python3 - "$here" "$there" <<'P'
import sys
a, b = (dict((k, int(v)) for k, v in (x.split('=') for x in s.split())) for s in sys.argv[1:3])
bad = [f'{k}: {a.get(k)} of {n}' for k, n in b.items() if k not in a or a[k] > n + 50 or n - a[k] > max(20, n // 50)]
if len(b) < 50 or bad: print('counts differ:', '; '.join(bad[:5]) or 'too few tables'); sys.exit(1)
P
files=$(find "$m" -type f | wc -l); kept=$(tar -tzf "$d/uploads.tgz" | grep -vc '/$'); [ $((files - kept)) -le 20 ] && [ "$kept" -gt 0 ] || { echo "files: $kept of $files"; exit 1; }
echo "BACKUP OK $d: $(echo "$here" | wc -w) tables and $kept files, restored and counted"
