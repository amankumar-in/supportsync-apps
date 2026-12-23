// The values of a picklist: put in place, back to the standard, and back to an earlier version. Precedent: Salesforce global value sets.
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup, resolveObject } from '../../platform/engine.js';
import { allObjects, getPicklist } from '../../platform/registry.js';
import { recordSetupChange, registerSetupItem, type SetupSource, type SetupState } from '../../platform/setup-history.js';
import { refreshResults, stageListProblem } from '../../platform/stages.js';
import type { PicklistOption } from '../../platform/types.js';

const ownOptions = async (agencyId: string, key: string) => (await query<{ options: PicklistOption[] }>(`select options from picklist_override where agency_id = $1 and key = $2`, [agencyId, key]))[0]?.options;
/** What people call a list: its own name, or the field the agency made it for. */
export async function listName(agencyId: string, key: string): Promise<string> {
  const base = getPicklist(key); if (base) return base.label; const [, object, field] = key.split('.');
  const [row] = await query<{ label: string }>(`select label from custom_field where agency_id = $1 and object = $2 and key = $3`, [agencyId, object ?? '', field ?? '']); return row?.label ?? 'Picklist';
}
/** Null puts the standard values back. A value that records may hold never disappears: it stays on the list and is no longer offered. */
export async function applyPicklist(ctx: Ctx, key: string, state: SetupState, how: { source: SetupSource; note?: string | null }): Promise<void> {
  const base = getPicklist(key); if (!base && !key.startsWith('custom.')) throw notFound('Picklist'); if (base?.locked) throw forbidden('This list follows an outside standard or drives the software’s own steps, so its values are fixed.');
  if (!base && !state) throw badRequest('Only standard lists can be reset.');
  const live = await ownOptions(ctx.agency.id, key); const options = [...((state?.options as PicklistOption[] | undefined) ?? base!.options)]; const seen = new Set(options.map((o) => o.value));
  for (const o of [...(base?.options ?? []), ...(state && how.source === 'change' ? [] : live ?? [])]) if (!seen.has(o.value)) { seen.add(o.value); options.push({ ...o, active: false }); }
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
