// The values of a picklist: put in place, back to the standard, and back to an earlier version. Precedent: Salesforce global value sets.
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { tableOf } from '../../platform/ddl.js';
import { agencyObjects, invalidateAgencySetup, resolveObject, type ResolvedObject } from '../../platform/engine.js';
import { allObjects, getPicklist } from '../../platform/registry.js';
import { recordSetupChange, registerSetupItem, type SetupSource, type SetupState } from '../../platform/setup-history.js';
import { refreshResults, stageListProblem } from '../../platform/stages.js';
import type { FieldDef, PicklistOption } from '../../platform/types.js';
import { LIST_PLACES, lockReason, STAGE_LISTS } from './picklist-facts.js';

const ownOptions = async (agencyId: string, key: string) => (await query<{ options: PicklistOption[] }>(`select options from picklist_override where agency_id = $1 and key = $2`, [agencyId, key]))[0]?.options;
/** What people call a list: its own name, or the field the agency made it for. */
export async function listName(agencyId: string, key: string): Promise<string> {
  const base = getPicklist(key); if (base) return base.label; const [, object, field] = key.split('.');
  const [row] = await query<{ label: string }>(`select label from custom_field where agency_id = $1 and object = $2 and key = $3`, [agencyId, object ?? '', field ?? '']); return row?.label ?? 'Picklist';
}
/** The fields of records that offer the list. */
export const fieldsWith = async (agencyId: string, key: string): Promise<Array<{ object: ResolvedObject; field: FieldDef }>> => (await agencyObjects(agencyId)).flatMap((object) => [...object.fieldMap.values()].filter((f) => f.picklist === key && !f.sql).map((field) => ({ object, field })));
/** How many records hold each value, field by field. Deleted records count: they can be restored. */
export async function recordsWith(agencyId: string, key: string): Promise<Array<{ object: ResolvedObject; field: FieldDef; value: string; n: number }>> {
  const all = await Promise.all((await fieldsWith(agencyId, key)).map(async ({ object, field }) => {
    const many = field.type === 'multipicklist'; const v = field.custom ? (many ? `jsonb_array_elements_text(case when jsonb_typeof(t.custom->'${field.key}') = 'array' then t.custom->'${field.key}' else '[]'::jsonb end)` : `t.custom->>'${field.key}'`) : many ? `unnest(t."${field.key}")` : `t."${field.key}"`;
    const rows = await query<{ value: string | null; n: number }>(`select value, count(*)::int as n from (select ${v} as value from ${tableOf(object.key)} t where t.agency_id = $1) x where value is not null group by value`, [agencyId]);
    return rows.map((r) => ({ object, field, value: r.value!, n: r.n }));
  })); return all.flat();
}
const datesProblem = (o: PicklistOption) => (o.start_date && o.end_date && o.end_date < o.start_date ? `${o.label}: the end date must not be before the start date.` : null);
/** Null puts the standard values back. A value that records may hold never disappears: it stays on the list and is no longer offered. */
export async function applyPicklist(ctx: Ctx, key: string, state: SetupState, how: { source: SetupSource; note?: string | null }): Promise<void> {
  const base = getPicklist(key); if (!base && !key.startsWith('custom.')) throw notFound('Picklist'); if (base?.locked) throw forbidden(`These values cannot be changed. ${lockReason(key)}`);
  if (!base && !state) throw badRequest('Only standard lists can be reset.');
  const live = await ownOptions(ctx.agency.id, key); // What the screen was told about today (out of use because of its dates) is not a change of the value.
  const options = ((state?.options as PicklistOption[] | undefined) ?? base!.options).map(({ dated, ...o }) => (dated ? { ...o, active: true } : o)); const seen = new Set(options.map((o) => o.value));
  for (const o of [...(base?.options ?? []), ...(state && how.source === 'change' ? [] : live ?? [])]) if (!seen.has(o.value)) { seen.add(o.value); options.push({ ...o, active: false }); }
  for (const o of options) { const wrong = datesProblem(o); if (wrong) throw fieldError('end_date', wrong); if (STAGE_LISTS[key] && (o.start_date || o.end_date)) throw badRequest('A stage has no start or end date. Deactivate it when it is no longer used.'); }
  if ((!base || base.options.length) && !options.some((o) => o.active !== false)) throw badRequest('A picklist needs at least one active value.');
  // A value the agency added can only go when nothing holds it.
  const gone = state && how.source === 'change' ? (live ?? []).filter((o) => !seen.has(o.value)) : [];
  if (gone.length) {
    if (LIST_PLACES[key]) throw badRequest(`${gone[0]!.label} may be on file. Deactivate it instead.`);
    const held = await recordsWith(ctx.agency.id, key); for (const o of gone) { const n = held.filter((h) => h.value === o.value).reduce((a, h) => a + h.n, 0); if (n) throw badRequest(`${o.label} is on ${count(n, 'record')}. Deactivate it instead.`); }
  }
  // A field that is filled in with a value nobody can choose would stop every new record.
  const offNow = options.filter((o) => o.active === false && (live ?? base?.options ?? []).find((w) => w.value === o.value)?.active !== false).map((o) => o.value);
  if (offNow.length && state) for (const { object, field } of await fieldsWith(ctx.agency.id, key)) { const at = [field.default].flat().find((v) => offNow.includes(v as string)); if (at) throw badRequest(`${options.find((o) => o.value === at)!.label} is the default of ${field.label} on ${object.plural}. Change the default first.`); }
  // A stage can only ask for fields the record has. One the server never lets a person fill would stop everybody.
  const staged = options.some((o) => o.required?.length) ? await Promise.all(allObjects().filter((o) => o.stageField && o.fields.some((f) => f.key === o.stageField && f.picklist === key)).map((o) => resolveObject(ctx.agency.id, o.key))) : [];
  for (const o of options) for (const need of o.required ?? []) if (!staged.some((s) => s.fields.some((f) => f.key === need && !f.readOnly))) throw badRequest(`${o.label}: a required field is no longer on the record. Remove it from the stage.`);
  const wrong = stageListProblem(key, options); if (wrong) throw badRequest(wrong);
  const standard = Boolean(!state && base && options.length === base.options.length);
  await transaction(async (q) => {
    if (standard) await q(`delete from picklist_override where agency_id = $1 and key = $2`, [ctx.agency.id, key]);
    else await q(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, key) do update set options = excluded.options, updated_at = excluded.updated_at`, [ctx.agency.id, key, JSON.stringify(options), now()]);
    await recordSetupChange(ctx, { kind: 'picklist', item: key, label: await listName(ctx.agency.id, key), before: live ? { options: live } : null, after: standard ? null : { options }, ...how }, q);
  });
  invalidateAgencySetup(ctx.agency.id); await refreshResults(ctx.agency.id, key, options);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `${state ? 'Changed' : 'Reset'} the picklist ${await listName(ctx.agency.id, key)}`, ip: ctx.ip });
}
registerSetupItem({ kind: 'picklist', label: 'Picklist', permission: 'setup.customize', read: async (ctx, key) => { const o = await ownOptions(ctx.agency.id, key); return o ? { options: o } : null; }, apply: applyPicklist });
