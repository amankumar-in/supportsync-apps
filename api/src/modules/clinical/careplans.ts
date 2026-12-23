// Care plans: one versioned plan per episode with needs, goals, actions and the care team;
// member participation and signature; supervisor approval; review cycle; version comparison;
// goal progress; tasks from actions; the agency's goal and action library.
import { assessmentSource, finalPlanAssessment } from '../planforms/assessment.js';
import { randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { createRecord, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeReview, createTask, logEvent, openReview, settingsOf, signerOf, sysCreate, sysUpdate, todayOf } from './common.js';
import { addDays, addMonths, carePlanDomains, carePlanProblems, clampPercent, diffCarePlans, hashOf, toDay, type PlanItem, type PlanSnapshot } from './rules.js';

type Row = Record<string, unknown>;
const goalCopy = ['domain', 'problem', 'goal', 'member_words', 'specific', 'measurable', 'achievable', 'relevant', 'time_bound', 'start_date', 'target_date', 'status', 'progress_pct', 'priority', 'strengths', 'barriers', 'objectives', 'core_services', 'diagnosis_id', 'met_on', 'progress_log', 'position'];
const actionCopy = ['description', 'responsible_type', 'responsible_user_id', 'responsible_name', 'care_team_member_id', 'frequency', 'start_date', 'due_date', 'status', 'completed_on', 'task_id', 'notes', 'position'];
const planCopy = ['start_date', 'review_cycle_months', 'summary', 'strengths', 'barriers', 'member_words', 'domains', 'assessment_id'];

// Goals and actions belong to one version of a plan: they go with it when it is deleted, and come back with it.
const PARTS = ['o_care_plan_goal', 'o_care_plan_intervention'];
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'care_plan') return;
  if (type === 'deleted') for (const t of PARTS) await query(`update ${t} set deleted_at = $3, updated_at = $3 where agency_id = $1 and care_plan_id = $2 and deleted_at is null`, [ctx.agency.id, record.id, now()]);
  if (type === 'restored') {
    const [gone] = await query<{ at: Date }>(`select at from audit_log where agency_id = $1 and object = 'care_plan' and record_id::text = $2 and action = 'delete' order by at desc limit 1`, [ctx.agency.id, record.id]);
    if (gone) for (const t of PARTS) await query(`update ${t} set deleted_at = null, updated_at = $4 where agency_id = $1 and care_plan_id = $2 and deleted_at >= $3::timestamptz - interval '2 seconds'`, [ctx.agency.id, record.id, gone.at, now()]);
  }
});
/** Plans deleted before their goals went with them. Runs at start and finds nothing afterwards. */
export async function removePartsOfDeletedPlans(): Promise<void> {
  for (const t of PARTS) await query(`update ${t} x set deleted_at = p.deleted_at from o_care_plan p where p.id = x.care_plan_id and p.agency_id = x.agency_id and p.deleted_at is not null and x.deleted_at is null`);
}

async function children(ctx: Ctx, planId: string): Promise<{ goals: Row[]; interventions: Row[] }> {
  const [goals, interventions] = await Promise.all([
    query<Row>(`select * from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position asc nulls last, created_at asc`, [ctx.agency.id, planId]),
    query<Row>(`select i.*, u.name as responsible_user_name from o_care_plan_intervention i left join "user" u on u.id = i.responsible_user_id where i.agency_id = $1 and i.care_plan_id = $2 and i.deleted_at is null order by i.position asc nulls last, i.created_at asc`, [ctx.agency.id, planId]),
  ]);
  return { goals, interventions };
}

