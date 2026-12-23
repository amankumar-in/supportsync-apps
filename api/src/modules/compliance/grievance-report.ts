// Grievances and appeals counted for a period, and the log of them as a file.
// The log has what 42 CFR 438.416(b) asks a plan's record to hold: the reason, the dates received, reviewed and resolved, the resolution, and the
// member's name. A plan that wants another layout gets it from its own template once that is on file; none is confirmed yet.
import { programNameSql } from '../../platform/program-name.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { picklistOptions } from '../../platform/engine.js';
import { audit } from '../../platform/audit.js';
import { count } from '../../lib/words.js';
import { csvCell } from '../export/agency-export.js';
import { manages } from './flow.js';
import { levelsOf } from './appeals.js';
import type { RecordRow } from '../../platform/types.js';

export const GRIEVANCE_BY = ['category', 'program', 'site', 'plan', 'outcome', 'decided_by'] as const;
export type GrievanceBy = (typeof GRIEVANCE_BY)[number];
const GROUP: Record<GrievanceBy, { sql: string; list?: string }> = {
  category: { sql: 't.category', list: 'grievance_category' }, outcome: { sql: 't.outcome', list: 'grievance_outcome' }, decided_by: { sql: `coalesce(t.handled_by, 'agency')`, list: 'grievance_handling' },
  program: { sql: `(select ${programNameSql('gp', 't.member_id')} from o_program gp where gp.id = t.program_id)` }, site: { sql: '(select p.name from o_site p where p.id = t.site_id)' }, plan: { sql: '(select p.name from o_payer p where p.id = t.payer_id)' },
};
const NONE: Record<GrievanceBy, string> = { category: 'No category', program: 'No program', site: 'No site', plan: 'No health plan', outcome: 'Not decided yet', decided_by: 'Agency' };

export interface GrievanceLine { name: string; grievances: number; appeals: number; open: number; ack_on_time: number; ack_due: number; decided_on_time: number; decided_due: number; median_days: number | null }
const COUNTS = `count(*) filter (where t.kind = 'grievance')::int as grievances, count(*) filter (where t.kind = 'appeal')::int as appeals, count(*) filter (where t.status not in ('resolved', 'closed'))::int as open,
  count(*) filter (where t.ack_due is not null and t.acknowledged_on <= t.ack_due)::int as ack_on_time, count(*) filter (where t.ack_due is not null and (t.acknowledged_on is not null or t.ack_due < $4::date))::int as ack_due,
  count(*) filter (where t.resolution_due is not null and t.outcome is distinct from 'withdrawn' and t.d <= t.resolution_due)::int as decided_on_time, count(*) filter (where t.resolution_due is not null and t.outcome is distinct from 'withdrawn' and (t.d is not null or t.resolution_due < $4::date))::int as decided_due,
  percentile_cont(0.5) within group (order by t.d - t.received_on) filter (where t.outcome is distinct from 'withdrawn') as median_days`;
/** Our own work is done when the member is told; the plan's when it decides. A late one that is still open counts as late. */
const FROM = `from (select g.*, case when g.handled_by = 'plan' then g.resolved_on else g.notified_on end as d from o_grievance g where g.agency_id = $1 and g.deleted_at is null and g.received_on between $2::date and $3::date) t`;

export async function grievanceReport(ctx: Ctx, by: GrievanceBy, from: string, to: string, today: string): Promise<{ by: GrievanceBy; rows: GrievanceLine[]; total: Omit<GrievanceLine, 'name'> }> {
  if (!manages(ctx)) throw forbidden('Your role cannot see compliance reports.');
  const p = [ctx.agency.id, from, to, today]; const g = GROUP[by];
  const [rows, [total]] = await Promise.all([query<Omit<GrievanceLine, 'name'> & { name: string | null }>(`select ${g.sql} as name, ${COUNTS} ${FROM} group by 1 order by count(*) desc, 1 nulls last`, p), query<Omit<GrievanceLine, 'name'>>(`select ${COUNTS} ${FROM}`, p)]);
  const labels = g.list ? new Map((await picklistOptions(ctx.agency.id, g.list)).map((o) => [o.value, o.label])) : null;
  return { by, rows: rows.map((r) => ({ ...r, name: r.name ? labels?.get(r.name) ?? r.name : NONE[by] })), total: total! };
}

export async function grievanceLog(ctx: Ctx, from: string, to: string): Promise<{ name: string; csv: string }> {
  if (!manages(ctx)) throw forbidden('Your role cannot export the grievance log.');
  const rows = await query<RecordRow & { member: string | null; member_number: string | null; plan: string | null }>(
    `select g.id, g.agency_id, g.number, g.kind, g.priority, g.status, g.handled_by, g.category, g.own_words, g.outcome, g.resolution, g.plan_reference, g.levels, g.received_on::text, g.acknowledged_on::text, g.plan_filed_on::text, g.resolved_on::text, g.notified_on::text, g.resolution_due::text,
            coalesce(nullif(concat_ws(' ', m.first_name, m.last_name), ''), g.complainant_name) as member, m.number as member_number, y.name as plan
       from o_grievance g left join o_member m on m.id = g.member_id left join o_payer y on y.id = g.payer_id
      where g.agency_id = $1 and g.deleted_at is null and g.received_on between $2::date and $3::date and g.subject_user_id is distinct from $4 order by g.received_on, g.number`, [ctx.agency.id, from, to, ctx.user.id]);
  const lists = Object.fromEntries(await Promise.all(['grievance_kind', 'grievance_priority', 'grievance_status', 'grievance_handling', 'grievance_category', 'grievance_outcome', 'appeal_level'].map(async (l) => [l, new Map((await picklistOptions(ctx.agency.id, l)).map((o) => [o.value, o.label]))] as const)));
  const word = (list: string, v: unknown) => (v ? lists[list]!.get(String(v)) ?? String(v) : '');
  const head = ['Number', 'Type', 'Priority', 'Member', 'Member number', 'Health plan', 'Decided by', 'Category', 'What was said', 'Received', 'Acknowledged', 'Sent to health plan', 'Health plan reference', 'Decision due', 'Decided', 'Outcome', 'Resolution', 'Result letter', 'Later levels', 'Status'];
  const lines = rows.map((r) => [r.number, word('grievance_kind', r.kind), word('grievance_priority', r.priority), r.member, r.member_number, r.plan, word('grievance_handling', r.handled_by ?? 'agency'), word('grievance_category', r.category), r.own_words, r.received_on, r.acknowledged_on, r.plan_filed_on, r.plan_reference, r.resolution_due, r.resolved_on, word('grievance_outcome', r.outcome), r.resolution, r.notified_on,
    levelsOf(r).slice(1).map((l) => `${word('appeal_level', l.level)} ${l.filed_on}${l.decided_on ? `, ${word('grievance_outcome', l.outcome)} ${l.decided_on}` : ''}`).join('; '), word('grievance_status', r.status)]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: rows.length, object: 'grievance', summary: `Grievance log exported, ${from} to ${to}, ${count(rows.length, 'line')}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { name: `Grievance log ${from} to ${to}.csv`, csv: `\uFEFF${[head, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n` };
}
