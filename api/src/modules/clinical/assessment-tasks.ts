// What the comprehensive assessment asks of staff and when: the plan's date with its source, "due date not published" under 21, the member who turns 21
// while it is open, blank required answers, and the reassessment offered after a change. Nothing here switches a form, and no date is made up.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, logFailure } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, onRecordEvent, updateRecord, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { assessmentSource } from '../planforms/assessment.js';
import { NOT_PUBLISHED } from '../tasks/defaults.js';
import { documentationDue } from './documentation-rules.js';
import { closeTask, createTask, settingsOf, supervisorOf, sys, sysCreate, sysUpdate, todayOf } from './common.js';
import { addDays, addMonths, ageOn, toDay } from './rules.js';

const PLAN_SOURCE = 'Plan source, not confirmed for this agency.';
const PLAN_BASIS = 'Plan source, not confirmed for this agency';
const us = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

interface Stage { episode: RecordRow; member: RecordRow; planName: string; payerId: string; decisionOn: string | null }
/** The case, when its comprehensive assessment is open and is the plan's own form. */
async function openStage(ctx: Ctx, episodeId: string): Promise<Stage | null> {
  const [episode] = await query<RecordRow>(`select * from o_episode where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, episodeId]);
  if (!episode || String(episode.stage) === 'closed' || episode.assessment_done) return null;
  const source = await assessmentSource(ctx.agency.id, { episodeId });
  if (source.source !== 'plan') return null;
  const [member] = await query<RecordRow>(`select * from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, episode.member_id]);
  if (!member) return null;
  const [decision] = await query<{ on: string | null }>(
    `select to_char(decision_on, 'YYYY-MM-DD') as on from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial', 'expired') and coalesce(type, 'initial') not in ('outreach', 'reauthorization', 'extension')
       and (episode_id = $3 or episode_id is null) and decision_on is not null order by decision_on limit 1`, [ctx.agency.id, episode.member_id, episodeId]);
  return { episode, member, planName: source.planName!, payerId: String(episode.payer_id), decisionOn: decision?.on ?? null };
}

const under21 = (ctx: Ctx, member: RecordRow) => { const dob = toDay(member.date_of_birth); return Boolean(dob) && ageOn(dob!, todayOf(ctx)) < 21; };

/** What the assessment task says about its date. Null when there is nothing to say yet. */
export function dueLine(ctx: Ctx, stage: Stage): { due: string | null; text: string } | null {
  const due = toDay(stage.episode.assessment_due);
  if (due) return { due, text: `Due ${us(due)}: 30 days after the initial service authorization decision${stage.decisionOn ? ` of ${us(stage.decisionOn)}` : ''}. Source: ${stage.planName} forms outline. ${PLAN_SOURCE}` };
  if (under21(ctx, stage.member) && stage.decisionOn) {
    const days = settingsOf(ctx).under21AssessmentReminderDays;
    return { due: null, text: `Due date not published. ${stage.planName} has published no due date for a member under 21.${days ? ` Agency reminder, not a deadline: ${us(addDays(stage.decisionOn, days))}.` : ''}` };
  }
  return null;
}

const openWorkflowTasks = (ctx: Ctx, episodeId: string) => query<{ id: string; description: string | null }>(
  `select id, description from o_task t where agency_id = $1 and episode_id = $2 and source = 'workflow' and exists (select 1 from wf_step s where s.agency_id = t.agency_id and s.work = 'assessment' and t.source_key = 'wf:' || s.instance_id || ':' || s.step_key) and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, episodeId]);

/** An assessment on the agency's own form has one due date too, the one on the case: the task of the workflow does not keep an earlier one of its own beside it. */
async function sameDate(ctx: Ctx, episodeId: string): Promise<void> {
  const [due] = await query<{ on: string }>(`select to_char(assessment_due, 'YYYY-MM-DD') as on from o_episode where agency_id = $1 and id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' and assessment_done is null and assessment_due is not null`, [ctx.agency.id, episodeId]); if (!due) return;
  const late = await query<{ id: string }>(`select id from o_task where agency_id = $1 and episode_id = $2 and source = 'workflow' and source_key like 'wf:%:f_assess' and deleted_at is null and status not in ('done', 'cancelled') and due_date is distinct from $3::date and coalesce(due_date_basis, '') like 'Agency target%'`, [ctx.agency.id, episodeId, due.on]);
  for (const t of late) await updateRecord(ctx, 'task', t.id, { due_date: due.on, due_date_basis: 'Assessment due date of the case' }, { system: true });
}

