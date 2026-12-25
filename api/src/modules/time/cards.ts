// Time cards: one person's days in a pay period with hours, overtime, meal periods, time off and holidays, and the steps
// submit, approve, return and reopen. Following BambooHR's timesheet and approval pages. Totals are worked out from the entries each
// time; an approved card keeps the totals that were approved.
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { isBusinessDay } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { expandRows, INACTIVE_STATUSES, loadRows } from '../scheduling/events.js';
import { dropFromCard, putFromCard, unsplit } from './staff-time.js';
import { entriesOf, historyOf, segmentOf, type Entry } from './entries.js';
import { daysOf, mealFindings, minutesByDay, overtimeWeek, periodOf, weekStart, type Hours, type MealFinding, type Range, type TimeSettings, outsideHours } from './rules.js';
import { zonedTime } from '../clinical/rules.js';
import { readableDay } from '../workforce/logic.js';
import { approverFor, assertMaySee, mayApprove, setupOf, staffRows, teamOf, timeSettings, type PersonSetup, type StaffRow } from './settings.js';

export interface Off { kind: 'time_off' | 'holiday'; type: string; name: string | null; minutes: number }
export interface MealDecision { premium: boolean; note: string | null; by_name: string }
export interface Day { day: string; entries: Entry[]; minutes: number; hours: Hours; off: Off[]; meals: MealFinding[]; decision: MealDecision | null; missing_out: boolean; both: boolean }
export interface Card {
  id: string | null; user_id: string; name: string; status: string; period: Range; days: Day[]; submitted_at: string | null; approved_at: string | null; approved_by: string | null; return_note: string | null; exported_at: string | null; reopened: boolean;
  totals: { regular: number; overtime: number; double: number; off: number; premiums: number; worked: number }; undecided: number; missing: number; both: number; requests: number; exempt: boolean;
}
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Approved time off and paid holidays on each day, for these people. Only days the agency works count. */
async function daysOff(ctx: Ctx, s: TimeSettings, userIds: string[], range: Range): Promise<Map<string, Map<string, Off[]>>> {
  const out = new Map<string, Map<string, Off[]>>(userIds.map((id) => [id, new Map()])); const { calendar } = await agencySetup(ctx.agency.id);
  const put = (user: string, day: string, off: Off) => { const m = out.get(user)!; m.set(day, [...(m.get(day) ?? []), off]); };
  if (s.holidays) for (const day of daysOf(range.start, range.end)) if (calendar.holidays.has(day)) for (const id of userIds) put(id, day, { kind: 'holiday', type: 'holiday', name: null, minutes: s.day_hours * 60 });
  const requests = await query<{ user_id: string; type: string; start: string; end: string; hours: string | null }>(
    `select user_id, type, start_date::text as start, end_date::text as end, hours from o_time_off_request where agency_id = $1 and user_id = any($2::text[]) and deleted_at is null and status = 'approved' and start_date <= $4 and end_date >= $3`, [ctx.agency.id, userIds, range.start, range.end]);
  for (const r of requests) {
    const single = r.start === r.end;
    for (const day of daysOf(r.start > range.start ? r.start : range.start, r.end < range.end ? r.end : range.end)) if (single || isBusinessDay(day, calendar)) put(r.user_id, day, { kind: 'time_off', type: r.type, name: null, minutes: Math.round((single && r.hours ? Number(r.hours) : s.day_hours) * 60) });
  }
  return out;
}

