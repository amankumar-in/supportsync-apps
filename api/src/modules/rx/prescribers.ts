// Who may prescribe controlled substances. Identity is proofed outside the product and recorded here; one person records it and
// a different person grants the permission (21 CFR 1311.125). The DEA registration and state license are the credentials on the
// staff member's record, one per location. SupportSync has no third-party audit or certification under 21 CFR 1311.300.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { mayDo } from '../meds/settings.js';
import { logRx } from './log.js';
import { licenseOf } from '../workforce/license.js';
import { credentialsFor, type Credential } from './rules.js';

export const SETUP = 'rx_prescriber';
const manages = (ctx: Ctx) => { if (!ctx.can('rx.manage')) throw forbidden('Your role does not allow you to set up controlled substance access.'); };
export const twoStepOn = async (userId: string) => (await query<{ on: boolean | null }>(`select two_factor_enabled as on from "user" where id = $1`, [userId]))[0]?.on === true;
const nameOf = async (userId: string) => (await query<{ name: string }>(`select name from "user" where id = $1`, [userId]))[0]?.name ?? '';

export async function accessOf(agencyId: string, userId: string): Promise<{ id: string; status: string } | null> {
  const [row] = await query<{ id: string; status: string }>(`select id, status from o_rx_prescriber where agency_id = $1 and user_id = $2 and deleted_at is null order by (status = 'active') desc, created_at desc limit 1`, [agencyId, userId]);
  return row ?? null;
}

export async function setUpAccess(ctx: Ctx, input: { user_id: string; proofed_on: string; proofed_by: string; proofing_reference?: string | null }): Promise<RecordRow> {
  manages(ctx);
  if (input.user_id === ctx.user.id) throw badRequest('Another person must set up your own access.');
  if (!(await mayDo(ctx.agency.id, input.user_id, 'rx.prescribe'))) throw badRequest('Choose a prescriber whose role can approve prescriptions.');
  if (input.proofed_on > agencyToday(ctx)) throw badRequest('Identity proofing date can’t be in the future.');
  if (!input.proofed_by.trim()) throw badRequest('Identity proofed by is required.');
  const open = await accessOf(ctx.agency.id, input.user_id);
  if (open && open.status !== 'revoked') throw badRequest(open.status === 'active' ? 'This prescriber already has access.' : 'This prescriber is already waiting for a second person’s approval.');
  const row = await sysCreate(ctx, SETUP, { ...input, proofing_reference: input.proofing_reference ?? null, status: 'pending', requested_by: ctx.user.id, requested_at: now().toISOString() });
  await logRx(ctx, { kind: 'access_set_up', detail: `For ${await nameOf(input.user_id)}`, prescriber_id: input.user_id, controlled: true });
  return row;
}

export async function grantAccess(ctx: Ctx, id: string): Promise<RecordRow> {
  manages(ctx);
  const r = await getRecord(ctx, SETUP, id);
  if (r.status !== 'pending') throw badRequest('This request is no longer pending.');
  if (r.requested_by === ctx.user.id) throw badRequest('A second person must grant access. You set it up.');
  if (r.user_id === ctx.user.id) throw badRequest('You cannot grant your own access.');
  if (!(await mayDo(ctx.agency.id, String(r.user_id), 'rx.prescribe'))) throw badRequest('This person’s role can no longer approve prescriptions.');
  if (!(await twoStepOn(String(r.user_id)))) throw badRequest('The prescriber must turn on two-step verification first, in Settings under Password and security.');
  const saved = await sysUpdate(ctx, SETUP, id, { status: 'active', granted_by: ctx.user.id, granted_at: now().toISOString() });
  await logRx(ctx, { kind: 'access_granted', detail: `To ${await nameOf(String(r.user_id))}`, prescriber_id: String(r.user_id), controlled: true });
  return saved;
}

