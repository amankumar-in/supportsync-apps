// What a health plan is asked and what it says about a referral, in both directions: its answer about the authorization, the agency's questions about the status, and the notices that came back
// (DHCS Closed-Loop Referral Implementation Guidance). Every line is added by a named person with its date and source; nothing here is assumed, and no date of the plan is a deadline of the agency.
// Precedent: the case timeline of Unite Us, where each contact about a referral is a line with who, when and how.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { addBusinessDays, addCalendarDays, type BusinessCalendar } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { closeTask, createTask, todayOf } from './common.js';
import { toDay } from './rules.js';

registerDdl(
  `create table if not exists referral_plan_log (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, object text not null check (object in ('referral', 'referral_out')), referral_id uuid not null,
     kind text not null check (kind in ('authorization', 'inquiry', 'notice')), status text, notice_kind text, closure_reason text, on_date date not null, received_on date, method text, source text, note text, document_id uuid,
     answer text, answered_on date, answered_by text, by_id text, by_name text not null, recorded_at timestamptz not null)`,
  `create index if not exists referral_plan_log_idx on referral_plan_log (agency_id, object, referral_id, on_date)`,
);

export type Side = 'referral' | 'referral_out';
export interface PlanLine { id: string; kind: 'authorization' | 'inquiry' | 'notice'; status: string | null; notice_kind: string | null; closure_reason: string | null; on_date: string; received_on: string | null; method: string | null; source: string | null; note: string | null; document_id: string | null; answer: string | null; answered_on: string | null; answered_by: string | null; by_name: string; recorded_at: string }
export const planLines = (agencyId: string, object: Side, id: string) => query<PlanLine>(
  `select id, kind, status, notice_kind, closure_reason, on_date::text, received_on::text, method, source, note, document_id, answer, answered_on::text, answered_by, by_name, recorded_at from referral_plan_log where agency_id = $1 and object = $2 and referral_id = $3 order by on_date, recorded_at`, [agencyId, object, id]);

/** The plan's own business days: the agency's calendar, with the days only this plan is closed and without the holidays it works. Confirmed only when the source of the plan's list is on the payer (EXCH-176). */
export async function planCalendar(agencyId: string, payerId: string | null | undefined): Promise<{ calendar: BusinessCalendar; confirmed: boolean; source: string | null }> {
  const { calendar } = await agencySetup(agencyId); if (!payerId) return { calendar, confirmed: false, source: null };
  const [p] = await query<{ closed: string | null; works: string | null; source: string | null }>(`select plan_closed_days as closed, plan_open_days as works, plan_holidays_ref as source from o_payer where id = $1 and agency_id = $2`, [payerId, agencyId]);
  const holidays = new Set(calendar.holidays); for (const d of datesIn(p?.closed)) holidays.add(d); for (const d of datesIn(p?.works)) holidays.delete(d);
  return { calendar: { ...calendar, holidays }, confirmed: Boolean(p?.source?.trim()), source: p?.source ?? null };
}
/** "MM/DD/YYYY", one per line, anything after the date is its name. */
export const datesIn = (text: string | null | undefined): string[] => String(text ?? '').split('\n').map((l) => /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(l)).filter((m): m is RegExpExecArray => Boolean(m)).map((m) => `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`);

