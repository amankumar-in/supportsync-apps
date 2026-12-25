// The attendance report, the comparison of clocked hours with staff time, and the files for payroll and expenses. The product runs
// no payroll: the payroll file lists approved hours under the agency's own payroll codes (WORK-174).
import { textFile } from '../../db/files.js';
import { isTrainee } from '../../platform/staff-roles.js';
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { picklistOptions } from '../../platform/engine.js';
import { sysUpdate } from '../clinical/common.js';
import { zonedTime } from '../clinical/rules.js';
import { workingFor } from '../scheduling/events.js';
import { toCsv } from '../workforce/service.js';
import { cardsFor, type Card } from './cards.js';
import { daysBetween, hoursText, periodOf, type Range } from './rules.js';
import { setupOf, staffRows, teamOf, timeSettings } from './settings.js';

const range = (from: string, to: string): Range => { if (to < from) throw badRequest('The end date cannot be before the start date.'); if (daysBetween(from, to) > 366) throw badRequest('Choose a range of one year or less.'); return { start: from, end: to }; };
export interface ReportFilter { from: string; to: string; user_id?: string | null; site_id?: string | null }
export async function attendance(ctx: Ctx, f: ReportFilter) {
  const period = range(f.from, f.to); const s = await timeSettings(ctx.agency.id); const own = (await staffRows(ctx.agency.id)).filter((x) => x.user_id === ctx.user.id); const team = [...own, ...(await teamOf(ctx)).filter((t) => t.user_id !== ctx.user.id)];
  const has = new Set((await query<{ user_id: string }>(`select distinct user_id from o_time_entry where agency_id = $1 and day between $2::date and $3::date and deleted_at is null and status <> 'void'`, [ctx.agency.id, f.from, f.to])).map((r) => r.user_id));
  const people = team.filter((t) => has.has(t.user_id) && (!f.user_id || t.user_id === f.user_id) && (!f.site_id || t.site_id === f.site_id)).sort((a, b) => a.name.localeCompare(b.name));
  const zone = ctx.agency.timezone; const start = zonedTime(f.from, '00:00', zone); const end = zonedTime(addDays(f.to, 1), '00:00', zone); const until = end.getTime() < now().getTime() ? end : now();
  const [cards, working, changes] = await Promise.all([
    cardsFor(ctx, people, period), start < until ? workingFor(ctx.agency.id, people.map((p) => p.user_id), start, until, zone) : Promise.resolve({} as Awaited<ReturnType<typeof workingFor>>),
    query<{ user_id: string; n: number }>(`select c.user_id, count(*)::int as n from time_change c join o_time_entry e on e.id = c.entry_id where c.agency_id = $1 and e.day between $2::date and $3::date group by 1`, [ctx.agency.id, f.from, f.to]),
  ]);
  const rows = cards.map((c, i) => {
    const blocks = working[c.user_id] ?? null; const off = new Set(c.days.filter((d) => d.off.length).map((d) => d.day));
    const planned = blocks ? blocks.filter((b) => !off.has(dayIn(zone, b.start))).reduce((n, b) => n + (b.end - b.start) / 60_000, 0) : null; let late: number | null = null;
    if (blocks && s.late_minutes !== null) late = c.days.filter((d) => { const first = d.entries.find((e) => e.kind === 'work'); const begin = blocks.filter((b) => dayIn(zone, b.start) === d.day).map((b) => b.start).sort((x, y) => x - y)[0]; return first && begin !== undefined && !off.has(d.day) && Date.parse(first.start_at) > begin + s.late_minutes! * 60_000; }).length;
    return { user_id: c.user_id, name: c.name, title: people[i]!.title, days: c.days.filter((d) => d.minutes > 0).length, ...c.totals, scheduled: planned === null ? null : Math.round(planned), late, meal_findings: c.days.filter((d) => d.meals.length).length, missing: c.missing, changes: changes.find((x) => x.user_id === c.user_id)?.n ?? 0 };
  });
  return { from: f.from, to: f.to, rows, late_counted: s.late_minutes !== null };
}
export async function attendanceCsv(ctx: Ctx, f: ReportFilter): Promise<string> {
  const r = await attendance(ctx, f);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'time_card', recordId: null, recordLabel: 'Attendance report', summary: `Exported the attendance report for ${f.from} to ${f.to}` });
  return toCsv([['Staff member', 'Days worked', 'Hours worked', 'Regular', 'Overtime', 'Double time', 'Time off and holidays', 'Scheduled', 'Late starts', 'Meal period findings', 'Missing clock-outs', 'Corrections'],
    ...r.rows.map((x) => [x.name, x.days, hoursText(x.worked), hoursText(x.regular), hoursText(x.overtime), hoursText(x.double), hoursText(x.off), x.scheduled === null ? '' : hoursText(x.scheduled), x.late, x.meal_findings, x.missing, x.changes])]);
}