/** The cards of several people for one range of days. Weekly overtime looks at whole workweeks, so it reads days before the range too. */
export async function cardsFor(ctx: Ctx, people: StaffRow[], period: Range): Promise<Card[]> {
  const ids = people.map((p) => p.user_id); if (!ids.length) return [];
  const s = await timeSettings(ctx.agency.id); const from = weekStart(period.start, s.week_start); const to = addDays(weekStart(period.end, s.week_start), 6);
  const [entries, setup, off, cards, meals, requests] = await Promise.all([
    entriesOf(ctx.agency.id, ids, addDays(from, -1), to), setupOf(ctx.agency.id, ids), daysOff(ctx, s, ids, period),
    query<Record<string, unknown>>(`select c.*, u.name as approver from o_time_card c left join "user" u on u.id = c.approved_by where c.agency_id = $1 and c.user_id = any($2::text[]) and c.period_start = $3 and c.deleted_at is null`, [ctx.agency.id, ids, period.start]),
    query<{ user_id: string; day: string; premium: boolean; note: string | null; by_name: string }>(`select user_id, day::text as day, premium, note, by_name from time_meal where agency_id = $1 and user_id = any($2::text[]) and day between $3 and $4`, [ctx.agency.id, ids, period.start, period.end]),
    query<{ user_id: string; n: number }>(`select user_id, count(*)::int as n from time_request where agency_id = $1 and user_id = any($2::text[]) and status = 'pending' and day between $3 and $4 group by 1`, [ctx.agency.id, ids, period.start, period.end]),
  ]);
  const at = now().getTime();
  return people.map((person) => {
    const mine = entries.filter((e) => e.user_id === person.user_id); const who = setup.get(person.user_id)!; const segments = mine.map(segmentOf); const minutes = minutesByDay(segments, ctx.agency.timezone);
    const hours = new Map<string, Hours>(); for (let w = from; w <= to; w = addDays(w, 7)) for (const [day, h] of overtimeWeek(daysOf(w, addDays(w, 6)), minutes, who.exempt ? 'none' : s.overtime)) hours.set(day, h);
    const row = cards.find((c) => c.user_id === person.user_id);
    const days = daysOf(period.start, period.end).map((day): Day => {
      const own = mine.filter((e) => e.day === day); const decision = meals.find((m) => m.user_id === person.user_id && m.day === day);
      return { day, entries: own, minutes: minutes.get(day) ?? 0, hours: hours.get(day) ?? { regular: 0, overtime: 0, double: 0 }, off: off.get(person.user_id)!.get(day) ?? [], meals: s.meals === 'california' && !who.exempt ? mealFindings(own.map(segmentOf), waivers(who, day)) : [],
        decision: decision ? { premium: decision.premium, note: decision.note, by_name: decision.by_name } : null, missing_out: own.some((e) => e.status === 'open' && at - Date.parse(e.start_at) > s.max_hours * 3_600_000),
        // Off for the whole day and hours on the clock: one of the two is wrong, and both would be paid.
        both: (minutes.get(day) ?? 0) > 0 && (off.get(person.user_id)!.get(day) ?? []).filter((o) => o.kind === 'time_off').reduce((n, o) => n + o.minutes, 0) >= s.day_hours * 60 };
    });
    const sum = (f: (d: Day) => number) => days.reduce((n, d) => n + f(d), 0);
    return {
      id: row ? String(row.id) : null, user_id: person.user_id, name: person.name, status: String(row?.status ?? 'open'), period, days, exempt: who.exempt, submitted_at: iso(row?.submitted_at), approved_at: iso(row?.approved_at), approved_by: (row?.approver as string | null) ?? null, return_note: (row?.return_note as string | null) ?? null,
      exported_at: iso(row?.exported_at), reopened: row?.reopened === true, totals: { regular: sum((d) => d.hours.regular), overtime: sum((d) => d.hours.overtime), double: sum((d) => d.hours.double), off: sum((d) => d.off.reduce((n, o) => n + o.minutes, 0)), premiums: sum((d) => (d.meals.length && d.decision?.premium ? 1 : 0)), worked: sum((d) => d.minutes) },
      undecided: days.filter((d) => d.meals.length && !d.decision).length, missing: days.filter((d) => d.missing_out).length, both: days.filter((d) => d.both).length, requests: requests.find((r) => r.user_id === person.user_id)?.n ?? 0,
    };
  });
}
const waivers = (p: PersonSetup, day: string) => ({ first: p.waiver_first_on !== null && p.waiver_first_on <= day, second: p.waiver_second_on !== null && p.waiver_second_on <= day });
const personRow = async (ctx: Ctx, userId: string): Promise<StaffRow> => { const p = (await staffRows(ctx.agency.id)).find((x) => x.user_id === userId); if (!p) throw notFound('Staff member'); return p; };
const periodFor = async (ctx: Ctx, day?: string | null): Promise<{ s: TimeSettings; period: Range }> => { const s = await timeSettings(ctx.agency.id); if (!s.on) throw badRequest('The time clock is off for this agency.'); return { s, period: periodOf(s, day ?? agencyToday(ctx)) }; };
async function one(ctx: Ctx, userId: string, day?: string | null): Promise<Card> { const { period } = await periodFor(ctx, day); return (await cardsFor(ctx, [await personRow(ctx, userId)], period))[0]!; }

