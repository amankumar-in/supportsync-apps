// Whether member information may be sent to an organization electronically: an agreement on file that covers today, or, where the agency's counsel said so in writing, the member's consent alone.
// Referrals made by phone, in person or by mail stay possible without one (EXCH-195). The organization's own four agreement fields are a copy of the newest BAA and MOU here.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { logFailure } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, onRecordEvent, picklistOptions, updateRecord } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { systemCtx } from '../workflow/store.js';
import { referralSettings } from './settings.js';

/** Ways of sending that leave through a wire. The keys are those of the lists `share_route` and `partner_route_kind`. */
export const ELECTRONIC = new Set(['secure_message', 'fax', 'secure_email', 'plan_portal', 'portal', 'health_information_exchange', 'hie', 'secure_link']);
/** The kind of confirmed route a way of sending needs. Phone, in person and "other" need none. */
export const ROUTE_OF: Record<string, string[]> = { fax: ['fax'], secure_email: ['secure_email'], secure_link: ['secure_link'], mail: ['mail'], health_information_exchange: ['hie'], secure_message: ['hie', 'portal'], plan_portal: ['portal'] };

export interface AgreementState { state: 'current' | 'expired' | 'none'; type: string | null; expires_on: string | null }
export async function agreementOf(agencyId: string, organizationId: string, today: string): Promise<AgreementState> {
  const rows = await query<{ type: string; expires_on: string | null; ok: boolean }>(
    `select type, least(expires_on, ended_on)::text as expires_on, (coalesce(starts_on, signed_on) <= $3::date and coalesce(expires_on, 'infinity'::date) >= $3::date and coalesce(ended_on, 'infinity'::date) > $3::date) as ok
       from o_partner_agreement where agency_id = $1 and organization_id = $2 and deleted_at is null order by 3 desc, coalesce(expires_on, 'infinity'::date) desc`, [agencyId, organizationId, today]);
  const one = rows[0]; return one ? { state: one.ok ? 'current' : 'expired', type: one.type, expires_on: one.expires_on } : { state: 'none', type: null, expires_on: null };
}
/** Why nothing with member information may go to this organization electronically today, or null. */
export async function electronicProblem(ctx: Ctx, organizationId: string | null | undefined, today: string): Promise<string | null> {
  if (!organizationId) return 'Choose the organization from your organizations: referrals are sent electronically only to one with an agreement on file.';
  if ((await query(`select 1 from o_organization where agency_id = $1 and id = $2 and status = 'inactive'`, [ctx.agency.id, organizationId])).length) return 'This organization is inactive. Nothing is sent to it electronically.';
  const a = await agreementOf(ctx.agency.id, organizationId, today); if (a.state === 'current') return null;
  return `${a.state === 'expired' ? `The agreement with this organization ended${a.expires_on ? ` on ${usDay(a.expires_on)}` : ''}.` : 'No agreement with this organization is on file.'} Member information can’t be sent electronically. Refer by phone or in person, or add the agreement.`;
}
/** The confirmed address or number something about a member goes to, or the field that is wrong. Phone, in person and "other" need none. */
export async function confirmedRoute(ctx: Ctx, i: { organizationId?: string | null; route: string; routeId?: string | null }): Promise<string | null> {
  if (ELECTRONIC.has(i.route)) {
    if (!i.organizationId) throw fieldError('organization_id', 'Organization is required to send electronically: the agreement and the confirmed address are kept with it.');
    const a = await agreementOf(ctx.agency.id, i.organizationId, agencyToday(ctx));
    if (a.state !== 'current') throw fieldError('route', `${a.state === 'expired' ? `The agreement with this organization ended${a.expires_on ? ` on ${usDay(a.expires_on)}` : ''}.` : 'No agreement with this organization is on file.'} Choose another submission method, or add the agreement.`);
  }
  const kinds = ROUTE_OF[i.route]; if (!kinds) return null;
  const routes = i.organizationId ? (await routesOf(ctx.agency.id, i.organizationId)).filter((x) => kinds.includes(x.kind)) : [];
  // A letter by mail to a person or an office without a record goes to the address on its envelope.
  if (!i.organizationId) return null;
  const one = i.routeId ? routes.find((x) => x.id === i.routeId) : routes.length === 1 ? routes[0] : null;
  if (!one) throw fieldError(routes.length ? 'route_id' : 'route', routes.length ? 'Confirmed address or number is required.' : 'No confirmed address or number of this kind is on file for this organization. Add it under Referral routes on the organization.');
  return one.id;
}
export interface RouteRow { id: string; kind: string; value: string; contact_id: string | null; confirmed_on: string; confirmed_with: string }
export const routesOf = (agencyId: string, organizationId: string) => query<RouteRow>(`select id, kind, value, contact_id, confirmed_on::text, confirmed_with from o_partner_route where agency_id = $1 and organization_id = $2 and deleted_at is null and status = 'active' order by confirmed_on desc`, [agencyId, organizationId]);

