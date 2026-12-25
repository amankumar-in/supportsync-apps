// One piece of work is one task. The workflow of a case asks for a step, and a rule of the product may ask for the same thing by itself: to request the authorization, to renew it, to check the coverage, to name a
// backup, to confirm the enrollment. Whoever comes second joins the task that is there, and the earlier date counts. Precedent: a Salesforce Flow step and a record rule that share one activity by its external key.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { StepDef } from '../workflow/types.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';

interface Work { key: string; /** The field, and a value it must allow, by which a step of a workflow finishes. */ step: [field: string, value?: string]; /** The step finishes with a record of this type instead, which has this value. */ event?: string; /** Or it finishes with a field that has this value, beside or in place of the record. */ field?: [field: string, value: string]; /** Steps of our templates that ask for it, where nothing of this kind finishes them. */ at?: string[]; /** Keys of tasks that rules make for the same thing. {episode} stands for the case. */ tasks: string[] }
export const SAME_WORK: Work[] = [
  { key: 'authorization_request', step: ['authorization.status', 'submitted'], tasks: ['authorization:episode:{episode}:request', 'authorization:%:request', 'coverage_change:%:authorization'] },
  // The plan pended the request and wants more: recorded on the authorization, asked for by the workflow. The reply or the decision ends it.
  { key: 'plan_information', step: ['authorization.info_replied_on'], tasks: ['authorization:%:reply'] },
  { key: 'authorization_renewal', step: ['renewal.status', 'submitted'], tasks: ['authorization:%:renew'] },
  // The date of the assessment is the case's (clinical/assessment-tasks.ts): it goes on the one task there is.
  { key: 'assessment', event: 'review_item', step: ['type', 'assessment'], field: ['assessment_review.status', 'pending'], tasks: ['assessment:{episode}:due', 'review_return:form_response:%:assessment', 'review_return:plan_form:%'] },
  // Work that a reviewer returned comes back to its step: one task, with the reviewer's words on it.
  { key: 'care_plan', event: 'review_item', step: ['type', 'care_plan'], field: ['care_plan_review.status', 'pending'], tasks: ['care_plan_return:%'] },
  { key: 'renewal_packet', at: ['l_check'], step: [''], tasks: ['renewal-returned:%'] },
  // After a denial there is one question, asked before anything ends.
  { key: 'denial', at: ['e_denrec'], step: [''], tasks: ['authorization:%:denied'] },
  { key: 'renewal_denial', at: ['l_norec'], step: [''], tasks: ['authorization:%:renewal_denied'] },
  { key: 'closing', at: ['n_hand'], step: [''], tasks: ['closing-returned:%'] },
  { key: 'transition_decision', at: ['m_type'], step: [''], tasks: ['transition:%:decide'] },
  { key: 'transition_care', at: ['m_care'], step: [''], tasks: ['transition:%:care_plan'] },
  { key: 'coverage_check', step: ['subject.eligibility_verified_on'], tasks: ['episode:{episode}:coverage'] },
  { key: 'backup', step: ['subject.backup_care_manager_id'], tasks: ['episode:{episode}:backup'] },
  { key: 'enrollment', step: ['subject.stage', 'enrolled'], tasks: ['episode:{episode}:enroll'] },
];
const patterns = (w: Work, episodeId: string) => w.tasks.map((t) => t.replace('{episode}', episodeId));
const like = (pattern: string, text: string) => new RegExp(`^${pattern.split('%').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`).test(text);
export const workOfKey = (sourceKey: string, episodeId: string) => SAME_WORK.find((w) => patterns(w, episodeId).some((p) => like(p, sourceKey))) ?? null;
/** Which of these works a step of a workflow asks for, read from what finishes it, so it also holds for an agency's own workflow. */
export function workOfStep(def: Pick<StepDef, 'completion' | 'key'>): string | null {
  const at = SAME_WORK.find((w) => w.at?.includes(def.key)); if (at) return at.key;
  type Conditions = { conditions?: Array<{ field?: string; value?: unknown }> } | undefined; const { event, field } = def.completion as { event?: { object?: string; conditions?: Conditions }; field?: Conditions };
  const says = (g: Conditions, [name, value]: [string, string?]) => Boolean(g?.conditions?.some((c) => c.field === name && (!value || [c.value].flat().includes(value))));
  return SAME_WORK.find((w) => !w.at && ((w.event ? event?.object === w.event && says(event.conditions, w.step) : says(field, w.step)) || (w.field && says(field, w.field))))?.key ?? null;
}

