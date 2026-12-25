// Until 2026-12-25 some files stood in the database itself: logos, signatures, recordings, claim files, blank forms and so on. At the first start of this version each one goes into the file store
// (db/files.ts). A file leaves its row only after its copy in the store was read back and is the same, byte for byte; what cannot be read or written stays where it is, the step fails and says so,
// and the next start goes on from there. The way back (`moveFilesBack`) puts everything into the database again, for a version from before this one (docs/setup/encryption-keys.md).
import { count } from '../lib/words.js';
import type pg from 'pg';
import { rm } from 'node:fs/promises';
import { fileIn, filesOut, hasFile, keptRoot, REFERENCE_SQL, textFile, withFiles } from '../db/files.js';
import { NOBODY } from '../db/keyring.js';
import { ownerPool } from '../db/owner.js';
import { inAgency } from '../db/scope.js';
import { openFile, sealFile, sealWords, tokensIn } from '../db/tags.js';
import { openFor } from '../modules/migration/agency-key.js';
import { fileTables, onlyFilesSql, type FileColumns } from './file-columns.js';
import { keepFile } from './kept-files.js';
import { allObjects } from './registry.js';
import { changeAllSealed, quietly, quote, rewrite, SEALED_WORDS, stored, wordColumns, type Change, type Row } from './replace-keys.js';

const LOT = 20; const WHOLE = `^${REFERENCE_SQL}$`;
interface Kind { column: string; type: string; required: boolean }
const kindsOf = async (db: pg.PoolClient, table: string): Promise<Map<string, Kind>> => new Map((await db.query<Kind>(`select a.attname::text as column, format_type(a.atttypid, null) as type, a.attnotnull as required from pg_attribute a where a.attrelid = to_regclass($1) and a.attnum > 0 and not a.attisdropped`, [`public.${quote(table)}`])).rows.map((k) => [k.column, k]));
/** The agency whose key seals the file. What stays when the agency is gone, or never had one, belongs to nobody. */
const ownerOf = (table: string, kinds: Map<string, Kind>) => (kinds.has('agency_id') && table !== 'pc_deletion' ? `coalesce(t.agency_id, '${NOBODY}')` : `'${NOBODY}'`);
const same = (reference: string, was: Buffer | string): string => {
  const now = fileIn(reference); if (now === null || Buffer.compare(Buffer.from(now as string), Buffer.from(was as string)) !== 0) throw new Error('A file came out of the file store differently than it went in. It stays in the database.'); return reference;
};

