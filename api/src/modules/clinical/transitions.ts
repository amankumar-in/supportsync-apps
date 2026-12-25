// Transitions (flow phase 13): a hospital stay, a release from custody, a housing change, a move, a change of health
// plan, a new ECM provider, a death. Whoever records one, the same things follow: follow-up tasks from the agency's
// template for an owner with a backup, an alert the owner must acknowledge within the agency's own time, escalation to
// the backup and the supervisors when it is not, a prompt to review the care plan, and, where the change may end ECM
// with this agency, the rule shown as information and a person's decision. A recorded death stops every message to
// the member at once. Nothing here creates an authorization, switches a payer or tells a plan anything.
import { holdersOf } from '../../platform/by-role.js';
import { taskSeenSql } from '../tasks/sensitive.js';
import { isEcmType } from '../casework/program-rules.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, forbidden, logFailure } from '../../lib/errors.js';
import { getRecord, onRecordEvent } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { notify, systemCtx } from '../workflow/store.js';
import { createTask, settingsOf, sysUpdate, todayOf } from './common.js';
import { addDays, toDay } from './rules.js';
import { leadFor, startStay } from './tcs.js';

/** Changes that may end ECM with this agency. A person decides; the product only says so. */
export const ENDING_TYPES = ['plan_change', 'coverage_loss', 'moved_away', 'incarceration', 'provider_change', 'death'];
const STAY_TYPES = ['ed_visit', 'hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment'];

export interface TemplateTask { subject: string; short?: string; dueDays: number; priority?: 'normal' | 'high'; /** For a date that is the plan’s or the state’s: what it is and where it comes from. */ label?: string; source?: string }
/** Follow-up tasks made when a transition is recorded, unless the agency wrote its own for that kind. Due dates count from the day it happened. */
export const DEFAULT_TASKS: Record<string, TemplateTask[]> = {
  custody_release: [{ subject: 'Contact the member after release from custody', short: 'Contact after release', dueDays: 2, priority: 'high' }, { subject: 'Check that coverage is active again, and help get it back if not', short: 'Check coverage is active', dueDays: 5 }, { subject: 'Help the member with medicines, appointments and a place to stay', short: 'Help with the first needs', dueDays: 7 }],
  housing_change: [{ subject: 'Find out where the member is staying and how to stay in touch', short: 'Confirm the current address', dueDays: 3, priority: 'high' }, { subject: 'Update the member’s address and safe ways to contact them', short: 'Update address and contacts', dueDays: 3 }],
  plan_change: [{ subject: 'Confirm the member’s new health plan with an eligibility check', short: 'Check the new health plan', dueDays: 2, priority: 'high' }, { subject: 'Tell the member what happens to ECM with the new plan', short: 'Explain what happens to ECM', dueDays: 5 }],
  coverage_loss: [{ subject: 'Check whether the member lost coverage', short: 'Check the loss of coverage', dueDays: 2, priority: 'high' }, { subject: 'Help the member renew coverage or get it back', short: 'Help get coverage back', dueDays: 5, priority: 'high' }],
  moved_away: [{ subject: 'Confirm the member’s new address and county', short: 'Confirm the new address', dueDays: 3, priority: 'high' }, { subject: 'Help the member find services near the new home', short: 'Find services near the home', dueDays: 10 }],
  incarceration: [{ subject: 'Confirm the custody status and the expected release date, from a named source', short: 'Confirm the release date', dueDays: 3, priority: 'high' }],
  provider_change: [{ subject: 'Ask the plan which ECM provider now serves the member', short: 'Ask who the new provider is', dueDays: 3, priority: 'high' }, { subject: 'Prepare a warm handoff to the new provider, with the member’s permission', short: 'Prepare the handoff', dueDays: 7 }, { subject: 'Check that the plan changed the ECM provider', short: 'Check the provider change', dueDays: 30, label: 'Plan’s deadline: change of ECM provider', source: 'State guidance: plans put a requested change of ECM provider in place within 30 days' }],
  death: [{ subject: 'Confirm the death with a named person and record the date', short: 'Confirm the date of death', dueDays: 1, priority: 'high' }, { subject: 'Tell the care team, and cancel the member’s future appointments', short: 'Inform team, cancel visits', dueDays: 1, priority: 'high' }],
  other: [{ subject: 'Follow up with the member after the change', short: 'Follow up after the change', dueDays: 3, priority: 'high' }],
};