export interface OpenTask { id: string; subject: string; /** What the rule wrote on it. */ about: string | null; due: string | null; assignee_id: string | null; source_key: string; step: string | null; episode_id: string }
/** The open tasks of a case for one piece of work, the one of its workflow first. */
const openFor = (agencyId: string, w: Work, episodeId: string) => query<OpenTask>(
  `select t.id, t.subject, t.description as about, to_char(t.due_date, 'YYYY-MM-DD') as due, t.assignee_id, t.source_key, s.id as step, t.episode_id from o_task t left join wf_step s on s.task_id = t.id and s.agency_id = t.agency_id and s.work = $3
    where t.agency_id = $1 and t.episode_id = $2 and t.deleted_at is null and t.status not in ('done', 'cancelled') and (s.id is not null or t.source_key like any($4::text[])) order by (s.id is null), t.created_at, t.id`, [agencyId, episodeId, w.key, patterns(w, episodeId)]);
export const earlier = (a: string | null | undefined, b: string | null | undefined): string | null => (a && b ? (a < b ? a : b) : a ?? b ?? null);

/** A rule wants a task: the open one that already asks for the same work, with the earlier date of the two. Null when there is none. */
export async function joinedTask(ctx: Ctx, input: { source_key?: string | null; episode_id?: string | null; due_date?: string | null; subject?: string; description?: string | null }): Promise<string | null> {
  const w = input.source_key && input.episode_id ? workOfKey(input.source_key, input.episode_id) : null; if (!w) return null;
  const [open] = await openFor(ctx.agency.id, w, input.episode_id!); if (!open) return null;
  const patch: Record<string, unknown> = {}; const due = earlier(open.due, input.due_date?.slice(0, 10)); if (due !== open.due) patch.due_date = due;
  // What the rule found (the day of the first service, the number of a request) stands with the task that is there.
  const facts = [input.subject, input.description].filter(Boolean).join('\n'); const task = await getRecord(ctx, 'task', open.id, { system: true }); if (facts && !String(task.description ?? '').includes(facts)) patch.description = [task.description, facts].filter(Boolean).join('\n\n');
  if (Object.keys(patch).length) await updateRecord(ctx, 'task', open.id, patch, { system: true, reason: 'Another rule asked for the same work' });
  return open.id;
}
/** The last day of a piece of work on a case: that of its open task. Null while no task asks for it. A person who may not see the task is not told its day. */
export async function dayOfWork(ctx: Ctx, work: string, episodeId: string): Promise<string | null> {
  const w = SAME_WORK.find((x) => x.key === work); if (!w || !ctx.can('task.view')) return null; return (await openFor(ctx.agency.id, w, episodeId)).find((t) => t.due)?.due ?? null;
}
/** A step of a workflow wants a task: the open one of a rule that it takes over. */
export async function taskToAdopt(agencyId: string, work: string | null, episodeId: string): Promise<OpenTask | null> {
  const w = SAME_WORK.find((x) => x.key === work); return w ? (await openFor(agencyId, w, episodeId)).find((t) => !t.step) ?? null : null;
}

/** The step of a case that sends the plan's referral form. The form goes out before the request for authorization, so nothing asks for the request while the task of this step is open. A step that sends keeps its state in `work`, so it is known by its key. */
export const REFERRAL_STEP = 'b_refsend';
export const referralToSend = async (agencyId: string, episodeId: string): Promise<boolean> => (await query(`select 1 from wf_step s join o_task t on t.id = s.task_id and t.agency_id = s.agency_id where s.agency_id = $1 and s.step_key = $3 and t.episode_id = $2 and t.deleted_at is null and t.status not in ('done', 'cancelled') limit 1`, [agencyId, episodeId, REFERRAL_STEP])).length > 0;

