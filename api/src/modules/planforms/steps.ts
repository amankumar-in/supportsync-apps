// What happens around a plan's form completed on the screen: who signed it, the record of every send, the plan's answer, a move to a newer edition, records that disagree, and
// documents the plan asks for. A form worked by hand (hand.ts) has the same steps in the same fields, so a case reads both alike.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyDay, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { getDocument } from '../documents/files.js';
import { sendOutside } from '../documents/sharing.js';
import type { Subject } from './facts.js';
import { answerSuggestion, bringInAssessment, assignBlanks, load, view, type Entries } from './forms.js';
import { boxName, inWords } from './names.js';
import { internal } from './internal.js';
import { formDef } from './maps.js';
import { readBack, type Values } from './pdf.js';
import { practice, routeOf, type Via } from './routes-register.js';

const key = (id: unknown) => `plan_form:${String(id)}:step`; const save = (ctx: Ctx, id: string, set: Record<string, unknown>, reason?: string) => updateRecord(ctx, 'plan_form', id, internal(set), { system: true, reason });
const caseOf = (r: RecordRow) => ({ member_id: (r.member_id as string | null) ?? null, episode_id: (r.episode_id as string | null) ?? null });

/** Who signed the copy that comes back, with the day. Without a name and a day it is not a signed copy. */
export function whoSigns(ctx: Ctx, electronic: { name: string | null; at: Date | null } | null, given: { name?: string | null; credential?: string | null; on?: string | null }, staff = false): { name: string; credential: string | null; at: string } {
  // An assessment is signed by a credentialed staff member (PROG-075).
  if (staff && !given.credential?.trim()) throw fieldError('signerCredential', 'Credential is required.');
  if (electronic?.name && electronic.at) return { name: electronic.name, credential: given.credential?.trim() || null, at: new Date(electronic.at).toISOString() }; const name = given.name?.trim(); if (!name) throw fieldError('signerName', 'Signed by is required.'); if (!given.on) throw fieldError('signedOn', 'Date signed is required.'); if (given.on > agencyToday(ctx)) throw fieldError('signedOn', 'The date signed cannot be in the future.');
  if (!given.credential?.trim()) throw fieldError('signerCredential', 'Credential or relationship is required.');
  return { name, credential: given.credential.trim(), at: given.on === agencyToday(ctx) ? now().toISOString() : `${given.on}T20:00:00.000Z` };
}
/** Reads every value back out of a copy that was made. A difference is put on record, by box and never by value, and the copy is not given out. */
export async function readBackProblem(ctx: Ctx, r: RecordRow, values: Values, bytes: Uint8Array): Promise<string | null> {
  const back = await readBack(bytes); const kinds = [[values.text, back.text], [values.checks, back.checks]] as const; const wrong = kinds.flatMap(([a, b]) => Object.keys({ ...a, ...b }).filter((k) => (a[k] ?? '') !== (b[k] ?? ''))); if (!wrong.length || !Object.keys({ ...back.text, ...back.checks }).length) return null;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'security', object: 'plan_form', recordId: String(r.id), recordLabel: String(r.number), summary: 'A copy didn’t match the screen and wasn’t released', changes: { boxes: { from: null, to: wrong.slice(0, 20) } }, ip: ctx.ip, userAgent: ctx.userAgent });
  return 'The PDF copy didn’t match the screen, so it wasn’t released. Nothing changed.';
}

// ---------- Sending ----------