/** Brings the assessment's tasks into line with what is on file. Safe to run again. */
export async function syncAssessmentTasks(ctx: Ctx, episodeId: string): Promise<void> {
  const key = `assessment:${episodeId}:due`;
  const stage = await openStage(ctx, episodeId);
  if (!stage) { await closeTask(ctx, key); await closeTask(ctx, `assessment:${episodeId}:age21`); return sameDate(ctx, episodeId); }
  const owner = (stage.episode.care_manager_id as string | null) ?? (await supervisorOf(ctx, ctx.user.id, episodeId));
  const base = { member_id: String(stage.episode.member_id), episode_id: episodeId, source: 'Assessment' };
  const line = dueLine(ctx, stage);
  if (line) {
    const young = !line.due;
    const days = settingsOf(ctx).under21AssessmentReminderDays;
    const workflow = await openWorkflowTasks(ctx, episodeId);
    if (workflow.length) {
      for (const task of workflow) if (!String(task.description ?? '').includes(line.text)) {
        const kept = String(task.description ?? '').split('\n\nAssessment date: ')[0]!;
        await updateRecord(ctx, 'task', task.id, { description: `${kept}\n\nAssessment date: ${line.text}`, due_date: line.due, due_date_basis: young ? NOT_PUBLISHED : PLAN_BASIS }, { system: true });
      }
      await closeTask(ctx, key);
    } else {
      const task = await createTask(ctx, { ...base, subject: young ? 'Complete the comprehensive assessment (the plan has not published a due date)' : 'Complete the comprehensive assessment', short: 'Complete the assessment', assignee_id: owner, due_date: line.due, description: line.text, type: 'follow_up', source_key: key });
      const remind = young && days && stage.decisionOn ? `${addDays(stage.decisionOn, days)}T17:00:00Z` : null;
      const basis = young ? NOT_PUBLISHED : PLAN_BASIS;
      if (task.due_date_basis !== basis || String(task.description ?? '') !== line.text || toDay(task.due_date) !== line.due) await updateRecord(ctx, 'task', task.id, { description: line.text, due_date: line.due, due_date_basis: basis, remind_at: remind }, { system: true });
    }
    if (young) {
      // One question to each plan. An answered one is not asked again.
      const askKey = `assessment:ask_plan:${stage.payerId}`;
      const asked = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, askKey]);
      if (!asked.length) await createTask(ctx, { subject: `Ask ${stage.planName} when the assessment of a member under 21 is due`, short: 'Ask for the assessment date', assignee_id: await supervisorOf(ctx, owner ?? ctx.user.id, episodeId), type: 'follow_up', description: 'The plan has published no due date for its under-21 assessment form.', source: 'Assessment', source_key: askKey });
    }
  }
  // A 21st birthday while the assessment is open: which form applies turns on a date the plan has not confirmed, so a named person decides.
  const dob = toDay(stage.member.date_of_birth);
  const opened = toDay(stage.episode.enrolled_on) ?? toDay(stage.episode.created_at);
  const turns = dob ? addMonths(dob, 21 * 12) : null;
  if (turns && opened && turns > opened && turns <= todayOf(ctx)) {
    const sent = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, `assessment:${episodeId}:age21`]);
    if (!sent.length) await createTask(ctx, {
      ...base, subject: 'Choose the assessment form: the member turned 21 while it was open', short: 'Choose the assessment form', priority: 'high', due_date: todayOf(ctx), type: 'follow_up',
      assignee_id: settingsOf(ctx).assessmentFormDeciderId || (await supervisorOf(ctx, owner ?? ctx.user.id, episodeId)) || owner,
      description: `The member turned 21 on ${us(turns)}. ${stage.planName} has not confirmed which date decides between its adult and under-21 forms. No form was changed.`, source_key: `assessment:${episodeId}:age21`,
    });
  }
}

