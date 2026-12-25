// Chart audits: a sample of Episodes, drawn at random or by hand, each answered against the agency's own checklist, with findings that lead to
// corrective actions. Results are counted by lead care manager, program and question. A checklist can start its own audit every month or quarter.
// Precedent: the chart review sampling of Credible and the tracer audits of MedTrainer.
// The score is the share of answered questions that were met; "Partly met" does not count as met and "Not applicable" is left out.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { closedTags } from '../../db/scope.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { linesOf } from '../../objects/compliance.js';
import { area, date, user } from '../../objects/helpers.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, openSql, visibleIds } from '../../platform/engine.js';
import { programNameSql } from '../../platform/program-name.js';
import type { RecordRow } from '../../platform/types.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { addMonths } from '../workflow/calendar.js';
import { endAllTasks, giveTask, logRead, manages, openActions, personName, tell, type Step } from './flow.js';
import { everyMonths } from './rules.js';

const AU = 'chart_audit';
export type Answer = 'met' | 'partly' | 'not_met' | 'na';
interface Chart { id: string; audit_id: string; episode_id: string; member_id: string; staff_id: string | null; program_id: string | null; answers: Record<string, Answer>; findings: string | null; reviewed_at: Date | null; reviewed_by_name: string | null; score: number | null }

/** Percent of the questions that apply and were met; null while nothing that applies is answered. */
export function scoreOf(answers: Answer[]): number | null { const real = answers.filter((a) => a !== 'na'); return real.length ? Math.round((real.filter((a) => a === 'met').length / real.length) * 100) : null; }

interface Draw { cases: string; from: string; to: string; program_id?: string | null; staff_id?: string | null; per: string; sample: number; reviewer: string; leave_out?: string[] }
/** Episodes picked by chance among those the person who starts the audit may open. Nobody audits their own charts. */
async function drawn(ctx: Ctx, d: Draw): Promise<Array<{ id: string; member_id: string; staff_id: string | null; program_id: string | null }>> {
  const p: unknown[] = [ctx.agency.id, d.from, d.to, d.reviewer]; const put = (v: unknown) => `$${p.push(v)}`;
  const when = { open: `e.enrolled_on <= $3::date and (e.closed_on is null or e.closed_on >= $2::date)`, enrolled: `e.enrolled_on between $2::date and $3::date`, closed: `e.closed_on between $2::date and $3::date` }[d.cases] ?? 'false';
  // Restricted Episodes stay out of a sample: whoever reviews it may not be approved for them.
  const rows = await closedTags(() => query<{ id: string; member_id: string; staff_id: string | null; program_id: string | null }>(`select e.id, e.member_id, e.care_manager_id as staff_id, e.program_id from o_episode e
    where e.agency_id = $1 and e.deleted_at is null and ${when} and e.care_manager_id is distinct from $4 ${d.program_id ? `and e.program_id = ${put(d.program_id)}` : ''} ${d.staff_id ? `and e.care_manager_id = ${put(d.staff_id)}` : ''} ${d.leave_out?.length ? `and e.id <> all(${put(d.leave_out)}::uuid[])` : ''} and ${openSql(ctx, 'episode', 'e.id', put)} order by random()`, p));
  if (d.per === 'total') return rows.slice(0, d.sample);
  const taken = new Map<string, number>(); return rows.filter((r) => { const key = String(d.per === 'staff' ? r.staff_id : r.program_id); const n = taken.get(key) ?? 0; if (n >= d.sample) return false; taken.set(key, n + 1); return true; });
}
const put = (ctx: Ctx, auditId: string, rows: Array<{ id: string; member_id: string; staff_id: string | null; program_id: string | null }>) =>
  query(`insert into chart_audit_chart (agency_id, audit_id, episode_id, member_id, staff_id, program_id, added_at) select $1, $2, x.id, x.member_id, x.staff_id, x.program_id, $4 from jsonb_to_recordset($3::jsonb) x(id uuid, member_id uuid, staff_id text, program_id uuid) on conflict do nothing`, [ctx.agency.id, auditId, JSON.stringify(rows), now()]);
