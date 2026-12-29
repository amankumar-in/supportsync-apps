// Turning a lead into a member with a referral, or into an organization, contact and opportunity (precedent: Salesforce lead conversion).
// Nothing is typed twice, what the person agreed to goes along, and a person or organization that is already on file is used again.
import { finishedSql, currentSql } from '../eligibility/latest.js';
import { holdersOf } from '../../platform/by-role.js';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, logFailure, needs as needs2 } from '../../lib/errors.js';
import { createRecord, getRecord, onRecordEvent, picklistOptions, updateRecord } from '../../platform/engine.js';
import { defineAction } from '../../platform/actions.js';
import { getObject } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { openCoverage } from '../billing/lines.js';
import { createTask } from '../clinical/common.js';
import { carryLeadChecks, runCheck } from '../eligibility/service.js';
import { carryCampaigns } from './campaigns.js';
import { carryAttempts } from './contact-log.js';
import { mappedValues, type Target } from './field-map.js';
import { knownPerson, onlyMissing } from './inquiries.js';
import { bringAlong, bringToPartner, endLeadWork } from './moves.js';
import '../../platform/made-by.js';

export const convertInput = z.object({
  mode: z.enum(['member', 'partner']),
  existingMemberId: z.string().uuid().optional(), programId: z.string().uuid().optional(), payerId: z.string().uuid().optional(), dateOfBirth: z.string().optional(), lastName: z.string().max(255).optional(),
  /** Possible duplicates the person could not decide on: the new record stays apart and a supervisor looks. */
  unsureIds: z.array(z.string().uuid()).max(20).optional(),
  existingOrganizationId: z.string().uuid().optional(), organizationName: z.string().max(255).optional(), createOpportunity: z.boolean().optional(), opportunityName: z.string().max(255).optional(),
});
type Input = z.infer<typeof convertInput>;

const opt = (value: unknown) => (value === null || value === undefined || value === '' ? undefined : value);
/** Everything that is missing, said at once. */
const needs = (missing: string[], what = 'this lead can be converted') => { if (missing.length) throw badRequest(`Before ${what}, add ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0]}.`); };

/** Who sent the person, in the words of the referral. */
const ORIGIN: Record<string, string> = { hospital_referral: 'hospital', provider_referral: 'provider', community_partner: 'community_partner', plan_assignment_file: 'plan_assignment_file', outreach_event: 'staff_identified', street_outreach: 'staff_identified' };

/** How the person reached us, where the lead's source says it (MEMB-078). Any other source leaves it for a person to fill. */
const ARRIVED: Record<string, string> = { website_form: 'web_form', member_website: 'web_form', phone_call: 'phone', walk_in: 'in_person', email: 'email', fax: 'fax' };

/** The address as the referral may carry it. The member record owns the address: a confidential one, or one behind a safety hold, stays there only. */
export function referralAddress(member: Record<string, unknown>): string | undefined {
  if (member.confidential_address === true || member.safety_hold === true) return undefined;
  return [member.street, member.unit, member.city, member.state, member.zip].filter((v) => typeof v === 'string' && v.trim()).join(', ') || undefined;
}

