// After a key may have been seen: the agency gets a new one, everything it protects is sealed again with it, and the earlier keys are deleted. Run by src/scripts/replace-keys.ts;
// docs/setup/encryption-keys.md says when, in which order, and what else is replaced on that day. The yearly change needs none of this.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { queryAs } from '../db/client.js';
import { dropEarlierKeys, matchingKeyOf, nextKey, NOBODY, sealingKeyOf } from '../db/keyring.js';
import { ownerPool } from '../db/owner.js';
import { across, inAgency } from '../db/scope.js';
import { referencesIn, referenceTo } from '../db/files.js';
import { fileVersion, matchKeyWith, openFile, sealFile, sealWords, tokensIn } from '../db/tags.js';
import { idsBehindKeys, isKey, turnKeys } from '../modules/exchange/keys.js';
import { tableOf } from './ddl.js';
import { agencyFolders, filesOf, keepSealed } from './kept-files.js';
import { allObjects } from './registry.js';

const ask = <T>(text: string, params: unknown[] = []) => queryAs<T>('keys', text, params);
export const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
export type Row = Record<string, unknown>;
/** What a question answers as it is stored: words that are asked as text arrive open. */
export const stored = (v: unknown) => (v as Buffer).toString('utf8');

/** One change of rows. The rules of a table are about its words, and those stay as they are. */
export async function quietly(db: pg.PoolClient, table: string, run: () => Promise<void>): Promise<void> {
  await db.query('begin');
  try { await db.query(`alter table ${quote(table)} disable trigger user`); await run(); await db.query(`alter table ${quote(table)} enable trigger user`); await db.query('commit'); } catch (error) { await db.query('rollback'); throw error; }
}
/** The lines of the audit trail are chained as they are stored, so nothing is changed in one. New ones never hold a file (audit-words.ts). */
export const CHAINED = new Set(['audit_log']);
export interface Any { table: string; column: string; type: string; agency: boolean }
/** Every column that can hold a reference or something sealed, of every table. `ask` is the account it is for. */
export const changeableColumns = (ask: <T>(text: string) => Promise<T[]>): Promise<Any[]> => ask<Any>(`select c.relname::text as table, a.attname::text as column, t.typname::text as type, exists (select 1 from pg_attribute g where g.attrelid = c.oid and g.attname = 'agency_id' and not g.attisdropped) as agency
  from pg_class c join pg_attribute a on a.attrelid = c.oid join pg_type t on t.oid = a.atttypid where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and t.typname in ('text', 'varchar', 'jsonb', '_text', 'bytea') order by 1, 2`);