const GUIDE = 'DHCS Closed-Loop Referral Implementation Guidance';
export interface PlanDuty { key: 'decision' | 'referrer_told' | 'member_told' | 'closure' | 'inquiry'; label: string; due: string | null; state: 'done' | 'waiting' | 'overdue' | 'later'; note: string; source: string }
/** What is expected from the plan, never a deadline of the agency (EXCH-171 to 177). */
export function planDuties(r: { sent: string; decided: string | null; needsDecision: boolean; closedOn: string | null; closedByPlan: boolean; referralType: string | null; referrerKind: string | null; outgoing: boolean }, lines: PlanLine[], calendar: BusinessCalendar, today: string): PlanDuty[] {
  const out: PlanDuty[] = []; const state = (done: boolean, due: string): PlanDuty['state'] => (done ? 'done' : due < today ? 'overdue' : 'waiting');
  if (r.needsDecision) { const due = addBusinessDays(r.sent, 5, calendar); out.push({ key: 'decision', label: 'Authorization decision', due, state: state(Boolean(r.decided), due), note: 'Within 5 business days of the referral, and the referring organization is told within 24 hours.', source: GUIDE }); }
  // Once the plan decided, it tells the referring organization within 24 hours and the member within 2 business days (TASK-162).
  if (r.needsDecision && r.decided) {
    const told = (kind: string) => lines.some((l) => l.kind === 'notice' && l.notice_kind === kind);
    if (r.outgoing) { const due = addCalendarDays(r.decided, 1); out.push({ key: 'referrer_told', label: 'Decision told to us', due, state: state(told('authorization'), due), note: 'The plan tells the referring organization within 24 hours of its decision.', source: GUIDE }); }
    const due = addBusinessDays(r.decided, 2, calendar); out.push({ key: 'member_told', label: 'Decision told to the member', due, state: state(told('member_decision'), due), note: 'Within 2 business days of the decision.', source: GUIDE });
  }
  // Nobody is told of the closure when the member, family or friends made the referral, or when the plan itself identified the member (EXCH-172).
  if (r.outgoing && r.referrerKind !== 'family' && r.referralType !== 'plan') {
    const got = lines.some((l) => l.kind === 'notice' && l.notice_kind === 'closure'); const due = r.closedOn && !r.closedByPlan ? addBusinessDays(r.closedOn, 7, calendar) : null;
    out.push({ key: 'closure', label: 'Closure notice', due, state: got || r.closedByPlan ? 'done' : due ? state(false, due) : 'later', note: 'Reason and date, within 2 business days of the plan processing the closure and at most 7 business days after it received it.', source: GUIDE });
  }
  const asked = lines.filter((l) => l.kind === 'inquiry').at(-1); if (asked) { const due = addBusinessDays(asked.on_date, 1, calendar); out.push({ key: 'inquiry', label: 'Answer to the status inquiry', due, state: state(Boolean(asked.answered_on), due), note: 'Within 1 business day of the inquiry.', source: GUIDE }); }
  return out;
}
export const dutyTask = (object: Side, id: string, key: string) => `${object}:${id}:plan_${key}`;

/** What the owner of the referral does when the plan's part is late, as a person would ask a colleague. */
export const DUTY_ASK: Record<PlanDuty['key'], (number: string) => string> = {
  decision: (n) => `Ask the plan for its authorization decision on referral ${n}`, referrer_told: (n) => `Ask the plan for its notice of the decision on referral ${n}`,
  member_told: (n) => `Ask the plan whether it told the member its decision on referral ${n}`, closure: (n) => `Ask the plan for its closure notice on referral ${n}`, inquiry: (n) => `Ask the plan again for an answer on referral ${n}`,
};

const memo = async (ctx: Ctx, object: Side, id: string, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'referral_plan_contact', object, recordId: id, summary, ip: ctx.ip, userAgent: ctx.userAgent });
async function open(ctx: Ctx, object: Side, id: string): Promise<RecordRow> {
  assertCan(ctx, `${object}.edit`); const r = await getRecord(ctx, object, id);
  if (object === 'referral_out' ? r.plan_tracked !== true : !r.payer_id) throw badRequest('No health plan tracks this referral.'); return r;
}
async function checkFile(ctx: Ctx, object: Side, id: string, documentId: string | null | undefined): Promise<void> {
  if (!documentId) return; const { getDocument } = await import('../documents/files.js'); await getDocument(ctx, documentId, { viaRecord: true });
  if (!(await query(`select 1 from doc_link where document_id = $1 and object = $2 and record_id = $3`, [documentId, object, id])).length) throw fieldError('document_id', 'Upload the file on this referral.');
}
const notLater = (ctx: Ctx, field: string, day: string | null | undefined) => { if (day && day > todayOf(ctx)) throw fieldError(field, 'The date cannot be in the future.'); };

