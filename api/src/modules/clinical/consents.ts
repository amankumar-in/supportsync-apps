// Consents: the ledger, the ASCMI form choice, revocation, the may-share check used before any
// disclosure, the disclosure log and reminders before a consent ends.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan, personId } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createTask, settingsOf, sys, todayOf } from './common.js';
import {
  addDays, addYears, ageOn, ascmiAnswers, ascmiContactChoices, ascmiFormFor, ascmiForms, ascmiPermissionText, ascmiProblems, ascmiRevocationForm, consentStatus, disclosureCategories, isAscmi, mayShare, toDay,
  type ConsentFacts, type ConsentStatus, type DisclosureCategory, type ShareDecision,
} from './rules.js';

type Row = Record<string, unknown>;
type AscmiCriteria = { managed_care?: unknown; bh_services?: unknown; ji_prerelease?: unknown };

function facts(row: Row): ConsentFacts {
  return {
    id: String(row.id), type: String(row.type), signed_on: toDay(row.signed_on), expires_on: toDay(row.expires_on), declined: row.declined === true,
    choices: (row.choices ?? null) as Record<string, string> | null, signers: (row.signers ?? null) as string[] | null,
    revocation_signed_on: toDay(row.revocation_signed_on), revocation_received_on: toDay(row.revocation_received_on), superseded_on: toDay(row.superseded_on),
    ended_on: toDay(row.ended_on), ended_reason: (row.ended_reason as string | null) ?? null, recipient_name: (row.recipient_name as string | null) ?? null,
    recipient_organization_id: (row.recipient_organization_id as string | null) ?? null, categories: (row.categories ?? null) as string[] | null,
  };
}
const memberConsents = (ctx: Ctx, memberId: string) => query<Row>(`select * from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null order by signed_on desc nulls last, created_at desc`, [ctx.agency.id, memberId]);

/** Which ASCMI form applies, with the permissions on it exactly as printed. Staff answer all three questions; nothing is guessed. */
export function ascmiChoice(criteria: { managed_care?: unknown; bh_services?: unknown; ji_prerelease?: unknown }) {
  let type;
  try { type = ascmiFormFor(criteria); } catch (error) { throw badRequest((error as Error).message); }
  const form = ascmiForms[type];
  return {
    type, formNumber: form.number, edition: form.edition,
    permissions: form.permissions.map((key) => ({ key, text: ascmiPermissionText[key], answers: [...ascmiAnswers] })),
    contactChoices: [...ascmiContactChoices], revocationForm: ascmiRevocationForm,
    notes: ['Record each answer exactly as the member gave it. Nothing is pre-selected.', '“Yes” to text or phone contact needs a phone number.', 'If the form is not signed, the information in Section 2 is not shared.', 'Starting services never depends on this form.'],
  };
}

/** The consent panel for a member: ASCMI status, every other consent with its live status, and the agency's checklist. */
export async function consentPanel(ctx: Ctx, memberId: string) {
  assertCan(ctx, 'consent.view');
  const member = await getRecord(ctx, 'member', memberId);
  const settings = settingsOf(ctx);
  const today = todayOf(ctx);
  const rows = await memberConsents(ctx, memberId);
  const consents = rows.map((row): Row & { status: ConsentStatus } => ({ ...row, status: consentStatus(facts(row), today, settings.consentReminderDays) }));
  const ascmi = consents.find((c) => isAscmi(c.type) && ['active', 'expiring'].includes(c.status)) ?? consents.find((c) => isAscmi(c.type) && c.signed_on) ?? null;
  const dob = toDay(member.date_of_birth);
  const turns18 = dob && ageOn(dob, today) < 18 ? addYears(dob, 18) : null;
  return {
    member: { id: member.id, name: member._name, date_of_birth: member.date_of_birth, minor: dob ? ageOn(dob, today) < 18 : null, turns18On: turns18 },
    ascmi: ascmi
      ? { id: ascmi.id, type: ascmi.type, formNumber: ascmi.form_number, status: ascmi.status, signedOn: ascmi.signed_on, expiresOn: ascmi.expires_on, choices: ascmi.choices ?? {}, contactChoice: ascmi.contact_choice ?? null, signers: ascmi.signers ?? [], revocationEffectiveOn: ascmi.revocation_effective_on ?? null }
      : { status: 'not_signed', message: 'No ASCMI form is on file. Services are not held up; offer the form to the member.' },
    // Not having a consent never blocks care. It limits what may be shared.
    checklist: settings.consentChecklist.map((type) => {
      const latest = consents.find((c) => c.type === type);
      return { type, status: latest?.status ?? 'not_signed', consentId: latest?.id ?? null, signedOn: latest?.signed_on ?? null, expiresOn: latest?.expires_on ?? null };
    }),
    consents,
  };
}

