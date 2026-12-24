// Grievances and appeals counted for a period, and the log of them as a file.
// The log has what 42 CFR 438.416(b) asks a plan's record to hold: the reason, the dates received, reviewed and resolved, the resolution, and the
// member's name. A plan that wants another layout gets it from its own template once that is on file and confirmed (grievance-layout.ts).
import { programNameSql } from '../../platform/program-name.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import { writeXlsx } from '../exchange/table.js';
import { loadAgency } from '../platform-console/tenant-info.js';
import { layoutOf, lineFor, LOG_FIELDS, OWN_LAYOUT, usable, type LogField } from './grievance-layout.js';
import { audit } from '../../platform/audit.js';
import { count } from '../../lib/words.js';
import { csvCell } from '../export/agency-export.js';
import { manages } from './flow.js';
import { levelsOf } from './appeals.js';
import type { RecordRow } from '../../platform/types.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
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

export interface LogFile { name: string; bytes: Buffer; mime: string }
/** The log of a period: one health plan in the columns it confirmed, or everything in our own layout. */
export async function grievanceLog(ctx: Ctx, from: string, to: string, payerId: string | null = null): Promise<LogFile> {
  if (!manages(ctx)) throw forbidden('Your role cannot export the grievance log.');
  const payer = payerId ? await getRecord(ctx, 'payer', payerId, { system: true }) : null; const asked = payer ? await layoutOf(ctx.agency.id, payer.id) : null; const layout = usable(asked) ? asked : null;
  type Row = RecordRow & { member: string | null; member_number: string | null; plan: string | null; program: string | null; first_name: string | null; last_name: string | null; date_of_birth: string | null; cin: string | null; plan_member_id: string | null };
  const rows = await query<Row>(
    `select g.id, g.agency_id, g.number, g.kind, g.priority, g.status, g.handled_by, g.category, g.own_words, g.outcome, g.resolution, g.plan_reference, g.levels, g.received_on::text, g.acknowledged_on::text, g.plan_filed_on::text, g.resolved_on::text, g.notified_on::text, g.resolution_due::text,
            coalesce(nullif(concat_ws(' ', m.first_name, m.last_name), ''), g.complainant_name) as member, m.number as member_number, m.first_name, m.last_name, m.date_of_birth::text as date_of_birth, m.cin,
            coalesce((select c.member_number_text from o_coverage c where c.agency_id = g.agency_id and c.member_id = g.member_id and c.payer_id = g.payer_id and c.deleted_at is null and c.effective_date <= g.received_on order by c.effective_date desc limit 1), m.plan_member_id) as plan_member_id,
            y.name as plan, (select ${programNameSql('gp', 'g.member_id')} from o_program gp where gp.id = g.program_id) as program
       from o_grievance g left join o_member m on m.id = g.member_id left join o_payer y on y.id = g.payer_id
      where g.agency_id = $1 and g.deleted_at is null and g.received_on between $2::date and $3::date and g.subject_user_id is distinct from $4 and ($5::uuid is null or g.payer_id = $5) order by g.received_on, g.number`, [ctx.agency.id, from, to, ctx.user.id, payer?.id ?? null]);
  const lists = Object.fromEntries(await Promise.all(['grievance_kind', 'grievance_priority', 'grievance_status', 'grievance_handling', 'grievance_category', 'grievance_outcome', 'appeal_level'].map(async (l) => [l, new Map((await picklistOptions(ctx.agency.id, l)).map((o) => [o.value, o.label]))] as const)));
  const word = (list: string, v: unknown) => (v ? lists[list]!.get(String(v)) ?? String(v) : ''); const say = (v: unknown) => (v === null || v === undefined ? '' : String(v)); const agency = await loadAgency(ctx.agency.id);
  const facts = (r: Row): Record<LogField, string> => ({
    number: say(r.number), kind: word('grievance_kind', r.kind), priority: word('grievance_priority', r.priority), member: say(r.member), first_name: say(r.first_name), last_name: say(r.last_name), date_of_birth: say(r.date_of_birth), member_number: say(r.member_number), cin: say(r.cin), plan_member_id: say(r.plan_member_id),
    plan: say(r.plan), program: say(r.program), provider: agency.legal_name || agency.name, npi: say(agency.npi), handled_by: word('grievance_handling', r.handled_by ?? 'agency'), category: word('grievance_category', r.category), own_words: say(r.own_words), received_on: say(r.received_on), acknowledged_on: say(r.acknowledged_on), plan_filed_on: say(r.plan_filed_on),
    plan_reference: say(r.plan_reference), resolution_due: say(r.resolution_due), resolved_on: say(r.resolved_on), outcome: word('grievance_outcome', r.outcome), resolution: say(r.resolution), notified_on: say(r.notified_on), days: r.resolved_on ? String(daysBetween(String(r.received_on), String(r.resolved_on))) : '',
    levels: levelsOf(r).slice(1).map((l) => `${word('appeal_level', l.level)} ${l.filed_on}${l.decided_on ? `, ${word('grievance_outcome', l.outcome)} ${l.decided_on}` : ''}`).join('; '), status: word('grievance_status', r.status),
  });
  const table = layout ? [layout.columns.map((c) => c.heading), ...rows.map((r) => lineFor(layout, facts(r)))] : [OWN_LAYOUT.map((k) => LOG_FIELDS[k][0]), ...rows.map((r) => { const f = facts(r); return OWN_LAYOUT.map((k) => f[k]); })];
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: rows.length, object: 'grievance', summary: `Grievance log exported${payer ? ` for ${String(payer.name)}` : ''}, ${from} to ${to}, ${count(rows.length, 'line')}${layout ? `, layout ${layout.edition}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
  const name = `Grievance log${payer ? ` ${String(payer.name).replace(/[^\w .-]+/g, ' ').trim()}` : ''} ${from} to ${to}`;
  if (layout?.file_type === 'xlsx') return { name: `${name}.xlsx`, bytes: await writeXlsx([{ name: 'Grievance log', rows: table }]), mime: XLSX };
  return { name: `${name}.csv`, bytes: Buffer.from(`\uFEFF${table.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`), mime: 'text/csv; charset=utf-8' };
}
