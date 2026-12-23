// The letters about a member's records: what each must say by law, and how one reaches the person who asked.
// Law: 45 CFR 164.524(b) to (d) (access), 164.526(b) to (d) (amendment) and 164.528 (accounting); Health and Safety Code 123115. Address and phone of the
// Office for Civil Rights: hhs.gov, "Contact the Office for Civil Rights", read on 2026-12-23. Every draft is checked and sent by a person.
import type { Ctx } from '../../lib/context.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import { longDay, phoneText } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { area, date, pick } from '../../objects/helpers.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { internal } from '../documents/internal.js';
import { addressLines, memberReach } from '../members/contact-use.js';
import { sendToPerson } from '../messaging/send.js';
import { safeContactProblem } from '../programs/safe-contact.js';
import { logEvent } from '../portal/service.js';
import { fileLetter, personName, type Ask } from './flow.js';
import { officerFor } from './settings.js';

export const CIVIL_RIGHTS = 'U.S. Department of Health and Human Services, Office for Civil Rights, 200 Independence Avenue SW, Room 509F, HHH Building, Washington, DC 20201, (800) 368-1019, TDD (800) 537-7697';

/** "Pat Lee, Privacy Officer, (805) 555-0100". An agency without a phone number on its profile leaves a gap that must be filled before the letter goes. */
export async function rightsContact(ctx: Ctx): Promise<string> {
  const name = await personName(await officerFor(ctx.agency.id));
  return [name, 'Privacy Officer', ctx.agency.phone ? phoneText(ctx.agency.phone) : '[Phone number]'].filter(Boolean).join(', ');
}
export const complaintText = (contact: string, agency: string) =>
  `If you have questions or want to file a complaint with us, contact ${contact}, ${agency}. You can also file a complaint with the ${CIVIL_RIGHTS}. We will not treat you differently because you file a complaint.`;

// ---------- Grounds for withholding ----------
export interface Ground { /** In the letter, in plain words. */ letter: string; law: string; /** The person may ask for a review by another licensed professional, 45 CFR 164.524(a)(4). */ review: boolean }
/** The grounds of 45 CFR 164.524(a)(1) to (3) and Health and Safety Code 123115(a)(2). A person chooses one; the product does not judge whether it holds. The wider ground of
 *  123115(b), a risk of harmful consequences short of danger, is not offered: the federal rule gives the member more access, and the rule that gives more access applies (45 CFR 160.202, 160.203). */
export const GROUNDS: Record<string, Ground> = {
  psychotherapy_notes: { letter: 'They are psychotherapy notes, which the law keeps separate from the rest of the record.', law: '45 CFR 164.524(a)(1)(i)', review: false },
  legal_proceeding: { letter: 'They were put together for a legal case or proceeding.', law: '45 CFR 164.524(a)(1)(ii)', review: false },
  confidential_source: { letter: 'Someone who is not a health care provider gave us the information and we promised to keep the source confidential. The records would show who it was.', law: '45 CFR 164.524(a)(2)(v)', review: false },
  danger: { letter: 'A licensed health care professional decided that seeing them is reasonably likely to put someone’s life or physical safety in danger.', law: '45 CFR 164.524(a)(3)(i)', review: true },
  other_person: { letter: 'They name another person, and a licensed health care professional decided that seeing them is reasonably likely to cause that person substantial harm.', law: '45 CFR 164.524(a)(3)(ii)', review: true },
  representative_harm: { letter: 'A licensed health care professional decided that giving them to a representative is reasonably likely to cause someone substantial harm.', law: '45 CFR 164.524(a)(3)(iii)', review: true },
  minor_harm: { letter: 'We decided that giving them to a representative would harm the minor’s safety or well-being, or our work with the minor.', law: 'Health and Safety Code 123115(a)(2)', review: true },
  minor_self: { letter: 'You are under 18. For these records the law asks a parent, guardian or other representative to make the request.', law: 'Health and Safety Code 123110(a)', review: false },
  other_law: { letter: '[The reason, in plain words.]', law: '', review: false },
};
/** Why a whole request is refused, for a requester who is not the member. */
export const REFUSALS: Record<string, string> = {
  no_authority: 'We have nothing on file that lets us give you this person’s records. Send us a signed release, or the paper that shows your authority.',
  not_covered: 'The signed release does not cover the records you asked for.',
  not_ours: 'We do not have the records you asked for. [Who has them, if we know.]',
  other: '[The reason, in plain words.]',
};
export async function refusalDraft(ctx: Ctx, r: RecordRow, name: string, why: string): Promise<string> {
  return `Dear ${name},\n\nWe received your records request ${String(r.number)} on ${longDay(r.received_on)}. We cannot complete it.\n\n${REFUSALS[why]}\n\n## Questions and complaints\n${complaintText(await rightsContact(ctx), ctx.agency.name)}`;
}
export const FOR_REPRESENTATIVE = ['representative_harm', 'minor_harm'];

