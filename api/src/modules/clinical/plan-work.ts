// What hangs on a care plan: its actions as tasks and as things for the member to do, finished together from either side; ratings of objectives with
// their history; reminders before a review; what a new authorization asks of the plan; the member's own summary; flexible funds; and the line from each
// need to the notes and charges. Precedents: Salesforce Health Cloud (care plan tasks), the "golden thread" view of behavioral health records.
import { taskSeenSql } from '../tasks/sensitive.js';
import { loadPerson } from '../messaging/people.js';
import { langOf } from '../messaging/rules.js';
import { assertMaySend, sendKey } from '../workforce/trainee-grants.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createTodo, onTodoVerified } from '../portal/service.js';
import { careManagerOf, closeTask, createTask, logEvent, notify, settingsOf, sysUpdate, todayOf } from './common.js';
import { count, phoneText } from '../../lib/words.js';
import { ownAssessmentOn } from '../planforms/assessment-choice.js';
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { addDays, toDay } from './rules.js';

type Row = Record<string, unknown>;
const FINISHED = ['done', 'cancelled'];
const actionKey = (id: unknown) => `care_plan_action:${String(id)}`;

/** The tasks, referrals and money that belong to the goals of a plan, as far as this person may see them. */
export async function workOf(ctx: Ctx, plan: Row, goals: Row[]): Promise<{ tasks: Row[]; referrals: Row[]; funds: Row[] }> {
  const lineages = goals.map((g) => String(g.lineage_id ?? g.id));
  const taskArgs: unknown[] = [ctx.agency.id, plan.id]; const taskSeen = taskSeenSql(ctx, 't', (v) => `$${taskArgs.push(v)}`);
  const [tasks, referrals, funds] = await Promise.all([
    ctx.can('task.view') ? query<Row>(`select t.id, t.subject, t.status, t.due_date::text as due_date, i.goal_id from o_task t join o_care_plan_intervention i on i.task_id = t.id and i.agency_id = t.agency_id where t.agency_id = $1 and i.care_plan_id = $2 and i.deleted_at is null and t.deleted_at is null and ${taskSeen} order by t.due_date nulls last`, taskArgs) : [],
    ctx.can('referral_out.view') && lineages.length ? query<Row>(`select r.id, r.number, r.service, r.status, r.loop_status, r.sent_on::text as sent_on, r.follow_up_date::text as follow_up_date, coalesce(r.organization_name, o.name) as organization, coalesce(g.lineage_id::text, g.id::text) as lineage from o_referral_out r join o_care_plan_goal g on g.id = r.goal_id left join o_organization o on o.id = r.organization_id
      where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and coalesce(g.lineage_id::text, g.id::text) = any($3::text[]) order by r.created_at desc`, [ctx.agency.id, plan.member_id, lineages]) : [],
    ctx.can('flex_fund.view') ? query<Row>(`select f.id, f.number, f.category, f.amount::float as amount, f.vendor, f.purpose, f.status, f.requested_on::text as requested_on, f.requested_by, f.approver_name, f.approved_at, f.decision_note, f.paid_on::text as paid_on, f.receipt_id, f.goal_id from o_flex_fund f join o_care_plan p on p.id = f.care_plan_id where f.agency_id = $1 and f.deleted_at is null and p.episode_id = $2 order by f.created_at desc`, [ctx.agency.id, plan.episode_id]) : [],
  ]);
  return { tasks, referrals, funds };
}

// ---------- Actions, tasks and to-dos are finished together ----------

