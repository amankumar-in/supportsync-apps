// Care plans: one versioned plan per episode with needs, goals, actions and the care team;
// member participation and signature; supervisor approval; review cycle; version comparison;
// goal progress; tasks from actions; the agency's goal and action library.
import { programNameSql } from '../../platform/program-name.js';
import { assessmentSource, finalOwnSql, finalPlanAssessment } from '../planforms/assessment.js';
import { randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, fieldError, conflict, forbidden, ifMissing } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, onRecordEvent, openSql, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { changeLines, type ChangeLine } from '../../platform/readable.js';
import { assertChecked, assertMaySee, closeReview, closeTask, createTask, logEvent, namedReviewer, openReview, settingsOf, signerOf, supervisorOf, sysCreate, sysUpdate, todayOf } from './common.js';
import { addDays, addMonths, carePlanDomains, carePlanProblems, clampPercent, diffCarePlans, hashOf, NOT_NOW, planArea, sameGoal, saysNoNeed, shortGoal, toDay, type PlanItem, type PlanSnapshot } from './rules.js';
import { rulesOf } from '../casework/program-rules.js';
import { copyWords, documentKind, openSuggestions, withoutComments, wordsOf } from '../documents/words.js';
import { refuseOthersPen } from './pen.js';
import { afterApproval, workOf } from './plan-work.js';

type Row = Record<string, unknown>;
const goalCopy = ['domain', 'topic', 'problem', 'goal', 'member_words', 'specific', 'measurable', 'achievable', 'relevant', 'time_bound', 'start_date', 'target_date', 'status', 'progress_pct', 'priority', 'strengths', 'barriers', 'objectives', 'core_services', 'diagnosis_id', 'met_on', 'progress_log', 'position', 'owner_id', 'need_status', 'barrier_plans', 'found_in', 'withheld'];
const actionCopy = ['description', 'step_id', 'responsible_type', 'responsible_user_id', 'responsible_name', 'care_team_member_id', 'service_type', 'frequency', 'duration', 'start_date', 'due_date', 'status', 'completed_on', 'task_id', 'notes', 'position'];
const planCopy = ['start_date', 'review_cycle_months', 'summary', 'preferences', 'culture', 'graduation', 'strengths', 'barriers', 'member_words', 'domains', 'no_need_reasons', 'assessment_id'];

// The plan is read and written as one document; its goals and actions stay records of their own.
documentKind('care_plan', {
  label: 'Care plan', open: (plan) => ['draft', 'returned'].includes(String(plan.status)),
  fields: { care_plan: { fields: ['member_words', 'summary', 'preferences', 'culture', 'strengths', 'barriers', 'graduation'] }, care_plan_goal: { parent: 'care_plan_id', fields: ['goal', 'problem', 'objectives'] }, care_plan_intervention: { parent: 'care_plan_id', fields: ['description'] } },
});
const planWords = (ctx: Ctx, plan: Row, goals: Row[], interventions: Row[]) => wordsOf(ctx, 'care_plan', String(plan.id), { care_plan: [plan as RecordRow], care_plan_goal: goals as RecordRow[], care_plan_intervention: interventions as RecordRow[] });