/** Staff time by person, activity, funding source and program, with the clocked hours beside each person's total (WORK-175). */
export async function staffTimeReport(ctx: Ctx, f: ReportFilter) {
  const period = range(f.from, f.to); const staff = await staffRows(ctx.agency.id); const team = new Set([ctx.user.id, ...(await teamOf(ctx)).map((t) => t.user_id)]); const people = staff.filter((p) => team.has(p.user_id) && (!f.user_id || p.user_id === f.user_id) && (!f.site_id || p.site_id === f.site_id));
  const ids = people.map((p) => p.user_id); const hide = isTrainee(ctx);
  const [rows, cards, setup] = await Promise.all([
    query<{ user_id: string; activity: string; funding_source: string; funding_type: string; program: string | null; cost_code: string | null; minutes: number }>(
      `select t.user_id, t.activity, f.name as funding_source, f.type as funding_type, p.name as program, t.cost_code, sum(t.minutes)::int as minutes from o_staff_time t join o_funding_source f on f.id = t.funding_source_id left join o_program p on p.id = t.program_id where t.agency_id = $1 and t.user_id = any($2::text[]) and t.date between $3::date and $4::date and t.deleted_at is null group by 1, 2, 3, 4, 5, 6 order by minutes desc`, [ctx.agency.id, ids, f.from, f.to]),
    cardsFor(ctx, people, period), setupOf(ctx.agency.id, ids),
  ]);
  const out = people.map((p) => { const mine = rows.filter((r) => r.user_id === p.user_id); const card = cards.find((c) => c.user_id === p.user_id)!; return { user_id: p.user_id, name: p.name, entered: mine.reduce((n, r) => n + r.minutes, 0), clocked: setup.get(p.user_id)!.clock || card.totals.worked ? card.totals.worked : null, lines: mine.map(({ user_id: _user, ...r }) => (hide && r.funding_type === 'grant' ? { ...r, funding_source: 'Grant' } : r)) }; }).filter((p) => p.entered || p.clocked);
  const bySource = new Map<string, number>(); for (const p of out) for (const l of p.lines) bySource.set(l.funding_source, (bySource.get(l.funding_source) ?? 0) + l.minutes);
  return { from: f.from, to: f.to, people: out, sources: [...bySource].map(([name, minutes]) => ({ name, minutes })).sort((a, b) => b.minutes - a.minutes) };
}
export async function staffTimeCsv(ctx: Ctx, f: ReportFilter): Promise<string> {
  const r = await staffTimeReport(ctx, f); const labels = new Map((await picklistOptions(ctx.agency.id, 'staff_activity')).map((o) => [o.value, o.label]));
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'staff_time', recordId: null, recordLabel: 'Staff time report', summary: `Exported staff time for ${f.from} to ${f.to}` });
  const codes = new Map((await picklistOptions(ctx.agency.id, 'wf_cost_code')).map((o) => [o.value, o.label]));
  return toCsv([['Staff member', 'Activity', 'Funding source', 'Program', 'Cost code', 'Hours'], ...r.people.flatMap((p) => p.lines.map((l) => [p.name, labels.get(l.activity) ?? l.activity, l.funding_source, l.program, l.cost_code ? codes.get(l.cost_code) ?? l.cost_code : l.cost_code, hoursText(l.minutes)]))]);
}