export async function revokeAccess(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  manages(ctx);
  const r = await getRecord(ctx, SETUP, id);
  if (r.status === 'revoked') throw badRequest('This access is already revoked.');
  if (!reason.trim()) throw badRequest('Reason is required.');
  const saved = await sysUpdate(ctx, SETUP, id, { status: 'revoked', revoked_by: ctx.user.id, revoked_at: now().toISOString(), revoke_reason: reason.trim() });
  await logRx(ctx, { kind: 'access_revoked', detail: `From ${await nameOf(String(r.user_id))}: ${reason.trim()}`, prescriber_id: String(r.user_id), controlled: true });
  return saved;
}

/** Who may write a prescription in California among the license types on file: physicians, and nurse practitioners and physician assistants through the drug orders
 *  their own sections allow (Business and Professions Code 4040(a)(2) with 2836.1 and 3502.1; Health and Safety Code 11150). Dentists, optometrists, midwives and the
 *  others the law names have no license type here, and a pharmacist prescribes only what 4052.1, 4052.2 and 4052.6 list, so none of them is accepted. */
export const PRESCRIBER_LICENSES = ['physician', 'np', 'psych_np', 'pa', 'psych_pa'];
/** Why this person cannot sign any prescription here, or nothing. */
export async function prescriberProblem(ctx: Ctx, userId: string): Promise<string | null> {
  const { problem } = await licenseOf(ctx, userId, { types: PRESCRIBER_LICENSES }); return problem ? `Prescribing requires a license with prescriptive authority. ${problem}` : null;
}

export const credentialRows = (agencyId: string, userId: string) => query<Credential & Record<string, unknown>>(
  `select id, type, name, identifier, state, site_id, issue_date::text as issue_date, expiry_date::text as expiry_date, verification_status from o_staff_credential where agency_id = $1 and user_id = $2 and deleted_at is null and type in ('dea','professional_license') order by expiry_date desc nulls last`, [agencyId, userId]);

/** The DEA registration and license to use at this location, or why a controlled prescription cannot be signed here. */
export async function controlledCredentials(ctx: Ctx, userId: string, siteId: string | null) {
  if (!siteId) return { problem: 'Prescribing location is required for a controlled substance.' };
  const [site] = await query<{ id: string; name: string; state: string | null }>(`select id, name, state from o_site where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, siteId]);
  if (!site) return { problem: 'The prescribing location was not found.' };
  return credentialsFor(await credentialRows(ctx.agency.id, userId), site, agencyToday(ctx));
}

/** Every prescriber with their access, and the registrations on file for each location. */
export async function listPrescribers(ctx: Ctx) {
  if (!ctx.can('rx.manage') && !ctx.can('rx.prescribe')) throw forbidden();
  const mine = ctx.can('rx.manage') ? null : ctx.user.id;
  const people = await query<{ id: string; name: string; two_step: boolean | null }>(
    `select u.id, u.name, u.two_factor_enabled as two_step from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'rx.prescribe' = any(held_permissions(m.agency_id, m.user_id)) and ($2::text is null or u.id = $2) order by u.name`, [ctx.agency.id, mine]);
  const sites = new Map((await query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and deleted_at is null`, [ctx.agency.id])).map((s) => [s.id, s.name]));
  const today = agencyToday(ctx);
  return Promise.all(people.map(async (p) => {
    const [access] = await query<Record<string, unknown>>(
      `select a.id, a.status, a.proofed_on::text as proofed_on, a.proofed_by, a.requested_by, (select name from "user" where id = a.requested_by) as requested_by_name, (select name from "user" where id = a.granted_by) as granted_by_name, a.granted_at from o_rx_prescriber a where a.agency_id = $1 and a.user_id = $2 and a.deleted_at is null order by (a.status = 'active') desc, a.created_at desc limit 1`, [ctx.agency.id, p.id]);
    const credentials = (await credentialRows(ctx.agency.id, p.id)).map((c) => ({ id: c.id, type: c.type, number: c.identifier, location: c.site_id ? sites.get(c.site_id) ?? '' : '', expires_on: c.expiry_date, expired: Boolean(c.expiry_date && c.expiry_date < today), verified: c.verification_status === 'verified' }));
    return { id: p.id, name: p.name, two_step: p.two_step === true, access: access ?? null, credentials };
  }));
}