/** What stands at the top of the paper: who the plan is about and who leads it. Fields this person may not see stay out. */
async function headOf(ctx: Ctx, plan: Row) {
  const [member, [episode], allergies] = await Promise.all([
    getRecord(ctx, 'member', String(plan.member_id)).catch(ifMissing(null)),
    query<Row>(`select ${programNameSql('p', 'e.member_id', 'e')} as program, e.enrolled_on::text as enrolled, e.care_plan_due::text as care_plan_due, e.care_plan_done::text as care_plan_done, y.name as payer, u.name as lead, (select m.credentials from staff_account m where m.agency_id = e.agency_id and m.user_id = e.care_manager_id limit 1) as credentials from o_episode e left join o_program p on p.id = e.program_id left join o_payer y on y.id = e.payer_id left join "user" u on u.id = e.care_manager_id where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, plan.episode_id]),
    ctx.can('allergy.view') ? query<{ allergen: string; no_known_allergies: boolean | null }>(`select allergen, no_known_allergies from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' order by allergen`, [ctx.agency.id, plan.member_id]) : null,
  ]);
  // Who gets it when nobody is chosen: the person or role the agency named, else the supervisor.
  const open = ['draft', 'returned'].includes(String(plan.status)) && ctx.can('care_plan.edit'); const named = open ? await namedReviewer(ctx, { type: 'care_plan', episode_id: String(plan.episode_id) }) : null; const person = open ? named?.user ?? (named?.role ? null : await supervisorOf(ctx, ctx.user.id, String(plan.episode_id))) : null;
  const [reviewer] = person ? await query<{ name: string }>(`select name from "user" where id = $1`, [person]) : named?.role ? await query<{ name: string }>(`select name from role where agency_id = $1 and id = $2`, [ctx.agency.id, named.role]) : [];
  const list = allergies?.filter((a) => !a.no_known_allergies).map((a) => a.allergen) ?? [];
  return {
    /** The case's first plan is due on this day. The day follows what the plan publishes, or the agency's own setting. */ due: episode?.care_plan_due && !episode.care_plan_done ? String(episode.care_plan_due) : null,
    reviewer: reviewer?.name ?? null, enrolled: episode?.enrolled ? String(episode.enrolled).slice(0, 10) : null, agency: ctx.agency.name, program: episode?.program ?? null, member: member ? `${String(member.preferred_name ?? '') || String(member.first_name ?? '')} ${String(member.last_name ?? '')}`.trim() : null, born: member?.date_of_birth ?? null, cin: member?.cin ?? null,
    payer: episode?.payer ?? null, language: (member?.spoken_language as string | null | undefined) ?? null, interpreter: Boolean(member?.interpreter_needed), lead: episode?.lead ? `${String(episode.lead)}${episode.credentials ? `, ${String(episode.credentials)}` : ''}` : null,
    allergies: allergies ? (list.length ? list.join(', ') : allergies.length ? 'No known allergies' : 'Not recorded') : null,
  };
}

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

/** Drafts from before the record refused it: "No need identified." written as a goal, or as words on the area. The area gets its mark and the empty goal goes. A goal
 *  with actions, and every approved plan, stays as it is. Runs at start and finds nothing afterwards. */
export async function markAreasWithoutNeed(): Promise<number> {
  const plans = await query<{ id: string; agency_id: string; domains: Record<string, unknown> | null }>(`select p.id, p.agency_id, p.domains from o_care_plan p where p.deleted_at is null and p.status in ('draft', 'returned') and (exists (select 1 from o_care_plan_goal g where g.care_plan_id = p.id and g.deleted_at is null and g.goal ~* '^(there (is|are) )?(no|none|n/a|not applicable)') or p.domains::text ~* 'need[^"]* ')`); let done = 0;
  for (const p of plans) await inAgency(p.agency_id, async () => {
    const goals = await query<{ id: string; domain: string; goal: string; busy: boolean }>(`select g.id, g.domain, g.goal, exists (select 1 from o_care_plan_intervention i where i.goal_id = g.id and i.deleted_at is null and i.status <> 'cancelled') as busy from o_care_plan_goal g where g.care_plan_id = $1 and g.deleted_at is null`, [p.id]);
    const empty = goals.filter((g) => !g.busy && saysNoNeed(g.goal)); const real = new Set(goals.filter((g) => !empty.includes(g)).map((g) => planArea(g.domain)));
    const marks = Object.fromEntries([...Object.entries(p.domains ?? {}).filter(([area, v]) => v === NOT_NOW && !real.has(area)), ...[...Object.entries(p.domains ?? {}).filter(([, v]) => saysNoNeed(v)).map(([area]) => area), ...empty.map((g) => planArea(g.domain) ?? g.domain)].filter((area) => !real.has(area)).map((area) => [area, 'no_need'])]); const same = JSON.stringify(marks) === JSON.stringify(p.domains ?? {});
    if (!empty.length && same) return; done += 1;
    await query(`update o_care_plan set domains = $2::jsonb, updated_at = $3 where id = $1`, [p.id, JSON.stringify(marks), now()]); if (empty.length) await query(`update o_care_plan_goal set deleted_at = $2, updated_at = $2 where id = any($1::uuid[])`, [empty.map((g) => g.id), now()]);
    await audit({ agencyId: p.agency_id, userId: null, userName: 'SupportSync', action: 'update', object: 'care_plan', recordId: p.id, summary: 'Areas without a need were written as goals. They are now marked as having no need.' });
  });
  return done;
}

async function children(ctx: Ctx, planId: string): Promise<{ goals: Row[]; interventions: Row[] }> {
  const [goals, interventions] = await Promise.all([
    query<Row>(`select * from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position asc nulls last, created_at asc`, [ctx.agency.id, planId]),
    query<Row>(`select i.*, u.name as responsible_user_name from o_care_plan_intervention i left join "user" u on u.id = i.responsible_user_id where i.agency_id = $1 and i.care_plan_id = $2 and i.deleted_at is null order by i.position asc nulls last, i.created_at asc`, [ctx.agency.id, planId]),
  ]);
  return { goals, interventions };
}

/** The goal was reworded, and its objectives and actions are still those of the earlier wording. */
const stepsToReview = (g: Row, actions: Row[]): boolean => Boolean(g.steps_for) && !['met', 'discontinued'].includes(String(g.status)) && !sameGoal(String(g.steps_for), String(g.goal ?? ''))
  && ((Array.isArray(g.objectives) && g.objectives.length > 0) || actions.some((a) => a.goal_id === g.id && a.status !== 'cancelled'));

/** ECM goals are in the member's words and answer something the assessment found (PROG-078). */
const goalProblems = async (ctx: Ctx, goals: Row[], areas: boolean, episodeId: unknown): Promise<string[]> => {
  const open = areas ? goals.filter((g) => !['met', 'discontinued'].includes(String(g.status))) : []; if (!open.length) return [];
  const { findingsOf } = await import('./plan-start.js'); const found = (await findingsOf(ctx, String(episodeId))).length > 0;
  return open.flatMap((g) => [...(String(g.member_words ?? '').trim() ? [] : [`“${shortGoal(g.goal)}”: add the member’s words.`]), ...(found && !(Array.isArray(g.found_in) && g.found_in.length) ? [`“${shortGoal(g.goal)}”: choose what the assessment found.`] : [])]);
};
const stepProblems = (goals: Row[], actions: Row[]): string[] => goals.filter((g) => stepsToReview(g, actions)).map((g) => `“${shortGoal(g.goal)}”: review its objectives and actions, which were written for the earlier wording.`);

function snapshotOf(plan: Row, goals: Row[], interventions: Row[]): PlanSnapshot {
  const lineageOfGoal = new Map(goals.map((g) => [String(g.id), String(g.lineage_id ?? g.id)]));
  return {
    plan: Object.fromEntries(['start_date', 'review_cycle_months', 'summary', 'preferences', 'culture', 'graduation', 'strengths', 'barriers', 'member_words', 'domains', 'no_need_reasons', 'participation_method', 'participants', 'member_participated', 'participation_date'].map((k) => [k, plan[k] ?? null])),
    goals: goals.map((g) => ({ ...Object.fromEntries(goalCopy.filter((k) => k !== 'progress_log' && k !== 'position').map((k) => [k, g[k] ?? null])), lineage_id: String(g.lineage_id ?? g.id) })) as PlanItem[],
    interventions: interventions.map((i) => ({ ...Object.fromEntries(actionCopy.filter((k) => !['task_id', 'position', 'notes'].includes(k)).map((k) => [k, i[k] ?? null])), lineage_id: String(i.lineage_id ?? i.id), goal_lineage_id: lineageOfGoal.get(String(i.goal_id)) ?? null })) as PlanItem[],
  };
}

/** The areas marked "No need" although an answer shows one, for the author before sending and for the approver. */
const noNeedOf = async (ctx: Ctx, plan: Row, goals: Row[], areas: boolean) => (areas ? (await import('./plan-start.js')).againstNoNeed(ctx, String(plan.episode_id), goals.map((g) => String(g.domain))) : []);
const unexplained = (plan: Row, against: Awaited<ReturnType<typeof noNeedOf>>): string[] => against.filter((a) => a.findings.length && (plan.domains as Row | null)?.[a.domain] === 'no_need' && !((plan.no_need_reasons ?? {}) as Record<string, Row>)[a.domain]?.reason)
  .map((a) => `${a.label} is marked “No need identified”, but ${a.findings[0]!.label} shows a need. Add a goal, or undo the mark and give the reason.`);

const undecided = (n: number): string[] => (n ? [n === 1 ? 'Accept or reject the open suggestion.' : `Accept or reject the ${n} open suggestions.`] : []);

/** The state's nine areas belong to the ECM care plan. A plan of another program has the goals it needs. */
export async function asksAreas(ctx: Ctx, episodeId: unknown): Promise<boolean> {
  const [e] = episodeId ? await query<{ type: string | null }>(`select p.type from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, episodeId]) : []; return !e || rulesOf(e.type).planClocks;
}
export async function getCarePlan(ctx: Ctx, id: string) {
  // When this copy was read: a page that has saved since then does not go back to it.
  const readAt = now().toISOString();
  const plan = await getRecord(ctx, 'care_plan', id, { audit: true });
  const { goals, interventions } = await children(ctx, id);
  const team = await query<Row>(`select t.*, c.status as consent_status, c.expires_on as consent_expires_on from o_care_team_member t left join o_consent c on c.id = t.consent_id where t.agency_id = $1 and t.member_id = $2 and t.deleted_at is null and coalesce(t.active, true) order by t.kind, t.name`, [ctx.agency.id, plan.member_id]);
  // The case\u2019s lead care manager belongs to the member\u2019s team also when nobody listed them.
  const [lead] = await query<{ name: string; phone: string | null }>(`select u.name, nullif(s.work_phone, '') as phone from o_episode e join "user" u on u.id = e.care_manager_id left join o_staff_profile s on s.agency_id = e.agency_id and s.user_id = u.id and s.deleted_at is null where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, plan.episode_id]);
  const versions = await query<Row>(`select id, number, version, status, approved_at, superseded_on, change_reason from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, plan.episode_id]);
  // The notes that worked on each goal, in any version of the plan (a goal keeps its lineage across versions).
  const goalNotes = ctx.can('note.view') ? await query<Row>(
    `select n.id, n.number, to_char(n.service_date, 'YYYY-MM-DD') as service_date, n.type, n.status, l.link ->> 'progress_note' as progress_note, (l.link ->> 'progress_pct')::numeric as progress_pct, coalesce(g.lineage_id::text, g.id::text) as lineage
       from o_note n cross join lateral jsonb_array_elements(case when jsonb_typeof(n.goal_links) = 'array' then n.goal_links else '[]'::jsonb end) as l(link)
       join o_care_plan_goal g on g.id::text = l.link ->> 'goal_id' and g.agency_id = n.agency_id
      where n.agency_id = $1 and n.deleted_at is null and n.member_id = $2 and coalesce(n.sensitive, false) = false order by n.service_date desc limit 300`, [ctx.agency.id, plan.member_id]) : [];
  const snapshot = snapshotOf(plan, goals, interventions);
  const noNeed = (plan.domains ?? {}) as Record<string, string>;
  const covered = new Set(goals.map((g) => planArea(g.domain)));
  const areas = await asksAreas(ctx, plan.episode_id);
  const today = todayOf(ctx); const against = await noNeedOf(ctx, plan, goals, areas); const reasons = (plan.no_need_reasons ?? {}) as Row;
  const [work, words, head, [copy]] = await Promise.all([workOf(ctx, plan, goals), planWords(ctx, plan, goals, interventions), headOf(ctx, plan), plan.approved_at && ctx.can('document.view') ? query<{ id: string }>(`select c.document_id::text as id from record_copy c join o_document d on d.id = c.document_id and d.deleted_at is null where c.agency_id = $1 and c.object = 'care_plan' and c.record_id = $2 order by d.created_at desc limit 1`, [ctx.agency.id, id]) : []]);
  return {
    read_at: readAt, ecm: areas, plan, team, lead: lead ?? null, versions, words, head, /** The fixed copy that was filed at approval. */ copy_id: copy?.id ?? null, funds: work.funds, levels: settingsOf(ctx).carePlanLevels,
    goals: goals.map((g): Row & { interventions: Row[]; notes: Row[]; tasks: Row[]; referrals: Row[]; steps_to_review: boolean } => ({ ...g, tasks: work.tasks.filter((t) => t.goal_id === g.id), referrals: work.referrals.filter((r) => r.lineage === String(g.lineage_id ?? g.id)), steps_to_review: stepsToReview(g, interventions), interventions: interventions.filter((i) => i.goal_id === g.id), notes: goalNotes.filter((n) => n.lineage === String(g.lineage_id ?? g.id)) })),
    // Each state care plan area has a goal or a recorded "no need identified".
    domainCoverage: carePlanDomains.map(([key, label]) => ({ key, label, state: covered.has(key) ? 'goal' : noNeed[key] === 'no_need' ? 'no_need' : noNeed[key] === NOT_NOW ? 'later' : 'missing', findings: against.find((a) => a.domain === key)?.findings ?? [], ruled_out: against.find((a) => a.domain === key)?.ruled_out ?? false, reason: noNeed[key] === 'no_need' ? (reasons[key] ?? null) as { reason: string; by_name: string; on: string } | null : null })).filter((d) => areas || d.state !== 'missing'),
    problems: ['draft', 'returned'].includes(String(plan.status)) ? [...(settingsOf(ctx).carePlanRequiresAssessment ? [(await assessmentOf(ctx, { id: plan.episode_id, member_id: plan.member_id })).missing].filter((x): x is string => Boolean(x)) : []), ...stepProblems(goals, interventions), ...carePlanProblems(snapshot, areas), ...unexplained(plan, against), ...(await goalProblems(ctx, goals, areas, plan.episode_id)), ...undecided(openSuggestions(words))] : [],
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

/** The signed assessment behind a plan: the plan's own form once it is final, or the agency's signed assessment. `missing` says in words what is still needed. */
async function assessmentOf(ctx: Ctx, episode: Row, chosen?: string | null): Promise<{ id: string | null; missing: string | null }> {
  const assessed = await assessmentSource(ctx.agency.id, { episodeId: String(episode.id) });
  if (assessed.source === 'plan') return { id: null, missing: (await finalPlanAssessment(ctx.agency.id, String(episode.id))) ? null : `This plan needs the assessment first: complete ${assessed.planName}’s own assessment form, have it reviewed and finalize it.` };
  const [signed] = await query<{ id: string }>(`select id from o_form_response where agency_id = $1 and member_id = $2 and category = 'assessment' and ${finalOwnSql('o_form_response')} and deleted_at is null and (episode_id = $3 or episode_id is null) ${chosen ? 'and id = $4' : ''} order by signed_at desc limit 1`, chosen ? [ctx.agency.id, episode.member_id, episode.id, chosen] : [ctx.agency.id, episode.member_id, episode.id]);
  if (chosen && !signed) throw badRequest('Choose a signed assessment of this member.');
  const waits = !signed && (await query(`select 1 from o_form_response where agency_id = $1 and member_id = $2 and category = 'assessment' and clinician_signs and status in ('signed', 'amended') and deleted_at is null and (episode_id = $3 or episode_id is null) limit 1`, [ctx.agency.id, episode.member_id, episode.id])).length > 0;
  return { id: signed?.id ?? null, missing: signed ? null : waits ? 'The assessment still needs the clinician’s signature.' : 'This plan needs a signed assessment first. Complete and sign the assessment.' };
}

export async function createCarePlan(ctx: Ctx, input: { episodeId: string; assessmentId?: string | null; startDate?: string; reviewCycleMonths?: number }) {
  assertCan(ctx, 'care_plan.create'); await (await import('./note-corrections.js')).assertTraineeSupervised(ctx);
  const episode = await getRecord(ctx, 'episode', input.episodeId);
  const existing = await query<Row>(`select id, status, version from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, input.episodeId]);
  if (existing.some((p) => ['draft', 'returned', 'in_review'].includes(String(p.status)))) throw conflict('This episode already has a care plan in progress. Open that one.');
  if (existing.some((p) => p.status === 'active')) throw conflict('This episode has an approved care plan. Start a new version to change it.');
  const settings = settingsOf(ctx);
  // A draft can be started at any time; it goes to approval only with a signed assessment (submitCarePlan).
  const assessmentId = settings.carePlanRequiresAssessment || input.assessmentId ? (await assessmentOf(ctx, episode, input.assessmentId)).id : null;
  const start = input.startDate ?? todayOf(ctx);
  const cycle = input.reviewCycleMonths ?? settings.carePlanReviewMonths;
  const plan = await createRecord(ctx, 'care_plan', { member_id: episode.member_id, episode_id: input.episodeId, assessment_id: assessmentId, start_date: start, review_cycle_months: cycle, domains: {} });
  const saved = await sysUpdate(ctx, 'care_plan', plan.id, { version: Number(existing[0]?.version ?? 0) + 1, lineage_id: randomUUID() });
  return getCarePlan(ctx, saved.id);
}

