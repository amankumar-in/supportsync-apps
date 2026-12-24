// One row of a file, turned into the values of a record: columns to fields, dates in the order the person confirmed,
// words to list values, names to linked records. A word nobody has matched stops the row; nothing is guessed.
import { matchKey } from '../../db/tags.js';
import { query } from '../../db/client.js';
import { zoneOf } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { nameExpr, picklistOptions } from '../../platform/engine.js';
import { tableOf } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import type { FieldDef, PicklistOption } from '../../platform/types.js';
import { fromLocal } from '../scheduling/tz.js';
import { guessValue, norm, splitMoment, toClock, toIsoDay, type DateOrder } from './detect.js';

/** How one column is read. Two entries may read the same column (a full name split in two), and one entry may join columns. */
export interface ColumnMap {
  column: string; field: string | null;
  date_order?: DateOrder | null;
  /** The word in the file, and the list value it stands for. Null: leave the field empty for this word. */
  values?: Record<string, string | null>;
  /** Used when the cell is empty. */
  fallback?: string | null;
  /** More columns, joined behind this one with a space (or the text given). */
  join?: string[]; join_with?: string;
  /** Keeps one part of the text: split_by a comma or a space, first or last part. */
  split_by?: string; split_part?: 'first' | 'rest' | 'last';
  /** Why a column is not imported. */
  skip_reason?: string | null;
}
export interface RowIssue { field: string | null; column: string | null; message: string; level: 'error' | 'warning' }
export interface ReadRow { data: Record<string, unknown>; issues: RowIssue[] }

/** Text as it stood before a spreadsheet was protected from formulas (an apostrophe in front of = + - @). */
const plain = (v: string) => v.replace(/^'(?=[=+\-@\t])/, '').trim();
export const HIDDEN = /•{2,}/;

export function cellOf(map: ColumnMap, cell: (column: string) => string): string {
  let text = plain(cell(map.column));
  if (map.split_by && map.split_part) {
    const by = map.split_by; const parts = text.split(by).map((p) => p.trim()).filter(Boolean);
    text = map.split_part === 'first' ? parts[0] ?? '' : map.split_part === 'last' ? (parts.length > 1 ? parts.at(-1)! : '') : parts.slice(1).join(by === ' ' ? ' ' : `${by} `);
  }
  if (map.join?.length) text = [text, ...map.join.map((c) => plain(cell(c)))].filter(Boolean).join(map.join_with ?? ' ');
  return text || (map.fallback ?? '').trim();
}

const YES = new Set(['y', 'yes', 'true', 't', '1', 'x', 'on']); const NO = new Set(['n', 'no', 'false', 'f', '0', 'off']);

export class RowReader {
  private lists = new Map<string, PicklistOption[]>(); private found = new Map<string, { id: string | null; problem: string | null }>(); private zone: string | null = null;
  constructor(private ctx: Ctx, private fields: Map<string, FieldDef>, private maps: ColumnMap[], /** Name of the system the file came from, for its own record numbers. */ private system: string | null = null) {}

  async options(list: string): Promise<PicklistOption[]> { if (!this.lists.has(list)) this.lists.set(list, await picklistOptions(this.ctx.agency.id, list)); return this.lists.get(list)!; }

  async read(cell: (column: string) => string): Promise<ReadRow> {
    const data: Record<string, unknown> = {}; const issues: RowIssue[] = [];
    for (const map of this.maps) {
      if (!map.field) continue; const field = this.fields.get(map.field); if (!field) continue;
      const text = cellOf(map, cell); if (!text || HIDDEN.test(text)) continue; // A hidden value in an export is not a new value.
      const said = await this.value(field, map, text);
      if (said.problem) issues.push({ field: field.key, column: map.column, message: `${field.label}: ${said.problem}`, level: 'error' }); else if (said.value !== undefined) data[field.key] = said.value;
    }
    return { data, issues };
  }

  private async value(field: FieldDef, map: ColumnMap, text: string): Promise<{ value?: unknown; problem?: string }> {
    switch (field.type) {
      case 'date': { const day = toIsoDay(splitMoment(text).day, map.date_order ?? null, lastYear(field)); return day ? { value: day } : { problem: `“${text}” is not a date${map.date_order === 'dmy' ? ' (day first)' : map.date_order === 'mdy' ? ' (month first)' : ''}.` }; }
      case 'datetime': {
        if (/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:?\d\d)$/.test(text)) { const at = new Date(text); return Number.isNaN(at.getTime()) ? { problem: `“${text}” is not a date and time.` } : { value: at.toISOString() }; }
        const m = splitMoment(text); const day = toIsoDay(m.day, map.date_order ?? null, lastYear(field)); const clock = m.time ? toClock(m.time) : null;
        if (!day || !clock) return { problem: day ? `“${text}” has no time.` : `“${text}” is not a date and time.` };
        this.zone ??= await zoneOf(query, this.ctx.agency.id); const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
        return { value: fromLocal({ y, m: mo, d, h: clock.h, mi: clock.mi, s: 0 }, this.zone).toISOString() };
      }
      case 'time': { const c = toClock(text); return c ? { value: `${String(c.h).padStart(2, '0')}:${String(c.mi).padStart(2, '0')}` } : { problem: `“${text}” is not a time.` }; }
      case 'boolean': { const v = norm(text); return YES.has(v) ? { value: true } : NO.has(v) ? { value: false } : { problem: `“${text}” is not yes or no.` }; }
      case 'picklist': return this.listValue(field, map, text);
      case 'multipicklist': {
        const out: string[] = []; for (const part of text.split(/[;|]|,(?!\s*[a-z])/).map((x) => x.trim()).filter(Boolean)) { const one = await this.listValue(field, map, part); if (one.problem) return one; if (one.value) out.push(String(one.value)); }
        return { value: out };
      }
      case 'lookup': return this.linked(field, text);
      case 'user': return this.person(text);
      default: return { value: text };
    }
  }
  private async listValue(field: FieldDef, map: ColumnMap, text: string): Promise<{ value?: unknown; problem?: string }> {
    if (map.values && text in map.values) { const to = map.values[text]; return to === null ? {} : { value: to }; }
    const { target } = guessValue(text, await this.options(field.picklist!)); return target !== null ? { value: target } : { problem: `“${text}” is not matched to a value.` };
  }

  /** A linked record by its ID, its number, an ID from the old system, a unique field, or its exact name. */
  private async linked(field: FieldDef, text: string): Promise<{ value?: unknown; problem?: string }> {
    const key = `${field.ref}|${text.toLowerCase()}`; let hit = this.found.get(key);
    if (!hit) { hit = await findLinked(this.ctx, field.ref!, text, this.system); this.found.set(key, hit); }
    return hit.id ? { value: hit.id } : { problem: hit.problem! };
  }
  private async person(text: string): Promise<{ value?: unknown; problem?: string }> {
    const key = `user|${text.toLowerCase()}`; let hit = this.found.get(key);
    if (!hit) {
      const old = this.system ? await query<{ id: string }>(`select record_key as id from import_external_id where agency_id = $1 and object = 'user' and system = $2 and lower(external_id) = lower($3)`, [this.ctx.agency.id, this.system, text]) : [];
      const rows = old.length ? old : await query<{ id: string }>(`select u.id from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and (u.id = $2 or lower(u.email) = lower($2) or lower(u.name) = lower($2))`, [this.ctx.agency.id, text]);
      hit = rows.length === 1 ? { id: rows[0]!.id, problem: null } : { id: null, problem: rows.length ? `More than one staff member is named “${text}”. Use the email address.` : `No staff member is named “${text}”.` }; this.found.set(key, hit);
    }
    return hit.id ? { value: hit.id } : { problem: hit.problem! };
  }
}
/** A birth date is never in the future, so a two-digit year is read as the past; other dates may be some years ahead. */
const lastYear = (field: FieldDef) => now().getUTCFullYear() + (/birth|dob/.test(field.key) ? 0 : 20);

