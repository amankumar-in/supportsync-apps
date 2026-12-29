// Consents: the ledger, the ASCMI form choice, revocation, the may-share check used before any
// disclosure, the disclosure log and reminders before a consent ends.
import { rules as minorRules, sudHold, SUD_HOLD_WORDS, underOwnAge } from '../documents/minor-rules.js';
import { keptBasis } from '../documents/basis.js';
import { expectedConsents, housingNeedsPermission, medicationConsents, offerSharingForms, outsideCalifornia, programPairs } from '../consents/policy.js';
import { verbalAccepted } from '../consents/verbal.js';
import { limitOnSharing } from '../compliance/limits.js';
import { limitPanel } from '../compliance/limit-steps.js';
import { keepRefusal, needPart2Notice, writeDisclosure, type DisclosureFile } from '../compliance/disclosures.js';
import { query } from '../../db/client.js';
import { SENSITIVE_TAGS, type SensitiveTag } from '../../platform/sensitive.js';
import { TAG_KIND } from '../health-exchange/sensitivity.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan, personId } from '../../lib/context.js';
import { now, isAhead } from '../../lib/clock.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { MEMBER_WIDE } from '../../objects/consent-types.js';
import { createTask, settingsOf, sys, todayOf, careManagerOf } from './common.js';
import {
  addDays, addYears, ageOn, ascmiAnswers, ascmiContactChoices, ascmiFormFor, ascmiForms, ascmiPermissionText, ascmiProblems, ascmiRevocationForm, consentStatus, disclosureCategories, isAscmi, mayShare, toDay,
  type ConsentFacts, type ConsentStatus, type DisclosureCategory, type ShareDecision,
} from './rules.js';

type Row = Record<string, unknown>;
type AscmiCriteria = { managed_care?: unknown; bh_services?: unknown; ji_prerelease?: unknown };

function facts(row: Row, dob: string | null): ConsentFacts {
  const signed = toDay(row.signed_on); const gave = isAscmi(String(row.type)) ? (row.choices as Record<string, string> | null)?.SUD_PART2 === 'Yes' : ((row.categories ?? []) as string[]).includes('sud_part2');
  return {
    sud_hold: (gave || isAscmi(String(row.type))) && dob && signed ? sudHold({ age: ageOn(dob, signed), signers: row.signers as string[] | null }) : null,
    id: String(row.id), type: String(row.type), signed_on: toDay(row.signed_on), expires_on: toDay(row.expires_on), declined: row.declined === true,
    choices: (row.choices ?? null) as Record<string, string> | null, signers: (row.signers ?? null) as string[] | null,
    revocation_signed_on: toDay(row.revocation_signed_on), revocation_received_on: toDay(row.revocation_received_on), superseded_on: toDay(row.superseded_on),
    ended_on: toDay(row.ended_on), ended_reason: (row.ended_reason as string | null) ?? null, recipient_name: (row.recipient_name as string | null) ?? null,
    recipient_organization_id: (row.recipient_organization_id as string | null) ?? null, categories: (row.categories ?? null) as string[] | null,
  };
}
const memberConsents = (ctx: Ctx, memberId: string) => query<Row>(`select * from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null order by signed_on desc nulls last, created_at desc`, [ctx.agency.id, memberId]);

