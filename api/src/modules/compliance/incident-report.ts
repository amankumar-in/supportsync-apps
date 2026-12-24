// Member incident reports counted for a period, one way at a time, with the median days from the incident to the closed report.
// Precedent: the event trend report of RLDatix. Small counts are marked by the same rule as every other report (reports/suppress.ts), so that
// the copy for somebody outside the agency leaves them out.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { usMonth } from '../../lib/words.js';
import { picklistOptions } from '../../platform/engine.js';
import { programNameSql } from '../../platform/program-name.js';
import { NOT_SHOWN_NOTE, suppressList } from '../reports/suppress.js';
import { getSettings } from '../reports/store.js';
import { manages } from './flow.js';

export const INCIDENT_BY = ['type', 'severity', 'site', 'program', 'month'] as const;
export type IncidentBy = (typeof INCIDENT_BY)[number];
const GROUP: Record<IncidentBy, { sql: string; list?: string; none: string }> = {
  type: { sql: 't.type', list: 'incident_type', none: 'No type' }, severity: { sql: 't.severity', list: 'incident_severity', none: 'No severity' }, site: { sql: '(select p.name from o_site p where p.id = t.site_id)', none: 'No site' },
  program: { sql: `(select ${programNameSql('gp', 't.member_id')} from o_episode e join o_program gp on gp.id = e.program_id where e.id = t.episode_id)`, none: 'No Episode named' }, month: { sql: `to_char(agency_day($1, t.occurred_at), 'YYYY-MM')`, none: 'No date' },
};
export interface IncidentLine { name: string; total: number; open: number; serious: number; outside: number; on_time: number; due: number; median_days: number | null; /** Too few to leave the agency. */ hidden: boolean }
const COUNTS = `count(*)::int as total, count(*) filter (where t.status <> 'closed')::int as open, count(*) filter (where t.severity in ('major', 'critical'))::int as serious, coalesce(sum(o.made), 0)::int as outside, coalesce(sum(o.on_time), 0)::int as on_time, coalesce(sum(o.due), 0)::int as due,
  percentile_cont(0.5) within group (order by t.closed_on - agency_day($1, t.occurred_at)) filter (where t.closed_on is not null) as median_days`;
/** Outside reports made, and of those with a deadline how many were in time. One still open past its time counts as late. */
const FROM = `from o_incident_report t left join lateral (select count(*) filter (where x->>'made_at' is not null) as made, count(*) filter (where x->>'due' is not null and (x->>'made_at' is not null or (x->>'due')::timestamptz < $4)) as due, count(*) filter (where x->>'due' is not null and (x->>'made_at')::timestamptz <= (x->>'due')::timestamptz) as on_time
    from jsonb_array_elements(case when jsonb_typeof(t.outside_reports) = 'array' then t.outside_reports else '[]'::jsonb end) x where (x->>'needed')::boolean) o on true
  where t.agency_id = $1 and t.deleted_at is null and t.status <> 'draft' and agency_day($1, t.occurred_at) between $2::date and $3::date`;

export async function incidentReport(ctx: Ctx, by: IncidentBy, from: string, to: string): Promise<{ by: IncidentBy; rows: IncidentLine[]; total: Omit<IncidentLine, 'name' | 'hidden'>; note: string }> {
  if (!manages(ctx)) throw forbidden('Your role cannot see compliance reports.');
  const p = [ctx.agency.id, from, to, now()]; const g = GROUP[by];
  const [rows, [total], config] = await Promise.all([
    query<Omit<IncidentLine, 'name' | 'hidden'> & { name: string | null }>(`select ${g.sql} as name, ${COUNTS} ${FROM} group by 1 order by ${by === 'month' ? '1' : 'count(*) desc, 1 nulls last'}`, p),
    query<Omit<IncidentLine, 'name' | 'hidden'>>(`select ${COUNTS} ${FROM}`, p), getSettings(ctx.agency.id),
  ]);
  const labels = g.list ? new Map((await picklistOptions(ctx.agency.id, g.list)).map((o) => [o.value, o.label])) : null; const small = suppressList(rows.map((r) => r.total), config.suppressThreshold);
  return { by, rows: rows.map((r, i) => ({ ...r, hidden: small[i]!, name: !r.name ? g.none : by === 'month' ? usMonth(`${r.name}-01`) : labels?.get(r.name) ?? r.name })), total: total!, note: NOT_SHOWN_NOTE };
}
