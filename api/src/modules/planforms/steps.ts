// What happens around a plan's form completed on the screen: who signed it, the record of every send, the plan's answer, a move to a newer edition, records that disagree, and
// documents the plan asks for. A form worked by hand (hand.ts) has the same steps in the same fields, so a case reads both alike.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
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
import { load, view, type Entries } from './forms.js';
import { internal } from './internal.js';
import { formDef } from './maps.js';
import { readBack, type Values } from './pdf.js';
import { practice, routeOf, type Via } from './routes-register.js';

const key = (id: unknown) => `plan_form:${String(id)}:step`; const save = (ctx: Ctx, id: string, set: Record<string, unknown>, reason?: string) => updateRecord(ctx, 'plan_form', id, internal(set), { system: true, reason });
const caseOf = (r: RecordRow) => ({ member_id: (r.member_id as string | null) ?? null, episode_id: (r.episode_id as string | null) ?? null });

/** Who signed the copy that comes back, with the day. Without a name and a day it is not a signed copy. */
export function whoSigns(ctx: Ctx, electronic: { name: string | null; at: Date | null } | null, given: { name?: string | null; credential?: string | null; on?: string | null }): { name: string; credential: string | null; at: string } {
  if (electronic?.name && electronic.at) return { name: electronic.name, credential: null, at: new Date(electronic.at).toISOString() }; const name = given.name?.trim(); if (!name) throw fieldError('signerName', 'Signed by is required.'); if (!given.on) throw fieldError('signedOn', 'Date signed is required.'); if (given.on > agencyToday(ctx)) throw fieldError('signedOn', 'The date signed cannot be in the future.');
  return { name, credential: given.credential?.trim() || null, at: given.on === agencyToday(ctx) ? now().toISOString() : `${given.on}T20:00:00.000Z` };
}
/** Reads every value back out of a copy that was made. A difference is put on record, by box and never by value, and the copy is not given out. */
export async function readBackProblem(ctx: Ctx, r: RecordRow, values: Values, bytes: Uint8Array): Promise<string | null> {
  const back = await readBack(bytes); const kinds = [[values.text, back.text], [values.checks, back.checks]] as const; const wrong = kinds.flatMap(([a, b]) => Object.keys({ ...a, ...b }).filter((k) => (a[k] ?? '') !== (b[k] ?? ''))); if (!wrong.length || !Object.keys({ ...back.text, ...back.checks }).length) return null;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'security', object: 'plan_form', recordId: String(r.id), recordLabel: String(r.number), summary: 'A copy did not read back the same and was not given out', changes: { boxes: { from: null, to: wrong.slice(0, 20) } }, ip: ctx.ip, userAgent: ctx.userAgent });
  return 'The copy did not read back the same as the screen, so it was not given out. Nothing was changed.';
}

// ---------- Sending ----------

