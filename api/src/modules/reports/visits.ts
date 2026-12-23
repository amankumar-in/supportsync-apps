// A repeating appointment is one stored entry; its single dates are worked out (scheduling/events.ts), except the ones a person marked or moved. A report counts what is on the
// calendar, so it reads every date of a series as a row of its own.
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { tableOf } from '../../platform/ddl.js';
import type { ObjectDef } from '../../platform/types.js';
import { expandRows, loadRows } from '../scheduling/events.js';
import { namedRange } from './period.js';
import type { ReportDefinition, ReportFilter } from './types.js';

type Range = [string | null, string | null];
/** The days the report asks for, when every record has to lie in them. */
function daysOf(def: ReportDefinition, extra: ReportFilter[], today: string, fiscalStart: number, chosen: Range | null): Range {
  const all = [...(def.match === 'or' || def.logic?.trim() ? [] : def.filters ?? []), ...extra].filter((x) => x.field === 'start_at');
  const ranges = all.map((x): Range | null => (x.op === 'relative' ? namedRange(String(x.value), today, fiscalStart) : x.op === 'between' && Array.isArray(x.value) ? [x.value[0] ? String(x.value[0]) : null, x.value[1] ? String(x.value[1]) : null] : null));
  return [...ranges, chosen].reduce<Range>((a, r) => (r ? [r[0] && (!a[0] || r[0] > a[0]) ? r[0] : a[0], r[1] && (!a[1] || r[1] < a[1]) ? r[1] : a[1]] : a), [null, null]);
}

/** What a report on `root` reads: its table, or for the calendar its single entries and every date of the repeating ones. A report without an end looks a year ahead. */
export async function rowsOf(ctx: Ctx, root: ObjectDef, def: ReportDefinition, extra: ReportFilter[], chosen: Range | null, fiscalStart: number): Promise<(p: (value: unknown) => string) => string> {
  if (root.key !== 'calendar_event') return () => tableOf(root);
  const tz = ctx.agency.timezone; const today = dayIn(tz, now()); const [first] = await query<{ at: Date | null }>(`select min(start_at) as at from ${tableOf(root)} where agency_id = $1 and deleted_at is null and rrule is not null`, [ctx.agency.id]);
  if (!first?.at) return () => tableOf(root);
  const days = daysOf(def, extra, today, fiscalStart, chosen); 
  // A day more on each side, for the time zone: the filters of the report cut it to the exact days.
  const from = days[0] ? new Date(`${addDays(days[0], -1)}T00:00:00Z`) : first.at; const to = new Date(`${addDays(days[1] ?? addDays(today, 365), 2)}T00:00:00Z`);
  const rows = await loadRows(ctx.agency.id, from, to, { where: 't.rrule is not null' }); const { instances } = await expandRows(ctx.agency.id, rows, from, to, tz, { perSeriesLimit: 5000 });
  const dates = JSON.stringify(instances.map((i) => ({ id: i.row.id, start: i.start.toISOString(), end: i.end.toISOString() })));
  return (p) => `(select e.* from ${tableOf(root)} e where e.agency_id = ${p(ctx.agency.id)} and e.rrule is null
    union all select (jsonb_populate_record(e, jsonb_build_object('start_at', o."start", 'end_at', o."end"))).* from jsonb_to_recordset(${p(dates)}::jsonb) as o(id uuid, "start" timestamptz, "end" timestamptz) join ${tableOf(root)} e on e.id = o.id)`;
}
