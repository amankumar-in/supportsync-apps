// Electronic signatures. A request names the document, the people who sign, the order, and where
// each mark goes. Each signer acts in their own session, reached by a private link, on a staff
// device handed to them, or (for staff) from their own sign-in. Every step is added to the agency's
// hash-chained trail, and the finished document is sealed with a certificate and kept unchangeable.
//
// The software never signs for a person: nothing here makes a signature, typed name or tick on a
// signer's behalf. A signature is accepted only from the signer's own session, and verbal consent
// is recorded as verbal consent (with the staff member and witness named), never as a signature.
import { blanksIn } from '../consents/blanks.js';
import { reachesOutside } from '../platform-console/outside.js';
import { keepFile } from '../../platform/kept-files.js';
import { button, type Mail, mailIn, small } from '../messaging/mail.js';
import { completedListeners, declinedListeners } from './sign-events.js';
import { messagingSettings } from '../messaging/settings.js';
export { onRequestCompleted, onRequestDeclined } from './sign-events.js';
import { count, usDays } from '../../lib/words.js';
import { query, queryAs, transaction } from '../../db/client.js';
import { openTags, enterAgency, enterTagsBy, inAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { isUuid, type AgencyRow, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound, ifMissing } from '../../lib/errors.js';
import { verifyPassword } from 'better-auth/crypto';
import sharp from 'sharp';
import { audit } from '../../platform/audit.js';
import { notifyUsers } from '../scheduling/notify.js';
import { checkIdentity, MEANINGS } from '../security/signing.js';
import { checkField, fillFields, type FieldProps, type FieldType } from './sign-fields.js';
import { findText, joinPdfs, onlyPages, ownBoxes, pagesSeen, type Part } from './sign-pages.js';
import { authorityFor, basisOf, emancipatedOf, helperProblem, type Authority } from './who-signs.js';
import { childSignsToo, mayPermitOwnSud, paperAloneSql, underOwnAge } from './minor-rules.js';
import { basisFor, givesConsent, NOT_RECORDED, NOT_RECORDED_ES, requestKey, type KeptBasis } from './basis.js';
import { ageOn } from '../portal/access.js';
import { ascmiForms, isAscmi } from '../clinical/rules.js';
import { releaseProblem, signableProblem } from './signable.js';
import { stoppedWhy } from './stopped.js';
import { relationWords } from './relation.js';
import { staffWitness, verbalAccepted } from '../consents/verbal.js';
import { seal, SEAL_LABEL, sealBy, SealProblem } from './sealer.js';
import { keptAnchors, keepAnchor } from './sign-anchors.js';
import './sign-tables.js';
import { fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, openSql, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { agreementOf, agreementText, recordAgreement } from '../consents/agreement.js';
import { appendEvent, requestEvents, verifyAgencyChain, verifyChain, type StoredEvent } from './chain.js';
import { assertTakesAway, createDocument, createDocumentFromBuffer, formatWhen, getDocument, logAccess, todayIn, type DocumentRow, setKind } from './files.js';
import { internal } from './internal.js';
import { sendToPerson } from '../messaging/send.js';
import { drawingsFrom, MOST_DRAWINGS, paidWords, paymentProblem } from './sign-marks.js';
import { checkPath, isEditorNow, openTurns, releaseWaiting } from './sign-path.js';
import { NO_WORDING, wordingOf, type SignWording } from './sign-wording.js';
import { callWithCode, checkAccessCode, finishOutside, identityProblem, identityWays, providerFor, setAccessCode, startOutside, type IdentityCheck } from './sign-identity.js';
import { queueOutbox } from '../scheduling/tables.js';
import { buildMergeData } from './merge.js';
import { imageToPdf, pageSizes, sealPdf, textToPdf, textToPdfWithAnchors, type SealField, type SignatureAnchor } from './pdf.js';
import {
  activeSigners, hashCode, hashToken, MAX_CHECK_TRIES, MAX_IDENTITY_ATTEMPTS, newCode, newToken, newlyActive, requestStatus, tokenProblem,
  type RequestStatus, type SignerStatus, type SignerTurn, type TokenProblem,
} from './signing.js';
import { keepBuffer, readBlob, sha256Of } from './storage.js';
import { assertOffered } from '../setup/offered.js';
import { assertWordingApproved, getTemplate } from './templates.js';
import { dropEmptyOptional, emptyParts, emptySentence, renderTemplate } from './template.js';
import { letterheadOf } from '../setup/brand.js';
import { helperLimitedSql } from '../compliance/limits.js';

// ---------- Settings ----------

export interface DocumentSettings {
  /** Recording verbal consent is off until the agency confirms that the plans it works with accept it. */
  signing_expiry_days: number;
  reminder_days: number;
  /** How many days before a document expires its owner is reminded. */
  expiry_notice_days: number[];
  storage_limit_gb: number;
  trash_days: number;
  /** Days before the first reminder; then every reminder_days. */
  first_reminder_days: number;
  /** Days before a request expires that the sender is warned. */
  expiry_warning_days: number;
  /** Staff say what their signature means (author, reviewer, approver) when they sign. */
  require_meaning: boolean;
  /** Where the agency's lawyer approved the electronic records disclosure. Empty means the shipped wording is only a template. */
  disclosure_approval: string;
  /** Who confirmed that the federal e-signature law covers health consents, and when. Empty means not confirmed. */
  law_confirmed: string;
  /** The agency's own words in messages and on the page. */
  wording: SignWording;
}
export const DEFAULT_SETTINGS: DocumentSettings = { signing_expiry_days: 30, reminder_days: 3, expiry_notice_days: [30, 7], storage_limit_gb: 0, trash_days: 0, first_reminder_days: 2, expiry_warning_days: 3, require_meaning: false, law_confirmed: '', wording: NO_WORDING, disclosure_approval: '' };
export const documentSettings = (agency: Pick<AgencyRow, 'settings'>): DocumentSettings => ({ ...DEFAULT_SETTINGS, ...((agency.settings.documents as Partial<DocumentSettings> | undefined) ?? {}) });

// ---------- Rows ----------

export interface RequestRow extends RecordRow {
  number: string; title: string; status: RequestStatus; document_id: string; template_id: string | null; member_id: string | null; episode_id: string | null;
  related_object: string | null; related_id: string | null; order_mode: 'sequential' | 'parallel'; identity_check: IdentityCheck; message: string | null;
  expires_at: string | null; remind_every_days: number | null; require_explanation: boolean | null; verbal_allowed: boolean | null; category: string | null;
  explanation: { summary?: string; what_it_means?: string; question?: string; options?: string[]; answer?: string; verbal_script?: string; /** The words of the page, for a screen too narrow to read the page itself. */ words?: { body: string; closing: string | null; questions: Array<{ text: string; answers: string[] }> }; anchors?: SignatureAnchor[]; /** Fields placed on the template, by signer number. */ placed?: FieldInput[]; font_size?: number; template_body_sha256?: string; answers?: Array<{ page: number; x: number; y: number; w: number; h: number; question: string; answer: string }>; /** The words of the document, for reading aloud. */ reading?: string; language?: string } | null;
  parts: Part[] | null; first_reminder_days: number | null; expiry_warning_days: number | null; may_pass_on: boolean | null; expiry_warned_at: string | null; template_version: number | null;
  payload: Record<string, unknown> | null; source_sha256: string | null; signed_sha256: string | null; signed_document_id: string | null; sent_at: string | null; completed_at: string | null; last_reminded_at: string | null;
}
export interface SignerRow {
  id: string; agency_id: string; request_id: string; kind: 'member' | 'helper' | 'staff' | 'outside'; name: string; email: string | null; phone: string | null; member_id: string | null; contact_id: string | null;
  user_id: string | null; relationship: string | null; position: number; status: SignerStatus; /** Kept when they signed. */ basis?: KeptBasis | null; language: string; token_hash: string | null; token_expires_at: Date | null; in_person_host: string | null; /** The video visit during which this link was given; it ends with the visit. */ visit_id: string | null;
  identity_check: string; identity_verified_at: Date | null; identity_attempts: number; check_tries: number; explained_at: Date | null; staff_explain_needed: boolean; consent_at: Date | null;
  viewed_at: Date | null; signed_at: Date | null; method: string | null; signature_image: Buffer | null; signature_text: string | null; signature_style?: number | null; signature_sha256: string | null; ip: string | null; user_agent: string | null;
  decline_reason: string | null; role: SignerRole; message: string | null; sees: number[] | null; wants: Wanted[] | null; attached: Attached[] | null; identity_want: string | null; host_id: string | null; stepup_user: string | null; meaning: string | null; sample_at: Date | null; not_sent: string | null; only_when: { field: string; value: string } | null; wait_days: number | null; not_before: Date | null; access_hash: string | null; proof: Record<string, unknown> | null; verbal: { by: string; by_name: string; witness: string; recording_reference: string | null; note: string | null; /** For a paper signature: the date on the paper and the scan. */ signed_on?: string; scan_id?: string; scan_number?: string } | null; last_notified_at: Date | null; wants_paper_at: Date | null;
}
export const SIGNER_ROLES = ['signer', 'in_person', 'approver', 'copy', 'viewer', 'witness', 'editor'] as const;
export type SignerRole = (typeof SIGNER_ROLES)[number];
/** The roles that put a signature on the pages. */
export const signs = (role: SignerRole) => role === 'signer' || role === 'in_person' || role === 'witness';
export const ROLE_LABEL: Record<SignerRole, string> = { signer: 'Signer', in_person: 'Signs in person', approver: 'Approver', copy: 'Receives a copy', viewer: 'Must view', witness: 'Witness', editor: 'Editor' };
export { MEANINGS };
export interface Wanted { key: string; label: string; required: boolean }
export interface Attached { key: string; name: string; sha256: string; document_id: string }
export interface FieldRow { id: string; request_id: string; signer_id: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; value: string | null; choice: string | null; name: string | null; props: FieldProps | null; image?: Buffer | null; payment_id?: string | null }

export const loadSigners = (agencyId: string, requestId: string, q: typeof query = query) => q<SignerRow>(`select * from sig_signer where agency_id = $1 and request_id = $2 order by position, created_at, id`, [agencyId, requestId]);
export const loadFields = (agencyId: string, requestId: string, q: typeof query = query) => q<FieldRow>(`select id, request_id, signer_id, type, page, x::float8 as x, y::float8 as y, w::float8 as w, h::float8 as h, required, label, value, choice, name, props, image, payment_id from sig_field where agency_id = $1 and request_id = $2 order by page, y, x`, [agencyId, requestId]);
// Someone who only receives a copy never holds anybody up.
export const turns = (signers: SignerRow[]): SignerTurn[] => signers.filter((s) => s.role !== 'copy').map((s) => ({ id: s.id, position: s.position, status: s.status, held: held(s) }));
/** Asked only some days after their turn has come. Until the clock says so (sign-path.ts), nobody hears from us and no link opens. */
export const held = (s: Pick<SignerRow, 'wait_days' | 'status' | 'not_before'>) => Boolean(s.wait_days) && s.status === 'waiting' && !(s.not_before && new Date(s.not_before) <= now());

export const getRequest = async (ctx: Ctx, id: string) => (await getRecord(ctx, 'signature_request', id)) as RequestRow;

/** Acting for the system itself (a signer finishing a request has no staff account). Used only to file the sealed copy and update the request. */
export async function systemCtx(agencyId: string, actAs: string | null): Promise<Ctx> {
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]);
  if (!agency) throw notFound('Agency');
  return {
    user: { id: actAs ?? 'system', name: 'SupportSync (automatic)', email: '' }, agency,
    membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} }, role: { id: '', key: 'system', name: 'System', record_access: 'all' },
    permissions: new Set(), can: () => true, ip: '', userAgent: 'system',
  };
}

const KIND_LABEL: Record<string, string> = { member: 'Member', helper: 'Helper signing for the member', staff: 'Staff', outside: 'Outside party' };
const METHOD_LABEL: Record<string, string> = {
  tap: 'Tapped to agree', saved: 'Placed their saved signature after entering their password', approve: 'Approved', seen: 'Confirmed they read it', edit: 'Checked the document and passed it on',
  draw: 'Drew their signature on screen', type: 'Typed their name as their signature', upload: 'Uploaded a picture of their signature',
  verbal: 'Gave verbal consent, recorded by staff', paper: 'Signed on paper',
};
const EVENT_LABEL: Record<string, string> = {
  created: 'Request created', sent: 'Opened for signing', portal_opened: 'Opened from the member website', link_issued: 'New private link issued', in_visit_started: 'Signing started during a video visit', in_person_started: 'In-person signing started on a staff device', viewed: 'Opened the document',
  identity_passed: 'Identity check passed', identity_failed: 'Identity check failed', code_sent: 'One-time code sent', consented: 'Agreed to use electronic records and signatures', explained: 'Answered the understanding question correctly',
  check_missed: 'Answered the understanding question incorrectly', summary_read: 'Read what the document is about', staff_explain_needed: 'Needs a staff member to explain the document', staff_explained: 'A staff member explained the document',
  seal_waiting: 'Waiting for the digital seal', screen_again: 'Chose to sign on a screen after all', signed: 'Signed', verbal_recorded: 'Verbal consent recorded by staff', declined: 'Declined to sign', reminded: 'Reminder sent', voided: 'Voided', expired: 'Expired', completed: 'Completed and sealed', copy_downloaded: 'Downloaded their signed copy',
  skipped: 'Not needed, because of an answer', wait_started: 'Waits before being asked', asked_early: 'Asked before the days had passed', edited: 'Checked and passed on by the editor', drawn: 'Made a drawing', payment_started: 'Opened the payment page', paid: 'Paid',
  corrected: 'Recipient or fields corrected', transferred: 'Handed to another sender', passed_on: 'Passed to another person', question_asked: 'Asked a question', question_answered: 'Question answered', attached: 'Attached a file',
  sample_opened: 'Opened the sample record', record_updated: 'Answers saved to the member’s record',
  agreement_on_file: 'Agreement to electronic records already on file', paper_requested: 'Asked for a paper copy', call_requested: 'Asked for a call about the document', paper_recorded: 'Paper signature recorded by staff',
};
export const eventLabel = (kind: string) => EVENT_LABEL[kind] ?? kind;

export async function record(agencyId: string, requestId: string, signerId: string | null, kind: string, body: Record<string, unknown>, q?: typeof query): Promise<StoredEvent> {
  if (q) return appendEvent(q, agencyId, { requestId, signerId, kind, body, at: now() });
  return transaction((tx) => appendEvent(tx, agencyId, { requestId, signerId, kind, body, at: now() }));
}

/** How else someone can sign when nothing may be sent to them. */
export const OTHER_WAYS = 'They can sign on the member website, in person or on paper.';
type Delivery = { sent: true } | { sent: false; reasons: string[] };
/** A message to a signer. Members and their helpers go through the one send function, which checks every sending rule; staff and outside parties are queued as they are. */
export async function queueMessage(agencyId: string, signer: SignerRow, subject: string, body: string, use: 'signature_request' | 'signed_copy' | 'sign_in_code', requestId: string, urgent?: string, mail?: Mail): Promise<Delivery> {
  const about = { object: 'signature_request', id: requestId };
  if (signer.kind === 'member' || signer.kind === 'helper') {
    const to = signer.kind === 'member' && signer.member_id ? { memberId: signer.member_id } : signer.contact_id ? { helperId: signer.contact_id } : null;
    if (!to) return { sent: false, reasons: [`${signer.name} is not on the member’s record.`] };
    const reach = signer.kind === 'member' && signer.member_id && (await query(`select 1 from o_signature_request where id = $1 and agency_id = $2 and (keys->>'own_part2')::boolean`, [requestId, agencyId])).length ? await (await import('../consents/send.js')).ownContact(agencyId, signer.member_id) : null;
    if (reach?.problem) return { sent: false, reasons: [reach.problem] };
    const answer = await sendToPerson({ agencyId, userId: null, to, channel: reach && !(reach.sms && reach.email) ? (reach.sms ? 'sms' : 'email') : 'either', use, words: body, ...(mail ? { mail: { en: mail, es: mail } } : {}), subject, about, urgent });
    // Quiet hours only delay a message; they are not why it cannot go.
    if (!answer.sent) return { sent: false, reasons: answer.reasons.filter((r) => !/quiet hours/.test(r)) };
  } else {
    const to = signer.email ?? signer.phone;
    if (!to) return { sent: false, reasons: [`${signer.name} has no email address or phone number.`] };
    const id = await queueOutbox({ agencyId, channel: signer.email ? 'email' : 'sms', to, subject, body: signer.email && mail ? mail : body, memberId: null, userId: null, kind: use, at: now(), ...(use === 'sign_in_code' ? { meta: { secret: true } } : {}) });
    await query(`update outbox_message set related_object = 'signature_request', related_id = $2 where id = $1`, [id, requestId]);
  }
  await query(`update sig_signer set last_notified_at = $2, not_sent = null where id = $1`, [signer.id, now()]);
  return { sent: true };
}

export const signingUrl = (token: string) => `${env.WEB_ORIGINS[0] ?? ''}/sign/${token}`;

// ---------- Paper only ----------

export const PAPER_ONLY = 'This member chose paper documents (they withdrew their electronic-documents agreement). Print it and record the paper signature.';
export const paperError = () => new HttpError(409, 'paper_only', PAPER_ONLY);
/** Whether this signer is a member who took the agreement back. It holds until the member agrees again, and every door asks here. */
export async function paperOnly(agency: Pick<AgencyRow, 'id' | 'timezone'>, signer: { kind: string; member_id: string | null }): Promise<boolean> {
  return signer.kind === 'member' && Boolean(signer.member_id) && (await agreementOf(agency, signer.member_id!)).state === 'withdrawn';
}

// ---------- Suggested signers ----------