/** The record a merged one lives on in: two people joined after an import keep the IDs of both. */
export async function keptRecord(agencyId: string, object: string, id: string): Promise<string> {
  let at = id; for (let i = 0; i < 5; i++) { const [m] = await query<{ master_id: string }>(`select master_id from merge_log where agency_id = $1 and object = $2 and duplicate_id::text = $3 and undone_at is null order by merged_at desc limit 1`, [agencyId, object, at]); if (!m) return at; at = m.master_id; } return at;
}
export async function findLinked(ctx: Ctx, objectKey: string, text: string, system: string | null): Promise<{ id: string | null; problem: string | null }> {
  const def = getObject(objectKey); if (!def) return { id: null, problem: 'This record type is not known.' };
  const table = tableOf(def); const base = `select t.id from ${table} t where t.agency_id = $1 and t.deleted_at is null and`; const label = def.label.toLowerCase();
  // Many systems number their records with UUIDs, so an ID of the prior system is looked up before one of ours.
  if (system) { const [x] = await query<{ record_key: string }>(`select record_key from import_external_id where agency_id = $1 and object = $2 and system = $3 and lower(external_id) = lower($4)`, [ctx.agency.id, objectKey, system, text]); const [r] = x ? await query<{ id: string }>(`${base} t.id::text = $2`, [ctx.agency.id, await keptRecord(ctx.agency.id, objectKey, x.record_key)]) : []; if (r) return { id: r.id, problem: null }; }
  if (isUuid(text)) { const [r] = await query<{ id: string }>(`${base} t.id = $2`, [ctx.agency.id, text]); return r ? { id: r.id, problem: null } : { id: null, problem: `No ${label} has the ID “${text}”.` }; }
  const exact = [...(def.numberPrefix ? ['number'] : []), ...def.fields.filter((x) => x.unique && !x.sensitive).map((x) => x.key), ...(objectKey === 'payer' ? ['short_name', 'payer_id'] : [])];
  // An encrypted number is found by its key.
  const byKey = exact.filter((k) => def.fields.some((x) => x.key === k && x.sealed === true)); const ways = [...exact.filter((k) => !byKey.includes(k)).map((k) => `lower(t."${k}"::text) = lower($2)`), ...byKey.map((k, i) => `t."${k}__match" = $${i + 3}`)];
  if (ways.length) { const rows = await query<{ id: string }>(`${base} ($2::text is not null and (${ways.join(' or ')})) limit 2`, [ctx.agency.id, text, ...byKey.map((k) => matchKey(ctx.agency.id, k, text))]); if (rows.length === 1) return { id: rows[0]!.id, problem: null }; }
  // Two people can share a name, so a name alone never says which member a row is about.
  if (objectKey === 'member') return { id: null, problem: `A name does not identify a member. Use the member number, the Medi-Cal ID, or the record ID (“${text}”).` };
  const name = nameExpr(def); const flip = /^([^,]+),\s*(.+)$/.exec(text); const other = flip ? `${flip[2]} ${flip[1]}` : text;
  const rows = await query<{ id: string }>(`${base} (lower(${name}) = lower($2) or lower(${name}) = lower($3)) limit 2`, [ctx.agency.id, text, other]);
  return rows.length === 1 ? { id: rows[0]!.id, problem: null } : { id: null, problem: rows.length ? `More than one ${label} is named “${text}”. Use the record ID.` : `No ${label} is named “${text}”.` };
}