/** A change to an approved plan starts a new version. Goals and actions are carried over and keep their family ids. */
export async function newVersion(ctx: Ctx, planId: string, reason: string) {
  assertCan(ctx, 'care_plan.create'); await (await import('./note-corrections.js')).assertTraineeSupervised(ctx);
  const plan = await getRecord(ctx, 'care_plan', planId);
  if (plan.status !== 'active') throw badRequest('Only an approved care plan can have a new version. Edit the draft instead.');
  if (reason.trim().length < 3) throw badRequest('Enter why the plan is changing.');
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
    const copy = await sysCreate(ctx, 'care_plan_goal', { ...Object.fromEntries(goalCopy.map((k) => [k, goal[k] ?? null])), steps_for: goal.steps_for ?? null, care_plan_id: draft.id, member_id: plan.member_id, lineage_id: goal.lineage_id ?? goal.id });
    goalIds.set(String(goal.id), copy.id);
  }
  const copies = new Map(goalIds);
  for (const action of interventions) {
    const goalId = goalIds.get(String(action.goal_id));
    if (!goalId || action.status === 'cancelled') continue;
    const copy = await sysCreate(ctx, 'care_plan_intervention', { ...Object.fromEntries(actionCopy.map((k) => [k, action[k] ?? null])), care_plan_id: draft.id, goal_id: goalId, member_id: plan.member_id, lineage_id: action.lineage_id ?? action.id });
    copies.set(String(action.id), copy.id);
  }
  await copyWords(ctx, 'care_plan', planId, draft.id, copies);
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
    target_date: template.target_days ? addDays(today, Number(template.target_days)) : null, objectives: Array.isArray(template.objectives) ? (template.objectives as Row[]).map((o) => ({ text: o.text, target_date: o.days ? addDays(today, Number(o.days)) : null, status: 'not_started' })) : null, core_services: template.core_services ?? [],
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
  if (!['draft', 'returned'].includes(String(plan.status))) throw badRequest('This care plan was already submitted for approval.');
  await refuseOthersPen(ctx, 'care_plan', planId);
  const { goals, interventions } = await children(ctx, planId);
  const areas = await asksAreas(ctx, plan.episode_id);
  const problems = [...carePlanProblems(snapshotOf(plan, goals, interventions), areas), ...unexplained(plan, await noNeedOf(ctx, plan, goals, areas)), ...(await goalProblems(ctx, goals, areas, plan.episode_id)), ...stepProblems(goals, interventions), ...undecided(openSuggestions(await planWords(ctx, plan, goals, interventions)))];
  if (settingsOf(ctx).carePlanRequiresAssessment) { const a = await assessmentOf(ctx, await getRecord(ctx, 'episode', String(plan.episode_id), { system: true })); if (a.missing) problems.unshift(a.missing); else if (a.id && !plan.assessment_id) await sysUpdate(ctx, 'care_plan', planId, { assessment_id: a.id }); }
  if (problems.length) throw badRequest(`Before sending for approval: ${problems.join(' ')}`);
  if (plan.member_participated === null || plan.member_participated === undefined) throw badRequest('Record whether the member took part in making this plan.');
  const item = await openReview(ctx, { type: 'care_plan', object: 'care_plan', record_id: planId, summary: `Care plan ${plan.number} version ${plan.version}`, member_id: String(plan.member_id), episode_id: String(plan.episode_id), reviewer_id: reviewerId ?? (plan.reviewer_id as string | null) });
  await sysUpdate(ctx, 'care_plan', planId, { status: 'in_review', submitted_at: now().toISOString(), submitted_by: ctx.user.id, reviewer_id: item.reviewer_id ?? null, return_comment: null, returned_at: null });
  await closeTask(ctx, `care_plan_return:${planId}`);
  return getCarePlan(ctx, planId);
}

