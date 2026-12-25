// The one line that leads a member's page, the members list and the assistant's answer: the work that is late, else the work that is due first. The order:
//   0. an open task about somebody's safety, late or not,
//   1. what is late: an urgent or important task, then what the case itself waits for (next-step.ts, read from the records), then other work, and the earliest day first,
//   2. what is due first, a step of the case or a task. A step without a day is work for now: it stands behind what is due today and before what is due later.
// A task that only asks to record something ("Was the referral sent?") holds nobody up, and a charge on hold (billing/blockers.ts) waits in billing, not in the care of the member: both come after the work, and `late` counts them.
// One piece of work has one last day: that of its open task, wherever it is shown. The day the plan or the state sets stands in the details when it is another one. Without a task the step has that day itself.
// Precedent: the "next best action" of a Salesforce care plan.
import { usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { CRISIS } from '../crisis/rule.js';
import type { Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { workOfKey } from '../tasks/same-work.js';
import { clockSources } from './due-dates.js';
import { nextStep, type NextStep, type Work } from './next-step.js';

export type Lead = NextStep & { due: string | null; /** The member's name when the title may repeat it, for a screen that hides names. */ name?: string | null; /** Whose work it is, when it is not the reader's own. */ who: string | null; /** The open task that is this work, when there is one: its day is the day shown. */ task_id: string | null; /** How many other tasks of the member are late. */ late: number };
export interface CaseWork { assessment: Work & { planName: string | null }; plan: Work; last: string | null }

const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
/** The task that is the same piece of work as a step of the case: by its work (tasks/same-work.ts), or by the key of the workflow step that asks for it. */
const TASK_OF: Array<{ step: RegExp; work?: string; at?: string[] }> = [
  { step: /^assessment_review$/, at: ['f_rev'] }, { step: /^assessment_/, work: 'assessment' }, { step: /^plan_review$/, at: ['g_rev'] }, { step: /^plan_/, work: 'care_plan' },
  { step: /^authorization$/, work: 'authorization_request' }, { step: /^authorization_waiting$/, at: ['e_d2', 'e_d1'] }, { step: /^coverage$/, work: 'coverage_check', at: ['b_elig', 'b_eligdec'] }, { step: /^enroll$/, work: 'enrollment', at: ['d_enroll'] },
  { step: /^care_manager$/, at: ['b_assign'] }, { step: /^qualification$/, at: ['b_pof'] }, { step: /^agreement$/, at: ['c_d2'] }, { step: /^reach$/, at: ['c_attempt'] }, { step: /^unable_to_reach$/, at: ['c_utr'] }, { step: /^consent$/, at: ['d_sign', 'd_choice'] }, { step: /^service$/, at: ['d_first'] },
];
interface OwnTask { id: string; due: string | null; assignee_id: string | null; name: string | null }
/** Its open tasks, the earliest first. Only days and names are read, no words, so the day is the same for somebody who does not see the task. */
async function tasksOf(agencyId: string, episodeId: string, key: string): Promise<OwnTask[]> {
  const of = TASK_OF.find((x) => x.step.test(key)); if (!of) return [];
  const rows = await query<OwnTask & { source_key: string | null; step_key: string | null; work: string | null }>(`select t.id, to_char(t.due_date, 'YYYY-MM-DD') as due, t.assignee_id, u.name, t.source_key, s.step_key, s.work from o_task t left join wf_step s on s.task_id = t.id and s.agency_id = t.agency_id left join "user" u on u.id = t.assignee_id
    where t.agency_id = $1 and t.episode_id = $2 and t.deleted_at is null and t.status in ('open', 'in_progress', 'waiting') order by t.due_date nulls last, t.created_at`, [agencyId, episodeId]);
  return rows.filter((t) => (of.work && (t.work === of.work || (t.source_key && workOfKey(t.source_key, episodeId)?.key === of.work))) || (t.step_key && of.at?.includes(t.step_key)));
}
/** The day that the plan or the state sets for a step, with where it comes from, when the task has another one. */
const LIMIT: Array<[RegExp, 'assessment_due' | 'care_plan_due', string]> = [[/^assessment_/, 'assessment_due', 'Assessment'], [/^plan_/, 'care_plan_due', 'Care plan']];

interface Ranked { task: RecordRow; due: string | null; work: string | null; weight: 0 | 1 | 2 }
async function openTasks(ctx: Ctx, memberId: string): Promise<Ranked[]> {
  const tasks = await listRecords(ctx, 'task', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 30 }).then((r) => r.records).catch(ifMissing([] as RecordRow[]));
  const steps = tasks.length ? await query<{ task_id: string; kind: string; work: string | null }>(`select task_id, kind, work from wf_step where agency_id = $1 and task_id = any($2::uuid[])`, [ctx.agency.id, tasks.map((t) => t.id)]) : []; const of = new Map(steps.map((s) => [s.task_id, s]));
  return tasks.map((task) => { const step = of.get(String(task.id)); return { task, due: day(task.due_date), work: step?.work ?? null, weight: ['urgent', 'high'].includes(String(task.priority)) ? 0 : step && (step.work === 'was_sent' || (step.kind === 'decision' && !step.work)) ? 2 : String(task.source_key ?? '').startsWith('blocker:') ? 2 : 1 }; });
}
const nameOf = async (id: unknown): Promise<string | null> => (id ? (await query<{ name: string }>(`select name from "user" where id = $1`, [id]))[0]?.name ?? null : null);
async function fromTask(ctx: Ctx, x: Ranked, today: string): Promise<Omit<Lead, 'late'>> {
  const t = x.task; const late = Boolean(x.due && x.due < today); const name = await nameOf(t.assignee_id);
  // Work that is not late still says its day, and whose it is when it is somebody else's: the page says what the case waits for.
  const other = t.assignee_id && t.assignee_id !== ctx.user.id ? name ?? 'Unknown person' : !t.assignee_id ? 'not assigned' : null;
  const waits = x.due || other ? `${[x.due ? `Due ${x.due === today ? 'today' : usDays(x.due)}` : null, other].filter(Boolean).join(', ')}.` : null;
  return { key: late ? 'late_task' : 'task', tone: late ? 'bad' : x.due === today ? 'warn' : 'here', title: String(t.subject), detail: late ? `Due ${usDays(x.due!)}${t.assignee_id ? `, ${name ?? 'Unknown person'}` : ', not assigned'}.` : waits, link: `/tasks?task=${String(t.id)}`, action: 'Open task', due: x.due, name: (t._labels as Record<string, string | null> | undefined)?.member_id ?? null, who: t.assignee_id && t.assignee_id !== ctx.user.id ? name : null, task_id: String(t.id) };
}
/** A step of the case with the day and the person of its task. */
async function fromStep(ctx: Ctx, step: NextStep, episode: RecordRow, own: OwnTask | undefined, today: string): Promise<Omit<Lead, 'late'>> {
  const due = own?.due ?? step.due ?? null; const to = own?.assignee_id ?? (step.key === 'care_manager' ? null : episode.care_manager_id); const who = to && to !== ctx.user.id ? own?.name ?? (await nameOf(to)) : null;
  const limit = LIMIT.find(([key]) => key.test(step.key)); const last = limit && day(episode[limit[1]]); let detail = step.detail;
  if (limit && last && last !== due) { const from = (await clockSources(ctx.agency.id, episode))[limit[1]]?.text; detail = `The ${limit[2].toLowerCase()} is due by ${usDays(last)}${from ? `: ${from.replace(/\.$/, '')}` : ''}.`; }
  // The day stands first in the details, as on a late task.
  if (due && !detail?.startsWith('Due ')) detail = [`Due ${usDays(due)}.`, detail].filter(Boolean).join(' ');
  return { ...step, detail, due, tone: due && due < today ? 'bad' : due && step.tone === 'bad' && !(last && last < today) ? 'warn' : step.tone, who, task_id: own?.id ?? null };
}
/** An open task about somebody's safety comes before everything else, late or not. */
async function fromSafety(ctx: Ctx, x: Ranked): Promise<Omit<Lead, 'late'>> {
  const t = x.task; const name = await nameOf(t.assignee_id);
  return { ...await fromTask(ctx, x, x.due ?? ''), key: 'safety_task', tone: 'bad', detail: `${x.due ? `Urgent. Due ${usDays(x.due)}` : 'Urgent'}${t.assignee_id ? `, ${name ?? 'Unknown person'}` : ', not assigned'}.` };
}

/** What leads this member. `episode` is the open case, when there is one. */
export async function leadFor(ctx: Ctx, memberId: string, episode: RecordRow | null, work: CaseWork | null, today: string): Promise<Lead | null> {
  const step = episode && work ? await nextStep(ctx, episode, today, work) : null; const own = step ? await tasksOf(ctx.agency.id, String(episode!.id), step.key) : []; const same = new Set(own.map((t) => t.id));
  const tasks = (await openTasks(ctx, memberId)).filter((x) => !same.has(String(x.task.id))); const lead = step ? await fromStep(ctx, step, episode!, own[0], today) : null;
  const late = tasks.filter((x) => x.due && x.due < today);
  const safety = tasks.find((x) => x.task.source === CRISIS); if (safety) return { ...await fromSafety(ctx, safety), late: late.length - (late.includes(safety) ? 1 : 0) };
  const first = (weight: number) => late.find((x) => x.weight === weight); const told = (l: Omit<Lead, 'late'>, x?: Ranked): Lead => ({ ...l, late: late.length - (x && late.includes(x) ? 1 : 0) });
  const isLate = Boolean(lead?.due && lead.due < today); const overdue = first(0) ?? (isLate ? null : first(1)); if (overdue) return told(await fromTask(ctx, overdue, today), overdue); if (lead && isLate) return told(lead);
  const next = tasks.find((x) => x.weight < 2 && x.due); if (lead && !(next && (lead.due ? next.due! < lead.due : next.due! <= today))) return told(lead);
  const other = next ?? first(2) ?? tasks.find((x) => x.due) ?? tasks[0]; return other ? told(await fromTask(ctx, other, today), other) : null;
}