/** After approval: what the member or a helper does becomes a to-do in the member website. Without an account staff see it there and record the answer after a call or visit. */
export async function afterApproval(ctx: Ctx, plan: RecordRow): Promise<void> {
  await closeTask(ctx, `care_plan_return:${plan.id}`);
  if (plan.prior_version_id) await closeTask(ctx, `care_plan_review:${String(plan.prior_version_id)}`);
  await query(`update o_task set status = 'done', completed_at = $3 where agency_id = $1 and episode_id = $2 and (source_key like 'care_plan_reauth:%' or source_key like 'care_plan_update:%') and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, plan.episode_id, now()]);
  const actions = await query<Row>(`select i.id, coalesce(i.lineage_id::text, i.id::text) as lineage, i.description, i.frequency, i.due_date, i.responsible_type from o_care_plan_intervention i join o_care_plan_goal g on g.id = i.goal_id
    where i.agency_id = $1 and i.care_plan_id = $2 and i.deleted_at is null and i.responsible_type in ('member', 'family') and i.status in ('planned', 'in_progress') and coalesce(g.withheld, false) = false`, [ctx.agency.id, plan.id]);
  const spanish = langOf((await loadPerson(ctx.agency.id, 'member', String(plan.member_id)))?.language) === 'es';
  for (const a of actions) {
    // One to-do for one action, whichever version of the plan it stands in.
    if ((await query(`select 1 from portal_todo where agency_id = $1 and source_key = $2 and status <> 'cancelled'`, [ctx.agency.id, actionKey(a.lineage)])).length) continue;
    await createTodo(ctx, String(plan.member_id), { kind: 'confirm', title: spanish ? 'De su plan de atención' : 'From your care plan', question: `${String(a.description)}${a.frequency ? ` (${String(a.frequency).toLowerCase()})` : ''}`, due_on: toDay(a.due_date), episode_id: String(plan.episode_id), source_key: actionKey(a.lineage) });
  }
}
/** The action as it stands in the plan in effect, or in the draft when there is none. */
const actionsBehind = (ctx: Ctx, where: string, value: unknown) => query<Row>(`select i.id, i.status, coalesce(i.lineage_id::text, i.id::text) as lineage from o_care_plan_intervention i join o_care_plan p on p.id = i.care_plan_id where i.agency_id = $1 and ${where} and i.deleted_at is null and p.deleted_at is null and p.status not in ('superseded', 'closed')`, [ctx.agency.id, value]);
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (type === 'created' || type === 'updated') {
    if (object === 'care_plan_intervention' && changes.status && FINISHED.includes(String(record.status))) {
      if (record.task_id) {
        const [task] = await query<{ status: string }>(`select status from o_task where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, record.task_id]);
        if (task && !FINISHED.includes(task.status)) await updateRecord(ctx, 'task', String(record.task_id), record.status === 'done' ? { status: 'done' } : { status: 'cancelled', cancel_reason: 'The care plan action was canceled' }, { system: true });
      }
      await query(`update portal_todo set status = $3, cancel_reason = case when $3 = 'cancelled' then 'The care plan action was canceled' end, updated_at = $4 where agency_id = $1 and source_key = $2 and status in ('open', 'returned', 'call_requested', 'reported')`, [ctx.agency.id, actionKey(record.lineage_id ?? record.id), record.status === 'done' ? 'done' : 'cancelled', now()]);
    }
    if (object === 'task' && changes.status) {
      if (record.status === 'done') for (const a of await actionsBehind(ctx, 'i.task_id = $2', record.id)) { if (!FINISHED.includes(String(a.status))) await sysUpdate(ctx, 'care_plan_intervention', String(a.id), { status: 'done', completed_on: todayOf(ctx) }, 'Its task was completed'); }
      // A task opened again was not finished after all.
      else if (changes.status.from === 'done' && record.status !== 'cancelled') for (const a of await actionsBehind(ctx, 'i.task_id = $2', record.id)) { if (a.status === 'done') await sysUpdate(ctx, 'care_plan_intervention', String(a.id), { status: 'in_progress', completed_on: null }, 'Its task was opened again'); }
      // A canceled task cancels no care: the action stays and can get a new task.
      else if (record.status === 'cancelled') for (const a of await actionsBehind(ctx, 'i.task_id = $2', record.id)) { if (!FINISHED.includes(String(a.status))) await sysUpdate(ctx, 'care_plan_intervention', String(a.id), { task_id: null }, 'Its task was canceled'); }
    }
    // A new authorization period asks for the plan again. A person starts the version; nothing is copied by itself.
    if (object === 'authorization' && record.type === 'reauthorization' && record.episode_id && record.status === 'approved' && (changes.status || type === 'created')) {
      const [plan] = await query<Row>(`select id, number, author_id from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status = 'active' limit 1`, [ctx.agency.id, record.episode_id]);
      // The plan was already asked for before the earlier period ended: that is the same work, with its own day.
      if (plan && !(await askedBefore(ctx, record))) {
        // The date and its source as the plan published them; without a published time the task has no date, and says so.
        const { clockSources, renewedPlanDue } = await import('../casework/due-dates.js'); const episode = await getRecord(ctx, 'episode', String(record.episode_id), { system: true });
        const due = await renewedPlanDue(ctx, episode, toDay(record.decision_on)); const source = (await clockSources(ctx.agency.id, episode)).care_plan_due;
        await createTask(ctx, { subject: 'Update the care plan for the new authorization period', description: [`Go over care plan ${String(plan.number)} with the member and start a new version.`, source?.text && `${source.label === 'PLAN' ? `Health plan document${source.checked ? '' : ', not confirmed for this agency'}` : 'Source'}: ${source.text}`, !due && 'No due date: the health plan published none, or the decision date is missing.'].filter(Boolean).join('\n'), due_date: due, assignee_id: (await careManagerOf(ctx, String(record.episode_id))) ?? (plan.author_id as string | null), member_id: String(record.member_id), episode_id: String(record.episode_id), type: 'review', source: 'Care plan', source_key: `care_plan_reauth:${record.id}` });
      }
    }
  }
});
onTodoVerified(async (ctx, todoId) => {
  const [todo] = await query<{ source_key: string | null; choice: string | null }>(`select source_key, response ->> 'choice' as choice from portal_todo where agency_id = $1 and id = $2`, [ctx.agency.id, todoId]);
  if (!todo?.source_key?.startsWith('care_plan_action:') || todo.choice !== 'correct') return;
  for (const a of await actionsBehind(ctx, 'coalesce(i.lineage_id::text, i.id::text) = $2', todo.source_key.slice('care_plan_action:'.length))) if (!FINISHED.includes(String(a.status))) await sysUpdate(ctx, 'care_plan_intervention', String(a.id), { status: 'done', completed_on: todayOf(ctx) }, 'The member reported it done, and staff confirmed');
});