/** Actions with a staff owner and a date become tasks, linked both ways. */
async function tasksFromActions(ctx: Ctx, plan: RecordRow): Promise<number> {
  const found = await query<Row>(`select id, goal_id, step_id, description, responsible_user_id, due_date, start_date, frequency from o_care_plan_intervention where agency_id = $1 and care_plan_id = $2 and deleted_at is null and responsible_type = 'staff' and responsible_user_id is not null and due_date is not null and task_id is null and status in ('planned','in_progress')`, [ctx.agency.id, plan.id]);
  // An action is never due after the step it gets done, as the plan's page says it.
  const steps = new Map((await children(ctx, plan.id)).goals.flatMap((g) => (Array.isArray(g.objectives) ? (g.objectives as Row[]) : []).map((o) => [String(o.id), toDay(o.target_date)] as const)));
  const actions = found.map((a) => { const by = steps.get(String(a.step_id)); return by && by < toDay(a.due_date)! ? { ...a, due_date: by } : a; });
  for (const action of actions) {
    const task = await createTask(ctx, { subject: String(action.description).slice(0, 200), assignee_id: String(action.responsible_user_id), due_date: toDay(action.due_date), member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'to_do', description: `Care plan ${plan.number} action${action.frequency ? `, ${action.frequency}` : ''}.`, source: 'Care plan', source_key: `care_plan_action:${action.id}`, words: true });
    await sysUpdate(ctx, 'care_plan_intervention', String(action.id), { task_id: task.id });
  }
  return actions.length;
}

