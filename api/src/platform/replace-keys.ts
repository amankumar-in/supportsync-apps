// After a key may have been seen: the agency gets a new one, everything it protects is sealed again with it, and the earlier keys are deleted. Run by src/scripts/replace-keys.ts;
// docs/setup/encryption-keys.md says when, in which order, and what else is replaced on that day. The yearly change needs none of this.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { queryAs } from '../db/client.js';
import { dropEarlierKeys, matchingKeyOf, nextKey, sealingKeyOf } from '../db/keyring.js';
import { ownerPool } from '../db/owner.js';
import { across, inAgency } from '../db/scope.js';
import { fileVersion, matchKeyWith, openFile, sealFile, sealValue, tokensIn } from '../db/tags.js';
import { idsBehindKeys, isKey, turnKeys } from '../modules/exchange/keys.js';
import { tableOf } from './ddl.js';
import { agencyFolders, filesOf, keepSealed } from './kept-files.js';
import { allObjects } from './registry.js';

const ask = <T>(text: string, params: unknown[] = []) => queryAs<T>('keys', text, params);
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
/** Under which name the sealed bytes of a table were sealed. A table that is missing here stops the work before a key is deleted. */
const NAMES: Record<string, (row: Record<string, string>) => string> = {
  agency_key: () => 'agency key', api_job: () => 'api job', api_webhook: () => 'webhook', exchange_secret: (r) => `connection:${r.connection_id}`, exchange_file_key: (r) => `file key:${r.connection_id}`, doc_thumb: (r) => `thumb:${r.sha256}`, audit_words: (r) => `words:${r.id}`,
};
export interface Column { table: string; column: string; kind: string }
/** What becomes of a stored value: the new one, or null when it stays. `text` gets the column as text, in JSON its whole text. */
export interface Change { text(c: Column, stored: string, tagged: boolean): string; bytes(c: Column, name: string, sealed: Buffer): Buffer | null }
/** Every column of an agency's tables that can hold something sealed. */
export const columnsThatHold = async (): Promise<Column[]> => (await ownerPool.query<Column>(`select c.table_name as table, c.column_name as column, c.udt_name as kind from information_schema.columns c join information_schema.columns a on a.table_schema = c.table_schema and a.table_name = c.table_name and a.column_name = 'agency_id'
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE' where c.table_schema = 'public' and c.udt_name in ('text', 'varchar', 'jsonb', '_text', 'bytea') and c.is_generated = 'NEVER' order by 1, 2`)).rows.filter((c) => c.table !== 'data_key');

export interface Replaced { values: number; files: number; matches: number }
export async function replaceKeys(agencyId: string, waits = 0): Promise<Replaced> {
  await nextKey(ask, agencyId, 'replaced', waits); if (waits) await new Promise((r) => { setTimeout(r, waits + 1000); });
  const { version } = sealingKeyOf(agencyId)!; const done: Replaced = { values: 0, files: 0, matches: 0 };
  const columns = await columnsThatHold();
  const again: Change = {
    text: (_c, stored) => tokensIn(stored, (words, of) => (of.agency === agencyId.toLowerCase() && of.version !== version ? sealValue(agencyId, words, of.kind) : null)),
    bytes: (_c, name, sealed) => (fileVersion(sealed) === version ? null : sealFile(agencyId, name, openFile(agencyId, name, sealed))),
  };
  const tables = [...new Set(columns.map((c) => c.table))]; const client = await ownerPool.connect();
  try {
    // Two rounds: what was saved with the earlier key while the first one ran is found by the second.
    for (let round = 0; round < 2; round++) for (const table of tables) done.values += await changeSealed(client, agencyId, table, columns.filter((c) => c.table === table), again);
    done.matches = await matchAgain(client, agencyId);
  } finally { client.release(); }
  done.files = await filesAgain(agencyId, version); await dropEarlierKeys(ask, agencyId); return done;
}

export async function changeSealed(client: pg.PoolClient, agencyId: string, table: string, columns: Column[], change: Change): Promise<number> {
  const inBytes = (c: Column) => c.kind === 'bytea' || (table === 'audit_words' && c.column === 'body');
  const holds = (c: Column) => (c.kind === 'bytea' ? `substring(${quote(c.column)} from 1 for 8) = 'SSSEALED'::bytea` : inBytes(c) ? `${quote(c.column)} like 'U1NTRUFMRU%'` : `${quote(c.column)}::text like '%{{sealed1:%'`);
  const tagged = columns.some((c) => c.column === 'sensitive_tags') ? `(coalesce(cardinality(sensitive_tags), 0) > 0)::text as tagged, ` : '';
  // Asked as bytes: words that are asked as text arrive open.
  const raw = (c: Column) => (c.kind === 'bytea' ? quote(c.column) : `convert_to(${c.kind === '_text' ? `to_jsonb(${quote(c.column)})::text` : `${quote(c.column)}::text`}, 'UTF8')`);
  const { rows } = await client.query<Record<string, Buffer | string | null>>(`select ctid::text as at, ${tagged}${['exchange_secret', 'exchange_file_key'].includes(table) ? 'connection_id::text, ' : table === 'doc_thumb' ? 'sha256, ' : table === 'audit_words' ? 'id, ' : ''}${columns.map((c, i) => `case when ${holds(c)} then ${raw(c)} end as c${i}`).join(', ')} from ${quote(table)} where agency_id = $1 and (${columns.map(holds).join(' or ')})`, [agencyId]);
  const work = rows.flatMap((r) => {
    const sets: Array<[Column, Buffer | string]> = [];
    for (const [i, c] of columns.entries()) {
      const was = r[`c${i}`] as Buffer | null; if (!was) continue;
      if (inBytes(c)) {
        const sealed = c.kind === 'bytea' ? was : Buffer.from(was.toString('utf8'), 'base64'); const name = NAMES[table] ?? (/^(visit|offline)_/.test(table) ? () => 'visit' : null); if (!name) throw new Error(`${table}.${c.column} holds sealed bytes that replace-keys.ts does not know. No key was deleted.`);
        const now = change.bytes(c, name(r as Record<string, string>), sealed); if (now) sets.push([c, c.kind === 'bytea' ? now : now.toString('base64')]);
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
/** Every agency, one after the other. */
export async function replaceAllKeys(waits: number, each: (id: string, done: Replaced) => void): Promise<void> { for (const a of await across('script', () => queryAs<{ id: string }>('script', `select id from agency order by created_at`))) each(a.id, await inAgency(a.id, () => replaceKeys(a.id, waits))); }
