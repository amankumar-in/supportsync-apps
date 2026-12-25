// The one line that leads a member's page, the members list and the assistant's answer: what really holds the case up, never simply the oldest date. The order:
//   0. an open task about somebody's safety, late or not,  1. an urgent or important task that is late,  2. what the case itself waits for, when it is near, late or before enrollment (next-step.ts, read from the records),
//   3. other work that is late,  4. what the case waits for later on,  5. the next open task.
// A task that only asks to record something ("Was the referral sent?") holds nobody up, and a charge on hold (billing/blockers.ts) waits in billing, not in the care of the member: both come after the work. Precedent: the "next best action" of a Salesforce care plan, which ranks by impact before date.
import { addDays } from '../../lib/agency-date.js';
import { usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { CRISIS } from '../crisis/rule.js';
import type { Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { nextStep, type NextStep, type Work } from './next-step.js';

export type Lead = NextStep & { due: string | null; /** The member's name when the title may repeat it, for a screen that hides names. */ name?: string | null };
export interface CaseWork { assessment: Work & { planName: string | null }; plan: Work; last: string | null }

const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
/** So many days before its date a step of the case comes before other work that is late. */
const NEAR_DAYS = 7;
/** Which piece of work a step of the case is (tasks/same-work.ts): its task says the same thing, so it is not told beside it. */
const workOf = (key: string): string | null => (key.startsWith('assessment') ? 'assessment' : key.startsWith('plan_') ? 'care_plan' : key.startsWith('authorization') ? 'authorization_request' : key === 'coverage' ? 'coverage_check' : key === 'enroll' ? 'enrollment' : null);

interface Ranked { task: RecordRow; due: string | null; work: string | null; weight: 0 | 1 | 2 }
async function openTasks(ctx: Ctx, memberId: string): Promise<Ranked[]> {
  const tasks = await listRecords(ctx, 'task', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 30 }).then((r) => r.records).catch(ifMissing([] as RecordRow[]));
  const steps = tasks.length ? await query<{ task_id: string; kind: string; work: string | null }>(`select task_id, kind, work from wf_step where agency_id = $1 and task_id = any($2::uuid[])`, [ctx.agency.id, tasks.map((t) => t.id)]) : []; const of = new Map(steps.map((s) => [s.task_id, s]));
  return tasks.map((task) => { const step = of.get(String(task.id)); return { task, due: day(task.due_date), work: step?.work ?? null, weight: ['urgent', 'high'].includes(String(task.priority)) ? 0 : step && (step.work === 'was_sent' || (step.kind === 'decision' && !step.work)) ? 2 : String(task.source_key ?? '').startsWith('blocker:') ? 2 : 1 }; });
}
async function fromTask(x: Ranked, today: string): Promise<Lead> {
  const t = x.task; const late = Boolean(x.due && x.due < today); const [who] = late && t.assignee_id ? await query<{ name: string }>(`select name from "user" where id = $1`, [t.assignee_id]) : [];
  return { key: late ? 'late_task' : 'task', tone: late ? 'bad' : x.due === today ? 'warn' : 'here', title: String(t.subject), detail: late ? `Due ${usDays(x.due!)}${t.assignee_id ? `, ${who?.name ?? 'Unknown person'}` : ', not assigned'}.` : null, link: `/tasks?task=${String(t.id)}`, action: 'Open task', due: x.due, name: (t._labels as Record<string, string | null> | undefined)?.member_id ?? null };
}
/** An open task about somebody's safety comes before everything else, late or not. */
async function fromSafety(x: Ranked): Promise<Lead> {
  const t = x.task; const [who] = t.assignee_id ? await query<{ name: string }>(`select name from "user" where id = $1`, [t.assignee_id]) : [];
  return { ...await fromTask(x, x.due ?? ''), key: 'safety_task', tone: 'bad', detail: `${x.due ? `Urgent. Due ${usDays(x.due)}` : 'Urgent'}${t.assignee_id ? `, ${who?.name ?? 'Unknown person'}` : ', not assigned'}.` };
}

/** What leads this member. `episode` is the open case, when there is one. */
export async function leadFor(ctx: Ctx, memberId: string, episode: RecordRow | null, work: CaseWork | null, today: string): Promise<Lead | null> {
  const step = episode && work ? await nextStep(ctx, episode, today, work) : null; const same = step ? workOf(step.key) : null; const tasks = await openTasks(ctx, memberId);
  const safety = tasks.find((x) => x.task.source === CRISIS); if (safety) return fromSafety(safety);
  const lead: Lead | null = step ? { ...step, due: step.due ?? null } : null; const late = tasks.filter((x) => x.due && x.due < today && !(same && x.work === same));
  const first = (weight: number) => late.find((x) => x.weight === weight); const urgent = first(0); if (urgent) return fromTask(urgent, today);
  // Before enrollment and while a case is closing, the step of the case is what everything else waits for. So is one whose own task is already late.
  const near = lead && (String(episode!.stage ?? 'referral') !== 'enrolled' || lead.tone === 'bad' || !lead.due || lead.due <= addDays(today, NEAR_DAYS) || tasks.some((x) => x.work === same && x.due && x.due < today));
  if (near) return lead; const other = first(1); if (other) return fromTask(other, today); if (lead) return lead;
  const next = first(2) ?? tasks.find((x) => x.weight < 2 && x.due) ?? tasks.find((x) => x.due) ?? tasks[0]; return next ? fromTask(next, today) : null;
}
