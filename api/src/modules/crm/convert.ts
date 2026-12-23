// Turning a lead into a member with a referral, or into an organization, contact and opportunity (precedent: Salesforce lead conversion).
// Nothing is typed twice, what the person agreed to goes along, and a person or organization that is already on file is used again.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { createRecord, getRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { knownPerson, onlyMissing } from './inquiries.js';

export const convertInput = z.object({
  mode: z.enum(['member', 'partner']),
  existingMemberId: z.string().uuid().optional(), programId: z.string().uuid().optional(), payerId: z.string().uuid().optional(), dateOfBirth: z.string().optional(), lastName: z.string().max(255).optional(),
  existingOrganizationId: z.string().uuid().optional(), organizationName: z.string().max(255).optional(), createOpportunity: z.boolean().optional(), opportunityName: z.string().max(255).optional(),
});
type Input = z.infer<typeof convertInput>;

const opt = (value: unknown) => (value === null || value === undefined || value === '' ? undefined : value);
/** Everything that is missing, said at once. */
const needs = (missing: string[]) => { if (missing.length) throw badRequest(`Before this lead can be converted, add ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0]}.`); };

/** Who sent the person, in the words of the referral. */
const ORIGIN: Record<string, string> = { hospital_referral: 'hospital', provider_referral: 'provider', community_partner: 'community_partner', plan_assignment_file: 'plan_assignment_file', outreach_event: 'staff_identified', street_outreach: 'staff_identified' };

/** The address as the referral may carry it. The member record owns the address: a confidential one, or one behind a safety hold, stays there only. */
export function referralAddress(member: Record<string, unknown>): string | undefined {
  if (member.confidential_address === true || member.safety_hold === true) return undefined;
  return [member.street, member.unit, member.city, member.state, member.zip].filter((v) => typeof v === 'string' && v.trim()).join(', ') || undefined;
}