const LEDGER: Record<Via, string> = { portal: 'portal', secure_email: 'secure_email', fax: 'fax', mail: 'mail', phone: 'other', in_person: 'hand' };
const wayWords: Record<Via, string> = { portal: 'the provider portal', secure_email: 'secure email', fax: 'fax', mail: 'mail', phone: 'phone', in_person: 'hand' };
/** Puts the send on the one list of everything that left the agency. The list refuses the same file to the same place twice, and a file the plan rejected. */
export async function ledger(ctx: Ctx, r: RecordRow, s: Pick<Subject, 'payer'>, i: { via: Via; reference?: string | null; at: Date; proofId?: string | null; portalUser?: string | null; categories?: DisclosureCategory[] }): Promise<void> {
  i = { ...i, portalUser: i.portalUser ?? (i.via === 'portal' ? ctx.user.name : null) }; const payer = s.payer; const plan = String(payer?.name ?? 'the plan'); const route = payer ? await routeOf(ctx, String(payer.id)) : null; const other = r.route_exception as { via?: string; by_name?: string } | null;
  if (!practice(ctx)) {
    if (!route) throw conflict(`No way of sending forms to ${plan} is approved. Billing setup, Routes, Plan forms: record the plan’s confirmation and have it approved.`);
    if (route.via !== i.via && other?.via !== i.via) throw conflict(`Forms go to ${plan} by ${wayWords[route.via]}. A supervisor approves another way first, with the reason.`);
    if (i.via === 'portal' && route.users.length && !(i.portalUser && route.users.includes(i.portalUser))) throw fieldError('portalUser', 'Choose who uploaded it. Only the people on the register use the plan’s portal.');
  }
  if (i.proofId) await getDocument(ctx, i.proofId, { viaRecord: true }); if (!r.final_document_id) throw conflict('The final copy is missing.');
  // Whoever may record that a plan's form was sent may log its disclosure with it: the one is not possible without the other.
  const acting: Ctx = { ...ctx, can: (p) => ['disclosure.create', 'document_send.create'].includes(p) || ctx.can(p) };
  await sendOutside(acting, { documentId: String(r.final_document_id), recipient: plan, detail: route?.via === i.via ? route.destination : null, route: LEDGER[i.via], purpose: 'care_coordination', categories: [...new Set<DisclosureCategory>(['general_medical', ...(i.categories ?? [])])], sentAt: i.at, note: `${String(r.number)}. Sent by a person${i.portalUser ? `: ${i.portalUser}` : ''}. SupportSync did not send it.` });
}
const sendOf = async (ctx: Ctx, r: RecordRow) => (await query<{ id: string }>(`select id from o_document_send where agency_id = $1 and document_id = $2 and deleted_at is null order by sent_at desc limit 1`, [ctx.agency.id, r.final_document_id ?? null]))[0]?.id ?? null;
/** One open task says what comes next with the plan, and moves with it. A plan whose times nobody knows is asked once. */
export async function afterSend(ctx: Ctx, r: RecordRow, s: Subject, due: string | null): Promise<void> {
  await closeTask(ctx, key(r.id)); await createTask(ctx, { subject: `Record the plan’s receipt of ${String(r.form_title)}`, due_date: due, ...caseOf(r), type: 'follow_up', source: 'Plan form', source_key: key(r.id) });
  if (!due && s.payer) await createTask(ctx, { subject: `Ask ${String(s.payer.name)} how soon it confirms a form`, description: 'Record the days and where it is written on the payer, under Rules.', type: 'follow_up', source: 'Plan form', source_key: `payer:${String(s.payer.id)}:form_days` });
}
/** The plan's receipt or answer, on the list of what left the agency. */
export async function ledgerAnswer(ctx: Ctx, r: RecordRow, a: { step: 'receipt' | 'accepted' | 'rejected'; reference?: string | null; note?: string | null }): Promise<void> { const send = await sendOf(ctx, r); if (send) await updateRecord(ctx, 'document_send', send, { status: a.step === 'receipt' ? 'acknowledged' : a.step, ack_reference: a.reference || 'Recorded on the form', ...(a.step === 'rejected' ? { outcome_reason: a.note } : {}) }, { system: true }); }
export async function afterAnswer(ctx: Ctx, r: RecordRow, a: { step: 'receipt' | 'accepted' | 'rejected'; reference?: string | null; due?: string | null; note?: string | null } | null): Promise<void> {
  await closeTask(ctx, key(r.id)); if (!a) return; const title = String(r.form_title); await ledgerAnswer(ctx, r, a);
  if (a.step === 'receipt') await createTask(ctx, { subject: `Record the plan’s answer to ${title}`, due_date: a.due ?? null, ...caseOf(r), type: 'follow_up', source: 'Plan form', source_key: key(r.id) }); if (a.step === 'rejected') await createTask(ctx, { subject: `Correct ${title} and send it again`, ...caseOf(r), priority: 'high', type: 'follow_up', source: 'Plan form', source_key: key(r.id) });
}

const formId = z.uuid('Form is required.').describe('The plan form.');
defineAction({
  name: 'record_plan_form_answer', title: 'Record the plan’s answer to a form', effect: 'final', permission: ['plan_form.finalize'], description: 'Records whether the health plan accepted or rejected a form that was completed on the screen and sent. The answer is final; after a rejection a correction is a new version.',
  input: z.object({ form_id: formId, answer: z.enum(['accepted', 'rejected'], 'Plan’s answer is required.').describe('What the plan decided.'), on: z.iso.date('Date is required.').describe('The day of the answer.'), reference: z.string().trim().max(200).nullish().describe('The plan’s reference.'), note: z.string().trim().max(2000).nullish().describe('The plan’s reason, for a rejection.') }),
  run: async (ctx, i) => {
    const { record: r } = await load(ctx, i.form_id); if (r.answer) throw conflict('The plan’s answer is already recorded.'); if (r.status !== 'acknowledged') throw conflict('Record the plan’s receipt first. An answer needs a form the plan has.'); if (i.on > agencyToday(ctx)) throw fieldError('on', 'The date cannot be in the future.'); if (i.answer === 'rejected' && !i.note) throw fieldError('note', 'The plan’s reason is required.');
    await save(ctx, i.form_id, { answer: i.answer, answered_on: i.on, answer_reference: i.reference || null, answer_note: i.note || null, status: i.answer === 'rejected' ? 'rejected' : 'acknowledged' }, i.answer === 'rejected' ? 'Rejected by the plan' : 'Accepted by the plan'); await afterAnswer(ctx, r, { step: i.answer, reference: i.reference, note: i.note }); return view(ctx, i.form_id);
  },
});
defineAction({
  name: 'approve_plan_form_other_way', title: 'Approve another way to send a form', effect: 'change', permission: ['notes.cosign'], description: 'A supervisor lets one form go to the plan another way than the approved one, such as fax while the portal is down, with the reason.',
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
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'plan_form.conflict', object: 'plan_form', recordId: i.form_id, recordLabel: String(r.number), summary: `${f.label}: the ${i.keep === 'member' ? 'member’s record' : 'referral'} is right. ${i.basis}`, changes: { replaced: { from: createHash('sha256').update(String(to)).digest('hex').slice(0, 12), to: record } }, ip: ctx.ip, userAgent: ctx.userAgent }); return view(ctx, i.form_id);
  },
});