// ----- Payroll file -----
const manager = (ctx: Ctx) => { if (!ctx.can('time.manage')) throw forbidden('Your role does not allow you to export time cards.'); };
export async function payKinds(ctx: Ctx): Promise<Array<{ key: string; label: string }>> {
  return [{ key: 'regular', label: 'Regular' }, { key: 'overtime', label: 'Overtime' }, { key: 'double', label: 'Double time' }, { key: 'meal_premium', label: 'Meal period premium' }, { key: 'holiday', label: 'Holiday' }, ...(await picklistOptions(ctx.agency.id, 'time_off_type')).map((o) => ({ key: `off_${o.value}`, label: o.label }))];
}
function minutesByKind(card: Card): Map<string, number> {
  const out = new Map<string, number>([['regular', card.totals.regular], ['overtime', card.totals.overtime], ['double', card.totals.double], ['meal_premium', card.totals.premiums * 60]]);
  for (const d of card.days) for (const o of d.off) { const k = o.kind === 'holiday' ? 'holiday' : `off_${o.type}`; out.set(k, (out.get(k) ?? 0) + o.minutes); }
  return out;
}
export async function payrollPreview(ctx: Ctx, day: string) {
  manager(ctx); const s = await timeSettings(ctx.agency.id); const period = periodOf(s, day); const staff = await staffRows(ctx.agency.id); const setup = await setupOf(ctx.agency.id, staff.map((p) => p.user_id));
  const cards = await cardsFor(ctx, staff, period); const involved = cards.filter((c) => c.totals.worked || c.totals.off || c.id); const ready = involved.filter((c) => c.status === 'approved'); const clocked = involved.filter((c) => setup.get(c.user_id)!.clock || c.totals.worked || c.id);
  return { period, setup, ready, waiting: clocked.filter((c) => c.status !== 'approved').map((c) => ({ user_id: c.user_id, name: c.name, status: c.status })), no_id: ready.filter((c) => !setup.get(c.user_id)!.payroll_id).map((c) => ({ user_id: c.user_id, name: c.name })), again: ready.filter((c) => c.exported_at && !c.reopened).length, changed: ready.filter((c) => c.reopened).map((c) => c.name) };
}
export async function makePayrollFile(ctx: Ctx, day: string) {
  const { period, ready, setup } = await payrollPreview(ctx, day); if (!ready.length) throw badRequest('No approved time cards for this pay period.');
  const s = await timeSettings(ctx.agency.id); const kinds = await payKinds(ctx); const code = (k: { key: string; label: string }) => s.codes[k.key]?.trim() || k.label; const lines: Array<Array<string | number | null>> = [];
  if (s.export_layout === 'by_person') {
    lines.push(['Payroll ID', 'Employee', 'Period start', 'Period end', ...kinds.map(code)]);
    for (const c of ready) { const m = minutesByKind(c); lines.push([setup.get(c.user_id)!.payroll_id, c.name, period.start, period.end, ...kinds.map((k) => hoursText(m.get(k.key) ?? 0))]); }
  } else {
    lines.push(['Payroll ID', 'Employee', 'Period start', 'Period end', 'Code', 'Hours']);
    for (const c of ready) { const m = minutesByKind(c); for (const k of kinds) if (m.get(k.key)) lines.push([setup.get(c.user_id)!.payroll_id, c.name, period.start, period.end, code(k), hoursText(m.get(k.key)!)]); }
  }
  const [file] = await query<{ id: string }>(`insert into time_export (agency_id, kind, period_start, period_end, rows, people, csv, by_id, by_name, at) values ($1,'payroll',$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [ctx.agency.id, period.start, period.end, lines.length - 1, ready.length, textFile(ctx.agency.id, toCsv(lines)), ctx.user.id, ctx.user.name, now()]);
  for (const c of ready) await sysUpdate(ctx, 'time_card', c.id!, { exported_at: now().toISOString(), reopened: false });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'time_card', recordId: null, recordLabel: `${period.start} to ${period.end}`, summary: `Made a payroll file for ${ready.length} staff` });
  return { id: file!.id };
}
export async function makeExpenseFile(ctx: Ctx, from: string, to: string) {
  manager(ctx); const period = range(from, to);
  const rows = await query<Record<string, string | null> & { id: string; user_id: string }>(
    `select e.id, e.user_id, e.number, u.name as person, t.payroll_id, e.type, e.date::text as date, e.description, e.miles::text as miles, e.rate::text as rate, e.amount::text as amount, f.name as source, e.cost_code, p.name as program, d.name as approver from o_staff_expense e join "user" u on u.id = e.user_id left join time_person t on t.agency_id = e.agency_id and t.user_id = e.user_id left join o_funding_source f on f.id = e.funding_source_id left join o_program p on p.id = e.program_id left join "user" d on d.id = e.decided_by
      where e.agency_id = $1 and e.status = 'approved' and e.exported_at is null and e.date between $2::date and $3::date and e.deleted_at is null order by u.name, e.date`, [ctx.agency.id, from, to]);
  if (!rows.length) throw badRequest('No approved expenses that have not been exported in these dates.');
  const labels = new Map((await picklistOptions(ctx.agency.id, 'staff_expense_type')).map((o) => [o.value, o.label]));
  const codes = new Map((await picklistOptions(ctx.agency.id, 'wf_cost_code')).map((o) => [o.value, o.label]));
  const csv = toCsv([['Expense', 'Payroll ID', 'Employee', 'Date', 'Type', 'Purpose', 'Miles', 'Rate', 'Amount', 'Funding source', 'Cost code', 'Program', 'Approved by'], ...rows.map((r) => [r.number, r.payroll_id, r.person, r.date, labels.get(r.type ?? '') ?? r.type, r.description, r.miles, r.rate, Number(r.amount).toFixed(2), r.source, r.cost_code ? codes.get(r.cost_code) ?? r.cost_code : r.cost_code, r.program, r.approver] as Array<string | null>)]);
  const [file] = await query<{ id: string }>(`insert into time_export (agency_id, kind, period_start, period_end, rows, people, csv, by_id, by_name, at) values ($1,'expenses',$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [ctx.agency.id, period.start, period.end, rows.length, new Set(rows.map((r) => r.user_id)).size, textFile(ctx.agency.id, csv), ctx.user.id, ctx.user.name, now()]);
  for (const r of rows) await sysUpdate(ctx, 'staff_expense', r.id, { exported_at: now().toISOString() });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'staff_expense', recordId: null, recordLabel: `${from} to ${to}`, summary: `Exported ${rows.length} approved expenses` });
  return { id: file!.id };
}
export async function files(ctx: Ctx, kind: string) { manager(ctx); return query(`select id, kind, period_start::text as period_start, period_end::text as period_end, rows, people, by_name, at from time_export where agency_id = $1 and kind = $2 order by at desc limit 100`, [ctx.agency.id, kind]); }
export async function fileOf(ctx: Ctx, id: string) {
  manager(ctx); const [f] = await query<{ csv: string; kind: string; start: string; end: string }>(`select csv, kind, period_start::text as start, period_end::text as end from time_export where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!f) throw notFound('File');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'download', object: 'time_card', recordId: null, recordLabel: `${f.start} to ${f.end}`, summary: `Downloaded the ${f.kind} file` });
  return { csv: f.csv, name: `${f.kind}-${f.start}-to-${f.end}.csv` };
}