/** The day the updated care plan is due before an authorization ends, counted back as the rule of the program and plan says. Null when no rule says so. */
export async function planUpdateDue(ctx: Ctx, at: { program_id: unknown; payer_id: unknown }, ends: string): Promise<{ due: string; days: number; source: string | null } | null> {
  const rule = await ruleFor(query, ctx.agency.id, at, 'plan_update_lead_days', todayOf(ctx)); const days = ruleNumber(rule); if (!days) return null;
  return { due: addBusinessDays(ends, -days, (await agencySetup(ctx.agency.id)).calendar), days, source: rule!.source };
}
/** Whether a renewal follows a period for which the updated plan was already asked for, open or done. */
async function askedBefore(ctx: Ctx, renewal: Row): Promise<boolean> {
  const from = toDay(renewal.start_date) ?? toDay(renewal.decision_on) ?? todayOf(ctx);
  return (await query(`select 1 from o_task t join o_authorization a on a.agency_id = t.agency_id and t.source_key = 'care_plan_update:' || a.id
    where t.agency_id = $1 and a.episode_id = $2 and a.id <> $3 and t.deleted_at is null and t.status <> 'cancelled' and a.end_date >= $4::date - 60 limit 1`, [ctx.agency.id, renewal.episode_id, renewal.id, from])).length > 0;
}
/** One task for each authorization that ends: update the care plan before it does. It comes with the first reminder of the agency's care plan reviews, and moves when the end of the authorization moves. */
export async function remindPlanUpdates(ctx: Ctx): Promise<number> {
  if (!(await ownAssessmentOn(ctx.agency.id))) return 0; const lead = Math.max(0, ...settingsOf(ctx).carePlanReminderDays); if (!lead) return 0; const today = todayOf(ctx); let made = 0;
  // The last period of each open case with a plan in force. A longer look ahead than any rule needs: the day itself is worked out below.
  const ending = await query<Row>(`select a.id, a.number, a.end_date::text as ends, a.member_id, a.episode_id, e.program_id, coalesce(e.payer_id, a.payer_id) as payer_id, e.care_manager_id, p.number as plan, p.author_id, (p.approved_at at time zone $3)::date::text as approved
    from o_authorization a join o_episode e on e.id = a.episode_id and e.deleted_at is null and e.stage = 'enrolled' join o_care_plan p on p.episode_id = e.id and p.deleted_at is null and p.status = 'active'
    where a.agency_id = $1 and a.deleted_at is null and a.status in ('approved', 'partial') and coalesce(a.type, 'initial') <> 'outreach' and a.end_date between $2::date and $2::date + 180
      and not exists (select 1 from o_authorization n where n.agency_id = a.agency_id and n.episode_id = a.episode_id and n.deleted_at is null and n.status in ('approved', 'partial') and coalesce(n.type, 'initial') <> 'outreach' and n.end_date > a.end_date)`, [ctx.agency.id, today, ctx.agency.timezone]);
  for (const a of ending) {
    const by = await planUpdateDue(ctx, { program_id: a.program_id, payer_id: a.payer_id }, String(a.ends)); if (!by) continue; const from = addDays(by.due, -lead); if (today < from) continue;
    const key = `care_plan_update:${String(a.id)}`; const [task] = await query<{ id: string; due: string | null; status: string }>(`select id, due_date::text as due, status from o_task where agency_id = $1 and source_key = $2 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, key]);
    if (task) { if (!FINISHED.includes(task.status) && task.due !== by.due) await updateRecord(ctx, 'task', task.id, { due_date: by.due }, { system: true }); continue; }
    if (a.approved && String(a.approved) >= from) continue; // A version approved since then is the update.
    await createTask(ctx, { subject: 'Update the care plan before the authorization ends', lines: [['Care plan', String(a.plan)], ['Authorization ends', String(a.ends)], ['Due', `${count(by.days, 'business day')} before it ends`], 'Go over the plan with the member and start a new version.'], due_date: by.due, assignee_id: (a.care_manager_id as string | null) ?? (a.author_id as string | null),
      member_id: String(a.member_id), episode_id: String(a.episode_id), type: 'review', source: 'Care plan', source_key: key, ...(by.source ? { deadline: { label: 'Updated care plan', source: by.source } } : {}) }); made += 1;
  }
  return made;
}

/** One task per review, made at the first reminder day. At the later ones it becomes urgent and its owner hears of it again. */
export async function remindPlanReviews(ctx: Ctx): Promise<number> {
  const days = [...settingsOf(ctx).carePlanReminderDays].sort((a, b) => b - a); if (!days.length) return 0; const today = todayOf(ctx); let made = 0;
  const due = await query<Row>(`select p.id, p.number, p.member_id, p.episode_id, p.author_id, p.review_due::text as review_due, e.care_manager_id from o_care_plan p join o_episode e on e.id = p.episode_id where p.agency_id = $1 and p.deleted_at is null and p.status = 'active' and p.review_due is not null and p.review_due <= $2::date and e.deleted_at is null and e.stage <> 'closed'`, [ctx.agency.id, addDays(today, days[0]!)]);
  for (const p of due) {
    const key = `care_plan_review:${String(p.id)}`; const [open] = await query<{ id: string; priority: string; assignee_id: string | null }>(`select id, priority, assignee_id from o_task where agency_id = $1 and source_key = $2 and due_date = $3::date and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, key, p.review_due]);
    const late = days.length > 1 && String(p.review_due) <= addDays(today, days.at(-1)!);
    if (!open) { await createTask(ctx, { subject: 'Review the care plan with the member', description: `Care plan ${String(p.number)}. Record the review on the plan, or start a new version when something changed.`, due_date: String(p.review_due), assignee_id: (p.care_manager_id as string | null) ?? (p.author_id as string | null), member_id: String(p.member_id), episode_id: String(p.episode_id), type: 'review', priority: late ? 'high' : 'normal', source: 'Care plan', source_key: key }); made += 1; }
    else if (late && open.priority === 'normal') { const [t] = await query(`select 1 from o_task where id = $1 and status not in ('done', 'cancelled')`, [open.id]); if (t) { await updateRecord(ctx, 'task', open.id, { priority: 'high' }, { system: true }); await notify(ctx, open.assignee_id, 'A care plan review is due soon', 'Open your tasks to see it.', '/tasks'); } }
  }
  return made;
}