const LEDGER: Record<Via, string> = { portal: 'portal', secure_email: 'secure_email', fax: 'fax', mail: 'mail', phone: 'other', in_person: 'hand' };
const wayWords: Record<Via, string> = { portal: 'the provider portal', secure_email: 'secure email', fax: 'fax', mail: 'mail', phone: 'phone', in_person: 'hand' };
/** Puts the send on the one list of everything that left the agency. The list refuses the same file to the same place twice, and a file the plan rejected. */
export async function ledger(ctx: Ctx, r: RecordRow, s: Pick<Subject, 'payer'>, i: { via: Via; reference?: string | null; at: Date; proofId?: string | null; portalUser?: string | null; categories?: DisclosureCategory[]; part2Notice?: boolean }): Promise<void> {
  i = { ...i, portalUser: i.portalUser ?? (i.via === 'portal' ? ctx.user.name : null) }; const payer = s.payer; const plan = String(payer?.name ?? 'the plan'); const route = payer ? await routeOf(ctx, String(payer.id)) : null; const other = r.route_exception as { via?: string; by_name?: string } | null;
  if (!practice(ctx)) {
    if (!route) throw conflict(`No approved way to send forms to ${plan}. In Billing setup > Routes > Plan forms, record the plan’s confirmation and get it approved.`);
    if (route.via !== i.via && other?.via !== i.via) throw conflict(`Forms go to ${plan} by ${wayWords[route.via]}. To use another way, a supervisor must approve it with a reason.`);
    if (i.via === 'portal' && route.users.length && !(i.portalUser && route.users.includes(i.portalUser))) throw fieldError('portalUser', 'Choose who uploaded it. Only registered portal users use the plan’s portal.');
  }
  if (i.proofId) await getDocument(ctx, i.proofId, { viaRecord: true }); if (!r.final_document_id) throw conflict('The final copy is missing.');
  // Whoever may record that a plan's form was sent may log its disclosure with it: the one is not possible without the other.
  const acting: Ctx = { ...ctx, can: (p) => ['disclosure.create', 'document_send.create'].includes(p) || ctx.can(p) };
  await sendOutside(acting, { documentId: String(r.final_document_id), recipient: plan, detail: route?.via === i.via ? route.destination : null, route: LEDGER[i.via], purpose: 'care_coordination', categories: [...new Set<DisclosureCategory>(['general_medical', ...(i.categories ?? [])])], part2Notice: i.part2Notice, sentAt: i.at, note: `${String(r.number)}. Sent by staff${i.portalUser ? `: ${i.portalUser}` : ''}, not by SupportSync.` });
}
const sendOf = async (ctx: Ctx, r: RecordRow) => (await query<{ id: string }>(`select id from o_document_send where agency_id = $1 and document_id = $2 and deleted_at is null order by sent_at desc limit 1`, [ctx.agency.id, r.final_document_id ?? null]))[0]?.id ?? null;
/** One open task says what comes next with the plan, and moves with it. A plan whose times nobody knows is asked once. */
export async function afterSend(ctx: Ctx, r: RecordRow, s: Subject, due: string | null): Promise<void> {
  await closeTask(ctx, key(r.id)); await createTask(ctx, { subject: `Record the plan’s receipt of ${String(r.form_title)}`, due_date: due, ...caseOf(r), type: 'follow_up', source: 'Plan form', source_key: key(r.id) });
  if (!due && s.payer) await createTask(ctx, { subject: `Ask ${String(s.payer.name)} how soon it confirms a form`, description: 'Record the number of days and the source on the payer, under Rules.', type: 'follow_up', source: 'Plan form', source_key: `payer:${String(s.payer.id)}:form_days` });
}
/** The plan's receipt or answer, on the list of what left the agency. */
export async function ledgerAnswer(ctx: Ctx, r: RecordRow, a: { step: 'receipt' | 'accepted' | 'rejected'; reference?: string | null; note?: string | null }): Promise<void> { const send = await sendOf(ctx, r); if (send) await updateRecord(ctx, 'document_send', send, { status: a.step === 'receipt' ? 'acknowledged' : a.step, ack_reference: a.reference || 'Recorded on the form', ...(a.step === 'rejected' ? { outcome_reason: a.note } : {}) }, { system: true }); }
export async function afterAnswer(ctx: Ctx, r: RecordRow, a: { step: 'receipt' | 'accepted' | 'rejected'; reference?: string | null; due?: string | null; note?: string | null } | null): Promise<void> {
  await closeTask(ctx, key(r.id)); if (!a) return; const title = String(r.form_title); await ledgerAnswer(ctx, r, a);
  if (a.step === 'receipt') await createTask(ctx, { subject: `Record the plan’s answer to ${title}`, due_date: a.due ?? null, ...caseOf(r), type: 'follow_up', source: 'Plan form', source_key: key(r.id) }); if (a.step === 'rejected') await createTask(ctx, { subject: `Correct ${title} and send it again`, ...caseOf(r), priority: 'high', type: 'follow_up', source: 'Plan form', source_key: key(r.id) });
}