const chartsOf = async (ctx: Ctx, auditId: string): Promise<Chart[]> => (await query<Chart>(`select id, audit_id, episode_id, member_id, staff_id, program_id, answers, findings, reviewed_at, reviewed_by_name, score from chart_audit_chart where agency_id = $1 and audit_id = $2 order by added_at, id`, [ctx.agency.id, auditId])).map((c) => ({ ...c, score: c.score === null ? null : Number(c.score) }));
async function recount(ctx: Ctx, auditId: string): Promise<void> {
  const charts = await chartsOf(ctx, auditId); const done = charts.filter((c) => c.reviewed_at);
  await sysUpdate(ctx, AU, auditId, { charts: charts.length, reviewed: done.length, score: scoreOf(done.flatMap((c) => Object.values(c.answers))) }, 'Chart audit counted');
}

interface Start { checklist: RecordRow; draw: 'random' | 'targeted'; cases: string; from: string; to: string; program_id?: string | null; staff_id?: string | null; per: string; sample: number; reviewer: string; due_on: string | null; episodes?: string[] }
export async function startAudit(ctx: Ctx, i: Start): Promise<RecordRow> {
  let rows: Awaited<ReturnType<typeof drawn>>;
  if (i.draw === 'targeted') {
    const ids = [...new Set(i.episodes ?? [])]; const open = await visibleIds(ctx, 'episode', ids); if (!ids.length || open.size !== ids.length) throw fieldError('episode_ids', 'Episodes: choose at least one that you can open.');
    rows = await query(`select id, member_id, care_manager_id as staff_id, program_id from o_episode where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, ids]);
    if (rows.some((r) => r.staff_id === i.reviewer)) throw fieldError('reviewer_id', 'The reviewer leads one of these Episodes. Choose another reviewer.');
  } else rows = await drawn(ctx, { ...i, reviewer: i.reviewer });
  if (!rows.length) throw badRequest('No Episodes fit this choice. Change the dates or the program.');
  const audit = await sysCreate(ctx, AU, {
    name: `${i.checklist.name}, ${monthsOf(i.from, i.to)}`, checklist_id: i.checklist.id, questions: linesOf(i.checklist.questions), draw: i.draw, per: i.draw === 'random' ? i.per : null, cases: i.draw === 'random' ? i.cases : null, period_from: i.from, period_to: i.to, program_id: i.program_id ?? null, staff_id: i.staff_id ?? null,
    assignee_id: i.reviewer, due_on: i.due_on, started_on: agencyToday(ctx), status: 'open', charts: rows.length, reviewed: 0,
  });
  await put(ctx, audit.id, rows); await giveTask(ctx, AU, audit, 'review', ['Complete the chart audit', 'Complete the chart audit'], i.reviewer, i.due_on);
  if (i.reviewer !== ctx.user.id) await tell(ctx, i.reviewer, AU, audit.id);
  return audit;
}
const short = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthsOf = (from: string, to: string) => (short(from) === short(to) ? short(from) : `${short(from)} to ${short(to)}`);

/** The audits that checklists start by themselves, each once for its day. The period is the one that just ended. */
export async function startRepeatingAudits(ctx: Ctx, today: string): Promise<number> {
  let n = 0;
  for (const c of await query<RecordRow & { next_on: string; frequency: string }>(`select *, next_on::text as next_on from o_chart_checklist where agency_id = $1 and deleted_at is null and active is not false and frequency is not null and next_on <= $2::date`, [ctx.agency.id, today])) {
    const months = everyMonths(c.frequency); if (!months || !c.reviewer_id) continue; let next = addMonths(c.next_on, months); while (next <= today) next = addMonths(next, months);
    // The day moves on first: a second run finds nothing to start.
    await sysUpdate(ctx, 'chart_checklist', c.id, { next_on: next });
    try { await startAudit(ctx, { checklist: c, draw: 'random', cases: String(c.cases ?? 'open'), from: addMonths(c.next_on, -months), to: addDays(c.next_on, -1), program_id: c.program_id as string | null, per: String(c.per ?? 'total'), sample: Number(c.sample ?? 5), reviewer: String(c.reviewer_id), due_on: addDays(next, -1) }); n += 1; }
    catch (e) { if ((e as { statusCode?: number }).statusCode !== 400) throw e; /* No Episode in the period: there is nothing to audit. */ }
  }
  return n;
}

export const auditSteps: Step[] = [
  {
    key: 'complete', label: 'Complete audit', primary: true, open: (r, ctx) => r.status === 'open' && Number(r.charts ?? 0) > 0 && Number(r.reviewed ?? 0) === Number(r.charts) && (r.assignee_id === ctx.user.id || manages(ctx)), warning: 'The answers cannot be changed afterwards.',
    asks: () => [{ ...area('summary', 'Summary', { required: true, help: 'No names, birth dates or ID numbers.' }), rows: 5 }],
    run: async (ctx, r, v) => { await endAllTasks(ctx, AU, r.id); return { patch: { status: 'completed', completed_on: agencyToday(ctx), summary: v.summary }, note: r.score === null ? null : `${r.score}% met` }; },
  },
  {
    key: 'reviewer', label: 'Change reviewer', open: (r, ctx) => r.status === 'open' && manages(ctx), asks: (r) => [{ ...user('assignee_id', 'Reviewer', { required: true }), initial: r.assignee_id }, { ...date('due_on', 'Due date'), initial: r.due_on }],
    run: async (ctx, r, v) => {
      if ((await query(`select 1 from chart_audit_chart where agency_id = $1 and audit_id = $2 and staff_id = $3 and reviewed_at is null limit 1`, [ctx.agency.id, r.id, v.assignee_id])).length) throw badRequest('This person leads one of the Episodes in the audit. Choose another reviewer.');
      await endAllTasks(ctx, AU, r.id); await giveTask(ctx, AU, r, 'review', ['Complete the chart audit', 'Complete the chart audit'], String(v.assignee_id), (v.due_on as string) ?? null); return { patch: v, note: await personName(v.assignee_id) };
    },
  },
  { key: 'cancel', label: 'Cancel audit', danger: true, open: (r, ctx) => r.status === 'open' && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })], run: async (ctx, r, v) => { await endAllTasks(ctx, AU, r.id); return { patch: { status: 'cancelled' }, note: String(v.reason) }; } },
];

// ---------- Corrective action plans ----------
const CAP = 'corrective_plan'; const inCharge = (r: RecordRow, ctx: Ctx) => manages(ctx) || r.assignee_id === ctx.user.id;
export const planSteps: Step[] = [
  {
    key: 'close', label: 'Close plan', primary: true, open: async (r, ctx) => r.status === 'open' && manages(ctx) && (await openActions(ctx, 'plan_id', r.id)) === 0 && (await query(`select 1 from o_corrective_action where agency_id = $1 and plan_id = $2 and deleted_at is null and status = 'verified' limit 1`, [ctx.agency.id, r.id])).length > 0,
    asks: () => [{ ...area('close_note', 'Result', { required: true, help: 'What changed, and how you know.' }), rows: 5 }],
    run: async (ctx, r, v) => { await endAllTasks(ctx, CAP, r.id); return { patch: { ...v, status: 'closed', closed_on: agencyToday(ctx), closed_by: ctx.user.id } }; },
  },
  {
    key: 'due', label: 'Change due date', open: (r, ctx) => r.status === 'open' && manages(ctx), asks: (r) => [{ ...date('due_on', 'Due date', { required: true }), initial: r.due_on }, area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => { await planTask(ctx, { ...r, due_on: v.due_on as string }); return { patch: { due_on: v.due_on }, note: `${String(v.reason)}` }; },
  },
  { key: 'cancel', label: 'Cancel plan', danger: true, open: (r, ctx) => r.status === 'open' && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })], run: async (ctx, r, v) => {
    const left = await openActions(ctx, 'plan_id', r.id); if (left) throw badRequest(`Finish or cancel the open corrective actions first (${left}).`); await endAllTasks(ctx, CAP, r.id); return { patch: { status: 'cancelled', close_note: v.reason } };
  } },
];
export async function planTask(ctx: Ctx, r: RecordRow): Promise<void> { await endAllTasks(ctx, CAP, r.id); await giveTask(ctx, CAP, r, 'work', ['Finish the corrective action plan', 'Finish the corrective plan'], r.assignee_id as string, r.due_on ? String(r.due_on).slice(0, 10) : null, 'high'); }
/** Why the plan cannot be closed yet, said on its page. */
export async function planProblem(ctx: Ctx, r: RecordRow): Promise<string | null> {
  if (r.status !== 'open' || !inCharge(r, ctx)) return null; const [n] = await query<{ all: number; open: number; done: number }>(`select count(*) filter (where status <> 'cancelled')::int as all, count(*) filter (where status = 'open')::int as open, count(*) filter (where status = 'done')::int as done from o_corrective_action where agency_id = $1 and plan_id = $2 and deleted_at is null`, [ctx.agency.id, r.id]);
  return !n!.all ? 'Add the corrective actions of this plan.' : n!.open ? null : n!.done ? `Verify ${count(n!.done, 'corrective action')} before the plan can be closed.` : null;
}

// ---------- Actions ----------
const ANSWER = z.enum(['met', 'partly', 'not_met', 'na']); const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** The reviewer and the people who run compliance. */
const open = async (ctx: Ctx, id: string) => { const r = await getRecord(ctx, AU, id); if (!manages(ctx) && r.assignee_id !== ctx.user.id) throw forbidden('This audit is given to another person.'); return r; };
const stillOpen = (r: RecordRow) => { if (r.status !== 'open') throw conflict('This audit is finished and can no longer be changed.'); };

defineAction({
  name: 'start_chart_audit', title: 'Start a chart audit', effect: 'change', permission: ['compliance.manage'], description: 'Draws a sample of Episodes at random, or takes the ones chosen, and gives them to a reviewer with a checklist.',
  input: z.object({
    checklist_id: z.uuid().describe('The chart audit checklist.'), draw: z.enum(['random', 'targeted']).describe('At random, or Episodes chosen by hand.'), cases: z.enum(['open', 'enrolled', 'closed']).default('open').describe('Episodes open, enrolled or closed in the period. For a random draw.'),
    from: DAY.describe('First day of the period.'), to: DAY.describe('Last day of the period.'), program_id: z.uuid().nullish().describe('Only this program.'), staff_id: z.string().max(80).nullish().describe('Only Episodes of this lead care manager.'),
    per: z.enum(['total', 'staff', 'program']).default('total').describe('Whether the number of charts is for the whole audit, for each lead care manager or for each program.'), sample: z.number().int().min(1).max(100).default(10).describe('How many charts.'),
    episode_ids: z.array(z.uuid()).max(100).nullish().describe('The Episodes chosen by hand.'), reviewer_id: z.string().min(1).max(80).describe('The staff member who reviews the charts.'), due_on: DAY.nullish().describe('When the audit must be finished.'),
  }),
  run: async (ctx, i) => {
    if (i.to < i.from) throw fieldError('to', 'To date cannot be before From date.'); if (i.due_on && i.due_on < agencyToday(ctx)) throw fieldError('due_on', 'Due date: choose today or a later day.');
    if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.reviewer_id])).length) throw fieldError('reviewer_id', 'Reviewer: choose a person who works at the agency.');
    const checklist = await getRecord(ctx, 'chart_checklist', i.checklist_id); if (checklist.active === false) throw fieldError('checklist_id', 'This checklist is no longer in use.');
    const audit = await startAudit(ctx, { checklist, draw: i.draw, cases: i.cases, from: i.from, to: i.to, program_id: i.program_id, staff_id: i.staff_id, per: i.per, sample: i.sample, reviewer: i.reviewer_id, due_on: i.due_on ?? null, episodes: i.episode_ids ?? [] });
    return { audit_id: audit.id, number: audit.number, charts: audit.charts };
  },
});
interface Tally { met: number; partly: number; not_met: number; na: number }
const tally = (answers: Answer[]): Tally & { score: number | null } => ({ met: answers.filter((a) => a === 'met').length, partly: answers.filter((a) => a === 'partly').length, not_met: answers.filter((a) => a === 'not_met').length, na: answers.filter((a) => a === 'na').length, score: scoreOf(answers) });
defineAction({
  name: 'show_chart_audit', title: 'Open a chart audit', effect: 'read', permission: [], description: 'The charts of one audit with their answers and findings, and the results by question. Charts the person may not open read “Restricted”.', input: z.object({ audit_id: z.uuid().describe('The audit.') }),
  run: async (ctx, i) => {
    const r = await open(ctx, i.audit_id); const charts = await chartsOf(ctx, r.id); const questions = (r.questions as string[] | null) ?? []; const seen = await visibleIds(ctx, 'episode', charts.map((c) => c.episode_id));
    const names = new Map((await query<{ id: string; number: string; member: string; member_number: string; program: string | null; staff: string | null }>(`select e.id, e.number, concat_ws(' ', m.first_name, m.last_name) as member, m.number as member_number, (select ${programNameSql('p', 'e.member_id', 'e')} from o_program p where p.id = e.program_id) as program, (select name from "user" where id = c.staff_id) as staff
      from chart_audit_chart c join o_episode e on e.id = c.episode_id join o_member m on m.id = e.member_id where c.agency_id = $1 and c.audit_id = $2`, [ctx.agency.id, r.id])).map((x) => [x.id, x]));
    if (seen.size) await logRead(ctx, AU, r, `Chart audit opened, ${count(seen.size, 'member chart')}`);
    const done = charts.filter((c) => c.reviewed_at);
    return {
      questions, may_review: r.status === 'open' && (r.assignee_id === ctx.user.id || manages(ctx)), may_change: r.status === 'open' && manages(ctx),
      charts: charts.map((c) => { const n = seen.has(c.episode_id) ? names.get(c.episode_id) : undefined; return n ? { id: c.id, episode_id: c.episode_id, member_id: c.member_id, open: true, episode: n.number, member: n.member, member_number: n.member_number, program: n.program, staff: n.staff, own: c.staff_id === ctx.user.id, answers: c.answers, findings: c.findings, reviewed_at: c.reviewed_at, reviewed_by_name: c.reviewed_by_name, score: c.score } : { id: c.id, open: false, answers: {}, reviewed_at: c.reviewed_at, score: c.score }; }),
      by_question: questions.map((q, at) => ({ question: q, ...tally(done.map((c) => c.answers[String(at)]).filter((a): a is Answer => Boolean(a))) })),
    };
  },
});
const chartOf = async (ctx: Ctx, id: string) => { const [c] = await query<Chart>(`select * from chart_audit_chart where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!c) throw badRequest('This chart is no longer in the audit.'); const r = await open(ctx, c.audit_id); stillOpen(r); if (!(await visibleIds(ctx, 'episode', [c.episode_id])).size) throw forbidden('You cannot open this Episode. Replace the chart, or give the audit to somebody who can.'); return { c, r }; };
defineAction({
  name: 'save_chart_review', title: 'Save the review of one chart', effect: 'change', permission: [], description: 'The reviewer’s answers and findings for one chart of an audit. With done, every question needs an answer.',
  input: z.object({ chart_id: z.uuid().describe('The chart, from show_chart_audit.'), answers: z.record(z.string().regex(/^\d{1,2}$/), ANSWER).describe('By the position of the question, starting with 0.'), findings: z.string().trim().max(8000).nullish().describe('What was found.'), done: z.boolean().describe('The review of this chart is finished.') }),
  run: async (ctx, i) => {
    const { c, r } = await chartOf(ctx, i.chart_id); if (c.staff_id === ctx.user.id) throw forbidden('You lead this Episode, so another person must review it.');
    const questions = (r.questions as string[]) ?? []; const answers = Object.fromEntries(Object.entries(i.answers).filter(([k]) => Number(k) < questions.length));
    if (i.done && Object.keys(answers).length < questions.length) throw badRequest(`Answer every question first (${questions.length - Object.keys(answers).length} left).`);
    if (i.done && Object.values(answers).some((a) => a === 'not_met' || a === 'partly') && !i.findings) throw fieldError('findings', 'Findings: say what is missing.');
    await query(`update chart_audit_chart set answers = $3, findings = $4, score = $5, reviewed_at = $6, reviewed_by = $7, reviewed_by_name = $8 where agency_id = $1 and id = $2`, [ctx.agency.id, c.id, JSON.stringify(answers), i.findings || null, scoreOf(Object.values(answers)), i.done ? now() : null, i.done ? ctx.user.id : null, i.done ? ctx.user.name : null]);
    await recount(ctx, r.id); return { ok: true };
  },
});
defineAction({
  name: 'replace_audit_chart', title: 'Replace a chart in an audit', effect: 'change', permission: ['compliance.manage'], description: 'Takes a chart nobody reviewed out of an audit, with the reason, and draws another one at random.', input: z.object({ chart_id: z.uuid().describe('The chart.'), reason: z.string().trim().min(1, 'Reason is required.').max(500).describe('Why it is replaced.') }),
  run: async (ctx, i) => {
    const [c] = await query<Chart>(`select * from chart_audit_chart where agency_id = $1 and id = $2`, [ctx.agency.id, i.chart_id]); if (!c) throw badRequest('This chart is no longer in the audit.'); const r = await open(ctx, c.audit_id); stillOpen(r); if (c.reviewed_at) throw badRequest('This chart is reviewed already and stays in the audit.');
    const all = await chartsOf(ctx, r.id); const [next] = await drawn(ctx, { cases: String(r.cases ?? 'open'), from: String(r.period_from).slice(0, 10), to: String(r.period_to).slice(0, 10), program_id: (r.per === 'program' ? c.program_id : r.program_id) as string | null, staff_id: (r.per === 'staff' ? c.staff_id : r.staff_id) as string | null, per: 'total', sample: 1, reviewer: String(r.assignee_id), leave_out: all.map((x) => x.episode_id) });
    await query(`delete from chart_audit_chart where agency_id = $1 and id = $2`, [ctx.agency.id, c.id]); if (next) await put(ctx, r.id, [next]); await recount(ctx, r.id);
    await sysUpdate(ctx, AU, r.id, { steps: [...((r.steps as unknown[]) ?? []), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, step: 'replace', label: next ? 'Chart replaced' : 'Chart taken out', note: i.reason }] });
    return { replaced: Boolean(next) };
  },
});
defineAction({
  name: 'show_chart_audit_results', title: 'Chart audit results', effect: 'read', permission: ['compliance.manage'], description: 'Results of completed chart audits in a period, by lead care manager, program or question: charts reviewed and the percent met.',
  input: z.object({ from: DAY.describe('First day.'), to: DAY.describe('Last day.'), by: z.enum(['staff', 'program', 'question', 'audit']).default('staff').describe('How to count.'), checklist_id: z.uuid().nullish().describe('Only this checklist.') }),
  run: async (ctx, i) => {
    const rows = await query<{ audit_id: string; audit: string; questions: string[]; answers: Record<string, Answer>; staff: string | null; program: string | null; member_id: string }>(`select a.id as audit_id, a.name as audit, a.questions, c.answers, c.member_id, (select name from "user" where id = c.staff_id) as staff, (select ${programNameSql('p', 'c.member_id')} from o_program p where p.id = c.program_id) as program
      from chart_audit_chart c join o_chart_audit a on a.id = c.audit_id where c.agency_id = $1 and a.deleted_at is null and a.status = 'completed' and a.completed_on between $2::date and $3::date and c.reviewed_at is not null and ($4::uuid is null or a.checklist_id = $4)`, [ctx.agency.id, i.from, i.to, i.checklist_id ?? null]);
    const groups = new Map<string, { charts: number; answers: Answer[] }>(); const add = (key: string, answers: Answer[]) => { const g = groups.get(key) ?? { charts: 0, answers: [] }; g.charts += 1; g.answers.push(...answers); groups.set(key, g); };
    for (const r of rows) if (i.by === 'question') r.questions.forEach((q, at) => { const a = r.answers[String(at)]; if (a) add(q, [a]); }); else add((i.by === 'staff' ? r.staff ?? 'No lead care manager' : i.by === 'program' ? r.program ?? 'No program' : r.audit), Object.values(r.answers));
    return { charts: rows.length, rows: [...groups].map(([name, g]) => ({ name, charts: g.charts, ...tally(g.answers) })).sort((a, b) => (a.score ?? 101) - (b.score ?? 101) || a.name.localeCompare(b.name)) };
  },
});