/** Every open assessment of one agency, or of all: birthdays arrive without anybody saving anything. */
export async function syncAllAssessmentTasks(agencyId?: string): Promise<number> {
  const rows = await query<{ id: string; agency_id: string }>(
    `select e.id, e.agency_id from o_episode e join o_payer p on p.id = e.payer_id where e.deleted_at is null and e.stage = 'enrolled' and e.assessment_done is null ${agencyId ? 'and e.agency_id = $1' : ''}`, agencyId ? [agencyId] : []);
  if (!rows.length) return 0;
  const { systemCtx } = await import('../workflow/store.js');
  for (const row of rows) await syncAssessmentTasks(await systemCtx(row.agency_id), row.id).catch(logFailure('Assessment tasks for a case'));
  return rows.length;
}

onRecordEvent(async ({ type, ctx, object, record }) => {
  if (type === 'deleted') return;
  if (object === 'episode') await syncAssessmentTasks(ctx, String(record.id));
  else if (object === 'authorization' && record.episode_id) await syncAssessmentTasks(ctx, String(record.episode_id));
  else if (object === 'task' && type === 'created' && record.source === 'workflow' && record.episode_id && (await openWorkflowTasks(ctx, String(record.episode_id))).some((t) => t.id === record.id)) await syncAssessmentTasks(ctx, String(record.episode_id));
});

// ----- Blank required answers -----
/** One task per page of a submitted assessment draft that has required answers blank, for the author, each opening that page. Filled pages close theirs. */
export async function blankTasks(ctx: Ctx, record: RecordRow, title: string, blanks: Array<{ page: number; label: string }>, pages: number, open: boolean): Promise<void> {
  for (let page = 1; page <= pages; page++) {
    const key = `plan_form:${record.id}:blank:${page}`;
    const here = blanks.filter((b) => b.page === page);
    if (!here.length) { await closeTask(ctx, key); continue; }
    if (!open) continue;
    await createTask(ctx, {
      subject: `Fill in the blank required answers on page ${page}: ${title}`.slice(0, 200), short: `Fill in page ${page}`, type: 'follow_up', priority: 'high', due_date: todayOf(ctx), assignee_id: String(record.review_requested_by ?? ctx.user.id),
      member_id: (record.member_id as string | null) ?? null, episode_id: (record.episode_id as string | null) ?? null, description: `${here.slice(0, 20).map((b) => b.label).join('\n')}${here.length > 20 ? `\nand ${here.length - 20} more` : ''}`, source: 'Assessment', source_key: key,
    });
  }
}