const formId = z.uuid('Form is required.').describe('The plan form.');
/** The plan's answer to a form that was sent. The closing of a case records it here too, so that staff enter it once. */
export async function answerForm(ctx: Ctx, i: { form_id: string; answer: 'accepted' | 'rejected'; on: string; reference?: string | null; rejection_reason?: string | null; note?: string | null }): Promise<void> {
  const { record: r } = await load(ctx, i.form_id); if (r.answer) throw conflict('The plan’s answer is already recorded.'); if (r.status !== 'acknowledged' && r.status !== 'sent') throw conflict('Record that the form was sent first.'); if (i.on < (agencyDay(ctx, r.sent_at) ?? i.on)) throw fieldError('on', 'The answer cannot be before the form was sent.'); if (i.on > agencyToday(ctx)) throw fieldError('on', 'The date cannot be in the future.'); if (i.answer === 'rejected' && !i.note) throw fieldError('note', 'The plan’s reason is required.');
  const received = r.acknowledged_at ? {} : { acknowledged_at: now().toISOString(), acknowledged_by: ctx.user.id, ack_reference: i.reference || 'Came with the plan’s answer' };
  await save(ctx, i.form_id, { ...received, answer: i.answer, answered_on: i.on, answered_by: ctx.user.id, answer_reference: i.reference || null, answer_note: i.note || null, rejection_reason: i.answer === 'rejected' ? i.rejection_reason || null : null, status: i.answer === 'rejected' ? 'rejected' : 'acknowledged' }, i.answer === 'rejected' ? 'Rejected by the plan' : 'Accepted by the plan'); await afterAnswer(ctx, r, { step: i.answer, reference: i.reference, note: i.note });
}
defineAction({
  name: 'record_plan_form_answer', title: 'Record the plan’s answer to a form', effect: 'final', permission: ['plan_form.send'], description: 'Records whether the health plan accepted or rejected a form that was completed on the screen and sent. The answer is final; after a rejection a correction is a new version.',
  input: z.object({ form_id: formId, answer: z.enum(['accepted', 'rejected'], 'Plan’s answer is required.').describe('What the plan decided.'), on: z.iso.date('Date is required.').describe('The day of the answer.'), reference: z.string().trim().max(200).nullish().describe('The plan’s reference.'), rejection_reason: z.string().max(60).nullish().describe('For a rejection: the kind of reason, a value of the list plan_form_rejection.'), note: z.string().trim().max(2000).nullish().describe('The plan’s reason, for a rejection.') }),
  run: async (ctx, i) => {
    await answerForm(ctx, i); return view(ctx, i.form_id);
  },
});
defineAction({
  name: 'record_billing_readiness', title: 'Record billing readiness of an assessment', effect: 'change', permission: ['billing.submit'], description: 'Billing staff record whether an assessment on a plan’s form is ready to bill, and what is missing when it is not. It is its own status: the clinical approval and the plan’s answer do not set it, and it sets neither.',
  input: z.object({ form_id: formId, status: z.enum(['ready', 'not_ready'], 'Billing readiness is required.').describe('Ready to bill or not.'), note: z.string().trim().max(1000).nullish().describe('What is missing, when it is not ready.') }),
  run: async (ctx, i) => {
    const { record: r } = await load(ctx, i.form_id); if (r.form_kind !== 'assessment') throw conflict('Billing readiness is recorded for assessments only.'); if (['superseded', 'cancelled'].includes(String(r.status))) throw conflict('This version is no longer in use.'); if (i.status === 'not_ready' && !i.note) throw fieldError('note', 'Missing information is required.');
    await save(ctx, i.form_id, { billing_status: i.status, billing_by: ctx.user.id, billing_at: now().toISOString(), billing_note: i.note || null }, i.status === 'ready' ? 'Ready to bill' : `Not ready to bill: ${i.note}`); return view(ctx, i.form_id);
  },
});
defineAction({
  name: 'approve_plan_form_other_way', title: 'Approve another way to send a form', effect: 'change', permission: ['plan_form.reroute'], description: 'A supervisor lets one form go to the plan another way than the approved one, such as fax while the portal is down, with the reason.',
  input: z.object({ form_id: formId, via: z.enum(['portal', 'secure_email', 'fax', 'mail', 'phone', 'in_person'], 'Way is required.').describe('The way it may go.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why.') }),
  run: async (ctx, i) => { const { record: r } = await load(ctx, i.form_id); if (r.status !== 'finalized') throw conflict('Only a final form that was not sent yet needs this.'); await save(ctx, i.form_id, { route_exception: { via: i.via, reason: i.reason, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString() } }, `Another way approved: ${i.reason}`); return view(ctx, i.form_id); },
});

