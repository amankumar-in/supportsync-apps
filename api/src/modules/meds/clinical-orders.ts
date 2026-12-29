// Lab, imaging, equipment and service orders, followed until a licensed person has reviewed the result.
// Precedent: athenaOne (an order stays open until its result is signed), Epic Results In Basket (abnormal and critical first).
// Nothing is sent to a lab from here: electronic ordering is not connected, so staff print the requisition and record how it went.
import { sendToPerson } from '../messaging/send.js';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden , logFailure } from '../../lib/errors.js';
import { getRecord, listRecords, picklistOptions } from '../../platform/engine.js';
import { askAbout } from '../../platform/on-file.js';
import { readableDay } from '../workforce/logic.js';
import type { RecordRow } from '../../platform/types.js';
import { area, bool, date, datetime, pick, text, user } from '../../objects/helpers.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { takeStep, type Step } from '../compliance/flow.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { resolveCoverage } from '../billing/lines.js';
import { credentialGate } from '../workforce/checks.js';
import { memberReach } from '../members/contact-use.js';
import { day, iso } from './med-orders.js';
import { fold, pens } from './record.js';
import { nextOrderDate, releaseFor, type MedSettings } from './rules.js';
import { mayDo, medSettings } from './settings.js';
import { rgb } from 'pdf-lib';
import { letterheadOf } from '../setup/brand.js';

export const ORDER = 'clinical_order';
export type OrderStep = Step<MedSettings>;
export const orderPath = (id: string) => `/orders/${id}`;
export interface Item { item_id?: string | null; name: string; code?: string | null; loinc_code?: string | null; unit?: string | null; reference_range?: string | null; specimen?: string | null }
export interface OrderInput {
  member_id: string; episode_id?: string | null; type: string; priority: string; items: Item[]; diagnosis_ids: string[]; reason?: string | null; fasting: boolean; instructions?: string | null; answers?: Array<{ question: string; answer: string }>;
  organization_id?: string | null; performer_name?: string | null; ordered_by?: string | null; ordering_name?: string | null; ordered_on: string; responsible_id: string; due_on?: string | null; collect_here: boolean;
  repeat_every?: number | null; repeat_unit?: 'week' | 'month' | null; repeat_until?: string | null; document_id?: string | null; monitoring_id?: string | null; sensitive?: boolean; notes?: string | null;
}
const WAITING = ['ordered', 'collected', 'in_process', 'partial']; const RESULTS = ['lab', 'imaging', 'point_of_care'];
/** People who work orders forward. Entering and following an order is staff work; signing and reviewing is a prescriber's. */
export const worksOrders = (ctx: Ctx) => ctx.can('clinical_order.edit');
export const reviews = (ctx: Ctx) => ctx.can('orders.sign');
const task = (ctx: Ctx, r: RecordRow, step: string, subject: string, who: unknown, due: string | null, priority = 'normal') => (who ? createTask(ctx, { subject: subject, lines: [['Order', String(r.number)]], member_id: String(r.member_id), episode_id: (r.episode_id as string | null) ?? null, assignee_id: String(who), due_date: due, priority, source: 'Orders', source_key: `${ORDER}:${r.id}:${step}` }) : null);

/** An order that has no final result yet and names one of these tests or items: the person who orders sees it and says why they order again. */
export async function askAboutOpenOrder(ctx: Ctx, memberId: string, names: string[]) {
  if (!ctx.can('clinical_order.create') || !ctx.can('clinical_order.view')) return undefined;
  const { records } = await listRecords(ctx, ORDER, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['unsigned', ...WAITING] }], sort: [{ field: 'ordered_on', dir: 'desc' }], page: 1, pageSize: 200 });
  const wanted = new Set(names.map((n) => n.trim().toLowerCase()));
  return askAbout(ctx, ORDER, records.flatMap((o) => { const same = ((o.items as Item[] | null) ?? []).filter((i) => wanted.has(i.name.trim().toLowerCase())).map((i) => i.name); return same.length ? [{ id: o.id, text: `${same.join(', ')} is already ordered (${readableDay(day(o.ordered_on)!)}).` }] : []; }), 'Ordered again while the same test was still open');
}

