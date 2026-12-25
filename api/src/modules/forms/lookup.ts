// Lookup questions: choosing a record inside a form. A form shows nobody more than their role does: the search and the chosen record pass the
// same access rules as the record's own screen, and someone filling a form as a member, on the website or through a link, has no search at all.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { requireMember, type Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing, notFound } from '../../lib/errors.js';
import { getRecord, lookupSearch } from '../../platform/engine.js';
import { allFields, type Answers, type FormDefinition, type FormField } from '../clinical/forms-eval.js';

export const LOOKUPS = ['member', 'organization', 'contact', 'user', 'diagnosis', 'medication', 'service_code'] as const;
const HIDDEN = 'Restricted';
type Chosen = { id?: unknown; name?: unknown };
const chosen = (value: unknown): Chosen | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Chosen) : null);
const lookups = (def: FormDefinition) => allFields(def).filter((f): f is FormField & { lookup: NonNullable<FormField['lookup']> } => f.type === 'lookup' && Boolean(f.lookup));

/** Staff are not records with access rules of their own; every other kind needs the role's right to view it. */
const mayView = (ctx: Ctx, object: string) => object === 'user' || ctx.can(`${object}.view`);
const search = (ctx: Ctx, object: string, q: string, filters: Parameters<typeof lookupSearch>[4] = []) => lookupSearch(ctx, object, q, 20, filters, false);

/** A service code is read with the name of its service: "H2015 U7 · Community supports". Nothing else of it, and never a price. */
async function named(ctx: Ctx, rows: Array<{ id: string; name: string; subtitle?: string | null }>) {
  const found = await query<{ id: string; name: string | null }>(`select id, name from o_service_code where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, rows.map((r) => r.id)]);
  const of = new Map(found.map((r) => [r.id, r.name]));
  return rows.map((r) => ({ id: r.id, name: [r.name, of.get(r.id)].filter(Boolean).join(' · '), subtitle: null }));
}
const find = async (ctx: Ctx, object: string, q: string, filters: Parameters<typeof lookupSearch>[4] = []) => {
  const rows = await search(ctx, object, q, filters);
  return object === 'service_code' ? named(ctx, rows) : rows;
};

async function seen(ctx: Ctx, object: string, id: string): Promise<{ id: string; name: string } | null> {
  if (!mayView(ctx, object)) return null;
  if (object === 'user') return (await find(ctx, object, '', [{ field: 'id', op: 'eq', value: id }]).catch(() => []))[0] ?? null;
  const record = await getRecord(ctx, object, id).then((r) => ({ id: r.id, name: String(r._name ?? '') })).catch(ifMissing(null));
  return record && object === 'service_code' ? (await named(ctx, [record]))[0]! : record;
}

/** What a save may hold: a record its author can see, under that record's own name. One they can't see and didn't change stays as it was. */
export async function checkLookups(ctx: Ctx, def: FormDefinition, current: Answers, next: Answers): Promise<Answers> {
  const out = { ...next };
  for (const field of lookups(def)) {
    const value = chosen(out[field.key]); if (!value) continue;
    const before = chosen(current[field.key]);
    if (value.id === '' && value.name === HIDDEN && before) { out[field.key] = before; continue; }
    if (before && before.id === value.id) { out[field.key] = before; continue; }
    const record = typeof value.id === 'string' ? await seen(ctx, field.lookup.object, value.id) : null;
    if (!record) throw badRequest(`Choose a record you can see for “${typeof field.label === 'string' ? field.label : field.label.en}”.`);
    out[field.key] = { id: record.id, name: record.name };
  }
  return out;
}

/** The answers as this person may read them: a chosen record they can't see shows as restricted. */
export async function hideLookups(ctx: Ctx, def: FormDefinition, answers: Answers): Promise<Answers> {
  const out = { ...answers };
  // A file that was filed under the wrong person and taken off is not named here any more.
  const files = allFields(def).filter((f) => f.type === 'file' && Array.isArray(out[f.key])); const names = files.flatMap((f) => (out[f.key] as Array<{ id?: unknown }>).map((x) => String(x?.id ?? '')));
  if (names.length) { const { removedAmong } = await import('../documents/misfiled.js'); const gone = await removedAmong(ctx.agency.id, 'form_response', names); if (gone.size) for (const f of files) out[f.key] = (out[f.key] as Array<{ id?: unknown }>).filter((x) => !gone.has(String(x?.id ?? ''))) as never; }
  for (const field of lookups(def)) {
    const value = chosen(out[field.key]);
    if (value && (typeof value.id !== 'string' || !(await seen(ctx, field.lookup.object, value.id)))) out[field.key] = { id: '', name: HIDDEN };
  }
  return out;
}

/** A member types words where staff choose a record: nothing they send can name one. */
export function wordsOnly(def: FormDefinition, answers: Answers): Answers {
  const out = { ...answers };
  for (const field of allFields(def)) if (field.type === 'lookup' && chosen(out[field.key])) delete out[field.key];
  return out;
}

export function lookupRoutes(app: FastifyInstance) {
  app.get('/api/forms/lookup/:object', async (request) => {
    const ctx = await requireMember(request);
    const object = z.string().parse((request.params as { object: string }).object);
    if (!(LOOKUPS as readonly string[]).includes(object)) throw notFound('Record type');
    if (!mayView(ctx, object)) throw forbidden('Your role does not allow you to see these records.');
    const { q } = z.object({ q: z.string().max(120).default('') }).parse(request.query);
    return { options: await find(ctx, object, q) };
  });
}
