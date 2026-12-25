// What ties the registers together: the record events that start clocks and tasks, the open-items list, the safety
// register, the daily checks, and the reports.
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { onRecordEvent } from '../../platform/engine.js';
import { createTask, notify, supervisorOf } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';
import { DUE_SQL } from './clocks.js';
import { manages, pathOf, tell } from './flow.js';
import { MOVES_DATES, onGrievance } from './grievances.js';
import { onIncident } from './incidents.js';
import { syncNotices } from './notices.js';
import { onPrivacyIncident } from './privacy.js';
import { planTask, startRepeatingAudits } from './chart-audits.js';
import { accessReviewDue, actionTask, askPolicies, countHeld } from './program.js';
import { onRecordsRequest } from './requests.js';
import { getSettings } from '../reports/store.js';
import { isSmall, NOT_SHOWN_NOTE, suppressList } from '../reports/suppress.js';
import { endApprovals } from '../security/sensitive-records.js';
import { passwordReminders } from '../security/sign-in.js';
import { officerFor, settingsFor } from './settings.js';

let installed = false;
export function installCompliance(): void {
  if (installed) return; installed = true;
  onRecordEvent(async ({ type, object, record, ctx, changes }) => {
    if (object === 'legal_hold' && type === 'created') { await countHeld(ctx.agency.id, record.id, agencyToday(ctx)); return; }
    if (type !== 'created' && type !== 'updated') return;
    const isNew = type === 'created';
    if (object === 'grievance' && (isNew || MOVES_DATES.some((k) => changes[k]))) await onGrievance(ctx, record, isNew);
    else if (object === 'incident_report' && isNew) await onIncident(ctx, record);
    else if (object === 'privacy_incident' && isNew) await onPrivacyIncident(ctx, record);
    else if (object === 'privacy_incident' && (changes.discovered_on || changes.vendor_id || changes.phi_involved)) await syncNotices(ctx, record.id);
    else if (object === 'records_request' && (isNew || changes.received_on || changes.kind)) await onRecordsRequest(ctx, record, isNew);
    else if (object === 'corrective_action' && isNew) await actionTask(ctx, record);
    else if (object === 'corrective_plan' && (isNew || (record.status === 'open' && (changes.assignee_id || changes.due_on)))) await planTask(ctx, record);
  });
}

// ---------- Open items ----------
export interface OpenItem { object: string; id: string; number: string; title: string; status: string; status_list: string; due_on: string | null; days_left: number | null; assigned_to: string | null; assigned_name: string | null; path: string }
/** Everything still open that this person may see, soonest due first. The rules match each register's own row rule. */
export async function openItems(ctx: Ctx, mine: boolean): Promise<OpenItem[]> {
  const today = agencyToday(ctx); const all = manages(ctx);
  const see = (assignee: string, extra = '') => `t.agency_id = $1 and t.deleted_at is null and t.subject_user_id is distinct from $2 and (${all ? 'true' : `t.created_by = $2 or t."${assignee}" = $2${extra}`})`;
  const rows = await query<Omit<OpenItem, 'path' | 'days_left'>>(`select x.*, u.name as assigned_name from (
      select 'grievance' as object, t.id, t.number, initcap(t.kind) as title, t.status, 'grievance_status' as status_list, ${DUE_SQL.grievance!('t')}::text as due_on, t.assigned_to from o_grievance t where ${see('assigned_to')} and t.status <> 'closed'
      union all select 'incident_report', t.id, t.number, 'Incident report', t.status, 'incident_status', ${DUE_SQL.incident_report!('t')}::text, coalesce(case when t.status in ('draft','returned') then t.created_by when t.status = 'submitted' then t.supervisor_id end, t.assigned_to) from o_incident_report t where ${see('assigned_to', ' or t.supervisor_id = $2')} and t.status <> 'closed'
      union all select 'privacy_incident', t.id, t.number, 'Privacy incident', t.stage, 'privacy_stage', ${DUE_SQL.privacy_incident!('t')}::text, t.assigned_to from o_privacy_incident t where ${see('assigned_to')} and t.stage <> 'closed' and t.practice is not true
      union all select 'records_request', t.id, t.number, 'Records request', t.status, 'records_status', t.due_on::text, t.assigned_to from o_records_request t where ${see('assigned_to', ' or t.second_reviewer = $2')} and t.status not in ('completed','denied','withdrawn')
      union all select 'corrective_action', t.id, t.number, t.action, t.status, 'corrective_status', t.due_on::text, t.assignee_id from o_corrective_action t where t.agency_id = $1 and t.deleted_at is null and t.status in ('open','done') and (${all ? 'true' : 't.assignee_id = $2'})
      union all select 'corrective_plan', t.id, t.number, t.name, t.status, 'corrective_plan_status', t.due_on::text, t.assignee_id from o_corrective_plan t where t.agency_id = $1 and t.deleted_at is null and t.status = 'open' and (${all ? 'true' : 't.assignee_id = $2'})
      union all select 'chart_audit', t.id, t.number, t.name, t.status, 'chart_audit_status', t.due_on::text, t.assignee_id from o_chart_audit t where t.agency_id = $1 and t.deleted_at is null and t.status = 'open' and (${all ? 'true' : 't.assignee_id = $2'})
      union all select 'compliance_duty', t.id, null, t.name, 'open', 'corrective_status', t.next_due::text, t.assignee_id from o_compliance_duty t where t.agency_id = $1 and t.deleted_at is null and t.active is not false and t.next_due <= $3::date and (${all ? 'true' : 't.assignee_id = $2'})
    ) x left join "user" u on u.id = x.assigned_to where ($4 is not true or x.assigned_to = $2) order by x.due_on nulls last, x.number`, [ctx.agency.id, ctx.user.id, addDays(today, 60), mine]);
  return rows.map((r) => ({ ...r, days_left: r.due_on ? Math.round((Date.parse(r.due_on) - Date.parse(today)) / 86_400_000) : null, path: pathOf(r.object, r.id) }));
}