/** At the start: names the work of the open steps on file, and leaves one task where two asked for the same. Finds nothing the second time. */
export async function joinSameWork(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js'); const { loadVersion } = await import('../workflow/runtime.js');
  for (const g of await query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`)) await inAgency(g.id, async () => {
    const steps = await query<{ id: string; step_key: string; version_id: string }>(`select s.id, s.step_key, i.version_id from wf_step s join wf_instance i on i.id = s.instance_id and i.status = 'active' where s.agency_id = $1 and s.status in ('available', 'in_progress', 'blocked') and s.work is null and s.task_id is not null`, [g.id]);
    const named = new Map<string, string[]>(); for (const s of steps) { const def = (await loadVersion(s.version_id)).steps.get(s.step_key); const work = def && workOfStep(def); if (work) named.set(work, [...(named.get(work) ?? []), s.id]); }
    for (const [work, ids] of named) await query(`update wf_step set work = $2 where id = any($1::uuid[])`, [ids, work]);
    let ctx: Ctx | null = null;
    // The request for authorization is asked for once the referral form went out: until then the case has one of the two tasks.
    for (const t of await query<{ id: string }>(`select t.id from o_task t where t.agency_id = $1 and t.source_key = 'authorization:episode:' || t.episode_id || ':request' and t.deleted_at is null and t.status not in ('done', 'cancelled')
        and exists (select 1 from wf_step s join o_task r on r.id = s.task_id and r.agency_id = s.agency_id and r.deleted_at is null and r.status not in ('done', 'cancelled') where s.agency_id = t.agency_id and s.step_key = $2 and r.episode_id = t.episode_id)`, [g.id, REFERRAL_STEP])) {
      ctx ??= await systemCtx(g.id); await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'The referral form goes to the plan first' }, { system: true, quiet: true, reason: 'The referral form goes to the plan first' });
    }
    // Example data used to ask for the assessment by hand, beside the workflow and with a date of its own.
    const [agency] = await query<Ctx['agency']>(`select * from agency where id = $1`, [g.id]);
    if (agency && isFictionalOnly(agency)) await query(`update o_task t set source_key = 'assessment:' || t.episode_id || ':due' where t.agency_id = $1 and t.source = 'person' and t.source_key is null and t.subject like 'Complete assessment for %' and t.deleted_at is null and t.status not in ('done', 'cancelled') and exists (select 1 from o_episode e where e.id = t.episode_id and e.stage = 'enrolled')`, [g.id]);
    for (const w of SAME_WORK) for (const c of await query<{ id: string }>(
      `select t.episode_id as id from o_task t left join wf_step s on s.task_id = t.id and s.agency_id = t.agency_id and s.work = $2 where t.agency_id = $1 and t.episode_id is not null and t.deleted_at is null and t.status not in ('done', 'cancelled')
        and (s.id is not null or t.source_key like any(select replace(p, '{episode}', t.episode_id::text) from unnest($3::text[]) p)) group by t.episode_id having count(*) > 1`, [g.id, w.key, w.tasks])) {
      const [keep, ...rest] = await openFor(g.id, w, c.id); if (!keep || !rest.length) continue; ctx ??= await systemCtx(g.id);
      const due = rest.reduce((d, t) => earlier(d, t.due), keep.due); if (due !== keep.due) await updateRecord(ctx, 'task', keep.id, { due_date: due }, { system: true, quiet: true, reason: 'The same work was due earlier on a second task' });
      for (const t of rest) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: `The same work is on the task “${keep.subject}”`.slice(0, 250) }, { system: true, quiet: true, reason: 'Two tasks asked for the same work' });
    }
    // The sharing form is asked for once per member. Two rules used to ask with other words. The offer that stays keeps the earlier date.
    for (const t of await query<{ id: string; due: string | null; keep: string; keep_due: string | null }>(`select a.id, to_char(a.due_date, 'YYYY-MM-DD') as due, b.id as keep, to_char(b.due_date, 'YYYY-MM-DD') as keep_due from o_task a join lateral (
        select x.id, x.due_date from o_task x where x.agency_id = a.agency_id and x.source_key = 'consent_offer:' || a.member_id and x.deleted_at is null and x.status not in ('done', 'cancelled') order by x.due_date nulls last, x.created_at limit 1) b on true
      where a.agency_id = $1 and a.source_key = 'episode:' || a.episode_id || ':ascmi' and a.deleted_at is null and a.status not in ('done', 'cancelled') order by a.due_date desc nulls first`, [g.id])) {
      ctx ??= await systemCtx(g.id); const due = earlier(t.due, t.keep_due);
      if (due !== t.keep_due) await updateRecord(ctx, 'task', t.keep, { due_date: due }, { system: true, quiet: true, reason: 'The same work was due earlier on a second task' });
      await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'The same work is on the task that offers the sharing form' }, { system: true, quiet: true, reason: 'Two tasks asked for the same work' });
    }
  });
}