/** Consents about the whole member that closed with a case, because their own words name it. Whoever may read consents learns that there is one, with its dates, so that nobody shares or asks by mistake; never its kind, its words or its number. */
const closedConsents = async (ctx: Ctx, memberId: string, seen: Row[]): Promise<Row[]> => {
  const all = await openTags('consent check', () => query<Row>(`select * from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive_tags is not null and type = any($3) order by signed_on desc nulls last, created_at desc`, [ctx.agency.id, memberId, [...MEMBER_WIDE]]));
  const ids = new Set(seen.map((r) => r.id)); return all.filter((r) => !ids.has(r.id));
};
const CLOSED_DECIDES = 'A restricted consent determines this. Ask someone who can open it, or the privacy officer.';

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
  const dob = toDay(member.date_of_birth);
  const live = (row: Row): Row & { status: ConsentStatus } => ({ ...row, status: consentStatus(facts(row, dob), today, settings.consentReminderDays) });
  const consents = rows.map(live); const closed = (await closedConsents(ctx, memberId, rows)).map(live);
  const ascmi = consents.find((c) => isAscmi(c.type) && ['active', 'expiring'].includes(c.status)) ?? consents.find((c) => isAscmi(c.type) && c.signed_on) ?? null;
  const turns18 = dob && ageOn(dob, today) < minorRules.adultAge ? addYears(dob, minorRules.adultAge) : null;
  return {
    verbal: await verbalAccepted(ctx, memberId), limits: await limitPanel(ctx, memberId),
    member: { id: member.id, name: member._name, date_of_birth: member.date_of_birth, minor: dob ? ageOn(dob, today) < minorRules.adultAge : null, turns18On: turns18, under_own_age: Boolean(dob) && underOwnAge(ageOn(dob!, today)), adult_age: minorRules.adultAge, own_age: minorRules.ownConsentAge },
    ascmi: ascmi
      ? { id: ascmi.id, type: ascmi.type, formNumber: ascmi.form_number, status: ascmi.status, signedOn: ascmi.signed_on, expiresOn: ascmi.expires_on, choices: ascmi.choices ?? {}, contactChoice: ascmi.contact_choice ?? null, signers: ascmi.signers ?? [], revocationEffectiveOn: ascmi.revocation_effective_on ?? null }
      : closed.some((c) => isAscmi(c.type) && c.signed_on && ['active', 'expiring'].includes(c.status)) ? { status: 'active', message: 'A restricted consent is on file. Ask someone who can open it.' }
      : { status: 'not_signed', message: 'No ASCMI form is on file. Don’t delay services; offer the member the form.' },
    // Not having a consent never blocks care. It limits what may be shared.
    checklist: (await expectedConsents(ctx, memberId)).map((type) => {
      const latest = consents.find((c) => c.type === type); const kept = closed.find((c) => c.type === type);
      if (kept && (!latest || !['active', 'expiring'].includes(latest.status))) return { type, status: kept.status, consentId: null, signedOn: toDay(kept.signed_on), expiresOn: toDay(kept.expires_on) };
      return { type, status: latest?.status ?? 'not_signed', consentId: latest?.id ?? null, signedOn: latest?.signed_on ?? null, expiresOn: latest?.expires_on ?? null };
    }),
    // A consent form that was signed as a plain paper, before that way was closed: its questions were never asked, so no consent could be recorded. Nothing is made up: it is said, with the way to ask again.
    plain: (await query<{ type: string; name: string; number: string; signed_on: Date | null }>(`select t.consent_type as type, t.name, r.number, r.completed_at as signed_on from o_signature_request r join o_document_template t on t.id = r.template_id and t.agency_id = r.agency_id
        where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and r.status = 'completed' and t.consent_type is not null and t.consent_type <> 'electronic_records' and coalesce(r.keys->>'kind', '') <> 'consent_form' order by r.completed_at desc`, [ctx.agency.id, memberId]))
      .filter((r, i, all) => all.findIndex((x) => x.type === r.type) === i && !consents.some((c) => c.type === r.type && ['active', 'expiring'].includes(c.status)) && !closed.some((c) => c.type === r.type && ['active', 'expiring'].includes(c.status)))
      .map((r) => ({ ...r, signed_on: toDay(r.signed_on) })),
    medications: await medicationConsents(ctx, memberId), programs: await programPairs(ctx, memberId),
    // Where a signed permission for substance use information is not in force, and why.
    sud_notes: Object.fromEntries(rows.flatMap((r) => { const hold = facts(r, dob).sud_hold; return hold && (r.choices as Record<string, string> | null)?.SUD_PART2 !== 'No / Does not apply to me' && (hold === 'child_too' || ctx.can('phi.sensitive')) ? [[String(r.id), SUD_HOLD_WORDS[hold]]] : []; })),
    restricted: closed.map((c) => ({ status: c.status, signed_on: toDay(c.signed_on), declined_on: toDay(c.declined_on), expires_on: toDay(c.expires_on), ended_on: toDay(c.revocation_effective_on ?? c.ended_on ?? c.superseded_on) })),
    // What staff answered about treatment is read only by those who may see restricted records.
    consents: ctx.can('phi.sensitive') ? consents : consents.map(({ child_treatment: _hidden, ...c }) => c as (typeof consents)[number]),
  };
}