// ---------- Ratings ----------

const RATINGS = ['not_started', 'in_progress', 'met', 'partly_met', 'not_met'] as const;
defineAction({
  name: 'rate_objective', title: 'Rate an objective', effect: 'change', permission: ['care_plan_goal.edit'], description: 'Records how far one objective of a care plan goal is. Every rating is kept with its date and author, so that the progress can be read later.',
  input: z.object({ goal_id: z.uuid().describe('The goal.'), objective: z.number().int().min(0).max(50).describe('Which objective, counted from 0.'), status: z.enum(RATINGS).describe('How far it is.'), value: z.string().trim().max(200).nullish().describe('What was measured, in the terms of the target.'), note: z.string().trim().max(1000).nullish().describe('A short note.') }),
  run: async (ctx, i) => {
    const goal = await getRecord(ctx, 'care_plan_goal', i.goal_id); const plan = await getRecord(ctx, 'care_plan', String(goal.care_plan_id), { system: true }); if (['superseded', 'closed', 'in_review'].includes(String(plan.status))) throw badRequest(plan.status === 'in_review' ? 'This plan is waiting for approval.' : 'This goal is on an older version of the plan. Rate it on the current one.');
    const list = [...((goal.objectives ?? []) as Row[])]; const o = list[i.objective]; if (!o) throw notFound('Objective');
    list[i.objective] = { ...o, status: i.status, ratings: [...((o.ratings ?? []) as Row[]), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, status: i.status, value: i.value || null, note: i.note || null }] };
    await sysUpdate(ctx, 'care_plan_goal', i.goal_id, { objectives: list }, 'Objective rated'); return { rated: true };
  },
});