/** What the state's guidance says about a change that may end ECM here. Shown as information; it creates nothing. */
const INFORMATION: Record<string, string[]> = {
  plan_change: [
    'The new plan must automatically authorize ECM for a member who had it in the last 90 days with the old plan (DHCS ECM Policy Guide).',
    'A person records a plan change. The payer on the case is never switched automatically, and nothing is copied from one plan’s forms to another’s.',
  ],
  provider_change: ['State guidance: plans are expected to put a requested change of ECM provider in place within 30 days.', 'A warm handoff shares information only with the member’s permission.'],
  incarceration: ['Pre-release services for a member in custody are a separate fee-for-service process. They are not billed or reported as ECM with this agency.'],
  coverage_loss: ['Care records are kept. Record services after coverage ends; their charges are held and nothing is billed for those dates.'],
  moved_away: ['A move out of the plan’s service area usually means a change of plan. The new plan decides about ECM there.'],
  death: ['Every message to the member has been stopped. The case is closed through the closing steps, by a person, with the date and the source recorded.'],
};

const ackHours = (ctx: Ctx) => settingsOf(ctx).transitionAckHours;
function templateFor(ctx: Ctx, type: string): TemplateTask[] {
  const own = settingsOf(ctx).transitionTasks?.[type];
  return Array.isArray(own) && own.length ? own : DEFAULT_TASKS[type] ?? [];
}

/** An agency’s own list may have kept a sentence of ours: its short words are found by it. */
const shortOf = (subject: string): string | undefined => Object.values(DEFAULT_TASKS).flat().find((t) => t.subject === subject)?.short;

const RELEASE_CONTACT = DEFAULT_TASKS.custody_release![0]!;
/** Days after a release until the member must be contacted, as the agency set it. Null when the agency took this task out. */
export const releaseContact = (ctx: Ctx): { subject: string; days: number } | null => { const t = templateFor(ctx, 'custody_release').find((x) => x.subject === RELEASE_CONTACT.subject); return t ? { subject: t.subject, days: t.dueDays } : null; };

/** Stops every message to a member whose death is recorded: what is queued is blocked now, and the sender refuses anything later. */
export async function stopMessagesFor(ctx: Ctx, memberId: string, date: string | null): Promise<{ blocked: number }> {
  const member = await getRecord(ctx, 'member', memberId, { system: true });
  const patch: Record<string, unknown> = { reminders_exempt: true, portal_enabled: false };
  if (!member.date_of_death && date) patch.date_of_death = date;
  if (member.status !== 'deceased') patch.status = 'deceased';
  await sysUpdate(ctx, 'member', memberId, patch, 'A death was recorded: messages to the member are stopped');
  const blocked = await query<{ id: string }>(`update outbox_message set status = 'blocked', error = 'The member is recorded as deceased. No message is sent.' where agency_id = $1 and member_id = $2 and status = 'queued' returning id`, [ctx.agency.id, memberId]);
  return { blocked: blocked.length };
}

// A date of death typed on the member's record does the same as a death recorded as a transition.
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'member' || !(type === 'created' ? record.date_of_death : type === 'updated' && changes.date_of_death?.to && !changes.date_of_death.from)) return;
  await stopMessagesFor(ctx, record.id, toDay(record.date_of_death)); await (await import('../casework/care-rules.js')).closeAfterDeath(ctx, record.id);
});