const opening = (name: string, r: RecordRow) => `Dear ${name},\n\nWe received your records request ${String(r.number)} on ${longDay(r.received_on)}.`;
/** The written denial of part of a request, 45 CFR 164.524(d)(2): the basis, the review rights when there are any, and how to complain. */
export async function denialDraft(ctx: Ctx, r: RecordRow, name: string, grounds: string[], o: { /** Mental health records are among them. */ mental?: boolean; /** Nothing at all can be given. */ all?: boolean } = {}): Promise<string> {
  const known = [...new Set(grounds)].map((g) => GROUNDS[g] ?? GROUNDS.other_law!); const review = known.some((g) => g.review);
  return [
    `${opening(name, r)} ${o.all ? 'We cannot give you the records you asked for.' : 'We are giving you the records you asked for, except some that we did not include.'}`,
    `## ${o.all ? 'Why' : 'Why some records are not included'}\n${known.map((g) => `- ${g.letter}`).join('\n')}`,
    review ? `## You can ask for a review\nAnother licensed health care professional, who did not take part in this decision, will look at the records and decide again. We will tell you the decision in writing. To ask for a review, call or write to us${r.portal_account_id ? ', or ask on the member website' : ''}.` : '',
    o.mental && grounds.includes('danger') && r.requester === 'member' ? '## You can name a professional\nYou can also ask us to show or send these mental health records to a licensed physician, psychologist, marriage and family therapist, clinical social worker or professional clinical counselor that you name.' : '',
    `## Questions and complaints\n${complaintText(await rightsContact(ctx), ctx.agency.name)}`,
  ].filter(Boolean).join('\n\n');
}
/** The written result of a second review, 45 CFR 164.524(d)(4). */
export async function reviewDraft(ctx: Ctx, r: RecordRow, name: string): Promise<string> {
  const released = r.second_decision === 'released';
  return [
    `Dear ${name},\n\nYou asked for a review of the records we did not include in your request ${String(r.number)}. Another licensed health care professional, who did not take part in the first decision, looked at them.`,
    released ? 'The decision is to give you the records. We are preparing them now.' : 'The decision is the same: we cannot give you these records.\n\n[The reason, in plain words.]',
    `## Questions and complaints\n${complaintText(await rightsContact(ctx), ctx.agency.name)}`,
  ].join('\n\n');
}
/** The written statement of a delay, 45 CFR 164.526(b)(2)(ii) and 164.528(c)(1)(ii): the reason and the new date. */
export async function extensionDraft(ctx: Ctx, r: RecordRow, name: string, days: number): Promise<string> {
  return `Dear ${name},\n\nYou asked us on ${longDay(r.received_on)} for ${r.kind === 'accounting' ? 'a list of the times we shared your health information' : 'a correction of your records'} (${String(r.number)}). We need more time.\n\n[The reason for the delay.]\n\nYou will have our answer by ${longDay(addDays(String(r.outer_due_on).slice(0, 10), days))}.\n\nIf you have questions, contact ${await rightsContact(ctx)}, ${ctx.agency.name}.`;
}