export const AUTH_STATES = ['approved', 'under_review', 'more_information', 'denied'] as const;
async function recordAuthorization(ctx: Ctx, i: { object: Side; referral_id: string; status: (typeof AUTH_STATES)[number]; received_on: string; decision_on?: string | null; source: string; denial_reason?: string | null; document_id?: string | null }) {
  const r = await open(ctx, i.object, i.referral_id); const decided = i.status === 'approved' || i.status === 'denied';
  if (decided && !i.decision_on) throw fieldError('decision_on', 'Decision date is required.'); notLater(ctx, 'received_on', i.received_on); notLater(ctx, 'decision_on', i.decision_on); if (i.decision_on && i.received_on < i.decision_on) throw fieldError('received_on', 'The answer cannot arrive before the decision.');
  const start = i.object === 'referral_out' ? toDay(r.sent_on) : toDay(r.referral_date) ?? (r.received_at ? dayIn(ctx.agency.timezone, new Date(String(r.received_at))) : null); if (decided && start && i.decision_on! < start) throw fieldError('decision_on', 'The decision is dated before the referral.');
  if (r.loop_status === 'loop_closed') throw badRequest('This referral is closed. Record a later decision on a new linked referral.'); await checkFile(ctx, i.object, i.referral_id, i.document_id);
  await query(`insert into referral_plan_log (agency_id, object, referral_id, kind, status, on_date, received_on, source, note, document_id, by_id, by_name, recorded_at) values ($1,$2,$3,'authorization',$4,$5::date,$6::date,$7,$8,$9,$10,$11,$12)`,
    [ctx.agency.id, i.object, i.referral_id, i.status, decided ? i.decision_on : i.received_on, i.received_on, i.source, i.denial_reason ?? null, i.document_id ?? null, ctx.user.id, ctx.user.name, now()]);
  await memo(ctx, i.object, i.referral_id, `Recorded the plan’s authorization status: ${i.status.replace('_', ' ')}`); if (decided) await closeTask(ctx, dutyTask(i.object, i.referral_id, 'decision'));
  if (i.object === 'referral_out') await (await import('./referrals.js')).planDecided(ctx, i.referral_id, { status: i.status, on: decided ? i.decision_on! : null, reason: i.denial_reason ?? null });
  else if (i.status === 'denied') await (await import('../intake/loop.js')).closeDenied(ctx, i.referral_id, i.decision_on!, { denialCode: i.denial_reason ?? null, note: `The plan denied the authorization (${i.source})` });
  return { recorded: true };
}
async function recordInquiry(ctx: Ctx, i: { object: Side; referral_id: string; on: string; method: string; asked_by?: string | null; note?: string | null }) {
  const r = await open(ctx, i.object, i.referral_id); notLater(ctx, 'on', i.on);
  await query(`insert into referral_plan_log (agency_id, object, referral_id, kind, on_date, method, source, note, by_id, by_name, recorded_at) values ($1,$2,$3,'inquiry',$4::date,$5,$6,$7,$8,$9,$10)`, [ctx.agency.id, i.object, i.referral_id, i.on, i.method, i.asked_by?.trim() || ctx.user.name, i.note?.trim() || null, ctx.user.id, ctx.user.name, now()]);
  const { calendar } = await planCalendar(ctx.agency.id, r.payer_id as string | null); await memo(ctx, i.object, i.referral_id, 'Recorded a status inquiry to the plan'); return { answer_expected_on: addBusinessDays(i.on, 1, calendar) };
}
async function recordAnswer(ctx: Ctx, i: { inquiry_id: string; answer: string; on: string }) {
  const [q] = await query<{ object: Side; referral_id: string; on_date: string; answered_on: string | null }>(`select object, referral_id, on_date::text, answered_on::text from referral_plan_log where id = $1 and agency_id = $2 and kind = 'inquiry'`, [i.inquiry_id, ctx.agency.id]); if (!q) throw notFound('Inquiry');
  await open(ctx, q.object, q.referral_id); if (q.answered_on) throw badRequest('The answer is already recorded.'); notLater(ctx, 'on', i.on); if (i.on < q.on_date) throw fieldError('on', 'The answer cannot be dated before the inquiry.');
  await query(`update referral_plan_log set answer = $2, answered_on = $3::date, answered_by = $4 where id = $1`, [i.inquiry_id, i.answer, i.on, ctx.user.name]); await closeTask(ctx, dutyTask(q.object, q.referral_id, 'inquiry')); await memo(ctx, q.object, q.referral_id, 'Recorded the plan’s answer to a status inquiry'); return { recorded: true };
}
async function recordNotice(ctx: Ctx, i: { object: Side; referral_id: string; notice: 'authorization' | 'member_decision' | 'closure'; on: string; method: string; closure_reason?: string | null; note?: string | null; document_id?: string | null }) {
  await open(ctx, i.object, i.referral_id); notLater(ctx, 'on', i.on); await checkFile(ctx, i.object, i.referral_id, i.document_id);
  await query(`insert into referral_plan_log (agency_id, object, referral_id, kind, notice_kind, closure_reason, on_date, method, note, document_id, by_id, by_name, recorded_at) values ($1,$2,$3,'notice',$4,$5,$6::date,$7,$8,$9,$10,$11,$12)`, [ctx.agency.id, i.object, i.referral_id, i.notice, i.closure_reason ?? null, i.on, i.method, i.note?.trim() || null, i.document_id ?? null, ctx.user.id, ctx.user.name, now()]);
  if (i.notice === 'closure') await closeTask(ctx, dutyTask(i.object, i.referral_id, 'closure')); else await closeTask(ctx, dutyTask(i.object, i.referral_id, i.notice === 'authorization' ? 'referrer_told' : 'member_told')); await memo(ctx, i.object, i.referral_id, `Recorded a notice from the plan: ${i.notice === 'closure' ? 'closure' : i.notice === 'member_decision' ? 'decision told to the member' : 'authorization decision'}`); return { recorded: true };
}