export async function createOrder(ctx: Ctx, input: OrderInput): Promise<RecordRow> {
  if (!ctx.can('clinical_order.create')) throw forbidden('Your role does not allow you to enter orders.');
  const s = await medSettings(ctx.agency.id); const member = await getRecord(ctx, 'member', input.member_id); const today = agencyToday(ctx); const { diagnosis_ids, ...rest } = input;
  if (!input.items.length) throw badRequest('Choose at least one test or item.');
  if (input.ordered_on > today) throw badRequest('Order date cannot be in the future.');
  if (input.ordered_by && !(await mayDo(ctx.agency.id, input.ordered_by, 'orders.sign'))) throw badRequest('Ordering provider: choose a person whose role can sign orders.');
  if (!input.ordered_by && !input.ordering_name?.trim()) throw badRequest('Ordering provider is required.');
  if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, input.responsible_id])).length) throw badRequest('Responsible staff: choose a staff member.');
  if (input.repeat_every && !input.repeat_unit) throw badRequest('Choose weeks or months for the standing order.');
  if (input.repeat_every && !input.repeat_until) throw badRequest('Repeat until is required for a standing order.');
  if (input.repeat_until && input.repeat_until <= input.ordered_on) throw badRequest('Repeat until must be after the order date.');
  const catalog = await query<{ id: string; name: string; questions: string | null; due_days: string | null; fasting: boolean | null }>(`select id, name, questions, due_days, fasting from o_order_item where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, input.items.flatMap((i) => (i.item_id ? [i.item_id] : []))]);
  for (const q of catalog.flatMap((c) => (c.questions ?? '').split('\n').map((x) => x.trim()).filter(Boolean))) if (!input.answers?.find((a) => a.question === q)?.answer.trim()) throw badRequest(`Answer the question: ${q}`);
  const diagnoses = diagnosis_ids.length ? await query<{ id: string; code: string | null; description: string }>(`select id, code, description from o_diagnosis where agency_id = $1 and member_id = $2 and id = any($3::uuid[]) and deleted_at is null`, [ctx.agency.id, member.id, diagnosis_ids]) : [];
  if (diagnoses.length !== new Set(diagnosis_ids).size) throw badRequest('Choose diagnoses from this member’s chart.');
  const days = catalog.map((c) => Number(c.due_days ?? 0)).filter((n) => n > 0); const due = input.due_on ?? addDays(input.ordered_on, days.length ? Math.max(...days) : s.overdue_days);
  const name = input.ordered_by ? (await query<{ name: string }>(`select name from "user" where id = $1`, [input.ordered_by]))[0]!.name : input.ordering_name!.trim();
  const made = await sysCreate(ctx, ORDER, { ...rest, fasting: input.fasting || catalog.some((c) => c.fasting === true), summary: input.items.map((i) => i.name).join(', ').slice(0, 480), diagnoses, ordering_name: name, due_on: due, status: input.ordered_by ? 'unsigned' : 'ordered', next_on: input.repeat_every ? nextOrderDate(input.ordered_on, input.repeat_every, input.repeat_unit!) : null, steps: [], sensitive: input.sensitive === true || member.is_minor_consent === true });
  if (made.status === 'unsigned' && made.ordered_by !== ctx.user.id) { await task(ctx, made, 'sign', 'Sign the order', made.ordered_by, today, input.priority === 'routine' ? 'high' : 'urgent'); await notify(ctx, String(made.ordered_by), 'An order needs your signature', 'Open it to read and sign.', orderPath(made.id)); }
  return made;
}

/** The person who reviews the result: the provider on staff who ordered it, else the reviewer named in settings. */
const reviewerOf = (r: RecordRow, s: MedSettings) => (r.ordered_by as string | null) ?? s.results_reviewer_id;

export const orderSteps: OrderStep[] = [
  {
    key: 'sign', label: 'Sign order', primary: true, open: (r, ctx) => r.status === 'unsigned' && r.ordered_by === ctx.user.id && ctx.can('orders.sign'),
    run: async (ctx, r) => {
      const gate = await credentialGate(ctx.agency.id, ctx.user.id, 'sign'); if (!gate.allowed) throw badRequest(gate.message ?? 'Your license on file does not allow you to sign.');
      await closeTask(ctx, `${ORDER}:${r.id}:sign`); await task(ctx, r, 'send', r.collect_here ? 'Collect the specimen for the order' : 'Send the order', r.responsible_id, day(r.ordered_on), r.priority === 'routine' ? 'normal' : 'high');
      return { patch: { status: 'ordered', signed_by: ctx.user.id, signed_at: now().toISOString() } };
    },
  },
  {
    key: 'collect', label: 'Record collection', primary: true, open: (r, ctx) => r.status === 'ordered' && r.collect_here === true && ['lab', 'point_of_care'].includes(String(r.type)) && worksOrders(ctx),
    asks: (r) => [{ ...datetime('collected_at', 'Collected', { required: true, max: 0 }), initial: now().toISOString() }, { ...text('specimen', 'Specimen', { maxLength: 160 }), initial: r.specimen ?? ((r.items as Item[] | null) ?? []).map((i) => i.specimen).filter(Boolean).join(', ') }, ...(r.fasting ? [bool('fasted', 'Member fasted as instructed')] : [])],
    run: async (_ctx, r, v) => ({ patch: { status: 'collected', collected_at: v.collected_at, collected_by: _ctx.user.id, specimen: v.specimen }, note: r.fasting ? (v.fasted ? 'Member fasted.' : 'Member did not fast.') : null }),
  },
  {
    key: 'send', label: 'Record as sent', primary: (r) => !r.collect_here, open: (r, ctx) => ['ordered', 'collected'].includes(String(r.status)) && r.type !== 'point_of_care' && !(r.collect_here && r.status === 'ordered') && worksOrders(ctx),
    asks: (_r, ctx) => [{ ...date('sent_on', 'Sent on', { required: true, max: 0 }), initial: agencyToday(ctx) }, text('sent_how', 'How it was sent', { required: true, maxLength: 160, help: 'For example: fax, courier, or given to the member.' }), text('tracking', 'Lab or tracking number', { maxLength: 120 })],
    run: async (ctx, r, v) => { await closeTask(ctx, `${ORDER}:${r.id}:send`); return { patch: { ...v, status: 'in_process' }, note: String(v.sent_how) }; },
  },
  {
    key: 'complete', label: 'Mark completed', primary: true, open: (r, ctx) => !RESULTS.includes(String(r.type)) && ['ordered', 'in_process'].includes(String(r.status)) && worksOrders(ctx),
    asks: (_r, ctx) => [{ ...date('completed_on', 'Delivered or done on', { required: true, max: 0 }), initial: agencyToday(ctx) }, area('note', 'Note', { maxLength: 500 })],
    run: async (ctx, r, v) => { await endTasks(ctx, r.id); return { patch: { status: 'completed', completed_on: v.completed_on }, note: v.note as string | null }; },
  },
  {
    key: 'reassign', label: 'Change responsible staff', open: (r, ctx) => ['unsigned', ...WAITING, 'final', 'corrected'].includes(String(r.status)) && worksOrders(ctx), asks: () => [user('responsible_id', 'Responsible staff', { required: true })],
    run: async (ctx, r, v) => { await notify(ctx, String(v.responsible_id), 'An order was assigned to you', 'Open it to see what is needed.', orderPath(r.id)); return { patch: { responsible_id: v.responsible_id } }; },
  },
  {
    key: 'stop_repeat', label: 'End standing order', open: (r, ctx) => Boolean(r.next_on) && worksOrders(ctx), asks: () => [area('reason', 'Reason', { required: true, maxLength: 500 })],
    run: async (_ctx, _r, v) => ({ patch: { next_on: null }, note: String(v.reason) }),
  },
  {
    key: 'cancel', label: 'Cancel order', danger: true, open: (r, ctx) => ['unsigned', 'ordered', 'collected', 'in_process'].includes(String(r.status)) && worksOrders(ctx), asks: () => [area('reason', 'Reason', { required: true, maxLength: 500 })],
    run: async (ctx, r, v) => { await endTasks(ctx, r.id); return { patch: { status: 'cancelled', cancel_reason: v.reason, next_on: null }, note: String(v.reason) }; },
  },
];
export const runOrderStep = async (ctx: Ctx, id: string, key: string, raw: Record<string, unknown>) => takeStep(ctx, ORDER, orderSteps, id, key, raw, await medSettings(ctx.agency.id));
async function endTasks(ctx: Ctx, id: string): Promise<void> { for (const k of ['sign', 'send', 'overdue', 'review']) await closeTask(ctx, `${ORDER}:${id}:${k}`); }
/** Adds a line to the order's history for work that has a form of its own. */
async function log(ctx: Ctx, id: string, step: string, label: string, note: string | null, patch: Record<string, unknown>): Promise<RecordRow> {
  const r = await getRecord(ctx, ORDER, id, { system: true });
  return sysUpdate(ctx, ORDER, id, { ...patch, steps: [...((r.steps as unknown[] | null) ?? []), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, step, label, note }] }, label);
}

/** "above" or "below" when a plain number lies outside a range written as "4.0-5.6", "4.0 to 5.6", "< 5.7", "<= 5.6", "> 40" or ">= 40". Anything else (words, titers, a range
 *  that cannot be read) answers null: nothing is guessed. */
export function outsideRange(value: string, range: string | null | undefined): 'above' | 'below' | null {
  const v = /^\s*(-?\d+(?:\.\d+)?)\s*%?\s*$/.exec(String(value ?? '')); const r = String(range ?? '').trim(); if (!v || !r) return null; const n = Number(v[1]); const num = '(-?\\d+(?:\\.\\d+)?)';
  const both = new RegExp(`^${num}\\s*(?:-|–|to)\\s*${num}\\s*%?$`, 'i').exec(r); if (both) { const lo = Number(both[1]), hi = Number(both[2]); return lo <= hi ? (n < lo ? 'below' : n > hi ? 'above' : null) : null; }
  const one = new RegExp(`^(<=|>=|<|>|≤|≥)\\s*${num}\\s*%?$`).exec(r); if (!one) return null; const at = Number(one[2]);
  if (one[1] === '<') return n >= at ? 'above' : null; if (one[1] === '<=' || one[1] === '≤') return n > at ? 'above' : null; if (one[1] === '>') return n <= at ? 'below' : null; return n < at ? 'below' : null;
}
export interface ResultLine { test_name: string; loinc_code?: string | null; value: string; unit?: string | null; reference_range?: string | null; flag: string; /** Of a protected kind: restricted even when the order is not. */ sensitive?: boolean }
export interface ResultInput { lines: ResultLine[]; status: 'partial' | 'final' | 'corrected'; collected_on?: string | null; resulted_on: string; lab_name?: string | null; lot_number?: string | null; kit_expires_on?: string | null; document_id?: string | null; notes?: string | null }
export async function enterResults(ctx: Ctx, id: string, input: ResultInput, from?: { electronic: true }): Promise<RecordRow> {
  // A result that arrives electronically and names one of our orders is filed by the product, whoever brought the file in.
  if (!from && (!worksOrders(ctx) || !ctx.can('lab_result.create'))) throw forbidden('Your role does not allow you to enter results.');
  const r = await getRecord(ctx, ORDER, id, from ? { system: true } : {}); const s = await medSettings(ctx.agency.id); const today = agencyToday(ctx);
  if (!RESULTS.includes(String(r.type))) throw badRequest('This kind of order has no result to enter.');
  const again = ['final', 'corrected', 'completed'].includes(String(r.status));
  if (!again && !WAITING.includes(String(r.status))) throw conflict('Results cannot be entered for this order now.');
  if (again && input.status !== 'corrected') throw badRequest('This order already has its final result. Enter a corrected result.');
  if (!again && input.status === 'corrected' && r.status !== 'partial') throw badRequest('There is no earlier result to correct.');
  if (!input.lines.length) throw badRequest('Enter at least one result.');
  if (input.resulted_on > today) throw badRequest('Result date cannot be in the future.');
  if (input.collected_on && input.collected_on > input.resulted_on) throw badRequest('Collection date cannot be after the result date.');
  const poc = r.type === 'point_of_care'; if (poc && (!input.lot_number?.trim() || !input.kit_expires_on)) throw badRequest('Test kit lot and expiration date are required.');
  if (poc && input.kit_expires_on! < (input.collected_on ?? input.resulted_on)) throw badRequest('This test kit had expired.');
  const flags = (await picklistOptions(ctx.agency.id, 'lab_flag')).map((o) => o.value); if (input.lines.some((l) => !flags.includes(l.flag))) throw badRequest('Choose a flag for each result.');
  // The lab's report is a file this person may open, of this member or of nobody yet.
  if (!from && input.document_id) { const report = await getRecord(ctx, 'document', input.document_id); if (report.member_id && report.member_id !== r.member_id) throw badRequest('This report is filed with another member. Attach the report of this order.'); }
  // A number that a person types outside its own reference range is not recorded as Normal: the member and the reviewer read the flag, not the range.
  // A lab's own file is filed as the lab sent it.
  if (!from) for (const l of input.lines) { const out = l.flag === 'normal' ? outsideRange(l.value, l.reference_range) : null; if (out) throw badRequest(`${l.test_name}: ${l.value.trim()} is ${out} the reference range ${String(l.reference_range).trim()}. Choose another flag than Normal, or correct the value or the range.`); }
  const earlier = await query<{ id: string; test_name: string }>(`select id, test_name from o_lab_result where agency_id = $1 and order_id = $2 and deleted_at is null and replaced_by_id is null`, [ctx.agency.id, id]);
  let shown = false;
  for (const { sensitive: protectedKind, ...l } of input.lines) {
    // A restricted result is never shared by itself: a provider decides at review.
    const sensitive = r.sensitive === true || protectedKind === true;
    const made = await sysCreate(ctx, 'lab_result', { member_id: r.member_id, order_id: id, ...l, test_name: l.test_name.trim(), collected_on: input.collected_on ?? (r.collected_at ? day(r.collected_at) : null), resulted_on: input.resulted_on, ordering_provider: r.ordering_name, lab_name: poc ? ctx.agency.name : input.lab_name ?? r.performer_name, source: from ? 'outside_record' : 'other', result_status: input.status === 'partial' ? 'preliminary' : input.status, review: 'needed', performed_by: poc ? ctx.user.id : null, lot_number: input.lot_number ?? null, kit_expires_on: input.kit_expires_on ?? null, document_id: input.document_id ?? null, sensitive, notes: input.notes ?? null,
      released_at: releaseFor(s, r.type) === 'immediate' && input.status !== 'partial' && !sensitive ? now().toISOString() : null });
    if (made.released_at) shown = true;
    for (const old of earlier.filter((e) => e.test_name.toLowerCase() === l.test_name.trim().toLowerCase())) await sysUpdate(ctx, 'lab_result', old.id, { replaced_by_id: made.id, released_at: null }, input.status === 'corrected' ? 'Corrected result received' : 'Later result received');
  }
  if (shown) await tellResultReady(ctx, String(r.member_id), id);
  const critical = input.lines.some((l) => l.flag === 'critical'); const abnormal = critical || input.lines.some((l) => ['high', 'low', 'abnormal'].includes(l.flag)); const who = reviewerOf(r, s) ?? String(r.responsible_id);
  await closeTask(ctx, `${ORDER}:${id}:overdue`); await closeTask(ctx, `${ORDER}:${id}:send`); await closeTask(ctx, `${ORDER}:${id}:review`);
  const subject = reviewerOf(r, s) ? 'Review the result of the order' : 'Send the result to the ordering provider and record the review';
  if (input.status !== 'partial' || critical) await task(ctx, r, 'review', subject, who, critical ? today : addDays(today, abnormal ? 1 : 3), critical ? 'urgent' : abnormal ? 'high' : 'normal');
  if (critical) for (const p of new Set([who, String(r.responsible_id)])) await notify(ctx, p, 'A result needs review now', 'Open it to see what is needed.', orderPath(id));
  return log(ctx, id, 'results', `${input.status === 'partial' ? 'Partial result' : input.status === 'corrected' ? 'Corrected result' : 'Result'} ${from ? 'received electronically' : 'entered'}`, null, { status: input.status, completed_on: null });
}

export interface ReviewInput { comment?: string | null; outside_provider?: string | null; release: boolean; member_comment?: string | null; withheld_reason?: string | null; follow_up?: string | null; follow_up_by?: string | null; follow_up_due?: string | null }
export async function reviewResults(ctx: Ctx, id: string, input: ReviewInput): Promise<RecordRow> {
  const r = await getRecord(ctx, ORDER, id); const outside = !r.ordered_by;
  // A provider outside the agency reviews their own orders; staff record who reviewed it and what they said.
  if (!reviews(ctx) && !(outside && worksOrders(ctx) && input.outside_provider?.trim())) throw forbidden(outside ? 'Enter the provider who reviewed this result.' : 'A prescriber reviews this result.');
  if (!['partial', 'final', 'corrected'].includes(String(r.status))) throw conflict('There is no result waiting for review.');
  if (reviews(ctx)) { const gate = await credentialGate(ctx.agency.id, ctx.user.id, 'sign'); if (!gate.allowed) throw badRequest(gate.message ?? 'Your license on file does not allow you to sign.'); }
  if (!input.release && !input.withheld_reason?.trim()) throw badRequest('Reason for not sharing is required.');
  if (input.follow_up?.trim() && !input.follow_up_by) throw badRequest('Choose who does the follow-up.');
  const rows = await query<{ id: string; released_at: Date | null }>(`select id, released_at from o_lab_result where agency_id = $1 and order_id = $2 and deleted_at is null and replaced_by_id is null and review = 'needed'`, [ctx.agency.id, id]); const at = now().toISOString(); const by = reviews(ctx) && !input.outside_provider ? '' : `Reviewed by ${input.outside_provider}. `;
  for (const x of rows) await sysUpdate(ctx, 'lab_result', x.id, { review: 'reviewed', reviewed_by: ctx.user.id, reviewed_at: at, review_comment: `${by}${input.comment ?? ''}`.trim() || null, member_comment: input.release ? input.member_comment ?? null : null, released_at: input.release ? (x.released_at ? iso(x.released_at) : at) : null, withheld_reason: input.release ? null : input.withheld_reason });
  if (input.release && rows.length) await tellResultReady(ctx, String(r.member_id), id);
  await closeTask(ctx, `${ORDER}:${id}:review`);
  if (input.follow_up?.trim()) await createTask(ctx, { subject: input.follow_up.trim(), member_id: String(r.member_id), episode_id: (r.episode_id as string | null) ?? null, assignee_id: input.follow_up_by, due_date: input.follow_up_due ?? agencyToday(ctx), source: 'Orders', source_key: `${ORDER}:${id}:follow_up:${at}`, words: true, priority: 'high' });
  const done = r.status !== 'partial'; if (done) await endTasks(ctx, id);
  return log(ctx, id, 'review', 'Result reviewed', `${by}${input.comment ?? ''}`.trim() || null, done ? { status: 'completed', completed_on: agencyToday(ctx) } : {});
}

/** The member hears that something is ready, never which test or what it showed (PORT-174); the sending rules decide whether and how. */
const tellResultReady = (ctx: Ctx, memberId: string, orderId: string) => sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId }, channel: 'either', use: 'member_notice', about: { object: 'member', id: memberId }, key: `result:${orderId}`, page: { item: '/health', section: '/health' } })
  .catch(logFailure('Result notice'));

/** The next order of a standing order. The provider's signature on the standing order covers it. */
export async function repeatOrder(ctx: Ctx, r: RecordRow): Promise<void> {
  const on = day(r.next_on)!; const s = await medSettings(ctx.agency.id); const wait = Math.max(1, Math.round((Date.parse(day(r.due_on) ?? addDays(day(r.ordered_on)!, s.overdue_days)) - Date.parse(day(r.ordered_on)!)) / 86_400_000));
  const next = nextOrderDate(on, Number(r.repeat_every), String(r.repeat_unit)); await sysUpdate(ctx, ORDER, r.id, { next_on: r.repeat_until && next > day(r.repeat_until)! ? null : next });
  const keep = ['member_id', 'episode_id', 'type', 'priority', 'items', 'summary', 'diagnoses', 'reason', 'fasting', 'instructions', 'answers', 'organization_id', 'performer_name', 'ordered_by', 'ordering_name', 'responsible_id', 'collect_here', 'signed_by', 'monitoring_id', 'sensitive'];
  const made = await sysCreate(ctx, ORDER, { ...Object.fromEntries(keep.map((k) => [k, r[k] ?? null])), signed_at: r.signed_at ? iso(r.signed_at) : null, ordered_on: on, due_on: addDays(on, wait), standing_id: r.id, status: 'ordered', steps: [] });
  await task(ctx, made, 'send', made.collect_here ? 'Collect the specimen for the order' : 'Send the order', made.responsible_id, on);
}

// ----- Paper -----
const us = (d: unknown) => { const x = d ? iso(d).slice(0, 10) : ''; return x ? `${x.slice(5, 7)}/${x.slice(8)}/${x.slice(0, 4)}` : ''; };
export async function requisition(ctx: Ctx, id: string): Promise<{ bytes: Uint8Array; name: string }> {
  const r = await getRecord(ctx, ORDER, id, { audit: true }); if (['unsigned', 'cancelled'].includes(String(r.status))) throw badRequest('The provider signs the order before the requisition is printed.');
  const m = await getRecord(ctx, 'member', String(r.member_id)); const type = (await picklistOptions(ctx.agency.id, 'order_type')).find((o) => o.value === r.type)?.label ?? 'Order';
  // The coverage in force on the day of the specimen (today when there is none yet), chosen as a charge chooses it.
  const cover = await resolveCoverage(ctx, m.id, day(r.collected_at) ?? agencyToday(ctx));
  const [payer] = cover?.payer_id ? await query<{ name: string }>(`select name from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, cover.payer_id]) : [];
  const reach = memberReach(m, 'print');
  const [provider] = await query<{ npi: string | null }>(`select npi from staff_account where agency_id = $1 and user_id = $2`, [ctx.agency.id, r.ordered_by]);
  const lines = (...rows: Array<[string, unknown]>) => rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${String(v)}`);
  const body = [`# ${type} order ${r.number}`, '', '## Member', ...lines(['Name', [m.first_name, m.last_name].filter(Boolean).join(' ')], ['Date of birth', us(m.date_of_birth)], ['Sex', m.sex_at_birth ?? m.sex], ['Phone', reach.phone ?? reach.phoneAlt], ['Health plan', payer?.name], ['Plan member number', cover?.member_number_text]), '',
    '## Ordered', ...((r.items as Item[] | null) ?? []).map((i) => `- ${i.name}${i.code ? ` (${i.code})` : ''}`), ...lines(['Priority', (await picklistOptions(ctx.agency.id, 'order_priority')).find((o) => o.value === r.priority)?.label], ['Fasting', r.fasting ? 'Yes' : 'No'], ['Reason', r.reason], ['Instructions', r.instructions]), ...((r.diagnoses as Array<{ code: string | null; description: string }> | null) ?? []).map((d) => `Diagnosis: ${[d.code, d.description].filter(Boolean).join(' ')}`), ...((r.answers as Array<{ question: string; answer: string }> | null) ?? []).map((a) => `${a.question} ${a.answer}`), '',
    '## Ordering provider', ...lines(['Name', r.ordering_name], ['NPI', provider?.npi], ['Order date', us(r.ordered_on)], ['Signed electronically', r.signed_at ? `${new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso(r.signed_at)))}` : null]), ...(r.signed_at ? [] : ['Signature: ______________________________________']), '',
    ...(r.collected_at ? ['## Collection', ...lines(['Collected', new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso(r.collected_at)))], ['Specimen', r.specimen]), ''] : []),
    '## Send results to', ...lines(['Agency', ctx.agency.name], ['Phone', ctx.agency.phone])].join('\n');
  const bytes = await textToPdf({ title: `Order ${r.number}`, body, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'order', memberId: r.member_id as string | null, episodeId: r.episode_id as string | null }), footer: String(r.number) }); const name = `Order ${r.number}.pdf`;
  await createDocumentFromBuffer(ctx, bytes, { name, mime: 'application/pdf', kind: 'generated', source: 'template', documentDate: agencyToday(ctx), memberId: m.id, sensitive: r.sensitive === true, links: [{ object: ORDER, recordId: id }], text: body });
  return { bytes, name };
}
/** One 2.25 by 1.25 inch label for each test, with two identifiers and the collection time. */
export async function specimenLabels(ctx: Ctx, id: string): Promise<{ bytes: Uint8Array; name: string }> {
  const r = await getRecord(ctx, ORDER, id, { audit: true }); if (!r.collected_at) throw badRequest('Record the collection first. A label carries the collection time.');
  const m = await getRecord(ctx, 'member', String(r.member_id)); const { doc, font, bold, safe } = await pens(); const at = new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso(r.collected_at))); const who = (await query<{ name: string }>(`select name from "user" where id = $1`, [r.collected_by]))[0]?.name ?? '';
  for (const i of (r.items as Item[] | null) ?? []) {
    const page = doc.addPage([162, 90]); let y = 76; const line = (t: string, size: number, b = false) => { for (const l of fold(t, b ? bold : font, size, 146, safe).slice(0, 2)) { page.drawText(l, { x: 8, y, size, font: b ? bold : font, color: rgb(0, 0, 0) }); y -= size + 3; } };
    line(`${m.last_name}, ${m.first_name}`, 10, true); line(`DOB ${us(m.date_of_birth)}   ${m.number ?? ''}`, 8); line(i.name, 8, true); line(`${r.specimen ?? i.specimen ?? ''}`, 7); line(`${at}  ${who.split(' ').map((p) => p[0]).join('')}   ${r.number}`, 7);
  }
  return { bytes: await doc.save(), name: `Labels ${r.number}.pdf` };
}