// Whichever screen or import records the transition, the same follow-up starts.
onRecordEvent(async (event) => {
  if (event.object !== 'transition_event' || event.type !== 'created') return;
  const record = event.record; const ctx = event.ctx;
  const type = String(record.type);
  const happened = toDay(record.admit_date) ?? toDay(record.learned_on) ?? todayOf(ctx);
  // A plan's member file reports stays of the last six months. One that ended or began over 30 days ago is history: it is kept, and asks nobody for anything.
  if (record.source === 'plan' && (toDay(record.discharge_date) ?? happened) < addDays(todayOf(ctx), -30)) {
    await sysUpdate(ctx, 'transition_event', String(record.id), { status: 'closed', closed_on: todayOf(ctx), closing_note: 'Reported by the health plan more than 30 days after it happened.' }); return;
  }
  const owner = (record.owner_user_id as string | null) && record.owner_user_id !== 'system' ? String(record.owner_user_id) : null;
  const [episode] = await query<{ id: string; care_manager_id: string | null; backup_care_manager_id: string | null; supervisor_id: string | null }>(
    `select id, care_manager_id, backup_care_manager_id, supervisor_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' ${record.episode_id ? 'and id = $3' : ''} order by (sensitive_tags is not null), created_at desc limit 1`,
    record.episode_id ? [ctx.agency.id, record.member_id, record.episode_id] : [ctx.agency.id, record.member_id]);
  const assignee = owner ?? (await leadFor(ctx, record)) ?? episode?.care_manager_id ?? (ctx.user.id !== 'system' ? ctx.user.id : null);
  // The backup on the case, else its supervisor, unless a person was named.
  const backup = (record.backup_user_id as string | null) ?? [episode?.backup_care_manager_id, episode?.supervisor_id].find((x) => x && x !== assignee) ?? null;
  const base = { member_id: String(record.member_id), episode_id: (record.episode_id as string | null) ?? episode?.id ?? null, assignee_id: assignee, source: 'Transition of care' };
  const today = todayOf(ctx);
  const made: string[] = [];
  // What is said about ECM goes only to a case in ECM.
  const [caseProgram] = base.episode_id ? await query<{ type: string | null }>(`select p.type from o_episode e join o_program p on p.id = e.program_id where e.id = $1`, [base.episode_id]) : []; const ecm = isEcmType(caseProgram?.type);
  const about = (s: string) => (ecm ? s : s.replace('what happens to their ECM with the new plan', 'what happens to their services with the new plan').replace('which ECM provider now serves', 'who now serves').replace('whether ECM with this agency ends', 'whether the case ends').replace(' If ECM ends, start', ' If it ends, start'));
  const facts = (INFORMATION[type] ?? []).filter((x) => ecm || !/\bECM\b/.test(x));
  // The custody stay owns the dates of a release and asks for the first meeting (programs/reentry.ts), so the contact is not asked for a second time here.
  const { stayOf } = await import('../programs/custody-link.js'); const stay = await stayOf(ctx, record);
  for (const [index, t] of templateFor(ctx, type).entries()) {
    if (stay && ((type === 'custody_release' && t.subject === RELEASE_CONTACT.subject) || (type === 'incarceration' && index === 0 && t.subject === DEFAULT_TASKS.incarceration![0]!.subject && stay.expected_release_on))) continue;
    const due = addDays(happened, t.dueDays);
    const task = await createTask(ctx, { ...base, subject: about(t.subject), short: about(t.short ?? shortOf(t.subject) ?? '') || null, due_date: due, priority: t.priority ?? 'normal', type: 'follow_up', ...(t.label && t.source ? { deadline: { label: t.label, source: t.source } } : {}), description: `Transition ${String(record.number)}${backup ? '. The backup named on the transition is watching this task.' : ''}`, source_key: `transition:${String(record.id)}:t${index}` });
    made.push(String(task.id));
  }
  // A transition triggers a care plan review. Where the change may end ECM here, a person decides that first.
  if (ENDING_TYPES.includes(type)) {
    const task = await createTask(ctx, { ...base, subject: type === 'death' ? 'Close the case: the member has died' : about('Decide with your supervisor whether ECM with this agency ends'), short: type === 'death' ? 'Close the case' : about('Decide whether ECM ends'), due_date: today, priority: 'high', type: 'follow_up',
      description: about(`${facts.join(' ')} If ECM ends, start the closing steps on the case; if it continues, review the care plan.`).trim(), source_key: `transition:${String(record.id)}:decide` });
    made.push(String(task.id));
  } else if (base.episode_id) {
    const task = await createTask(ctx, { ...base, subject: 'Review the care plan after the care transition', short: 'Review the care plan', due_date: addDays(today, settingsOf(ctx).transitionFollowUpDays), priority: 'normal', type: 'follow_up', description: `Transition ${String(record.number)}. A transition is a reason to review the care plan with the member. Start a new version if goals or services change; signed versions stay as they are.`, source_key: `transition:${String(record.id)}:care_plan` });
    made.push(String(task.id));
  }
  if (backup && made.length) await query(`update o_task set watcher_ids = coalesce(watcher_ids, '[]'::jsonb) || $3::jsonb where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, made, JSON.stringify([backup])]).catch(logFailure('Adding the backup care manager to transition tasks'));
  // The alert: the owner must acknowledge it within the agency's own time, or it goes to the backup and the supervisors.
  const due = new Date(now().getTime() + ackHours(ctx) * 3_600_000);
  const patch: Record<string, unknown> = { ack_due_at: due.toISOString(), ends_service: ENDING_TYPES.includes(type) };
  if (!owner && assignee) patch.owner_user_id = assignee; if (!record.backup_user_id && backup) patch.backup_user_id = backup;
  if (!STAY_TYPES.includes(type) && !record.follow_up_due) patch.follow_up_due = addDays(happened, settingsOf(ctx).transitionFollowUpDays);
  await sysUpdate(ctx, 'transition_event', String(record.id), patch);
  await startStay(ctx, String(record.id));
  if (assignee && assignee !== ctx.user.id) await notify(ctx.agency.id, assignee, { title: `A transition was recorded for a member on your caseload (${String(record.number)})`, body: `Acknowledge it within ${count(ackHours(ctx), 'hour')}. Follow-up tasks are on your task list.`, link: `/clinical/hospital-follow-ups/${String(record.id)}`, kind: 'action' });
  if (type === 'death') { await stopMessagesFor(ctx, String(record.member_id), toDay(record.admit_date)); await (await import('../casework/care-rules.js')).closeAfterDeath(ctx, String(record.member_id)); }
});

/**
 * Alerts nobody acknowledged in time go to the backup and the supervisors, once, and that is recorded on the
 * transition. Run on a timer for every agency.
 */
export async function escalateUnacknowledged(): Promise<number> {
  const late = await query<{ id: string; agency_id: string; number: string; owner_user_id: string | null; backup_user_id: string | null }>(
    `select id, agency_id, number, owner_user_id, backup_user_id from o_transition_event where deleted_at is null and acknowledged_at is null and escalated_at is null and ack_due_at is not null and ack_due_at < $1`, [now()]);
  for (const t of late) await inAgency(t.agency_id, async () => {
    const supervisors = await holdersOf(t.agency_id, 'supervisor');
    const people = new Set([t.backup_user_id, ...supervisors.map((s) => s.user_id)].filter((id): id is string => Boolean(id) && id !== t.owner_user_id));
    for (const userId of people) await notify(t.agency_id, userId, { title: `Transition ${t.number} was not acknowledged in time`, body: 'The owner hasn’t acknowledged it. Open it and take it over, or check with the owner.', link: `/clinical/hospital-follow-ups/${t.id}`, kind: 'action' });
    await query(`update o_transition_event set escalated_at = $2 where id = $1`, [t.id, now()]);
    const ctx = await systemCtx(t.agency_id);
    const { audit } = await import('../../platform/audit.js');
    await audit({ agencyId: t.agency_id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'transition_event', recordId: t.id, recordLabel: t.number, summary: `Not acknowledged in time: escalated to ${people.size} ${people.size === 1 ? 'person' : 'people'} (the backup and the supervisors)` });
  });
  return late.length;
}

/** The backup, a supervisor, or anyone who may edit transitions takes the transition over: it and its open tasks become theirs, and it counts as acknowledged. */
export async function takeOver(ctx: Ctx, id: string): Promise<{ event: RecordRow; tasks: number }> {
  assertCan(ctx, 'transition_event.edit');
  const event = await getRecord(ctx, 'transition_event', id);
  if (event.owner_user_id === ctx.user.id) throw badRequest('This transition is already yours.');
  const isBackup = event.backup_user_id === ctx.user.id;
  if (!isBackup && !ctx.can('notes.cosign') && !event.escalated_at) throw forbidden('Only the backup or a supervisor can take this over before it is escalated.');
  const from = (event.owner_user_id as string | null) ?? null;
  const saved = await sysUpdate(ctx, 'transition_event', id, { owner_user_id: ctx.user.id, taken_over_from: from, acknowledged_at: event.acknowledged_at ?? now().toISOString(), acknowledged_by: event.acknowledged_by ?? ctx.user.id }, `Taken over by ${ctx.user.name}`);
  const moved = await query<{ id: string }>(`update o_task set assignee_id = $3, updated_at = $4, updated_by = $3 where agency_id = $1 and source_key like $2 and deleted_at is null and status not in ('done', 'cancelled') returning id`, [ctx.agency.id, `transition:${id}:%`, ctx.user.id, now()]);
  if (from && from !== ctx.user.id) await notify(ctx.agency.id, from, { title: `${ctx.user.name} took over transition ${String(event.number)}`, body: 'Its open follow-up tasks moved too.', link: `/clinical/hospital-follow-ups/${id}`, kind: 'info' });
  return { event: saved, tasks: moved.length };
}

/** What the transition screen shows beside the event: its tasks, the acknowledgment clock, the care plan to review, and the rule where the change may end ECM here. */
export async function transitionGuide(ctx: Ctx, id: string) {
  assertCan(ctx, 'transition_event.view');
  const event = await getRecord(ctx, 'transition_event', id);
  const type = String(event.type);
  const taskArgs: unknown[] = [ctx.agency.id, `transition:${id}:%`];
  const tasks = await query<{ id: string; subject: string; status: string; due_date: string | null; assignee: string | null }>(
    `select t.id, t.subject, t.status, to_char(t.due_date, 'YYYY-MM-DD') as due_date, u.name as assignee from o_task t left join "user" u on u.id = t.assignee_id where t.agency_id = $1 and t.source_key like $2 and t.deleted_at is null and ${taskSeenSql(ctx, 't', (v) => `$${taskArgs.push(v)}`)} order by t.due_date nulls last, t.created_at`, taskArgs);
  const [plan] = event.episode_id || event.member_id ? await query<{ id: string; number: string; version: number; status: string }>(
    `select p.id, p.number, p.version, p.status from o_care_plan p where p.agency_id = $1 and p.deleted_at is null and p.member_id = $2 and p.status in ('active', 'draft', 'in_review', 'returned') order by (p.status = 'active') desc, p.version desc limit 1`, [ctx.agency.id, event.member_id]) : [];
  const ackDue = event.ack_due_at ? new Date(String(event.ack_due_at)) : null;
  return {
    endsEcm: ENDING_TYPES.includes(type), information: INFORMATION[type] ?? [], tasks,
    acknowledgment: { hours: ackHours(ctx), due_at: ackDue?.toISOString() ?? null, acknowledged_at: event.acknowledged_at ?? null, late: Boolean(ackDue && !event.acknowledged_at && ackDue < now()), escalated_at: event.escalated_at ?? null },
    carePlan: plan ?? null, episodeId: event.episode_id ?? null,
    canTakeOver: ctx.can('transition_event.edit') && event.owner_user_id !== ctx.user.id && (event.backup_user_id === ctx.user.id || ctx.can('notes.cosign') || Boolean(event.escalated_at)),
  };
}