/** A closed case has no care plan in force. */
export async function closeCarePlans(ctx: Ctx, episodeId: string, reason: string): Promise<void> {
  const plans = await query<{ id: string }>(`select id from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status = 'active'`, [ctx.agency.id, episodeId]);
  for (const plan of plans) await sysUpdate(ctx, 'care_plan', plan.id, { status: 'closed' }, reason);
}

export async function approveCarePlan(ctx: Ctx, planId: string, comment?: string | null) {
  assertCan(ctx, 'notes.cosign');
  const plan = await getRecord(ctx, 'care_plan', planId, { system: true });
  if (plan.status !== 'in_review') throw badRequest('This care plan is not waiting for approval.');
  if (plan.author_id === ctx.user.id || plan.submitted_by === ctx.user.id) throw forbidden('You cannot approve your own care plan.');
  // The plan's own page and the review queue both end here: a trainee's plan waits for their supervisor of record whichever way it is decided.
  await (await import('../workforce/supervision.js')).assertSupervises(ctx, plan.submitted_by as string | null); await assertChecked(ctx, 'care_plan', planId, 'care_plan');
  const { goals, interventions } = await children(ctx, planId);
  // What is approved is the document as it was read: the records, and the form of their words. Comments are talk about it and stay out.
  const snapshot = { ...snapshotOf(plan, goals, interventions), words: withoutComments((await planWords(ctx, plan, goals, interventions)).parts) };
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
  await afterApproval(ctx, saved);
  return { ...(await getCarePlan(ctx, planId)), tasksCreated: tasks };
}

