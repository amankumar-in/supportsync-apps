// Where a rule's outside call may go (CUST-127): addresses the agency registered, each with the organization behind it. A call about a member goes only while a business associate
// agreement with that organization is in effect. What is sent stays the record's ID and the names of the changed fields.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, fieldError, notFound } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { registerSetupItem, recordSetupChange } from '../../platform/setup-history.js';
import { isAboutMember } from '../messaging/wording.js';

registerSetupItem({ kind: 'rule_destination', label: 'Destination of rules', permission: 'setup.integrations' });
registerSetupItem({ kind: 'rule_access', label: 'Access for rules', permission: 'automation.activate' });

export interface Destination { id: string; name: string; url: string; organization_id: string | null; active: boolean }
const LIVE = `select id, name, url, organization_id, active from auto_destination where agency_id = $1 and deleted_at is null`;
const host = (url: string) => { try { return new URL(url).host; } catch { return 'this address'; } };
/** Whether a business associate agreement with the organization covers the day. Another kind of agreement does not count. */
export async function baaState(agencyId: string, organizationId: string | null, today: string): Promise<{ current: boolean; ends: string | null }> {
  if (!organizationId) return { current: false, ends: null };
  const [a] = await query<{ ends: string | null; ok: boolean }>(`select least(expires_on, ended_on)::text as ends, (coalesce(starts_on, signed_on) <= $3::date and coalesce(expires_on, 'infinity'::date) >= $3::date and coalesce(ended_on, 'infinity'::date) > $3::date) as ok from o_partner_agreement where agency_id = $1 and organization_id = $2 and type = 'baa' and deleted_at is null order by 2 desc, coalesce(expires_on, 'infinity'::date) desc limit 1`, [agencyId, organizationId, today]);
  return { current: Boolean(a?.ok), ends: a?.ends ?? null };
}
/** The registered destination behind an action, or why the call does not go. `object`: what the rule is about. */
export async function destinationFor(ctx: Ctx, action: { destinationId?: string; url?: string }, object: string): Promise<{ to: Destination } | { why: string }> {
  const all = await query<Destination>(LIVE, [ctx.agency.id]); const to = all.find((d) => (action.destinationId ? d.id === action.destinationId : d.url.toLowerCase() === (action.url ?? '').toLowerCase()));
  if (!to) return { why: action.url && !action.destinationId ? `${host(action.url)} is not a registered destination. Add it on the Destinations tab.` : 'The destination no longer exists. Choose it again.' };
  if (!to.active) return { why: `The destination “${to.name}” is off.` };
  if (isAboutMember(object) && !(await baaState(ctx.agency.id, to.organization_id, agencyToday(ctx))).current) return { why: `“${to.name}” gets nothing about members: no business associate agreement with its organization is in effect.` };
  return { to };
}
const safe = (raw: string): string | null => {
  let url: URL; try { url = new URL(raw.trim()); } catch { return null; } const h = url.hostname.toLowerCase();
  return url.protocol !== 'https:' || url.username || url.password || h === 'localhost' || h === '[::1]' || /\.(local|internal|localhost)$/.test(h) || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) ? null : url.toString();
};
const usedBy = (agencyId: string, d: Destination) => query<{ name: string }>(`select name from auto_rule where agency_id = $1 and deleted_at is null and body::text like any($2::text[]) order by name`, [agencyId, [`%${d.id}%`, `%${d.url.replace(/[\\%_]/g, (c) => `\\${c}`)}%`]]);
const said = async (ctx: Ctx, d: Destination) => ({ Name: d.name, 'Web address': d.url, Organization: d.organization_id ? (await query<{ name: string }>(`select name from o_organization where agency_id = $1 and id = $2`, [ctx.agency.id, d.organization_id]))[0]?.name ?? '' : '', On: d.active ? 'Yes' : 'No' });

defineAction({ name: 'list_rule_destinations', title: 'List destinations of rules', description: 'Web addresses that automation rules may call, each with its organization, whether a business associate agreement is in effect, and the rules that call it.', effect: 'read', permission: ['automation.build'], input: z.object({}),
  run: async (ctx: Ctx) => ({ destinations: await Promise.all((await query<Destination & { organization: string | null }>(`select d.id, d.name, d.url, d.organization_id, d.active, o.name as organization from auto_destination d left join o_organization o on o.agency_id = d.agency_id and o.id = d.organization_id where d.agency_id = $1 and d.deleted_at is null order by d.name`, [ctx.agency.id])).map(async (d) => ({ ...d, baa: await baaState(ctx.agency.id, d.organization_id, agencyToday(ctx)), rules: (await usedBy(ctx.agency.id, d)).map((r) => r.name) }))) }) });
defineAction({ name: 'save_rule_destination', title: 'Save a destination of rules', description: 'Registers or changes a web address that automation rules may call.', effect: 'final', permission: ['setup.integrations'],
  input: z.object({ id: z.uuid().optional().describe('The destination to change; empty to add one'), name: z.string().max(80).describe('Its name'), url: z.string().max(500).describe('The https address that is called'), organization_id: z.uuid().nullish().describe('The organization that runs it. Needed for anything about members'), active: z.boolean().optional().describe('Whether rules may call it') }),
  run: async (ctx: Ctx, input) => {
    const name = input.name.trim(); if (!name) throw fieldError('name', 'Name is required.'); if (!input.url.trim()) throw fieldError('url', 'Web address is required.'); const url = safe(input.url); if (!url) throw fieldError('url', 'Enter a public address that starts with https://.');
    if (input.organization_id) await getRecord(ctx, 'organization', input.organization_id);
    const all = await query<Destination>(LIVE, [ctx.agency.id]); const before = input.id ? all.find((d) => d.id === input.id) : undefined; if (input.id && !before) throw notFound('Destination');
    if (all.some((d) => d.id !== input.id && d.url.toLowerCase() === url.toLowerCase())) throw fieldError('url', 'This address is already registered.');
    const v = [ctx.agency.id, name, url, input.organization_id ?? null, input.active ?? before?.active ?? true, now(), ctx.user.id];
    const [d] = before ? await query<Destination>(`update auto_destination set name = $2, url = $3, organization_id = $4, active = $5, updated_at = $6, updated_by = $7 where agency_id = $1 and id = $8 returning id, name, url, organization_id, active`, [...v, before.id])
      : await query<Destination>(`insert into auto_destination (agency_id, name, url, organization_id, active, created_at, created_by, updated_at, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$6,$7) returning id, name, url, organization_id, active`, v);
    await recordSetupChange(ctx, { kind: 'rule_destination', item: d!.id, label: name, before: before ? await said(ctx, before) : null, after: await said(ctx, d!) }); return { destination: d };
  } });
defineAction({ name: 'delete_rule_destination', title: 'Delete a destination of rules', description: 'Deletes a registered web address that no automation rule calls.', effect: 'final', permission: ['setup.integrations'], input: z.object({ id: z.uuid().describe('The destination') }),
  run: async (ctx: Ctx, { id }) => {
    const [d] = await query<Destination>(`${LIVE} and id = $2`, [ctx.agency.id, id]); if (!d) throw notFound('Destination'); const rules = await usedBy(ctx.agency.id, d);
    if (rules.length) throw conflict(`This destination is called by ${rules.map((r) => `“${r.name}”`).join(', ')}. Change ${rules.length === 1 ? 'that rule' : 'those rules'} first.`);
    await query(`update auto_destination set deleted_at = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, id, now()]); await recordSetupChange(ctx, { kind: 'rule_destination', item: id, label: d.name, before: await said(ctx, d), after: null }); return { ok: true };
  } });