function snapshotOf(plan: Row, goals: Row[], interventions: Row[]): PlanSnapshot {
  const lineageOfGoal = new Map(goals.map((g) => [String(g.id), String(g.lineage_id ?? g.id)]));
  return {
    plan: Object.fromEntries(['start_date', 'review_cycle_months', 'summary', 'strengths', 'barriers', 'member_words', 'domains', 'participation_method', 'participants', 'member_participated', 'participation_date'].map((k) => [k, plan[k] ?? null])),
    goals: goals.map((g) => ({ ...Object.fromEntries(goalCopy.filter((k) => k !== 'progress_log' && k !== 'position').map((k) => [k, g[k] ?? null])), lineage_id: String(g.lineage_id ?? g.id) })) as PlanItem[],
    interventions: interventions.map((i) => ({ ...Object.fromEntries(actionCopy.filter((k) => !['task_id', 'position', 'notes'].includes(k)).map((k) => [k, i[k] ?? null])), lineage_id: String(i.lineage_id ?? i.id), goal_lineage_id: lineageOfGoal.get(String(i.goal_id)) ?? null })) as PlanItem[],
  };
}

export async function getCarePlan(ctx: Ctx, id: string) {
  const plan = await getRecord(ctx, 'care_plan', id, { audit: true });
  const { goals, interventions } = await children(ctx, id);
  const team = await query<Row>(`select t.*, c.status as consent_status, c.expires_on as consent_expires_on from o_care_team_member t left join o_consent c on c.id = t.consent_id where t.agency_id = $1 and t.member_id = $2 and t.deleted_at is null and coalesce(t.active, true) order by t.kind, t.name`, [ctx.agency.id, plan.member_id]);
  const versions = await query<Row>(`select id, number, version, status, approved_at, superseded_on, change_reason from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, plan.episode_id]);
  // The notes that worked on each goal, in any version of the plan (a goal keeps its lineage across versions).
  const goalNotes = ctx.can('note.view') ? await query<Row>(
    `select n.id, n.number, to_char(n.service_date, 'YYYY-MM-DD') as service_date, n.type, n.status, l.link ->> 'progress_note' as progress_note, (l.link ->> 'progress_pct')::numeric as progress_pct, coalesce(g.lineage_id::text, g.id::text) as lineage
       from o_note n cross join lateral jsonb_array_elements(case when jsonb_typeof(n.goal_links) = 'array' then n.goal_links else '[]'::jsonb end) as l(link)
       join o_care_plan_goal g on g.id::text = l.link ->> 'goal_id' and g.agency_id = n.agency_id
      where n.agency_id = $1 and n.deleted_at is null and n.member_id = $2 and coalesce(n.sensitive, false) = false order by n.service_date desc limit 300`, [ctx.agency.id, plan.member_id]) : [];
  const snapshot = snapshotOf(plan, goals, interventions);
  const noNeed = (plan.domains ?? {}) as Record<string, string>;
  const covered = new Set(goals.map((g) => String(g.domain)));
  const today = todayOf(ctx);
  return {
    plan, team, versions,
    goals: goals.map((g): Row & { interventions: Row[]; notes: Row[] } => ({ ...g, interventions: interventions.filter((i) => i.goal_id === g.id), notes: goalNotes.filter((n) => n.lineage === String(g.lineage_id ?? g.id)) })),
    // Each state care plan area has a goal or a recorded "no need identified".
    domainCoverage: carePlanDomains.map(([key, label]) => ({ key, label, state: covered.has(key) ? 'goal' : noNeed[key] === 'no_need' ? 'no_need' : 'missing' })),
    problems: ['draft', 'returned'].includes(String(plan.status)) ? carePlanProblems(snapshot) : [],
    review: { due: plan.review_due ?? null, overdue: Boolean(plan.review_due && String(plan.review_due) < today && plan.status === 'active') },
    locked: !['draft', 'returned'].includes(String(plan.status)),
    can: { edit: ['draft', 'returned'].includes(String(plan.status)) && ctx.can('care_plan.edit'), approve: plan.status === 'in_review' && ctx.can('notes.cosign') && plan.author_id !== ctx.user.id && plan.submitted_by !== ctx.user.id },
  };
}

export async function plansForEpisode(ctx: Ctx, episodeId: string) {
  assertCan(ctx, 'care_plan.view');
  await getRecord(ctx, 'episode', episodeId);
  const plans = await query<Row>(`select id, number, version, status, start_date, review_due, approved_at, approved_by, author_id, superseded_on, change_reason, member_signed_at, member_declined_signature from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, episodeId]);
  return { plans, current: plans.find((p) => p.status === 'active') ?? null, draft: plans.find((p) => ['draft', 'returned', 'in_review'].includes(String(p.status))) ?? null };
}

