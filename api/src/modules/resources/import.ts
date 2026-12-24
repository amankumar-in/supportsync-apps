// Directory listings from a spreadsheet (EXCH-192), through the import every record type uses: preview, possible duplicates, rows not loaded, undo. Needs are written by name, hours as people write them,
// and the organization by its name. A listing keeps the file it came from, the day it was loaded and its number in that file; nobody has verified it yet.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../lib/errors.js';
import { checkRecord, createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import { sysUpdate } from '../clinical/common.js';
import type { ImportOptions } from '../imports/types.js';
import { readHours } from './hours.js';
import { TRANSLATED } from './share.js';

type Data = Record<string, unknown>;
const NAMES: Record<string, string> = { description: 'Services offered', eligibility: 'Eligibility requirements', documents_needed: 'Documents to bring', how_to_apply: 'How to apply', cost_note: 'Notes on cost', hours_note: 'Notes on hours' };
export function listingFields(all: FieldDef[]): FieldDef[] {
  const as = (key: string, label: string, required = false): FieldDef => ({ key, label, type: 'text', required });
  return [...all.filter((x) => !['needs', 'hours', 'translations', 'organization_id', 'source_key', 'owner_id'].includes(x.key)), as('needs', 'Needs', true), as('organization', 'Organization'), as('hours', 'Hours'), as('source_key', 'Source ID'), ...TRANSLATED.map((k) => as(`es_${k}`, `${NAMES[k]} (Spanish)`))];
}
/** The cells of one row as the values of a listing. */
async function listingOf(ctx: Ctx, d: Data): Promise<{ values: Data; key: string | null }> {
  const { needs, organization, hours, source_key, ...rest } = d; const values: Data = Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith('es_'))); const word = (v: unknown) => String(v ?? '').trim();
  if (word(needs)) {
    const list = await query<{ id: string; name: string; name_es: string | null; code: string | null }>(`select id, name, name_es, code from o_need_category where agency_id = $1 and deleted_at is null and status = 'active'`, [ctx.agency.id]); const found: string[] = [];
    for (const w of word(needs).split(/[;|,]/).map((x) => x.trim()).filter(Boolean)) { const hit = list.find((n) => [n.name, n.name_es, n.code].some((x) => x?.toLowerCase() === w.toLowerCase())); if (!hit) throw fieldError('needs', `Needs: “${w}” is not one of your need categories.`); if (!found.includes(hit.id)) found.push(hit.id); }
    values.needs = found;
  }
  if (word(hours)) { const read = readHours(word(hours)); if (read) values.hours = read; else values.hours_note = [word(hours), word(rest.hours_note)].filter(Boolean).join('. ').slice(0, 300); }
  if (word(organization)) { const rows = await query<{ id: string }>(`select id from o_organization where agency_id = $1 and deleted_at is null and lower(name) = lower($2) limit 2`, [ctx.agency.id, word(organization)]); if (rows.length > 1) throw fieldError('organization', `Organization: more than one is named “${word(organization)}”. Use a name that is not used twice.`); if (rows[0]) values.organization_id = rows[0].id; }
  const es = Object.fromEntries(TRANSLATED.map((k) => [k, word(d[`es_${k}`])]).filter(([, v]) => v)); if (Object.keys(es).length) values.translations = { spanish: es };
  return { values, key: word(source_key) || null };
}
/** What a person should know about a row that loads all the same. */
export async function listingNotes(ctx: Ctx, d: Data): Promise<Array<{ field: string; message: string }>> {
  const out: Array<{ field: string; message: string }> = []; const name = String(d.organization ?? '').trim(); const { values } = await listingOf(ctx, d);
  if (name && !values.organization_id) {
    const { findDuplicates } = await import('../../routes/crm.js'); const [like] = await findDuplicates(ctx, 'organization', { name, phone: d.phone, email: d.email });
    out.push({ field: 'organization', message: like ? `“${name}” looks like ${like.name}, one of your organizations. The listing is loaded without a link.` : `“${name}” is not one of your organizations. The listing is loaded without a link.` });
  }
  if (d.hours && !values.hours) out.push({ field: 'hours', message: 'The hours could not be read by day. They are kept as a note.' }); return out;
}
const merged = async (ctx: Ctx, id: string | null, v: Data): Promise<Data> => { if (!id || !v.translations) return v; const old = ((await getRecord(ctx, 'resource', id)).translations ?? {}) as Record<string, Data>; const next = (v.translations as Record<string, Data>).spanish; return { ...v, translations: { ...old, spanish: { ...(old.spanish ?? {}), ...next } } }; };
export const checkListing = async (ctx: Ctx, id: string | null, data: Data, _o: ImportOptions, reason: string) => checkRecord(ctx, 'resource', id, await merged(ctx, id, (await listingOf(ctx, data)).values), { reason });
export async function saveListing(ctx: Ctx, id: string | null, data: Data, options: ImportOptions, reason: string): Promise<{ id: string }> {
  const { values, key } = await listingOf(ctx, data); const how = { reason, quiet: !options.automations }; const saved = id ? await updateRecord(ctx, 'resource', id, await merged(ctx, id, values), how) : await createRecord(ctx, 'resource', values, how);
  await sysUpdate(ctx, 'resource', saved.id, { source: options.file ?? 'Imported from a file', loaded_at: now().toISOString(), ...(key ? { source_key: key } : {}), ...(id ? {} : { verified_on: null, verified_by: null, verified_how: null }) }, reason); return { id: saved.id };
}