// ---------- Sending a letter ----------
export interface LetterSent { title: string; document_id: string; sent_on: string; delivery: string; by_name: string; at: string; /** Kept for a grievance letter that is read on the member website. */ body?: string }
/** A records request names who asked. A grievance goes to the member, or to the person outside who filed it. */
const toMember = (r: RecordRow) => (r.requester === undefined ? Boolean(r.member_id) : r.requester === 'member');
/** What each step with a letter asks for: the letter, how it goes and when. */
export async function letterAsks(ctx: Ctx, r: RecordRow, label: string, draft: string, help?: string | null): Promise<Ask[]> {
  const reach = r.member_id ? memberReach(await getRecord(ctx, 'member', String(r.member_id), { system: true }), 'mail') : null;
  const mail = !toMember(r) || !reach ? '' : reach.address ? `Mail goes to ${addressLines(reach.address).join(', ')}.` : `For mail: ${reach.addressWhy ?? 'No mailing address on file.'}`;
  return [
    { ...area('letter', label, { required: true, help: help ?? undefined }), initial: draft, rows: 16 },
    { ...pick('letter_delivery', 'Delivery method', 'records_delivery', { required: true, help: mail || undefined }), choices: [...(toMember(r) ? ['member_app'] : []), 'mail', 'secure_email', 'fax', 'pickup', 'other'], initial: r.portal_account_id && toMember(r) ? 'member_app' : undefined },
    { ...date('letter_on', 'Date sent', { required: true, max: 0 }), initial: agencyToday(ctx) },
  ];
}
/** May something about this request go to the member this way? The safe contact check comes first for a member of a domestic violence group. */
export async function deliveryProblem(ctx: Ctx, r: RecordRow, delivery: string, address?: string | null): Promise<string | null> {
  if (delivery === 'member_app') {
    if (!toMember(r)) return 'Only the member can get records in the member website.';
    const [account] = await query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and kind = 'member' and status = 'active'`, [ctx.agency.id, r.member_id]);
    return account ? null : 'This member has no member website account. Choose another delivery method.';
  }
  return toMember(r) && ['mail', 'fax', 'secure_email'].includes(delivery) ? safeContactProblem(ctx.agency.id, String(r.member_id), agencyToday(ctx), address) : null;
}
/** Files the letter, puts it on the member website when that is how it goes, and returns the line for the request. */
export async function sendLetter(ctx: Ctx, object: 'records_request' | 'grievance', r: RecordRow, title: string, v: Record<string, unknown>): Promise<{ letters: LetterSent[]; id: string }> {
  const body = String(v.letter);
  const delivery = String(v.letter_delivery); const reach = r.member_id ? memberReach(await getRecord(ctx, 'member', String(r.member_id), { system: true }), 'mail') : null; const at = reach?.address;
  const address = (v.letter_to as string | null | undefined) || (at ? addressLines(at).join(', ') : null);
  const problem = await deliveryProblem(ctx, r, delivery, delivery === 'mail' ? address : null); if (problem) throw badRequest(problem);
  if (delivery === 'mail' && toMember(r) && !address) throw badRequest(reach?.addressWhy ?? 'There is no mailing address on file.');
  const id = await fileLetter(ctx, object, r, title, body);
  // A grievance stays out of the shared documents, which a helper may read: the member reads the letter with the grievance itself.
  if (delivery === 'member_app') await (object === 'records_request' ? onWebsite(ctx, r, id) : tellReady(ctx, object, r, id));
  return { id, letters: [...((r.letters as LetterSent[] | null) ?? []), { title, document_id: id, sent_on: String(v.letter_on), delivery, by_name: ctx.user.name, at: now().toISOString(), ...(object === 'grievance' && delivery === 'member_app' ? { body } : {}) }] };
}
/** Shows a document to the member after sign-in, and sends a notice with fixed words that says only that something is ready. */
export async function onWebsite(ctx: Ctx, r: RecordRow, documentId: string): Promise<void> {
  await updateRecord(ctx, 'document', documentId, internal({ member_id: r.member_id }), { system: true, reason: `Released for ${String(r.number)}` });
  await query(`insert into portal_share (agency_id, member_id, kind, ref_id, shared_by, shared_by_name, shared_at) select $1,$2,'document',$3,$4,$5,$6 where not exists (select 1 from portal_share where agency_id = $1 and member_id = $2 and kind = 'document' and ref_id = $3)`, [ctx.agency.id, r.member_id, documentId, ctx.user.id, ctx.user.name, now()]);
  await logEvent({ agencyId: ctx.agency.id, memberId: String(r.member_id), actorKind: 'staff', actorName: ctx.user.name, action: 'records_released', detail: { request: r.id } });
  await tellReady(ctx, 'records_request', r, documentId);
}
/** Every sending rule is checked there; a member who gets no messages still finds it on the website. The list of
 *  messages is read by care staff, so a grievance is not named there. */
async function tellReady(ctx: Ctx, object: string, r: RecordRow, documentId: string): Promise<void> {
  await sendToPerson({ agencyId: ctx.agency.id, to: { memberId: String(r.member_id) }, channel: 'either', use: 'records_ready', userId: ctx.user.id, key: `records_ready:${documentId}`, page: { item: `/documents/${documentId}`, section: '/documents' }, ...(object === 'records_request' ? { about: { object, id: r.id } } : {}) });
}