export async function returnCarePlan(ctx: Ctx, planId: string, comment: string) {
  assertCan(ctx, 'notes.cosign');
  const plan = await getRecord(ctx, 'care_plan', planId, { system: true });
  if (plan.status !== 'in_review') throw badRequest('This care plan is not waiting for approval.');
  if (comment.trim().length < 3) throw badRequest('Enter what needs to change.');
  // The version as it was sent back, so that the reviewer later sees what the author changed.
  const { goals, interventions } = await children(ctx, planId);
  await sysUpdate(ctx, 'care_plan', planId, { status: 'returned', returned_at: now().toISOString(), returned_by: ctx.user.id, return_comment: comment.trim(), returned_snapshot: snapshotOf(plan, goals, interventions) });
  await closeReview(ctx, 'care_plan', planId, 'care_plan', 'returned', comment);
  // The plan goes back to its author: the reviewer's open window no longer holds it.
  await query(`delete from writing_pen where agency_id = $1 and object = 'care_plan' and record_id = $2 and user_id = $3`, [ctx.agency.id, planId, ctx.user.id]);
  await createTask(ctx, { subject: 'Care plan returned for changes', lines: [['Care plan', String(plan.number)], comment.trim()], assignee_id: String(plan.submitted_by ?? plan.author_id), member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'review', priority: 'high', source: 'Review', source_key: `care_plan_return:${planId}` });
  return getCarePlan(ctx, planId);
}