// ---------- The member's own summary ----------

const SAY = {
  en: { title: 'Your care plan', goals: 'What we are working toward', you: 'What you will do', us: 'What your care team will do', others: 'What others will do', call: 'Call us if something should change:' },
  es: { title: 'Su plan de atención', goals: 'Lo que queremos lograr', you: 'Lo que usted hará', us: 'Lo que hará su equipo de atención', others: 'Lo que harán otras personas', call: 'Llámenos si algo debe cambiar:' },
};
async function summaryParts(ctx: Ctx, planId: string) {
  const plan = await getRecord(ctx, 'care_plan', planId); if (plan.status !== 'active') throw badRequest('The summary is sent from the approved plan.');
  const goals = await query<Row>(`select id, goal, withheld from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null and status not in ('met', 'discontinued') order by position nulls last, created_at`, [ctx.agency.id, planId]); const shown = goals.filter((g) => g.withheld !== true);
  const actions = shown.length ? await query<Row>(`select description, frequency, responsible_type from o_care_plan_intervention where agency_id = $1 and goal_id = any($2::uuid[]) and deleted_at is null and status in ('planned', 'in_progress') order by position nulls last, created_at`, [ctx.agency.id, shown.map((g) => g.id)]) : [];
  return { plan, goals: shown, left_out: goals.length - shown.length, actions };
}
defineAction({
  name: 'propose_plan_summary', title: 'Write the member’s summary', effect: 'read', permission: ['care_plan.edit'], description: 'Puts the goals and actions of the approved care plan into short words for the member, with headings in English or Spanish. The goals themselves stand as staff wrote them. Goals marked to be left out are not in it. Nothing is sent.',
  input: z.object({ care_plan_id: z.uuid().describe('The approved care plan.'), language: z.enum(['en', 'es']).default('en').describe('Language of the headings.') }),
  run: async (ctx, i) => {
    const { goals, actions, left_out } = await summaryParts(ctx, i.care_plan_id); const say = SAY[i.language]; const line = (a: Row) => `- ${String(a.description)}${a.frequency ? ` (${String(a.frequency).toLowerCase()})` : ''}`;
    const part = (title: string, rows: string[]) => (rows.length ? [`${title}:`, ...rows, ''] : []); const by = (...types: string[]) => actions.filter((a) => types.includes(String(a.responsible_type))).map(line);
    return { title: say.title, left_out, text: [...part(say.goals, goals.map((g) => `- ${String(g.goal)}`)), ...part(say.you, by('member')), ...part(say.us, by('staff')), ...part(say.others, by('family', 'outside_provider')), ...(ctx.agency.phone ? [`${say.call} ${phoneText(ctx.agency.phone)}`] : [])].join('\n').trim() };
  },
});
defineAction({
  name: 'send_plan_summary', title: 'Send the plan to the member', effect: 'final', permission: ['care_plan.edit'], description: 'Puts the plain summary of the approved care plan on the member’s website for them to read, and records that the plan was shared. The member confirms that they read it.',
  input: z.object({ care_plan_id: z.uuid().describe('The approved care plan.'), language: z.enum(['en', 'es']).describe('Language of the text.'), text: z.string().trim().min(10, 'Write the text the member will read.').max(2000, 'Use 2,000 characters or fewer.').describe('The text, as the person checked it.') }),
  run: async (ctx, i) => {
    await assertMaySend(ctx, 'care_plan', i.care_plan_id); const { plan, goals, left_out } = await summaryParts(ctx, i.care_plan_id); if (!goals.length && left_out) throw badRequest('Every open goal is marked to be left out of the member’s copy.');
    const title = SAY.en.title; const { id } = await createTodo(ctx, String(plan.member_id), { kind: 'review', title: i.language === 'es' ? SAY.es.title : title, detail: i.text, ...(i.language === 'es' ? { in_spanish: { title: SAY.es.title } } : {}), source_key: `care_plan_summary:${plan.id}` });
    await sysUpdate(ctx, 'care_plan', String(plan.id), { summary_shared_at: now().toISOString(), summary_shared_how: i.language === 'es' ? 'Sent to the member website in Spanish' : 'Sent to the member website' });
    await logEvent(ctx, 'care_plan', plan, 'update', 'Sent the plan summary to the member website'); await closeTask(ctx, sendKey('care_plan', String(plan.id))); return { todo_id: id };
  },
});