/** What was sealed inside the database before it was stored there. */
const openedAs = (was: FileColumns['was'], row: Row, data: Buffer): Promise<Buffer> | Buffer => {
  const id = String(row.of); if (was === 'thumb') return openFile(id, `thumb:${String(row.sha256)}`, data); if (was === 'recording') return row.sealed ? inAgency(id, () => openFor(id, 'visit', data)) : data; return was === 'visit' || was === 'api job' ? inAgency(id, () => openFor(id, was, data)) : data;
};
/** A column of bytes gets a column of references beside it, which takes its name when every row has its file. */
async function moveBytes(db: pg.PoolClient, table: string, c: FileColumns, kinds: Map<string, Kind>): Promise<number> {
  let n = 0; const extra = [c.was === 'thumb' ? 't.sha256' : '', c.was === 'recording' ? 't.sealed' : ''].filter(Boolean).map((x) => `, ${x}`).join('');
  for (const column of (c.bytes ?? []).filter((k) => kinds.get(k)?.type === 'bytea')) {
    const next = `${column}__file`; await db.query(`alter table ${quote(table)} add column if not exists ${quote(next)} text`);
    const left = `octet_length(t.${quote(column)}) > 0 and t.${quote(next)} is null`;
    for (;;) {
      const { rows } = await db.query<Row>(`select t.ctid::text as at, ${ownerOf(table, kinds)}::text as of, t.${quote(column)} as data${extra} from ${quote(table)} t where ${left} limit ${LOT}`); if (!rows.length) break;
      const done: Array<[string, string]> = []; for (const r of rows) { const data = await openedAs(c.was, r, r.data as Buffer); done.push([String(r.at), same(await keepFile(String(r.of), data), data)]); }
      await quietly(db, table, async () => { for (const [at, reference] of done) await db.query(`update ${quote(table)} set ${quote(next)} = $2 where ctid = $1::tid`, [at, reference]); }); n += done.length;
    }
    // A file without contents is an empty value here, too.
    if (kinds.get(column)!.required && c.was !== 'recording') await quietly(db, table, async () => { await db.query(`update ${quote(table)} set ${quote(next)} = '' where octet_length(${quote(column)}) = 0 and ${quote(next)} is null`); });
    await db.query('begin');
    try {
      await db.query(`lock table ${quote(table)} in access exclusive mode`);
      if ((await db.query(`select 1 from ${quote(table)} t where ${left} limit 1`)).rowCount) throw new Error(`${table}.${column} still holds a file`);
      await db.query(`drop trigger if exists zzz_only_files on ${quote(table)}; drop trigger if exists file_changed on ${quote(table)}; drop trigger if exists file_deleted on ${quote(table)};
        alter table ${quote(table)} drop column ${quote(column)}; alter table ${quote(table)} rename column ${quote(next)} to ${quote(column)};${kinds.get(column)!.required && c.was !== 'recording' ? ` alter table ${quote(table)} alter column ${quote(column)} set not null;` : ''}`);
      await db.query('commit');
    } catch (error) { await db.query('rollback'); throw error; }
  }
  await db.query(onlyFilesSql(table, c)); return n;
}
/** Texts that are files, and those that stood there written out in letters. */
async function moveTexts(db: pg.PoolClient, table: string, c: FileColumns, kinds: Map<string, Kind>): Promise<number> {
  let n = 0;
  for (const column of [...c.text ?? [], ...c.bytes ?? []].filter((k) => kinds.get(k)?.type === 'text')) for (;;) {
    const col = `t.${quote(column)}`; const { rows } = await db.query<Row>(`select t.ctid::text as at, ${ownerOf(table, kinds)}::text as of, ${col} as data from ${quote(table)} t where ${col} <> '' and ${col} !~ $1 limit ${LOT}`, [WHOLE]); if (!rows.length) break;
    const done: Array<[string, string]> = [];
    for (const r of rows) { const text = String(r.data); if (c.text?.includes(column)) done.push([String(r.at), same(textFile(String(r.of), text), text)]); else { const data = Buffer.from(text, c.was === 'base64' ? 'base64' : 'utf8'); done.push([String(r.at), same(await keepFile(String(r.of), data), data)]); } }
    await quietly(db, table, async () => { for (const [at, reference] of done) await db.query(`update ${quote(table)} set ${quote(column)} = $2 where ctid = $1::tid`, [at, reference]); }); n += done.length;
  }
  return n;
}
/** Files that wait to go out with a message, or went. */
async function moveAttached(db: pg.PoolClient): Promise<number> {
  let n = 0;
  for (;;) {
    const { rows } = await db.query<Row>(`select t.ctid::text as at, t.agency_id::text as of, t.attachments as files from outbox_message t where jsonb_typeof(t.attachments) = 'array' and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.attachments) = 'array' then t.attachments else '[]' end) a where a->>'content' <> '' and a->>'content' !~ $1) limit ${LOT}`, [WHOLE]); if (!rows.length) return n;
    const done = rows.map((r) => [String(r.at), JSON.stringify((r.files as Array<{ content: string }>).map((f) => ({ ...f, content: f.content && same(textFile(String(r.of), f.content), f.content) })))] as const);
    await quietly(db, 'outbox_message', async () => { for (const [at, files] of done) await db.query(`update outbox_message set attachments = $2::jsonb where ctid = $1::tid`, [at, files]); }); n += done.length;
  }
}
const takenOut = (agencyId: string, was: string): string => { const now = filesOut(agencyId, was); if (now !== was && withFiles(now) !== was) throw new Error('A picture came out of the file store differently than it went in. It stays in the database.'); return now; };
/** The files among the texts of changes. */
async function moveChanges(db: pg.PoolClient, agencyId: string): Promise<number> {
  const fields = allObjects().flatMap((d) => d.fields.filter((f) => f.sealed === 'file').map((f) => [d.key, f.key] as const)); let files = 0;
  const pointers = new Set((await db.query<{ v: string }>(`select distinct x.v from audit_log l join (select * from unnest($2::text[], $3::text[])) f(object, field) on f.object = l.object cross join lateral (values (l.changes->f.field->>'from'), (l.changes->f.field->>'to')) x(v) where l.agency_id = $1 and x.v like '{{words:%'`, [agencyId, fields.map((f) => f[0]), fields.map((f) => f[1])])).rows.map((r) => r.v.slice(8, -2)));
  for (const id of pointers) {
    const [r] = (await db.query<{ body: Buffer }>(`select convert_to(body, 'UTF8') as body from audit_words where agency_id = $1 and id = $2`, [agencyId, id])).rows; const body = r && stored(r.body); if (!body || body.startsWith('{{')) continue;
    const text: unknown = JSON.parse(openFile(agencyId, `words:${id}`, Buffer.from(body, 'base64')).toString('utf8')); if (typeof text !== 'string' || !text) continue;
    await db.query(`update audit_words set body = $3 where agency_id = $1 and id = $2`, [agencyId, id, same(textFile(agencyId, text), text)]); files += 1;
  }
  return files;
}
/** Pictures inside sealed values. Everything sealed is opened for it, so it is done once. */
const outOfSealed = (agencyId: string): Change => ({
  text: (_c, was) => tokensIn(was, (words, of) => { const now = takenOut(agencyId, words); return now === words ? null : sealWords(agencyId, now, of.kind); }),
  bytes: (c, name, sealed) => { if (c.kind === 'bytea' && !SEALED_WORDS.has(c.table)) return null; const was = openFile(agencyId, name, sealed).toString('utf8'); const now = takenOut(agencyId, was); return now === was ? null : sealFile(agencyId, name, Buffer.from(now)); },
});