/** The agency's own field pairs. On a record that was already there, only what it does not say yet. */
async function fillOwn(ctx: Ctx, target: Target, id: string, lead: RecordRow): Promise<void> {
  const own = await mappedValues(ctx, target, lead); if (!Object.keys(own).length) return;
  const patch = await onlyMissing(await getRecord(ctx, target, id, { system: true }), own);
  if (Object.keys(patch).length) await updateRecord(ctx, target, id, patch, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
}

/** A member who has an open case or an open referral in this program is not referred to it a second time: they would be enrolled, and billed, twice.
 *  The case or referral is named and offered in its place. What is closed to this person is not seen here, and so not told. */
async function assertNotThereYet(ctx: Ctx, memberId: string, programId: string): Promise<void> {
  await getRecord(ctx, 'member', memberId);
  const [open] = await query<{ since: string | null; care_manager: string | null }>(
    `select to_char(e.created_at, 'Mon FMDD, YYYY') as since, u.name as care_manager from o_episode e left join "user" u on u.id = e.care_manager_id
      where e.agency_id = $1 and e.member_id = $2 and e.program_id = $3 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' order by e.created_at desc limit 1`, [ctx.agency.id, memberId, programId]);
  if (open) throw needs2(`This member already has an open case in this program${open.care_manager ? `, with ${open.care_manager}` : ''}. Open the case instead.`, { to: `/o/member/${memberId}`, label: 'Open member' });
  const [waiting] = await query<{ id: string; number: string | null }>(
    `select id, number from o_referral where agency_id = $1 and member_id = $2 and program_id = $3 and deleted_at is null and coalesce(direction, 'in') <> 'out' and coalesce(status, 'new') not in ('converted', 'declined', 'duplicate') order by created_at desc limit 1`, [ctx.agency.id, memberId, programId]);
  if (waiting) throw needs2(`This member already has an open referral to this program${waiting.number ? `, ${waiting.number}` : ''}. Open the referral instead.`, { to: `/referrals/${waiting.id}`, label: 'Open referral' });
}

async function toMember(ctx: Ctx, lead: RecordRow, body: Input): Promise<Record<string, string>> {
  assertCan(ctx, 'member.create'); assertCan(ctx, 'referral.create');
  const dob = body.dateOfBirth ?? (lead.date_of_birth as string | null); const lastName = body.lastName?.trim() || (lead.last_name as string | null);
  needs([...(!body.programId ? ['the program'] : []), ...(!lead.source ? ['the lead source'] : []), ...(!body.existingMemberId && !lastName ? ['the last name'] : []), ...(!body.existingMemberId && !dob ? ['the date of birth'] : [])]);
  if (body.existingMemberId) await assertNotThereYet(ctx, body.existingMemberId, body.programId!);
  const memberId = body.existingMemberId ?? (await createRecord(ctx, 'member', {
    ...(await mappedValues(ctx, 'member', lead)), first_name: lead.first_name, last_name: lastName, date_of_birth: dob, cin: opt(lead.cin), plan_member_id: opt(lead.plan_member_id), phone: opt(lead.phone), email: opt(lead.email), preferred_contact: opt(lead.preferred_contact), best_time: opt(lead.best_time),
    ok_text: lead.do_not_contact === true ? false : lead.sms_ok ?? null, ok_email: lead.do_not_contact === true ? false : lead.email ? lead.consent_to_contact ?? null : null, ok_voicemail: lead.ok_voicemail ?? null, ok_mail: lead.ok_mail ?? null, street: opt(lead.street), unit: opt(lead.unit), city: opt(lead.city), state: opt(lead.state), zip: opt(lead.zip), county: opt(lead.county), spoken_language: opt(lead.language), written_language: opt(lead.language), status: 'prospect',
  }, { decided: true })).id;
  if (body.existingMemberId) await fillOwn(ctx, 'member', memberId, lead);
  // What keeps the person safe goes along, also to someone already on file: it is added, never put in place of what is there.
  const careful = [lead.do_not_contact === true ? 'Asked not to be contacted.' : null, opt(lead.contact_instructions)].filter(Boolean).join(' ');
  if (careful) {
    const [on] = await query<{ safety_notes: string | null }>(`select safety_notes from o_member where id = $1`, [memberId]);
    if (!on?.safety_notes?.includes(careful)) await updateRecord(ctx, 'member', memberId, { safety_notes: [on?.safety_notes, careful].filter(Boolean).join('\n') }, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
  }
  const member = await getRecord(ctx, 'member', memberId);
  // Coverage with the chosen plan, so eligibility can be checked straight away (the answer fills in the dates).
  const [checked] = await query<{ payer_id: string }>(`select payer_id from o_eligibility_check c where agency_id = $1 and lead_id = $2 and status = 'active' and ${finishedSql('c')} order by ${currentSql('c')} limit 1`, [ctx.agency.id, lead.id]);
  // A member who is covered already brings the plan along (R-273).
  const [covered] = checked || body.payerId ? [] : await query<{ payer_id: string }>(`select payer_id from o_coverage where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' and (end_date is null or end_date >= $3::date) order by rank nulls last, effective_date desc nulls last limit 1`, [ctx.agency.id, memberId, agencyToday(ctx)]);
  body = { ...body, payerId: body.payerId ?? checked?.payer_id ?? covered?.payer_id };
  if (body.payerId && getObject('coverage')) {
    if (!(await openCoverage(ctx, memberId, body.payerId, agencyToday(ctx)))) await createRecord(ctx, 'coverage', { member_id: memberId, payer_id: body.payerId, member_number_text: opt(lead.plan_member_id), status: 'active', rank: 1 }, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
  }
  // Words of a restricted lead do not go into the referral to a program that everybody reads.
  const [to] = lead.sensitive_tags ? await query<{ tag: string | null }>(`select record_tag as tag from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, body.programId]) : []; const keepsWords = !(lead.sensitive_tags as string[] | null)?.some((t) => t !== to?.tag);
  const masked = (member._masked as string[] | undefined) ?? [];
  const wanted = ORIGIN[String(lead.source)]; const origin = (await picklistOptions(ctx.agency.id, 'referral_origin')).some((o) => o.value === wanted) ? wanted : 'self_or_family';
  const referral = await createRecord(ctx, 'referral', {
    program_id: body.programId, payer_id: body.payerId, member_id: memberId, status: 'new', origin, arrived_by: ARRIVED[String(lead.source)], urgency: lead.rating === 'urgent' ? 'expedited' : 'routine', person_first_name: member.first_name, person_last_name: member.last_name,
    person_dob: member.date_of_birth, person_cin: masked.includes('cin') ? undefined : opt(member.cin), person_phone: opt(member.phone), person_address: referralAddress(member), person_county: opt(member.county), person_language: opt(member.spoken_language),
    source_organization_id: opt(lead.referred_by_org_id), source_contact_id: opt(lead.referred_by_contact_id), reason: keepsWords ? opt(lead.need) : undefined, notes: `Created from lead ${String(lead.number ?? '')}.`, owner_id: opt(lead.owner_id),
  });
  await updateRecord(ctx, 'lead', lead.id, { status: 'converted', converted_member_id: memberId, converted_referral_id: referral.id, converted_on: agencyToday(ctx) }, { system: true });
  await atOnce(() => carryLeadChecks(ctx, lead.id, memberId)).catch(logFailure('The eligibility checks of a lead could not be carried over'));
  return { memberId, referralId: referral.id, ...(referral.sensitive_tags ? { restricted: 'yes' } : {}), ...(keepsWords ? {} : { words: 'stay' }) };
}

async function toPartner(ctx: Ctx, lead: RecordRow, body: Input): Promise<Record<string, string>> {
  assertCan(ctx, 'organization.create'); assertCan(ctx, 'contact.create');
  const name = body.organizationName?.trim() || (lead.company as string | null); const lastName = body.lastName?.trim() || (lead.last_name as string | null);
  needs([...(!body.existingOrganizationId && !name ? ['the organization name'] : []), ...(!lastName ? ['the last name'] : [])]);
  const organizationId = body.existingOrganizationId ?? (await createRecord(ctx, 'organization', { ...(await mappedValues(ctx, 'organization', lead)), name, phone: opt(lead.phone), email: opt(lead.email), street: opt(lead.street), unit: opt(lead.unit), city: opt(lead.city), state: opt(lead.state), zip: opt(lead.zip), county: opt(lead.county), relationships: ['prospect'], owner_id: opt(lead.owner_id) }, { decided: true })).id;
  if (body.existingOrganizationId) await fillOwn(ctx, 'organization', organizationId, lead);
  const person = { first_name: lead.first_name, last_name: lastName, job_title: opt(lead.job_title), phone: lead.phone, email: lead.email };
  const known = await knownPerson(ctx, 'contact', person, { business: true }); const agreed = { sms_ok: lead.sms_ok ?? null, consent_to_contact: lead.consent_to_contact ?? null, ok_voicemail: lead.ok_voicemail ?? null, ok_mail: lead.ok_mail ?? null, consent_method: lead.consent_method ?? null, consent_on: lead.consent_on ?? null, consent_by: lead.consent_by ?? null, do_not_contact: lead.do_not_contact === true ? true : null, best_time: opt(lead.best_time), contact_instructions: opt(lead.contact_instructions) };
  let contactId = known;
  if (known) {
    // Only what the contact does not say yet. A refusal on file stays.
    const contact = await getRecord(ctx, 'contact', known, { system: true });
    const fill = { job_title: lead.job_title, phone: lead.phone, email: lead.email, preferred_contact: lead.preferred_contact, language: lead.language, organization_id: organizationId, ...agreed };
    const patch = await onlyMissing(contact, fill);
    if (Object.keys(patch).length) await updateRecord(ctx, 'contact', known, patch, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
    await fillOwn(ctx, 'contact', known, lead);
  } else contactId = (await createRecord(ctx, 'contact', { ...(await mappedValues(ctx, 'contact', lead)), ...person, phone: opt(lead.phone), email: opt(lead.email), organization_id: organizationId, preferred_contact: opt(lead.preferred_contact), language: opt(lead.language), ...agreed, owner_id: opt(lead.owner_id) })).id;
  const result: Record<string, string> = { organizationId, contactId: contactId! };
  if (body.createOpportunity && ctx.can('opportunity.create')) {
    result.opportunityId = (await createRecord(ctx, 'opportunity', { ...(await mappedValues(ctx, 'opportunity', lead)), name: body.opportunityName?.trim() || `Partnership with ${String(name ?? lead.first_name)}`, organization_id: organizationId, contact_id: contactId, campaign_id: opt(lead.campaign_id), description: opt(lead.need), owner_id: opt(lead.owner_id) })).id;
  }
  await updateRecord(ctx, 'lead', lead.id, { status: 'converted', converted_on: agencyToday(ctx), converted_organization_id: organizationId, converted_opportunity_id: result.opportunityId ?? null }, { system: true });
  return result;
}

/** A possible duplicate nobody could settle at conversion. The task names the new record only; its page shows the candidates to whoever may see them. */
export async function askSupervisor(ctx: Ctx, object: 'member' | 'organization', id: string): Promise<void> {
  const [who] = await holdersOf(ctx.agency.id, ['supervisor', 'agency_admin']);
  await createTask(ctx, { subject: `Check a possible duplicate ${object}`, assignee_id: who?.user_id ?? null, due_date: addDays(agencyToday(ctx), 2), source: 'crm', source_key: `crm_duplicate:${object}:${id}`, ...(object === 'member' ? { member_id: id } : { links: { organization_id: id } }) });
}

/** All or nothing: a refusal at any step leaves nothing behind, so the same dialog can be saved again. */
export async function convertLead(ctx: Ctx, leadId: string, body: Input): Promise<Record<string, string>> {
  return atOnce(() => converted(ctx, leadId, body));
}

async function converted(ctx: Ctx, leadId: string, body: Input): Promise<Record<string, string>> {
  assertCan(ctx, 'lead.edit');
  const lead = await getRecord(ctx, 'lead', leadId);
  if (lead.status === 'converted') throw badRequest('This lead was already converted.');
  const kind = body.mode === 'member' ? 'member' : 'organization'; const existing = body.mode === 'member' ? body.existingMemberId : body.existingOrganizationId;
  // Looked for before the new record is there. Matches this person may not see are never named to them: a supervisor gets them.
  const { duplicatesFor } = await import('../../routes/crm.js');
  const found = existing ? null : await duplicatesFor(ctx, kind, kind === 'member' ? { ...lead, last_name: body.lastName ?? lead.last_name, date_of_birth: body.dateOfBirth ?? lead.date_of_birth } : { name: body.organizationName ?? lead.company, phone: lead.phone, email: lead.email });
  const result = body.mode === 'member' ? await toMember(ctx, lead, body) : await toPartner(ctx, lead, body);
  if (found && (found.hidden || body.unsureIds?.length)) await askSupervisor(ctx, kind, String(result.memberId ?? result.organizationId));
  if (result.contactId) await carryCampaigns(ctx, lead.id, result.contactId);
  const attempts = result.memberId && !result.words ? await carryAttempts(ctx, lead.id, result.memberId, result.referralId!) : [];
  await endLeadWork(ctx, lead.id);
  if (result.memberId) await bringAlong(ctx, 'lead', lead.id, result.memberId); else await bringToPartner(ctx, lead.id, { organizationId: result.organizationId!, contactId: result.contactId, opportunityId: result.opportunityId });
  // The lead's timeline and files travel with it, so nothing said before conversion is lost.
  // About a restricted program they go to the referral, which is as closed as they are; and the lead closes with it, with all that belongs to it.
  if (result.restricted) { const { tagsFollow } = await import('../security/sensitive-records.js'); const [r] = await openTags('inherit', () => query<{ tags: string[] }>(`select sensitive_tags as tags from o_referral where agency_id = $1 and id = $2`, [ctx.agency.id, result.referralId])); await tagsFollow(ctx, 'lead', { id: lead.id }, [...new Set([...((lead.sensitive_tags as string[] | null) ?? []), ...(r?.tags ?? [])])]); }
  if (result.words) return { memberId: result.memberId!, referralId: result.referralId! };
  const target = result.restricted ? { object: 'referral', id: result.referralId! } : result.memberId ? { object: 'member', id: result.memberId } : { object: 'organization', id: result.organizationId! };
  await openTags('inherit', () => query(
    `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at)
     select agency_id, $3, $4::uuid, type, subject, body, coalesce(meta, '{}'::jsonb) || '{"from_lead": true}'::jsonb, false, occurred_at, user_id, created_at, updated_at from activity where agency_id = $1 and object = 'lead' and record_id = $2 and deleted_at is null and type <> 'stage_change' and not id = any($5::uuid[])`,
    [ctx.agency.id, lead.id, target.object, target.id, attempts]));
  // What the person asked for stands on the opportunity too, as its first entries: whoever works the sale reads it there.
  if (result.opportunityId && target.object === 'organization') await query(`insert into activity_link (activity_id, agency_id, object, record_id) select a.id, a.agency_id, 'opportunity', $3::uuid from activity a where a.agency_id = $1 and a.object = 'organization' and a.record_id = $2 and a.deleted_at is null and a.meta ->> 'from_lead' = 'true' and exists (select 1 from activity l where l.agency_id = a.agency_id and l.object = 'lead' and l.record_id = $4 and l.occurred_at = a.occurred_at and l.type = a.type) on conflict do nothing`, [ctx.agency.id, target.id, result.opportunityId, lead.id]);
  await query(`update attachment set object = $3, record_id = $4 where agency_id = $1 and object = 'lead' and record_id = $2`, [ctx.agency.id, lead.id, target.object, target.id]);
  return result;
}

defineAction({
  name: 'check_lead_eligibility', title: 'Check eligibility of a lead', effect: 'change', permission: ['eligibility.run', 'lead.view'],
  description: 'Asks the payer whether a prospective member is covered, before they are a member. The answer stays on the lead and becomes the coverage when the lead is converted.',
  input: z.object({ lead_id: z.uuid().describe('The lead: it needs a name and a date of birth or a Medi-Cal ID'), payer_id: z.uuid().describe('The health plan to ask') }),
  run: async (ctx, i) => {
    const lead = await getRecord(ctx, 'lead', i.lead_id);
    if (lead.type !== 'member' || lead.status === 'converted') throw badRequest('Eligibility can be checked only for prospective members.');
    if (!lead.last_name || !(lead.date_of_birth || lead.cin)) needs([...(!lead.last_name ? ['the last name'] : []), ...(!(lead.date_of_birth || lead.cin) ? ['the date of birth or Medi-Cal ID'] : [])], 'eligibility can be checked');
    const { check } = await runCheck(ctx, { memberId: '', leadId: lead.id, payerId: i.payer_id, reason: 'on_demand' });
    return { id: check.id, status: check.status, headline: check.headline, plan: check.plan_name, coverage_start: check.coverage_start, coverage_end: check.coverage_end, fix: check.reject_fix };
  },
});

/** Someone with limited access added a person or organization that is on file where they cannot see it. They are told nothing; a supervisor looks. */
export function installHiddenDuplicates(): void {
  onRecordEvent(async ({ type, ctx, object, record }) => {
    if (type !== 'created' || (object !== 'member' && object !== 'organization') || ctx.role.record_access === 'all' || ctx.user.id.startsWith('system')) return;
    const { duplicatesFor } = await import('../../routes/crm.js');
    if ((await duplicatesFor(ctx, object, record, record.id)).hidden) await askSupervisor(ctx, object, record.id);
  });
}