/**
 * The three AB 133 answers given on the consent screen are the case's answers too. They are saved on the member's open
 * cases as a normal change to the record, so the workflow step that asks them completes without anyone answering twice.
 */
async function carryCriteria(ctx: Ctx, memberId: string, criteria: unknown): Promise<void> {
  const c = criteria as AscmiCriteria | null | undefined;
  if (!c || ![c.managed_care, c.bh_services, c.ji_prerelease].every((v) => typeof v === 'boolean')) return;
  const open = await query<{ id: string; a: boolean | null; b: boolean | null; j: boolean | null }>(
    `select id, ab133_managed_care as a, ab133_bh_services as b, ab133_ji_prerelease as j from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'`, [ctx.agency.id, memberId]);
  for (const e of open) {
    if (e.a === c.managed_care && e.b === c.bh_services && e.j === c.ji_prerelease) continue;
    await updateRecord(ctx, 'episode', e.id, sys({ ab133_managed_care: c.managed_care, ab133_bh_services: c.bh_services, ab133_ji_prerelease: c.ji_prerelease }), { system: true, reason: 'AB 133 answers given on the consent screen' });
  }
}

/** Records a consent (the save rules check an ASCMI form against the form's own rules). Declined consents are recorded too. */
export async function recordConsent(ctx: Ctx, input: Row) {
  const consent = await createRecord(ctx, 'consent', input);
  if (typeof consent.member_id === 'string') await carryCriteria(ctx, consent.member_id, consent.criteria);
  return { consent: { ...consent, status: consentStatus(facts(consent), todayOf(ctx), settingsOf(ctx).consentReminderDays) } as RecordRow };
}

/** Records a revocation. It applies from the later of the date signed and the date received; earlier sharing is not affected. */
export async function revokeConsent(ctx: Ctx, id: string, input: { signedOn: string; receivedOn: string; method: string; documentRef?: string | null; notes?: string | null }) {
  assertCan(ctx, 'consent.edit');
  const consent = await getRecord(ctx, 'consent', id);
  if (!consent.signed_on) throw badRequest('There is no signed consent to revoke.');
  if (consent.revocation_signed_on) throw badRequest('This consent was already revoked.');
  const saved = await updateRecord(ctx, 'consent', id, { revocation_signed_on: input.signedOn, revocation_received_on: input.receivedOn, revocation_method: input.method, ...(input.notes ? { notes: input.notes } : {}) }, { reason: 'Revocation recorded' });
  return { consent: { ...saved, status: consentStatus(facts(saved), todayOf(ctx), settingsOf(ctx).consentReminderDays) } as RecordRow, effectiveOn: saved.revocation_effective_on, note: isAscmi(saved.type) ? 'Every “Yes” on the form now counts as “No / Does not apply to me” from that date. To change only some choices, record a new ASCMI form.' : null };
}

/** Ends a consent for a reason other than revocation: guardianship changed, or the member no longer meets an AB 133 condition. */
export async function endConsent(ctx: Ctx, id: string, input: { endedOn: string; reason: string; guardianshipChanged?: boolean }) {
  assertCan(ctx, 'consent.edit');
  const consent = await getRecord(ctx, 'consent', id);
  if (!consent.signed_on) throw badRequest('This consent was never signed.');
  if (input.reason.trim().length < 3) throw badRequest('Say why the consent ended.');
  if (input.endedOn > todayOf(ctx)) throw badRequest('The end date cannot be in the future.');
  const saved = await updateRecord(ctx, 'consent', id, { ended_on: input.endedOn, ended_reason: input.reason.trim(), ...(input.guardianshipChanged ? { guardianship_changed_on: input.endedOn } : {}) }, { reason: input.reason });
  await createTask(ctx, { subject: 'Offer the member a new consent form (the earlier one ended)', member_id: String(consent.member_id), episode_id: consent.episode_id as string | null, type: 'signature_needed', source: 'Consent', source_key: `consent_offer:${consent.member_id}` });
  return { consent: saved };
}

export interface DiscloseRequest { memberId: string; category: DisclosureCategory; recipientName?: string | null; recipientOrganizationId?: string | null; purpose?: string; on?: string; outOfState?: boolean }
/**
 * The check made before sharing: may this kind of this member's information go to this recipient today?
 * Returns yes or no with the reason in plain words. It reads the consent ledger; it changes nothing.
 */