export interface Visits { count: number; start: string; end: string }
/** Days with visits but no hours: from the first visit to the end of the last, for the person to add as worked. It says nothing about days without visits. */
async function visitsWithoutHours(ctx: Ctx, card: Card): Promise<Record<string, Visits>> {
  const today = agencyToday(ctx);
  // Worked time is looked at as a whole: a shift that began the day before, also before this period, covers a visit of this day.
  const worked = (await entriesOf(ctx.agency.id, [card.user_id], addDays(card.period.start, -1), card.period.end)).map((e) => ({ start: Date.parse(e.start_at), end: e.end_at ? Date.parse(e.end_at) : now().getTime() }));
  const zone = ctx.agency.timezone; const from = zonedTime(card.period.start, '00:00', zone); const to = zonedTime(addDays(card.period.end, 1), '00:00', zone);
  const rows = await loadRows(ctx.agency.id, from, to, { staffIds: [card.user_id], tagged: true, where: `t.kind = 'appointment'` }); const { instances } = await expandRows(ctx.agency.id, rows, from, to, zone); const out: Record<string, Visits> = {};
  for (const i of instances) {
    if (i.end > now() || i.row.all_day || [...INACTIVE_STATUSES, 'requested', 'no_show'].includes(i.row.status)) continue; const day = dayIn(zone, i.start.getTime()); if (day > today || !outsideHours({ start: i.start.getTime(), end: i.end.getTime() }, worked)) continue;
    const v = out[day]; const start = i.start.toISOString(); const end = i.end.toISOString(); out[day] = v ? { count: v.count + 1, start: start < v.start ? start : v.start, end: end > v.end ? end : v.end } : { count: 1, start, end };
  }
  return out;
}

/** One card as its page shows it: the days, the history of each entry, corrections waiting, and what this person may do. */
export async function openCard(ctx: Ctx, userId: string, day?: string | null) {
  await assertMaySee(ctx, userId);
  const { s, period } = await periodFor(ctx, day); const person = await personRow(ctx, userId); const card = (await cardsFor(ctx, [person], period))[0]!; const setup = (await setupOf(ctx.agency.id, [userId])).get(userId)!;
  const voided = (await entriesOf(ctx.agency.id, [userId], period.start, period.end, true)).filter((e) => e.status === 'void');
  const [history, requests] = await Promise.all([
    historyOf(ctx, [...card.days.flatMap((d) => d.entries), ...voided].map((e) => e.id)),
    query<Record<string, unknown>>(`select id, entry_id, action, day::text as day, kind, start_at, end_at, reason, status, decided_by_name, note, created_at from time_request where agency_id = $1 and user_id = $2 and day between $3 and $4 and status <> 'withdrawn' order by created_at desc`, [ctx.agency.id, userId, period.start, period.end]),
  ]);
  const approver = await mayApprove(ctx, userId); const mine = userId === ctx.user.id; const over = agencyToday(ctx) > period.end; const editable = card.status !== 'approved';
  const problem = submitProblem(card, agencyToday(ctx)); const visits = editable && (mine || approver) ? await visitsWithoutHours(ctx, card) : {};
  return {
    card, max_hours: s.max_hours, visits, not_split: editable ? await unsplit(ctx, userId, card.days) : 0, voided, history, requests, clock: setup.clock, today: agencyToday(ctx), zone: ctx.agency.timezone, mine,
    previous: periodOf(s, addDays(period.start, -1)), next: periodOf(s, addDays(period.end, 1)), approver: await approverName(ctx, userId),
    can: { edit: editable && (approver || (mine && s.staff_edit)), request: editable && mine && !approver && !s.staff_edit, comment: true, submit: mine && ['open', 'returned'].includes(card.status), withdraw: mine && card.status === 'submitted', approve: approver && (card.status === 'submitted' || (over && ['open', 'returned'].includes(card.status))), send_back: approver && card.status === 'submitted', reopen: approver && card.status === 'approved', decide: approver && editable },
    submit_problem: problem,
  };
}
const approverName = async (ctx: Ctx, userId: string) => { const id = await approverFor(ctx.agency.id, userId); return id ? (await query<{ name: string }>(`select name from "user" where id = $1`, [id]))[0]?.name ?? null : null; };
function submitProblem(card: Card, today: string): string | null {
  if (card.days.some((d) => d.entries.some((e) => e.status === 'open'))) return 'Clock out before you submit this time card.';
  if (card.requests) return 'Some hours are waiting for an approver.';
  if (today < card.period.start) return 'This pay period has not started.';
  return null;
}
async function save(ctx: Ctx, card: Card, values: Record<string, unknown>, action: string, summary: string, reason?: string) {
  const base = { ...values, regular_minutes: card.totals.regular, overtime_minutes: card.totals.overtime, double_minutes: card.totals.double, off_minutes: card.totals.off, meal_premiums: card.totals.premiums };
  const saved = card.id ? await sysUpdate(ctx, 'time_card', card.id, base, reason) : await sysCreate(ctx, 'time_card', { ...base, user_id: card.user_id, period_start: card.period.start, period_end: card.period.end });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: 'time_card', recordId: saved.id, recordLabel: `${card.name}, ${card.period.start} to ${card.period.end}`, summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
  return saved;
}
const link = (card: Card) => `/workforce/time?period=${card.period.start}`;
const approveKey = (approver: string, period: Range) => `time_cards:${period.start}:${approver}`;