export const wordColumns = async (db: pg.PoolClient): Promise<Any[]> => (await changeableColumns(async <T>(text: string) => (await db.query(text)).rows as T[])).filter((c) => c.type !== 'bytea' && !CHAINED.has(c.table));
/** Changes the stored form of every value that `like` finds. */
export async function rewrite(db: pg.PoolClient, c: Any, like: string, change: (agencyId: string, was: string) => string): Promise<number> {
  const col = quote(c.column); const text = c.type === '_text' ? `to_jsonb(${col})::text` : `${col}::text`; let n = 0;
  const { rows: found } = await db.query<Row>(`select t.ctid::text as at, ${c.agency ? `coalesce(t.agency_id, '${NOBODY}')` : `'${NOBODY}'`}::text as of, convert_to(${text}, 'UTF8') as was from ${quote(c.table)} t where ${col} is not null and ${text} like $1`, [like]);
  const done = found.flatMap((r) => { const was = stored(r.was); const now = change(String(r.of), was); return now === was ? [] : [[String(r.at), now] as const]; }); if (!done.length) return 0;
  await quietly(db, c.table, async () => { for (const [at, now] of done) { await db.query(`update ${quote(c.table)} set ${col} = ${c.type === 'jsonb' ? '$2::jsonb' : c.type === '_text' ? '(select array_agg(x) from jsonb_array_elements_text($2::jsonb) x)' : '$2'} where ctid = $1::tid`, [at, now]); n += 1; } }); return n;
}
/** Under which name the sealed bytes of a table were sealed. A table that is missing here stops the work before a key is deleted. */
const NAMES: Record<string, (row: Record<string, string>) => string> = {
  agency_key: () => 'agency key', api_job: () => 'api job', api_webhook: () => 'webhook', exchange_secret: (r) => `connection:${r.connection_id}`, exchange_file_key: (r) => `file key:${r.connection_id}`, doc_thumb: (r) => `thumb:${r.sha256}`, audit_words: (r) => `words:${r.id}`,
};
/** Sealed bytes whose contents are words, in the visits, so that a reference may stand in them. The other ones are keys and secrets. */
export const SEALED_WORDS = new Set(['visit_chat', 'visit_scribe', 'visit_transcript', 'visit_caption', 'visit_dictation']);
export function nameOfSealed(table: string, row: Record<string, string>): string { const name = NAMES[table] ?? (/^(visit|offline)_/.test(table) ? () => 'visit' : null); if (!name) throw new Error(`${table} holds sealed bytes that replace-keys.ts does not know. No key was deleted.`); return name(row); }
export interface Column { table: string; column: string; kind: string }
/** What becomes of a stored value: the new one, or null when it stays. `text` gets the column as text, in JSON its whole text. */
export interface Change { text(c: Column, stored: string, tagged: boolean): string; bytes(c: Column, name: string, sealed: Buffer): Buffer | null }
/** Every column of an agency's tables that can hold something sealed. */
export const columnsThatHold = async (): Promise<Column[]> => (await changeableColumns(async <T>(text: string) => (await ownerPool.query(text)).rows as T[])).filter((c) => c.agency && c.table !== 'data_key').map((c) => ({ table: c.table, column: c.column, kind: c.type }));

export interface Replaced { values: number; files: number; matches: number }
export async function replaceKeys(agencyId: string, waits = 0): Promise<Replaced> {
  await nextKey(ask, agencyId, 'replaced', waits); if (waits) await new Promise((r) => { setTimeout(r, waits + 1000); });
  const { version } = sealingKeyOf(agencyId)!; const done: Replaced = { values: 0, files: 0, matches: 0 };
  // A reference to a file (db/files.ts) carries a mark made with the key, also inside a sealed value; the file itself is sealed again below.
  const refer = (stored: string) => referencesIn(stored, (r) => (r.agency === agencyId.toLowerCase() && r.version !== version ? referenceTo(agencyId, r.kind, r.id) : null));
  const columns = await columnsThatHold();
  const again: Change = {
    text: (_c, stored) => refer(tokensIn(stored, (words, of) => { const now = refer(words); return of.agency === agencyId.toLowerCase() && (of.version !== version || now !== words) ? sealWords(agencyId, now, of.kind) : null; })),
    bytes: (_c, name, sealed) => { const was = openFile(agencyId, name, sealed); const text = was.toString('utf8'); const now = refer(text); return fileVersion(sealed) === version && now === text ? null : sealFile(agencyId, name, now === text ? was : Buffer.from(now)); },
  };
  const tables = [...new Set(columns.map((c) => c.table))]; const client = await ownerPool.connect();
  try {
    // Two rounds: what was saved with the earlier key while the first one ran is found by the second.
    for (let round = 0; round < 2; round++) for (const table of tables) done.values += await changeSealed(client, agencyId, table, columns.filter((c) => c.table === table), again);
    // The agency's own row, and what else names one of its files without belonging to it.
    for (const c of await wordColumns(client)) if (!c.agency) done.values += await rewrite(client, c, `%{{sealed1:${agencyId.toLowerCase()}:%:f_:%`, (_of, was) => refer(was));
    done.matches = await matchAgain(client, agencyId);
  } finally { client.release(); }
  done.files = await filesAgain(agencyId, version); await dropEarlierKeys(ask, agencyId); return done;
}