export async function canDisclose(ctx: Ctx, request: DiscloseRequest): Promise<ShareDecision & { category: DisclosureCategory; on: string }> {
  if (!(disclosureCategories as readonly string[]).includes(request.category)) throw badRequest('Choose the kind of information.');
  const on = request.on ?? todayOf(ctx);
  const rows = await memberConsents(ctx, request.memberId);
  const decision = mayShare(rows.map(facts), {
    category: request.category, on, purpose: request.purpose, recipient_name: request.recipientName, recipient_organization_id: request.recipientOrganizationId,
    out_of_state: request.outOfState, housing_consent_required: settingsOf(ctx).housingConsentRequired,
  });
  return { ...decision, category: request.category, on };
}

export async function canDiscloseMany(ctx: Ctx, request: Omit<DiscloseRequest, 'category'> & { categories: DisclosureCategory[] }) {
  await getRecord(ctx, 'member', request.memberId);
  const decisions = [];
  for (const category of request.categories) decisions.push(await canDisclose(ctx, { ...request, category }));
  return { allowed: decisions.every((d) => d.allowed), decisions };
}

/**
 * Logs a disclosure after running the check. If any kind of information may not be shared, nothing is logged:
 * the caller is told what to leave out, and a task is created to offer the member a consent.
 */
export async function logDisclosure(ctx: Ctx, input: {
  memberId: string; episodeId?: string | null; recipientName: string; recipientOrganizationId?: string | null; careTeamMemberId?: string | null; outOfState?: boolean;
  purpose: string; purposeDetail?: string | null; categories: DisclosureCategory[]; description: string; route?: string | null; documentRef?: string | null; referralOutId?: string | null;
  requiredByLaw?: string | null;
}): Promise<{ disclosure: RecordRow; decisions: ShareDecision[] }> {
  assertCan(ctx, 'disclosure.create');
  if (!input.categories.length) throw badRequest('Choose the kinds of information shared.');
  const check = await canDiscloseMany(ctx, { memberId: input.memberId, categories: input.categories, recipientName: input.recipientName, recipientOrganizationId: input.recipientOrganizationId, purpose: input.purpose, outOfState: input.outOfState });
  const lawful = Boolean(input.requiredByLaw?.trim());
  if (lawful && !ctx.can('phi.sensitive')) throw forbidden('A disclosure required by law is recorded by the privacy officer or a supervisor.');
  if (!check.allowed && !lawful) {
    const blocked = check.decisions.filter((d) => !d.allowed);
    if (blocked.some((d) => d.next === 'offer_consent')) {
      await createTask(ctx, { subject: 'Offer the member a consent form: information could not be shared', member_id: input.memberId, episode_id: input.episodeId ?? null, type: 'signature_needed', source: 'Sharing check', source_key: `consent_offer:${input.memberId}` });
    }
    const error = forbidden(`This cannot be shared. ${blocked.map((d) => d.reason).join(' ')} Leave that information out, or get the member’s consent first.`);
    (error as unknown as { fields?: unknown }).fields = blocked.map((d) => ({ path: d.category, message: d.reason }));
    throw error;
  }
  const bases = [...new Set(check.decisions.map((d) => d.basis))];
  const basis = lawful ? 'required_by_law' : bases.includes('ascmi_permission') ? 'ascmi_permission' : bases.includes('release_of_information') ? 'release_of_information' : bases.includes('ab133') ? 'ab133' : 'treatment_payment_operations';
  const disclosure = await createRecord(ctx, 'disclosure', sys({
    member_id: input.memberId, episode_id: input.episodeId ?? null, recipient_name: input.recipientName, recipient_organization_id: input.recipientOrganizationId ?? null, care_team_member_id: input.careTeamMemberId ?? null,
    out_of_state: input.outOfState ?? false, purpose: input.purpose, purpose_detail: input.purposeDetail ?? null, categories: input.categories, description: input.description, route: input.route ?? null,
    legal_basis: basis, consent_id: check.decisions.find((d) => d.consent_id)?.consent_id ?? null,
    basis_detail: lawful ? `Required by law: ${input.requiredByLaw!.trim()}` : check.decisions.map((d) => d.reason).filter((r, i, all) => all.indexOf(r) === i).join(' '),
    check_result: check.decisions, document_ref: input.documentRef ?? null, referral_out_id: input.referralOutId ?? null, disclosed_by: personId(ctx),
  }), { system: true });
  return { disclosure, decisions: check.decisions };
}