export async function createCarePlan(ctx: Ctx, input: { episodeId: string; assessmentId?: string | null; startDate?: string; reviewCycleMonths?: number }) {
  assertCan(ctx, 'care_plan.create');
  const episode = await getRecord(ctx, 'episode', input.episodeId);
  const existing = await query<Row>(`select id, status, version from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, input.episodeId]);
  if (existing.some((p) => ['draft', 'returned', 'in_review'].includes(String(p.status)))) throw conflict('This episode already has a care plan in progress. Open that one.');
  if (existing.some((p) => p.status === 'active')) throw conflict('This episode has an approved care plan. Start a new version to change it.');
  const settings = settingsOf(ctx);
  let assessmentId = input.assessmentId ?? null;
  const assessed = await assessmentSource(ctx.agency.id, { episodeId: input.episodeId });
  if (settings.carePlanRequiresAssessment && assessed.source === 'plan') {
    // The plan's own form is this member's assessment: the care plan waits for that form, signed and final.
    if (!(await finalPlanAssessment(ctx.agency.id, input.episodeId))) throw badRequest(`A care plan needs the assessment first. For this plan the assessment is ${assessed.planName}’s own form: complete it, have it reviewed and finalize it, then start the plan.`);
    assessmentId = null;
  } else if (settings.carePlanRequiresAssessment) {
    const signed = await query<{ id: string }>(
      `select id from o_form_response where agency_id = $1 and member_id = $2 and category = 'assessment' and status in ('signed','amended') and deleted_at is null and (episode_id = $3 or episode_id is null) ${assessmentId ? 'and id = $4' : ''} order by signed_at desc limit 1`,
      assessmentId ? [ctx.agency.id, episode.member_id, input.episodeId, assessmentId] : [ctx.agency.id, episode.member_id, input.episodeId],
    );
    if (!signed[0]) throw badRequest('A care plan needs a signed assessment first. Complete and sign the assessment, then start the plan.');
    assessmentId = signed[0].id;
  }
  const start = input.startDate ?? todayOf(ctx);
  const cycle = input.reviewCycleMonths ?? settings.carePlanReviewMonths;
  const plan = await createRecord(ctx, 'care_plan', { member_id: episode.member_id, episode_id: input.episodeId, assessment_id: assessmentId, start_date: start, review_cycle_months: cycle, domains: {} });
  const saved = await sysUpdate(ctx, 'care_plan', plan.id, { version: Number(existing[0]?.version ?? 0) + 1, lineage_id: randomUUID() });
  return getCarePlan(ctx, saved.id);
}

/** A change to an approved plan starts a new version. Goals and actions are carried over and keep their family ids. */
export async function newVersion(ctx: Ctx, planId: string, reason: string) {
  assertCan(ctx, 'care_plan.create');
  const plan = await getRecord(ctx, 'care_plan', planId);
  if (plan.status !== 'active') throw badRequest('Only an approved care plan can have a new version. Edit the draft instead.');
  if (reason.trim().length < 3) throw badRequest('Say why the plan is changing.');
  const open = await query(`select 1 from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('draft','returned','in_review')`, [ctx.agency.id, plan.episode_id]);
  if (open.length) throw conflict('A new version of this plan is already in progress.');
  const { goals, interventions } = await children(ctx, planId);
  const draft = await sysCreate(ctx, 'care_plan', {
    ...Object.fromEntries(planCopy.map((k) => [k, plan[k] ?? null])), member_id: plan.member_id, episode_id: plan.episode_id, version: Number(plan.version) + 1, prior_version_id: planId,
    lineage_id: plan.lineage_id ?? randomUUID(), change_reason: reason.trim(), status: 'draft', author_id: ctx.user.id, start_date: todayOf(ctx),
  });
  const goalIds = new Map<string, string>();
  for (const goal of goals) {
    if (goal.status === 'discontinued') continue; // dropped goals stay on the old version only
    const copy = await sysCreate(ctx, 'care_plan_goal', { ...Object.fromEntries(goalCopy.map((k) => [k, goal[k] ?? null])), care_plan_id: draft.id, member_id: plan.member_id, lineage_id: goal.lineage_id ?? goal.id });
    goalIds.set(String(goal.id), copy.id);
  }
  for (const action of interventions) {
    const goalId = goalIds.get(String(action.goal_id));
    if (!goalId || action.status === 'cancelled') continue;
    await sysCreate(ctx, 'care_plan_intervention', { ...Object.fromEntries(actionCopy.map((k) => [k, action[k] ?? null])), care_plan_id: draft.id, goal_id: goalId, member_id: plan.member_id, lineage_id: action.lineage_id ?? action.id });
  }
  return getCarePlan(ctx, draft.id);
}

/** Adds a goal (with its usual actions) or an action from the agency's library. */
export async function applyTemplate(ctx: Ctx, planId: string, templateId: string, goalId?: string) {
  assertCan(ctx, 'care_plan.edit');
  const plan = await getRecord(ctx, 'care_plan', planId);
  const template = await getRecord(ctx, 'care_plan_template', templateId);
  const today = todayOf(ctx);
  if (template.kind === 'intervention') {
    if (!goalId) throw badRequest('Choose the goal this action belongs to.');
    await createRecord(ctx, 'care_plan_intervention', { care_plan_id: planId, goal_id: goalId, member_id: plan.member_id, description: template.text, frequency: template.frequency ?? null, responsible_type: template.responsible_type ?? 'staff' });
    return getCarePlan(ctx, planId);
  }
  const goal = await createRecord(ctx, 'care_plan_goal', {
    care_plan_id: planId, member_id: plan.member_id, domain: template.domain ?? 'other', problem: template.problem ?? null, goal: template.text, measurable: template.measurable ?? null,
    target_date: template.target_days ? addDays(today, Number(template.target_days)) : null, objectives: template.objectives ?? null, core_services: template.core_services ?? [],
  });
  for (const action of ((template.interventions ?? []) as Array<{ description: string; frequency?: string; responsible_type?: string }>)) {
    if (!action?.description) continue;
    await createRecord(ctx, 'care_plan_intervention', { care_plan_id: planId, goal_id: goal.id, member_id: plan.member_id, description: action.description, frequency: action.frequency ?? null, responsible_type: action.responsible_type ?? 'staff' });
  }
  return getCarePlan(ctx, planId);
}

export async function submitCarePlan(ctx: Ctx, planId: string, reviewerId?: string | null) {
  assertCan(ctx, 'care_plan.edit');
  const plan = await getRecord(ctx, 'care_plan', planId);
  if (!['draft', 'returned'].includes(String(plan.status))) throw badRequest('This care plan was already sent for approval.');
  const { goals, interventions } = await children(ctx, planId);
  const problems = carePlanProblems(snapshotOf(plan, goals, interventions));
  if (problems.length) throw badRequest(`Before sending for approval: ${problems.join(' ')}`);
  if (plan.member_participated === null || plan.member_participated === undefined) throw badRequest('Record whether the member took part in making this plan.');
  const item = await openReview(ctx, { type: 'care_plan', object: 'care_plan', record_id: planId, summary: `Care plan ${plan.number} version ${plan.version}`, member_id: String(plan.member_id), episode_id: String(plan.episode_id), reviewer_id: reviewerId ?? (plan.reviewer_id as string | null) });
  await sysUpdate(ctx, 'care_plan', planId, { status: 'in_review', submitted_at: now().toISOString(), submitted_by: ctx.user.id, reviewer_id: item.reviewer_id ?? null, return_comment: null, returned_at: null });
  return getCarePlan(ctx, planId);
}

/** Actions with a staff owner and a date become tasks, linked both ways. */
async function tasksFromActions(ctx: Ctx, plan: RecordRow): Promise<number> {
  const actions = await query<Row>(`select id, description, responsible_user_id, due_date, start_date, frequency from o_care_plan_intervention where agency_id = $1 and care_plan_id = $2 and deleted_at is null and responsible_type = 'staff' and responsible_user_id is not null and due_date is not null and task_id is null and status in ('planned','in_progress')`, [ctx.agency.id, plan.id]);
  for (const action of actions) {
    const task = await createTask(ctx, { subject: String(action.description).slice(0, 200), assignee_id: String(action.responsible_user_id), due_date: toDay(action.due_date), member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'to_do', description: `Care plan ${plan.number} action${action.frequency ? `, ${action.frequency}` : ''}.`, source: 'Care plan', source_key: `care_plan_action:${action.id}` });
    await sysUpdate(ctx, 'care_plan_intervention', String(action.id), { task_id: task.id });
  }
  return actions.length;
}

export async function approveCarePlan(ctx: Ctx, planId: string, comment?: string | null) {
  assertCan(ctx, 'notes.cosign');
  const plan = await getRecord(ctx, 'care_plan', planId, { system: true });
  if (plan.status !== 'in_review') throw badRequest('This care plan is not waiting for approval.');
  if (plan.author_id === ctx.user.id || plan.submitted_by === ctx.user.id) throw forbidden('You cannot approve your own care plan.');
  const { goals, interventions } = await children(ctx, planId);
  const snapshot = snapshotOf(plan, goals, interventions);
  const today = todayOf(ctx);
  const signer = signerOf(ctx);
  const cycle = Number(plan.review_cycle_months ?? settingsOf(ctx).carePlanReviewMonths);
  // The earlier approved version stays readable and is marked as replaced.
  const earlier = await query<{ id: string }>(`select id from o_care_plan where agency_id = $1 and episode_id = $2 and status = 'active' and id <> $3 and deleted_at is null`, [ctx.agency.id, plan.episode_id, planId]);
  for (const old of earlier) await sysUpdate(ctx, 'care_plan', old.id, { status: 'superseded', superseded_on: today });
  const saved = await sysUpdate(ctx, 'care_plan', planId, {
    status: 'active', approved_at: now().toISOString(), approved_by: signer.id, approver_name: signer.name, approver_credentials: signer.credentials, approval_comment: comment ?? null,
    snapshot, content_hash: hashOf(snapshot), review_due: addMonths(today, cycle), last_reviewed_on: today,
  });
  await closeReview(ctx, 'care_plan', planId, 'care_plan', 'approved', comment);
  await logEvent(ctx, 'care_plan', saved, 'approve', `Approved by ${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}`);
  const tasks = await tasksFromActions(ctx, saved);
  if (!earlier.length) await updateRecord(ctx, 'episode', String(plan.episode_id), { care_plan_done: today }, { system: true, reason: `Care plan ${plan.number} approved` });
  return { ...(await getCarePlan(ctx, planId)), tasksCreated: tasks };
}

export async function returnCarePlan(ctx: Ctx, planId: string, comment: string) {
  assertCan(ctx, 'notes.cosign');
  const plan = await getRecord(ctx, 'care_plan', planId, { system: true });
  if (plan.status !== 'in_review') throw badRequest('This care plan is not waiting for approval.');
  if (comment.trim().length < 3) throw badRequest('Say what needs to change.');
  await sysUpdate(ctx, 'care_plan', planId, { status: 'returned', returned_at: now().toISOString(), return_comment: comment.trim() });
  await closeReview(ctx, 'care_plan', planId, 'care_plan', 'returned', comment);
  await createTask(ctx, { subject: `Care plan returned for changes: ${plan.number}`, description: comment.trim(), assignee_id: String(plan.submitted_by ?? plan.author_id), member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'review', priority: 'high', source: 'Review', source_key: `care_plan_return:${planId}` });
  return getCarePlan(ctx, planId);
}

/** The member's signature on the plan, or that they declined. Recorded by staff; kept apart from the supervisor's approval. */
export async function recordMemberSignature(ctx: Ctx, planId: string, input: { signerName?: string; relationship?: string | null; method?: string; declined?: boolean; note?: string | null }) {
  assertCan(ctx, 'care_plan.edit');
  const plan = await getRecord(ctx, 'care_plan', planId);
  if (['superseded', 'closed'].includes(String(plan.status))) throw badRequest('This version of the plan is no longer current.');
  if (plan.member_signed_at) throw badRequest('The member’s signature is already recorded.');
  if (input.declined) {
    await sysUpdate(ctx, 'care_plan', planId, { member_declined_signature: true, member_signature_note: input.note ?? null });
  } else {
    if (!input.signerName?.trim()) throw badRequest('Enter the name of the person who signed.');
    if (!['written', 'electronic', 'verbal'].includes(String(input.method))) throw badRequest('Choose how it was signed.');
    await sysUpdate(ctx, 'care_plan', planId, { member_signed_at: now().toISOString(), member_signer_name: input.signerName.trim(), member_signer_relationship: input.relationship ?? null, member_signature_method: input.method, member_signature_note: input.note ?? null, member_declined_signature: false });
  }
  return getCarePlan(ctx, planId);
}

export async function recordSummaryShared(ctx: Ctx, planId: string, how: string) {
  assertCan(ctx, 'care_plan.edit');
  await getRecord(ctx, 'care_plan', planId);
  if (!how.trim()) throw badRequest('Say how the summary was shared.');
  await sysUpdate(ctx, 'care_plan', planId, { summary_shared_at: now().toISOString(), summary_shared_how: how.trim().slice(0, 200) });
  return getCarePlan(ctx, planId);
}

export async function compareCarePlans(ctx: Ctx, planId: string, otherId?: string) {
  const plan = await getRecord(ctx, 'care_plan', planId);
  const againstId = otherId ?? (plan.prior_version_id as string | null);
  if (!againstId) return { from: null, to: { id: plan.id, version: plan.version }, diff: null, message: 'This is the first version.' };
  const other = await getRecord(ctx, 'care_plan', againstId);
  if (other.episode_id !== plan.episode_id) throw badRequest('Choose two versions of the same plan.');
  const load = async (p: RecordRow): Promise<PlanSnapshot> => {
    if (p.snapshot) return p.snapshot as PlanSnapshot; // approved versions are compared as approved
    const c = await children(ctx, p.id);
    return snapshotOf(p, c.goals, c.interventions);
  };
  const [older, newer] = Number(other.version) <= Number(plan.version) ? [other, plan] : [plan, other];
  return { from: { id: older.id, version: older.version, status: older.status }, to: { id: newer.id, version: newer.version, status: newer.status }, diff: diffCarePlans(await load(older), await load(newer)) };
}

export async function updateGoalProgress(ctx: Ctx, goalId: string, input: { progress_pct?: number | null; status?: string | null; note?: string | null; noteId?: string | null }) {
  assertCan(ctx, 'care_plan_goal.edit');
  const goal = await getRecord(ctx, 'care_plan_goal', goalId);
  const plan = await getRecord(ctx, 'care_plan', String(goal.care_plan_id), { system: true });
  if (['superseded', 'closed'].includes(String(plan.status))) throw badRequest('This goal is on an older version of the plan. Update the current version.');
  if (input.progress_pct === undefined && !input.status && !input.note) throw badRequest('Enter the progress.');
  const entry = { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, progress_pct: input.progress_pct ?? null, status: input.status ?? null, progress_note: input.note ?? null, note_id: input.noteId ?? null };
  const patch: Row = { progress_log: [...((goal.progress_log ?? []) as unknown[]), entry] };
  if (input.progress_pct !== undefined && input.progress_pct !== null) patch.progress_pct = clampPercent(input.progress_pct);
  if (input.status) patch.status = input.status;
  const saved = await sysUpdate(ctx, 'care_plan_goal', goalId, patch, 'Goal progress');
  // When every goal is met, a graduation review is offered. A person decides; nothing closes on its own.
  const open = await query(`select 1 from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null and status not in ('met','discontinued') limit 1`, [ctx.agency.id, plan.id]);
  if (!open.length && plan.status === 'active') {
    await createTask(ctx, { subject: 'All care plan goals are met: review whether the member is ready to graduate', member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'review', source: 'Care plan', source_key: `graduation_review:${plan.id}`, assignee_id: (plan.author_id as string) ?? ctx.user.id });
  }
  return { goal: saved };
}

export async function taskForAction(ctx: Ctx, actionId: string) {
  assertCan(ctx, 'task.create');
  const action = await getRecord(ctx, 'care_plan_intervention', actionId);
  if (action.task_id) throw conflict('This action already has a task.');
  const plan = await getRecord(ctx, 'care_plan', String(action.care_plan_id), { system: true });
  const task = await createTask(ctx, { subject: String(action.description).slice(0, 200), assignee_id: (action.responsible_user_id as string | null) ?? ctx.user.id, due_date: toDay(action.due_date) ?? todayOf(ctx), member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'to_do', source: 'Care plan', source_key: `care_plan_action:${action.id}` });
  await sysUpdate(ctx, 'care_plan_intervention', actionId, { task_id: task.id });
  return { task };
}

/** The plan was looked at on its review date and still fits. Sets the next review date. */
export async function markReviewed(ctx: Ctx, planId: string, note?: string | null) {
  assertCan(ctx, 'care_plan.edit');
  const plan = await getRecord(ctx, 'care_plan', planId);
  if (plan.status !== 'active') throw badRequest('Only an approved plan is reviewed. Finish the draft first.');
  const today = todayOf(ctx);
  const saved = await sysUpdate(ctx, 'care_plan', planId, { last_reviewed_on: today, review_due: addMonths(today, Number(plan.review_cycle_months ?? settingsOf(ctx).carePlanReviewMonths)) }, note ?? 'Reviewed, no change needed');
  return { plan: saved };
}

export async function reviewsDue(ctx: Ctx, options: { withinDays?: number; mine?: boolean } = {}) {
  assertCan(ctx, 'care_plan.view');
  const today = todayOf(ctx);
  const params: unknown[] = [ctx.agency.id, addDays(today, options.withinDays ?? 30)];
  const mine = options.mine ? `and (p.author_id = $${params.push(ctx.user.id)} or e.care_manager_id = $${params.length})` : '';
  const rows = await query<Row>(
    `select p.id, p.number, p.version, p.review_due, p.last_reviewed_on, p.member_id, m.first_name, m.last_name, p.episode_id, e.number as episode_number, e.care_manager_id, u.name as care_manager_name
       from o_care_plan p join o_member m on m.id = p.member_id join o_episode e on e.id = p.episode_id left join "user" u on u.id = e.care_manager_id
      where p.agency_id = $1 and p.deleted_at is null and p.status = 'active' and p.review_due is not null and p.review_due <= $2::date and e.stage <> 'closed' ${mine}
      order by p.review_due asc limit 500`, params);
  // Episodes that are enrolled with no approved plan and a plan due date.
  const missing = await query<Row>(
    `select e.id as episode_id, e.number as episode_number, e.member_id, m.first_name, m.last_name, e.care_plan_due, e.care_manager_id
       from o_episode e join o_member m on m.id = e.member_id
      where e.agency_id = $1 and e.deleted_at is null and e.stage = 'enrolled' and e.care_plan_done is null and e.care_plan_due is not null and e.care_plan_due <= $2::date
        and not exists (select 1 from o_care_plan p where p.episode_id = e.id and p.deleted_at is null and p.status = 'active') ${options.mine ? `and e.care_manager_id = $3` : ''}
      order by e.care_plan_due asc limit 500`, params);
  const undated = await (await import('../casework/due-dates.js')).undatedCases(ctx, 'care_plan_due', Boolean(options.mine));
  return { today, undated, reviews: rows.map((r): Row & { overdue: boolean } => ({ ...r, overdue: String(r.review_due) < today })), plansDue: missing.map((r): Row & { overdue: boolean } => ({ ...r, overdue: String(r.care_plan_due) < today })) };
}

// ----- Library -----
const starter: Array<{ kind: 'goal' | 'intervention'; title: string; domain: string; text: string; measurable?: string; target_days?: number; frequency?: string; interventions?: Array<{ description: string; frequency?: string; responsible_type?: string }> }> = [
  { kind: 'goal', title: 'Connect with a primary care provider', domain: 'physical_developmental', text: 'I will have a primary care provider I see regularly.', measurable: 'A completed visit with the primary care provider.', target_days: 60,
    interventions: [{ description: 'Help the member choose a primary care provider and book the first visit.', responsible_type: 'staff' }, { description: 'Attend the first visit.', responsible_type: 'member' }] },
  { kind: 'goal', title: 'Stable housing', domain: 'housing', text: 'I will have a safe, stable place to live.', measurable: 'A signed lease or confirmed placement.', target_days: 180,
    interventions: [{ description: 'Complete housing applications and gather the documents needed.', responsible_type: 'staff', frequency: 'Weekly' }, { description: 'Refer to housing navigation services.', responsible_type: 'staff' }] },
  { kind: 'goal', title: 'Take medications as prescribed', domain: 'medications', text: 'I will take my medications the way my doctor prescribed.', measurable: 'Member reports missing no more than one dose a week.', target_days: 90,
    interventions: [{ description: 'Review the medication list with the member and set up a pill organizer or reminders.', responsible_type: 'staff', frequency: 'Monthly' }] },
  { kind: 'goal', title: 'Connect with mental health services', domain: 'mental_health', text: 'I will have a mental health provider and attend my appointments.', measurable: 'Two attended appointments.', target_days: 90,
    interventions: [{ description: 'Refer to mental health services and confirm the first appointment.', responsible_type: 'staff' }] },
  { kind: 'goal', title: 'Enough food at home', domain: 'food', text: 'I will have enough healthy food each month.', measurable: 'CalFresh active or a regular food source in place.', target_days: 60,
    interventions: [{ description: 'Help the member apply for CalFresh.', responsible_type: 'staff' }, { description: 'Share local food pantry days and locations.', responsible_type: 'staff' }] },
  { kind: 'goal', title: 'Reliable transportation to care', domain: 'transportation', text: 'I will be able to get to my appointments.', measurable: 'No appointments missed for lack of a ride over 60 days.', target_days: 60,
    interventions: [{ description: 'Show the member how to book the plan’s transportation benefit.', responsible_type: 'staff' }] },
  { kind: 'intervention', title: 'Monthly check-in', domain: 'other', text: 'Check in with the member on progress and barriers.', frequency: 'Monthly' },
  { kind: 'intervention', title: 'Follow up after a hospital stay', domain: 'physical_developmental', text: 'Contact the member after discharge, review the discharge instructions and medications, and confirm the follow-up visit.', frequency: 'After each discharge' },
];
/** Adds a small starter library the first time. Agencies change, retire and add their own. */
export async function seedPlanLibrary(ctx: Ctx) {
  assertCan(ctx, 'setup.customize');
  const have = await query(`select 1 from o_care_plan_template where agency_id = $1 limit 1`, [ctx.agency.id]);
  if (have.length) return { created: 0 };
  for (const item of starter) await sysCreate(ctx, 'care_plan_template', { ...item, status: 'active' });
  return { created: starter.length };
}

