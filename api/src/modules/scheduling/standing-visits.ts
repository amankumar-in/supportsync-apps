// What was booked stands when the thing under it ends: an authorization, a coverage, a staff member's work. Nothing is canceled by
// itself; whoever plans gets one task with the visits, each opening in the calendar (R-2503).
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { agencyToday, addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { onRecordEvent } from '../../platform/engine.js';
import { approvedStaff } from '../../platform/sensitive.js';
import { officerFor } from '../compliance/settings.js';
import { count } from '../../lib/words.js';
import { careManagerOf, closeTask, createTask, supervisorOf } from '../clinical/common.js';
import { conflictsFor, expandRows, instanceId, loadRows, type Instance } from './events.js';
import { eventLink, formatWhen } from './notify.js';

/** Visits still to come that match, a year ahead, and only those on days after `after` when it is given. */
async function visitsStanding(ctx: Ctx, where: string, params: unknown[], after: string | null, staffId?: string): Promise<Instance[]> {
  const from = now(); const to = new Date(from.getTime() + 366 * 86_400_000);
  const rows = await loadRows(ctx.agency.id, from, to, { tagged: true, staffIds: staffId ? [staffId] : undefined, where: `t.kind = 'appointment' and t.status in ('requested', 'scheduled', 'confirmed')${where ? ` and ${where}` : ''}`, params });
  const { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone);
  return instances.filter((i) => i.start >= from && (!after || dayIn(ctx.agency.timezone, i.start) > after));
}

type Asked = { key: string; subject: (n: string) => string; assignee: string; member_id?: string | null; episode_id?: string | null };
const tagsOf = (v: Instance): string[] => (v.row as { sensitive_tags?: string[] | null }).sensitive_tags ?? [];

/** A task that names a member never links to a restricted visit of theirs. Those go, without a word of whose they are, to somebody approved for them. */
async function ask(ctx: Ctx, visits: Instance[], task: Asked): Promise<void> {
  if (!task.member_id) return put(ctx, visits, task);
  await put(ctx, visits.filter((v) => !tagsOf(v).length), task);
  const closed = visits.filter((v) => tagsOf(v).length); const tags = [...new Set(closed.flatMap(tagsOf))];
  const may = tags.length ? await approvedStaff(ctx.agency.id, tags, agencyToday(ctx)) : new Set<string>();
  const who = !tags.length ? task.assignee : [task.assignee, await supervisorOf(ctx, task.assignee, task.episode_id)].find((p) => p && may.has(p)) ?? [...may][0] ?? await officerFor(ctx.agency.id) ?? task.assignee;
  await put(ctx, closed, { key: `${task.key}:restricted`, subject: (n) => `Check ${n} under restricted records after a change of coverage or authorization`, assignee: who });
}

async function put(ctx: Ctx, visits: Instance[], task: Asked): Promise<void> {
  if (!visits.length) return closeTask(ctx, task.key);
  await createTask(ctx, {
    subject: task.subject(count(visits.length, 'visit')), assignee_id: task.assignee, due_date: agencyToday(ctx), priority: 'high', type: 'follow_up', source: 'Calendar', source_key: task.key, member_id: task.member_id ?? undefined, episode_id: task.episode_id ?? undefined,
    lines: visits.slice(0, 40).map((v) => ({ open: `Visit on ${formatWhen(v.start, ctx.agency.timezone, false).text}`, to: eventLink({ id: instanceId(v), start_at: v.start }, ctx.agency.timezone) })),
  });
}

/** Who plans this member's visits: the care manager of the case, else of the member's open case, else their supervisor or whoever made the change. */
async function planner(ctx: Ctx, memberId: string, episodeId: string | null): Promise<{ who: string; episode: string | null }> {
  const episode = episodeId ?? (await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and stage <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, memberId]))[0]?.id ?? null;
  return { who: (await careManagerOf(ctx, episode)) ?? (await supervisorOf(ctx, ctx.user.id, episode)) ?? ctx.user.id, episode };
}

const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const STOPPED = new Set(['withdrawn', 'cancelled', 'denied', 'expired']);

onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (type !== 'updated' || !record.member_id || !(changes?.end_date !== undefined || changes?.status !== undefined)) return;
  const memberId = String(record.member_id); const end = day(record.end_date);
  if (object === 'authorization') {
    const stopped = STOPPED.has(String(record.status));
    if (!stopped && !end) return;
    const visits = await visitsStanding(ctx, 't.authorization_id = $1', [record.id], stopped ? null : end);
    const p = await planner(ctx, memberId, (record.episode_id as string | null) ?? null);
    await ask(ctx, visits, { key: `authorization:${record.id}:visits`, subject: (n) => `Move or cancel ${n} left without authorization ${String(record.number)}`, assignee: p.who, member_id: memberId, episode_id: p.episode });
  }
  if (object === 'coverage') {
    if (!end) { await closeTask(ctx, `coverage:${record.id}:visits:restricted`); return closeTask(ctx, `coverage:${record.id}:visits`); }
    const all = await visitsStanding(ctx, 't.member_id = $1', [memberId], end);
    // A visit that another coverage of the member carries is not left without one.
    const others = await query<{ from: string | null; to: string | null }>(`select effective_date::text as from, end_date::text as to from o_coverage where agency_id = $1 and member_id = $2 and id <> $3 and deleted_at is null and status = 'active'`, [ctx.agency.id, memberId, record.id]);
    const visits = all.filter((v) => { const d = dayIn(ctx.agency.timezone, v.start); return !others.some((o) => (!o.from || o.from <= d) && (!o.to || o.to >= d)); });
    const p = await planner(ctx, memberId, null);
    await ask(ctx, visits, { key: `coverage:${record.id}:visits`, subject: (n) => `Check ${n} booked after coverage ends`, assignee: p.who, member_id: memberId, episode_id: p.episode });
  }
});

/** A person's last day is set ahead: the visits after it. Also run when their access ends, for those the handover could not move. */
export async function visitsOfLeaver(ctx: Ctx, userId: string, lastDay: string | null, assignee: string): Promise<void> {
  const [person] = await query<{ name: string }>(`select name from "user" where id = $1`, [userId]);
  const visits = await visitsStanding(ctx, '', [], lastDay ? lastDay : addDays(agencyToday(ctx), -1), userId);
  await ask(ctx, visits, { key: `leaving:${userId}:visits`, subject: (n) => `Hand over ${n} of ${person?.name ?? 'a colleague'}, who is leaving`, assignee });
}

onRecordEvent(async ({ ctx, object, record, changes }) => {
  if (object !== 'staff_profile' || changes?.end_date === undefined || !record.user_id) return;
  const userId = String(record.user_id); const end = day(record.end_date);
  if (!end) return closeTask(ctx, `leaving:${userId}:visits`);
  const [boss] = await query<{ id: string }>(`select m.user_id as id from membership m where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and m.user_id <> $3`, [ctx.agency.id, (record.supervisor_id as string | null) ?? '', userId]);
  await visitsOfLeaver(ctx, userId, end, boss?.id ?? ctx.user.id);
});

/** New working hours: the visits of the next 90 days that now fall outside them. */
onRecordEvent(async ({ ctx, object, record, changes }) => {
  if (object !== 'staff_availability' || !record.staff_id || !(changes?.hours !== undefined || changes?.status !== undefined)) return;
  const staffId = String(record.staff_id); const until = now().getTime() + 90 * 86_400_000;
  const mine = (await visitsStanding(ctx, 't.staff_id = $1', [staffId], null, staffId)).filter((v) => v.start.getTime() < until).slice(0, 200);
  const outside: Instance[] = [];
  for (const v of mine) {
    const found = await conflictsFor(ctx, [{ staff_ids: [staffId], resource_ids: [], member_ids: [], start: v.start, end: v.end, kind: 'appointment', show_as: 'busy', id: v.row.id, seriesId: v.seriesId }]);
    if (found.some((w) => w.code === 'outside_working_hours')) outside.push(v);
  }
  const [person] = await query<{ name: string }>(`select name from "user" where id = $1`, [staffId]);
  await ask(ctx, outside, { key: `hours:${staffId}:visits`, subject: (n) => `Move ${n} outside ${person?.name ?? 'a colleague'}’s new working hours`, assignee: ctx.user.id });
});
