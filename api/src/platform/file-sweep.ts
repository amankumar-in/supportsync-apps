// A file goes with its row. The database notes the file of every row that was changed or deleted (platform/file-columns.ts), and each minute those are removed from the file store.
// Once a day the store is compared with the database: a file that no row names any more is removed when it is older than a day, such as one whose save was taken back, or a picture that somebody
// took out of a form. A question that fails stops the round, and nothing is removed then.
import { statSync, unlinkSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../db/client.js';
import { keptPath, keptRoot, referencesIn, REFERENCE_SQL } from '../db/files.js';
import { NOBODY } from '../db/keyring.js';
import { onOneServer } from '../db/locks.js';
import { across, openTags } from '../db/scope.js';
import { openFile, tokensIn } from '../db/tags.js';
import { every, once } from '../lib/jobs.js';
import { columnsOf, fileTables } from './file-columns.js';
import { changeableColumns, nameOfSealed, quote, SEALED_WORDS } from './replace-keys.js';

const everything = <T>(run: () => Promise<T>): Promise<T> => across('jobs', () => openTags('keeping', run));
const take = (agencyId: string, id: string): boolean => { try { unlinkSync(keptPath(agencyId, id)); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return false; } };

/** Removes the files of rows that are gone. A row that was copied with its reference keeps the file. */
export const removeGoneFiles = (most = 500): Promise<number> => everything(async () => {
  const gone = await query<{ agency_id: string; file: string }>(`select agency_id::text as agency_id, file from file_gone order by at limit $1`, [most]); if (!gone.length) return 0;
  const ids = gone.map((g) => g.file); const kept = new Set<string>(); const here = new Set((await query<{ t: string }>(`select table_name::text as t from information_schema.tables where table_schema = 'public'`)).map((r) => r.t));
  for (const [table, c] of fileTables()) if (here.has(table)) for (const k of columnsOf(c)) for (const r of await query<{ id: string }>(`select split_part(${quote(k)}, ':', 5) as id from ${quote(table)} where ${quote(k)} like '{{sealed1:%' and split_part(${quote(k)}, ':', 5) = any($1)`, [ids])) kept.add(r.id);
  let n = 0; for (const g of gone) { if (!kept.has(g.file) && take(g.agency_id, g.file)) n += 1; await query(`delete from file_gone where agency_id = $1 and file = $2`, [g.agency_id, g.file]); }
  return n;
});

const DAY = 86_400_000;
interface Lying { agency: string; id: string }
async function lying(before: number, only?: string): Promise<Lying[]> {
  const out: Lying[] = []; const root = keptRoot(); const agencies = await readdir(root).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
  for (const agency of agencies) if (!only || agency === only) for (const e of await readdir(path.join(root, agency), { recursive: true, withFileTypes: true })) if (e.isFile()) {
    const file = path.join(e.parentPath, e.name); if ((statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > before) continue;
    // What a stop in the middle of writing left.
    if (e.name.endsWith('.tmp')) await rm(file, { force: true }); else if (/^[0-9a-f]{32}$/.test(e.name)) out.push({ agency, id: e.name });
  }
  return out;
}
/** Compares the store with the database. `agency` is for the deletion of its data: nothing is written for it any more, so no file is too young. */
export const sweepFiles = ({ agency: only, age = only ? 0 : DAY }: { agency?: string; age?: number } = {}): Promise<number> => everything(async () => {
  // Files have the time of the real clock, whatever day the product shows.
  const before = Date.now() - age; const old = await lying(before, only); if (!old.length) return 0; const named = new Set<string>(); const columns = await changeableColumns(query);
  for (const table of new Set(columns.map((c) => c.table))) {
    const texts = columns.filter((c) => c.table === table && c.type !== 'bytea').map((c) => `(${c.type === '_text' ? `to_jsonb(t.${quote(c.column)})::text` : `t.${quote(c.column)}::text`})`); if (!texts.length) continue;
    for (const r of await query<{ id: string }>(`select distinct f.found[1] as id from ${quote(table)} t cross join lateral (values ${texts.join(', ')}) v(words) cross join lateral regexp_matches(v.words, $1, 'g') f(found) where v.words like '%{{sealed1:%:f_:%'`, [REFERENCE_SQL])) named.add(r.id);
  }
  const open = old.filter((f) => !named.has(f.id)); if (!open.length) return 0; const there = new Set((await query<{ id: string }>(`select id::text as id from agency`)).map((a) => a.id));
  // A file can also be named inside a sealed value. Those are opened only for the agencies that have such a file, and for all of them where the file belongs to none.
  const look = open.some((f) => f.agency === NOBODY) ? [...there] : [...new Set(open.map((f) => f.agency))].filter((a) => there.has(a));
  for (const agency of look) for (const c of columns) if (c.agency) await inside(agency, c, (id) => named.add(id));
  let n = 0; for (const f of open) if (!named.has(f.id)) { const at = statSync(keptPath(f.agency, f.id), { throwIfNoEntry: false })?.mtimeMs; if (at !== undefined && at <= before && take(f.agency, f.id)) n += 1; }
  return n;
});
/** Every reference inside the sealed values of a column. */
async function inside(agency: string, c: { table: string; column: string; type: string }, name: (id: string) => void): Promise<void> {
  const col = quote(c.column); const names = (words: string) => { referencesIn(words, (r) => { name(r.id); return null; }); }; const words = c.table === 'audit_words' && c.column === 'body'; if (c.type === 'bytea' && !SEALED_WORDS.has(c.table)) return;
  const holds = c.type === 'bytea' ? `substring(${col} from 1 for 8) = 'SSSEALED'::bytea` : words ? `${col} like 'U1NTRUFMRU%'` : `${col}::text ~ '\\{\\{sealed1:[0-9a-f-]{36}:([0-9]{1,9}:)?[0-9a-f]{96}'`;
  const at = await query<{ at: string }>(`select ctid::text as at from ${quote(c.table)} where agency_id = $1 and ${holds}`, [agency]);
  for (let i = 0; i < at.length; i += 200) for (const r of await query<{ was: Buffer; id: string | null }>(`select ${c.type === 'bytea' ? col : `convert_to(${c.type === '_text' ? `to_jsonb(${col})::text` : `${col}::text`}, 'UTF8')`} as was, ${words ? 'id' : 'null::text as id'} from ${quote(c.table)} where ctid = any($1::tid[])`, [at.slice(i, i + 200).map((a) => a.at)])) {
    if (c.type === 'bytea' || words) names(openFile(agency, nameOfSealed(c.table, { id: r.id ?? '' }), words ? Buffer.from(r.was.toString('utf8'), 'base64') : r.was).toString('utf8'));
    else tokensIn(r.was.toString('utf8'), (text) => { names(text); return null; });
  }
}

/** Each minute what rows left behind, each day the whole store. */
export function startFileJobs(log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }): void {
  const gone = () => onOneServer('kept files', async () => { await removeGoneFiles(); }).catch((err: Error) => log.error({ err }, 'Files of deleted rows could not be removed'));
  const all = () => onOneServer('kept files', async () => { const n = await sweepFiles(); if (n) log.info({ files: n }, 'Files that no record names were removed'); }).catch((err: Error) => log.error({ err }, 'The file store could not be compared with the records'));
  every(gone, 60_000); once(all, 15 * 60_000); every(all, DAY);
}