const isWords = (c: Column) => c.table === 'audit_words' && c.column === 'body';
const holdsSealed = (c: Column) => (c.kind === 'bytea' ? `substring(${quote(c.column)} from 1 for 8) = 'SSSEALED'::bytea` : isWords(c) ? `(${quote(c.column)} like 'U1NTRUFMRU%' or ${quote(c.column)} like '{{sealed1:%')` : `${quote(c.column)}::text like '%{{sealed1:%'`);
/** `changeSealed` for all agencies: one question for each table says whose rows hold something sealed, and only those are looked at. */
export async function changeAllSealed(client: pg.PoolClient, change: (agencyId: string) => Change, failed?: (table: string, agencyId: string, error: unknown) => void): Promise<number> {
  const columns = await columnsThatHold(); let n = 0;
  for (const table of new Set(columns.map((c) => c.table))) if (!CHAINED.has(table)) {
    const own = columns.filter((c) => c.table === table); const { rows } = await client.query<{ id: string }>(`select distinct agency_id::text as id from ${quote(table)} where agency_id is not null and (${own.map(holdsSealed).join(' or ')})`);
    for (const { id } of rows) try { n += await changeSealed(client, id, table, own, change(id)); } catch (error) { if (!failed) throw error; failed(table, id, error); }
  }
  return n;
}
export async function changeSealed(client: pg.PoolClient, agencyId: string, table: string, columns: Column[], change: Change): Promise<number> {
  const words = isWords; const inBytes = (c: Column) => c.kind === 'bytea' || words(c); const holds = holdsSealed;
  const tagged = columns.some((c) => c.column === 'sensitive_tags') ? `(coalesce(cardinality(sensitive_tags), 0) > 0)::text as tagged, ` : '';
  // Asked as bytes: words that are asked as text arrive open.
  const raw = (c: Column) => (c.kind === 'bytea' ? quote(c.column) : `convert_to(${c.kind === '_text' ? `to_jsonb(${quote(c.column)})::text` : `${quote(c.column)}::text`}, 'UTF8')`);
  const { rows } = await client.query<Record<string, Buffer | string | null>>(`select ctid::text as at, ${tagged}${['exchange_secret', 'exchange_file_key'].includes(table) ? 'connection_id::text, ' : table === 'doc_thumb' ? 'sha256, ' : table === 'audit_words' ? 'id, ' : ''}${columns.map((c, i) => `case when ${holds(c)} then ${raw(c)} end as c${i}`).join(', ')} from ${quote(table)} where agency_id = $1 and (${columns.map(holds).join(' or ')})`, [agencyId]);
  const work = rows.flatMap((r) => {
    const sets: Array<[Column, Buffer | string]> = [];
    for (const [i, c] of columns.entries()) {
      const was = r[`c${i}`] as Buffer | null; if (!was) continue;
      if (inBytes(c) && !(words(c) && was.subarray(0, 2).toString() === '{{')) {
        const sealed = c.kind === 'bytea' ? was : Buffer.from(was.toString('utf8'), 'base64');
        const now = change.bytes(c, nameOfSealed(table, r as Record<string, string>), sealed); if (now) sets.push([c, c.kind === 'bytea' ? now : now.toString('base64')]);
      } else { const text = was.toString('utf8'); const now = change.text(c, text, r.tagged === 'true'); if (now !== text) sets.push([c, now]); }
    }
    return sets.length ? [{ at: r.at as string, sets }] : [];
  });
  if (!work.length) return 0; let n = 0;
  await client.query('begin');
  try {
    // The rules of a table (who may change what, what is sealed) are about its words, and those stay as they are.
    await client.query(`alter table ${quote(table)} disable trigger user`);
    for (const w of work) { await client.query(`update ${quote(table)} set ${w.sets.map(([c], i) => `${quote(c.column)} = ${c.kind === 'jsonb' ? `$${i + 2}::jsonb` : c.kind === '_text' ? `(select array_agg(x) from jsonb_array_elements_text($${i + 2}::jsonb) x)` : `$${i + 2}`}`).join(', ')} where ctid = $1::tid`, [w.at, ...w.sets.map(([, v]) => v)]); n += w.sets.length; }
    await client.query(`alter table ${quote(table)} enable trigger user`); await client.query('commit'); return n;
  } catch (error) { await client.query('rollback'); throw error; }
}

