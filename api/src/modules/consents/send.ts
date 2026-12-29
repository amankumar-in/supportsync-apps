// Giving consent forms to the person who signs. Each form becomes one signature request, in the language the person reads when
// that wording is approved. The person marks their own answers: nothing is pre-selected and staff cannot answer for them. When
// they have signed, on screen or on paper, the consent is recorded from what they marked. Precedent: DocuSign, Epic Welcome.
import { programNameSql } from '../../platform/program-name.js';
import { OWN_SUD_CONSENT, underOwnAge } from '../documents/minor-rules.js';
import { NOBODY_WORDS, nobodyMaySign } from './hold-task.js';
import { expectedConsents } from './policy.js';
import { keptBasis } from '../documents/basis.js';
import { relationWords } from '../documents/relation.js';
import { onRequestCompleted, onRequestDeclined } from '../documents/sign-events.js';
import { agreementFromConsent } from '../messaging/agreements.js';
import { randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, notFound, ifMissing, needs } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, settingsOf, sys, todayOf } from '../clinical/common.js';
import { now } from '../../lib/clock.js';
import { carryCriteria, consentFromSignedRequest, consentInForce, revokeConsent } from '../clinical/consents.js';
import { ASCMI_DEFAULT_FROM, addMonths, ageOn, ascmiAnswers, consentExpiry, ascmiContactChoices, ascmiFormFor, ascmiForms, ascmiProblems, isAscmi, toDay } from '../clinical/rules.js';
import { createRequest, needsBoth, sendRequest, startInPerson, suggestSigners, type RequestRow, type SignerInput, type SignerRow } from '../documents/esign.js';
import { buildMergeData, fieldNames } from '../documents/merge.js';
import { renderTemplate } from '../documents/template.js';
import { agreementOf } from './agreement.js';
import { blanksIn, allForms, draftAllowed, formTexts, getForm, wordingProblem, type ConsentForm, type FormLanguage } from './forms.js';
import { CATEGORY_NAMES_ES, CONTACT_KEY, FRAME, RELEASE_FRAME } from './standard.js';

type Criteria = { managed_care: boolean; bh_services: boolean; ji_prerelease: boolean };
export interface SignerRef { kind: 'member' | 'helper'; contact_id?: string | null }
/** What the request carries so the consent can be recorded when it is signed. */
interface ConsentPayload {
  kind: 'consent_form'; form_key: string; consent_type: string; language: FormLanguage; packet: string; packet_position: number; valid_months: number | null; template_id: string | null; template_version: number | null; title: string;
  questions: Array<{ text: string; answers: string[]; key: string; yes: number; consent_type?: string | null }>; criteria?: Criteria | null; contact_phone?: string | null; revokes?: string | null;
  signers: string[]; signer_relationship: string | null; legal_rep_authority: boolean; determined_by: string | null; requested_by: string | null; from_member_app?: boolean;
  /** Release of information: who may receive what, and when it ends. */ release?: ReleaseInput | null;
  /** The young child signs beside the parent (only said when they do). */ child_signs?: boolean;
  /** The member's own paper about their substance use information, which no parent's page or message shows. */ own_part2?: boolean;
}
export interface ChildTreatment { answer: boolean; from: 'staff' | 'records'; by: string; name: string }

const lastTen = (value: unknown) => String(value ?? '').replace(/\D/g, '').slice(-10);
/** Which of the member's own phone and email no helper also has. Their own paper goes only there. */
export async function ownContact(agencyId: string, memberId: string): Promise<{ sms: boolean; email: boolean; problem: string | null; note: string | null }> {
  const [m] = await query<{ phone: string | null; email: string | null }>(`select phone, email from o_member where id = $1 and agency_id = $2`, [memberId, agencyId]);
  const others = await query<{ phone: string | null; email: string | null }>(`select phone, email from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null`, [agencyId, memberId]);
  const phoneShared = Boolean(m?.phone) && others.some((o) => lastTen(o.phone) === lastTen(m!.phone)); const emailShared = Boolean(m?.email) && others.some((o) => o.email?.trim().toLowerCase() === m!.email!.trim().toLowerCase());
  const sms = Boolean(m?.phone) && !phoneShared; const email = Boolean(m?.email) && !emailShared;
  const shared = [phoneShared && 'phone number', emailShared && 'email address'].filter(Boolean).join(' and ');
  return { sms, email, problem: sms || email ? null : shared ? `The member’s ${shared} ${phoneShared && emailShared ? 'are' : 'is'} also used by a helper. Choose In person, on this device.` : 'The member has no phone number or email address of their own. Choose In person, on this device.',
    note: shared && (sms || email) ? `Sent only by ${sms ? 'text' : 'email'}: a helper also uses the member’s ${shared}.` : null };
}
export interface ReleaseInput { categories: string[]; recipient_name?: string | null; recipient_organization_id?: string | null; purpose?: string | null; expires_on?: string | null; expiry_event?: string | null; /** The member asked for an end date more than a year away. */ longer_asked?: boolean | null }

