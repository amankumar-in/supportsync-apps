// The keys of a plan's file rows (`row_key`), of the records a row led to (`exchange_record_link.link_key`) and of the task about a member who left. Each holds the key of a Medi-Cal ID and
// never the ID itself, so whatever changes how those keys are made turns them here: the first start of this version, a replaced key of the agency, and the way back to an earlier version.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { matchKey, tagKeyReady } from '../../db/tags.js';
import { col } from './schema.js';

const ID = 'Medi-Cal Member Client Index Number (CIN)';
export type Ask = <T>(text: string, params?: unknown[]) => Promise<T[]>;
export const isKey = (part: string): boolean => /^[0-9a-f]{64}$/.test(part);
/** `MIF-auth:<payer>:<ID>:<date>` and its like; a row's key starts with the ID. */
const LINK = /^((?:MIF-auth|MIF-referral|MIF-termed|CS_AUTH):[^:]*:)([^:]*)(:.*)$/s; const ROW = /^()([^|]*)(.*)$/s;

const RECEIVED = `select id from o_exchange_file where direction = 'inbound'`;

/** Puts `turn` of the ID's part in place of it, wherever such a key is stored. Null leaves a key as it is. */
export async function turnKeys(ask: Ask, agencyId: string, turn: (part: string) => string | null): Promise<number> {
  let n = 0;
  const next = (form: RegExp, key: string) => { const m = form.exec(key); const now = m?.[2] ? turn(m[2]) : null; return now === null || now === m![2] ? null : `${m![1]}${now}${m![3]}`; };
  const change = async (form: RegExp, table: string, column: string, where: string, free = '') => {
    const pairs = (await ask<{ key: string }>(`select distinct "${column}" as key from ${table} where agency_id = $1 and "${column}" is not null${where}`, [agencyId])).flatMap(({ key }) => { const now = next(form, key); return now === null ? [] : [[key, now] as const]; });
    for (let i = 0; i < pairs.length; i += 500) { const lot = pairs.slice(i, i + 500); n += (await ask(`update ${table} t set "${column}" = x.now from unnest($2::text[], $3::text[]) as x(was, now) where t.agency_id = $1 and t."${column}" = x.was${free} returning 1 as done`, [agencyId, lot.map((p) => p[0]), lot.map((p) => p[1])])).length; }
  };
  // Only a received file has the ID in its rows' keys. A prepared one names the episode or the attempt there, and turning that would part every row from its record.
  await change(ROW, 'exchange_file_row', 'row_key', ` and file_id in (${RECEIVED})`);
  // One record per plan fact: a link that is there already under the new key stays the one that counts.
  await change(LINK, 'exchange_record_link', 'link_key', '', ` and not exists (select 1 from exchange_record_link o where o.agency_id = t.agency_id and o.link_key = x.now)`);
  await change(LINK, 'o_task', 'source_key', ` and source_key like 'MIF-termed:%'`);
  for (const f of await ask<{ id: string; dropped: Array<{ key: string }> }>(`select id, changes->'dropped' as dropped from o_exchange_file where agency_id = $1 and jsonb_typeof(changes->'dropped') = 'array' and jsonb_array_length(changes->'dropped') > 0`, [agencyId])) {
    let changed = 0; const dropped = f.dropped.map((d) => { const now = next(ROW, String(d.key ?? '')); if (now === null) return d; changed += 1; return { ...d, key: now }; });
    if (changed) { await ask(`update o_exchange_file set changes = jsonb_set(changes, '{dropped}', $2::jsonb) where id = $1`, [f.id, JSON.stringify(dropped)]); n += changed; }
  }
  return n;
}
/** Every Medi-Cal ID that such a key may stand for: those in the files, one file at a time, and those of the members. */
export async function idsBehindKeys(ask: Ask, agencyId: string): Promise<Set<string>> {
  const out = new Set<string>(); const add = (v: unknown) => { const id = String(v ?? '').trim().toUpperCase(); if (id) out.add(id); };
  for (const f of await ask<{ id: string }>(`select distinct file_id as id from exchange_file_row where agency_id = $1 and row_key is not null`, [agencyId]))
    for (const r of await ask<{ values: Record<string, string> | null }>(`select "values" from exchange_file_row where agency_id = $1 and file_id = $2 and row_key is not null`, [agencyId, f.id])) for (const kind of ['MIF', 'CS_AUTH'] as const) add(r.values?.[col(kind, ID)]);
  for (const m of await ask<{ cin: string }>(`select cin from o_member where agency_id = $1 and cin is not null`, [agencyId])) add(m.cin);
  return out;
}
/** The rows of a plan file that somebody still has to fix: with an error, not left out and not applied. Every page counts rows, never errors: one row can have several. */
export const rowsToFixSql = (file: string) => `(select count(*)::int from exchange_file_row fx where fx.file_id = ${file}.id and fx.agency_id = ${file}.agency_id and not fx.excluded and fx.applied_at is null and 'error' = any(fx.levels))`;