/** The copy on the organization, which the renewal tasks (crm/follow-ups.ts), lists and reports read. */
async function copyToOrganization(agencyId: string, organizationId: string): Promise<void> {
  const rows = await query<{ type: string; expires_on: string | null }>(`select distinct on (type) type, expires_on::text from o_partner_agreement where agency_id = $1 and organization_id = $2 and type in ('baa', 'mou') and deleted_at is null and ended_on is null order by type, coalesce(expires_on, 'infinity'::date) desc`, [agencyId, organizationId]);
  const [org] = await query<Record<string, unknown>>(`select id, baa_on_file, baa_expires::text, mou_on_file, mou_expires::text from o_organization where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, organizationId]); if (!org) return;
  const patch: Record<string, unknown> = {}; for (const t of ['baa', 'mou']) { const a = rows.find((x) => x.type === t); if (Boolean(org[`${t}_on_file`]) !== Boolean(a)) patch[`${t}_on_file`] = Boolean(a); if ((org[`${t}_expires`] ?? null) !== (a?.expires_on ?? null)) patch[`${t}_expires`] = a?.expires_on ?? null; }
  if (Object.keys(patch).length) await updateRecord(await systemCtx(agencyId), 'organization', organizationId, patch, { system: true });
}
onRecordEvent(async ({ ctx, object, record, changes }) => {
  if (object !== 'partner_agreement') return;
  await agreementUpkeep(await systemCtx(ctx.agency.id)).catch(logFailure('Renewal task of an agreement'));
  for (const id of new Set([record.organization_id, changes?.organization_id?.from].filter(Boolean) as string[])) await copyToOrganization(ctx.agency.id, id).catch(logFailure('Agreement on the organization'));
});

/** Every agreement but the BAA and the MOU (crm/follow-ups.ts asks for those) gets its renewal task when its end is near, and loses it when it was renewed or ended early (EXCH-195). */
export async function agreementUpkeep(ctx: Ctx): Promise<void> {
  const today = agencyToday(ctx); const days = referralSettings(ctx.agency.settings).agreement_days; const near = addDays(today, days);
  const rows = await query<{ id: string; type: string; expires_on: string; name: string; owner_id: string | null; organization_id: string; renewed: boolean; open: boolean; asked: boolean }>(
    `select a.id, a.type, a.expires_on::text, o.name, o.owner_id, o.id as organization_id, t.open, t.asked,
            (a.ended_on is not null or o.status = 'inactive' or exists (select 1 from o_partner_agreement b where b.organization_id = a.organization_id and b.type = a.type and b.id <> a.id and b.deleted_at is null and b.ended_on is null and coalesce(b.expires_on, 'infinity'::date) > a.expires_on)) as renewed
       from o_partner_agreement a join o_organization o on o.id = a.organization_id and o.deleted_at is null
       cross join lateral (select coalesce(bool_or(status not in ('done', 'cancelled')), false) as open, coalesce(bool_or(due_date = a.expires_on), false) as asked from o_task where agency_id = a.agency_id and source_key = 'partner_agreement:' || a.id and deleted_at is null) t
      where a.agency_id = $1 and a.deleted_at is null and a.type not in ('baa', 'mou') and a.expires_on is not null and (a.expires_on <= $2::date or t.open)`, [ctx.agency.id, near]);
  const label = await picklistOptions(ctx.agency.id, 'partner_agreement_type');
  for (const a of rows) {
    const key = `partner_agreement:${a.id}`; if (a.renewed || a.expires_on > near) { if (a.open) await closeTask(ctx, key); continue; }
    if (!a.asked) await createTask(ctx, { subject: `Renew the agreement with ${a.name}: ${label.find((o) => o.value === a.type)?.label ?? 'Agreement'}`, short: 'Renew the agreement', about: a.name, due_date: a.expires_on, assignee_id: (await officerFor(ctx.agency.id)) ?? a.owner_id, source: 'crm', source_key: key, links: { organization_id: a.organization_id } });
  }
}

/** Once: the two agreements an organization held as yes and a date become agreements of their own. The signed date was never asked, so the day it was recorded stands in its note. */
export async function adoptAgreements(): Promise<number> {
  let n = 0; const rows = await query<{ id: string; agency_id: string; created: string; baa_on_file: boolean | null; baa_expires: string | null; mou_on_file: boolean | null; mou_expires: string | null }>(
    `select o.id, o.agency_id, agency_day(o.agency_id, o.created_at)::text as created, o.baa_on_file, o.baa_expires::text, o.mou_on_file, o.mou_expires::text from o_organization o
      where o.deleted_at is null and (o.baa_on_file or o.mou_on_file) and not exists (select 1 from o_partner_agreement a where a.organization_id = o.id) limit 5000`);
  for (const o of rows) for (const t of ['baa', 'mou'] as const) {
    if (!o[`${t}_on_file`]) continue; const ends = o[`${t}_expires`]; const signed = ends && ends < o.created ? ends : o.created;
    // One organization whose dates do not fit is left for a person; the others get theirs.
    const made = await createRecord(await systemCtx(o.agency_id), 'partner_agreement', { organization_id: o.id, type: t, signed_on: signed, expires_on: ends, notes: 'Taken from the organization’s record. The signed date is not known: this is the day the record was made.' }, { system: true, quiet: true }).catch(logFailure('Agreement of one organization could not be made a record')); if (made) n += 1;
  }
  return n;
}

/** What a person needs to choose how to send a referral: whether anything may go electronically today, and the confirmed addresses and numbers. */
defineAction({
  name: 'get_referral_routes', title: 'Get referral routes of an organization', effect: 'read', permission: ['organization.view'], description: 'Whether member information may be sent to an organization electronically today, and the confirmed routes for referrals to it.',
  input: z.object({ organization_id: z.uuid().describe('The organization.') }),
  run: async (ctx, i) => { await getRecord(ctx, 'organization', i.organization_id); const today = agencyToday(ctx); const problem = await electronicProblem(ctx, i.organization_id, today); return { agreement: await agreementOf(ctx.agency.id, i.organization_id, today), problem, /** Without an agreement a secure link may still rest on the member's consent, where counsel said so; the sending step checks it. */ link_problem: referralSettings(ctx.agency.settings).without_agreement.answer === 'allowed' ? null : problem, electronic: [...ELECTRONIC], kinds: ROUTE_OF, routes: await routesOf(ctx.agency.id, i.organization_id) }; },
});