/** The member's signature on the plan, or that they declined. Recorded by staff; kept apart from the supervisor's approval. */
export async function recordMemberSignature(ctx: Ctx, planId: string, input: { signerName?: string; relationship?: string | null; method?: string; declined?: boolean; reason?: string | null; note?: string | null; /** The day the paper was signed or the words were spoken; it may lie before today. */ signedOn?: string | null; fileId?: string | null }) {
  assertCan(ctx, 'care_plan.edit');
  const plan = await getRecord(ctx, 'care_plan', planId);
  if (['superseded', 'closed'].includes(String(plan.status))) throw badRequest('This version of the plan is no longer current.');
  if (plan.member_signed_at) throw badRequest('The member’s signature is already recorded.');
  if (input.declined) {
    await sysUpdate(ctx, 'care_plan', planId, { member_declined_signature: true, member_decline_reason: input.reason ?? 'declined', member_signature_note: input.note ?? null });
  } else {
    if (!input.signerName?.trim()) throw badRequest('Enter the name of the person who signed.');
    // An electronic signature is given by the signer on their own page (record-signature.ts), never typed for them here.
    if (!['written', 'verbal'].includes(String(input.method))) throw badRequest('Choose how it was signed. For an electronic signature, use Ask for signature.');
    if (!input.signedOn) throw fieldError('signedOn', 'Date signed is required.'); if (input.signedOn > todayOf(ctx)) throw fieldError('signedOn', 'The date signed cannot be in the future.');
    if (input.fileId && (await getRecord(ctx, 'document', input.fileId)).member_id !== plan.member_id) throw fieldError('fileId', 'Choose a file of this member.');
    await sysUpdate(ctx, 'care_plan', planId, { member_signed_at: now().toISOString(), member_signed_on: input.signedOn, member_signature_file_id: input.fileId ?? null, member_signer_name: input.signerName.trim(), member_signer_relationship: input.relationship ?? null, member_signature_method: input.method, member_signature_note: input.note ?? null, member_declined_signature: false, member_decline_reason: null });
  }
  return getCarePlan(ctx, planId);
}