// ---------- A newer edition ----------

defineAction({
  name: 'move_plan_form_to_new_edition', title: 'Move a draft to the plan’s new edition', effect: 'draft', permission: ['plan_form.edit'], description: 'Puts a draft on the edition the plan uses now. Answers stay where the box and its printed words are the same; the others are listed to be entered again.', input: z.object({ form_id: formId }),
  run: async (ctx, i) => {
    const { record: r, form: old } = await load(ctx, i.form_id); if (r.status !== 'draft') throw conflict('Only a draft can move. A final copy keeps its edition: correct it instead.'); if (r.review_status === 'pending') throw conflict('This form is with its reviewer.'); const next = formDef(String(r.form_set), old.id); if (!next || (next.sha256 === old.sha256 && (next.mapId ?? null) === (old.mapId ?? null))) throw conflict('This draft is on the current edition.');
    const same = new Set(next.controls.filter((c) => old.controls.some((o) => o.name === c.name && (o.on ?? '') === (c.on ?? '') && o.type === c.type && o.label === c.label && (o.labelRight ?? '') === (c.labelRight ?? '') && o.fill === c.fill)).map((c) => (c.on ? `${c.name}|${c.on}` : c.name))); const e = { text: {}, checks: {}, attested: {}, ...((r.entries ?? {}) as Partial<Entries>) } as Entries; const kept: Entries = { text: {}, checks: {}, attested: {} }; const again: string[] = [];
    const words = (name: string) => { const c = old.controls.find((x) => x.name === name); return c ? (c.type === 'check' ? c.labelRight || c.label : c.label).replace(/[*:]+/g, '').trim() || `page ${c.page}` : name; };
    for (const [k, v] of Object.entries(e.text)) if (same.has(k)) kept.text[k] = v; else again.push(words(k)); for (const [k, v] of Object.entries(e.checks)) if (same.has(`${k}|${v}`)) { kept.checks[k] = v; if (e.attested[k]) kept.attested[k] = e.attested[k]!; } else again.push(words(k));
    await save(ctx, i.form_id, { entries: kept, blank_sha256: next.sha256, form_map_id: next.mapId ?? null, form_map_version: next.mapVersion ?? 1, form_number: next.number || null, form_title: next.title, review_status: null, reviewed_by: null, reviewed_at: null }, `Moved to the plan’s new edition${again.length ? `; ${again.length} to enter again` : ''}`); return { form: await view(ctx, i.form_id), again };
  },
});

// ---------- Documents the plan asks for ----------

defineAction({
  name: 'record_plan_document_request', title: 'Record a plan’s request for documents', effect: 'change', permission: ['plan_form.edit'], description: 'When a health plan asks for more documents about a form or a case: links the uploaded request to it and makes a task with what to send and by when.',
  input: z.object({ form_id: z.uuid().nullish().describe('The form it is about.'), episode_id: z.uuid().nullish().describe('Or the case it is about.'), document_id: z.uuid('Plan’s request is required.').describe('The uploaded request.'), asked: z.string().trim().min(3, 'What the plan asks for is required.').max(2000).describe('Each document it asks for, one on a line.'), due_on: z.iso.date().nullish().describe('The date the plan gave, if any.') }),
  run: async (ctx, i) => {
    const r = i.form_id ? (await load(ctx, i.form_id)).record : null; const episode = i.episode_id ?? (r?.episode_id as string | null) ?? null; if (!r && !episode) throw badRequest('Choose the form or the case it is about.'); if (episode) await getRecord(ctx, 'episode', episode); const d = await getDocument(ctx, i.document_id, { viaRecord: true }); const member = (r?.member_id as string | null) ?? (episode ? (await getRecord(ctx, 'episode', episode)).member_id as string | null : null);
    if (d.member_id && member && d.member_id !== member) throw forbidden('That document belongs to another member.'); const task = await createTask(ctx, { subject: r ? `Send the plan what it asks for about ${String(r.form_title)}` : 'Send the plan the documents it asks for', description: `${i.asked.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => `- ${x}`).join('\n')}\n\nThe request is filed as “${d.name}”.`, due_date: i.due_on ?? null, member_id: member, episode_id: episode, priority: 'high', type: 'follow_up', source: 'Plan request', source_key: `plan_request:${d.id}` });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'plan_form.request', object: r ? 'plan_form' : 'episode', recordId: String(r?.id ?? episode), recordLabel: r ? String(r.number) : null, summary: `The plan asked for documents${i.due_on ? `, due ${i.due_on}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent } as Parameters<typeof audit>[0]); return { task_id: task.id };
  },
});