// ---------- From the need to the charge ----------

defineAction({
  name: 'care_plan_thread', title: 'Needs, notes and charges', effect: 'read', permission: ['care_plan.view'], description: 'Shows, for one care plan, each need with where it was found, the goal written for it, the notes that worked on the goal and the charges made from those notes.',
  input: z.object({ care_plan_id: z.uuid().describe('The care plan.') }),
  run: async (ctx, i) => {
    const plan = await getRecord(ctx, 'care_plan', i.care_plan_id); const goals = await query<Row>(`select id, coalesce(lineage_id::text, id::text) as lineage, domain, problem, need_status, goal, status, found_in from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position nulls last, created_at`, [ctx.agency.id, plan.id]);
    const money = ctx.can('service_line.view'); const notes = ctx.can('note.view') && goals.length ? await query<Row>(`select n.id, n.number, n.service_date::text as service_date, n.type, n.status, n.signed_at is not null as signed, n.billable, coalesce(g.lineage_id::text, g.id::text) as lineage
      from o_note n cross join lateral jsonb_array_elements(case when jsonb_typeof(n.goal_links) = 'array' then n.goal_links else '[]'::jsonb end) as l(link) join o_care_plan_goal g on g.id::text = l.link ->> 'goal_id' and g.agency_id = n.agency_id
      where n.agency_id = $1 and n.member_id = $2 and n.deleted_at is null and coalesce(n.sensitive, false) = false and n.status not in ('superseded', 'entered_in_error') order by n.service_date desc limit 500`, [ctx.agency.id, plan.member_id]) : [];
    const charges = money && notes.length ? await query<Row>(`select id, number, note_id, status, service_code, charge::float as charge from o_service_line where agency_id = $1 and note_id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, notes.map((n) => n.id)]) : [];
    return { number: plan.number, member_id: plan.member_id, sees_charges: money, rows: goals.map((g) => ({ ...g, notes: notes.filter((n) => n.lineage === g.lineage).map((n) => ({ ...n, charges: charges.filter((c) => c.note_id === n.id) })) })) };
  },
});
defineAction({
  name: 'assessment_findings', title: 'Findings of the assessment', effect: 'read', permission: ['care_plan.view'], description: 'Lists the needs that the signed assessment of a case found, so that a goal can say which finding it answers.',
  input: z.object({ episode_id: z.uuid().describe('The case.') }),
  run: async (ctx, i) => { const { findingsOf } = await import('./plan-start.js'); return { findings: await findingsOf(ctx, i.episode_id) }; },
});

// ---------- Flexible funds ----------

async function fund(ctx: Ctx, id: string, ...states: string[]): Promise<RecordRow> { const f = await getRecord(ctx, 'flex_fund', id); if (!states.includes(String(f.status))) throw conflict('This entry was already approved or declined.'); return f; }
defineAction({
  name: 'request_flex_funds', title: 'Request flexible funds', effect: 'change', permission: ['flex_fund.create'], description: 'Asks for money for one member as part of the care plan. Another person approves it.',
  input: z.object({ care_plan_id: z.uuid().describe('The care plan.'), goal_id: z.uuid().nullish().describe('The goal it serves.'), category: z.string().max(60).describe('Category.'), amount: z.number().positive('Enter the amount.').max(1_000_000).describe('Amount in dollars.'), vendor: z.string().trim().min(1, 'Vendor is required.').max(200).describe('Who is paid.'), purpose: z.string().trim().max(1000).nullish().describe('What it is for.') }),
  run: async (ctx, i) => {
    const plan = await getRecord(ctx, 'care_plan', i.care_plan_id); if (['superseded', 'closed'].includes(String(plan.status))) throw badRequest('This version of the plan is no longer current.'); if (i.goal_id) { const g = await getRecord(ctx, 'care_plan_goal', i.goal_id); if (g.care_plan_id !== plan.id) throw fieldError('goal_id', 'Choose a goal of this plan.'); }
    const f = await createRecord(ctx, 'flex_fund', { member_id: plan.member_id, episode_id: plan.episode_id, care_plan_id: plan.id, goal_id: i.goal_id ?? null, category: i.category, amount: i.amount, vendor: i.vendor, purpose: i.purpose || null });
    const { supervisorOf } = await import('./common.js'); const approver = await supervisorOf(ctx, ctx.user.id, String(plan.episode_id));
    await createTask(ctx, { subject: 'Approve or decline the flexible funds request', lines: [['Request', String(f.number)]], assignee_id: approver, member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'review', source: 'Care plan', source_key: `flex_fund:${f.id}:decide` }); return { id: f.id, number: f.number };
  },
});
defineAction({
  name: 'decide_flex_funds', title: 'Approve or decline flexible funds', effect: 'final', permission: ['notes.approve_funds'], description: 'Approves or declines a request for flexible funds. The person who asked cannot decide.',
  input: z.object({ id: z.uuid().describe('The entry.'), decision: z.enum(['approved', 'declined']).describe('The decision.'), note: z.string().trim().max(1000).nullish().describe('A note. Needed when it is declined.') }),
  run: async (ctx, i) => {
    const f = await fund(ctx, i.id, 'requested'); if (f.requested_by === ctx.user.id) throw forbidden('Someone else must decide your own request.'); if (i.decision === 'declined' && !i.note) throw fieldError('note', 'Reason for declining is required.');
    await sysUpdate(ctx, 'flex_fund', i.id, { status: i.decision, approver_id: ctx.user.id, approver_name: ctx.user.name, approved_at: now().toISOString(), decision_note: i.note || null }); await closeTask(ctx, `flex_fund:${i.id}:decide`); await logEvent(ctx, 'flex_fund', f, 'approve', i.decision === 'approved' ? 'Approved' : 'Declined');
    await notify(ctx, f.requested_by as string, i.decision === 'approved' ? 'Your flexible funds request was approved' : 'Your flexible funds request was declined', 'Open the care plan to see it.', `/care-plans/${String(f.care_plan_id)}`); return { status: i.decision };
  },
});
defineAction({
  name: 'pay_flex_funds', title: 'Mark flexible funds paid', effect: 'change', permission: ['flex_fund.edit'], description: 'Records that approved flexible funds were paid, with the date and the receipt when there is one. It moves no money.',
  input: z.object({ id: z.uuid().describe('The entry.'), paid_on: z.iso.date().describe('Date paid.'), receipt_id: z.uuid().nullish().describe('The receipt, filed as a document of the member.') }),
  run: async (ctx, i) => {
    const f = await getRecord(ctx, 'flex_fund', i.id); if (f.status !== 'approved' || !f.approver_id) throw badRequest('Only an approved entry can be marked paid.'); if (i.paid_on > todayOf(ctx)) throw fieldError('paid_on', 'Date paid cannot be in the future.');
    if (i.receipt_id) { const d = await getRecord(ctx, 'document', i.receipt_id); if (d.member_id !== f.member_id) throw fieldError('receipt_id', 'Choose a document of this member.'); }
    await sysUpdate(ctx, 'flex_fund', i.id, { status: 'paid', paid_on: i.paid_on, paid_by: ctx.user.id, ...(i.receipt_id ? { receipt_id: i.receipt_id } : {}) }); return { status: 'paid' };
  },
});