// ---------- Records that disagree ----------

const FACT: Record<string, { label: string; member: string; referral: string }> = { 'member.cin': { label: 'Medi-Cal ID', member: 'cin', referral: 'person_cin' }, 'member.dob': { label: 'Date of birth', member: 'date_of_birth', referral: 'person_dob' } };
defineAction({
  name: 'resolve_plan_form_conflict', title: 'Decide between two records', effect: 'change', permission: ['notes.cosign'], description: 'When the member’s record and the referral disagree about a fact on a plan form, a supervisor says which is right and why. The other record is corrected under their name and keeps its history.',
  input: z.object({ form_id: formId, fact: z.enum(['member.cin', 'member.dob']).describe('What they disagree about.'), keep: z.enum(['member', 'referral'], 'Choose which record is right.').describe('Whose value is right.'), basis: z.string().trim().min(3, 'Basis is required.').max(500).describe('How this is known, such as the ID card seen.') }),
  run: async (ctx, i) => {
    const { subject: s, record: r } = await load(ctx, i.form_id); if (!s.member || !s.referral) throw conflict('Only one record is on this case.'); const f = FACT[i.fact]!; const [from, to, record, field] = i.keep === 'member' ? [s.member[f.member], s.referral[f.referral], 'referral', f.referral] as const : [s.referral[f.referral], s.member[f.member], 'member', f.member] as const;
    // An ID decides coverage and authorizations. Only the plan or the state can say that it is the member's.
    if (i.fact === 'member.cin' && i.keep === 'referral') throw conflict('The Medi-Cal ID on the member’s record is changed only after an eligibility check with the other ID. Run that check, and then correct the member’s record.');
    await updateRecord(ctx, record, String(record === 'referral' ? s.referral.id : s.member.id), { [field]: from instanceof Date ? from.toISOString().slice(0, 10) : from }, { reason: `${f.label}: decided on ${String(r.number)}. ${i.basis}` });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'plan_form.conflict', object: 'plan_form', recordId: i.form_id, recordLabel: String(r.number), summary: `${f.label}: ${i.keep === 'member' ? 'member’s record' : 'referral'} is correct. ${i.basis}`, changes: { replaced: { from: createHash('sha256').update(String(to)).digest('hex').slice(0, 12), to: record } }, ip: ctx.ip, userAgent: ctx.userAgent }); return view(ctx, i.form_id);
  },
});