async function toMember(ctx: Ctx, lead: RecordRow, body: Input): Promise<Record<string, string>> {
  assertCan(ctx, 'member.create'); assertCan(ctx, 'referral.create');
  const dob = body.dateOfBirth ?? (lead.date_of_birth as string | null); const lastName = body.lastName?.trim() || (lead.last_name as string | null);
  needs([...(!body.programId ? ['the program'] : []), ...(!lead.source ? ['the lead source'] : []), ...(!body.existingMemberId && !lastName ? ['the last name'] : []), ...(!body.existingMemberId && !dob ? ['the date of birth'] : [])]);
  const memberId = body.existingMemberId ?? (await createRecord(ctx, 'member', {
    first_name: lead.first_name, last_name: lastName, date_of_birth: dob, cin: opt(lead.cin), phone: opt(lead.phone), email: opt(lead.email), preferred_contact: opt(lead.preferred_contact), best_time: opt(lead.best_time),
    ok_text: lead.do_not_contact === true ? false : lead.sms_ok ?? null, ok_email: lead.do_not_contact === true ? false : lead.email ? lead.consent_to_contact ?? null : null, ok_voicemail: lead.ok_voicemail ?? null, ok_mail: lead.ok_mail ?? null, street: opt(lead.street), unit: opt(lead.unit), city: opt(lead.city), state: opt(lead.state), zip: opt(lead.zip), county: opt(lead.county), spoken_language: opt(lead.language), status: 'prospect',
  })).id;
  // What keeps the person safe goes along, also to someone already on file: it is added, never put in place of what is there.
  const careful = [lead.do_not_contact === true ? 'Asked not to be contacted.' : null, opt(lead.contact_instructions)].filter(Boolean).join(' ');
  if (careful) {
    const [on] = await query<{ safety_notes: string | null }>(`select safety_notes from o_member where id = $1`, [memberId]);
    if (!on?.safety_notes?.includes(careful)) await updateRecord(ctx, 'member', memberId, { safety_notes: [on?.safety_notes, careful].filter(Boolean).join('\n') }, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
  }
  const member = await getRecord(ctx, 'member', memberId);
  // Coverage with the chosen plan, so eligibility can be checked straight away (the answer fills in the dates).
  if (body.payerId && getObject('coverage')) {
    const [has] = await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null limit 1`, [ctx.agency.id, memberId, body.payerId]);
    if (!has) await createRecord(ctx, 'coverage', { member_id: memberId, payer_id: body.payerId, status: 'active', rank: 1 }, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
  }
  const masked = (member._masked as string[] | undefined) ?? [];
  const wanted = ORIGIN[String(lead.source)]; const origin = (await picklistOptions(ctx.agency.id, 'referral_origin')).some((o) => o.value === wanted) ? wanted : 'self_or_family';
  const referral = await createRecord(ctx, 'referral', {
    program_id: body.programId, payer_id: body.payerId, member_id: memberId, status: 'new', origin, person_first_name: member.first_name, person_last_name: member.last_name,
    person_dob: member.date_of_birth, person_cin: masked.includes('cin') ? undefined : opt(member.cin), person_phone: opt(member.phone), person_address: referralAddress(member), person_language: opt(member.spoken_language),
    source_organization_id: opt(lead.referred_by_org_id), source_contact_id: opt(lead.referred_by_contact_id), reason: opt(lead.need), notes: `Created from lead ${String(lead.number ?? '')}.`, owner_id: opt(lead.owner_id),
  });
  await updateRecord(ctx, 'lead', lead.id, { status: 'converted', converted_member_id: memberId, converted_referral_id: referral.id, converted_on: agencyToday(ctx) }, { system: true });
  return { memberId, referralId: referral.id };
}

async function toPartner(ctx: Ctx, lead: RecordRow, body: Input): Promise<Record<string, string>> {
  assertCan(ctx, 'organization.create'); assertCan(ctx, 'contact.create');
  const name = body.organizationName?.trim() || (lead.company as string | null); const lastName = body.lastName?.trim() || (lead.last_name as string | null);
  needs([...(!body.existingOrganizationId && !name ? ['the organization name'] : []), ...(!lastName ? ['the last name'] : [])]);
  const organizationId = body.existingOrganizationId ?? (await createRecord(ctx, 'organization', { name, phone: opt(lead.phone), email: opt(lead.email), street: opt(lead.street), unit: opt(lead.unit), city: opt(lead.city), state: opt(lead.state), zip: opt(lead.zip), county: opt(lead.county), relationships: ['prospect'], owner_id: opt(lead.owner_id) })).id;
  const person = { first_name: lead.first_name, last_name: lastName, job_title: opt(lead.job_title), phone: lead.phone, email: lead.email };
  const known = await knownPerson(ctx, 'contact', person, { business: true }); const agreed = { sms_ok: lead.sms_ok ?? null, consent_to_contact: lead.consent_to_contact ?? null, do_not_contact: lead.do_not_contact === true ? true : null };
  let contactId = known;
  if (known) {
    // Only what the contact does not say yet. A refusal on file stays.
    const contact = await getRecord(ctx, 'contact', known, { system: true });
    const fill = { job_title: lead.job_title, phone: lead.phone, email: lead.email, preferred_contact: lead.preferred_contact, language: lead.language, organization_id: organizationId, ...agreed };
    const patch = await onlyMissing(contact, fill);
    if (Object.keys(patch).length) await updateRecord(ctx, 'contact', known, patch, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
  } else contactId = (await createRecord(ctx, 'contact', { ...person, phone: opt(lead.phone), email: opt(lead.email), organization_id: organizationId, preferred_contact: opt(lead.preferred_contact), language: opt(lead.language), ...agreed, owner_id: opt(lead.owner_id) })).id;
  const result: Record<string, string> = { organizationId, contactId: contactId! };
  if (body.createOpportunity && ctx.can('opportunity.create')) {
    result.opportunityId = (await createRecord(ctx, 'opportunity', { name: body.opportunityName?.trim() || `Partnership with ${String(name ?? lead.first_name)}`, organization_id: organizationId, contact_id: contactId, campaign_id: opt(lead.campaign_id), description: opt(lead.need), owner_id: opt(lead.owner_id) })).id;
  }
  await updateRecord(ctx, 'lead', lead.id, { status: 'converted', converted_on: agencyToday(ctx), converted_organization_id: organizationId, converted_opportunity_id: result.opportunityId ?? null }, { system: true });
  return result;
}

export async function convertLead(ctx: Ctx, leadId: string, body: Input): Promise<Record<string, string>> {
  assertCan(ctx, 'lead.edit');
  const lead = await getRecord(ctx, 'lead', leadId);
  if (lead.status === 'converted') throw badRequest('This lead was already converted.');
  const result = body.mode === 'member' ? await toMember(ctx, lead, body) : await toPartner(ctx, lead, body);
  // The lead's timeline and files travel with it, so nothing said before conversion is lost.
  const target = result.memberId ? { object: 'member', id: result.memberId } : { object: 'organization', id: result.organizationId! };
  await query(
    `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at)
     select agency_id, $3, $4::uuid, type, subject, body, coalesce(meta, '{}'::jsonb) || '{"from_lead": true}'::jsonb, false, occurred_at, user_id, created_at, updated_at from activity where agency_id = $1 and object = 'lead' and record_id = $2 and deleted_at is null and type <> 'stage_change'`,
    [ctx.agency.id, lead.id, target.object, target.id]);
  await query(`update attachment set object = $3, record_id = $4 where agency_id = $1 and object = 'lead' and record_id = $2`, [ctx.agency.id, lead.id, target.object, target.id]);
  return result;
}