export async function suggestSigners(ctx: Ctx, memberId: string | null, opportunityId: string | null = null) {
  const out: Array<Record<string, unknown>> = [];
  // The paper of a sale is signed by the customer's main contact as well as by us.
  if (opportunityId && ctx.can('opportunity.view') && ctx.can('contact.view')) {
    const sale = await getRecord(ctx, 'opportunity', opportunityId).catch(ifMissing(null));
    const contact = sale?.contact_id ? await getRecord(ctx, 'contact', String(sale.contact_id)).catch(ifMissing(null)) : null;
    if (contact) out.push({ kind: 'outside', name: [contact.first_name, contact.last_name].filter(Boolean).join(' '), email: contact.email ?? null, phone: contact.phone ?? null, language: 'en', note: 'Main contact' });
  }
  let safetyHold = false; let authority: Authority | null = null;
  if (memberId && ctx.can('member.view')) {
    const member = await getRecord(ctx, 'member', memberId).catch(ifMissing(null));
    if (member) {
      safetyHold = Boolean(member.safety_hold);
      const today = todayIn(ctx.agency.timezone); authority = authorityFor(member, today);
      const own = basisOf(member, null, today);
      // A minor signs alone only for a service they may consent to, or once emancipated.
      const childOnly = own.key === 'none';
      out.push({ kind: 'member', name: [member.first_name, member.last_name].filter(Boolean).join(' '), email: member.ok_email === false ? null : member.email ?? null, phone: member.phone ?? null, member_id: member.id, language: /spanish|español|^es$/i.test(String(member.written_language ?? member.spoken_language ?? '')) ? 'es' : 'en', blocked: childOnly ? (authority.memberOnly || authority.held ? own.words : authority.why) : null, basis: own.words, note: 'The member', /* Signs beside the parent when the state’s form releases Part 2 records (PORT-116). */ signs_too: childOnly && !authority.memberOnly && !authority.held && underOwnAge(ageOn(day(member.date_of_birth), today)), /* Signs alone for their own permission about substance use information. */ own_part2: childOnly && !authority.memberOnly && !authority.held && mayPermitOwnSud(ageOn(day(member.date_of_birth), today)) });
      if (ctx.can('member_contact.view')) {
        const helpers = await query<{ id: string; first_name: string; last_name: string; email: string | null; phone: string | null; relationship: string | null; language: string | null; may_sign: boolean | null; authority_basis: string | null; authority_covers: string | null; valid_from: string | null; valid_until: string | null; revoked_on: string | null; authority_verified_on: string | null }>(
          `select id, first_name, last_name, email, phone, relationship, language, may_sign, authority_basis, authority_covers, valid_from::text, valid_until::text, revoked_on::text, authority_verified_on::text from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, memberId]);
        const relation = await relationWords(ctx.agency.id);
        for (const helper of helpers) {
          const problem = helperProblem(helper, today, authority);
          const theirs = basisOf(member, { ...helper, name: `${helper.first_name} ${helper.last_name}`.trim(), relationship: relation(helper.relationship) }, today);
          out.push({ kind: 'helper', name: `${helper.first_name} ${helper.last_name}`.trim(), email: helper.email, phone: helper.phone, member_id: memberId, contact_id: helper.id, relationship: relation([helper.relationship, helper.authority_basis].filter(Boolean).join(', ')), language: helper.language === 'spanish' ? 'es' : 'en', blocked: problem, basis: problem ? null : theirs.words, note: problem ?? 'May sign for the member' });
        }
      }
    }
  }
  out.push({ kind: 'staff', name: ctx.user.name, email: ctx.user.email, user_id: ctx.user.id, language: 'en', note: 'You' });
  return { signers: out, safetyHold, memberOnly: authority?.memberOnly ? authority.why : null, why: authority?.why ?? null, short: authority?.short ?? null, paper: true, verbal: (await verbalAccepted(ctx, memberId)).ok };
}

const day = (value: unknown): string | null => (value ? (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10) : null);
/** The state's sharing form of a young child who gets substance use treatment is signed by the child and the parent (PORT-116, minor-rules.ts). */
export function needsBoth(request: { payload?: unknown }, member: Record<string, unknown> | null | undefined, today: string): boolean {
  const form = String((request.payload as { form_key?: string } | null)?.form_key ?? '');
  const age = ageOn(day(member?.date_of_birth), today);
  const treatment = (request.payload as { child_signs?: boolean } | null)?.child_signs === true;
  return isAscmi(form) && (ascmiForms[form].permissions as readonly string[]).includes('SUD_PART2') && childSignsToo({ age, treatment, minorConsent: Boolean(member?.is_minor_consent), safetyHold: Boolean(member?.safety_hold), emancipated: Boolean(member && emancipatedOf(member, today)) });
}


/** Whose own consent the request asks for: always asked, whatever others answered. */
export const givesOwnConsent = (request: RequestRow, s: SignerRow) => givesConsent(request.member_id, s);

/** The member's own paper about their substance use information (consents/send.ts). */
export const ownPart2 = (request: { payload?: unknown }): boolean => (request.payload as { own_part2?: boolean } | null)?.own_part2 === true;

const ALONE_PAPER = 'This document holds what the member said in private. A parent or helper cannot get it, also not to sign it.';
/** Why this person may not sign for the member on this request, or null. */
export async function signerProblem(ctx: Ctx, memberId: string | null, signer: { kind: string; role: SignerRole; contact_id: string | null }, both = false): Promise<string | null> {
  if (!memberId || signer.kind === 'staff' || signer.role === 'witness') return null;
  const member = await getRecord(ctx, 'member', memberId, { system: true }).catch(ifMissing(null));
  if (!member) return null;
  const today = todayIn(ctx.agency.timezone); const authority = authorityFor(member, today);
  // `both`: a child under 12 signs beside a parent when the state’s form releases Part 2 records (PORT-116).
  if (signer.kind === 'member') {
    const own = basisOf(member, null, today);
    return !both && own.key === 'none' && signer.role !== 'copy' && signer.role !== 'viewer' ? (authority.memberOnly || authority.held ? own.words : authority.why) : null;
  }
  // Under a hold, only the child's court or county person can get past this, and helperProblem decides.
  if (member.safety_hold && !(authority.held && signer.kind === 'helper' && signer.role !== 'copy')) return 'This member has a safety hold. Only the member may sign.';
  if (authority.memberOnly) return authority.why;
  if (signer.kind === 'helper' && signer.contact_id && (await query(`select 1 from o_member_contact h where h.agency_id = $1 and h.id = $2 and ${helperLimitedSql('h')}`, [ctx.agency.id, signer.contact_id])).length) return 'The member asked us not to share with this person, and we agreed. End that limit first.';
  if (signer.kind !== 'helper' || signer.role === 'copy') return null;
  const [helper] = await query<Parameters<typeof helperProblem>[0]>(`select may_sign, authority_basis, authority_covers, valid_from::text, valid_until::text, revoked_on::text, authority_verified_on::text from o_member_contact where id = $1 and agency_id = $2 and member_id = $3 and deleted_at is null`, [signer.contact_id, ctx.agency.id, memberId]);
  if (!helper) return 'This helper is no longer on the member’s record.';
  return helperProblem(helper, today, authority);
}

// ---------- Building a request ----------

export interface SignerInput {
  key?: string; kind: SignerRow['kind']; name: string; email?: string | null; phone?: string | null; member_id?: string | null; contact_id?: string | null; user_id?: string | null; relationship?: string | null; position?: number; language?: string;
  role?: SignerRole; message?: string | null; /** Which of the request's documents they see (by number from 0). Empty means all. */ sees?: number[] | null; wants?: Array<{ key?: string; label: string; required?: boolean }> | null; identity?: IdentityCheck | null; host_id?: string | null; /** The code the sender tells this person. Kept only as a hash; left out, the one on file stays. */ access_code?: string | null; only_when?: { field: string; value: string } | null; wait_days?: number | null;
}
export interface FieldInput { signer: string | number; type: FieldRow['type']; page: number; x: number; y: number; w: number; h: number; required?: boolean; label?: string | null; choice?: string | null; name?: string | null; props?: FieldProps | null }
/** A page written for one request. Questions become boxes only the signer can tick (the first signer answers them). */
export interface RequestText {
  title: string; body: string; footer: string; category?: string; fontSize?: number; questions?: Array<{ key: string; text: string; answers: string[] }>; /** Keys of the questions this signer answers. Left out, all of them. */ asked?: string[]; closing?: string; captions?: { signature: string; date: string }; roles?: Record<string, string>;
  explanation?: { summary?: string; what_it_means?: string; question?: string; options?: string[]; answer?: string; verbal_script?: string }; template?: { id: string; version: number; verbal: boolean } | null; language?: string;
}
export interface CreateInput { /** A page written for this one request: title, body and footer. Signature lines are added for each signer. */ text?: RequestText; /** Kept with the request for whoever asked for it (for example the consent it will record). */ payload?: Record<string, unknown> | null; documentId?: string; /** Several files, joined into one for signing. */ documentIds?: string[]; templateId?: string; title?: string; memberId?: string | null; episodeId?: string | null; object?: string | null; recordId?: string | null; signers?: SignerInput[] }

export async function signablePdf(ctx: Ctx, doc: DocumentRow): Promise<DocumentRow> {
  await assertTakesAway(ctx, doc);
  if (doc.mime === 'application/pdf') return doc;
  if (doc.mime === 'image/png' || doc.mime === 'image/jpeg') {
    // A photo or scan becomes a PDF copy for signing; the picture itself stays as it was uploaded.
    const pdf = await imageToPdf(await readBlob(ctx.agency.id, doc.sha256), doc.mime, doc.name);
    const links = await query<{ object: string; record_id: string }>(`select object, record_id from doc_link where document_id = $1 and agency_id = $2`, [doc.id, ctx.agency.id]);
    return createDocumentFromBuffer(ctx, pdf, { name: `${doc.name.replace(/\.[a-z0-9]+$/i, '')}.pdf`, mime: 'application/pdf', folderId: doc.folder_id, category: doc.category, kind: 'generated', source: 'system', memberId: doc.member_id, sensitive: Boolean(doc.sensitive), links: links.map((l) => ({ object: l.object, recordId: l.record_id })), description: `PDF copy of “${doc.name}” made for signing.`, from: [doc.id] });
  }
  throw badRequest('Only PDF files and pictures (PNG or JPG) can be sent for signature. Save this file as a PDF first.');
}

/** What a signable template must carry before it is used, and the reviews real members need (FORM-188 to FORM-191). Consent forms are held to the same rules when their wording is approved. */
async function templateGate(ctx: Ctx, template: Awaited<ReturnType<typeof getTemplate>>, memberId: string | null, episodeId: string | null = null) {
  await assertWordingApproved(ctx, template, { memberId, episodeId });
  // What the author left for the agency to fill in never goes to a signature, as on the consent's own way (`wordingProblem`).
  { const blanks = blanksIn({ body: template.body ?? '' }); if (blanks.length) throw badRequest(`“${template.name}” still has blanks to fill: ${blanks.join(', ')}.${ctx.can('setup.customize') ? '' : ' An administrator fills them in on the template.'}`); }
  if (template.kind !== 'signable' || template.consent_type) return;
  const facts = { title: template.name, body: template.body, file: Boolean(template.blank_document_id), summary: template.summary, what_it_means: template.what_it_means, check_question: template.check_question, check_options: template.check_options, check_answer: template.check_answer, font_size: template.font_size, release: template.category === 'release' };
  const problem = signableProblem(facts) ?? releaseProblem(facts);
  if (problem) throw badRequest(problem);
}

export async function createRequest(ctx: Ctx, input: CreateInput): Promise<RequestRow> {
  if (!ctx.can('signature_request.create')) throw forbidden('Your role does not allow you to ask for signatures.');
  let document: DocumentRow;
  let template = null as Awaited<ReturnType<typeof getTemplate>> | null;
  let explanation: RequestRow['explanation'] = null;
  const subject = { memberId: input.memberId ?? null, episodeId: input.episodeId ?? null, object: input.object ?? null, recordId: input.recordId ?? null };
  let parts: Part[] | null = null;
  if (input.templateId) {
    template = await getTemplate(ctx, input.templateId);
    if (template.kind === 'pdf_form') throw badRequest('This template fills in a PDF form. Finish the form first, then send the finished form for signature.');
    if (template.status === 'retired') throw badRequest('This template is retired. Choose one that is in use.');
    // A consent form has its own way (consents/send.ts): there its questions are asked and the signed paper becomes the consent on record. As a plain paper to sign it would be neither.
    if (template.consent_type && input.memberId) throw badRequest(`“${template.name}” is a consent form. Send it from the member’s Consents and disclosures, so that its questions are asked and the consent is recorded.`);
    const file = !template.body?.trim() && template.blank_document_id ? template.blank_document_id : null;
    if (!template.body?.trim() && !file) throw badRequest('This template has no text yet.');
    await templateGate(ctx, template, subject.memberId, subject.episodeId); await assertOffered(ctx, template, subject);
    const explain = { summary: template.summary ?? undefined, what_it_means: template.what_it_means ?? undefined, verbal_script: template.verbal_script ?? undefined, placed: (template.placed_fields as FieldInput[] | null) ?? undefined };
    if (file) {
      document = await signablePdf(ctx, await getDocument(ctx, file));
      explanation = { ...explain, template_body_sha256: document.sha256 };
    } else {
      const data = await buildMergeData(ctx, { ...subject, language: template.language ? String(template.language) : null });
      const merged = renderTemplate(template.body!, data, String(data.today));
      const empty = emptyParts(merged.text); if (empty.length) throw Object.assign(badRequest(`${emptySentence(template.name, empty)} Write it on the template, or make the letter first, write it there and send that file for signature.`), { details: { gaps: empty } });
      const body = dropEmptyOptional(merged.text);
      const relation = await relationWords(ctx.agency.id);
      const lines = (input.signers ?? []).filter((s) => signs(s.role ?? 'signer')).map((s) => `${s.name} (${KIND_LABEL[s.kind] ?? s.kind}${s.relationship ? `, ${relation(s.relationship)}` : ''})`);
      const { bytes, anchors } = await textToPdfWithAnchors({ title: template.name, body, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'form', memberId: subject.memberId, episodeId: subject.episodeId }), fontSize: template.font_size ?? undefined, footer: `${template.name}, version ${template.version ?? 1}`, signatureLines: lines });
      const today = todayIn(ctx.agency.timezone);
      const links = [...(subject.object && subject.recordId ? [{ object: subject.object, recordId: subject.recordId }] : []), ...(subject.episodeId && subject.object !== 'episode' ? [{ object: 'episode', recordId: subject.episodeId }] : [])];
      document = await createDocumentFromBuffer(ctx, bytes, { name: `${input.title?.trim() || template.name} ${today}.pdf`, mime: 'application/pdf', category: template.category ?? UNNAMED, kind: 'generated', source: 'template', memberId: subject.memberId, links, documentDate: today, text: body, signatureStatus: 'draft', description: `Made from the template “${template.name}” (version ${template.version ?? 1}) to be signed.` });
      explanation = { ...explain, font_size: template.font_size ?? 11, anchors, template_body_sha256: sha256Of(Buffer.from(template.body!, 'utf8')), words: { body, closing: null, questions: [] } };
    }
    await query(`update o_document_template set times_used = coalesce(times_used, 0) + 1 where id = $1 and agency_id = $2`, [template.id, ctx.agency.id]);
  } else if (input.text) {
    const page = input.text;
    const relation = await relationWords(ctx.agency.id);
    const lines = (input.signers ?? []).map((s) => `${s.name} (${page.roles?.[s.kind] ?? KIND_LABEL[s.kind] ?? s.kind}${s.relationship ? `, ${relation(s.relationship, page.language === 'spanish')}` : ''})`);
    const { bytes, anchors, answers } = await textToPdfWithAnchors({ title: page.title, body: /^# /.test(page.body) ? page.body : `# ${page.title}\n\n${page.body}`, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'form', memberId: subject.memberId, episodeId: subject.episodeId }), footer: page.footer, fontSize: page.fontSize, questions: page.questions, closing: page.closing, captions: page.captions, signatureLines: lines });
    const today = todayIn(ctx.agency.timezone);
    const links = [...(subject.object && subject.recordId ? [{ object: subject.object, recordId: subject.recordId }] : []), ...(subject.episodeId && subject.object !== 'episode' ? [{ object: 'episode', recordId: subject.episodeId }] : [])];
    document = await createDocumentFromBuffer(ctx, bytes, { name: `${input.title?.trim() || input.text.title} ${today}.pdf`, mime: 'application/pdf', category: input.text.category ?? UNNAMED, kind: 'generated', source: 'system', memberId: subject.memberId, links, documentDate: today, text: input.text.body });
    const words = (text: string) => text.replace(/^#+\s*|^---$|\*\*/gm, '');
    explanation = {
      ...page.explanation, font_size: page.fontSize ?? 11, anchors, language: page.language, words: { body: page.body, closing: page.closing ?? null, questions: (page.questions ?? []).map((q) => ({ text: q.text, answers: q.answers, ...(page.asked && !page.asked.includes(q.key) ? { read_only: true } : {}) })) }, reading: [page.title, words(page.body), ...(page.questions ?? []).flatMap((q) => [q.text, q.answers.join('. ')]), words(page.closing ?? '')].filter(Boolean).join('\n'),
      answers: answers.filter(({ key }) => !page.asked || page.asked.includes(key)).map(({ key, answer, ...at }) => { const q = page.questions!.find((x) => x.key === key)!; return { ...at, question: q.text, answer: q.answers[answer]! }; }),
    };
  } else if (input.documentId || input.documentIds?.length) {
    const ids = [...new Set(input.documentIds?.length ? input.documentIds : [input.documentId!])];
    if (ids.length > 10) throw badRequest('A request can hold up to 10 documents.');
    const files: DocumentRow[] = [];
    for (const id of ids) {
      const original = await getDocument(ctx, id);
      if (original.kind === 'form_draft') throw badRequest('This is a draft no one has checked yet. Finish the form before sending it for signature.');
      if (original.kind === 'signed') throw badRequest('This is already a signed copy.');
      if ([subject.memberId, ...files.map((f) => f.member_id)].some((m) => m && original.member_id && m !== original.member_id)) throw badRequest(`“${original.name}” belongs to another member.`);
      files.push(await signablePdf(ctx, original));
    }
    // One paper of several would no longer say what it holds.
    if (files.length > 1 && (await query(`select 1 from o_document d where d.agency_id = $1 and d.id = any($2::uuid[]) and ${paperAloneSql('d')} limit 1`, [ctx.agency.id, ids])).length) throw badRequest('One of these documents holds what the member said in private. Send it for signature by itself.');
    if (files.length === 1) document = files[0]!;
    else {
      const joined = await joinPdfs(await Promise.all(files.map(async (f) => ({ bytes: await readBlob(ctx.agency.id, f.sha256), id: f.id, name: f.name }))));
      parts = joined.parts;
      document = await createDocumentFromBuffer(ctx, joined.bytes, { name: `${input.title?.trim() || files[0]!.name.replace(/\.pdf$/i, '')} and ${files.length - 1} more.pdf`, mime: 'application/pdf', category: files[0]!.category, kind: 'generated', source: 'system', memberId: subject.memberId ?? files.find((f) => f.member_id)?.member_id ?? null, sensitive: files.some((f) => Boolean(f.sensitive)), description: `${count(files.length, 'document')} joined for signing: ${files.map((f) => f.name).join(', ')}.`, from: files.map((f) => f.id) });
    }
  } else throw badRequest('Choose a document or a template to sign.');

  const settings = documentSettings(ctx.agency);
  const request = (await createRecord(ctx, 'signature_request', internal({
    title: input.title?.trim() || template?.name || document.name.replace(/\.pdf$/i, ''), status: 'draft', document_id: document.id, template_id: template?.id ?? input.text?.template?.id ?? null, template_version: template?.version ?? input.text?.template?.version ?? null,
    member_id: subject.memberId ?? document.member_id, episode_id: subject.episodeId, related_object: subject.object, related_id: subject.recordId, order_mode: 'sequential', identity_check: 'none',
    expires_at: new Date(now().getTime() + settings.signing_expiry_days * 86400_000).toISOString(), remind_every_days: settings.reminder_days,
    first_reminder_days: settings.first_reminder_days, expiry_warning_days: settings.expiry_warning_days, may_pass_on: false, parts,
    require_explanation: false, explanation, verbal_allowed: Boolean(template?.verbal_allowed ?? input.text?.template?.verbal), category: template?.category ?? document.category ?? UNNAMED,
    source_sha256: document.sha256, progress: 'Not sent yet', payload: input.payload ?? null, keys: input.payload ? Object.fromEntries(REQUEST_KEYS.flatMap((k) => (input.payload![k] === undefined || input.payload![k] === null ? [] : [[k, input.payload![k]]]))) : null,
  }), { system: true })) as RequestRow;
  await record(ctx.agency.id, request.id, null, 'created', { by: ctx.user.id, by_name: ctx.user.name, document_sha256: document.sha256, template_id: template?.id ?? null, template_version: template?.version ?? null });
  if (input.signers?.length) await saveSetup(ctx, request.id, { signers: input.signers });
  return getRequest(ctx, request.id);
}

/** What work looks for inside the payload, kept readable beside it. The rest of the payload holds words. */
const REQUEST_KEYS = ['kind', 'form_key', 'packet', 'packet_position', 'revokes', 'own_part2', 'self_link'];
export interface SetupInput {
  title?: string; order_mode?: 'sequential' | 'parallel'; identity_check?: IdentityCheck; message?: string | null; expires_at?: string | null; remind_every_days?: number | null;
  require_explanation?: boolean; verbal_allowed?: boolean; category?: string | null; signers?: SignerInput[]; fields?: FieldInput[]; first_reminder_days?: number | null; expiry_warning_days?: number | null; may_pass_on?: boolean;
}

/** Saves a draft request's settings, signers and field positions. Nothing can be changed once it is sent. */
export async function saveSetup(ctx: Ctx, id: string, input: SetupInput): Promise<void> {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  const request = await getRequest(ctx, id);
  if (request.status !== 'draft') throw badRequest('This request has been sent. To change it, void it and send a new one.');
  const settings = documentSettings(ctx.agency);
  const { signers, fields, ...rest } = input;
  if (Object.keys(rest).length) await updateRecord(ctx, 'signature_request', id, internal(rest as Record<string, unknown>), { system: true });

  if (signers) {
    if (signers.length > 20) throw badRequest('A request can have up to 20 recipients.');
    const existing = await loadSigners(ctx.agency.id, id);
    const keep = new Set<string>();
    const idByKey = new Map<string, string>();
    for (const [index, signer] of signers.entries()) {
      const name = signer.name?.trim();
      if (!name) throw badRequest('Every signer needs a name.');
      if (signer.kind === 'staff' && !signer.user_id) throw badRequest(`${name}: choose which staff member signs.`);
      if (signer.kind === 'helper' && !signer.contact_id) throw badRequest(`${name}: choose the helper from the member’s family and helpers, so their authority to sign is on record.`);
      if (signer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signer.email)) throw badRequest(`${name}: the email address does not look right.`);
      const role = signer.role ?? 'signer';
      if (!SIGNER_ROLES.includes(role)) throw badRequest(`${name}: choose a role.`);
      if (role === 'editor' && signer.kind !== 'staff') throw badRequest(`${name}: only staff can edit a request.`);
      if (role === 'witness' && signer.kind === 'member') throw badRequest('The member cannot witness their own signature.');
      if (signer.sees?.some((i) => !request.parts?.[i])) throw badRequest(`${name}: choose from the documents in this request.`);
      const wants = (signer.wants ?? []).filter((w) => w.label.trim()).map((w, i) => ({ key: w.key || `file${i + 1}`, label: w.label.trim().slice(0, 120), required: w.required !== false }));
      if (wants.length > 5) throw badRequest(`${name}: ask for up to 5 attachments.`);
      const extra = [role, signer.message?.trim().slice(0, 2000) || null, signer.sees?.length ? JSON.stringify([...new Set(signer.sees)].sort()) : null, wants.length ? JSON.stringify(wants) : null, signer.identity ?? null, role === 'in_person' ? signer.host_id || ctx.user.id : null, signer.only_when?.field?.trim() ? JSON.stringify({ field: signer.only_when.field.trim(), value: signer.only_when.value }) : null, signer.wait_days || null];
      const values = [signer.kind, name, signer.email?.trim().toLowerCase() || null, signer.phone?.trim() || null, signer.member_id ?? (signer.kind === 'member' ? request.member_id : null), signer.contact_id ?? null, signer.user_id ?? null, signer.relationship?.trim() || null, signer.position ?? index + 1, signer.language === 'es' ? 'es' : 'en'];
      const current = signer.key && isUuid(signer.key) ? existing.find((e) => e.id === signer.key) : undefined;
      let signerId: string;
      if (current) {
        await query(`update sig_signer set kind = $2, name = $3, email = $4, phone = $5, member_id = $6, contact_id = $7, user_id = $8, relationship = $9, position = $10, language = $11, role = $12, message = $13, sees = $14, wants = $15, identity_want = $16, host_id = $17, only_when = $18, wait_days = $19 where id = $1`, [current.id, ...values, ...extra]);
        signerId = current.id;
      } else {
        const [row] = await query<{ id: string }>(`insert into sig_signer (agency_id, request_id, kind, name, email, phone, member_id, contact_id, user_id, relationship, position, language, role, message, sees, wants, identity_want, host_id, only_when, wait_days, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) returning id`, [ctx.agency.id, id, ...values, ...extra, now()]);
        signerId = row!.id;
      }
      if (signer.access_code?.trim()) await setAccessCode(signerId, name, signer.access_code);
      keep.add(signerId);
      idByKey.set(signer.key ?? String(index), signerId);
      idByKey.set(String(index), signerId);
    }
    for (const old of existing) if (!keep.has(old.id)) { await query(`delete from sig_field where signer_id = $1`, [old.id]); await query(`delete from sig_signer where id = $1`, [old.id]); }
    // Fields placed on the template, or else a signature line drawn for each signer: start with those.
    const anchors = request.explanation?.anchors ?? []; const placedOn = request.explanation?.placed ?? [];
    if (!fields && (anchors.length || placedOn.length)) {
      const order = (await loadSigners(ctx.agency.id, id)).filter((x) => signs(x.role));
      const placed = await loadFields(ctx.agency.id, id);
      for (const [index, signer] of order.entries()) {
        if (placed.some((f) => f.signer_id === signer.id)) continue;
        const own = placedOn.filter((f) => Number(f.signer) === index);
        for (const f of own) await insertField(ctx.agency.id, id, signer.id, f);
        const anchor = anchors[index];
        if (!anchor) continue;
        if (!own.some((f) => f.type === 'signature')) { await insertField(ctx.agency.id, id, signer.id, { signer: index, type: 'signature', page: anchor.page, ...anchor.signature, required: true }); await insertField(ctx.agency.id, id, signer.id, { signer: index, type: 'date', page: anchor.page, ...anchor.date, required: true }); }
        // The first signer answers the questions printed on the document. Every box starts empty.
        if (index === 0) for (const { question, answer, ...at } of request.explanation?.answers ?? []) await insertField(ctx.agency.id, id, signer.id, { signer: index, type: 'checkbox', ...at, required: true, label: answer, choice: question });
      }
    }
    if (fields) await replaceFields(ctx, request, fields, idByKey);
  } else if (fields) {
    const order = await loadSigners(ctx.agency.id, id);
    const idByKey = new Map<string, string>();
    order.forEach((s, index) => { idByKey.set(s.id, s.id); idByKey.set(String(index), s.id); });
    await replaceFields(ctx, request, fields, idByKey);
  }
}

const insertField = (agencyId: string, requestId: string, signerId: string, f: FieldInput) => query(
  `insert into sig_field (agency_id, request_id, signer_id, type, page, x, y, w, h, required, label, choice, name, props) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
  [agencyId, requestId, signerId, f.type, f.page, f.x, f.y, f.w, f.h, f.required !== false, f.label?.trim() || null, f.choice?.trim() || null, f.name?.trim() || null, f.props && Object.keys(f.props).length ? JSON.stringify(f.props) : null]);

/** Refuses boxes that are off the page, belong to nobody who fills anything in, or name and point at each other wrongly. */
export function checkFields(pages: number, fields: FieldInput[], roleOf: (signer: string | number) => SignerRole | undefined): void {
  if (fields.length > 200) throw badRequest('A request can have up to 200 fields.');
  const names = new Set<string>();
  for (const f of fields) {
    const role = roleOf(f.signer);
    if (!role) throw badRequest('A field is assigned to someone who is not a signer.');
    if (role === 'copy' || role === 'viewer' || role === 'editor') throw badRequest('Someone who only views, edits or receives a copy cannot have fields.');
    if (!Number.isInteger(f.page) || f.page < 1 || f.page > pages) throw badRequest(`A field is on page ${f.page}, but the document has ${pages} page${pages === 1 ? '' : 's'}.`);
    if ([f.x, f.y, f.w, f.h].some((n) => typeof n !== 'number' || Number.isNaN(n) || n < 0 || n > 1) || f.x + f.w > 1.001 || f.y + f.h > 1.001 || f.w < 0.005 || f.h < 0.005) throw badRequest('A field is outside the page. Move it back onto the page.');
    checkField(f);
    const name = f.name?.trim();
    if (name) { if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)) throw badRequest(`Field name “${name}” can use letters, numbers, and underscores, and must start with a letter.`); if (names.has(name)) throw badRequest(`Two fields are named “${name}”.`); names.add(name); }
  }
  if (fields.filter((f) => f.type === 'drawing').length > MOST_DRAWINGS) throw badRequest(`A request can have up to ${MOST_DRAWINGS} drawing boxes.`);
  for (const f of fields) if (f.props?.showWhen?.field && !names.has(f.props.showWhen.field)) throw badRequest(`A field’s display depends on “${f.props.showWhen.field}”, but no field has that name.`);
}

async function replaceFields(ctx: Ctx, request: RequestRow, fields: FieldInput[], idByKey: Map<string, string>): Promise<void> {
  const doc = await getDocument(ctx, request.document_id, { viaRecord: true });
  const pages = (await pageSizes(await readBlob(ctx.agency.id, doc.sha256))).length;
  const roles = new Map((await loadSigners(ctx.agency.id, request.id)).map((s) => [s.id, s.role]));
  checkFields(pages, fields, (signer) => roles.get(idByKey.get(String(signer)) ?? ''));
  await query(`delete from sig_field where agency_id = $1 and request_id = $2`, [ctx.agency.id, request.id]);
  for (const f of fields) await insertField(ctx.agency.id, request.id, idByKey.get(String(f.signer))!, f);
}

/** Where a phrase appears, or the PDF's own boxes, so the sender can place fields there. Nothing is saved. */
export async function placeHelp(ctx: Ctx, id: string, anchor: string | null) {
  const request = await getRequest(ctx, id);
  const doc = await getDocument(ctx, request.document_id, { viaRecord: true });
  const bytes = await readBlob(ctx.agency.id, doc.sha256);
  return { boxes: anchor ? await findText(bytes, anchor) : await ownBoxes(bytes) };
}

// ---------- What staff see ----------

function publicSigner(s: SignerRow, active: Set<string>) {
  return {
    id: s.id, kind: s.kind, name: s.name, email: s.email, phone: s.phone, member_id: s.member_id, contact_id: s.contact_id, user_id: s.user_id, relationship: s.relationship, position: s.position, status: s.status, language: s.language,
    role: s.role, message: s.message, sees: s.sees, wants: s.wants, attached: s.attached, identity: s.identity_want, only_when: s.only_when, wait_days: s.wait_days, not_before: s.not_before, has_access_code: Boolean(s.access_hash), proof: s.proof?.words ?? null, host_id: s.host_id, meaning: s.meaning, identity_check: s.identity_check, identity_verified_at: s.identity_verified_at, explained_at: s.explained_at, staff_explain_needed: s.staff_explain_needed, check_tries: s.check_tries, consent_at: s.consent_at, viewed_at: s.viewed_at,
    signed_at: s.signed_at, method: s.method, method_label: s.method ? METHOD_LABEL[s.method.replace(/^(in_person|visit)_/, '')] ?? s.method : null, in_person: Boolean(s.method?.startsWith('in_person_')), visit: Boolean(s.method?.startsWith('visit_')), ip: s.ip, decline_reason: s.decline_reason, verbal: s.verbal,
    typed_other: typedOther(s) ? s.signature_text : null, wants_paper_at: s.wants_paper_at, last_notified_at: s.last_notified_at, not_sent: s.not_sent, has_link: Boolean(s.token_hash), link_expires_at: s.token_expires_at, active: active.has(s.id), locked: s.identity_attempts >= MAX_IDENTITY_ATTEMPTS,
  };
}

export async function requestDetail(ctx: Ctx, id: string) {
  const request = await getRequest(ctx, id);
  const [signers, fields, events] = await Promise.all([loadSigners(ctx.agency.id, id), loadFields(ctx.agency.id, id), requestEvents(query, ctx.agency.id, id)]);
  const active = new Set(request.status === 'draft' ? [] : activeSigners(turns(signers), request.order_mode));
  const names = new Map(signers.map((s) => [s.id, s.name]));
  const document = await getDocument(ctx, request.document_id, { viaRecord: true, deleted: true }).catch(ifMissing(null));
  let pages: Array<{ width: number; height: number }> = [];
  if (document) pages = await pageSizes(await readBlob(ctx.agency.id, document.sha256)).catch(() => []);
  const { answer: _answer, reading: _reading, words: _words, placed: _placed, ...explanation } = request.explanation ?? {};
  const questions = await query(`select id, signer_id, question, asked_at, answer, answered_name, answered_at from sig_question where agency_id = $1 and request_id = $2 order by asked_at`, [ctx.agency.id, id]);
  const member = request.member_id ? await getRecord(ctx, 'member', request.member_id).catch(ifMissing(null)) : null;
  return {
    verbal: await verbalAccepted(ctx, request.member_id),
    questions,
    // On what basis each consent is given: as kept at signing, or as the records stand for someone yet to sign.
    basis: (await Promise.all(signers.filter((s) => givesConsent(request.member_id, s)).map(async (s) => (s.status === 'signed'
      ? { signer_id: s.id, name: s.name, words: s.basis?.words ?? NOT_RECORDED, signed: true }
      : member && !['voided', 'declined', 'expired'].includes(request.status) ? { signer_id: s.id, name: s.name, words: (await basisFor(ctx.agency, request.member_id, s, todayIn(ctx.agency.timezone), signers))!.words, signed: false } : null)))).filter(Boolean),
    request: { ...request, child_treatment: ctx.can('phi.sensitive') ? (request as { child_treatment?: unknown }).child_treatment ?? null : null, explanation: { ...explanation, has_question: false } },
    document: document ? { id: document.id, name: document.name, sha256: document.sha256, pages } : null,
    signers: await relationWords(ctx.agency.id).then((relation) => signers.map((s) => ({ ...publicSigner(s, active), relationship: relation(s.relationship) }))),
    fields,
    // Who can no longer open their link, and why: the signer's own page never says.
    stopped: ['draft', 'voided', 'declined', 'expired'].includes(request.status) ? [] : (await Promise.all(signers.map(async (s) => { const why = await stoppedWhy(ctx.agency, request, s); return why ? { signer_id: s.id, why } : null; }))).filter(Boolean),
    paper_only: (await Promise.all(signers.map(async (s) => (s.status !== 'signed' && await paperOnly(ctx.agency, s) ? s.id : null)))).filter(Boolean),
    events: events.map((e) => ({ at: e.at, kind: e.kind, label: eventLabel(e.kind), who: e.signerId ? names.get(e.signerId) ?? 'A signer' : String(e.body.by_name ?? 'SupportSync'), hash: e.hash, detail: eventDetail(e) })),
    my_edit: await isEditorNow(ctx, request),
    settings: documentSettings(ctx.agency), ways: await identityWays(ctx.agency),
  };
}

/** A typed signature that is another name: the last name and the first name (or its initial) must both be there. */
export function otherName(typed: string | null | undefined, name: string): boolean {
  const words = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const want = words(name); const got = words(typed ?? '');
  if (!got.length || !want.length) return false;
  const first = want[0]!; const last = want[want.length - 1]!;
  return !(got.includes(last) && (got.includes(first) || got.includes(first[0]!)));
}
const typedOther = (s: Pick<SignerRow, 'method' | 'signature_text' | 'name'>) => Boolean(s.method?.endsWith('type')) && otherName(s.signature_text, s.name);

function eventDetail(e: StoredEvent): string | null {
  const basis = e.body.consent_basis ? `Consent basis: ${String(e.body.consent_basis)}` : null;
  return [plainDetail(e), basis].filter(Boolean).join('. ') || null;
}
function plainDetail(e: StoredEvent): string | null {
  const b = e.body;
  if (e.kind === 'declined' || e.kind === 'voided') return b.reason ? String(b.reason) : null;
  if (e.kind === 'signed') return [METHOD_LABEL[String(b.method ?? '').replace(/^(in_person|visit)_/, '')], String(b.method ?? '').startsWith('visit_') ? 'during a video visit' : String(b.method ?? '').startsWith('in_person_') ? `in person with ${String(b.host_name ?? 'staff')}` : null, b.ip ? `from ${String(b.ip)}` : null].filter(Boolean).join(', ');
  if (e.kind === 'paper_recorded') return `Signed ${String(b.signed_on ?? '')}, scan ${String(b.scan_number ?? '')}`;
  if (e.kind === 'verbal_recorded') return `Witness: ${String(b.witness ?? '')}`;
  if (e.kind === 'completed') return `Signed copy ${String(b.signed_sha256 ?? '').slice(0, 12)}`;
  if (e.kind === 'viewed' || e.kind === 'consented') return b.ip ? `from ${String(b.ip)}` : null;
  return null;
}

// ---------- Sending ----------

export async function issueToken(signer: SignerRow, expires: Date, host: string | null = null, visitId: string | null = null): Promise<string> {
  const { token, hash } = newToken();
  await query(`update sig_signer set token_hash = $2, token_expires_at = $3, in_person_host = $4, identity_attempts = 0, visit_id = $5 where id = $1`, [signer.id, hash, expires, host, visitId]);
  return token;
}

interface Notified { signer_id: string; url: string | null; delivered: boolean; refused?: string; /** Nothing leaves this agency or server: the link is handed over instead. */ off?: boolean }
export async function notifySigner(ctx: { agency: AgencyRow }, request: RequestRow, signer: SignerRow, reminder = false): Promise<Notified> {
  if (signer.role === 'copy') return { signer_id: signer.id, url: null, delivered: true };
  if (await paperOnly(ctx.agency, signer)) {
    await query(`update sig_signer set status = case when status = 'waiting' then 'sent' else status end where id = $1`, [signer.id]);
    return { signer_id: signer.id, url: null, delivered: false, refused: PAPER_ONLY };
  }
  const stopped = await stoppedWhy(ctx.agency, request, signer);
  if (stopped) return { signer_id: signer.id, url: null, delivered: false, refused: stopped };
  // Someone who signs in person is handed the device; nothing is sent to them.
  if (signer.role === 'in_person') {
    await query(`update sig_signer set status = case when status = 'waiting' then 'sent' else status end where id = $1`, [signer.id]);
    return { signer_id: signer.id, url: null, delivered: false };
  }
  if (signer.role === 'editor') {
    await notifyUsers(ctx.agency.id, [signer.user_id], { kind: 'action', title: reminder ? 'Reminder: a signature request waits for your changes' : 'A signature request waits for your changes', body: `Request ${request.number}`, link: `/documents/signing/${request.id}` });
    await query(`update sig_signer set status = case when status = 'waiting' then 'sent' else status end, last_notified_at = $2 where id = $1`, [signer.id, now()]);
    return { signer_id: signer.id, url: null, delivered: true };
  }
  // Staff sign from their own sign-in, so no link is mailed to them; they get a notification instead.
  if (signer.kind === 'staff' && signer.user_id) {
    await notifyUsers(ctx.agency.id, [signer.user_id], { kind: 'action', title: reminder ? 'Reminder: a document is waiting for your signature' : 'A document is waiting for your signature', body: 'Open your signing inbox to read and sign it.', link: '/documents/signing' });
    await query(`update sig_signer set status = case when status = 'waiting' then 'sent' else status end, last_notified_at = $2 where id = $1`, [signer.id, now()]);
    return { signer_id: signer.id, url: null, delivered: true };
  }
  // A reminder that cannot leave would only end the link that somebody was handed.
  if (reminder && (signer.email || signer.phone) && !await reachesOutside(ctx.agency.id, signer.email ? 'email' : 'text')) return { signer_id: signer.id, url: null, delivered: false, off: true };
  const expires = request.expires_at ? new Date(request.expires_at) : new Date(now().getTime() + 30 * 86400_000);
  const { token, hash } = newToken();
  const url = signingUrl(token);
  const spanish = signer.language === 'es';
  const until = formatWhen(expires, ctx.agency.timezone);
  // The message names no document and no health detail: only who is asking and where to go. Short, so that it also fits in a text.
  const body = spanish
    ? `${wordingOf(ctx.agency, true, 'ask')} Abra: ${url}\nEl enlace es solo para usted. Vence ${until}.`
    : `${wordingOf(ctx.agency, false, 'ask')} Open: ${url}\nThe link is only for you. It expires ${until}.`;
  const own = wordingOf(ctx.agency, spanish, 'ask');
  const answer = await queueMessage(ctx.agency.id, signer, `${reminder ? (spanish ? 'Recordatorio: ' : 'Reminder: ') : ''}${wordingOf(ctx.agency, spanish, 'ask_subject')}`, body, 'signature_request', request.id, undefined,
    spanish ? mailIn('es', 'Un documento para firmar', reminder ? 'Le recordamos que todavía puede firmar este documento.' : null, `${own} Puede leerlo y firmarlo en línea.`, button('Leer y firmar', url, true), small(`Este enlace es solo para usted. No lo comparta. Vence ${until}.`))
      : mailIn('en', 'A document to sign', reminder ? 'This is a friendly reminder that a document is waiting for you.' : null, `${own} You can read and sign it online.`, button('Review and sign', url, true), small(`This link is only for you, so please don’t share it. It expires ${until}.`)));
  await query(`update sig_signer set status = case when status = 'waiting' then 'sent' else status end where id = $1`, [signer.id]);
  // The new link replaces the old one only when it went out, or when it is handed over by staff.
  const handOver = !answer.sent && !signer.email && !signer.phone && (signer.kind === 'outside' || signer.kind === 'staff');
  if (answer.sent || handOver) await query(`update sig_signer set token_hash = $2, token_expires_at = $3, in_person_host = null, visit_id = null, identity_attempts = 0 where id = $1`, [signer.id, hash, expires]);
  if (answer.sent) {
    if (await reachesOutside(ctx.agency.id, signer.email ? 'email' : 'text')) return { signer_id: signer.id, url: null, delivered: true };
    await query(`update sig_signer set not_sent = $2 where id = $1`, [signer.id, 'Not sent, email is off.']);
    return { signer_id: signer.id, url, delivered: false, off: true };
  }
  if (handOver) return { signer_id: signer.id, url, delivered: false };
  const refused = `Not sent. ${answer.reasons[0] ?? ''} ${OTHER_WAYS}`;
  await query(`update sig_signer set not_sent = $2 where id = $1`, [signer.id, refused]);
  return { signer_id: signer.id, url: null, delivered: false, refused };
}

function progressText(signers: Array<{ status: string }>): string {
  const acting = signers.filter((s) => !['copy', 'editor'].includes(String((s as { role?: string }).role)) && s.status !== 'skipped');
  return `${acting.filter((s) => s.status === 'signed').length} of ${acting.length} signed`;
}

/** `quiet` sends no message (the signer is told another way). `inPerson` means the signer is with staff, who hand them the device. */
/** Keeps on the request the one basis it rests on. A finished request is never touched again. */
async function setRequestBasis(agency: Pick<AgencyRow, 'id' | 'timezone'>, requestId: string, memberId: string | null): Promise<void> {
  if (!memberId) return;
  const signers = await loadSigners(agency.id, requestId); const today = todayIn(agency.timezone);
  const found = await Promise.all(signers.map(async (x) => ({ kind: x.kind, basis: x.status === 'signed' ? x.basis ?? null : await basisFor(agency, memberId, x, today, signers) })));
  const one = requestKey(found);
  if (one) await query(`update o_signature_request set consent_basis = $3 where id = $1 and agency_id = $2 and status <> 'completed'`, [requestId, agency.id, one.key]);
}

export async function sendRequest(ctx: Ctx, id: string, how: { quiet?: boolean; inPerson?: boolean; /** To be printed and signed in ink: nothing goes on a screen. */ paper?: boolean } = {}) {
  if (!ctx.can('signature_request.create') && !ctx.can('signature_request.edit')) throw forbidden();
  const request = await getRequest(ctx, id);
  if (request.status !== 'draft') throw badRequest('This request was already sent.');
  const [signers, fields] = await Promise.all([loadSigners(ctx.agency.id, id), loadFields(ctx.agency.id, id)]);
  if (!signers.length) throw badRequest('Add at least one person who signs.');
  const document = await getDocument(ctx, request.document_id, { viaRecord: true });
  const today = todayIn(ctx.agency.timezone);
  let member: RecordRow | null = null;
  if (request.member_id) member = await getRecord(ctx, 'member', request.member_id, { system: true }).catch(ifMissing(null));
  // Signing on a device beside staff is electronic too.
  if (!how.paper) for (const signer of signers) if (await paperOnly(ctx.agency, signer)) throw paperError();
  if (!signers.some((s) => s.role !== 'copy' && s.role !== 'viewer' && s.role !== 'editor')) throw badRequest('Add at least one person who signs or approves.');
  if (request.related_object === 'opportunity') { const why = (await import('../platform-console/sales/company.js')).bothSidesProblem(ctx.agency, request.category, signers); if (why) throw badRequest(why); }
  checkPath(request, signers, fields);
  if (how.paper) { const some = signers.find((s) => s.only_when); if (some) throw badRequest(`${some.name} is asked only for a certain answer, which paper cannot tell. Remove the condition to sign on paper.`); }
  { const why = await paymentProblem(ctx, request, signers, fields); if (why) throw badRequest(why); }
  // An editor places what is missing; it is checked again when they pass the request on.
  const edited = signers.some((s) => s.role === 'editor');
  if (signers.some((s) => s.kind === 'helper') && (await query(`select 1 from o_document d where d.agency_id = $1 and d.id = $2 and ${paperAloneSql('d')}`, [ctx.agency.id, document.id])).length) throw badRequest(ALONE_PAPER);
  for (const signer of signers) {
    if (!edited && signs(signer.role) && !fields.some((f) => f.signer_id === signer.id && f.type === 'signature')) throw badRequest(`Place a signature box for ${signer.name}.`);
    const problem = await signerProblem(ctx, request.member_id, signer, ownPart2(request) || needsBoth(request, member as Record<string, unknown> | null, todayIn(ctx.agency.timezone)));
    if (problem) throw badRequest(`${signer.name} cannot sign for the member. ${problem}`);
    if (member?.safety_hold && signer.kind !== 'member' && signer.kind !== 'staff') throw badRequest('This member has a safety hold. Only the member may sign.');
    let check: string = signer.kind === 'staff' || signer.role === 'in_person' ? 'none' : signer.identity_want ?? request.identity_check;
    // Date of birth and phone can only be checked against a member's own record; everyone else gets a one-time code.
    if (check === 'dob_phone' && signer.kind !== 'member') check = 'code';
    if (check === 'dob_phone' && (!member?.date_of_birth || String(member.phone ?? '').replace(/\D/g, '').length < 4)) throw badRequest('The member’s date of birth and phone number must be on their record to use that identity check. Add them or choose another check.');
    if (check === 'code' && !signer.email && !signer.phone) throw badRequest(`${signer.name} needs an email address or mobile number to receive a one-time code. Add one, choose another identity check, or sign in person.`);
    { const why = await identityProblem(ctx, signer, check, member); if (why) throw badRequest(why); }
    await query(`update sig_signer set identity_check = $2 where id = $1`, [signer.id, check]);
    signer.identity_check = check;
  }
  if (request.expires_at && new Date(request.expires_at).getTime() <= now().getTime()) throw badRequest('The expiry date has already passed. Choose a later date.');
  await presetFields(ctx, request, fields);
  const at = now();
  await updateRecord(ctx, 'signature_request', id, internal({ status: 'sent', sent_at: at.toISOString(), source_sha256: document.sha256, progress: progressText(signers) }), { system: true });
  await query(`update o_document set signature_status = 'out' where id = $1 and agency_id = $2`, [document.id, ctx.agency.id]);
  await setRequestBasis(ctx.agency, id, request.member_id);
  await record(ctx.agency.id, id, null, 'sent', { by: ctx.user.id, by_name: ctx.user.name, document_sha256: document.sha256, order: request.order_mode, signers: signers.map((s) => ({ id: s.id, name: s.name, kind: s.kind, role: s.role, position: s.position, identity_check: s.identity_check })) });
  await logAccess(ctx, document, 'sign_request', `Asked for signature (${request.number})`);
  const sent = { ...request, status: 'sent' as RequestStatus };
  if (!how.paper) { await openTurns(ctx.agency, sent, await loadSigners(ctx.agency.id, id)); signers.splice(0, signers.length, ...await loadSigners(ctx.agency.id, id)); }
  const active = new Set(activeSigners(turns(signers), request.order_mode));
  const links = [];
  if (how.paper) await query(`update sig_signer set wants_paper_at = coalesce(wants_paper_at, $3), status = case when status = 'waiting' then 'sent' else status end where agency_id = $1 and request_id = $2 and role <> 'copy'`, [ctx.agency.id, id, now()]);
  for (const signer of signers) if (active.has(signer.id) && !how.quiet && !how.inPerson && !how.paper) links.push({ ...(await notifySigner(ctx, sent, signer)), name: signer.name });
  return { links, request: await getRequest(ctx, id) };
}

/** Puts what the sender or the record already knows into boxes that are not signatures, before the first signer sees them. */
export async function presetFields(ctx: Ctx, request: RequestRow, fields: FieldRow[]): Promise<void> {
  const need = fields.filter((f) => f.props?.value || f.props?.prefill);
  if (!need.length) return;
  const data = await buildMergeData(ctx, { memberId: request.member_id, episodeId: request.episode_id });
  for (const f of need) {
    let value: unknown = f.props!.value;
    if (f.props!.prefill) value = f.props!.prefill.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], data) || value;
    if (value !== undefined && value !== null && typeof value !== 'object' && String(value).trim()) await query(`update sig_field set value = $2 where id = $1`, [f.id, String(value).slice(0, 500)]);
  }
}

/** A fresh private link for a remote signer (the old one stops working). The link is shown once. */
export async function issueLink(ctx: Ctx, id: string, signerId: string) {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  const { request, signer } = await staffSigner(ctx, id, signerId);
  if (signer.kind === 'staff') throw badRequest('Staff sign from their own signing inbox.');
  const result = await notifySigner(ctx, request, signer);
  if (result.refused) throw badRequest(result.refused);
  await record(ctx.agency.id, id, signerId, 'link_issued', { by: ctx.user.id, by_name: ctx.user.name, sent: result.delivered });
  return result;
}

async function staffSigner(ctx: Ctx, id: string, signerId: string, allowed: RequestStatus[] = ['sent', 'viewed', 'partly_signed']) {
  const request = await getRequest(ctx, id);
  if (!allowed.includes(request.status)) throw badRequest(request.status === 'draft' ? 'Send the request first.' : 'This request is closed.');
  const signers = await loadSigners(ctx.agency.id, id);
  const signer = signers.find((s) => s.id === signerId);
  if (!signer) throw notFound('Signer');
  if (signer.status === 'signed') throw badRequest(`${signer.name} already signed.`);
  if (signer.role === 'editor') throw badRequest(`${signer.name} edits this request from their own sign-in.`);
  if (signer.status === 'skipped') throw badRequest(`${signer.name} is not needed, because of an answer given before.`);
  if (held(signer) && signer.not_before) throw badRequest(`${signer.name} is asked on ${formatWhen(signer.not_before, ctx.agency.timezone)}. To ask sooner, choose “Ask now”.`);
  if (!activeSigners(turns(signers), request.order_mode).includes(signer.id)) throw badRequest(`It is not ${signer.name}’s turn yet. The people before them sign first.`);
  return { request, signer, signers };
}

/** Hands the device to a signer who is in the room. The signer still makes every mark themselves. */
/** How long a link given during a video visit can live at most; it ends sooner when the visit does. */
const VISIT_LINK_HOURS = 4;

/** Hands the signer their document: on a staff device or, with the id of a video visit that is under way, on their own phone
 *  during that visit. A visit link starts at the document (staff see who they are talking to) and locks nobody's device. */
export async function startInPerson(ctx: Ctx, id: string, signerId: string, visitId: string | null = null) {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  const { request, signer } = await staffSigner(ctx, id, signerId);
  { const stopped = await stoppedWhy(ctx.agency, request, signer); if (stopped) throw badRequest(stopped); }
  if (signer.kind === 'staff') throw badRequest('Staff sign from their own signing inbox.');
  if (await paperOnly(ctx.agency, signer)) throw paperError();
  if (visitId) {
    if (signer.kind !== 'member' && signer.kind !== 'helper') throw badRequest('Only the member or their authorized signer can sign during the video visit.');
    const [visit] = await query<{ member_id: string | null; started_at: Date | null; ended_at: Date | null }>(`select member_id, started_at, ended_at from video_visit where id = $1 and agency_id = $2`, [visitId, ctx.agency.id]);
    if (!visit || !request.member_id || visit.member_id !== request.member_id) throw badRequest('This video visit is not with this member.');
    if (!visit.started_at || visit.ended_at) throw badRequest('The video visit is not under way. Start it, or send a link instead.');
  }
  const at = now().getTime(); const own = request.expires_at ? new Date(request.expires_at).getTime() : Infinity;
  const token = await issueToken(signer, new Date(visitId ? Math.min(at + VISIT_LINK_HOURS * 3600_000, own) : at + 30 * 60_000), visitId ? null : ctx.user.id, visitId);
  await query(`update sig_signer set status = case when status = 'waiting' then 'sent' else status end, identity_verified_at = case when $2 then $3::timestamptz else identity_verified_at end where id = $1`, [signer.id, Boolean(visitId), now()]);
  await record(ctx.agency.id, id, signerId, visitId ? 'in_visit_started' : 'in_person_started', { by: ctx.user.id, by_name: ctx.user.name, ip: ctx.ip, ...(visitId ? { visit: visitId } : {}) });
  return { url: `/sign/${token}`, token };
}

/** A staff signer's own link. Only the staff member named as the signer can get it, from their own sign-in. */
export async function myLink(ctx: Ctx, id: string) {
  const request = await getRequest(ctx, id);
  if (!['sent', 'viewed', 'partly_signed'].includes(request.status)) throw badRequest('This request is not waiting for signatures.');
  const signers = await loadSigners(ctx.agency.id, id);
  const signer = signers.find((s) => s.kind === 'staff' && s.role !== 'editor' && s.user_id === ctx.user.id && s.status !== 'signed' && s.status !== 'skipped');
  if (!signer) throw forbidden('You are not a signer on this request. No one can sign in another person’s place.');
  if (!activeSigners(turns(signers), request.order_mode).includes(signer.id)) throw badRequest('It is not your turn yet. The people before you sign first.');
  const token = await issueToken(signer, new Date(now().getTime() + 30 * 60_000));
  await query(`update sig_signer set identity_verified_at = $2, status = case when status = 'waiting' then 'sent' else status end where id = $1`, [signer.id, now()]);
  await record(ctx.agency.id, id, signer.id, 'identity_passed', { how: 'signed_in', account: ctx.user.email, ip: ctx.ip });
  return { url: `/sign/${token}`, token };
}

export async function staffExplained(ctx: Ctx, id: string, signerId: string, note: string, way: 'in_person' | 'phone' = 'in_person') {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  if (!note.trim()) throw badRequest('Enter how you explained the document.');
  const { request, signer } = await staffSigner(ctx, id, signerId);
  { const stopped = await stoppedWhy(ctx.agency, request, signer); if (stopped) throw badRequest(stopped); }
  if (signer.status === 'signed') throw badRequest(`${signer.name} already signed.`);
  await query(`update sig_signer set staff_explain_needed = false, check_tries = 0, staff_explained_by = $2, staff_explained_note = $3 where id = $1`, [signerId, ctx.user.id, `${way === 'phone' ? 'By phone' : 'In person'}: ${note.trim()}`]);
  await closeTask(ctx, `sign_explain:${id}:${signerId}`);
  await record(ctx.agency.id, id, signerId, 'staff_explained', { by: ctx.user.id, by_name: ctx.user.name, way, how: `${way === 'phone' ? 'By phone' : 'In person'}: ${note.trim()}` });
}

export interface VerbalInput { witness?: string | null; recording_reference?: string | null; recording_agreed?: boolean; answer?: string | null; script_read: boolean; note?: string | null; /** The boxes the person answered by voice. */ ticked?: string[] }

/** Verbal consent given on a call, recorded by the staff member who heard it. Recorded as verbal consent, never as a signature. */
export async function recordVerbal(ctx: Ctx, id: string, signerId: string, input: VerbalInput) {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  const { request, signer } = await staffSigner(ctx, id, signerId);
  { const stopped = await stoppedWhy(ctx.agency, request, signer); if (stopped) throw badRequest(stopped); }
  { const plan = await verbalAccepted(ctx, request.member_id); if (!plan.ok) throw badRequest(plan.why!); }
  if (!request.verbal_allowed) throw badRequest('This document does not allow verbal consent. Use a signature or sign on paper.');
  if (signer.kind === 'staff') throw badRequest('Staff sign for themselves.');
  if (!input.script_read) throw badRequest('Confirm that you read the script to the person before recording their answer.');
  const witness = await staffWitness(ctx.agency.id, input.witness, input.recording_reference, ctx.user.name, input.recording_agreed);
  const boxes = (await loadFields(ctx.agency.id, id)).filter((f) => f.signer_id === signerId && f.type === 'checkbox'); const ticked = new Set(input.ticked ?? []);
  if ((await loadFields(ctx.agency.id, id)).some((f) => f.signer_id === signerId && f.required && (f.type === 'drawing' || f.type === 'payment'))) throw badRequest('This document asks for a drawing or a payment, which cannot be taken by voice. Sign on a screen or on paper.');
  for (const choice of new Set(boxes.flatMap((f) => (f.choice ? [f.choice] : [])))) if (boxes.filter((f) => f.choice === choice && ticked.has(f.id)).length !== 1) throw badRequest(`Record the answer given for “${choice}”.`);
  const at = now();
  const verbal = { by: ctx.user.id, by_name: ctx.user.name, witness: witness ?? '', recording_reference: input.recording_reference?.trim() || null, recording_agreed: Boolean(input.recording_reference?.trim()), note: input.note?.trim() || null };
  const basis = await basisFor(ctx.agency, request.member_id, signer, todayIn(ctx.agency.timezone), await loadSigners(ctx.agency.id, id));
  await transaction(async (q) => {
    await q(`update sig_signer set status = 'signed', signed_at = $2, method = 'verbal', verbal = $3, ip = $4, token_hash = null, basis = $5 where id = $1`, [signerId, at, JSON.stringify(verbal), ctx.ip, basis && JSON.stringify(basis)]);
    await q(`update sig_field set value = case when type = 'date' then $2 when type = 'signature' then $3 when id = any($5::uuid[]) then 'true' else value end, filled_at = $4 where signer_id = $1`, [signerId, new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone }).format(at), `Verbal consent recorded by ${ctx.user.name}`, at, boxes.filter((b) => ticked.has(b.id)).map((b) => b.id)]);
    await appendEvent(q, ctx.agency.id, { requestId: id, signerId, kind: 'verbal_recorded', body: { ...verbal, ...(basis ? { consent_basis: basis.words } : {}), script_read: true, answer: input.answer ?? null, ip: ctx.ip }, at });
  });
  await setRequestBasis(ctx.agency, id, request.member_id);
  await afterSignature(ctx.agency.id, id, signerId);
}

export async function remind(ctx: Ctx, id: string) {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  const request = await getRequest(ctx, id);
  if (!['sent', 'viewed', 'partly_signed'].includes(request.status)) throw badRequest('This request is not waiting for signatures.');
  const waiting = await loadSigners(ctx.agency.id, id);
  for (const signer of waiting) if (activeSigners(turns(waiting), request.order_mode).includes(signer.id) && await paperOnly(ctx.agency, signer)) throw paperError();
  const { count, off } = await sendReminders(ctx.agency, request, { by: ctx.user.id, by_name: ctx.user.name });
  if (!count && off) throw badRequest('Not sent, email is off. A link handed over before still works.');
  if (!count) throw badRequest('No one could be reminded: the current signers have no address on file, haven’t agreed to messages, or have a safety hold. They can sign on the member website, in person, or on paper.');
  return { reminded: count };
}

async function sendReminders(agency: AgencyRow, request: RequestRow, by: Record<string, unknown>): Promise<{ count: number; off: boolean }> {
  const signers = await loadSigners(agency.id, request.id);
  const active = new Set(activeSigners(turns(signers), request.order_mode));
  let count = 0; let off = false;
  for (const signer of signers) {
    if (!active.has(signer.id) || signer.wants_paper_at || signer.role === 'in_person') continue;
    const result = await notifySigner({ agency }, request, signer, true);
    off ||= Boolean(result.off);
    if (result.delivered) { count++; await record(agency.id, request.id, signer.id, 'reminded', by); }
  }
  await query(`update o_signature_request set last_reminded_at = $2 where id = $1`, [request.id, now()]);
  return { count, off };
}

export async function voidRequest(ctx: Ctx, id: string, reason: string) {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  if (!reason.trim()) throw badRequest('Reason is required to void a request.');
  const request = await getRequest(ctx, id);
  if (['completed', 'voided'].includes(request.status)) throw badRequest(request.status === 'completed' ? 'A completed request cannot be voided. The signed copy stays on file.' : 'This request was already voided.');
  await updateRecord(ctx, 'signature_request', id, internal({ status: 'voided', voided_at: now().toISOString(), void_reason: reason.trim() }), { system: true });
  await query(`update o_document set signature_status = null where id = $1 and agency_id = $2 and signature_status in ('out', 'draft')`, [request.document_id, ctx.agency.id]);
  await record(ctx.agency.id, id, null, 'voided', { by: ctx.user.id, by_name: ctx.user.name, reason: reason.trim() });
}

export async function inbox(ctx: Ctx) {
  if (!ctx.can('signature_request.view')) throw forbidden();
  const open = `('sent','viewed','partly_signed')`;
  const columns = `r.id, r.number, r.title, r.status, r.progress, (r.status = 'sent' and exists (select 1 from sig_signer n where n.request_id = r.id and n.not_sent is not null) and not exists (select 1 from sig_signer n where n.request_id = r.id and n.last_notified_at is not null)) as nothing_went, r.member_id, r.sent_at, r.expires_at, r.completed_at, r.owner_id, r.order_mode, r.consent_basis,
    (select concat_ws(' ', m.first_name, m.last_name) from o_member m where m.id = r.member_id and m.agency_id = r.agency_id) as member_name`;
  const mine = await query(`select ${columns}, s.id as signer_id, s.role as my_role from o_signature_request r join sig_signer s on s.request_id = r.id where r.agency_id = $1 and r.deleted_at is null and r.status in ${open} and s.kind = 'staff' and s.user_id = $2 and s.role <> 'copy' and s.status not in ('signed', 'skipped') order by r.sent_at`, [ctx.agency.id, ctx.user.id]);
  const params: unknown[] = [ctx.agency.id, ctx.user.id]; const scope = `and (r.created_by = $2 or ${openSql(ctx, 'signature_request', 'r.id', (v) => `$${params.push(v)}`)})`;
  const list = (where: string, order: string, limit = 100) => query(
    `select ${columns}, (select json_agg(json_build_object('name', s.name, 'status', s.status, 'kind', s.kind, 'position', s.position, 'staff_explain_needed', s.staff_explain_needed) order by s.position) from sig_signer s where s.request_id = r.id) as signers
       from o_signature_request r where r.agency_id = $1 and r.deleted_at is null ${scope} and ${where} order by ${order} limit ${limit}`, params);
  const [waiting, drafts, done, closed] = await Promise.all([
    list(`r.status in ${open}`, 'r.sent_at'), list(`r.status = 'draft'`, 'r.created_at desc'), list(`r.status = 'completed'`, 'r.completed_at desc', 50), list(`r.status in ('declined','expired','voided')`, 'r.updated_at desc', 50),
  ]);
  // "Whose turn" is worked out with the same rule the signing page enforces.
  const turnsFor = async (rows: Array<Record<string, unknown>>) => {
    for (const row of rows) {
      const signers = await loadSigners(ctx.agency.id, String(row.id));
      const active = new Set(activeSigners(turns(signers), row.order_mode as 'sequential' | 'parallel'));
      row.waiting_on = signers.filter((s) => active.has(s.id)).map((s) => s.name);
      if (row.signer_id) row.my_turn = active.has(String(row.signer_id));
    }
    return rows;
  };
  // A request of a restricted case that this person sent or must sign, and did not open: its place in the list and its number, nothing else.
  const shut = (await openTags('follow-up', () => query<Record<string, unknown> & { id: string; to_sign: boolean }>(`select r.id, r.number, r.status, r.progress, r.sent_at, r.expires_at, r.owner_id, exists (select 1 from sig_signer s where s.request_id = r.id and s.kind = 'staff' and s.user_id = $2 and s.status not in ('signed', 'skipped')) as to_sign
      from o_signature_request r where r.agency_id = $1 and r.deleted_at is null and r.sensitive_tags is not null and r.status in ${open} and (r.created_by = $2 or r.owner_id = $2 or exists (select 1 from sig_signer s where s.request_id = r.id and s.kind = 'staff' and s.user_id = $2 and s.status not in ('signed', 'skipped'))) order by r.sent_at limit 100`, [ctx.agency.id, ctx.user.id])))
    .filter((r) => ![...mine, ...waiting].some((x) => x.id === r.id)).map(({ to_sign, ...r }) => ({ to_sign, row: { ...r, title: 'Restricted signature request', member_id: null, member_name: null, consent_basis: null, waiting_on: [], signers: [], my_turn: false } }));
  return { mine: [...await turnsFor(mine), ...shut.filter((x) => x.to_sign).map((x) => x.row)], waiting: [...await turnsFor(waiting), ...shut.map((x) => x.row)], drafts, completed: done, closed };
}

/** Checks the trail and the files behind a request: the chain is unbroken and each stored file still matches its fingerprint. */
export async function verifyRequest(ctx: Ctx, id: string) {
  const request = await getRequest(ctx, id);
  const chain = await verifyAgencyChain(query, ctx.agency.id);
  const events = await requestEvents(query, ctx.agency.id, id);
  const checks: Array<{ label: string; ok: boolean; detail: string }> = [
    { label: 'The audit trail is unbroken', ok: chain.ok, detail: chain.ok ? `${count(chain.checked, 'event')} checked across the agency’s whole trail.` : chain.reason ?? 'The trail does not verify.' },
  ];
  const anchors = await query<{ hash: string; found: boolean }>(`select a.hash, exists (select 1 from sig_event e where e.agency_id = a.agency_id and e.hash = a.hash) as found from sig_anchor a where a.agency_id = $1`, [ctx.agency.id]);
  if (anchors.length) { const ok = anchors.every((a) => a.found); checks.push({ label: 'The trail matches the daily anchors', ok, detail: ok ? `${count(anchors.length, 'daily copy', 'daily copies')} of the newest hash still found in the trail.` : 'A hash copied into the audit log is no longer in the trail.' }); }
  const files = await keptAnchors(ctx.agency.id); const noted = await query<{ day: string; hash: string }>(`select to_char(day, 'YYYY-MM-DD') as day, hash from sig_anchor where agency_id = $1 and kept`, [ctx.agency.id]);
  if (files.length || noted.length) {
    const byDay = new Map(files.map((f) => [f.day, f.hash])); const known = new Set((await query<{ hash: string }>(`select hash from sig_event where agency_id = $1 and hash = any($2::text[])`, [ctx.agency.id, files.map((f) => f.hash)])).map((x) => x.hash));
    const ok = noted.every((n) => byDay.get(n.day) === n.hash) && files.every((f) => known.has(f.hash));
    checks.push({ label: 'The trail matches the copies kept outside the database', ok, detail: ok ? `${count(files.length, 'daily copy', 'daily copies')} compared.` : 'A copy kept outside the database is missing or differs from the trail.' });
  }
  const source = await readBlob(ctx.agency.id, String(request.source_sha256)).then(() => true, () => false);
  checks.push({ label: 'The document that was sent is unchanged', ok: source, detail: source ? `Fingerprint ${String(request.source_sha256).slice(0, 12)} matches the stored file.` : 'The stored file has changed since it was saved.' });
  if (request.signed_sha256) {
    const sealed = await readBlob(ctx.agency.id, request.signed_sha256).then(() => true, () => false);
    const recorded = events.some((e) => e.kind === 'completed' && e.body.signed_sha256 === request.signed_sha256);
    checks.push({ label: 'The signed copy is unchanged', ok: sealed && recorded, detail: sealed && recorded ? `Fingerprint ${request.signed_sha256.slice(0, 12)} matches the stored file and the trail.` : 'The signed copy does not match what the trail recorded.' });
  }
  return { ok: checks.every((c) => c.ok), checks, events: events.length, selfConsistent: verifyChain(events, events[0]?.prevHash).ok || events.length === 0 };
}

// ---------- The signer's side (reached by a private link; no account) ----------

export class SigningProblem extends HttpError {
  constructor(public readonly problem: TokenProblem | 'not_found' | 'paper' | 'call', message: string) { super(problem === 'not_found' ? 404 : 409, `signing_${problem}`, message); }
}

const PROBLEM_TEXT: Record<TokenProblem | 'not_found' | 'paper' | 'call', string> = {
  call: 'This cannot be opened here. Please call the agency that sent it.',
  paper: 'You asked for paper, so this cannot be signed on a screen. We will give you a paper copy to sign.',
  not_found: 'This link is not valid. Check that you opened the whole link, or ask the person who sent it for a new one.',
  expired: 'This link has expired. Ask the person who sent it for a new one.',
  voided: 'This request was canceled. You do not need to do anything.',
  declined: 'This request was declined and is closed.',
  not_your_turn: 'It is not your turn to sign yet. You will get a message when it is.',
  not_sent: 'This request has not been sent yet.',
  locked: 'Too many wrong answers. For your safety this link is locked. Ask the person who sent it for a new one.',
};

interface Session { request: RequestRow; signer: SignerRow; signers: SignerRow[]; agency: AgencyRow; problem: TokenProblem | 'paper' | 'call' | null }

async function session(token: string): Promise<Session> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) throw new SigningProblem('not_found', PROBLEM_TEXT.not_found);
  const [signer] = await query<SignerRow>(`select * from sig_signer where token_hash = $1`, [hashToken(token)]);
  if (!signer) throw new SigningProblem('not_found', PROBLEM_TEXT.not_found);
  enterAgency(signer.agency_id); enterTagsBy('own link');
  const [request] = await query<RequestRow>(`select * from o_signature_request where id = $1 and agency_id = $2 and deleted_at is null`, [signer.request_id, signer.agency_id]);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [signer.agency_id]);
  if (!request || !agency) throw new SigningProblem('not_found', PROBLEM_TEXT.not_found);
  const signers = await loadSigners(signer.agency_id, request.id);
  const copy = signer.role === 'copy' && request.status === 'completed';
  const paper = signer.status !== 'signed' && await paperOnly(agency, signer);
  // The one gate every public signing call passes: a hold, or an authority or access that ended after sending, stops the link.
  const visitOver = signer.visit_id ? !(await query(`select 1 from video_visit where id = $1 and agency_id = $2 and ended_at is null`, [signer.visit_id, signer.agency_id])).length : false;
  const problem = await stoppedWhy(agency, request, signer) ? 'call' as const : paper ? 'paper' as const : visitOver ? 'expired' as const : copy ? (signer.token_expires_at && now().getTime() >= new Date(signer.token_expires_at).getTime() ? 'expired' as const : null) : tokenProblem({
    now: now(), tokenExpiresAt: signer.token_expires_at, requestExpiresAt: request.expires_at ? new Date(request.expires_at) : null, requestStatus: request.status, signerStatus: signer.status,
    isActive: activeSigners(turns(signers), request.order_mode).includes(signer.id), identityAttempts: signer.identity_attempts, maxAttempts: MAX_IDENTITY_ATTEMPTS,
  });
  return { request, signer, signers, agency, problem };
}

async function openSession(token: string): Promise<Session> {
  const s = await session(token);
  if (s.problem) throw new SigningProblem(s.problem, PROBLEM_TEXT[s.problem]);
  return s;
}

const IDENTITY_MINUTES = 60;
const identityFresh = (signer: SignerRow) => signer.identity_check === 'none' || Boolean(signer.in_person_host) || Boolean(signer.visit_id) || (signer.identity_verified_at !== null && now().getTime() - new Date(signer.identity_verified_at).getTime() < IDENTITY_MINUTES * 60_000);
const maskContact = (signer: SignerRow) => (signer.email ? signer.email.replace(/^(.).*(@.*)$/, '$1•••$2') : signer.phone ? `•••${signer.phone.replace(/\D/g, '').slice(-2)}` : null);

/** What the signing page needs to draw itself. Nothing about the document is included until the signer has passed the identity check. */
export async function publicState(token: string) {
  const s = await session(token);
  const { request, signer, agency } = s;
  const base = {
    agency: { name: agency.name, phone: agency.phone, color: agency.branding.primaryColor ?? null, logo: agency.branding.logoUrl ?? null, logo_named: agency.branding.logoNamed === true, language_help: messagingSettings(agency).languageNotice },
    signer: { name: signer.name, kind: signer.kind, language: signer.language }, in_person: Boolean(signer.in_person_host), host: signer.in_person_host, agency_id: agency.id,
    own_words: { en: { welcome: wordingOf(agency, false, 'welcome'), thanks: wordingOf(agency, false, 'thanks') }, es: { welcome: wordingOf(agency, true, 'welcome'), thanks: wordingOf(agency, true, 'thanks') } },
  };
  if (s.problem) return { ...base, step: 'problem' as const, problem: s.problem, message: PROBLEM_TEXT[s.problem] };
  const [whose] = signer.kind === 'helper' && request.member_id ? await query<{ name: string }>(`select concat_ws(' ', coalesce(nullif(preferred_name, ''), first_name), last_name) as name from o_member where id = $1 and agency_id = $2`, [request.member_id, agency.id]) : [];
  if (signer.status === 'signed' || (signer.role === 'copy' && request.status === 'completed')) {
    return { ...base, step: 'done' as const, completed: request.status === 'completed', title: request.title, signed_at: signer.signed_at, scan: signer.method === 'paper', visit: Boolean(signer.visit_id), can_download: request.status === 'completed' && Boolean(request.signed_sha256) };
  }
  if (!identityFresh(signer)) return { ...base, step: 'identity' as const, identity: { method: signer.identity_check, by: providerFor(signer.identity_check)?.name ?? null, sent_to: signer.identity_check === 'phone_code' ? (signer.phone ? `•••${signer.phone.replace(/\D/g, '').slice(-2)}` : null) : maskContact(signer), attempts_left: MAX_IDENTITY_ATTEMPTS - signer.identity_attempts } };
  const member = signer.kind === 'member' && request.member_id ? (await query<{ first_name: string; last_name: string }>(`select first_name, last_name from o_member where id = $1 and agency_id = $2`, [request.member_id, agency.id]))[0] : undefined;
  if (!signer.consent_at && member && signer.role !== 'copy') {
    const have = await agreementOf(agency, request.member_id!);
    if (have.state === 'given') {
      signer.consent_at = now();
      await query(`update sig_signer set consent_at = $2 where id = $1`, [signer.id, signer.consent_at]);
      await record(agency.id, request.id, signer.id, 'agreement_on_file', { consent: have.number });
    }
  }
  // Staff agree once, for every document of the agency, until they ask for paper instead. The history of the request it was given on holds that agreement.
  if (!signer.consent_at && signer.kind === 'staff' && signer.user_id && signer.role !== 'copy') {
    const [last] = await query<{ kind: string; number: string }>(`select e.kind, r.number from sig_event e join sig_signer o on o.id = e.signer_id and o.agency_id = e.agency_id join o_signature_request r on r.id = e.request_id and r.agency_id = e.agency_id
        where e.agency_id = $1 and o.user_id = $2 and o.kind = 'staff' and (e.kind = 'paper_requested' or (e.kind = 'consented' and e.body->>'every_document' = 'true')) order by e.id desc limit 1`, [agency.id, signer.user_id]);
    const have = last?.kind === 'consented' ? last : null;
    if (have) {
      signer.consent_at = now();
      await query(`update sig_signer set consent_at = $2 where id = $1`, [signer.id, signer.consent_at]);
      await record(agency.id, request.id, signer.id, 'agreement_on_file', { consent: have.number });
    }
  }
  const terms = signer.consent_at ? null : { en: await agreementText(agency, member ?? {}, 'english'), es: await agreementText(agency, member ?? {}, 'spanish') };
  const all = await loadFields(signer.agency_id, request.id);
  const seen = await seenPages(agency.id, request, signer);
  const at = (page: number) => seen.indexOf(page) + 1;
  const fields = all.filter((f) => f.signer_id === signer.id && at(f.page));
  for (const f of fields) if (f.type === 'payment') f.value = await paidWords(agency.id, f);
  const questions = await query(`select id, question, asked_at, answer, answered_name, answered_at from sig_question where agency_id = $1 and signer_id = $2 order by asked_at`, [agency.id, signer.id]);
  const [saved] = signer.kind === 'staff' && signer.user_id ? await queryAs<{ image: Buffer }>('sign-in', `select image from sig_staff_signature where user_id = $1`, [signer.user_id]) : [];
  const doc = await query<{ sha256: string }>(`select sha256 from o_document where id = $1 and agency_id = $2`, [request.document_id, signer.agency_id]);
  // Before any signature control the signer reads the plain summary and what signing means (PORT-104). Nothing is asked.
  const about = signer.kind !== 'staff' && !signer.explained_at && (request.explanation?.summary || request.explanation?.what_it_means);
  const explanation = about ? { summary: request.explanation!.summary ?? null, what_it_means: request.explanation!.what_it_means ?? null, question: null, options: [] as string[], tries_left: 0 } : null;
  const step = !signer.consent_at ? 'consent' : explanation ? 'explain' : 'sign';
  return {
    ...base, step: step as 'consent' | 'staff_explain' | 'explain' | 'sign', title: request.title, role: signer.role, questions, wants: signer.wants ?? [], attached: (signer.attached ?? []).map((a) => ({ key: a.key, name: a.name })),
    signing_for: whose?.name ?? null, meaning_required: signer.kind === 'staff' && documentSettings(agency).require_meaning, saved_signature: saved ? `data:image/png;base64,${saved.image.toString('base64')}` : null, may_pass_on: canPassOn(request, signer), sample_opened: Boolean(signer.sample_at),
    others_values: all.filter((f) => f.signer_id !== signer.id && f.name && f.value).map((f) => ({ name: f.name, value: f.value })),
    // What earlier signers marked or wrote, shown to whoever signs after them, with who it was.
    marked: all.filter((f) => f.signer_id !== signer.id && f.value && f.type !== 'signature' && f.type !== 'attachment' && at(f.page)).map((f) => ({ type: f.type, page: at(f.page), x: f.x, y: f.y, w: f.w, h: f.h, value: f.value!, image: f.type === 'drawing' && f.image ? `data:image/png;base64,${f.image.toString('base64')}` : null, label: f.label, choice: f.choice, by: s.signers.find((o) => o.id === f.signer_id)?.name ?? '' })),
    // Who has signed already. No picture of their signature is shown.
    signed_before: s.signers.filter((o) => o.id !== signer.id && o.status === 'signed' && o.signed_at && o.role !== 'viewer').flatMap((o) => {
      const boxes = all.filter((f) => f.signer_id === o.id && f.type === 'signature' && at(f.page));
      const who = { by: o.name, on: todayIn(agency.timezone, o.signed_at!), how: o.method === 'verbal' ? 'verbal' as const : o.method === 'paper' ? 'paper' as const : o.role === 'approver' ? 'approved' as const : 'signed' as const };
      return boxes.length ? boxes.map((f, i) => ({ ...who, first: i === 0, page: at(f.page), x: f.x, y: f.y, w: f.w, h: f.h })) : [{ ...who, first: true, page: 0, x: 0, y: 0, w: 0, h: 0 }];
    }),
    message: signer.message ?? request.message, number: request.number, expires_at: request.expires_at,
    terms: terms && { en: terms.en && { title: terms.en.title, body: terms.en.body }, es: terms.es && { title: terms.es.title, body: terms.es.body } }, lasting: member ? 'member' as const : signer.kind === 'staff' ? 'staff' as const : null, document_language: request.explanation?.language ?? null, reading: request.explanation?.reading ?? null, // The words stand in for the page when nobody else's marks are on it: a later signer sees the page, with what was marked.
    words: !signer.sees ? request.explanation?.words ?? null : null, wants_paper: Boolean(signer.wants_paper_at),
    packet: await packetPlace(request), font_size: request.explanation?.font_size ?? null, explanation, fields: fields.map(({ props, ...f }) => ({ id: f.id, type: f.type, page: at(f.page), x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label, choice: f.choice, name: f.name, value: f.value, read_only: Boolean(props?.readOnly) || f.type === 'note' || f.type === 'formula', options: props?.options ?? null, tooltip: props?.tooltip ?? null, show_when: props?.showWhen ?? null, max_length: props?.maxLength ?? null, formula: props?.formula ?? null, validation: props?.validation ?? null, note: f.type === 'note' ? props?.value ?? null : null, amount: f.type === 'payment' ? props?.amount ?? null : null })),
    document_sha256: doc[0]?.sha256 ?? null, other_signers: s.signers.filter((o) => o.id !== signer.id && o.role !== 'editor' && o.status !== 'skipped').map((o) => ({ name: o.name, status: o.status })),
  };
}

/** Only an outside party, only when the sender allowed it, and never on a member's consent or release (FORM-215). */
/** The category of a paper to sign that nobody named. It was 'consent' before, so a housing letter was filed as a consent; it keeps what a consent asks of the signer: proof of who they are, and no passing on. Papers signed earlier stay as they are. */
export const UNNAMED = 'to_sign';
export const canPassOn = (request: RequestRow, signer: SignerRow) => Boolean(request.may_pass_on) && signer.kind === 'outside' && !['access_code', 'phone_code'].includes(signer.identity_check) && !(request.member_id && ['consent', 'release', UNNAMED].includes(String(request.category)));

/** The signer behind a private link who may act now, for the other things their page can do. */
export async function publicContext(token: string) {
  const { signer, request, agency } = await ready(token);
  return { signer, request, agency };
}

/** The pages this signer may see: all of them, or only those of their documents. */
async function seenPages(agencyId: string, request: RequestRow, signer: SignerRow): Promise<number[]> {
  return pagesSeen(request.parts, signer.sees, (await pageSizes(await readBlob(agencyId, String(request.source_sha256)))).length);
}

/** A sample the person opens first, to show they can read a PDF on this device (FORM-185). */
export async function publicSample(token: string, ip: string): Promise<Buffer> {
  const { signer, request, agency } = await ready(token);
  const es = signer.language === 'es';
  const bytes = await textToPdf({ title: es ? 'Documento de muestra' : 'Sample record', body: es ? 'Si puede leer esta página, puede abrir los documentos que le enviemos.' : 'If you can read this page, you can open the documents we send you.', agencyName: agency.name, footer: es ? 'Muestra' : 'Sample' });
  if (!signer.sample_at) { await query(`update sig_signer set sample_at = $2 where id = $1`, [signer.id, now()]); await record(agency.id, request.id, signer.id, 'sample_opened', { ip }); }
  return Buffer.from(bytes);
}

export async function publicSendCode(token: string, ip: string) {
  const { signer, agency, request } = await openSession(token);
  if (signer.identity_check !== 'code' && signer.identity_check !== 'phone_code') throw badRequest('This request does not use a one-time code.');
  if (signer.last_notified_at && signer.identity_verified_at === null) {
    const [last] = await query<{ expires_at: Date }>(`select expires_at from sig_code where signer_id = $1`, [signer.id]);
    if (last && new Date(last.expires_at).getTime() - now().getTime() > 9 * 60_000) throw badRequest('A code was just sent. Wait a minute before asking for another.');
  }
  const code = newCode();
  await query(`insert into sig_code (signer_id, code_hash, expires_at, attempts) values ($1,$2,$3,0) on conflict (signer_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`, [signer.id, hashCode(signer.id, code), new Date(now().getTime() + 10 * 60_000)]);
  const spanish = signer.language === 'es';
  if (signer.identity_check === 'phone_code') {
    const called = await callWithCode(agency, signer, code);
    await record(agency.id, request.id, signer.id, 'code_sent', { to: called.to, by_phone: true, ...(called.simulated ? { simulated: true } : {}), ip });
    // Outside production nobody is really rung: the page says the code itself, so the step can be tried.
    return { sent_to: called.to, ...(called.simulated ? { simulated_code: code } : {}) };
  }
  const answer = await queueMessage(agency.id, signer, spanish ? `Su código de ${agency.name}` : `Your code from ${agency.name}`, spanish ? `Su código es ${code}. Vence en 10 minutos. No lo comparta con nadie.` : `Your code is ${code}. It expires in 10 minutes. Do not share it with anyone.`, 'sign_in_code', request.id, 'The signer asked for a code on the signing page',
    spanish ? mailIn('es', 'Su código', `Escriba este código para abrir el documento de ${agency.name}.`, { kind: 'code', code }, small('El código vence en 10 minutos. No lo comparta con nadie.')) : mailIn('en', 'Your code', `Enter this code to open your document from ${agency.name}.`, { kind: 'code', code }, small('The code expires in 10 minutes. Please don’t share it with anyone.')));
  if (!answer.sent) throw badRequest(spanish ? 'No podemos enviarle un código. Llame a la persona que le envió este enlace.' : 'We may not send you a code. Call the person who sent you this link.');
  await record(agency.id, request.id, signer.id, 'code_sent', { to: maskContact(signer), ip });
  return { sent_to: maskContact(signer) };
}

export async function publicIdentity(token: string, input: { date_of_birth?: string; phone_last4?: string; code?: string; password?: string; access_code?: string; state?: string }, ip: string) {
  const { signer, agency, request } = await openSession(token);
  // The try is counted before the answer is known: many guesses sent at the same moment are many tries.
  const [tried] = await query<{ identity_attempts: number }>(`update sig_signer set identity_attempts = identity_attempts + 1 where id = $1 and identity_attempts < $2 returning identity_attempts`, [signer.id, MAX_IDENTITY_ATTEMPTS]);
  if (!tried) throw badRequest(PROBLEM_TEXT.locked);
  let ok = false; let proof: string | null = null;
  if (signer.identity_check === 'access_code') ok = checkAccessCode(signer, String(input.access_code ?? ''));
  else if (signer.identity_check === 'sso' || signer.identity_check === 'id_check') ({ ok, words: proof } = await finishOutside(agency, signer, { state: input.state, code: input.code }));
  else if (signer.identity_check === 'dob_phone') {
    const [member] = await query<{ date_of_birth: string | null; phone: string | null; phone_alt: string | null }>(`select date_of_birth, phone, phone_alt from o_member where id = $1 and agency_id = $2`, [signer.member_id, agency.id]);
    const last4 = (value: string | null) => String(value ?? '').replace(/\D/g, '').slice(-4);
    const given = String(input.phone_last4 ?? '').replace(/\D/g, '');
    ok = Boolean(member?.date_of_birth) && String(input.date_of_birth ?? '').slice(0, 10) === String(member!.date_of_birth).slice(0, 10) && given.length === 4 && [last4(member!.phone), last4(member!.phone_alt)].includes(given);
  } else if (signer.identity_check === 'code' || signer.identity_check === 'phone_code') {
    const [row] = await query<{ code_hash: string; expires_at: Date; attempts: number }>(`select code_hash, expires_at, attempts from sig_code where signer_id = $1`, [signer.id]);
    ok = Boolean(row) && new Date(row!.expires_at).getTime() > now().getTime() && row!.attempts < 5 && row!.code_hash === hashCode(signer.id, String(input.code ?? '').replace(/\D/g, ''));
    if (row && !ok) await query(`update sig_code set attempts = attempts + 1 where signer_id = $1`, [signer.id]);
    if (ok) ok = (await query(`delete from sig_code where signer_id = $1 returning signer_id`, [signer.id])).length > 0;
  } else if (signer.identity_check === 'password') {
    // Opened from the member website: the signed-in person enters their password again for this document (FORM-202).
    const [account] = await queryAs<{ password: string | null }>('sign-in', `select password from account where user_id = $1 and password is not null limit 1`, [signer.stepup_user]);
    ok = Boolean(account?.password) && await verifyPassword({ hash: account!.password!, password: String(input.password ?? '') });
  } else ok = signer.identity_check === 'none';
  if (!ok) {
    await record(agency.id, request.id, signer.id, 'identity_failed', { method: signer.identity_check, ip });
    const left = MAX_IDENTITY_ATTEMPTS - tried.identity_attempts;
    throw badRequest(left > 0 ? `That does not match our records. You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : PROBLEM_TEXT.locked);
  }
  await query(`update sig_signer set identity_verified_at = $2, identity_attempts = 0, proof = $3 where id = $1`, [signer.id, now(), proof ? JSON.stringify({ words: proof }) : null]);
  await record(agency.id, request.id, signer.id, 'identity_passed', { how: signer.identity_check, ...(proof ? { proof } : {}), ip });
  return { ok: true };
}

/** The way to the outside service that confirms who the signer is. */
export async function publicIdentityStart(token: string) {
  const { signer, agency } = await openSession(token);
  if (signer.identity_check !== 'sso' && signer.identity_check !== 'id_check') throw badRequest('This request does not use an outside check.');
  return startOutside(agency, signer);
}

async function ready(token: string): Promise<Session> {
  const s = await openSession(token);
  if (s.signer.status === 'signed') throw badRequest('You already signed this document.');
  if (!identityFresh(s.signer)) throw new HttpError(401, 'identity_required', 'Please confirm who you are first.');
  return s;
}

/** The six things a person is told before agreeing to electronic records (fixed wording; an agency's counsel may replace it). */
export const CONSENT_TOPICS = ['paper', 'withdraw', 'scope', 'how_to_withdraw', 'paper_copy', 'equipment'] as const;

export async function publicConsent(token: string, agree: boolean, ip: string, userAgent: string, language?: string) {
  const { signer, request, agency } = await ready(token);
  if (!agree) throw badRequest('To sign on this screen you need to agree to use electronic records. If you prefer paper, tell the person who sent you this.');
  const shown = language === 'es' || (!language && signer.language === 'es') ? 'spanish' as const : 'english' as const;
  if (!signer.consent_at) {
    if (!signer.sample_at) throw badRequest(shown === 'spanish' ? 'Primero abra el documento de muestra.' : 'Open the sample record first, so we know you can read a document on this device.');
    const [member] = signer.kind === 'member' && request.member_id ? await query<{ first_name: string; last_name: string }>(`select first_name, last_name from o_member where id = $1 and agency_id = $2`, [request.member_id, agency.id]) : [];
    const terms = await agreementText(agency, member ?? {}, shown);
    await query(`update sig_signer set consent_at = $2 where id = $1`, [signer.id, now()]);
    await record(agency.id, request.id, signer.id, 'consented', { session: signer.visit_id ? 'video_visit' : signer.in_person_host ? 'staff_device' : 'own_link', ...(terms ? { template_id: terms.template_id, template_version: terms.version } : { topics_shown: [...CONSENT_TOPICS] }), language: shown, ...(signer.kind === 'staff' ? { every_document: true } : {}), ip, user_agent: userAgent.slice(0, 200) });
    // A member agrees once, for every document. Anyone else agrees for this request only.
    if (member) await recordAgreement(await systemCtx(agency.id, request.created_by), { memberId: request.member_id!, name: signer.name, language: shown, requestId: request.id, template: terms });
  }
  return { ok: true };
}

export async function publicExplain(token: string, _answer: string, ip: string) {
  const { signer, request, agency } = await ready(token);
  if (!signer.consent_at) throw badRequest('Agree to use electronic records first.');
  // Going on says the summary was shown to them.
  const shown = await query(`update sig_signer set explained_at = $2 where id = $1 and explained_at is null returning 1`, [signer.id, now()]);
  if (shown.length) await record(agency.id, request.id, signer.id, 'summary_read', { ip });
  return { ok: true };
}

/** The sender hears about it the way they chose in Settings. No member name and nothing from the document. */
export const tellSender = (request: RequestRow, title: string, body: string, kind = 'info') => notifyUsers(String(request.agency_id), [request.owner_id as string | null], { kind, title, body, link: `/documents/signing/${request.id}` });

/** The PDF to read. The first time, "opened" is added to the trail. */
export async function publicDocument(token: string, ip: string, userAgent: string): Promise<Buffer> {
  const { signer, request, agency } = await ready(token);
  if (!signer.consent_at) throw badRequest('Agree to use electronic records first.');
  const [doc] = await query<{ sha256: string }>(`select sha256 from o_document where id = $1 and agency_id = $2`, [request.document_id, agency.id]);
  if (!doc || doc.sha256 !== request.source_sha256) throw new HttpError(409, 'integrity', 'This document changed after it was sent, so it cannot be signed. Call the person who sent it.');
  const bytes = await readBlob(agency.id, doc.sha256);
  if (!signer.viewed_at) {
    await query(`update sig_signer set viewed_at = $2, status = case when status in ('waiting','sent') then 'viewed' else status end, ip = $3, user_agent = $4 where id = $1`, [signer.id, now(), ip, userAgent.slice(0, 300)]);
    await record(agency.id, request.id, signer.id, 'viewed', { ip, document_sha256: doc.sha256, ...(signer.sees ? { documents: signer.sees } : {}) });
    await refreshStatus(agency.id, request.id);
    await tellSender(request, 'Someone opened a document you sent', `Request ${request.number}`);
  }
  return onlyPages(bytes, await seenPages(agency.id, request, signer));
}

export interface SignInput {
  method: 'draw' | 'type' | 'upload' | 'tap' | 'saved' | 'approve' | 'seen';
  /** The staff member's password or PIN, for placing their saved signature. */
  secret?: string;
  meaning?: (typeof MEANINGS)[number];
  /** PNG image as a data URL (drawn or uploaded). */
  image?: string | null;
  /** The signer was asked and keeps a typed name that is not theirs. */
  other_name?: boolean;
  /** The name the signer typed themselves. */
  typed?: string | null; /** The handwriting they chose for it. */ style?: number | null;
  values?: Record<string, string>;
  /** What the signer drew in drawing boxes: PNG images as data URLs, by field. */
  drawings?: Record<string, string>;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** A signature picture sent as a data URL, checked to be a real PNG of a sensible size. */
export async function pngFrom(data: string | null | undefined, ask: string): Promise<Buffer> {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(data ?? ''));
  if (!match) throw badRequest(ask);
  const image = Buffer.from(match[1]!, 'base64');
  if (!image.subarray(0, 8).equals(PNG_MAGIC)) throw badRequest('That picture could not be read. Try again.');
  if (image.length < 300) throw badRequest(ask);
  if (image.length > 600_000) throw badRequest('That picture is too large. Use a smaller one, or draw your signature instead.');
  // A damaged picture would only be found when the pages are sealed, after everyone has signed.
  await sharp(image).stats().catch(() => { throw badRequest('That picture could not be read. Try again.'); });
  return image;
}

/** The signer signs. Everything here comes from the signer's own session; nothing is filled in for them. */
export async function publicSign(token: string, input: SignInput & { language?: string }, ip: string, userAgent: string) {
  const { signer, request, agency } = await ready(token);
  if (!signer.consent_at) throw badRequest('Agree to use electronic records first.');
  if (!signer.viewed_at) throw badRequest('Open and read the document before signing.');

  let image: Buffer | null = null;
  let typed: string | null = null;
  if (signer.role === 'copy') throw badRequest('You only receive a copy of this document.');
  if ((input.method === 'approve') !== (signer.role === 'approver')) throw badRequest(signer.role === 'approver' ? 'Approve the document, or decline it.' : 'Choose how you want to sign.');
  if ((input.method === 'seen') !== (signer.role === 'viewer')) throw badRequest(signer.role === 'viewer' ? 'Confirm that you read the document.' : 'Choose how you want to sign.');
  if (signer.kind === 'staff' && documentSettings(agency).require_meaning && !MEANINGS.includes(input.meaning!)) throw badRequest('Choose what your signature means: author, reviewer or approver.');
  if (input.method === 'type') {
    typed = String(input.typed ?? '').replace(/\s+/g, ' ').trim();
    if (typed.length < 2 || !/\p{L}/u.test(typed)) throw badRequest('Type your full name to sign.');
    if (typed.length > 120) throw badRequest('That name is too long.');
    if (otherName(typed, signer.name) && input.other_name !== true) throw new HttpError(409, 'other_name', `The name you typed is not “${signer.name}”.`);
  } else if (input.method === 'draw' || input.method === 'upload') {
    image = await pngFrom(input.image, input.method === 'draw' ? 'Draw your signature in the box.' : 'Choose a picture of your signature.');
  } else if (input.method === 'saved') {
    if (signer.kind !== 'staff' || !signer.user_id) throw badRequest('Only staff can use a saved signature. Members sign each time.');
    const [saved] = await queryAs<{ image: Buffer }>('sign-in', `select image from sig_staff_signature where user_id = $1`, [signer.user_id]);
    if (!saved) throw badRequest('You have no saved signature.');
    await checkIdentity(await systemCtx(agency.id, signer.user_id), String(input.secret ?? ''), `sign:${signer.id}`);
    image = saved.image;
  } else if (input.method !== 'tap' && input.method !== 'approve' && input.method !== 'seen') throw badRequest('Choose how you want to sign.');

  const all = await loadFields(agency.id, request.id);
  const fields = all.filter((f) => f.signer_id === signer.id);
  const attached = signer.attached ?? [];
  for (const want of signer.wants ?? []) if (want.required && !attached.some((a) => a.key === want.key)) throw badRequest(`Attach “${want.label}” before finishing.`);
  const at = now();
  const dateText = new Intl.DateTimeFormat('en-US', { timeZone: agency.timezone }).format(at);
  const given = { ...(input.values ?? {}) };
  for (const f of fields) if (f.type === 'attachment') given[f.id] = attached.find((a) => a.key === f.id)?.name ?? '';
  const drawn = await drawingsFrom(fields, input.drawings);
  for (const f of fields) if (f.type === 'drawing') given[f.id] = drawn.has(f.id) ? 'Drawing' : ''; else if (f.type === 'payment') given[f.id] = await paidWords(agency.id, f) ?? '';
  // Boxes on pages this signer cannot see are not theirs to answer.
  const seen = signer.sees ? await seenPages(agency.id, request, signer) : null;
  const values = fillFields(seen ? fields.filter((f) => seen.includes(f.page)) : fields, all.filter((f) => f.signer_id !== signer.id && f.value !== null), given, { dateText, signature: typed ?? (input.method === 'tap' ? `Agreed by ${signer.name}` : 'signature') });
  const host = signer.in_person_host ? (await query<{ name: string }>(`select name from "user" where id = $1`, [signer.in_person_host]))[0]?.name ?? 'a staff member' : null;
  const method = `${signer.visit_id ? 'visit_' : signer.in_person_host ? 'in_person_' : ''}${input.method}`;
  const captured = sha256Of(image ?? Buffer.from(typed ?? `${input.method}:${signer.id}:${request.source_sha256}`, 'utf8'));
  const basis = await basisFor(agency, request.member_id, signer, todayIn(agency.timezone), await loadSigners(agency.id, request.id));
  const picture = image && await keepFile(agency.id, image); const drawings = new Map<string, string>(); for (const [id, data] of drawn) drawings.set(id, await keepFile(agency.id, data));
  await transaction(async (q) => {
    // Only one signature is ever accepted for a signer, even if the page is submitted twice.
    const updated = await q(`update sig_signer set status = 'signed', signed_at = $2, method = $3, signature_image = $4, signature_text = $5, signature_sha256 = $6, ip = $7, user_agent = $8, meaning = $9, basis = $10, signature_style = $11 where id = $1 and status <> 'signed' returning id`,
      [signer.id, at, method, picture, typed, captured, ip, userAgent.slice(0, 300), signer.kind === 'staff' ? input.meaning ?? null : null, basis && JSON.stringify(basis), typed ? input.style ?? 1 : null]);
    if (!updated.length) throw badRequest('You already signed this document.');
    for (const [fieldId, value] of values) await q(`update sig_field set value = $2, filled_at = $3, image = $4 where id = $1`, [fieldId, value, at, value ? drawings.get(fieldId) ?? null : null]);
    await appendEvent(q, agency.id, { requestId: request.id, signerId: signer.id, kind: 'signed', body: { method, role: signer.role, ...(basis ? { consent_basis: basis.words } : {}), ...(input.meaning ? { meaning: input.meaning } : {}), language: input.language ?? signer.language, document_language: request.explanation?.language ?? null, captured_sha256: captured, ...(drawn.size ? { drawings_sha256: [...drawn.values()].map(sha256Of) } : {}), document_sha256: request.source_sha256, ip, host: signer.in_person_host, host_name: host, identity: signer.visit_id ? 'video_visit' : signer.in_person_host ? 'in_person' : signer.identity_check, ...(signer.visit_id ? { visit: signer.visit_id } : {}) }, at });
  });
  // A link used on a staff device stops working the moment the signer is done, so the device can be handed back safely.
  if (signer.in_person_host || signer.kind === 'staff') await query(`update sig_signer set token_hash = null where id = $1`, [signer.id]);
  await setRequestBasis(agency, request.id, request.member_id);
  const completed = await afterSignature(agency.id, request.id, signer.id);
  return { ok: true, completed, in_person: Boolean(signer.in_person_host), next: await nextInPacket(request, signer) };
}

// ---------- Several documents at once ----------

interface Packet { packet?: string; packet_position?: number }
const packetOpen = (agencyId: string, packet: string) => query<{ id: string }>(`select id from o_signature_request where agency_id = $1 and deleted_at is null and keys->>'packet' = $2 and status in ('sent','viewed','partly_signed') order by (keys->>'packet_position')::int`, [agencyId, packet]);
/** "Document 2 of 4" for documents sent together. */
async function packetPlace(request: RequestRow): Promise<{ position: number; of: number } | null> {
  const packet = (request.payload as Packet | null)?.packet;
  if (!packet) return null;
  const all = await query<{ id: string }>(`select id from o_signature_request where agency_id = $1 and deleted_at is null and keys->>'packet' = $2 and status <> 'voided' order by (keys->>'packet_position')::int`, [request.agency_id, packet]);
  return all.length > 1 ? { position: all.findIndex((r) => r.id === request.id) + 1, of: all.length } : null;
}
/** The same person's next document from the same packet: a new private link, given only to the session that just finished one. */
async function nextInPacket(request: RequestRow, signer: SignerRow): Promise<string | null> {
  const packet = (request.payload as Packet | null)?.packet;
  if (!packet || signer.kind === 'staff') return null;
  for (const { id } of await packetOpen(String(request.agency_id), packet)) {
    if (id === request.id) continue;
    const [other] = await query<RequestRow>(`select * from o_signature_request where id = $1`, [id]);
    const signers = await loadSigners(signer.agency_id, id); const active = activeSigners(turns(signers), other!.order_mode);
    const me = signers.find((s) => s.kind === signer.kind && s.member_id === signer.member_id && s.contact_id === signer.contact_id && s.name === signer.name && active.includes(s.id));
    if (!me || me.wants_paper_at) continue;
    const token = await issueToken(me, new Date(now().getTime() + (signer.in_person_host ? 30 * 60_000 : signer.visit_id ? VISIT_LINK_HOURS * 3600_000 : 24 * 3600_000)), signer.in_person_host, signer.visit_id);
    // Who they are was confirmed in this session. The new link carries that on; it does not skip the check for anyone else.
    if (signer.identity_check === me.identity_check) await query(`update sig_signer set identity_verified_at = $2 where id = $1`, [me.id, signer.identity_verified_at]);
    return token;
  }
  return null;
}

// ---------- Paper instead, or a call ----------

/** The signer asks for paper, or for someone to call. Staff get one task; reminders stop once paper is asked for. */
export async function publicAsk(token: string, ask: 'paper' | 'call' | 'screen', language: string | null, ip: string) {
  const { signer, request, agency } = await ready(token);
  if (ask === 'screen') { await backToScreen(agency, signer.id, ip); return { ok: true }; }
  const ctx = await systemCtx(agency.id, request.owner_id ? String(request.owner_id) : request.created_by);
  const first = ask === 'call' || !signer.wants_paper_at;
  if (ask === 'paper') await query(`update sig_signer set wants_paper_at = coalesce(wants_paper_at, $2) where id = $1`, [signer.id, now()]);
  if (first) await record(agency.id, request.id, signer.id, ask === 'paper' ? 'paper_requested' : 'call_requested', { language, ip });
  const manager = request.member_id ? (await query<{ care_manager_id: string | null }>(`select care_manager_id from o_member where id = $1 and agency_id = $2`, [request.member_id, agency.id]))[0]?.care_manager_id : null;
  await createTask(ctx, {
    subject: ask === 'paper' ? `Give a paper copy to sign: ${request.number}` : `Call the signer about ${request.number}`, type: ask === 'paper' ? 'signature_needed' : 'call', due_date: todayIn(agency.timezone), assignee_id: ((request as { sensitive_tags?: unknown }).sensitive_tags ? (request.owner_id as string | null) : null) ?? manager ?? (request.owner_id as string | null) ?? null,
    member_id: request.member_id, episode_id: request.episode_id, source: 'Signing page', source_key: `sign_${ask}:${request.id}`,
    description: `${signer.kind === 'member' ? 'The member' : signer.name} asked ${ask === 'paper' ? 'to sign on paper. Print the document, then record the paper signature on the request' : 'for a call before signing'}.${language === 'es' ? ' They are reading in Spanish.' : ''}`,
  });
  return { ok: true };
}

/** The signer changes their mind about paper and signs on a screen after all (PORT-118). Only for their own choice: not for
 *  someone who took back their agreement to electronic documents, whose link is stopped, or whose request is over. Callers
 *  check first that it is the signer asking. */
export async function backToScreen(agency: AgencyRow, signerId: string, ip: string): Promise<void> {
  const [signer] = await query<SignerRow>(`select * from sig_signer where id = $1 and agency_id = $2`, [signerId, agency.id]);
  const [request] = signer ? await query<RequestRow>(`select * from o_signature_request where id = $1 and agency_id = $2 and deleted_at is null`, [signer.request_id, agency.id]) : [];
  if (!signer || !request) throw notFound('Request');
  if (await paperOnly(agency, signer)) throw paperError();
  if (await stoppedWhy(agency, request, signer)) throw new SigningProblem('call', PROBLEM_TEXT.call);
  if (!['sent', 'viewed', 'partly_signed'].includes(request.status) || (request.expires_at && new Date(request.expires_at) <= now()) || ['signed', 'declined'].includes(signer.status)) throw conflict('This request is no longer waiting for your signature.');
  if (!signer.wants_paper_at) return;
  await query(`update sig_signer set wants_paper_at = null where id = $1`, [signer.id]);
  // One task covers every signer of the request who asked for paper, so it stays while another still waits for theirs.
  const others = await query(`select 1 from sig_signer where request_id = $1 and agency_id = $2 and wants_paper_at is not null and status <> 'signed' limit 1`, [request.id, agency.id]);
  if (!others.length) await closeTask(await systemCtx(agency.id, request.created_by), `sign_paper:${request.id}`);
  await record(agency.id, request.id, signer.id, 'screen_again', { ip });
}

export interface PaperInput { scan_id: string; signed_on: string; ticked?: string[] }
/** A paper signature, recorded with its scan. The boxes are copied from the paper by staff; the certificate says so. */
export async function recordPaper(ctx: Ctx, id: string, signerId: string, input: PaperInput) {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  const { request, signer } = await staffSigner(ctx, id, signerId);
  { const stopped = await stoppedWhy(ctx.agency, request, signer); if (stopped) throw badRequest(stopped); }
  if (input.signed_on > todayIn(ctx.agency.timezone)) throw fieldError('signed_on', 'Date signed cannot be in the future.');
  const scan = await getDocument(ctx, input.scan_id);
  if (request.member_id && scan.member_id !== request.member_id) throw fieldError('scan_id', 'This scan belongs to another member.');
  if (scan.id === request.document_id) throw fieldError('scan_id', 'Upload the scan of the signed paper, not the blank document.');
  const fields = (await loadFields(ctx.agency.id, id)).filter((f) => f.signer_id === signerId); const ticked = new Set(input.ticked ?? []);
  for (const choice of new Set(fields.flatMap((f) => (f.choice ? [f.choice] : [])))) if (fields.filter((f) => f.choice === choice && ticked.has(f.id)).length !== 1) throw fieldError('ticked', `Copy the answer marked on the paper for “${choice}”.`);
  const at = now(); const [y, m, d] = input.signed_on.split('-');
  const paper = { by: ctx.user.id, by_name: ctx.user.name, witness: '', recording_reference: null, note: null, signed_on: input.signed_on, scan_id: scan.id, scan_number: String(scan.number ?? '') };
  const basis = await basisFor(ctx.agency, request.member_id, signer, input.signed_on, await loadSigners(ctx.agency.id, id));
  await transaction(async (q) => {
    await q(`update sig_signer set status = 'signed', signed_at = $2, method = 'paper', verbal = $3, ip = $4, token_expires_at = greatest(token_expires_at, $5), basis = $6 where id = $1`, [signerId, at, JSON.stringify(paper), ctx.ip, new Date(at.getTime() + 30 * 86400_000), basis && JSON.stringify(basis)]);
    for (const f of fields) await q(`update sig_field set value = $2, filled_at = $3 where id = $1`, [f.id, f.type === 'date' ? `${m}/${d}/${y}` : f.type === 'signature' ? 'Signed on paper' : f.type === 'checkbox' && ticked.has(f.id) ? 'true' : null, at]);
    await appendEvent(q, ctx.agency.id, { requestId: id, signerId, kind: 'paper_recorded', body: { ...(basis ? { consent_basis: basis.words } : {}), by: ctx.user.id, by_name: ctx.user.name, signed_on: input.signed_on, scan_id: scan.id, scan_number: scan.number, scan_sha256: scan.sha256, ip: ctx.ip }, at });
  });
  await setKind(ctx.agency.id, scan.id, 'paper_signature');
  if (ownPart2(request)) await query(`update o_document set sensitive = true where id = $1 and agency_id = $2`, [scan.id, ctx.agency.id]);
  // The scan stays openable by whoever signed on paper and, in the member website, by the member (PORT-120).
  if (request.member_id) await query(`insert into portal_share (agency_id, member_id, kind, ref_id, shared_by, shared_by_name, shared_at) values ($1,$2,'document',$3,$4,$5,$6) on conflict (agency_id, member_id, kind, ref_id) do nothing`, [ctx.agency.id, request.member_id, scan.id, ctx.user.id, ctx.user.name, at]);
  await closeTask(ctx, `sign_paper:${id}`);
  await setRequestBasis(ctx.agency, id, request.member_id);
  await afterSignature(ctx.agency.id, id, signerId);
}

export async function publicDecline(token: string, reason: string, ip: string) {
  const { signer, request, agency } = await ready(token);
  if (!reason.trim()) throw badRequest('Tell us why you do not want to sign. It helps us fix what is wrong.');
  await query(`update sig_signer set status = 'declined', decline_reason = $2, ip = $3 where id = $1`, [signer.id, reason.trim().slice(0, 1000), ip]);
  await record(agency.id, request.id, signer.id, 'declined', { reason: reason.trim().slice(0, 1000), ip });
  const system = await systemCtx(agency.id, request.created_by);
  await updateRecord(system, 'signature_request', request.id, internal({ status: 'declined' }), { system: true });
  await query(`update o_document set signature_status = 'declined' where id = $1 and agency_id = $2`, [request.document_id, agency.id]);
  for (const listener of declinedListeners) { try { await listener(system, { ...request, status: 'declined' } as RequestRow, signer, reason.trim().slice(0, 1000)); } catch (error) { console.error('A step after declining failed', request.id, error); } }
  await tellSender(request, 'A signer declined to sign', 'Open the request to read their reason.', 'action');
  return { ok: true, next: await nextInPacket(request, signer) };
}

/** The signer's own copy of the finished document. */
export async function publicScan(token: string, ip: string): Promise<{ bytes: Buffer; name: string; mime: string }> {
  const s = await session(token);
  const scanId = s.signer.method === 'paper' ? s.signer.verbal?.scan_id : null;
  if (s.problem || s.signer.status !== 'signed' || !scanId) throw new SigningProblem(s.problem ?? 'not_found', PROBLEM_TEXT[s.problem ?? 'not_found']);
  const [doc] = await query<{ sha256: string; name: string; mime: string }>(`select sha256, name, mime from o_document where id = $1 and agency_id = $2 and deleted_at is null`, [scanId, s.agency.id]);
  if (!doc) throw new SigningProblem('not_found', PROBLEM_TEXT.not_found);
  await record(s.agency.id, s.request.id, s.signer.id, 'copy_downloaded', { ip, scan: true });
  return { bytes: await readBlob(s.agency.id, doc.sha256), name: doc.name, mime: doc.mime };
}

export async function publicSignedCopy(token: string, ip: string): Promise<{ bytes: Buffer; name: string }> {
  const s = await session(token);
  if (s.problem || (s.signer.status !== 'signed' && s.signer.role !== 'copy')) throw new SigningProblem(s.problem ?? 'not_found', PROBLEM_TEXT[s.problem ?? 'not_found']);
  if (s.request.status !== 'completed' || !s.request.signed_sha256) throw badRequest('The signed copy will be ready when everyone has signed.');
  const bytes = await readBlob(s.agency.id, s.request.signed_sha256);
  await record(s.agency.id, s.request.id, s.signer.id, 'copy_downloaded', { ip });
  return { bytes: s.signer.sees ? await onlyPages(bytes, pagesSeen(s.request.parts, s.signer.sees, (await pageSizes(bytes)).length)) : bytes, name: `${s.request.title.replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 80) || 'Signed document'} (signed).pdf` };
}

// ---------- After each signature ----------

async function refreshStatus(agencyId: string, requestId: string): Promise<RequestStatus> {
  const [request] = await query<{ status: RequestStatus }>(`select status from o_signature_request where id = $1 and agency_id = $2`, [requestId, agencyId]);
  const signers = await loadSigners(agencyId, requestId);
  const next = requestStatus(turns(signers), request!.status);
  // "Completed" is only ever set by complete(), together with the sealed copy.
  const status = next === 'completed' ? 'partly_signed' : next;
  await query(`update o_signature_request set status = case when status in ('sent','viewed','partly_signed') then $3 else status end, progress = $4, updated_at = $5 where id = $1 and agency_id = $2`, [requestId, agencyId, status, progressText(signers), now()]);
  return next;
}

export async function afterSignature(agencyId: string, requestId: string, signerId: string): Promise<boolean> {
  const signers = await loadSigners(agencyId, requestId);
  const [request] = await query<RequestRow>(`select * from o_signature_request where id = $1 and agency_id = $2`, [requestId, agencyId]);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]);
  const next = await refreshStatus(agencyId, requestId);
  if (next === 'completed') {
    // Everyone has signed. A seal service that does not answer keeps nobody waiting: the hourly run finishes the copy.
    try { await complete(agency!, request!); }
    catch (error) {
      if (!(error instanceof SealProblem || (error instanceof HttpError && ['service_not_approved', 'fictional', 'switched_off'].includes(error.code)))) throw error;
      console.error('A signed copy waits for its seal', requestId, error.message);
      const [told] = await query(`select 1 from sig_event where request_id = $1 and kind = 'seal_waiting' limit 1`, [requestId]);
      if (!told) { await record(agencyId, requestId, null, 'seal_waiting', { by_name: 'SupportSync' }); await tellSender(request!, 'Everyone has signed. The signed copy is waiting for its digital seal', `Request ${request!.number}. SupportSync tries again every hour.`); }
    }
    return true;
  }
  if (await openTurns(agency!, request!, signers)) return afterSignature(agencyId, requestId, signerId);
  const before = turns(signers).map((s) => (s.id === signerId ? { ...s, status: 'sent' as SignerStatus } : s));
  const fresh = new Set(newlyActive(before, turns(signers), request!.order_mode));
  for (const signer of signers) if (fresh.has(signer.id)) await notifySigner({ agency: agency! }, { ...request!, status: 'partly_signed' }, signer);
  await tellSender(request!, 'Someone signed a document you sent', `Request ${request!.number}`);
  return false;
}