/**
 * The three AB 133 answers given on the consent screen are the case's answers too. They are saved on the member's open
 * cases as a normal change to the record, so the workflow step that asks them completes without anyone answering twice.
 */
export async function carryCriteria(ctx: Ctx, memberId: string, criteria: unknown): Promise<void> {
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
  return { consent: { ...consent, status: consentStatus(facts(consent, null), todayOf(ctx), settingsOf(ctx).consentReminderDays) } as RecordRow };
}

/** Records a revocation. It applies from the later of the date signed and the date received; earlier sharing is not affected. */
export async function revokeConsent(ctx: Ctx, id: string, input: { signedOn: string; receivedOn: string; method: string; documentRef?: string | null; notes?: string | null }) {
  assertCan(ctx, 'consent.edit');
  const consent = await getRecord(ctx, 'consent', id);
  if (!consent.signed_on) throw badRequest('There is no signed consent to revoke.');
  if (consent.revocation_signed_on) throw badRequest('This consent was already revoked.');
  const saved = await updateRecord(ctx, 'consent', id, { revocation_signed_on: input.signedOn, revocation_received_on: input.receivedOn, revocation_method: input.method, ...(input.notes ? { notes: input.notes } : {}) }, { reason: 'Revocation recorded' });
  return { consent: { ...saved, status: consentStatus(facts(saved, null), todayOf(ctx), settingsOf(ctx).consentReminderDays) } as RecordRow, effectiveOn: saved.revocation_effective_on, note: isAscmi(saved.type) ? 'Every “Yes” on the form now counts as “No / Does not apply to me” from that date. To change only some choices, record a new ASCMI form.' : null };
}

/** Ends a consent for a reason other than revocation: guardianship changed, or the member no longer meets an AB 133 condition. */
export async function endConsent(ctx: Ctx, id: string, input: { endedOn: string; reason: string; guardianshipChanged?: boolean }) {
  assertCan(ctx, 'consent.edit');
  const consent = await getRecord(ctx, 'consent', id);
  if (!consent.signed_on) throw badRequest('This consent was never signed.');
  if (input.reason.trim().length < 3) throw badRequest('Reason the consent ended is required.');
  if (input.endedOn > todayOf(ctx)) throw badRequest('The end date cannot be in the future.');
  const saved = await updateRecord(ctx, 'consent', id, { ended_on: input.endedOn, ended_reason: input.reason.trim(), ...(input.guardianshipChanged ? { guardianship_changed_on: input.endedOn } : {}) }, { reason: input.reason });
  await createTask(ctx, { subject: 'Offer the member a new consent form (the earlier one ended)', member_id: String(consent.member_id), episode_id: consent.episode_id as string | null, type: 'signature_needed', source: 'Consent', source_key: `consent_offer:${consent.member_id}` });
  return { consent: saved };
}

