// The whole ICD-10-CM code set, for every agency, with the dates each code is valid for billing. Source: CDC National Center
// for Health Statistics, ICD-10-CM fiscal year 2027 (October 1, 2026 to September 30, 2027), order file and addenda, in the
// public domain. It ships with the product (api/data) and is loaded once when the server starts; an agency has nothing to do.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { outside, query } from '../../db/client.js';
import { across } from '../../db/scope.js';
import { registerDdl } from '../../platform/ddl.js';

export const RELEASE = 'ICD-10-CM 2027';
registerDdl(`create table if not exists ref_icd10_all (code text not null, description text not null, billable boolean not null, valid_from date, valid_to date not null default '9999-12-31', release text not null, primary key (code, valid_to))`);

const dotted = (raw: string) => (raw.length > 3 ? `${raw.slice(0, 3)}.${raw.slice(3)}` : raw);
const PART = 10_000;
async function load(): Promise<number> {
  const [had] = await query<{ n: number }>(`select count(*)::int as n from ref_icd10_all where release = $1`, [RELEASE]);
  if (had && had.n > 90_000) return had.n;
  const file = await readFile(path.resolve(import.meta.dirname, '../../../data/icd10cm-2027.tsv.gz'));
  const rows = gunzipSync(file).toString('utf8').split('\n').filter(Boolean).map((l) => l.split('\t'));
  for (let i = 0; i < rows.length; i += PART) {
    const part = rows.slice(i, i + PART); const col = (n: number) => part.map((r) => r[n] ?? '');
    await query(
      `insert into ref_icd10_all (code, description, billable, valid_from, valid_to, release)
       select c, d, b, nullif(f, '')::date, coalesce(nullif(t, ''), '9999-12-31')::date, $6 from unnest($1::text[], $2::text[], $3::boolean[], $4::text[], $5::text[]) as x(c, d, b, f, t)
       on conflict (code, valid_to) do update set description = excluded.description, billable = excluded.billable, valid_from = excluded.valid_from, release = excluded.release`,
      [col(0).map(dotted), col(2), col(1).map((x) => x === '1'), col(3), col(4), RELEASE]);
  }
  return rows.length;
}
let ready: Promise<number> | null = null;
/** Loads the codes when this release is not in the database yet. Safe to call at the same time from many places. */
export function ensureCodes(): Promise<number> {
  ready ??= outside(() => across('start-up', load)).catch((e: unknown) => { ready = null; throw e; });
  return ready;
}

export interface CodeFact { code: string; description: string; billable: boolean; valid_from: string | null; valid_to: string | null }
const COLUMNS = `code, description, billable, to_char(valid_from, 'YYYY-MM-DD') as valid_from, case when valid_to = '9999-12-31' then null else to_char(valid_to, 'YYYY-MM-DD') end as valid_to`;
const plain = (text: string) => text.replaceAll('\\', '').replaceAll('%', '').replaceAll('_', '');

/** Codes that start with what was typed, or whose description has every word of it, valid on the date. */
export async function searchCodes(term: string, on: string, limit: number): Promise<CodeFact[]> {
  await ensureCodes();
  const typed = plain(term).trim(); const words = typed.split(' ').filter(Boolean).slice(0, 6); if (!words.length) return [];
  const every = words.map((_, i) => `description ilike $${i + 4}`).join(' and ');
  return query<CodeFact>(
    `select ${COLUMNS} from ref_icd10_all where (valid_from is null or valid_from <= $1::date) and valid_to >= $1::date and (code ilike $2 or replace(code, '.', '') ilike $2 or (${every}))
      order by (code ilike $2 or replace(code, '.', '') ilike $2) desc, billable desc, length(description), code limit $3`,
    [on, `${typed}%`, limit, ...words.map((w) => `%${w}%`)]);
}
/** The code on a date of service. Null: no such code on that date. */
export async function codeOn(code: string, on: string): Promise<CodeFact | null> {
  await ensureCodes();
  const [r] = await query<CodeFact>(`select ${COLUMNS} from ref_icd10_all where code = $1 and (valid_from is null or valid_from <= $2::date) and valid_to >= $2::date order by billable desc limit 1`, [code.trim().toUpperCase(), on]);
  return r ?? null;
}
const us = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
/** Why a diagnosis code cannot go on a claim for this date, in words. Null when it can. */
export async function codeProblem(code: string, on: string): Promise<string | null> {
  const normal = plain(code).trim().toUpperCase(); const found = await codeOn(normal, on);
  if (found?.billable) return null;
  if (found) {
    const [child] = await query<{ code: string }>(`select code from ref_icd10_all where code like $1 and billable and (valid_from is null or valid_from <= $2::date) and valid_to >= $2::date order by code limit 1`, [`${normal}%`, on]);
    return `${normal} is a heading, not a complete code.${child ? ` Choose a more specific one, such as ${child.code}.` : ''}`;
  }
  const [other] = await query<CodeFact>(`select ${COLUMNS} from ref_icd10_all where code = $1 limit 1`, [normal]);
  if (other?.valid_from) return `${normal} is valid only from ${us(other.valid_from)}.`;
  if (other?.valid_to) return `${normal} ended on ${us(other.valid_to)}.`;
  return `${normal} is not an ICD-10-CM code.`;
}