/** One task for the owner when an expected day passed with nothing recorded. No status, approval or denial is ever assumed. */
export async function remindDuties(ctx: Ctx, object: Side, r: { id: string; number: string; owner: string | null; member_id: string | null; episode_id: string | null }, duties: PlanDuty[]): Promise<number> {
  let n = 0;
  // The plan is not asked for a decision on something it never got.
  if (!duties.some((d) => d.key === 'decision')) await closeTask(ctx, dutyTask(object, r.id, 'decision'), 'The plan has no request to decide');
  for (const d of duties.filter((x) => x.state === 'overdue')) {
    const key = dutyTask(object, r.id, d.key); const subject = DUTY_ASK[d.key](r.number);
    // Tasks made with the earlier wording ("…: it is not recorded that the member was told the decision") get the plain one.
    await query(`update o_task set subject = $3 where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled') and subject like 'Ask the plan about referral %' and subject <> $3`, [ctx.agency.id, key, subject]);
    if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and (status not in ('done','cancelled') or completed_at > $3::timestamptz - interval '7 days') limit 1`, [ctx.agency.id, key, now()])).length) continue;
    await createTask(ctx, { subject, description: `Expected from the plan by ${d.due}. ${d.note} Source: ${d.source}.`, due_date: todayOf(ctx), assignee_id: r.owner, member_id: r.member_id, episode_id: r.episode_id, type: 'follow_up', source: 'Referrals', source_key: key }); n += 1;
  }
  return n;
}
export { addCalendarDays };

const side = z.enum(['referral', 'referral_out']).describe('referral: a referral to the agency. referral_out: one the agency made.'); const uuid = z.uuid('Referral is required.').describe('The referral.'); const doc = z.uuid().nullish().describe('A file uploaded on the referral, such as the letter.');
const method = z.enum(['phone', 'secure_email', 'plan_portal', 'fax', 'mail', 'in_person'], { error: 'Method is required.' }).describe('How it was done.');
defineAction({ name: 'record_plan_authorization_status', title: 'Record the plan’s authorization status', effect: 'change', permission: [], description: 'Records what the health plan answered about the authorization of a referral. A denial closes the referral as Authorization Denied.',
  input: z.object({ object: side, referral_id: uuid, status: z.enum(AUTH_STATES, { error: 'Authorization status is required.' }).describe('The plan’s answer.'), received_on: z.iso.date('Date received is required.').describe('The day the answer arrived.'), decision_on: z.iso.date('Enter a date.').nullish().describe('The day the plan decided. Needed for approved and denied.'), source: z.string().trim().min(2, 'Source is required.').max(200).describe('Where the answer stands: a letter, the portal, a call with a name.'), denial_reason: z.string().max(500).nullish().describe('Why the plan denied it, in its words.'), document_id: doc }), run: recordAuthorization });
defineAction({ name: 'record_plan_inquiry', title: 'Record a status inquiry to the plan', effect: 'change', permission: [], description: 'Records that staff asked the health plan where a referral stands. The answer is expected one business day later.', input: z.object({ object: side, referral_id: uuid, on: z.iso.date('Date is required.').describe('The day the plan was asked.'), method, asked_by: z.string().max(200).nullish().describe('Who asked. The current person when left out.'), note: z.string().max(1000).nullish().describe('What was asked.') }), run: recordInquiry });
defineAction({ name: 'record_plan_inquiry_answer', title: 'Record the answer to a status inquiry', effect: 'change', permission: [], description: 'Records what the health plan answered to a status inquiry.', input: z.object({ inquiry_id: z.uuid('Inquiry is required.').describe('The inquiry.'), answer: z.string().trim().min(2, 'Answer is required.').max(2000).describe('The plan’s answer.'), on: z.iso.date('Date is required.').describe('The day the answer came.') }), run: recordAnswer });
defineAction({ name: 'record_plan_notice', title: 'Record a notice from the plan', effect: 'change', permission: [], description: 'Records a notice a health plan sent about a referral: an authorization decision, its notice to the member, or a closure.', input: z.object({ object: side, referral_id: uuid, notice: z.enum(['authorization', 'member_decision', 'closure'], { error: 'Notice is required.' }).describe('What the notice is about.'), on: z.iso.date('Date is required.').describe('The day it arrived.'), method, closure_reason: z.enum(['1', '2', '3', '4', '5', '6', '7']).nullish().describe('For a closure: the reason the plan gave.'), note: z.string().max(1000).nullish().describe('Comments.'), document_id: doc }), run: recordNotice });