/** How bad the problems of a row are, for the columns a question can ask (tables.ts). */
export const levelsOf = (problems: unknown): string[] => [...new Set((Array.isArray(problems) ? problems as Array<{ level?: string }> : []).map((p) => String(p.level)))];
export const RECORD_TYPE = col('MIF', 'ECM Member Record: New/Continuing/Returned/Termed (final report)');
/** Rows from before those columns. */
async function fillFacts(): Promise<number> {
  let n = 0;
  for (const a of await query<{ id: string }>(`select distinct agency_id as id from exchange_file_row where levels is null`)) await inAgency(a.id, async () => {
    for (;;) {
      const rows = await query<{ id: string; problems: unknown; values: Record<string, string> | null }>(`select id, problems, "values" from exchange_file_row where agency_id = $1 and levels is null limit 500`, [a.id]); if (!rows.length) break;
      for (const r of rows) await query(`update exchange_file_row set levels = $2, record_type = $3 where id = $1`, [r.id, levelsOf(r.problems), r.values?.[RECORD_TYPE] ?? null]); n += rows.length;
    }
  });
  return n;
}
/** Rows of prepared files whose key was turned as if it held an ID: until December 29, 2026 every start did that. Such a file read as changed in every row, and an update from the records lost
 *  which rows were set aside. The key is found again among the records that the row names. */
async function rowsNameTheirRecord(): Promise<number> {
  let n = 0; const turned = `r.row_key ~ '^[0-9a-f]{64}$' and f.direction = 'outbound' and f.id = r.file_id`;
  for (const a of await query<{ id: string }>(`select distinct r.agency_id as id from exchange_file_row r, o_exchange_file f where ${turned}`)) await inAgency(a.id, async () => {
    for (const r of await query<{ id: string; file_id: string; row_key: string; member_id: string | null; links: Array<{ id: string }> | null; entries: string[] | null }>(
      `select r.id, r.file_id, r.row_key, r.member_id, r.links, r.result->'entries' as entries from exchange_file_row r, o_exchange_file f where r.agency_id = $1 and ${turned}`, [a.id])) {
      const main = [...(r.links ?? []).flatMap((l) => [`episode:${l.id}`, `attempt:${l.id}`]), ...(r.member_id ? [`member:${r.member_id}`] : [])];
      const own = main.flatMap((k) => [k, ...(r.entries ?? []).map((e) => `${k}:status:${e}`)]).find((k) => matchKey(a.id, 'cin', k) === r.row_key); if (!own) continue;
      await query(`update exchange_file_row set row_key = $2 where id = $1`, [r.id, own]); n += 1;
      // The task about the gaps of the row is found by the same key. One made meanwhile under the right key stays the one that counts.
      const [was, now] = [r.row_key, own].map((k) => `exchange_file_row:${r.file_id}:${k}`);
      await query(`update o_task t set source_key = $3 where t.agency_id = $1 and t.source_key = $2 and not exists (select 1 from o_task o where o.agency_id = t.agency_id and o.source_key = $3)`, [a.id, was, now]);
    }
  });
  return n;
}
/** The start of this version: keys that still hold the ID. */
export async function keysWithoutIds(): Promise<number> {
  if (!tagKeyReady()) return 0; let n = await fillFacts() + await rowsNameTheirRecord();
  const old = await query<{ id: string }>(`select agency_id as id from exchange_file_row where row_key is not null and split_part(row_key, '|', 1) !~ '^[0-9a-f]{64}$' and file_id in (${RECEIVED}) union select agency_id from exchange_record_link where link_key ~ '^(MIF-auth|MIF-referral|CS_AUTH):' and split_part(link_key, ':', 3) !~ '^[0-9a-f]{64}$'
    union select agency_id from o_task where source_key like 'MIF-termed:%' and split_part(source_key, ':', 3) !~ '^[0-9a-f]{64}$'`);
  for (const a of old) await inAgency(a.id, async () => {
    n += await turnKeys((text, params) => query(text, params), a.id, (part) => (isKey(part) ? null : matchKey(a.id, 'cin', part)));
    // The task about members who left named each with the ID.
    await query(`update o_task set description = regexp_replace(description, ' \\([0-9]{8}[A-Z]\\)', '', 'g') where agency_id = $1 and source_key like 'MIF-dropped:%' and description ~ ' \\([0-9]{8}[A-Z]\\)'`, [a.id]);
  });
  return n;
}