export interface DiscloseRequest { memberId: string; category: DisclosureCategory; recipientName?: string | null; recipientOrganizationId?: string | null; /** A family member or helper on file, or a health plan. */ recipientContactId?: string | null; recipientPayerId?: string | null; purpose?: string; on?: string; outOfState?: boolean; /** Only this consent counts, for a request that rests on one signed release. */ consentId?: string | null; /** The sensitive tags of the record that would leave. */ tags?: readonly string[] | null }
/** Kinds of information that a record with the tag Sensitive service can hold. Staff name the kind; "general" is no answer. */
const SERVICE_KINDS: DisclosureCategory[] = ['reproductive_health', 'gender_affirming_care', 'mental_health', 'hiv', 'sud_part2', 'sud_other', 'minor_consent_service', 'genetic'];
/** What a record is tagged as is part of what is shared, so nobody leaves it out by not choosing it. */
export function namesItsTags(categories: readonly DisclosureCategory[], tags: readonly string[] | null | undefined): void {
  const missing = (tags ?? []).filter((t) => (TAG_KIND[t] ? !categories.includes(TAG_KIND[t]!) : t === 'sensitive_service' && !categories.some((c) => SERVICE_KINDS.includes(c))));
  if (missing.length) throw fieldError('categories', `This record is marked ${missing.map((t) => SENSITIVE_TAGS[t as SensitiveTag]).join(' and ')}. Choose that kind of information too.`);
}
/** California says who is certain to be inside it; everybody else counts as outside. */
async function knownInCalifornia(ctx: Ctx, organizationId: string | null | undefined, said: boolean | undefined): Promise<boolean> {
  if (said || !organizationId) return false; const [o] = await query<{ state: string | null }>(`select state from o_organization where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, organizationId]); return /^(ca|california)$/i.test(o?.state?.trim() ?? '');
}
/**
 * The check made before sharing: may this kind of this member's information go to this recipient today?
 * Returns yes or no with the reason in plain words. It reads the consent ledger; it changes nothing.
 */
export async function canDisclose(ctx: Ctx, request: DiscloseRequest): Promise<ShareDecision & { category: DisclosureCategory; on: string }> {
  if (!(disclosureCategories as readonly string[]).includes(request.category)) throw badRequest('Choose the kind of information.');
  const on = request.on ?? todayOf(ctx); const outOfState = await outsideCalifornia(ctx, request.recipientOrganizationId, request.outOfState);
  const seen = await memberConsents(ctx, request.memberId); const rows = seen.filter((c) => !request.consentId || c.id === request.consentId);
  const [who] = await query<{ date_of_birth: string | null }>(`select date_of_birth::text as date_of_birth from o_member where id = $1 and agency_id = $2`, [request.memberId, ctx.agency.id]);
  const known = rows.map((r) => facts(r, who?.date_of_birth ?? null));
  const born = who?.date_of_birth ?? null; const about = {
    category: request.category, on, purpose: request.purpose, recipient_name: request.recipientName, recipient_organization_id: request.recipientOrganizationId,
    out_of_state: outOfState, housing_consent_required: request.category !== 'housing' || await housingNeedsPermission(ctx, request.memberId),
  };
  let decision = mayShare(known, about);
  // One that closed with a case counts as well. Where it changes the answer nobody shares on it unread: somebody who can open it decides.
  const closed = request.consentId ? [] : await closedConsents(ctx, request.memberId, seen);
  if (closed.length) { const whole = mayShare([...known, ...closed.map((r) => facts(r, born))], about); if (whole.allowed !== decision.allowed || (!whole.allowed && whole.reason !== decision.reason)) decision = { allowed: false, reason: CLOSED_DECIDES, basis: 'none', consent_id: null, next: 'privacy_review' }; }
  // A record tagged as an abortion or a sensitive service goes outside California, or to somebody whose state is not on file, only with the member's release for that recipient (PLAT-154).
  if (decision.allowed && decision.basis !== 'release_of_information' && request.tags?.some((t) => ['abortion', 'sensitive_service'].includes(t)) && !(await knownInCalifornia(ctx, request.recipientOrganizationId, request.outOfState))) {
    decision = { allowed: false, reason: 'This record can’t be sent outside California, or to a recipient whose state is not on file, without the member’s signed release for this recipient.', basis: 'none', consent_id: null, next: 'privacy_review' };
  }
  // Why a parent’s yes does not count is read only by staff who may see restricted records.
  if (decision.reason === SUD_HOLD_WORDS.only_member && !ctx.can('phi.sensitive')) decision = { ...decision, reason: 'No signed permission on file covers this kind of information.' };
  // What the member asked us not to share, and we agreed to, goes before every permission (45 CFR 164.522(a)). Within the agency there is no recipient.
  if (request.recipientName !== ctx.agency.name) {
    const kept = await limitOnSharing(ctx.agency.id, request.memberId, { name: request.recipientName, organizationId: request.recipientOrganizationId, contactId: request.recipientContactId, payerId: request.recipientPayerId }, request.category, request.on);
    if (kept?.stops) decision = { allowed: false, reason: kept.words, basis: 'none', consent_id: null, next: 'limited', limit_id: kept.limit.id };
    else if (kept && decision.allowed) decision = { ...decision, reason: `${decision.reason} ${kept.words}`, limit_id: kept.limit.id };
  }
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
  purpose: string; purposeDetail?: string | null; categories: DisclosureCategory[]; description: string; route?: string | null; routeId?: string | null; documentRef?: string | null; referralOutId?: string | null;
  requiredByLaw?: string | null; recipientState?: string | null; files?: DisclosureFile[]; /** The notice of 42 CFR 2.32 went with substance use treatment records. */ part2Notice?: boolean; /** Where it was tried, for the list of refused tries. */ place?: string; at?: Date | null; /** The information already left: it is recorded as it was, also without a legal basis. Only a log entry by hand may say this. */ happened?: boolean; /** The sensitive tags of the record that leaves. */ tags?: readonly string[] | null;
}): Promise<{ disclosure: RecordRow; decisions: ShareDecision[] }> {
  assertCan(ctx, 'disclosure.create');
  if (!input.categories.length) throw badRequest('Choose the kinds of information shared.');
  namesItsTags(input.categories, input.tags);
  const check = await canDiscloseMany(ctx, { tags: input.tags, memberId: input.memberId, categories: input.categories, recipientName: input.recipientName, recipientOrganizationId: input.recipientOrganizationId, purpose: input.purpose, outOfState: input.outOfState });
  const lawful = Boolean(input.requiredByLaw?.trim());
  if (lawful && !ctx.can('phi.sensitive')) throw forbidden('A disclosure required by law is recorded by the privacy officer or a supervisor.');
  if (input.purpose === 'mistake' && !input.happened) throw fieldError('purpose', '“Sent by mistake” is only for information that was already sent.');
  if (input.at && isAhead(input.at)) throw fieldError('at', 'Date and time cannot be in the future.');
  const wrong = !check.allowed && !lawful && input.happened === true;
  if (!check.allowed && !lawful && !wrong) {
    const blocked = check.decisions.filter((d) => !d.allowed);
    if (blocked.some((d) => d.next === 'offer_consent')) {
      await createTask(ctx, { subject: 'Offer the member a consent form: information could not be shared', member_id: input.memberId, episode_id: input.episodeId ?? null, type: 'signature_needed', source: 'Sharing check', source_key: `consent_offer:${input.memberId}` });
    }
    await keepRefusal(ctx, { memberId: input.memberId, recipientName: input.recipientName, categories: blocked.map((d) => d.category), purpose: input.purpose, reason: blocked.map((d) => d.reason).filter((r, i, all) => all.indexOf(r) === i).join(' '), place: input.place ?? 'Disclosure log' });
    const error = forbidden(`This cannot be shared. ${blocked.map((d) => d.reason).join(' ')} ${blocked.every((d) => d.next === 'limited') ? '' : 'Leave that information out, or get the member’s consent first.'}`.trim());
    (error as unknown as { fields?: unknown }).fields = blocked.map((d) => ({ path: d.category, message: d.reason }));
    throw error;
  }
  const bases = [...new Set(check.decisions.map((d) => d.basis))];
  const basis = wrong ? 'none' : lawful ? 'required_by_law' : bases.includes('ascmi_permission') ? 'ascmi_permission' : bases.includes('release_of_information') ? 'release_of_information' : bases.includes('ab133') ? 'ab133' : 'treatment_payment_operations';
  const consentId = wrong ? null : check.decisions.find((d) => d.category === 'sud_part2' && d.consent_id)?.consent_id ?? check.decisions.find((d) => d.consent_id)?.consent_id ?? null;
  if (!lawful && !input.happened) needPart2Notice(input.categories, consentId, input.part2Notice);
  const disclosure = await writeDisclosure(ctx, {
    memberId: input.memberId, episodeId: input.episodeId, recipientName: input.recipientName, recipientOrganizationId: input.recipientOrganizationId, careTeamMemberId: input.careTeamMemberId, recipientState: input.recipientState, outOfState: input.outOfState,
    purpose: input.purpose, purposeDetail: input.purposeDetail, categories: input.categories, description: input.description, route: input.route, routeId: input.routeId, documentRef: input.documentRef, files: input.files, referralOutId: input.referralOutId, legalBasis: basis, consentId,
    basisDetail: lawful ? `Required by law: ${input.requiredByLaw!.trim()}` : check.decisions.map((d) => d.reason).filter((r, i, all) => all.indexOf(r) === i).join(' '), checkResult: check.decisions, part2Notice: !lawful && input.categories.includes('sud_part2') && input.part2Notice === true, by: personId(ctx), at: input.at,
  });
  return { disclosure, decisions: check.decisions };
}

/** The list a member can ask for: who received their information, when and why. */
export async function disclosureAccounting(ctx: Ctx, memberId: string, from?: string, to?: string) {
  assertCan(ctx, 'disclosure.view');
  await getRecord(ctx, 'member', memberId);
  const rows = await query<Row>(
    `select d.id, d.number, d.disclosed_at, d.recipient_name, d.recipient_state, d.recipient_address, d.purpose, d.purpose_detail, d.categories, d.description, d.route, d.files, d.legal_basis, d.consent_id, d.basis_detail, d.part2_notice, d.voided, d.delivery, d.delivery_on::text as delivery_on, u.name as disclosed_by_name, d.correction, d.suspended_until::text as suspended_until,
            (select x.number from o_disclosure x where x.id = d.corrects_id) as corrects, (select x.number from o_disclosure x where x.agency_id = d.agency_id and x.corrects_id = d.id and x.deleted_at is null limit 1) as corrected_by
       from o_disclosure d left join "user" u on u.id = d.disclosed_by
      where d.agency_id = $1 and d.member_id = $2 and d.deleted_at is null and ($3::date is null or agency_day($1, d.disclosed_at) >= $3::date) and ($4::date is null or agency_day($1, d.disclosed_at) <= $4::date)
      order by d.disclosed_at desc, d.created_at desc`, [ctx.agency.id, memberId, from ?? null, to ?? null]);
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
    const status = consentStatus(facts(row, null), today, settings.consentReminderDays);
    if (status !== row.status) { await query(`update o_consent set status = $3 where id = $1 and agency_id = $2`, [row.id, ctx.agency.id, status]); statusChanges++; }
    if (status !== 'expiring') continue;
    const channel = isAscmi(row.type) ? (row.contact_choice && row.contact_choice !== 'No' ? `The member chose: ${row.contact_choice}.` : 'The member did not agree to text or phone contact about consent: staff follow-up only.') : '';
    const dob = toDay(row.date_of_birth);
    const becauseOf18 = dob && toDay(row.expires_on) === addYears(dob, 18);
    // Asked once: a task that somebody has finished is not made again the next day, and where the sharing form could not be renewed by itself, that task already asks.
    const [asked] = await query(`select 1 from o_task where agency_id = $1 and deleted_at is null and ((source_key = $2 and status in ('done', 'cancelled')) or (source_key = $3 and status not in ('done', 'cancelled')))`, [ctx.agency.id, `consent_expiry:${row.id}`, `consent_renew:${row.id}`]);
    if (asked) continue;
    // The server has no name of its own for a task: it goes to who collected the consent, else to the care manager of the case.
    const assignee = (row.collected_by as string | null) ?? (await careManagerOf(ctx, row.episode_id as string | null)) ?? (ctx.user.id.startsWith('system') ? null : ctx.user.id);
    await createTask(ctx, {
      subject: becauseOf18 ? 'Consent ends on the member’s 18th birthday: offer a new form' : 'Consent is ending soon: offer the member a new form', due_date: addDays(String(toDay(row.expires_on)), -7),
      member_id: String(row.member_id), episode_id: row.episode_id as string | null, assignee_id: assignee, type: 'signature_needed',
      description: `Consent ${row.number} ends on ${toDay(row.expires_on)}. ${channel}`.trim(), source: 'Consent reminder', source_key: `consent_expiry:${row.id}`,
    });
    reminders++;
  }
  // A helper's access was given for a child. Before the 18th birthday somebody looks at each one with the member.
  const soon = await query<{ member_id: string; dob: string; n: number; lead: string | null }>(
    `select m.id as member_id, m.date_of_birth::text as dob, count(*)::int as n, m.care_manager_id as lead from o_member m join portal_grant g on g.member_id = m.id and g.agency_id = m.agency_id and g.revoked_at is null
      where m.agency_id = $1 and m.deleted_at is null and m.date_of_birth + interval '18 years' between $2::date and $2::date + $3::int group by 1, 2, 4`, [ctx.agency.id, today, settings.consentReminderDays]);
  for (const r of soon) { await createTask(ctx, { subject: `Review ${r.n === 1 ? 'one helper’s access' : `the access of ${r.n} helpers`}: the member turns 18 soon`, due_date: addDays(addYears(r.dob, 18), -7), member_id: r.member_id, assignee_id: r.lead ?? ctx.user.id, source: 'Consent reminder', source_key: `helper_access_18:${r.member_id}` }); reminders++; }
  await offerSharingForms(ctx);
  return { reminders, statusChanges };
}

/** Runs a check on consents about the whole member, also on those whose words closed them with a case. For an answer of yes or no with its dates. */
export const withClosedConsents = <T>(type: string, run: () => Promise<T>): Promise<T> => (MEMBER_WIDE.has(type) ? openTags('consent check', run) : run());
/** Whether a consent of one type is in force for a member today. Used by video and phone visits before they start. */
export async function consentInForce(agencyId: string, memberId: string, type: string, today: string, reminderDays = 30): Promise<{ id: string; signedOn: string | null; method: string | null } | null> {
  const rows = await withClosedConsents(type, () => query<Row>(`select * from o_consent where agency_id = $1 and member_id = $2 and type = $3 and deleted_at is null order by signed_on desc nulls last, created_at desc`, [agencyId, memberId, type]));
  const live = rows.find((row) => ['active', 'expiring'].includes(consentStatus(facts(row, null), today, reminderDays)));
  return live ? { id: String(live.id), signedOn: toDay(live.signed_on), method: (live.method as string | null) ?? null } : null;
}

// ----- Requests sent before forms were answered by the signer (their answers were typed by staff) -----
/** When the signer has signed, the consent is recorded from what was sent, with the request as its evidence. */
export async function consentFromSignedRequest(ctx: Ctx, request: RecordRow): Promise<void> {
  const payload = request.payload as { kind?: string; consent?: Row } | null;
  if (payload?.kind !== 'consent' || !payload.consent) return;
  const [has] = await openTags('follow-up', () => query(`select 1 from o_consent where agency_id = $1 and signature_request_id = $2 and deleted_at is null limit 1`, [ctx.agency.id, request.id]));
  if (has) return;
  // The day it was signed, in the agency's time zone (the moment itself is on the request and its certificate).
  const signedOn = todayOf(ctx);
  const basis = (await keptBasis(ctx.agency.id, request.id))?.words ?? null;
  await createRecord(ctx, 'consent', sys({ ...payload.consent, consent_basis: basis, method: 'electronic', signature_request_id: request.id, signed_on: signedOn, received_on: signedOn, document_id: request.signed_document_id ?? null }), { system: true });
}