/** What finds equal values is made with the oldest key that is left, which is now the new one. */
async function matchAgain(client: pg.PoolClient, agencyId: string): Promise<number> {
  const { key } = sealingKeyOf(agencyId)!; let n = 0; const was = matchingKeyOf(agencyId)!; if (was.equals(key)) return 0;
  const asOwner = async <T>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as T[];
  const next = new Map([...await idsBehindKeys(asOwner, agencyId)].map((id) => [matchKeyWith(was, 'cin', id), matchKeyWith(key, 'cin', id)])); n += await turnKeys(asOwner, agencyId, (part) => (isKey(part) ? next.get(part) ?? null : null));
  for (const def of allObjects()) for (const f of def.fields) if (f.sealed === true) {
    const { rows } = await client.query<{ id: string; value: string }>(`select id, ${quote(f.key)} as value from ${tableOf(def)} where agency_id = $1 and ${quote(f.key)} is not null`, [agencyId]);
    for (const r of rows) { await client.query(`update ${tableOf(def)} set ${quote(`${f.key}__match`)} = $2 where id = $1`, [r.id, matchKeyWith(key, f.key, r.value)]); n += 1; }
  }
  return n;
}
/** The staging area of a migration names its files itself. */
export async function stagedFiles(agencyId: string): Promise<Array<{ file: string; name: string }>> {
  const all = await readdir(path.join(agencyFolders(agencyId)[0]!, 'staging'), { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
  return all.filter((e) => e.isFile()).map((e) => ({ file: path.join(e.parentPath, e.name), name: `staged:${e.name.replace(/\.sealed$/, '')}` }));
}
async function filesAgain(agencyId: string, version: number): Promise<number> {
  let n = 0; const due = (data: Buffer) => { const has = fileVersion(data); return has !== null && has !== version; };
  for await (const file of filesOf(agencyId)) { const data = await readFile(file); if (!due(data)) continue; await keepSealed(agencyId, file, openFile(agencyId, path.basename(file), data)); n += 1; }
  for (const { file, name } of await stagedFiles(agencyId)) { const data = await readFile(file); if (!due(data)) continue; await writeFile(file, sealFile(agencyId, name, openFile(agencyId, name, data)), { mode: 0o600 }); n += 1; }
  return n;
}
/** The key of what belongs to no agency: blank forms of health plans, the signatures and pictures that staff keep for themselves, certificates of deletion. */
export async function replaceSharedKey(waits = 0): Promise<Replaced> {
  await nextKey(ask, NOBODY, 'replaced', waits); if (waits) await new Promise((r) => { setTimeout(r, waits + 1000); });
  const { version } = sealingKeyOf(NOBODY)!; const done: Replaced = { values: 0, files: 0, matches: 0 }; const mark = `{{sealed1:${NOBODY}:`; const client = await ownerPool.connect();
  const refer = (text: string) => (text.includes(mark) ? referencesIn(text, (r) => (r.agency === NOBODY && r.version !== version ? referenceTo(NOBODY, r.kind, r.id) : null)) : text);
  // Inside a sealed value of an agency, too: what was written before it was known whose it is.
  const inside: Change = { text: (_c, was) => tokensIn(was, (words, of) => { const now = refer(words); return now === words ? null : sealWords(of.agency, now, of.kind); }), bytes: () => null };
  try {
    for (let round = 0; round < 2; round++) {
      for (const c of await wordColumns(client)) done.values += await rewrite(client, c, `%${mark}%`, (_of, was) => refer(was));
      done.values += await changeAllSealed(client, () => inside);
    }
  } finally { client.release(); }
  done.files = await filesAgain(NOBODY, version); await dropEarlierKeys(ask, NOBODY); return done;
}
/** Every agency, one after the other. */
export async function replaceAllKeys(waits: number, each: (id: string, done: Replaced) => void): Promise<void> { for (const a of await across('script', () => queryAs<{ id: string }>('script', `select id from agency order by created_at`))) each(a.id, await inAgency(a.id, () => replaceKeys(a.id, waits))); each('Shared files', await across('script', () => replaceSharedKey(waits))); }