export async function recordSummaryShared(ctx: Ctx, planId: string, how: string) {
  assertCan(ctx, 'care_plan.edit');
  await getRecord(ctx, 'care_plan', planId);
  if (!how.trim()) throw badRequest('Enter how the summary was shared.');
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

/** What a reviewer reads first: the plan against the version that was sent back, else against the approved version it replaces. */
export async function compareWithReviewed(ctx: Ctx, planId: string, last: { at: string; by_name: string | null; action: string; comment?: string | null } | null) {
  const plan = await getRecord(ctx, 'care_plan', planId, { system: true }); assertMaySee(ctx, plan, 'care plan');
  const prior = !plan.returned_snapshot && plan.prior_version_id ? await getRecord(ctx, 'care_plan', String(plan.prior_version_id), { system: true }) : null;
  const before = (plan.returned_snapshot ?? prior?.snapshot ?? null) as PlanSnapshot | null; if (!before) return null;
  const { goals, interventions } = await children(ctx, planId); const diff = diffCarePlans(before, snapshotOf(plan, goals, interventions));
  const [own] = await changeLines(ctx, [{ object: 'care_plan', record_id: planId, changes: Object.fromEntries(diff.plan.map((c) => [c.field, { from: c.from, to: c.to }])) }]);
  const lines: ChangeLine[] = [...own!];
  for (const [part, object, key, what] of [[diff.goals, 'care_plan_goal', 'goal', 'Goal'], [diff.interventions, 'care_plan_intervention', 'description', 'Action']] as const) {
    for (const x of part.added) lines.push({ field: object, label: `${what} added`, from: null, to: String((x as Row)[key] ?? '') });
    for (const x of part.removed) lines.push({ field: object, label: `${what} removed`, from: String((x as Row)[key] ?? ''), to: null });
    const said = await changeLines(ctx, part.changed.map((c) => ({ object, changes: Object.fromEntries(c.changes.map((f) => [f.field, { from: f.from, to: f.to }])) })));
    part.changed.forEach((c, i) => { for (const l of said[i]!) lines.push({ ...l, label: `${what} “${shortGoal(c.title)}”, ${l.label.toLowerCase()}` }); });
  }
  return plan.returned_snapshot && last ? { at: last.at, by: last.by_name, decision: last.action, comment: last.comment ?? null, lines }
    : { at: String(prior?.approved_at instanceof Date ? prior.approved_at.toISOString() : prior?.approved_at ?? ''), by: (prior?.approver_name as string | null) ?? null, decision: 'approved', comment: null, lines };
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
  const task = await createTask(ctx, { subject: String(action.description).slice(0, 200), assignee_id: (action.responsible_user_id as string | null) ?? ctx.user.id, due_date: toDay(action.due_date) ?? todayOf(ctx), member_id: String(plan.member_id), episode_id: String(plan.episode_id), type: 'to_do', source: 'Care plan', source_key: `care_plan_action:${action.id}`, words: true });
  await sysUpdate(ctx, 'care_plan_intervention', actionId, { task_id: task.id });
  return { task };
}

/** The plan was looked at on its review date and still fits. Sets the next review date. */
export async function markReviewed(ctx: Ctx, planId: string, note?: string | null) {
  assertCan(ctx, 'care_plan.edit');
  const plan = await getRecord(ctx, 'care_plan', planId);
  if (plan.status !== 'active') throw badRequest('Only approved plans can be reviewed. Finish the draft first.');
  const today = todayOf(ctx);
  const saved = await sysUpdate(ctx, 'care_plan', planId, { last_reviewed_on: today, review_due: addMonths(today, Number(plan.review_cycle_months ?? settingsOf(ctx).carePlanReviewMonths)) }, note ?? 'Reviewed, no change needed');
  await closeTask(ctx, `care_plan_review:${planId}`);
  return { plan: saved };
}

export async function reviewsDue(ctx: Ctx, options: { withinDays?: number; mine?: boolean } = {}) {
  assertCan(ctx, 'care_plan.view');
  const today = todayOf(ctx);
  const params: unknown[] = [ctx.agency.id, addDays(today, options.withinDays ?? 30)];
  const mine = options.mine ? `and (p.author_id = $${params.push(ctx.user.id)} or e.care_manager_id = $${params.length})` : '';
  const openPlans = openSql(ctx, 'care_plan', 'p.id', (v) => `$${params.push(v)}`);
  const rows = await query<Row>(
    `select p.id, p.number, p.version, p.review_due, p.last_reviewed_on, p.member_id, m.first_name, m.last_name, p.episode_id, e.number as episode_number, e.care_manager_id, u.name as care_manager_name
       from o_care_plan p join o_member m on m.id = p.member_id join o_episode e on e.id = p.episode_id left join "user" u on u.id = e.care_manager_id
      where p.agency_id = $1 and p.deleted_at is null and p.status = 'active' and p.review_due is not null and p.review_due <= $2::date and e.stage <> 'closed' ${mine} and ${openPlans}
      order by p.review_due asc limit 500`, params);
  // Episodes that are enrolled with no approved plan and a plan due date.
  const forCases: unknown[] = params.slice(0, 2); const mineCases = options.mine ? `and e.care_manager_id = $${forCases.push(ctx.user.id)}` : ''; const openCases = openSql(ctx, 'episode', 'e.id', (v) => `$${forCases.push(v)}`);
  const missing = await query<Row>(
    `select e.id as episode_id, e.number as episode_number, e.member_id, m.first_name, m.last_name, e.care_plan_due, e.care_manager_id
       from o_episode e join o_member m on m.id = e.member_id
      where e.agency_id = $1 and e.deleted_at is null and e.stage = 'enrolled' and e.care_plan_done is null and e.care_plan_due is not null and e.care_plan_due <= $2::date
        and not exists (select 1 from o_care_plan p where p.episode_id = e.id and p.deleted_at is null and p.status = 'active') ${mineCases} and ${openCases}
      order by e.care_plan_due asc limit 500`, forCases);
  const undated = await (await import('../casework/due-dates.js')).undatedCases(ctx, 'care_plan_due', Boolean(options.mine));
  return { today, undated, reviews: rows.map((r): Row & { overdue: boolean } => ({ ...r, overdue: String(r.review_due) < today })), plansDue: missing.map((r): Row & { overdue: boolean } => ({ ...r, overdue: String(r.care_plan_due) < today })) };
}

// ----- Library -----
/** Adds the starter library where it is missing (plan-start.ts). Agencies change, retire and add their own. */
export async function seedPlanLibrary(ctx: Ctx) {
  assertCan(ctx, 'setup.customize'); const { ensurePlanLibrary } = await import('./plan-start.js');
  await query(`update agency set settings = settings - 'planLibraryEdition' where id = $1`, [ctx.agency.id]); const of = async () => (await query<{ n: number }>(`select count(*)::int as n from o_care_plan_template where agency_id = $1 and library_key is not null`, [ctx.agency.id]))[0]!.n;
  const before = await of(); await ensurePlanLibrary(ctx.agency.id); return { created: (await of()) - before };
}

