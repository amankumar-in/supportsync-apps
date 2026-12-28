// The one shared copy of each exclusion list, for every agency: loading a new file, switching to it in one step, and fetching the entries one person could be.
// Precedent: ProviderTrust, where the employer never loads a list. An agency only reads it (`read` in db/shared-tables.ts). A file that fails keeps the last good copy in use.
import { query } from '../../../db/client.js';
import { onOneServer } from '../../../db/locks.js';
import { across } from '../../../db/scope.js';
import { transaction } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { registerDdl } from '../../../platform/ddl.js';
import { keepFile } from '../../../platform/kept-files.js';
import { borrowBirthDates, byFullName, fullName, keysOf, keysToFind, LIMITS, listIsCurrent, ListProblem, makeList, openList, settleList, SOURCES, type FoundList, type ListFile, type ListRecord, type ListVersion, type Person, type Source } from './lists.js';

registerDdl(
  `create table if not exists exclusion_version (
     id uuid primary key default gen_random_uuid(), source text not null, state text not null default 'loading', file_name text not null default '', download_name text not null default '', source_date timestamptz, last_modified text,
     records int not null default 0, fingerprint text not null default '', loaded_at timestamptz not null, loaded_by text not null, automatic boolean not null default false, bytes text)`,
  `create unique index if not exists exclusion_version_current on exclusion_version (source) where state = 'current'`,
  `create table if not exists exclusion_record (id bigserial primary key, version_id uuid not null references exclusion_version(id) on delete cascade, name_key text not null, keys text[] not null, rec jsonb not null)`,
  `create index if not exists exclusion_record_keys on exclusion_record using gin (keys)`,
  `create index if not exists exclusion_record_name on exclusion_record (version_id, name_key)`,
);

export interface StoredVersion extends ListVersion { id: string; source: Source; automatic: boolean }
interface VersionRow { id: string; source: Source; state: string; file_name: string; download_name: string; source_date: Date; last_modified: string | null; records: number; fingerprint: string; loaded_at: Date; loaded_by: string; automatic: boolean }
const COLUMNS = 'id, source, state, file_name, download_name, source_date, last_modified, records, fingerprint, loaded_at, loaded_by, automatic';
const versionOf = (r: VersionRow): StoredVersion => ({ id: r.id, source: r.source, automatic: r.automatic, fileName: r.file_name, downloadName: r.download_name, sourceDate: new Date(r.source_date).toISOString(), lastModified: r.last_modified, importedAt: new Date(r.loaded_at).toISOString(), importedBy: r.loaded_by, fingerprint: r.fingerprint, records: Number(r.records) });

export async function currentVersions(): Promise<Partial<Record<Source, StoredVersion>>> {
  return Object.fromEntries((await query<VersionRow>(`select ${COLUMNS} from exclusion_version where state = 'current'`)).map((r) => [r.source, versionOf(r)]));
}
/** Whether a list can answer today, or what is wrong with our copy. */
export const listTrouble = (source: Source, v: StoredVersion | undefined): string | null => (!v ? 'Not loaded yet' : listIsCurrent(source, v.sourceDate, now()) ? null : 'Our copy is too old');

/** The lists as far as one person needs them. One question to the database, so that a list switched in the same moment is never seen by half. */
export async function listsFor(person: Person): Promise<Partial<Record<Source, FoundList>>> {
  const rows = await query<VersionRow & { found: ListRecord[] | null }>(
    `select ${COLUMNS}, (select jsonb_agg(r.rec order by r.id) from exclusion_record r where r.version_id = v.id and r.keys && $1::text[]) as found from exclusion_version v where v.state = 'current'`, [keysToFind(person)]);
  return Object.fromEntries(rows.map((r) => [r.source, makeList(r.source, r.found ?? [], versionOf(r))]));
}