// ----- Reassessment after a change -----
async function offer(ctx: Ctx, memberId: string, trigger: 'needs_change' | 'transition', detail: string, sourceKey: string | null): Promise<RecordRow | null> {
  const [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, memberId]);
  if (!episode) return null;
  if (sourceKey && (await query(`select 1 from o_reassessment_offer where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, sourceKey])).length) return null;
  return sysCreate(ctx, 'reassessment_offer', { member_id: memberId, episode_id: episode.id, trigger, detail, source_key: sourceKey, status: 'offered' });
}

onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'transition_event' || type !== 'created' || record.type === 'death') return;
  // A plan's file reports stays of the last months. One long over is history.
  if (record.source === 'plan' && (toDay(record.discharge_date) ?? toDay(record.admit_date) ?? todayOf(ctx)) < addDays(todayOf(ctx), -30)) return;
  await offer(ctx, String(record.member_id), 'transition', `Transition ${String(record.number)}`, `transition:${record.id}`);
});

defineAction({
  name: 'record_needs_change', title: 'Record a change in needs', effect: 'change', permission: ['reassessment_offer.view', 'form_response.create'],
  description: 'Records that a member’s needs changed, and offers a reassessment. The reassessment task is made only when a person accepts the offer.',
  input: z.object({ member_id: z.uuid().describe('The member.'), detail: z.string().trim().min(3, 'Describe what changed.').max(1000).describe('What changed.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id);
    const saved = await offer(ctx, i.member_id, 'needs_change', i.detail, null);
    if (!saved) throw badRequest('This member has no open episode.');
    return { id: saved.id };
  },
});

defineAction({
  name: 'answer_reassessment_offer', title: 'Answer a reassessment offer', effect: 'change', permission: ['reassessment_offer.view', 'form_response.create'],
  description: 'Accepts a reassessment offer, which makes a task for the care manager, or dismisses it with a reason.',
  input: z.object({ offer_id: z.uuid().describe('The offer.'), answer: z.enum(['accept', 'dismiss']).describe('Make the task, or dismiss the offer.'), reason: z.string().trim().max(1000).optional().describe('Why no reassessment is needed, when dismissed.') }),
  run: async (ctx, i) => {
    const o = await getRecord(ctx, 'reassessment_offer', i.offer_id);
    if (o.status !== 'offered') throw badRequest('This offer is already answered.');
    if (i.answer === 'dismiss' && !i.reason) throw badRequest('Reason is required.');
    await sysUpdate(ctx, 'reassessment_offer', o.id, sys({ status: i.answer === 'accept' ? 'accepted' : 'dismissed', decided_by: ctx.user.id, decided_on: todayOf(ctx), dismiss_reason: i.answer === 'dismiss' ? i.reason : null }));
    if (i.answer === 'accept') {
      const [episode] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, o.episode_id]);
      await createTask(ctx, { subject: 'Reassess the member', short: 'Reassess the member', type: 'follow_up', assignee_id: episode?.care_manager_id ?? ctx.user.id, member_id: String(o.member_id), episode_id: o.episode_id as string | null, description: String(o.detail ?? ''), source: 'Assessment', source_key: `reassess_offer:${o.id}` });
    }
    return { id: o.id };
  },
});

// ----- The compliance list: reassessments and plan reviews, each with where its date comes from -----
export interface ComplianceItem { kind: 'reassessment' | 'plan_review' | 'rule'; id: string; member_id: string; member: string; title: string; due: string; overdue: boolean; source: string; /** The care manager of the case. */ owner_id: string | null; /** For a documentation rule: the document, its case, and the one that waits for a signature. */ what?: string; episode_id?: string; form_id?: string | null; waiting_id?: string | null }
export async function complianceList(ctx: Ctx, withinDays = 30): Promise<ComplianceItem[]> {
  const horizon = addDays(todayOf(ctx), withinDays);
  const rows: ComplianceItem[] = [];
  if (ctx.can('form_response.view')) rows.push(...await query<ComplianceItem>(
    `select 'reassessment' as kind, r.id, r.member_id, concat_ws(', ', m.last_name, m.first_name) as member, r.form_name as title, to_char(r.next_due, 'YYYY-MM-DD') as due,
            coalesce(t.source_label, 'Agency setting. Not confirmed.') as source, e.care_manager_id as owner_id
       from o_form_response r join o_member m on m.id = r.member_id left join o_episode e on e.id = r.episode_id and e.agency_id = r.agency_id left join o_assessment_template t on t.agency_id = r.agency_id and t.program_id = r.program_id and t.form_id = r.form_id and t.active and t.deleted_at is null
      where r.agency_id = $1 and r.deleted_at is null and r.next_due is not null and r.next_due <= $2::date and r.status <> 'draft' and m.deleted_at is null
        and not exists (select 1 from o_form_response n where n.agency_id = r.agency_id and n.member_id = r.member_id and n.form_id = r.form_id and n.deleted_at is null and n.status <> 'draft' and n.completed_at > r.completed_at)
        ${ctx.can('phi.sensitive') ? '' : 'and r.sensitive is not true'} order by r.next_due limit 300`, [ctx.agency.id, horizon]));
  if (ctx.can('care_plan.view')) rows.push(...await query<ComplianceItem>(
    `select 'plan_review' as kind, p.id, p.member_id, concat_ws(', ', m.last_name, m.first_name) as member, 'Care plan ' || p.number as title, to_char(p.review_due, 'YYYY-MM-DD') as due,
            'Agency review cycle. Not confirmed.' as source, e.care_manager_id as owner_id
       from o_care_plan p join o_member m on m.id = p.member_id left join o_episode e on e.id = p.episode_id and e.agency_id = p.agency_id where p.agency_id = $1 and p.deleted_at is null and p.status = 'active' and p.review_due is not null and p.review_due <= $2::date and m.deleted_at is null order by p.review_due limit 300`, [ctx.agency.id, horizon]));
  rows.push(...await documentationDue(ctx, horizon));
  // Only the members this person may open.
  const seen = await visibleIds(ctx, 'member', rows.map((r) => r.member_id));
  const today = todayOf(ctx);
  return rows.filter((r) => seen.has(r.member_id)).map((r) => ({ ...r, overdue: r.due < today })).sort((a, b) => a.due.localeCompare(b.due));
}