// ---------- Safety register ----------
export async function safetyRegister(ctx: Ctx) {
  if (!ctx.can('safety.lift_hold') && !manages(ctx)) throw forbidden('Your role cannot see the safety register.');
  return query<Record<string, unknown>>(
    `select m.id, m.number, concat_ws(' ', m.first_name, m.last_name) as name, coalesce(m.safety_hold, false) as safety_hold, coalesce(m.confidential_address, false) as confidential_address, h.at as set_at, h.user_name as set_by, v.at as reviewed_at, v.user_name as reviewed_by
       from o_member m
       left join lateral (select at, user_name from audit_log where agency_id = $1 and object = 'member' and record_id = m.id::text and (changes ? 'safety_hold' or changes ? 'confidential_address') order by at desc limit 1) h on true
       left join lateral (select at, user_name from audit_log where agency_id = $1 and object = 'member' and record_id = m.id::text and action = 'safety_reviewed' order by at desc limit 1) v on true
      where m.agency_id = $1 and m.deleted_at is null and (m.safety_hold or m.confidential_address) order by m.last_name, m.first_name`, [ctx.agency.id]);
}

// ---------- Daily checks ----------
/** Safe to run again: every task carries a key, so nothing is asked for twice. */
export async function complianceUpkeep(agencyId: string): Promise<{ escalated: number; duties: number; reviews: number }> {
  const ctx = await systemCtx(agencyId); const s = await settingsFor(agencyId); const today = agencyToday(ctx);
  let escalated = 0; let duties = 0; let reviews = 0;
  await passwordReminders(ctx.agency); await endApprovals(agencyId, today); await accessReviewDue(ctx, s.access_review_months);
  // Open grievances follow the limits and the privacy officer as they stand now (grievances.ts).
  await (await import('./grievances.js')).settleGrievances(ctx).catch((e: unknown) => console.error('Grievances could not catch up', e));
  for (const h of await query<{ id: string }>(`select id from o_legal_hold where agency_id = $1 and deleted_at is null and released_on is null and counted_on is distinct from $2::date`, [agencyId, today])) await countHeld(agencyId, h.id, today);
  // An item past its due date goes to the supervisor of the person who has it, once.
  const late = await query<{ object: string; id: string; number: string; assigned_to: string; untouched: boolean; about: string | null; missed: string }>(
    `select 'records_request' as object, id, number, assigned_to, false as untouched, subject_user_id as about, due_on::text as missed from o_records_request where agency_id = $1 and deleted_at is null and due_on < $2::date and status not in ('completed','denied','withdrawn') and assigned_to is not null
     union all select 'grievance', id, number, assigned_to, false, subject_user_id, (case when status = 'received' and least(ack_due, send_by) < $2::date then least(ack_due, send_by) else resolution_due end)::text from o_grievance where agency_id = $1 and deleted_at is null and assigned_to is not null and ((status = 'received' and least(ack_due, send_by) < $2::date) or (status in ('received', 'acknowledged', 'under_review', 'with_plan') and resolution_due < $2::date) or (status = 'resolved' and handled_by is distinct from 'plan' and outcome is distinct from 'withdrawn' and notified_on is null and resolution_due < $2::date))
     union all select 'privacy_incident', id, number, assigned_to, stage = 'reported', subject_user_id, (case when stage = 'reported' then agency_day($1, triage_due) else notice_due end)::text from o_privacy_incident where agency_id = $1 and deleted_at is null and assigned_to is not null and practice is not true and ((stage = 'reported' and triage_due < $3) or (stage = 'notices' and notice_due < $2::date))`, [agencyId, today, now()]);
  for (const x of late) {
    // Nobody has taken up a new incident in time: the backup hears of it at once.
    const backup = x.object === 'privacy_incident' && x.untouched && s.backup_officer_id !== x.assigned_to ? s.backup_officer_id : null;
    // An overdue grievance goes to the supervisor and to the Privacy Officer, unless it is about one of them.
    const officer = x.object === 'grievance' ? await officerFor(agencyId, [x.about]) : null;
    const told = [...new Set([backup ?? await supervisorOf(ctx, x.assigned_to), officer])].filter((u): u is string => Boolean(u) && u !== x.assigned_to && u !== x.about);
    for (const [n, boss] of told.entries()) {
      const key = `${x.object}:${x.id}:${x.untouched ? 'triage_late' : 'late'}${n ? '_officer' : ''}`;
      if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 limit 1`, [agencyId, key])).length) continue;
      await createTask(ctx, { subject: x.untouched ? 'Triage the privacy incident: it is overdue' : 'Follow up on an overdue compliance item', short: x.untouched ? 'Triage the privacy incident' : 'Follow up on an overdue item', lines: [['Number', String(x.number)]], assignee_id: boss, due_date: x.missed, source: 'Compliance', source_key: key, priority: 'urgent' });
      await tell(ctx, boss, x.object, x.id); escalated += 1;
    }
  }
  for (const d of await query<{ id: string; name: string; next_due: string; assignee_id: string }>(`select id, name, next_due::text as next_due, assignee_id from o_compliance_duty where agency_id = $1 and deleted_at is null and active is not false and next_due - coalesce(remind_days, 14)::int <= $2::date`, [agencyId, today])) {
    const key = `compliance_duty:${d.id}:${d.next_due}`;
    if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 limit 1`, [agencyId, key])).length) continue;
    await createTask(ctx, { subject: `Complete compliance duty: ${d.name}`, short: 'Complete a compliance duty', about: d.name, assignee_id: d.assignee_id, due_date: d.next_due, source: 'Compliance', source_key: key }); duties += 1;
  }
  // A duty past its day goes to the Privacy Officer as well, once for each date.
  for (const d of await query<{ id: string; name: string; next_due: string; assignee_id: string }>(`select id, name, next_due::text as next_due, assignee_id from o_compliance_duty where agency_id = $1 and deleted_at is null and active is not false and next_due < $2::date`, [agencyId, today])) {
    const boss = (await officerFor(agencyId)) === d.assignee_id ? await officerFor(agencyId, [d.assignee_id]) : await officerFor(agencyId); const key = `compliance_duty:${d.id}:${d.next_due}:late`;
    if (!boss || boss === d.assignee_id || (await query(`select 1 from o_task where agency_id = $1 and source_key = $2 limit 1`, [agencyId, key])).length) continue;
    await createTask(ctx, { subject: `Follow up on overdue compliance duty: ${d.name}`, short: 'Follow up on a late duty', about: d.name, assignee_id: boss, due_date: d.next_due, source: 'Compliance', source_key: key, priority: 'high' }); await notify(ctx, boss, 'A compliance duty is overdue', 'Open the compliance program to see which one.', '/compliance/program?tab=calendar'); escalated += 1;
  }
  await startRepeatingAudits(ctx, today);
  // A safety hold is reviewed on a schedule and is never lifted by the system.
  const holds = await query<{ id: string; number: string; care_manager: string | null; since: Date }>(
    `select m.id, m.number, (select e.care_manager_id from o_episode e where e.agency_id = $1 and e.member_id = m.id and e.deleted_at is null and e.care_manager_id is not null order by e.created_at desc limit 1) as care_manager,
            coalesce((select max(at) from audit_log where agency_id = $1 and object = 'member' and record_id = m.id::text and (action = 'safety_reviewed' or changes ? 'safety_hold')), m.created_at) as since
       from o_member m where m.agency_id = $1 and m.deleted_at is null and m.safety_hold`, [agencyId]);
  for (const h of holds) {
    const due = addDays(dayIn(ctx.agency.timezone, h.since), s.safety_review_days); if (due > today) continue;
    const boss = h.care_manager ? (await supervisorOf(ctx, h.care_manager)) ?? h.care_manager : s.privacy_officer_id; if (!boss) continue;
    await createTask(ctx, { subject: 'Review the safety hold', short: 'Review the safety hold', lines: [['Member', String(h.number)]], assignee_id: boss, due_date: due, source: 'Compliance', source_key: `safety_hold:${h.id}:review` });
    await notify(ctx, boss, 'A compliance item needs your attention', 'Open it to see what is needed.', '/compliance?tab=safety'); reviews += 1;
  }
  await askPolicies(ctx);
  return { escalated, duties, reviews };
}
export async function runComplianceJobs(): Promise<void> {
  for (const a of await query<{ id: string }>(`select id from agency where status = 'active'`)) await inAgency(a.id, async () => { await complianceUpkeep(a.id).catch((e: unknown) => console.error('Compliance checks failed', a.id, e)); });
}