/** Moves everything there is. Safe to run again, also after a stop in the middle; a database without such files costs a few questions. */
export async function moveFilesOut(): Promise<number> {
  const db = await ownerPool.connect(); let n = 0; const failed: unknown[] = [];
  const attempt = async (what: string, run: () => Promise<number>) => { try { n += await run(); } catch (error) { console.error('Files could not be moved out of the database', { from: what }); failed.push(error); } };
  try {
    // One server at a time.
    await db.query(`select pg_advisory_lock(hashtext('files out of the database'))`);
    for (const [table, c] of fileTables()) {
      const kinds = await kindsOf(db, table); if (!kinds.size || c.some) continue;
      if ((c.bytes ?? []).some((k) => kinds.get(k)?.type === 'bytea')) await attempt(table, () => moveBytes(db, table, c, kinds)); await attempt(table, async () => moveTexts(db, table, c, await kindsOf(db, table)));
    }
    await attempt('outbox_message', () => moveAttached(db));
    const agencies = (await db.query<{ id: string }>(`select id::text as id from agency a where not exists (select 1 from startup_step s where s.agency_id = a.id and s.key = 'files_moved')`)).rows;
    if (agencies.length) for (const c of await wordColumns(db)) await attempt(c.table, () => rewrite(db, c, '%;base64,%', takenOut));
    for (const a of agencies) await attempt('audit_words', () => moveChanges(db, a.id));
    if (agencies.length) await attempt('sealed values', () => changeAllSealed(db, outOfSealed, (table, _agency, error) => { console.error('Files could not be moved out of the database', { from: table }); failed.push(error); }));
    if (!failed.length) for (const a of agencies) await db.query(`insert into startup_step (key, agency_id) values ('files_moved', $1) on conflict do nothing`, [a.id]);
  } finally { await db.query(`select pg_advisory_unlock_all()`).catch(() => undefined); db.release(); }
  if (failed.length) throw new AggregateError(failed, `${count(failed.length, 'place')} with files still in the database: ${failed.map((e) => (e instanceof Error ? e.message : 'unknown')).join('; ').slice(0, 800)}`);
  return n;
}