/** How an order reaches its lab. There is no electronic connection to any lab yet; one can exist only after the agency's
 *  interface agreement with that lab is on file and in force (CLIN-242). */
export async function labLink(ctx: Ctx, organizationId: unknown): Promise<{ connected: false; agreement: { signed_on: string; signed_by: string } | null }> {
  const [agreement] = organizationId ? await query<{ signed_on: string; signed_by: string }>(`select signed_on::text as signed_on, signed_by from o_lab_agreement where agency_id = $1 and organization_id = $2 and deleted_at is null and signed_on <= $3 and (ends_on is null or ends_on >= $3) order by signed_on desc limit 1`, [ctx.agency.id, organizationId, agencyToday(ctx)]) : [];
  return { connected: false, agreement: agreement ?? null };
}

/** Orders for the work list, with what stands out in their results. */
export async function orderFlags(ctx: Ctx, ids: string[]): Promise<Record<string, string>> {
  const rows = ids.length ? await query<{ order_id: string; flags: string[] }>(`select order_id, array_agg(distinct flag) as flags from o_lab_result where agency_id = $1 and order_id = any($2::uuid[]) and deleted_at is null and replaced_by_id is null group by 1`, [ctx.agency.id, ids]) : [];
  return Object.fromEntries(rows.map((r) => [r.order_id, ['critical', 'high', 'low', 'abnormal', 'normal'].find((f) => r.flags.includes(f)) ?? 'unknown']));
}
