// Records as the API gives and takes them. The same engine as the screens decides what the key sees and may save; here its answer gets the shape of the API: what every
// record has on the outside, the agency's fields inside, names of linked records beside them, and the fields that were withheld by name.
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { isUuid } from '../../lib/context.js';
import { conflict, fieldError, HttpError, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { tableOf } from '../../platform/ddl.js';
import { createRecord, getRecord, listChanged, restrictedSql, updateRecord, type ListOptions, type ResolvedObject } from '../../platform/engine.js';
import { hideProgramIds } from '../../platform/program-name.js';
import type { FieldDef, RecordRow } from '../../platform/types.js';
import { hideRates } from '../billing/rates-hidden.js';
import { hideRestricted } from '../billing/restricted.js';
import { offered, type Offered } from './catalog.js';
import type { Caller } from './keys.js';
import { createFromOutside, updateFromOutside } from '../../platform/front-doors.js';

/** Fields of a record type in the API. Parts that only their own screen can hide, and whole files, never leave here. */
export const fieldsOf = (o: ResolvedObject): FieldDef[] => o.fields.filter((f) => !f.ownScreen && !f.wholeFile && f.key !== 'sensitive_tags' && f.key !== o.base.restrictedField);
export const writableFields = (o: ResolvedObject): FieldDef[] => fieldsOf(o).filter((f) => !f.readOnly && !f.sql && !f.formula && !f.rollup && f.type !== 'autonumber');
/** The record type of a request, when this key has it. A type it does not have reads like one that does not exist only when it does not. */
export async function typeFor(c: Caller, key: string, need: 'read' | 'write' = 'read'): Promise<Offered> {
  const all = await offered(c.agency); const o = all.get(key); if (!o) throw new HttpError(404, 'unknown_record_type', `“${key}” is not a record type of this API. GET /record-types lists them.`);
  const has = c.key.scopes.records[key]; if (!has) throw new HttpError(403, 'not_in_scope', `This key does not include ${o.object.plural.toLowerCase()}.`);
  if (need === 'write' && !o.write) throw new HttpError(403, 'read_only', `${o.object.plural} are read-only here. ${o.why}.`); if (need === 'write' && has !== 'write') throw new HttpError(403, 'not_in_scope', `This key may read ${o.object.plural.toLowerCase()}, not add or change them.`); return o;
}

export interface ApiRecord { id: string; record_type: string; name: string | null; version: string; created_at: string; updated_at: string; owner_id: string | null; fields: Record<string, unknown>; names: Record<string, string>; withheld: string[] }
const iso = (v: unknown) => new Date(v as string).toISOString();
/** The hiding rules that the screens apply to every answer, and then the shape of the API. */
export async function shape(c: Pick<Caller, 'ctx'>, o: ResolvedObject, rows: RecordRow[], only?: string[]): Promise<ApiRecord[]> {
  const at = `/api/o/${o.key}`; const hidden = await hideRates(async () => c.ctx, await hideRestricted(async () => c.ctx, at, await hideProgramIds(rows, async () => false))) as RecordRow[];
  const fields = fieldsOf(o).filter((f) => !only || only.includes(f.key));
  return hidden.map((r) => {
    const masked = new Set((r._masked as string[] | undefined) ?? []); const labels = (r._labels ?? {}) as Record<string, string>;
    for (const f of fields) if (r[f.key] === undefined || (r[f.key] === null && rows.find((x) => x.id === r.id)?.[f.key] != null)) masked.add(f.key);
    return { id: r.id, record_type: o.key, name: (r._name as string | null) ?? null, version: iso(r.updated_at), created_at: iso(r.created_at), updated_at: iso(r.updated_at), owner_id: r.owner_id, fields: Object.fromEntries(fields.map((f) => [f.key, masked.has(f.key) ? null : r[f.key] ?? null])), names: Object.fromEntries(Object.entries(labels).filter(([k]) => k === 'owner_id' || fields.some((f) => f.key === k))), withheld: fields.filter((f) => masked.has(f.key)).map((f) => f.key) };
  });
}
export const pointer = (p: { at: string; id: string }): string => Buffer.from(JSON.stringify([p.at, p.id])).toString('base64url');
export function placeOf(cursor: string | undefined): { at: string; id: string } | null {
  if (!cursor) return null; try { const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as [string, string]; if (typeof at === 'string' && !Number.isNaN(Date.parse(at)) && isUuid(id)) return { at, id }; } catch { /* said below */ } throw fieldError('cursor', 'cursor: send the next_cursor of the page before, unchanged.');
}
const known = (o: ResolvedObject, keys: string[], path: string) => { const odd = keys.find((k) => !fieldsOf(o).some((f) => f.key === k) && !['id', 'owner_id', 'created_at', 'updated_at', 'member_group'].includes(k)); if (odd) throw fieldError(path, `“${odd}” is not a field of ${o.plural.toLowerCase()}.`); };

export interface ListAsk { cursor?: string; limit: number; updated_since?: Date | null; q?: string; filters?: ListOptions['filters']; match?: 'and' | 'or'; fields?: string[] }
export async function list(c: Caller, key: string, ask: ListAsk): Promise<{ data: ApiRecord[]; next_cursor: string | null }> {
  const { object: o } = await typeFor(c, key); if (ask.fields) known(o, ask.fields, 'fields'); known(o, (ask.filters ?? []).map((f) => f.field), 'filters');
  const { records, next } = await listChanged(c.ctx, key, { after: placeOf(ask.cursor), since: ask.updated_since ?? null, limit: ask.limit, q: ask.q, filters: ask.filters, match: ask.match });
  await audit({ agencyId: c.agency.id, userId: c.ctx.user.id, userName: c.ctx.user.name, action: 'view', object: key, summary: `Read ${count(records.length, o.label.toLowerCase(), o.plural.toLowerCase())} through the API`, rows: records.length, ip: c.ctx.ip, userAgent: c.ctx.userAgent });
  return { data: await shape(c, o, records, ask.fields), next_cursor: next ? pointer(next) : null };
}
export async function one(c: Caller, key: string, id: string): Promise<ApiRecord> { const { object: o } = await typeFor(c, key); return (await shape(c, o, [await getRecord(c.ctx, key, id, { audit: true })]))[0]!; }
/** IDs of records that were deleted, so that the other system can remove its copies. */
export async function gone(c: Caller, key: string, since: Date, cursor: string | undefined, limit: number): Promise<{ data: Array<{ id: string; deleted_at: string }>; next_cursor: string | null }> {
  const { object: o } = await typeFor(c, key); const p: unknown[] = [c.agency.id, since]; const add = (v: unknown) => `$${p.push(v)}`; const rule = restrictedSql(c.ctx, o.base, { p: add }); const from = placeOf(cursor); const after = from ? ` and (t.deleted_at, t.id) > (${add(from.at)}::timestamptz, ${add(from.id)}::uuid)` : '';
  const rows = await query<{ id: string; deleted_at: Date; at: string }>(`select t.id, t.deleted_at, t.deleted_at::text as at from ${tableOf(o.base)} t where t.agency_id = $1 and t.deleted_at >= $2${rule ? ` and ${rule}` : ''}${after} order by t.deleted_at, t.id limit ${limit + 1}`, p);
  const page = rows.slice(0, limit); const last = page[page.length - 1]; return { data: page.map((r) => ({ id: r.id, deleted_at: iso(r.deleted_at) })), next_cursor: rows.length > limit && last ? pointer({ at: last.at, id: last.id }) : null };
}

function values(o: ResolvedObject, given: Record<string, unknown>): Record<string, unknown> {
  const may = new Set(writableFields(o).map((f) => f.key)); for (const k of Object.keys(given)) if (!may.has(k) && k !== 'owner_id') throw fieldError(`fields.${k}`, o.fieldMap.has(k) ? `“${k}” is set by SupportSync and cannot be sent.` : `“${k}” is not a field of ${o.plural.toLowerCase()}.`); return given;
}
/** A request that arrives twice with the same Idempotency-Key makes one record: the second answer names the first one. */
export async function add(c: Caller, key: string, given: Record<string, unknown>, once: string | undefined): Promise<{ record: ApiRecord; repeated: boolean }> {
  const { object: o } = await typeFor(c, key, 'write'); const sent = values(o, given);
  if (once !== undefined) {
    if (!/^[\x21-\x7e]{8,200}$/.test(once)) throw fieldError('Idempotency-Key', 'Idempotency-Key: send 8 to 200 letters, digits or signs without spaces.'); const digest = createHash('sha256').update(JSON.stringify([key, given])).digest('hex');
    const [mine] = await query(`insert into api_once (agency_id, key_id, token, digest, object, at) values ($1,$2,$3,$4,$5,$6) on conflict (key_id, token) do nothing returning 1`, [c.agency.id, c.key.id, once, digest, key, now()]);
    if (!mine) {
      const [b] = await query<{ digest: string; record_id: string | null }>(`select digest, record_id from api_once where key_id = $1 and token = $2`, [c.key.id, once]); if (b?.digest !== digest) throw conflict('This Idempotency-Key was used for another request.');
      if (!b.record_id) throw conflict('The first request with this Idempotency-Key is still being worked on. Ask again in a moment.'); return { record: await one(c, key, b.record_id), repeated: true };
    }
  }
  try { const saved = await createFromOutside(c.ctx, key, sent, { reason: 'API' }); if (once !== undefined) await query(`update api_once set record_id = $3 where key_id = $1 and token = $2`, [c.key.id, once, saved.id]); return { record: (await shape(c, o, [saved]))[0]!, repeated: false }; }
  catch (e) { if (once !== undefined) await query(`delete from api_once where key_id = $1 and token = $2 and record_id is null`, [c.key.id, once]); throw e; }
}
export async function change(c: Caller, key: string, id: string, given: Record<string, unknown>, version: string | undefined): Promise<ApiRecord> {
  const { object: o } = await typeFor(c, key, 'write'); if (!isUuid(id)) throw notFound(o.label); return (await shape(c, o, [await updateFromOutside(c.ctx, key, id, values(o, given), { version, reason: 'API' })]))[0]!;
}