/** The list a member can ask for: who received their information, when and why. */
export async function disclosureAccounting(ctx: Ctx, memberId: string, from?: string, to?: string) {
  assertCan(ctx, 'disclosure.view');
  await getRecord(ctx, 'member', memberId);
  const rows = await query<Row>(
    `select d.id, d.number, d.disclosed_at, d.recipient_name, d.purpose, d.purpose_detail, d.categories, d.description, d.route, d.legal_basis, d.basis_detail, u.name as disclosed_by_name, d.correction
       from o_disclosure d left join "user" u on u.id = d.disclosed_by
      where d.agency_id = $1 and d.member_id = $2 and d.deleted_at is null and ($3::date is null or d.disclosed_at >= $3::date) and ($4::date is null or d.disclosed_at < ($4::date + 1))
      order by d.disclosed_at desc`, [ctx.agency.id, memberId, from ?? null, to ?? null]);
  return { memberId, from: from ?? null, to: to ?? null, disclosures: rows };
}

/**
 * Daily upkeep: stored statuses catch up with the calendar, and a reminder task is created 30 days (agency setting)
 * before a consent ends or a minor turns 18. Reminders to the member go only through the contact choice on the form.
 */
export async function consentUpkeep(ctx: Ctx): Promise<{ reminders: number; statusChanges: number }> {
  const settings = settingsOf(ctx);
  const today = todayOf(ctx);
  const rows = await query<Row>(`select c.*, m.date_of_birth from o_consent c join o_member m on m.id = c.member_id where c.agency_id = $1 and c.deleted_at is null and c.signed_on is not null and c.status in ('active','expiring','not_signed')`, [ctx.agency.id]);
  let reminders = 0; let statusChanges = 0;
  for (const row of rows) {
    const status = consentStatus(facts(row), today, settings.consentReminderDays);
    if (status !== row.status) { await query(`update o_consent set status = $3 where id = $1 and agency_id = $2`, [row.id, ctx.agency.id, status]); statusChanges++; }
    if (status !== 'expiring') continue;
    const channel = isAscmi(row.type) ? (row.contact_choice && row.contact_choice !== 'No' ? `The member chose: ${row.contact_choice}.` : 'The member did not agree to text or phone contact about consent: staff follow-up only.') : '';
    const dob = toDay(row.date_of_birth);
    const becauseOf18 = dob && toDay(row.expires_on) === addYears(dob, 18);
    await createTask(ctx, {
      subject: becauseOf18 ? 'Consent ends on the member’s 18th birthday: offer a new form' : 'Consent is ending soon: offer the member a new form', due_date: addDays(String(toDay(row.expires_on)), -7) > today ? addDays(String(toDay(row.expires_on)), -7) : today,
      member_id: String(row.member_id), episode_id: row.episode_id as string | null, assignee_id: (row.collected_by as string | null) ?? ctx.user.id, type: 'signature_needed',
      description: `Consent ${row.number} ends on ${toDay(row.expires_on)}. ${channel}`.trim(), source: 'Consent reminder', source_key: `consent_expiry:${row.id}`,
    });
    reminders++;
  }
  return { reminders, statusChanges };
}

/** Whether a consent of one type is in force for a member today. Used by video and phone visits before they start. */
export async function consentInForce(agencyId: string, memberId: string, type: string, today: string, reminderDays = 30): Promise<{ id: string; signedOn: string | null; method: string | null } | null> {
  const rows = await query<Row>(`select * from o_consent where agency_id = $1 and member_id = $2 and type = $3 and deleted_at is null order by signed_on desc nulls last, created_at desc`, [agencyId, memberId, type]);
  const live = rows.find((row) => ['active', 'expiring'].includes(consentStatus(facts(row), today, reminderDays)));
  return live ? { id: String(live.id), signedOn: toDay(live.signed_on), method: (live.method as string | null) ?? null } : null;
}

// ----- Electronic signature of an ASCMI consent -----
/**
 * Sends an ASCMI consent to its signer for an electronic signature. The page shows the form's number and edition and
 * each permission with the answer the member gave when it was explained, so the signer reads their own choices and signs
 * or declines in their own session. Nobody else signs for them. When the last signer has signed, the consent is recorded
 * from what was sent; nothing has to be typed again.
 */