export async function submitCard(ctx: Ctx, day: string, confirmed: boolean) {
  const card = await one(ctx, ctx.user.id, day);
  if (!['open', 'returned'].includes(card.status)) throw conflict('This time card has already been submitted.');
  if (!confirmed) throw badRequest('Confirm that your time is complete and correct.');
  const problem = submitProblem(card, agencyToday(ctx)); if (problem) throw badRequest(problem);
  await save(ctx, card, { status: 'submitted', submitted_at: now().toISOString(), return_note: null }, 'submit', 'Submitted the time card');
  await closeTask(ctx, `time_card:${card.period.start}:${ctx.user.id}`);
  const who = await approverFor(ctx.agency.id, ctx.user.id);
  if (who) await createTask(ctx, { subject: 'Approve time cards', assignee_id: who, due_date: addDays(card.period.end, 1), source: 'Time cards', source_key: approveKey(who, card.period) });
}
export async function withdrawCard(ctx: Ctx, day: string) {
  const card = await one(ctx, ctx.user.id, day); if (card.status !== 'submitted') throw conflict('This time card is not waiting for approval.');
  await save(ctx, card, { status: 'open', submitted_at: null }, 'withdraw', 'Withdrew the time card'); await settle(ctx, card);
}
/** Closes the approver's task once none of the cards it stands for is waiting. */
async function settle(ctx: Ctx, card: Card) {
  const waiting = await query<{ user_id: string }>(`select user_id from o_time_card where agency_id = $1 and period_start = $2 and status = 'submitted' and deleted_at is null`, [ctx.agency.id, card.period.start]);
  const busy = new Set(await Promise.all(waiting.map((w) => approverFor(ctx.agency.id, w.user_id)))); const tasks = await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and starts_with(source_key, $2) and status not in ('done','cancelled') and deleted_at is null`, [ctx.agency.id, `time_cards:${card.period.start}:`]);
  for (const t of tasks) if (!busy.has(t.source_key.split(':').slice(2).join(':'))) await closeTask(ctx, t.source_key);
}

export async function approveCard(ctx: Ctx, userId: string, day: string, note?: string | null) {
  if (userId === ctx.user.id) throw forbidden('You can’t approve your own time card.');
  if (!(await mayApprove(ctx, userId))) throw forbidden('Only the supervisor or a time card manager can approve this.');
  const card = await one(ctx, userId, day); if (card.status === 'approved') throw conflict('This time card is already approved.');
  if (card.days.some((d) => d.entries.some((e) => e.status === 'open'))) throw badRequest('This person is still clocked in, or a clock-out is missing.');
  if (card.requests) throw badRequest('Approve or deny the waiting hours first.');
  if (card.undecided) throw badRequest('Decide each meal period finding first.');
  const twice = card.days.filter((d) => d.both).map((d) => readableDay(d.day));
  if (twice.length) throw badRequest(`${twice.join(', ')}: a whole day of approved time off and hours worked. Cancel or shorten the time off, or correct the hours, so that the day is not paid twice.`);
  if (card.status !== 'submitted') { if (agencyToday(ctx) <= card.period.end) throw badRequest('This pay period has not ended and the card was not submitted.'); if (!note?.trim()) throw badRequest('The staff member did not submit this card. Enter a reason to approve it.'); }
  await save(ctx, card, { status: 'approved', approved_by: ctx.user.id, approved_at: now().toISOString(), return_note: null }, 'approve', 'Approved the time card', note?.trim() || undefined);
  await putFromCard(ctx, userId, card.days);
  await settle(ctx, card); await closeTask(ctx, `time_card:${card.period.start}:${userId}`); await notify(ctx, userId, 'Your time card was approved', 'Open it to see the approved hours.', link(card));
}
export async function returnCard(ctx: Ctx, userId: string, day: string, note: string) {
  if (!(await mayApprove(ctx, userId))) throw forbidden('Only the supervisor or a time card manager can do this.');
  const card = await one(ctx, userId, day); if (!note.trim()) throw badRequest('Comments is required.');
  if (!['submitted', 'approved'].includes(card.status)) throw conflict('This time card is not waiting for approval.');
  const reopened = card.status === 'approved';
  await save(ctx, card, { status: 'returned', submitted_at: null, approved_by: null, approved_at: null, return_note: note.trim(), reopened: reopened ? Boolean(card.exported_at) : card.reopened }, reopened ? 'reopen' : 'return', reopened ? 'Reopened the time card' : 'Returned the time card', note);
  if (reopened) await dropFromCard(ctx, userId, card.period);
  await settle(ctx, card); await notify(ctx, userId, 'Your time card was returned', 'Open it to see the comments.', link(card));
}
export async function decideMeal(ctx: Ctx, input: { user_id: string; day: string; premium: boolean; note?: string | null }) {
  if (!(await mayApprove(ctx, input.user_id))) throw forbidden('Only the supervisor or a time card manager can decide this.');
  const card = await one(ctx, input.user_id, input.day); if (card.status === 'approved') throw badRequest('Reopen the time card to change this.');
  if (!card.days.find((d) => d.day === input.day)?.meals.length) throw badRequest('This day has no meal period finding.');
  if (!input.premium && !input.note?.trim()) throw badRequest('Reason is required when no premium is owed.');
  await query(`insert into time_meal (agency_id, user_id, day, premium, note, by_id, by_name, at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (agency_id, user_id, day) do update set premium = excluded.premium, note = excluded.note, by_id = excluded.by_id, by_name = excluded.by_name, at = excluded.at`,
    [ctx.agency.id, input.user_id, input.day, input.premium, input.note?.trim() || null, ctx.user.id, ctx.user.name, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'time_card', recordId: card.id, recordLabel: `${card.name}, ${input.day}`, summary: input.premium ? 'Meal period premium owed' : 'Meal period premium not owed', reason: input.note?.trim() || undefined });
}

/** The people on the clock this person approves, with their cards for a pay period, and who is working now. */
export async function teamCards(ctx: Ctx, day?: string | null) {
  const { s, period } = await periodFor(ctx, day); const team = await teamOf(ctx); const setup = await setupOf(ctx.agency.id, team.map((t) => t.user_id));
  const withTime = new Set((await query<{ user_id: string }>(`select distinct user_id from o_time_entry where agency_id = $1 and day between $2 and $3 and deleted_at is null and status <> 'void'`, [ctx.agency.id, period.start, period.end])).map((r) => r.user_id));
  const people = team.filter((t) => withTime.has(t.user_id) || (setup.get(t.user_id)!.clock && t.status === 'active')); const cards = await cardsFor(ctx, people, period); const ids = team.map((t) => t.user_id);
  const [working, requests] = await Promise.all([
    query<Record<string, unknown>>(`select e.id, e.user_id, u.name, e.kind, e.start_at, (select min(x.start_at) from o_time_entry x where x.agency_id = e.agency_id and x.user_id = e.user_id and x.day = e.day and x.deleted_at is null and x.status <> 'void') as shift_start from o_time_entry e join "user" u on u.id = e.user_id where e.agency_id = $1 and e.user_id = any($2::text[]) and e.status = 'open' and e.deleted_at is null order by u.name`, [ctx.agency.id, ids]),
    query<Record<string, unknown>>(`select r.id, r.user_id, u.name, r.action, r.day::text as day, r.kind, r.start_at, r.end_at, r.reason, r.created_at, e.start_at as old_start, e.end_at as old_end, e.kind as old_kind from time_request r join "user" u on u.id = r.user_id left join o_time_entry e on e.id = r.entry_id where r.agency_id = $1 and r.user_id = any($2::text[]) and r.user_id <> $3 and r.status = 'pending' order by r.created_at`, [ctx.agency.id, ids, ctx.user.id]),
  ]);
  const late = now().getTime() - s.max_hours * 3_600_000;
  return {
    period, today: agencyToday(ctx), previous: periodOf(s, addDays(period.start, -1)), next: periodOf(s, addDays(period.end, 1)), can_export: ctx.can('time.manage'), requests,
    working: working.map((w) => ({ ...w, missing_out: new Date(w.start_at as string).getTime() < late })),
    cards: cards.map(({ days: _days, ...c }) => ({ ...c, own: c.user_id === ctx.user.id })),
  };
}