/** Everyone has signed: draw the marks on the pages, add the certificate, keep the result unchangeable and file it with the member. */

async function complete(agency: AgencyRow, request: RequestRow): Promise<void> {
  const system = await systemCtx(agency.id, request.created_by);
  const [signers, fields, events] = await Promise.all([loadSigners(agency.id, request.id), loadFields(agency.id, request.id), requestEvents(query, agency.id, request.id)]);
  const source = await readBlob(agency.id, String(request.source_sha256));
  const tz = agency.timezone;
  const bySigner = new Map(signers.map((s) => [s.id, s]));
  const placed: SealField[] = fields.map((f): SealField => {
    const signer = bySigner.get(f.signer_id)!;
    if (signer.status === 'skipped') return { type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: null };
    const when = formatWhen(signer.signed_at, tz);
    if (f.type === 'signature') {
      const verbal = signer.method === 'verbal';
      if (signer.method === 'paper') return { type: 'signature', page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: 'Signed on paper', image: null, caption: `${signer.name} signed on paper on ${usDays(String(signer.verbal?.signed_on ?? ''))}. Scan ${signer.verbal?.scan_number}, recorded by ${signer.verbal?.by_name}` };
      return { type: 'signature', page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: verbal ? `Verbal consent, recorded by ${signer.verbal?.by_name ?? 'staff'}` : signer.signature_text ?? (signer.method?.endsWith('tap') ? `${signer.language === 'es' ? 'Aceptado por' : 'Agreed by'} ${signer.name}` : 'signed'), image: verbal ? null : signer.signature_image, style: verbal ? null : signer.signature_style ?? null,
        caption: verbal ? `Not a signature. ${signer.name} agreed by voice on ${when}. Witness: ${signer.verbal?.witness ?? ''}` : `Signed electronically by ${signer.name} on ${when}${signer.meaning ? ` as ${signer.meaning}` : ''}` };
    }
    return { type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: f.value, image: f.type === 'drawing' ? f.image ?? null : null };
  });
  const [creator] = await query<{ name: string }>(`select name from "user" where id = $1`, [request.created_by]);
  const completedAt = now();
  const relation = await relationWords(agency.id);
  // Only what happened: how the person got to the document, and what they then had to show.
  const checkPassed = (s: SignerRow) => (s.identity_check === 'password' ? `entered their password again${s.identity_verified_at ? ` on ${formatWhen(s.identity_verified_at, tz)}` : ''}` : s.identity_check === 'dob_phone' ? 'gave their date of birth and the last 4 digits of their phone'
    : s.identity_check === 'code' ? 'entered a one-time code sent to them' : s.identity_check === 'phone_code' ? 'entered a code given to them by phone call' : s.identity_check === 'access_code' ? 'entered the access code from the sender' : s.identity_check === 'sso' ? 'signed in with single sign-on' : s.identity_check === 'id_check' ? 'passed the identity check of an outside service' : null);
  const reached = (s: SignerRow) => (events.some((e) => e.signerId === s.id && e.kind === 'portal_opened') ? 'Signed in to the member website' : s.last_notified_at ? 'Private link sent to them' : 'Private link given to them by staff, not sent');
  const identityText = (s: SignerRow) => (s.method?.startsWith('visit_') ? 'Seen by staff during the video visit' : s.method === 'paper' ? 'Signed on paper; the scan is on file' : s.method === 'verbal' ? `Spoke with ${s.verbal?.by_name ?? 'staff'} by phone or in person` : s.in_person_host ? 'Signed in person on a staff device, with a staff member present' : s.kind === 'staff' ? 'Signed in to SupportSync with their own account'
    : [reached(s), checkPassed(s)].filter(Boolean).join(', then '));
  const names = new Map(signers.map((s) => [s.id, s.name]));
  const [sourceDoc] = await query<DocumentRow>(`select * from o_document where id = $1 and agency_id = $2`, [request.document_id, agency.id]);
  const template = request.template_id ? (await query<{ name: string }>(`select name from o_document_template where id = $1 and agency_id = $2`, [request.template_id, agency.id]))[0] : undefined;
  const drawn = await sealPdf(source, placed, {
    documentNumber: String(sourceDoc?.number ?? ''), template: request.template_id ? `${template?.name ?? 'Template'}, ID ${request.template_id}, version ${request.template_version ?? 1}` : null, templateHash: request.explanation?.template_body_sha256 ?? null, sealed: (await sealBy(agency.id)) ? SEAL_LABEL : null,
    agencyName: agency.name, requestNumber: request.number, title: request.title, documentHash: String(request.source_sha256), createdBy: creator?.name ?? 'Staff', createdAt: formatWhen(request.sent_at ?? request.created_at, tz), sent: signers.some((s) => s.last_notified_at), completedAt: formatWhen(completedAt, tz), timezone: tz,
    signers: signers.filter((s) => s.role !== 'copy').map((s) => ({
      // A Spanish-speaking member reads it in Spanish too.
      basis: !givesConsent(request.member_id, s) ? null : s.basis ? `${s.basis.words}${s.language === 'es' ? ` / ${s.basis.words_es}` : ''}` : `${NOT_RECORDED}${s.language === 'es' ? ` / ${NOT_RECORDED_ES}` : ''}`,
      name: s.name, role: `${s.role === 'signer' ? '' : `${ROLE_LABEL[s.role]}, `}${KIND_LABEL[s.kind] ?? s.kind}${s.relationship ? `, ${relation(s.relationship)}` : ''}`, status: s.status === 'skipped' ? 'Not needed' : s.role === 'editor' ? 'Edited' : s.method === 'verbal' ? 'Gave verbal consent' : s.role === 'approver' ? 'Approved' : s.role === 'viewer' ? 'Read' : 'Signed',
      meaning: s.meaning, attachments: (s.attached ?? []).map((a) => `${a.name} (SHA-256 ${a.sha256})`), signedAt: s.method === 'paper' ? String(s.verbal?.signed_on) : formatWhen(s.signed_at, tz), ip: s.method === 'paper' || s.method === 'verbal' ? null : s.ip, email: s.last_notified_at ? s.email : null,
      method: `${METHOD_LABEL[(s.method ?? '').replace(/^(in_person|visit)_/, '')] ?? s.method ?? ''}${s.method?.startsWith('visit_') ? ' (during a video visit)' : s.method?.startsWith('in_person_') ? ' (in person)' : ''}`, identity: identityText(s),
      note: s.method === 'verbal' ? `Recorded by ${s.verbal?.by_name ?? ''}. Witness: ${s.verbal?.witness ?? ''}.${s.verbal?.recording_reference ? ` Recording reference: ${s.verbal.recording_reference}.` : ''}` : s.method === 'paper' ? `Recorded by ${s.verbal?.by_name ?? ''}. Scan of the signed paper: ${s.verbal?.scan_number ?? ''}.` : typedOther(s) ? `The name typed, “${s.signature_text}”, is not the signer’s name. They were asked and kept it.` : null,
    })),
    events: events.map((e) => ({ at: formatWhen(e.at, tz), kind: eventLabel(e.kind), who: e.signerId ? names.get(e.signerId) ?? 'A signer' : String(e.body.by_name ?? 'SupportSync'), hash: e.hash })),
  });
  const pdf = await seal(drawn, agency.id);
  const kept = await keepBuffer(agency.id, pdf, 'application/pdf');
  const links = await query<{ object: string; record_id: string }>(`select object, record_id from doc_link where document_id = $1 and agency_id = $2`, [request.document_id, agency.id]);
  const signedDoc = await createDocument(system, {
    ...kept, name: `${request.title.replace(/\.pdf$/i, '')} (signed).pdf`, mime: 'application/pdf', folderId: sourceDoc?.folder_id ?? null, category: request.category ?? sourceDoc?.category ?? UNNAMED, kind: 'signed', source: 'esign',
    locked: true, lockReason: 'This signed copy is locked. It can’t be changed or deleted.', memberId: request.member_id ?? sourceDoc?.member_id ?? null, sensitive: Boolean(sourceDoc?.sensitive),
    links: links.map((l) => ({ object: l.object, recordId: l.record_id })), signatureStatus: 'completed', ownerId: request.owner_id, documentDate: todayIn(tz, completedAt),
    description: `Signed copy of ${request.number}, with its certificate of completion.`, ...(request.document_id ? { from: [String(request.document_id)] } : {}),
  });
  await transaction(async (q) => {
    await appendEvent(q, agency.id, { requestId: request.id, signerId: null, kind: 'completed', body: { by_name: 'SupportSync', signed_sha256: kept.sha256, signed_document_id: signedDoc.id, source_sha256: request.source_sha256 }, at: completedAt });
    await q(`update o_signature_request set status = 'completed', completed_at = $3, signed_sha256 = $4, signed_document_id = $5, progress = $6, updated_at = $3 where id = $1 and agency_id = $2`, [request.id, agency.id, completedAt, kept.sha256, signedDoc.id, progressText(signers)]);
    await q(`update o_document set signature_status = 'completed', superseded_by_id = $3 where id = $1 and agency_id = $2`, [request.document_id, agency.id, signedDoc.id]);
    // Links stay usable for 30 days so each signer can come back for their copy.
    await q(`update sig_signer set token_expires_at = $2 where request_id = $1 and token_hash is not null`, [request.id, new Date(completedAt.getTime() + 30 * 86400_000)]);
  });
  // Whoever asked for this signature hears that it is complete (for example the consent it records).
  for (const listener of completedListeners) {
    try { await listener(system, { ...request, status: 'completed', completed_at: completedAt, signed_sha256: kept.sha256, signed_document_id: signedDoc.id } as unknown as RequestRow); }
    catch (error) { console.error('A step after signing failed', request.id, error); if (request.owner_id) await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'warning',$3,$4,$5,$6)`, [agency.id, request.owner_id, 'A signed document could not be recorded automatically', error instanceof Error ? error.message.slice(0, 300) : 'Open the request and record it manually.', `/documents/signing/${request.id}`, now()]); }
  }
  await tellSender(request, 'A document you sent is fully signed', 'The signed copy is filed in Documents.');
  for (const signer of signers) {
    if (signer.kind === 'staff' || signer.role === 'in_person' || signer.in_person_host || signer.visit_id || (!signer.email && !signer.phone)) continue;
    const spanish = signer.language === 'es';
    const subject = wordingOf(agency, spanish, 'copy_subject'); const ready = wordingOf(agency, spanish, 'copy');
    if (signer.role === 'copy') {
      const url = signingUrl(await issueToken(signer, new Date(completedAt.getTime() + 30 * 86400_000)));
      await queueMessage(agency.id, signer, subject, spanish ? `${ready} Abra: ${url}\n\nEl enlace es solo para usted y dura 30 días.` : `${ready} Open: ${url}\n\nThe link is only for you and works for 30 days.`, 'signed_copy', request.id, undefined,
        spanish ? mailIn('es', 'Su copia firmada está lista', `Todos firmaron el documento de ${agency.name}. ${ready}`, button('Abrir su copia', url, true), small('Este enlace es solo para usted y funciona durante 30 días.')) : mailIn('en', 'Your signed copy is ready', `Everyone has signed the document from ${agency.name}. ${ready}`, button('Open your copy', url, true), small('This link is only for you and works for 30 days.')));
    } else if (signer.token_hash) await queueMessage(agency.id, signer, subject,
      spanish ? `${ready} Puede descargarla durante 30 días con el mismo enlace privado que usó para firmar.` : `${ready} You can download it for 30 days using the same private link you used to sign.`, 'signed_copy', request.id, undefined,
      spanish ? mailIn('es', 'Todos firmaron', `Gracias. Todos firmaron el documento de ${agency.name}. ${ready}`, 'Durante 30 días puede descargarla con el mismo enlace privado que usó para firmar.') : mailIn('en', 'Everyone has signed', `Thank you. Everyone has signed the document from ${agency.name}. ${ready}`, 'For the next 30 days, you can download it with the private link you used to sign.'));
  }
}

// ---------- The clock ----------

/** Marks overdue requests expired and sends the reminders that are due. Run hourly. */
export async function signatureSweep(): Promise<{ expired: number; reminded: number }> {
  const at = now();
  const overdue = await query<{ id: string; agency_id: string; document_id: string; owner_id: string | null; number: string }>(`select id, agency_id, document_id, owner_id, number from o_signature_request where deleted_at is null and status in ('sent','viewed','partly_signed') and expires_at is not null and expires_at <= $1`, [at]);
  for (const row of overdue) await inAgency(row.agency_id, async () => {
    await query(`update o_signature_request set status = 'expired', updated_at = $2 where id = $1`, [row.id, at]);
    // The links are kept, so that a signer who opens one is told it has expired (and not that it never worked). Nothing can be done with it.
    await query(`update o_document set signature_status = null where id = $1 and signature_status = 'out'`, [row.document_id]);
    await record(row.agency_id, row.id, null, 'expired', { by_name: 'SupportSync' });
    await notifyUsers(row.agency_id, [row.owner_id], { kind: 'action', title: 'A signature request expired', body: `Request ${row.number}. The signing deadline passed before everyone signed. Send a new request if it’s still needed.`, link: `/documents/signing/${row.id}` });
  });
  const soon = await query<{ id: string; agency_id: string; owner_id: string | null; number: string }>(`update o_signature_request set expiry_warned_at = $1 where deleted_at is null and status in ('sent','viewed','partly_signed') and expiry_warned_at is null and coalesce(expiry_warning_days, 0) > 0 and expires_at - make_interval(days => expiry_warning_days::int) <= $1::timestamptz returning id, agency_id, owner_id, number`, [at]);
  for (const row of soon) await inAgency(row.agency_id, async () => { await notifyUsers(row.agency_id, [row.owner_id], { kind: 'action', title: 'A signature request expires soon', body: `Request ${row.number}`, link: `/documents/signing/${row.id}` }); });
  const due = await query<RequestRow & { agency_id: string }>(
    `select * from o_signature_request where deleted_at is null and status in ('sent','viewed','partly_signed') and coalesce(remind_every_days, 0) > 0 and coalesce(last_reminded_at, sent_at) <= $1::timestamptz - make_interval(days => (case when last_reminded_at is null then coalesce(first_reminder_days, remind_every_days) else remind_every_days end)::int)`, [at]);
  let reminded = 0;
  for (const request of due) await inAgency(request.agency_id, async () => {
    // Several documents sent together are signed one after another, so only the first that is still open is mentioned.
    if (request.payload && (request.payload as Packet).packet && (await packetOpen(request.agency_id, (request.payload as Packet).packet!))[0]?.id !== request.id) return;
    const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [request.agency_id]);
    if (agency) reminded += (await sendReminders(agency, request, { by_name: 'SupportSync (automatic reminder)' })).count;
  });
  // Signed by everyone, but the seal could not be made then.
  const unsealed = await query<{ id: string; agency_id: string; signer_id: string }>(`select r.id, r.agency_id, (select s.id from sig_signer s where s.request_id = r.id order by s.signed_at desc nulls last limit 1) as signer_id from o_signature_request r
     where r.deleted_at is null and r.status in ('sent','viewed','partly_signed') and exists (select 1 from sig_event e where e.request_id = r.id and e.kind = 'seal_waiting')`);
  for (const row of unsealed) await inAgency(row.agency_id, async () => { await afterSignature(row.agency_id, row.id, row.signer_id).catch((e: unknown) => console.error('A signed copy still waits for its seal', row.id, e)); });
  await releaseWaiting(at);
  await anchorChains(at);
  return { expired: overdue.length, reminded };
}

/** Copies each agency's newest trail hash into the audit log and into write-once files outside the database once a day, so the trail can be checked against something outside itself (FORM-225). */
export async function anchorChains(at: Date = now()): Promise<number> {
  const rows = await query<{ agency_id: string; hash: string; events: string; timezone: string }>(`select distinct on (e.agency_id) e.agency_id, e.hash, count(*) over (partition by e.agency_id) as events, a.timezone from sig_event e join agency a on a.id = e.agency_id order by e.agency_id, e.id desc`);
  let made = 0;
  for (const row of rows) await inAgency(row.agency_id, async () => {
    const fresh = await query(`insert into sig_anchor (agency_id, day, hash, events, at) values ($1,$2,$3,$4,$5) on conflict do nothing returning 1`, [row.agency_id, todayIn(row.timezone, at), row.hash, Number(row.events), at]);
    if (!fresh.length) return;
    made++;
    await audit({ agencyId: row.agency_id, userName: 'SupportSync', action: 'update', object: 'signature_request', summary: `Signing trail anchor: ${row.events} events, newest hash ${row.hash}` });
    await keepAnchor({ agencyId: row.agency_id, day: todayIn(row.timezone, at), hash: row.hash, events: Number(row.events), at: at.toISOString() });
    await query(`update sig_anchor set kept = true where agency_id = $1 and day = $2`, [row.agency_id, todayIn(row.timezone, at)]);
  });
  return made;
}