const longDay = (day: string, language: FormLanguage) => new Date(`${day}T12:00:00Z`).toLocaleDateString(language === 'spanish' ? 'es-US' : 'en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
const OPEN = `('sent','viewed','partly_signed')`;

/** Whether staff are asked if the child gets substance use treatment, and the program that already says so. Only for a young child. */
async function childTreatment(ctx: Ctx, member: RecordRow, today: string): Promise<{ ask: boolean; on_file: string | null }> {
  const born = toDay(member.date_of_birth);
  if (!born || !underOwnAge(ageOn(born, today)) || member.is_minor_consent || member.safety_hold) return { ask: false, on_file: null };
  const [found] = await query<{ name: string }>(`select ${programNameSql('p', 'e.member_id', 'e')} as name from o_episode e join o_program p on p.id = e.program_id and p.agency_id = e.agency_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and e.stage <> 'closed' and p.part2_program limit 1`, [ctx.agency.id, member.id]);
  return { ask: true, on_file: found?.name ?? null };
}

/** Everything the "Send consents" screen shows: each form, whether it is on file, the languages it can be given in, and who may sign. */
export async function consentOptions(ctx: Ctx, memberId: string) {
  assertCan(ctx, 'consent.view');
  const member = await getRecord(ctx, 'member', memberId); const today = todayOf(ctx); const draftOk = draftAllowed(ctx.agency, member as Record<string, unknown>);
  const [forms, { signers, safetyHold, memberOnly }, agreement, asked, episodes] = await Promise.all([
    allForms(ctx.agency.id), suggestSigners(ctx, memberId), agreementOf(ctx.agency, memberId),
    query<{ id: string; number: string; title: string; document_id: string; form_key: string; status: string; sent_at: Date | null; signer_id: string; signer_name: string; wants_paper: boolean; staff_explain_needed: boolean; own_part2: boolean; payload: { release?: { recipient_name?: string | null } | null } | null }>(
      `select r.id, r.number, r.title, r.document_id, r.keys->>'form_key' as form_key, coalesce((r.keys->>'own_part2')::boolean, false) as own_part2, r.status, r.sent_at, s.id as signer_id, s.name as signer_name, s.wants_paper_at is not null as wants_paper, s.staff_explain_needed, r.payload
         from o_signature_request r join lateral (select * from sig_signer x where x.request_id = r.id and x.status not in ('signed','declined','skipped') order by x.position, x.created_at limit 1) s on true
        where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and r.status in ${OPEN} and r.keys->>'kind' = 'consent_form' order by r.sent_at, (r.keys->>'packet_position')::int`, [ctx.agency.id, memberId]),
    query<{ id: string; number: string; a: boolean | null; b: boolean | null; j: boolean | null }>(`select id, number, ab133_managed_care as a, ab133_bh_services as b, ab133_ji_prerelease as j from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed' order by created_at desc`, [ctx.agency.id, memberId]),
  ]);
  const waiting = asked.map(({ payload, ...r }) => ({ ...r, recipient: payload?.release?.recipient_name ?? null })); const list = await expectedConsents(ctx, memberId); const out = [];
  for (const form of forms) {
    if (form.key === 'ascmi_revocation' || !form.active || form.consent_type === 'electronic_records') continue;
    const types = [...new Set([...form.questions.flatMap((q) => (q.consent_type ? [q.consent_type] : [])), ...(form.questions.some((q) => q.consent_type) ? [] : [form.consent_type])])];
    const held = await Promise.all(types.map((t) => consentInForce(ctx.agency.id, memberId, t, today)));
    out.push({
      key: form.key, name: form.name, number: form.number, consent_type: form.consent_type, types, state: form.state, on_file: held.every(Boolean), expected: types.some((t) => list.includes(t)) || (form.state && today >= ASCMI_DEFAULT_FROM), /** What is offered when somebody asks for a release. */ default_release: form.state && today >= ASCMI_DEFAULT_FROM, waiting: waiting.find((w) => !w.own_part2 && w.form_key === form.key) ?? null,
      languages: Object.fromEntries((['english', 'spanish'] as const).map((l) => [l, { problem: wordingProblem(form, l, draftOk), approved: form.wording[l].status === 'approved', /** The blanks of the wording nobody has filled in, as words. */ blanks: blanksIn(form.wording[l].texts).map((b) => b.slice(1, -1).toLowerCase().replace(/medi-cal/g, 'Medi-Cal')) }])),
    });
  }
  const episode = episodes[0]; const criteria = episode && [episode.a, episode.b, episode.j].every((v) => typeof v === 'boolean') ? { managed_care: episode.a!, bh_services: episode.b!, ji_prerelease: episode.j! } : null;
  return {
    member: { id: member.id, name: member._name, phone: member.phone ?? null, email: member.email ?? null, language: member.written_language === 'spanish' ? 'spanish' as const : 'english' as const, other_language: ![null, undefined, '', 'english', 'spanish'].includes(member.written_language as never), interpreter_needed: member.interpreter_needed === true },
    safety_hold: safetyHold, member_only: memberOnly, own_contact: signers.some((s) => s.kind === 'member' && s.own_part2) ? await ownContact(ctx.agency.id, memberId) : null, nobody: (await nobodyMaySign(ctx.agency.id, memberId, today)) ? NOBODY_WORDS : null, child_treatment: await childTreatment(ctx, member, today), agreement, forms: out, waiting, criteria, episode_id: episode?.id ?? null, signers: signers.filter((s) => s.kind === 'member' || s.kind === 'helper'),
  };
}

export interface SendInput {
  member_id: string; forms: string[]; signers?: SignerRef[]; language?: FormLanguage | null; english_if_missing?: boolean; delivery: 'send' | 'in_person' | 'paper'; criteria?: Criteria | null; release?: ReleaseInput | null; message?: string | null;
  /** Why the signature is needed and by when, for staff. */ needed_reason?: string | null; needed_by?: string | null;
  /** A young child and a sharing form: does the child get substance use treatment? */ child_treatment?: boolean | null;
  /** No text, email or call goes out: the member did not agree to be contacted that way. The form still waits for them. */ quiet?: boolean;
}
/** Why a rule can never send this consent form by itself, whoever the member is: a person has to answer something first, or the member starts it. Null when it can. */
export async function neverByRule(agencyId: string, templateId: string): Promise<string | null> {
  const form = await getForm(agencyId, templateId).catch(ifMissing(null)); if (!form) return null;
  if (form.key === 'ascmi_revocation' || form.consent_type === 'electronic_records') return `“${form.name}” is started by the member, so a rule cannot send it.`;
  if (isAscmi(form.key)) return `“${form.name}” needs three answers about the member (AB 133) from a person, so a rule cannot send it. Send it from the member’s consents.`;
  if (form.consent_type === 'release_of_information') return `“${form.name}” names who gets the information and until when. A person fills that in, so a rule cannot send it. Send it from the member’s consents.`;
  const blanks = blanksIn({ body: Object.values(form.wording.english.texts ?? {}).join('\n') }); if (blanks.length) return `“${form.name}” still has blanks to fill: ${blanks.join(', ')}. Fill them in on the form first.`;
  return wordingProblem(form, 'english', true);
}

export async function sendConsents(ctx: Ctx, input: SendInput) {
  const options = await consentOptions(ctx, input.member_id); const member = await getRecord(ctx, 'member', input.member_id);
  if (!input.forms.length) throw fieldError('forms', 'Select at least one consent form.');
  const refs = input.signers?.length ? input.signers : [{ kind: 'member' as const }];
  // A young child is asked to sign only when in substance use treatment and a sharing form is among them (minor-rules.ts).
  let treatment: ChildTreatment | null = null;
  if (options.child_treatment.ask && input.forms.some((key) => isAscmi(key))) {
    const answer = options.child_treatment.on_file ? true : input.child_treatment;
    if (answer === null || answer === undefined) throw fieldError('child_treatment', 'Answer whether this child gets substance use treatment.');
    treatment = { answer, from: options.child_treatment.on_file ? 'records' : 'staff', by: ctx.user.id, name: ctx.user.name };
    if (answer) {
      if (!input.forms.every((key) => isAscmi(key))) throw fieldError('forms', 'Send the sharing form on its own: the child signs it too.');
      if (!refs.some((r) => r.kind === 'member') || !refs.some((r) => r.kind === 'helper')) throw fieldError('signers', 'Both must sign. Because the child gets substance use treatment, sharing it needs permission from the child and a parent or guardian.');
    }
  }
  const signers: Array<SignerInput & { contact?: Record<string, unknown> }> = [];
  for (const ref of refs) {
    const found = options.signers.find((s) => s.kind === ref.kind && (ref.kind === 'member' || s.contact_id === ref.contact_id));
    if (!found) throw fieldError('signers', 'Select who signs from the member and their contacts.');
    // A child under 12 signs the state's sharing form beside the parent, and nothing else.
    if (found.blocked && !(ref.kind === 'member' && found.signs_too && treatment?.answer) && !(ref.kind === 'member' && found.own_part2 && refs.length === 1 && input.forms.every((key) => isAscmi(key)))) throw fieldError('signers', `${found.name} cannot sign. ${found.blocked}`);
    signers.push({ kind: ref.kind, name: String(found.name), email: found.email as string | null, phone: found.phone as string | null, member_id: input.member_id, contact_id: (found.contact_id as string | undefined) ?? null, relationship: ref.kind === 'helper' ? (found.relationship as string | null) : null, language: String(found.language) });
  }
  // One person signs for the member. Two sign only where the rule asks for both.
  if (refs.length > 1 && !treatment?.answer) throw fieldError('signers', 'One person is enough. Choose who signs.');
  // A member of 12 to 17 may sign the sharing form alone, for their own permission about substance use information and nothing
  // else. It is a paper of its own, sent only to them.
  const own = signers.length === 1 && signers[0]!.kind === 'member' && Boolean(options.signers.find((s) => s.kind === 'member')?.own_part2) && input.forms.every((key) => isAscmi(key));
  if (own && input.delivery === 'send') { const reach = await ownContact(ctx.agency.id, input.member_id); if (reach.problem) throw fieldError('delivery', reach.problem); }
  // Signing on this device is electronic too: a member who took the agreement back gets paper.
  if (input.delivery !== 'paper' && options.agreement.state === 'withdrawn' && signers.some((s) => s.kind === 'member')) throw fieldError('delivery', 'This member withdrew consent to electronic documents. Choose On paper.');
  if (input.delivery === 'send') {
    if (signers.some((s) => !s.email && !s.phone)) throw fieldError('delivery', `${signers.find((s) => !s.email && !s.phone)!.name} has no email address or phone number. Choose In person or Paper.`);
  }
  const wanted: FormLanguage = input.language ?? (signers[0]!.language === 'es' ? 'spanish' : 'english');
  // Everything is checked before the first form is made, so a problem with one never leaves half of them sent.
  const plan: Array<{ form: ConsentForm; language: FormLanguage }> = []; const draftOk = draftAllowed(ctx.agency, member as Record<string, unknown>);
  for (const key of new Set(input.forms)) {
    let form = await getForm(ctx.agency.id, key);
    if (form.key === 'ascmi_revocation' || form.consent_type === 'electronic_records') throw fieldError('forms', `${form.name} is started by the member.`);
    if (isAscmi(form.key)) {
      if (!input.criteria) throw fieldError('criteria', 'Answer the three AB 133 questions.');
      form = await getForm(ctx.agency.id, ascmiFormFor(input.criteria));
      if (plan.some((p) => p.form.key === form.key)) continue;
    }
    // Releases to different people are different permissions and may wait side by side.
    const waiting = options.waiting.find((w) => w.own_part2 === own && w.form_key === form.key && (form.consent_type !== 'release_of_information' || (w.recipient ?? '').trim().toLowerCase() === (input.release?.recipient_name ?? '').trim().toLowerCase()));
    if (waiting) throw fieldError('forms', `${form.name} is already waiting for a signature (${waiting.number}).`);
    if (form.consent_type === 'release_of_information') checkRelease(input.release, todayOf(ctx));
    let language = wanted; let problem = wordingProblem(form, language, draftOk);
    if (problem && language !== 'english' && input.english_if_missing) { language = 'english'; problem = wordingProblem(form, language, draftOk); }
    if (problem) throw fieldError(language === 'english' ? 'forms' : 'language', problem);
    plan.push({ form, language });
  }
  if (input.criteria && plan.some((p) => isAscmi(p.form.key))) await carryCriteria(ctx, input.member_id, input.criteria);
  // The paper names the recipient, also when only the organization was chosen.
  if (input.release && !input.release.recipient_name?.trim() && input.release.recipient_organization_id) input = { ...input, release: { ...input.release, recipient_name: String((await getRecord(ctx, 'organization', input.release.recipient_organization_id))._name) } };
  const packet = randomUUID(); const requests: Array<{ id: string; number: string; form: string; language: FormLanguage }> = [];
  for (const [index, { form, language }] of plan.entries()) {
    const request = await makeRequest(ctx, member, form, language, signers, { ownPart2: own, childTreatment: isAscmi(form.key) ? treatment : null, packet, position: index + 1, criteria: input.criteria, release: input.release, episodeId: options.episode_id });
    requests.push({ id: request.id, number: request.number, form: form.name, language });
  }
  if (input.message?.trim()) await query(`update o_signature_request set message = $2 where agency_id = $1 and id = any($3::uuid[])`, [ctx.agency.id, input.message.trim(), requests.map((r) => r.id)]);
  const needed = { ...(input.needed_reason?.trim() ? { needed_reason: input.needed_reason.trim() } : {}), ...(input.needed_by ? { needed_by: input.needed_by } : {}) };
  if (Object.keys(needed).length) for (const request of requests) await updateRecord(ctx, 'signature_request', request.id, needed, { system: true });
  let link: string | null = null; let delivered = false; let refused: string | null = null;
  for (const [index, request] of requests.entries()) {
    // One message for the whole set: each finished document opens the next.
    const sent = await sendRequest(ctx, request.id, input.delivery === 'send' ? { quiet: index > 0 || input.quiet === true } : input.delivery === 'paper' ? { paper: true } : { inPerson: true });
    if (index === 0 && input.delivery === 'send') { link = sent.links[0]?.url ?? null; delivered = Boolean(sent.links[0]?.delivered); refused = sent.links[0]?.refused ?? null; }
  }
  // The member's own paper is a restricted record: no helper finds it among the member's documents.
  if (own) await query(`update o_document set sensitive = true where agency_id = $1 and id in (select document_id from o_signature_request where agency_id = $1 and id = any($2::uuid[]))`, [ctx.agency.id, requests.map((r) => r.id)]);
  let sign_path: string | null = null;
  if (input.delivery === 'in_person') { const [first] = await query<{ id: string }>(`select id from sig_signer where request_id = $1 order by position, created_at limit 1`, [requests[0]!.id]); sign_path = (await startInPerson(ctx, requests[0]!.id, first!.id)).url; }
  if (input.delivery === 'paper') await query(`update sig_signer set wants_paper_at = $3 where agency_id = $1 and request_id = any($2::uuid[])`, [ctx.agency.id, requests.map((r) => r.id), now()]);
  await closeTask(ctx, `consent_offer:${input.member_id}`);
  return { requests, sign_path, link, delivered, refused };
}

function checkRelease(release: ReleaseInput | null | undefined, today: string): asserts release is ReleaseInput {
  if (!release?.categories?.length) throw fieldError('release.categories', 'Information covered is required.');
  if (!release.recipient_name?.trim() && !release.recipient_organization_id) throw fieldError('release.recipient_name', 'Recipient is required.');
  if (!release.expires_on && !release.expiry_event?.trim()) throw fieldError('release.expires_on', 'End date or end event is required.');
  if (release.expires_on && release.expires_on < today) throw fieldError('release.expires_on', 'The end date cannot be in the past.');
  // Civil Code 56.11(b)(8): one year or less, unless the person who signs asks for a later date.
  if (release.expires_on && release.expires_on > addMonths(today, 12) && !release.longer_asked) throw fieldError('release.expires_on', 'A release expires within one year unless the member asks for a later date.');
}

/** The number as a person reads it; the record keeps it as it is. */
const shownPhone = (value: string | null) => { const d = String(value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(value ?? ''); };

interface MakeInput { packet: string; position: number; criteria?: Criteria | null; release?: ReleaseInput | null; episodeId?: string | null; revokes?: string | null; fromMemberApp?: boolean; childTreatment?: ChildTreatment | null; ownPart2?: boolean }
export async function makeRequest(ctx: Ctx, member: RecordRow, form: ConsentForm, language: FormLanguage, signers: SignerInput[], more: MakeInput): Promise<RequestRow> {
  const words = formTexts(form, language); const frame = FRAME[language]; const t = words.texts; const today = todayOf(ctx);
  const kinds = [...new Set(signers.map((s) => (s.kind === 'member' ? 'member' : 'representative')))]; const helper = signers.find((s) => s.kind === 'helper');
  const [contact] = helper?.contact_id ? await query<{ relationship: string | null }>(`select relationship from o_member_contact where id = $1 and agency_id = $2`, [helper.contact_id, ctx.agency.id]) : [];
  const dob = toDay(member.date_of_birth); const phone = (member.phone as string | null) ?? null;
  const payload: ConsentPayload & Record<string, unknown> = {
    kind: 'consent_form', form_key: form.key, consent_type: form.consent_type, language, packet: more.packet, packet_position: more.position, valid_months: form.valid_months, template_id: form.template_id, template_version: form.version, title: t.title!, questions: words.questions,
    criteria: more.criteria ?? null, contact_phone: phone, revokes: more.revokes ?? null, signers: kinds, signer_relationship: contact?.relationship ?? null, legal_rep_authority: Boolean(helper), determined_by: ctx.user.id === 'system' ? null : ctx.user.id, requested_by: ctx.user.id === 'system' ? null : ctx.user.id,
    child_signs: more.childTreatment?.answer || undefined, own_part2: more.ownPart2 || undefined,
    from_member_app: more.fromMemberApp ?? false, release: form.consent_type === 'release_of_information' ? more.release ?? null : null,
  };
  let body: string; let closing: string | undefined; let title = t.title!;
  if (form.state) {
    // What the save rules will ask for is checked now, so a signed form can always be recorded.
    if (isAscmi(form.key) && !more.ownPart2) {
      if (!phone) throw needs('Add the member’s phone number first. The form asks about contact by text and phone.', { to: `/o/member/${member.id}?edit=1&field=phone`, label: 'Add phone number', may: 'member.edit' }, 'member_id');
      const every = Object.fromEntries(ascmiForms[form.key].permissions.map((p) => [p, ascmiAnswers[0]]));
      const problems = ascmiProblems({ type: form.key, choices: every, contact_choice: ascmiContactChoices[0], contact_phone: phone, signers: kinds, determined_by: payload.determined_by ?? 'member', sud_treatment: more.childTreatment?.answer ?? null, minor_consent: Boolean(member.is_minor_consent), method: 'electronic', signed_on: today, date_of_birth: dob, legal_rep_authority: payload.legal_rep_authority, criteria: more.criteria ?? undefined }, { verbalConsentAccepted: false });
      if (problems.length) throw badRequest(problems.join(' '));
    }
    title = `${t.title} (${form.number})`;
    body = [`${form.number} (${form.edition})`, `${frame.member}: ${String(member.first_name ?? '')} ${String(member.last_name ?? '')}`, dob ? `${frame.dob}: ${longDay(dob, language)}` : '', isAscmi(form.key) ? `${frame.phone}: ${shownPhone(phone)}` : '', '', ...(form.key === 'ascmi_revocation' ? [t.intro!, '', t.effect!] : [frame.mark])].filter((l, i) => l !== '' || i > 3).join('\n');
    closing = form.key === 'ascmi_revocation' ? undefined : frame.closing;
  } else {
    const data = await buildMergeData(ctx, { memberId: member.id, episodeId: more.episodeId ?? null });
    const merged = renderTemplate(t.body!, data, today);
    if (merged.missing.length) throw badRequest(`${form.name} needs information that is not on file: ${(await fieldNames(ctx, merged.missing)).join(', ')}.`);
    body = merged.text;
    // What, with whom, why and until when come first; the rights follow.
    if (payload.release) { const facts = releaseLines(payload.release, language, await categoryLabels(ctx), { from: ctx.agency.name, signsFor: helper ? await representative(ctx, helper, language) : null }); const at = body.indexOf('\n## '); body = at < 0 ? body + facts : `${body.slice(0, at)}${facts}\n${body.slice(at)}`; }
    if (words.questions.length) body += `\n\n${frame.mark}`;
  }
  const draft = form.wording[language].status !== 'approved';
  // On the member's own paper the form stays whole, and only the substance use question is theirs to answer.
  if (more.ownPart2) body = body.replace(frame.mark, frame.ownMark);
  const made = await createRequest(ctx, {
    title, memberId: member.id, episodeId: more.episodeId ?? null, payload, signers,
    text: {
      title, body, closing, footer: `${form.number ? `${form.number}, ${form.edition}` : `${form.name}, ${frame.version} ${form.version ?? 1}`}${draft ? ' (draft wording, fictional use only)' : ''}`, category: form.consent_type === 'release_of_information' ? 'release' : 'consent', fontSize: form.consent_type === 'release_of_information' ? Math.max(14, form.font_size ?? 14) : form.font_size ?? undefined, language,
      questions: words.questions, asked: more.ownPart2 ? words.questions.filter((q) => q.key === 'SUD_PART2').map((q) => q.key) : undefined, captions: { signature: frame.signature, date: frame.date }, roles: frame.roles, template: form.template_id ? { id: form.template_id, version: form.version ?? 1, verbal: form.verbal_allowed } : null,
      explanation: form.state ? undefined : { summary: t.summary, what_it_means: t.what_it_means, question: words.answer ? t.check_question : undefined, options: words.answer ? words.options : undefined, answer: words.answer ?? undefined, verbal_script: t.verbal_script ? renderTemplate(t.verbal_script, { agency: { name: ctx.agency.name } }, today).text : undefined },
    },
  });
  if (more.childTreatment) await query(`update o_signature_request set child_treatment = $3 where id = $1 and agency_id = $2`, [made.id, ctx.agency.id, JSON.stringify(more.childTreatment)]);
  // The child marks the answers and signs first, so that the parent sees them before signing (PORT-116). Each has their own to-do.
  if (needsBoth(made, member, today)) await query(`update sig_signer set position = case when kind = 'member' then 1 else 2 end where request_id = $1 and agency_id = $2`, [made.id, ctx.agency.id]);
  return made;
}

async function categoryLabels(ctx: Ctx): Promise<Map<string, string>> {
  const { picklistOptions } = await import('../../platform/engine.js');
  return new Map((await picklistOptions(ctx.agency.id, 'disclosure_category')).map((o) => [o.value, o.label]));
}
/** Who signs for the member and by what right: a release is not valid without it (45 CFR 164.508(c)(1)(vi)). */
async function representative(ctx: Ctx, helper: SignerInput, language: FormLanguage): Promise<string[]> {
  const w = RELEASE_FRAME[language]; const [c] = helper.contact_id ? await query<{ authority_basis: string | null; relationship: string | null }>(`select authority_basis, relationship from o_member_contact where id = $1 and agency_id = $2`, [helper.contact_id, ctx.agency.id]) : [];
  const relation = (await relationWords(ctx.agency.id))(c?.relationship, language === 'spanish');
  return [`**${w.signsFor}**\n${[helper.name, relation].filter(Boolean).join(', ')}`, ...(c?.authority_basis?.trim() ? [`**${w.authority}**\n${c.authority_basis.trim()}`] : [])];
}
function releaseLines(r: ReleaseInput, language: FormLanguage, labels: Map<string, string>, more: { from: string; signsFor: string[] | null }): string {
  const w = RELEASE_FRAME[language];
  const ends = r.expires_on ? longDay(r.expires_on, language) : `${r.expiry_event!.trim().replace(/[.\s]+$/, '')}, ${w.atLatest}`;
  // Each heading on a line of its own: only a whole line is printed bold.
  const lines = [`**${w.from}**\n${more.from}`, `**${w.who}**\n${r.recipient_name ?? ''}`, `**${w.why}**\n${r.purpose?.trim() || w.asked}`, `**${w.ends}**\n${ends}`, ...(more.signsFor ?? [])];
  return ['', '', `**${w.what}**`, ...r.categories.map((c) => `- ${(language === 'spanish' ? CATEGORY_NAMES_ES[c] : undefined) ?? labels.get(c) ?? c}`), ...lines.flatMap((l) => ['', l])].join('\n');
}

// ---------- When the form is signed or declined ----------

const treatmentOf = async (agencyId: string, requestId: string): Promise<ChildTreatment | null> => (await query<{ t: ChildTreatment | null }>(`select child_treatment as t from o_signature_request where id = $1 and agency_id = $2`, [requestId, agencyId]))[0]?.t ?? null;
const payloadOf = (request: { payload?: unknown }): ConsentPayload | null => ((request.payload as ConsentPayload | null)?.kind === 'consent_form' ? request.payload as ConsentPayload : null);

async function recordSigned(ctx: Ctx, request: RequestRow): Promise<void> {
  const p = payloadOf(request); if (!p || !request.member_id) return;
  const [has] = await openTags('follow-up', () => query(`select 1 from o_consent where agency_id = $1 and signature_request_id = $2 and type <> 'electronic_records' and deleted_at is null limit 1`, [ctx.agency.id, request.id]));
  if (has) return;
  const signers = await query<SignerRow>(`select * from sig_signer where request_id = $1 and agency_id = $2 order by position, created_at`, [request.id, ctx.agency.id]); const first = signers[0]!;
  const ticked = await query<{ label: string; choice: string }>(`select label, choice from sig_field where request_id = $1 and type = 'checkbox' and value = 'true' and choice is not null`, [request.id]);
  const answers = new Map(p.questions.map((q) => [q.key, q.answers.indexOf(ticked.find((x) => x.choice === q.text)?.label ?? '')]));
  const today = todayOf(ctx); const paper = signers.find((s) => s.method === 'paper'); const signedOn = paper?.verbal?.signed_on ?? today; const method = paper ? 'written' : signers.some((s) => s.method === 'verbal') ? 'verbal' : 'electronic';
  if (p.revokes) {
    await revokeConsent(ctx, p.revokes, { signedOn, receivedOn: today, method, notes: `Signed revocation: ${request.number}` });
    if (p.from_member_app) await tellTeam(ctx, request, 'The member took back a consent', `Signed in the member website (${request.number}).`);
    return;
  }
  const scan = paper?.verbal?.scan_id ?? null;
  const base = {
    member_id: request.member_id, episode_id: request.episode_id, signers: p.signers, signer_name: signers.map((s) => s.name).join(', '), signer_relationship: p.signer_relationship, legal_rep_authority: p.legal_rep_authority, determined_by: p.determined_by, collected_by: p.requested_by, child_treatment: (await treatmentOf(ctx.agency.id, request.id))?.answer ?? null,
    method, signature_request_id: request.id, document_id: scan ?? request.signed_document_id ?? null, witness: first.method === 'verbal' ? first.verbal?.witness ?? null : null, recording_ref: first.method === 'verbal' ? first.verbal?.recording_reference ?? null : null, recording_agreed: first.method === 'verbal' && Boolean(first.verbal?.recording_reference),
    language: p.language, template_id: p.template_id, template_version: p.template_version, title: p.title,
  };
  const basis = (await keptBasis(ctx.agency.id, request.id))?.words ?? null;
  const save = (row: Record<string, unknown>) => createRecord(ctx, 'consent', sys({ ...base, ...row, consent_basis: basis }), { system: true });
  if (p.own_part2) {
    const [born] = await query<{ date_of_birth: string | null }>(`select date_of_birth::text as date_of_birth from o_member where id = $1 and agency_id = $2`, [request.member_id, ctx.agency.id]);
    await save({ type: OWN_SUD_CONSENT, choices: { SUD_PART2: ascmiAnswers[answers.get('SUD_PART2')!] }, signed_on: signedOn, received_on: today, expires_on: consentExpiry({ type: p.consent_type, signed_on: signedOn, date_of_birth: born?.date_of_birth ?? null }) });
  } else if (isAscmi(p.consent_type)) {
    // The answers are stored in the form's own English words, whatever language it was signed in.
    const contact = ascmiContactChoices[answers.get(CONTACT_KEY)!];
    await save({ type: p.consent_type, title: null, criteria: p.criteria, choices: Object.fromEntries(ascmiForms[p.consent_type].permissions.map((k) => [k, ascmiAnswers[answers.get(k)!]])), contact_choice: contact, contact_phone: contact === 'No' ? null : p.contact_phone, determined_by: p.determined_by ?? p.requested_by, signed_on: signedOn, received_on: today });
  } else {
    const form = await getForm(ctx.agency.id, p.form_key).catch(ifMissing(null));
    const said = Object.fromEntries(p.questions.map((q) => [form?.questions.find((x) => x.key === q.key)?.text ?? q.text, form?.questions.find((x) => x.key === q.key)?.answers[answers.get(q.key)!] ?? q.answers[answers.get(q.key)!]]));
    const signed = { signed_on: signedOn, received_on: today, expires_on: p.release ? p.release.expires_on ?? addMonths(signedOn, 12) : p.valid_months ? addMonths(signedOn, p.valid_months) : null };
    const typed = p.questions.filter((q) => q.consent_type);
    // Who may get what goes onto the release itself, whether or not the form asks a question for it.
    const covers = p.release ? { categories: p.release.categories, recipient_name: p.release.recipient_name ?? null, recipient_organization_id: p.release.recipient_organization_id ?? null, purpose: p.release.purpose ?? null, expiry_event: p.release.expiry_event ?? null } : {};
    if (!typed.length) {
      const saved = await save({ type: p.consent_type, ...signed, choices: p.questions.length ? said : null, ...covers });
      if (p.consent_type === 'text_messaging') await agreementFromConsent(ctx, { memberId: request.member_id, consentId: saved.id, topics: p.questions.filter((q) => answers.get(q.key) === q.yes).map((q) => q.key), signedOn, by: p.from_member_app ? null : p.requested_by });
    }
    // A form can ask for more than one permission: each yes is its own consent, each no is recorded as declined.
    for (const q of typed) await save({ type: q.consent_type, ...(q.consent_type === 'release_of_information' ? covers : {}), ...(answers.get(q.key) === q.yes ? signed : { declined: true, declined_on: signedOn, signed_on: null }) });
  }
  await closeTask(ctx, `consent_offer:${request.member_id}`);
}

async function recordDeclined(ctx: Ctx, request: RequestRow, signer: SignerRow, reason: string): Promise<void> {
  const p = payloadOf(request); if (!p || !request.member_id || p.revokes) return;
  const types = p.own_part2 ? [OWN_SUD_CONSENT] : p.questions.some((q) => q.consent_type) ? p.questions.flatMap((q) => (q.consent_type ? [q.consent_type] : [])) : [p.consent_type];
  for (const type of types) await createRecord(ctx, 'consent', sys({ member_id: request.member_id, episode_id: request.episode_id, type, declined: true, declined_on: todayOf(ctx), signature_request_id: request.id, signer_name: signer.name, signers: p.signers, language: p.language, template_id: p.template_id, template_version: p.template_version, title: isAscmi(type) ? null : p.title, notes: `Reason given: ${reason}` }), { system: true });
}

export async function tellTeam(ctx: Ctx, about: { member_id: string | null; episode_id?: string | null; id: string }, subject: string, description: string) {
  const [m] = await query<{ who: string | null }>(`select coalesce(care_manager_id, backup_care_manager_id) as who from o_member where id = $1 and agency_id = $2`, [about.member_id, ctx.agency.id]);
  await createTask(ctx, { subject, description, member_id: about.member_id, episode_id: about.episode_id ?? null, assignee_id: m?.who ?? null, type: 'follow_up', due_date: todayOf(ctx), source: 'Consent', source_key: `consent_change:${about.id}` });
}

onRequestCompleted(recordSigned);
onRequestCompleted((ctx, request) => consentFromSignedRequest(ctx, request as unknown as RecordRow));
onRequestDeclined(recordDeclined);

/** Opens a waiting consent for the person beside staff. */
export async function signInPerson(ctx: Ctx, requestId: string) {
  const [signer] = await query<{ id: string }>(`select id from sig_signer where agency_id = $1 and request_id = $2 and status not in ('signed','declined','skipped') order by position, created_at limit 1`, [ctx.agency.id, requestId]);
  if (!signer) throw notFound('Signer');
  await query(`update sig_signer set wants_paper_at = null where id = $1`, [signer.id]);
  return { sign_path: (await startInPerson(ctx, requestId, signer.id)).url };
}