const BATCH = 1000;
/** Lets the requests of people go first: a list has up to 170,000 entries. */
const breathe = () => new Promise<void>((done) => { setImmediate(done); });
/** Birth dates of the OIG list for entries of another list. */
async function lendBirthDates(records: ListRecord[]): Promise<void> {
  const names = [...new Set(records.filter((r) => r.last && r.first).map(fullName))]; if (!names.length) return;
  const known = await query<{ rec: ListRecord }>(`select r.rec from exclusion_record r join exclusion_version v on v.id = r.version_id where v.source = 'oig' and v.state = 'current' and r.name_key = any($1::text[])`, [names]);
  borrowBirthDates(records, byFullName(known.map((k) => k.rec)));
}
/** After a new OIG list, the other two take their birth dates again. */
async function lendAgain(): Promise<void> {
  let last = 0;
  for (;;) {
    const rows = await query<{ id: string; rec: ListRecord }>(`select r.id, r.rec from exclusion_record r join exclusion_version v on v.id = r.version_id where v.source <> 'oig' and v.state = 'current' and r.id > $1 order by r.id limit ${BATCH}`, [last]);
    if (!rows.length) return; last = Number(rows.at(-1)!.id);
    const before = rows.map((r) => r.rec.dob); await lendBirthDates(rows.map((r) => r.rec)); const changed = rows.filter((r, i) => r.rec.dob !== before[i]);
    if (changed.length) await query(`update exclusion_record r set rec = x.rec from (select (e->>'id')::bigint as id, e->'rec' as rec from jsonb_array_elements($1::jsonb) e) x where r.id = x.id`, [JSON.stringify(changed)]);
    await breathe();
  }
}

export interface LoadedBy { name: string; automatic: boolean }
/** Loads a file beside the copy in use and changes over once all of it is in. Throws ListProblem with a plain reason, and then nothing has changed. */
export async function takeList(source: Source, file: ListFile, by: LoadedBy): Promise<StoredVersion> {
  let made: StoredVersion | null = null;
  // Not tied to the agency or the request that brought it: the console and the job both write the shared copy.
  const free = await across('jobs', () => onOneServer('exclusion lists', async () => {
    const last = (await currentVersions())[source]; const read = openList(source, file);
    if (last && last.fingerprint === read.fingerprint) throw new ListProblem('This is the file that is already in use.');
    // What a stopped server left half loaded goes first.
    await query(`delete from exclusion_version where state = 'loading' and source = $1`, [source]);
    const [row] = await query<{ id: string }>(`insert into exclusion_version (source, loaded_at, loaded_by, automatic) values ($1,$2,$3,$4) returning id`, [source, now(), by.name, by.automatic]); const id = row!.id;
    try {
      let count = 0; let newest = ''; let batch: ListRecord[] = [];
      const put = async () => {
        if (!batch.length) return; if (source !== 'oig') await lendBirthDates(batch);
        await query(`insert into exclusion_record (version_id, name_key, keys, rec) select $1, e->>'n', array(select jsonb_array_elements_text(e->'k')), e->'r' from jsonb_array_elements($2::jsonb) e`, [id, JSON.stringify(batch.map((r) => ({ n: fullName(r), k: keysOf(r), r })))]);
        batch = []; await breathe();
      };
      for (const r of read.records) { count++; if (r.since && r.since > newest) newest = r.since; batch.push(r); if (batch.length >= BATCH) await put(); }
      await put();
      const v = settleList(source, file, { ...read, count, newest }, { importedBy: by.name, importedAt: now().toISOString(), lastCount: last?.records, lastDate: last?.sourceDate });
      if (!listIsCurrent(source, v.sourceDate, now())) throw new ListProblem(`This list is more than ${LIMITS.maxAgeDays[source]} days old. Download the newest one.`);
      const bytes = await keepFile(null, Buffer.from(file.bytes));
      await transaction(async (q) => {
        await q(`update exclusion_version set state = 'old' where source = $1 and state = 'current'`, [source]);
        await q(`update exclusion_version set state = 'current', file_name = $2, download_name = $3, source_date = $4, last_modified = $5, records = $6, fingerprint = $7, bytes = $8 where id = $1`, [id, v.fileName, v.downloadName, v.sourceDate, v.lastModified, v.records, v.fingerprint, bytes]);
      });
    } catch (error) { await query(`delete from exclusion_version where id = $1`, [id]); throw error; }
    // The proofs name the older copy, so its line stays. Its entries are not needed any more.
    await query(`delete from exclusion_record r using exclusion_version v where v.id = r.version_id and v.source = $1 and v.state = 'old'`, [source]);
    if (source === 'oig') await lendAgain();
    made = (await currentVersions())[source] ?? null;
  }));
  if (!free) throw new ListProblem('Another list is being loaded. Try again in a few minutes.');
  return made!;
}
export { SOURCES };
