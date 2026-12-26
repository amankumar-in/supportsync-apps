// The activity roll-up for a member or a case: what happened on related records (contacts, consents, notes,
// eligibility checks, tasks, authorizations, referrals, signatures, forms, plans, stays, visits and assignments) in
// one list, newest first, each line opening the record it came from. Every source is read only by someone whose role
// can see that kind of record, and a line never carries the content of a note or a consent: only that it happened.
import { visibleIds } from '../../platform/engine.js';
import { readsAnswers } from '../clinical/forms.js';
import { taskSeenSql } from '../tasks/sensitive.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { getPicklist } from '../../platform/registry.js';
import { usDays } from '../../lib/words.js';

export interface RelatedEntry { id: string; type: 'related'; subject: string | null; body: string | null; pinned: false; occurred_at: Date; user_id: string | null; user_name: string | null; created_at: Date; updated_at: Date; meta: Record<string, unknown> }
type Found = { id: string; at: Date | null; by: string | null };

const label = (picklist: string, value: unknown) => (value == null || value === '' ? '' : getPicklist(picklist)?.options.find((o) => o.value === value)?.label ?? String(value).replace(/_/g, ' '));
const day = (value: unknown) => (value ? String(value).slice(0, 10) : '');

export async function relatedActivity(ctx: Ctx, object: 'member' | 'episode', id: string): Promise<RelatedEntry[]> {
  const agency = ctx.agency.id;
  let memberId = id;
  let since: Date | null = null;
  if (object === 'episode') {
    const [episode] = await query<{ member_id: string; created_at: Date }>(`select member_id, created_at from o_episode where id = $1 and agency_id = $2`, [id, agency]);
    if (!episode) return [];
    memberId = episode.member_id; since = episode.created_at;
  }
  // Records that carry the case are matched on it; the rest belong to the member and are shown from the day the case opened.
  const scope = (alias: string, hasEpisode: boolean) => (object === 'member' ? `${alias}.member_id = $2` : hasEpisode ? `(${alias}.episode_id = $3::uuid or (${alias}.episode_id is null and ${alias}.member_id = $2 and ${alias}.created_at >= $4::timestamptz))` : `${alias}.member_id = $2 and ${alias}.created_at >= $4 and $3::uuid is not null`);
  const args = (): unknown[] => (object === 'member' ? [agency, memberId] : [agency, memberId, id, since]);
  const out: RelatedEntry[] = [];
  const push = (kind: string, verb: string, row: Found, text: string, link: string | null, extra: Record<string, unknown> = {}) => {
    if (!row.at) return; text = usDays(text);
    out.push({ id: `${kind}:${row.id}:${verb}`, type: 'related', subject: null, body: null, pinned: false, occurred_at: row.at, user_id: null, user_name: row.by, created_at: row.at, updated_at: row.at, meta: { related: true, kind, verb, text, link, ...extra } });
  };
  // An outside auditor sees in this list only what they may open: the approved program and days, as everywhere.
  const asAudited = async <T extends Record<string, unknown>>(key: string, rows: T[]): Promise<T[]> => { if (!ctx.auditor) return rows; const seen = await visibleIds(ctx, key, rows.map((r) => String(r.id))); return rows.filter((r) => seen.has(String(r.id))); };
  const read = async <T extends Record<string, unknown>>(permission: string, sql: string, params: unknown[] = args()): Promise<T[]> => (ctx.can(permission) ? query<T>(sql, params).then((rows) => asAudited(permission.split('.')[0]!, rows)).catch((error: unknown) => { console.error('Activity: one source could not be read', permission, error); return [] as T[]; }) : []);

  if (object === 'episode') {
    for (const r of await read<Found & { method: string; outcome: string; outcome_own: string | null; minutes: number | null }>('outreach_attempt.view',
      `select t.id, t.attempted_at as at, u.name as by, t.method, t.outcome, t.outcome_own, t.duration_minutes as minutes from o_outreach_attempt t left join "user" u on u.id = t.staff_id where t.agency_id = $1 and t.deleted_at is null and ${scope('t', true)} order by t.attempted_at desc limit 200`))
      push('outreach_attempt', 'logged a contact', r, `${label('outreach_method', r.method)}: ${label('outreach_outcome', r.outcome_own ?? r.outcome)}${r.minutes ? `, ${r.minutes} min` : ''}`, `/o/member/${memberId}`);
    // Who the case was given to, from the record's own change log.
    for (const r of await query<Found & { changes: Record<string, { from: unknown; to: unknown }> | null }>(
      `select a.id, a.at, a.user_name as by, a.changes from audit_log a where a.agency_id = $1 and a.object = 'episode' and a.record_id = $2 and a.action = 'update' and (a.changes ? 'care_manager_id' or a.changes ? 'backup_care_manager_id' or a.changes ? 'supervisor_id') order by a.at desc limit 50`, [agency, id])) {
      const ids = ['care_manager_id', 'backup_care_manager_id', 'supervisor_id'].flatMap((k) => (r.changes?.[k]?.to ? [String(r.changes[k]!.to)] : []));
      const names = ids.length ? await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1)`, [ids]) : [];
      const nameOf = (v: unknown) => names.find((n) => n.id === v)?.name ?? 'nobody';
      const parts = [r.changes?.care_manager_id ? `Lead care manager: ${nameOf(r.changes.care_manager_id.to)}` : '', r.changes?.backup_care_manager_id ? `Backup: ${nameOf(r.changes.backup_care_manager_id.to)}` : '', r.changes?.supervisor_id ? `Supervisor: ${nameOf(r.changes.supervisor_id.to)}` : ''].filter(Boolean);
      push('assignment', 'assigned the case', r, parts.join('. '), null);
    }
  }
  const told = new Set<string>();
  for (const r of await read<Found & { title: string | null; form_number: string | null; type: string; declined: boolean | null; method: string | null; revoked: Date | null }>('consent.view',
    `select c.id, c.created_at as at, u.name as by, c.title, c.form_number, c.type, c.declined, c.method, c.revocation_received_on as revoked from o_consent c left join "user" u on u.id = c.created_by where c.agency_id = $1 and c.deleted_at is null and ${scope('c', true)} order by c.created_at desc limit 100`)) {
    // The same paper recorded twice on one day by one person, in one way, is one line.
    const same = `${r.form_number ?? r.title ?? r.type}|${r.by}|${r.method}|${r.declined}|${r.at ? dayIn(ctx.agency.timezone, r.at) : ''}`; if (told.has(same)) continue; told.add(same);
    push('consent', r.declined ? 'recorded that consent was declined' : 'recorded a consent', r, `${r.form_number ?? r.title ?? label('consent_type', r.type)}${!r.declined && r.method ? `, ${label('consent_method', r.method).toLowerCase()}` : ''}`, `/o/consent/${r.id}`);
  }
  for (const r of await read<Found & { number: string; type: string; service_date: string | null; sensitive: boolean | null }>('note.view',
    `select n.id, n.signed_at as at, coalesce(n.signer_name, u.name) as by, n.number, n.type, to_char(n.service_date, 'YYYY-MM-DD') as service_date, n.sensitive from o_note n left join "user" u on u.id = n.signed_by where n.agency_id = $1 and n.deleted_at is null and n.signed_at is not null and ${scope('n', true)} order by n.signed_at desc limit 200`))
    push('note', 'signed a note', r, r.sensitive ? `${r.number} (restricted)` : `${r.number} ${label('note_type', r.type)}${r.service_date ? `, service on ${r.service_date}` : ''}`, `/notes/${r.id}`);
  for (const r of await read<Found & { number: string; headline: string | null; status: string }>('eligibility_check.view',
    `select e.id, coalesce(e.run_at, e.created_at) as at, u.name as by, e.number, e.headline, e.status from o_eligibility_check e left join "user" u on u.id = e.run_by where e.agency_id = $1 and e.deleted_at is null and ${scope('e', false)} order by 2 desc limit 100`))
    push('eligibility_check', r.by ? 'checked eligibility' : 'Eligibility was checked', r, `${r.number}${r.headline ? `: ${r.headline}` : ''}`, `/o/eligibility_check/${r.id}`);
  const taskArgs = args(); const taskSeen = taskSeenSql(ctx, 't', (v) => `$${taskArgs.push(v)}`);
  for (const r of await read<Found & { subject: string; done_at: Date | null; done_by: string | null; status: string; source: string | null }>('task.view',
    `select t.id, t.created_at as at, u.name as by, t.source, t.subject, t.completed_at as done_at, d.name as done_by, t.status from o_task t left join "user" u on u.id = t.created_by left join "user" d on d.id = t.completed_by where t.agency_id = $1 and t.deleted_at is null and ${scope('t', true)} and ${taskSeen} order by t.created_at desc limit 200`, taskArgs)) {
    // A to-do a person wrote is news; the to-dos a workflow or a rule makes for each step are not (the step's own record is already in this list). Finishing one is shown when a person did it and it was not a workflow step's own to-do.
    if (r.by && !r.source && r.by !== 'SupportSync automation') push('task', 'added a task', r, r.subject, `/o/task/${r.id}`);
    if (r.done_at && r.done_by && r.source !== 'workflow') push('task', 'finished a task', { id: r.id, at: r.done_at, by: r.done_by }, r.subject, `/o/task/${r.id}`);
  }
  for (const r of await read<Found & { number: string; status: string; requested_on: string | null; decision_on: string | null; start_date: string | null; end_date: string | null }>('authorization.view',
    `select a.id, a.created_at as at, u.name as by, a.number, a.status, to_char(a.requested_on, 'YYYY-MM-DD') as requested_on, to_char(a.decision_on, 'YYYY-MM-DD') as decision_on, to_char(a.start_date, 'YYYY-MM-DD') as start_date, to_char(a.end_date, 'YYYY-MM-DD') as end_date from o_authorization a left join "user" u on u.id = a.created_by where a.agency_id = $1 and a.deleted_at is null and ${scope('a', true)} order by a.created_at desc limit 50`))
    push('authorization', 'started an authorization', r, `${r.number}: ${label('auth_status', r.status)}${r.start_date ? `, ${r.start_date} to ${day(r.end_date) || 'open'}` : ''}${r.decision_on ? `, decided ${r.decision_on}` : ''}`, `/o/authorization/${r.id}`);
  for (const r of await read<Found & { number: string; service: string | null; organization_name: string | null; status: string | null; loop_status: string | null }>('referral_out.view',
    `select r.id, r.created_at as at, u.name as by, r.number, r.service, r.organization_name, r.status, r.loop_status from o_referral_out r left join "user" u on u.id = r.created_by where r.agency_id = $1 and r.deleted_at is null and ${scope('r', true)} order by r.created_at desc limit 100`))
    push('referral_out', 'made a referral', r, `${r.number}${r.service ? ` ${label('referral_out_service', r.service)}` : ''}${r.organization_name ? ` to ${r.organization_name}` : ''}${r.loop_status || r.status ? ` (${(r.loop_status ? label('referral_loop_status', r.loop_status) : label('referral_out_status', r.status)).toLowerCase()})` : ''}`, `/o/referral_out/${r.id}`);
  for (const r of await read<Found & { summary: string | null; method: string }>('resource_share.view',
    `select s.id, s.shared_at as at, u.name as by, s.summary, s.method from o_resource_share s left join "user" u on u.id = s.shared_by where s.agency_id = $1 and s.deleted_at is null and ${scope('s', true)} order by s.shared_at desc limit 100`))
    push('resource_share', 'shared resources', r, `${r.summary ?? ''} (${label('resource_share_method', r.method).toLowerCase()})`, `/directory/shared/${r.id}`);
  for (const r of await read<Found & { number: string; title: string; done_at: Date | null; status: string }>('signature_request.view',
    `select s.id, coalesce(s.sent_at, s.created_at) as at, u.name as by, s.number, s.title, s.completed_at as done_at, s.status from o_signature_request s left join "user" u on u.id = s.created_by where s.agency_id = $1 and s.deleted_at is null and ${scope('s', true)} order by 2 desc limit 100`)) {
    push('signature_request', 'sent a document for signature', r, `${r.number} ${r.title}`, `/documents/signing/${r.id}`);
    if (r.done_at) push('signature_request', 'The document was signed', { id: r.id, at: r.done_at, by: null }, `${r.number} ${r.title}`, `/documents/signing/${r.id}`);
  }
  for (const r of await read<Found & { number: string; form_name: string | null; score_band: string | null; sensitive: boolean | null }>('form_response.view',
    `select f.id, f.completed_at as at, u.name as by, f.number, f.form_name, ${readsAnswers(ctx) ? 'f.score_band' : `case when f.score_restricted then 'Restricted' else f.score_band end as score_band`}, f.sensitive from o_form_response f left join "user" u on u.id = f.completed_by where f.agency_id = $1 and f.deleted_at is null and f.completed_at is not null and ${scope('f', true)} order by f.completed_at desc limit 100`))
    push('form_response', 'completed a form', r, `${r.number} ${r.form_name ?? ''}`.trim(), `/forms/responses/${r.id}`);
  for (const r of await read<Found & { number: string; version: number | null }>('care_plan.view',
    `select p.id, p.approved_at as at, coalesce(p.approver_name, u.name) as by, p.number, p.version from o_care_plan p left join "user" u on u.id = p.approved_by where p.agency_id = $1 and p.deleted_at is null and p.approved_at is not null and ${scope('p', true)} order by p.approved_at desc limit 50`))
    push('care_plan', 'approved the care plan', r, `${r.number}${r.version ? `, version ${r.version}` : ''}`, `/care-plans/${r.id}`);
  for (const r of await read<Found & { number: string; type: string; facility: string | null; admit_date: string | null }>('transition_event.view',
    `select t.id, t.created_at as at, u.name as by, t.number, t.type, t.facility, to_char(t.admit_date, 'YYYY-MM-DD') as admit_date from o_transition_event t left join "user" u on u.id = t.created_by where t.agency_id = $1 and t.deleted_at is null and ${scope('t', true)} order by t.created_at desc limit 50`))
    push('transition_event', r.by ? 'recorded a transition' : 'A transition was recorded', r, `${r.number} ${label('transition_type', r.type)}${r.facility ? ` at ${r.facility}` : ''}${r.admit_date ? `, ${r.admit_date}` : ''}`, `/o/transition_event/${r.id}`);
  for (const r of await read<Found & { title: string | null; status: string | null; start_at: Date }>('calendar_event.view',
    `select e.id, e.created_at as at, u.name as by, e.title, e.status, e.start_at from o_calendar_event e left join "user" u on u.id = e.created_by where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and ${scope('e', true)} order by e.created_at desc limit 100`))
    push('calendar_event', 'booked a visit', r, `${r.title ?? 'Visit'}${r.status ? ` (${label('appointment_status', r.status).toLowerCase()})` : ''}`, `/o/calendar_event/${r.id}`, { when: r.start_at });
  for (const r of await read<Found & { number: string; service_code: string | null; service_date: string | null; status: string | null }>('service_line.view',
    `select l.id, l.created_at as at, u.name as by, l.number, l.service_code, to_char(l.service_date, 'YYYY-MM-DD') as service_date, l.status from o_service_line l left join "user" u on u.id = l.created_by where l.agency_id = $1 and l.deleted_at is null and ${scope('l', true)} order by l.created_at desc limit 100`))
    push('service_line', r.by ? 'added a charge' : 'A charge was made', r, `${r.number}${r.service_code ? ` ${r.service_code}` : ''}${r.service_date ? `, service on ${r.service_date}` : ''}${r.status ? ` (${label('line_status', r.status).toLowerCase()})` : ''}`, `/o/service_line/${r.id}`);
  if (object === 'member') {
    for (const r of await read<Found & { number: string; status: string | null; payer_decision: string | null }>('claim.view',
      `select c.id, c.submitted_at as at, u.name as by, c.number, c.status, c.payer_decision from o_claim c left join "user" u on u.id = c.submitted_by where c.agency_id = $1 and c.deleted_at is null and c.submitted_at is not null and c.member_id = $2 order by c.submitted_at desc limit 100`))
      push('claim', 'sent a claim', r, `${r.number}${r.status ? ` (${(r.payer_decision && ['adjudicated', 'closed'].includes(String(r.status)) ? label('claim_decision', r.payer_decision) : label('claim_status', r.status)).toLowerCase()})` : ''}`, `/billing/claims/${r.id}`);
    for (const r of await read<Found & { number: string; name: string; category: string | null; sensitive: boolean | null; auto: boolean; own: boolean | null }>('document.view',
      `select d.id, d.created_at as at, case when d.source = 'member_app' then null else u.name end as by, d.source = 'member_app' as own, d.number, d.name, d.category, d.sensitive, d.kind is not distinct from 'record_copy' as auto from o_document d left join "user" u on u.id = d.created_by where d.agency_id = $1 and d.deleted_at is null and d.member_id = $2 and coalesce(d.kind, '') <> 'form_draft' order by d.created_at desc limit 100`))
      // The fixed copy the software files of each finished record is marked, so that a screen can fold these into one line.
      // What came through the member website is the member's own (or a helper's): the care manager it was filed under did not file it.
      push('document', r.own ? 'A document came through the member website' : r.by ? 'filed a document' : 'A document was filed', r, r.sensitive ? `${r.number} (restricted)` : `${r.number} ${r.name}`, `/o/document/${r.id}`, r.auto ? { auto: true } : {});
  }
  // Video visits that ended with an outcome: the outcome and length, opening the visit.
  for (const r of await read<Found & { outcome: string | null; modality: string; started_at: Date | null; ended_at: Date | null }>('calendar_event.view',
    `select t.id, coalesce(t.outcome_at, t.ended_at) as at, u.name as by, t.outcome, t.modality, t.started_at, t.ended_at from video_visit t left join "user" u on u.id = coalesce(t.outcome_by, t.host_id) where t.agency_id = $1 and t.outcome is not null and ${object === 'member' ? 't.member_id = $2' : '(t.episode_id = $3::uuid or (t.episode_id is null and t.member_id = $2 and t.created_at >= $4))'}`)) {
    const minutes = r.started_at && r.ended_at ? Math.round((new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 60_000) : null;
    push('video_visit', 'held a video visit', r, `${r.modality === 'audio_only' ? 'Audio-only visit' : 'Video visit'}: ${String(r.outcome).replace(/_/g, ' ')}${minutes ? `, ${minutes} min` : ''}`, `/visits/${r.id}`);
  }
  return fromPriorSystem(agency, out);
}
/** What an agency brought from the system it used before is said to come from there, on the day it happened, and not to be the work of today. */
async function fromPriorSystem(agency: string, list: RelatedEntry[]): Promise<RelatedEntry[]> {
  const ids = [...new Set(list.map((e) => e.id.split(':')[1]!))]; if (!ids.length) return list; const rows = await query<{ record_id: string; source_system: string; saved: { in?: Record<string, unknown> } | null }>(`select m.record_id, p.source_system, m.saved from mig_record m join mig_project p on p.id = m.project_id where m.agency_id = $1 and m.record_id::text = any($2)`, [agency, ids]); const by = new Map(rows.map((r) => [r.record_id, r])); const files = new Set((await query<{ record_id: string }>(`select r.record_id::text as record_id from import_row r join import_batch b on b.id = r.batch_id where b.agency_id = $1 and r.record_id::text = any($2) and r.state = 'created'`, [agency, ids])).map((r) => r.record_id));
  return list.map((e) => { const r = by.get(e.id.split(':')[1]!); if (!BROUGHT.has(String(e.meta.verb))) return e; if (!r) return files.has(e.id.split(':')[1]!) ? { ...e, meta: { ...e.meta, verb: 'imported from a file' } } : e; const when = ['start_at', 'decision_on', 'requested_on', 'service_date', 'start_date', 'enrolled_on', 'received_on'].map((k) => r.saved?.in?.[k]).find((v) => typeof v === 'string' && !Number.isNaN(Date.parse(v))) as string | undefined; const at = when && new Date(when) <= now() ? new Date(when) : e.occurred_at; return { ...e, user_name: r.source_system, occurred_at: at, created_at: at, updated_at: at, meta: { ...e.meta, verb: 'imported from the prior system' } }; });
}
/** Lines that say a record was made. Later work on an imported record keeps its own line. */
const BROUGHT = new Set(['booked a visit', 'started an authorization', 'recorded a consent', 'recorded that consent was declined', 'added a task', 'received a referral', 'filed a document', 'A document was filed', 'added a charge', 'A charge was made']);