// ---------- Reports ----------
export async function complianceReport(ctx: Ctx, from: string, to: string) {
  if (!manages(ctx)) throw forbidden('Your role cannot see compliance reports.');
  const p = [ctx.agency.id, from, to];
  const [incidents, privacy, requests] = await Promise.all([
    query(`select type, severity, count(*)::int as total, count(*) filter (where status = 'closed')::int as closed, count(*) filter (where outside_report = 'yes' or mandated_report = 'yes')::int as reported_outside from o_incident_report where agency_id = $1 and deleted_at is null and status <> 'draft' and agency_day($1, occurred_at) between $2::date and $3::date group by 1, 2 order by total desc, 1`, p),
    query(`select category, count(*)::int as total, count(*) filter (where false_alarm)::int as false_alarms, count(*) filter (where decision = 'breach')::int as breaches, coalesce(sum(affected_count) filter (where decision = 'breach'), 0)::int as members, count(*) filter (where stage = 'closed')::int as closed from o_privacy_incident where agency_id = $1 and deleted_at is null and practice is not true and attempts is null and agency_day($1, reported_at) between $2::date and $3::date group by 1 order by total desc, 1`, p),
    query(`select kind, count(*)::int as total, count(*) filter (where status = 'completed')::int as completed, count(*) filter (where status = 'completed' and late is not true)::int as on_time, count(*) filter (where late)::int as late, count(*) filter (where some_withheld)::int as withheld, round(avg(completed_on - received_on) filter (where status = 'completed'), 1) as average_days from o_records_request where agency_id = $1 and deleted_at is null and received_on between $2::date and $3::date group by 1 order by 1`, p),
  ]);
  // What leaves the agency hides small numbers of people (COMP-234): the screen of the people who run compliance shows them, the exported table does not.
  const { suppressThreshold } = await getSettings(ctx.agency.id); const few = suppressList((privacy as Array<{ members: number }>).map((r) => r.members), suppressThreshold); const small = suppressList((requests as Array<{ total: number }>).map((r) => r.total), suppressThreshold);
  const parts = ['completed', 'on_time', 'late', 'withheld'] as const;
  return {
    from, to, incidents, note: NOT_SHOWN_NOTE, privacy: privacy.map((r, i) => ({ ...r, not_shown: few[i] ? ['members'] : [] })),
    requests: (requests as Array<Record<(typeof parts)[number], number> & { total: number }>).map((r, i) => ({ ...r, not_shown: small[i] ? ['total', ...parts, 'average_days'] : parts.some((k) => isSmall(r[k], suppressThreshold) || isSmall(r.total - r[k], suppressThreshold)) ? [...parts, 'average_days'] : [] })),
  };
}
/** The yearly list of breaches under 500 members, with what the federal form asks for (45 CFR 164.408(c)). */
export async function breachLog(ctx: Ctx, year: number) {
  if (!manages(ctx)) throw forbidden('Your role cannot see the breach log.');
  return query(`select number, occurred_on::text as occurred_on, discovered_on::text as discovered_on, category, affected_count, containment, root_cause, lessons, (select min(sent_on)::text from privacy_affected a where a.incident_id = t.id) as first_notice, (select max(sent_on)::text from privacy_affected a where a.incident_id = t.id) as last_notice
    from o_privacy_incident t where agency_id = $1 and deleted_at is null and practice is not true and decision = 'breach' and coalesce(affected_count, 0) < 500 and category <> 'attempt_no_access' and extract(year from discovered_on) = $2 order by discovered_on`, [ctx.agency.id, year]);
}