defineAction({
  name: 'answer_plan_form_suggestion', title: 'Use or dismiss a suggestion on a form', effect: 'change', permission: ['plan_form.edit'], description: 'Takes over what another record says, or what the assistant or the member’s signed assessment offers for a box, or sets it aside. A phone number goes into the member’s record under the person’s name and the form follows it.',
  input: z.object({ form_id: formId, suggestion: z.string().min(1, 'Suggestion is required.').max(300).describe('The suggestion’s id from the form.'), use: z.boolean().describe('Whether it is taken over.'), also: z.array(z.string().min(1).max(300)).max(60).optional().describe('More offers from the assessment about the same question, answered the same way.') }), run: (ctx, i) => answerSuggestion(ctx, i.form_id, i.suggestion, i.use, i.also),
});
defineAction({
  name: 'fill_plan_form_from_assessment', title: 'Fill in a plan’s assessment form from the signed assessment', effect: 'draft', permission: ['plan_form.edit', 'form_response.view'], description: 'Copies the answers of the member’s own signed assessment into the boxes of the health plan’s assessment form that ask the same. What staff entered on the form stays. What the app worked out or drafted is offered beside its box for a person to confirm, and what is still open is listed. After the assessment changed, the same step brings the boxes that nobody touched up to date.',
  input: z.object({ form_id: formId }), run: (ctx, i) => bringInAssessment(ctx, i.form_id),
});
defineAction({
  name: 'assign_plan_form_blanks', title: 'Assign what is missing on a form', effect: 'change', permission: ['plan_form.edit'], description: 'Makes one task for each group of people who can complete the missing boxes of a plan form: the care team, eligibility, intake or an administrator. Each task names its boxes and closes when they are complete.',
  input: z.object({ form_id: formId, assignee_id: z.string().max(80).nullish().describe('Who gets the tasks. Without it, the care manager of the case, and an administrator for the agency’s own details.') }), run: (ctx, i) => assignBlanks(ctx, i.form_id, i.assignee_id ? Object.fromEntries(['care_team', 'eligibility', 'intake', 'administrator'].map((k) => [k, i.assignee_id])) : {}),
});

// ---------- A newer edition ----------

defineAction({
  name: 'move_plan_form_to_new_edition', title: 'Move a draft to the plan’s new edition', effect: 'draft', permission: ['plan_form.edit'], description: 'Puts a draft on the edition the plan uses now. Answers stay where the box and its printed words are the same; the others are listed to be entered again.', input: z.object({ form_id: formId }),
  run: async (ctx, i) => {
    const { record: r, form: old } = await load(ctx, i.form_id); if (r.status !== 'draft') throw conflict('Only a draft can be moved to the new edition. Correct a final copy instead.'); if (r.review_status === 'pending') throw conflict('This form is with its reviewer.'); const next = formDef(String(r.form_set), old.id); if (!next || (next.sha256 === old.sha256 && (next.mapId ?? null) === (old.mapId ?? null))) throw conflict('This draft already uses the current edition.');
    const same = new Set(next.controls.filter((c) => old.controls.some((o) => o.name === c.name && (o.on ?? '') === (c.on ?? '') && o.type === c.type && o.label === c.label && (o.labelRight ?? '') === (c.labelRight ?? '') && o.fill === c.fill)).map((c) => (c.on ? `${c.name}|${c.on}` : c.name))); const e = { text: {}, checks: {}, attested: {}, ...((r.entries ?? {}) as Partial<Entries>) } as Entries; const kept: Entries = { text: {}, checks: {}, attested: {} }; const again: string[] = [];
    const words = (name: string) => { const c = old.controls.find((x) => x.name === name); return c ? inWords({ label: boxName(c), asks: c.asks }) || `page ${c.page}` : name; };
    for (const [k, v] of Object.entries(e.text)) if (same.has(k)) kept.text[k] = v; else again.push(words(k)); for (const [k, v] of Object.entries(e.checks)) if (same.has(`${k}|${v}`)) { kept.checks[k] = v; if (e.attested[k]) kept.attested[k] = e.attested[k]!; } else again.push(words(k));
    await save(ctx, i.form_id, { entries: kept, blank_sha256: next.sha256, form_map_id: next.mapId ?? null, form_map_version: next.mapVersion ?? 1, form_number: next.number || null, form_title: next.title, review_status: null, reviewed_by: null, reviewed_at: null }, `Moved to the plan’s new edition${again.length ? `; re-enter ${again.length}` : ''}`); return { form: await view(ctx, i.form_id), again };
  },
});