export async function sendConsentForSignature(ctx: Ctx, input: Row): Promise<{ requestId: string; number: string }> {
  assertCan(ctx, 'consent.create');
  const type = input.type;
  if (!isAscmi(type)) throw badRequest('Only the state’s consent form (DHCS 0303 or 0309) is sent for signature from here.');
  const memberId = String(input.member_id ?? '');
  const member = await getRecord(ctx, 'member', memberId);
  const form = ascmiForms[type];
  const choices = (input.choices ?? {}) as Record<string, string>;
  const unanswered = form.permissions.filter((key) => !(ascmiAnswers as readonly string[]).includes(String(choices[key] ?? '')));
  if (unanswered.length) throw badRequest('Record the member’s answer to each permission before sending the form. Nothing is pre-selected.');
  if (!(ascmiContactChoices as readonly string[]).includes(String(input.contact_choice ?? ''))) throw badRequest('Record the member’s choice about being contacted by text or phone.');
  const signerName = String(input.signer_name ?? '').trim();
  if (!signerName) throw badRequest('Enter the name of the person who signs.');
  const signers = Array.isArray(input.signers) ? (input.signers as string[]) : ['member'];
  // Everything the consent's own save rules ask for is checked now, so a signed request can always be recorded.
  const problems = ascmiProblems({ type, choices, contact_choice: String(input.contact_choice), contact_phone: (input.contact_phone as string | null) ?? null, signers, determined_by: (input.determined_by as string | null) ?? ctx.user.id, method: 'electronic', signed_on: todayOf(ctx), date_of_birth: toDay(member.date_of_birth), legal_rep_authority: input.legal_rep_authority === true, criteria: input.criteria as AscmiCriteria | undefined }, settingsOf(ctx));
  if (problems.length) throw badRequest(problems.join(' '));
  if (!input.determined_by) input = { ...input, determined_by: ctx.user.id };
  const representative = signers.includes('representative') && !signers.includes('member');
  const body = [
    `${form.number} (${form.edition})`, 'Authorization to Share Confidential Member Information', '',
    `Member: ${String(member.first_name ?? '')} ${String(member.last_name ?? '')}`.trim(), member.date_of_birth ? `Date of birth: ${new Date(`${toDay(member.date_of_birth)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })}` : '', '',
    'Your consent', 'These are the answers you gave when the form was explained to you. Read each one. If any is not what you chose, do not sign: decline, and tell your care team.', '',
    ...form.permissions.flatMap((key) => [ascmiPermissionText[key] ?? key, `Your answer: ${choices[key]}`, '']),
    'May we contact you by text or phone about your care?', `Your answer: ${String(input.contact_choice)}${input.contact_phone ? ` (${String(input.contact_phone)})` : ''}`, '',
    'Signing is your choice. If you do not sign, the information above is not shared, and it does not change your care or your benefits. You can cancel this permission at any time.',
  ].filter((line, index, all) => !(line === '' && all[index - 1] === '')).join('\n');
  const { createRequest, sendRequest } = await import('../documents/esign.js');
  const payload = { kind: 'consent', consent: { ...input, method: 'electronic', document_id: null, signature_request_id: null, signed_on: null }, requested_by: ctx.user.id };
  const request = await createRequest(ctx, {
    text: { title: `Consent to share information (${form.number})`, body, footer: `${form.number}, ${form.edition}. Recorded by ${ctx.user.name}.`, category: 'consent' }, payload,
    title: `Consent to share information (${form.number})`, memberId, episodeId: (input.episode_id as string | null) ?? null,
    signers: [{ kind: representative ? 'helper' : 'member', name: signerName, email: representative ? null : (member.email as string | null) ?? null, phone: representative ? null : (member.phone as string | null) ?? null, member_id: representative ? null : memberId, relationship: representative ? String(input.signer_relationship ?? '') || null : null, language: member.written_language === 'es' ? 'es' : 'en' }],
  });
  await carryCriteria(ctx, memberId, input.criteria);
  // Sending makes the request live: the member can sign in the member app, from their own link, or in person on this device.
  await sendRequest(ctx, request.id);
  return { requestId: request.id, number: String(request.number ?? '') };
}

/** When the signer has signed, the consent is recorded from what was sent, with the request as its evidence. */
async function consentFromSignedRequest(ctx: Ctx, request: RecordRow): Promise<void> {
  const payload = request.payload as { kind?: string; consent?: Row } | null;
  if (payload?.kind !== 'consent' || !payload.consent) return;
  const [has] = await query(`select 1 from o_consent where agency_id = $1 and signature_request_id = $2 and deleted_at is null limit 1`, [ctx.agency.id, request.id]);
  if (has) return;
  // The day it was signed, in the agency's time zone (the moment itself is on the request and its certificate).
  const signedOn = todayOf(ctx);
  await createRecord(ctx, 'consent', sys({ ...payload.consent, method: 'electronic', signature_request_id: request.id, signed_on: signedOn, received_on: signedOn, document_id: request.signed_document_id ?? null }), { system: true });
}
void import('../documents/esign.js').then(({ onRequestCompleted }) => onRequestCompleted((ctx, request) => consentFromSignedRequest(ctx, request as unknown as RecordRow)));
