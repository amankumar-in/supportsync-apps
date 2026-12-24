// After a key may have been seen: the agency gets a new one, everything it protects is sealed again with it, and the earlier keys are deleted. Run by src/scripts/replace-keys.ts;
// docs/setup/encryption-keys.md says when, in which order, and what else is replaced on that day. The yearly change needs none of this.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { queryAs } from '../db/client.js';
import { dropEarlierKeys, matchingKeyOf, nextKey, sealingKeyOf } from '../db/keyring.js';
import { ownerPool } from '../db/owner.js';
import { across, inAgency } from '../db/scope.js';
import { fileVersion, matchKeyWith, openFile, sealFile, sealValue, tokensIn } from '../db/tags.js';
import { tableOf } from './ddl.js';
import { agencyFolders, filesOf, keepSealed } from './kept-files.js';
import { allObjects } from './registry.js';

const ask = <T>(text: string, params: unknown[] = []) => queryAs<T>('keys', text, params);
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
/** Under which name the sealed bytes of a table were sealed. A table that is missing here stops the work before a key is deleted. */
const NAMES: Record<string, (row: Record<string, string>) => string> = {
  agency_key: () => 'agency key', api_job: () => 'api job', api_webhook: () => 'webhook', exchange_secret: (r) => `connection:${r.connection_id}`, exchange_file_key: (r) => `file key:${r.connection_id}`, doc_thumb: (r) => `thumb:${r.sha256}`, audit_words: (r) => `words:${r.id}`,
};
interface Column { table: string; column: string; kind: string }

export interface Replaced { values: number; files: number; matches: number }
export async function replaceKeys(agencyId: string, waits = 0): Promise<Replaced> {
  await nextKey(ask, agencyId, 'replaced', waits); if (waits) await new Promise((r) => { setTimeout(r, waits + 1000); });
  const { version } = sealingKeyOf(agencyId)!; const done: Replaced = { values: 0, files: 0, matches: 0 };
  const columns = (await ownerPool.query<Column>(`select c.table_name as table, c.column_name as column, c.udt_name as kind from information_schema.columns c join information_schema.columns a on a.table_schema = c.table_schema and a.table_name = c.table_name and a.column_name = 'agency_id'
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE' where c.table_schema = 'public' and c.udt_name in ('text', 'varchar', 'jsonb', '_text', 'bytea') and c.is_generated = 'NEVER' order by 1, 2`)).rows.filter((c) => c.table !== 'data_key');
  const tables = [...new Set(columns.map((c) => c.table))]; const client = await ownerPool.connect();
  try {
    // Two rounds: what was saved with the earlier key while the first one ran is found by the second.
    for (let round = 0; round < 2; round++) for (const table of tables) done.values += await sealAgain(client, agencyId, version, table, columns.filter((c) => c.table === table));
    done.matches = await matchAgain(client, agencyId);
  } finally { client.release(); }
  done.files = await filesAgain(agencyId, version); await dropEarlierKeys(ask, agencyId); return done;
}

async function sealAgain(client: pg.PoolClient, agencyId: string, version: number, table: string, columns: Column[]): Promise<number> {
  const inBytes = (c: Column) => c.kind === 'bytea' || (table === 'audit_words' && c.column === 'body');
  const holds = (c: Column) => (c.kind === 'bytea' ? `substring(${quote(c.column)} from 1 for 8) = 'SSSEALED'::bytea` : inBytes(c) ? `${quote(c.column)} like 'U1NTRUFMRU%'` : `${quote(c.column)}::text like '%{{sealed1:%'`);
  // Asked as bytes: words that are asked as text arrive open.
  const raw = (c: Column) => (c.kind === 'bytea' ? quote(c.column) : `convert_to(${c.kind === '_text' ? `to_jsonb(${quote(c.column)})::text` : `${quote(c.column)}::text`}, 'UTF8')`);
  const { rows } = await client.query<Record<string, Buffer | string | null>>(`select ctid::text as at, ${['exchange_secret', 'exchange_file_key'].includes(table) ? 'connection_id::text, ' : table === 'doc_thumb' ? 'sha256, ' : table === 'audit_words' ? 'id, ' : ''}${columns.map((c, i) => `case when ${holds(c)} then ${raw(c)} end as c${i}`).join(', ')} from ${quote(table)} where agency_id = $1 and (${columns.map(holds).join(' or ')})`, [agencyId]);
  const work = rows.flatMap((r) => {
    const sets: Array<[Column, Buffer | string]> = [];
    for (const [i, c] of columns.entries()) {
      const was = r[`c${i}`] as Buffer | null; if (!was) continue;
      if (inBytes(c)) {
        const sealed = c.kind === 'bytea' ? was : Buffer.from(was.toString('utf8'), 'base64'); if (fileVersion(sealed) === version) continue; const name = NAMES[table] ?? (/^(visit|offline)_/.test(table) ? () => 'visit' : null); if (!name) throw new Error(`${table}.${c.column} holds sealed bytes that replace-keys.ts does not know. No key was deleted.`);
        const again = sealFile(agencyId, name(r as Record<string, string>), openFile(agencyId, name(r as Record<string, string>), sealed)); sets.push([c, c.kind === 'bytea' ? again : again.toString('base64')]);
      } else { const text = was.toString('utf8'); const again = tokensIn(text, (words, of) => (of.agency === agencyId.toLowerCase() && of.version !== version ? sealValue(agencyId, words, of.kind) : null)); if (again !== text) sets.push([c, again]); }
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
  const { key } = sealingKeyOf(agencyId)!; let n = 0; if (matchingKeyOf(agencyId)!.equals(key)) return 0;
  for (const def of allObjects()) for (const f of def.fields) if (f.sealed === true) {
    const { rows } = await client.query<{ id: string; value: string }>(`select id, ${quote(f.key)} as value from ${tableOf(def)} where agency_id = $1 and ${quote(f.key)} is not null`, [agencyId]);
    for (const r of rows) { await client.query(`update ${tableOf(def)} set ${quote(`${f.key}__match`)} = $2 where id = $1`, [r.id, matchKeyWith(key, f.key, r.value)]); n += 1; }
  }
  return n;
}
async function filesAgain(agencyId: string, version: number): Promise<number> {
  let n = 0;
  for await (const file of filesOf(agencyId)) { const data = await readFile(file); const has = fileVersion(data); if (has === null || has === version) continue; await keepSealed(agencyId, file, openFile(agencyId, path.basename(file), data)); n += 1; }
  // The staging area of a migration names its files itself.
  const staged = path.join(agencyFolders(agencyId)[0]!, 'staging'); const { readdir, writeFile } = await import('node:fs/promises');
  for (const e of await readdir(staged, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; })) if (e.isFile()) {
    const file = path.join(e.parentPath, e.name); const data = await readFile(file); const has = fileVersion(data); if (has === null || has === version) continue; const name = `staged:${e.name.replace(/\.sealed$/, '')}`; await writeFile(file, sealFile(agencyId, name, openFile(agencyId, name, data)), { mode: 0o600 }); n += 1;
  }
  return n;
}
/** Every agency, one after the other. */
export async function replaceAllKeys(waits: number, each: (id: string, done: Replaced) => void): Promise<void> { for (const a of await across('script', () => queryAs<{ id: string }>('script', `select id from agency order by created_at`))) each(a.id, await inAgency(a.id, () => replaceKeys(a.id, waits))); }