// ----- The way back -----
/** Puts every file into the database again, as the version before this one reads it. With the server stopped; the file store keeps nothing that a column named. */
export async function moveFilesBack(): Promise<number> {
  const db = await ownerPool.connect(); let n = 0;
  try {
    const tables = fileTables(); for (const table of tables.keys()) if ((await kindsOf(db, table)).size) await db.query(`drop trigger if exists zzz_only_files on ${quote(table)}; drop trigger if exists file_changed on ${quote(table)}; drop trigger if exists file_deleted on ${quote(table)}`);
    const sealedAs = (was: FileColumns['was'], row: Row, data: Buffer): Buffer => (was === 'visit' || was === 'api job' ? sealFile(String(row.of), was, data) : was === 'recording' && row.sealed ? sealFile(String(row.of), 'visit', data) : was === 'thumb' ? sealFile(String(row.of), `thumb:${String(row.sha256)}`, data) : data);
    for (const [table, c] of tables) {
      const kinds = await kindsOf(db, table); if (!kinds.size) continue; const tagged = kinds.has('sensitive_tags') ? 'coalesce(cardinality(t.sensitive_tags), 0) > 0' : 'false';
      for (const column of (c.bytes ?? []).filter((k) => kinds.get(k)?.type === 'text' && c.was !== 'base64')) {
        const old = `${column}__bytes`; await db.query(`alter table ${quote(table)} add column if not exists ${quote(old)} bytea`);
        for (;;) {
          const { rows } = await db.query<Row>(`select t.ctid::text as at, ${ownerOf(table, kinds)}::text as of, t.${quote(column)} as data${c.was === 'thumb' ? ', t.sha256' : c.was === 'recording' ? ', t.sealed' : ''} from ${quote(table)} t where t.${quote(column)} <> '' and t.${quote(old)} is null limit ${LOT}`); if (!rows.length) break;
          await quietly(db, table, async () => { for (const r of rows) await db.query(`update ${quote(table)} set ${quote(old)} = $2 where ctid = $1::tid`, [r.at, sealedAs(c.was, r, r.data as Buffer)]); }); n += rows.length;
        }
        if (c.was === 'recording' || kinds.get(column)!.required) await quietly(db, table, async () => { await db.query(`update ${quote(table)} set ${quote(old)} = ''::bytea where ${quote(old)} is null`); });
        await db.query(`alter table ${quote(table)} drop column ${quote(column)}; alter table ${quote(table)} rename column ${quote(old)} to ${quote(column)};${kinds.get(column)!.required || c.was === 'recording' ? ` alter table ${quote(table)} alter column ${quote(column)} set not null` : ''}`);
      }
      const sealed = new Set(['eligibility_message.content', ...allObjects().flatMap((d) => d.fields.filter((f) => f.sealed === 'file' && f.key !== 'raw_835').map((f) => `o_${d.key}.${f.key}`))]);
      for (const column of [...c.text ?? [], ...(c.was === 'base64' ? c.bytes ?? [] : []), ...c.some ?? []]) for (;;) {
        const { rows } = await db.query<Row>(`select t.ctid::text as at, ${ownerOf(table, kinds)}::text as of, ${tagged} as tagged, t.${quote(column)} as data${table === 'audit_words' ? ', t.id' : ''} from ${quote(table)} t where t.${quote(column)} ~ $1 limit ${LOT}`, [WHOLE]); if (!rows.length) break;
        await quietly(db, table, async () => {
          for (const r of rows) {
            const text = Buffer.isBuffer(r.data) ? r.data.toString('base64') : String(r.data); const of = String(r.of);
            await db.query(`update ${quote(table)} set ${quote(column)} = $2 where ctid = $1::tid`, [r.at, table === 'audit_words' ? sealFile(of, `words:${String(r.id)}`, Buffer.from(JSON.stringify(text))).toString('base64') : sealed.has(`${table}.${column}`) || r.tagged ? sealWords(of, text) : text]);
          }
        }); n += rows.length;
      }
    }
    const inJson = (was: string, json: boolean) => (json ? was.replace(new RegExp(`"(${REFERENCE_SQL})"`, 'g'), (all, one: string) => { const f = fileIn(one); return f === null ? all : JSON.stringify(f.toString()); }) : withFiles(was));
    for (const c of await wordColumns(db)) n += await rewrite(db, c, '%:f_:%', (_of, was) => withFiles(inJson(was, c.type !== 'text' && c.type !== 'varchar')));
    n += await changeAllSealed(db, (agencyId) => ({
      text: (_c, was) => tokensIn(was, (words, of) => (hasFile(words) ? sealWords(of.agency, withFiles(inJson(words, of.kind === 'j')), of.kind) : null)),
      bytes: (c, name, was) => { if (c.kind === 'bytea' && !SEALED_WORDS.has(c.table)) return null; const words = openFile(agencyId, name, was).toString('utf8'); return hasFile(words) ? sealFile(agencyId, name, Buffer.from(withFiles(words))) : null; },
    }));
    await db.query(`delete from startup_step where key = 'files_moved'`); await db.query(`delete from file_gone`);
    const [left] = (await db.query<{ n: number }>(`select count(*)::int as n from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relname = any($1) and a.attname like '%\\_\\_bytes' and not a.attisdropped`, [[...tables.keys()]])).rows; if (left!.n) throw new Error('Files are still on the way back');
    await rm(keptRoot(), { recursive: true, force: true }); return n;
  } finally { db.release(); }
}
