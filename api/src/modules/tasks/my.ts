// My tasks, team queues and Task settings (docs/requirements/tasks-rebuild-precedents.md).
//
// My tasks follows Asana's My Tasks: only the signed-in person's tasks, in four built-in sections (Recently
// assigned, Do today, Next 7 days, Do later) plus sections the person adds. A new assignment lands in Recently assigned.
// Tasks move up by date: to Next 7 days 7 days before the due (or start) date and to Do today on the day itself; a task with
// no date stays where it was put. A new assignment due within those 7 days goes there at once, so that the name holds. Custom sections are the person's own and are never rearranged by date.
//
// Team queues follow Salesforce queues: the queue holds a task until a member takes it. Task settings follows the
// benchmark EHR's To Do Configuration (statuses mapped to fixed categories, colored categories, templates, subjects).
import { hasRole } from '../../platform/by-role.js';
import { myTaskCounts, openTaskSql } from './standing.js';
import { taskSeenSql } from './sensitive.js';
import { dueDaysOf, type DueDays } from './defaults.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError, notFound, ifMissing, fits } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { closedLink } from './access.js';
import { dayIn } from './service.js';

registerDdl(
  `create table if not exists task_section (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, user_id text not null,
     name text not null, builtin text, position double precision not null default 0, created_at timestamptz not null default now(),
     unique (agency_id, user_id, builtin))`,
  `create table if not exists task_placement (
     agency_id uuid not null, user_id text not null, task_id uuid not null, section_id uuid not null,
     position double precision not null default 0, placed_at timestamptz not null default now(), by_person boolean not null default false,
     primary key (agency_id, user_id, task_id))`,
);

export const BUILTIN = [
  { key: 'today', name: 'Do today', at: 2000 }, { key: 'upcoming', name: 'Next 7 days', at: 3000 }, { key: 'recent', name: 'Recently assigned', at: 3500 }, { key: 'later', name: 'Do later', at: 4000 },
] as const;
/** The names these sections had before, so that whoever never renamed one gets today's name. */
const EARLIER: Record<string, string[]> = { today: ['Today'], upcoming: ['Upcoming', 'Do next week'], later: ['Later'] };
type Builtin = typeof BUILTIN[number]['key'];
/** Where Recently assigned stood when it led the list. Whoever never moved it gets today's order: late, today, the next 7 days, then the rest. */
const LED = 1000; const NEW_DAYS = 2;
export interface Section { id: string; name: string; builtin: Builtin | null; position: number }

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** The person's sections, creating the four built-in ones the first time. */
export async function sectionsOf(ctx: Ctx): Promise<Section[]> {
  const existing = await query<Section>(`select id, name, builtin, position from task_section where agency_id = $1 and user_id = $2 order by position, created_at`, [ctx.agency.id, ctx.user.id]);
  for (const s of existing) { const b = BUILTIN.find((x) => x.key === s.builtin); if (b && EARLIER[b.key]?.includes(s.name)) { await query(`update task_section set name = $2 where id = $1 and agency_id = $3`, [s.id, b.name, ctx.agency.id]); s.name = b.name; } }
  const led = existing.find((s) => s.builtin === 'recent' && Number(s.position) === LED);
  if (led) { await query(`update task_section set position = $2 where id = $1 and agency_id = $3`, [led.id, 3500, ctx.agency.id]); return sectionsOf(ctx); }
  const missing = BUILTIN.filter((b) => !existing.some((s) => s.builtin === b.key));
  if (!missing.length) return existing;
  for (const b of BUILTIN) {
    if (!missing.some((m) => m.key === b.key)) continue;
    await query(`insert into task_section (agency_id, user_id, name, builtin, position) values ($1,$2,$3,$4,$5) on conflict do nothing`, [ctx.agency.id, ctx.user.id, b.name, b.key, b.at]);
  }
  return sectionsOf(ctx);
}

/** Which section the date puts a task in (Asana's moves by date, but Do today holds only what is due by today: the count on Home says the same), or null when it has no date. */
function byDate(due: string | null, start: string | null, today: string): Builtin | null {
  const d = [due, start].filter(Boolean).sort()[0] ?? null;
  if (!d) return null;
  if (d <= today) return 'today';
  if (d <= addDays(today, 7)) return 'upcoming';
  return 'later';
}

/**
 * Where each of my tasks sits. A placement a person made is kept, except that the date moves a task up out of
 * Recently assigned, Upcoming or Later (never down, and never out of a custom section). Tasks never placed go by date,
 * and undated ones to Later. A new assignment with a date stands with its date at once and is marked as new; without one it waits in Recently assigned.
 */
export async function myBoard(ctx: Ctx, input: { show: 'incomplete' | 'completed' | 'all' }) {
  const sections = await sectionsOf(ctx);
  const byKey = new Map(sections.filter((s) => s.builtin).map((s) => [s.builtin!, s]));
  const today = dayIn(now(), ctx.agency.timezone);
  const statusSql = input.show === 'incomplete' ? `and t.status in ('open','in_progress','waiting')` : input.show === 'completed' ? `and t.status = 'done' and t.completed_at >= now() - interval '30 days'` : `and (t.status in ('open','in_progress','waiting') or (t.status = 'done' and t.completed_at >= now() - interval '30 days'))`;
  const boardParams: unknown[] = [ctx.agency.id, ctx.user.id, ctx.agency.timezone, today]; const boardParam = (value: unknown) => `$${boardParams.push(value)}`;
  const rows = await query<{ id: string; due: string | null; start: string | null; snoozed: boolean; section_id: string | null; position: number | null; by_person: boolean | null; placed_on: string | null }>(
    `select t.id, to_char(t.due_date, 'YYYY-MM-DD') as due, to_char(t.start_date, 'YYYY-MM-DD') as start, coalesce(t.snoozed_until > $4::date, false) as snoozed, p.section_id, p.position, p.by_person, to_char(p.placed_at at time zone $3, 'YYYY-MM-DD') as placed_on
       from o_task t left join task_placement p on p.agency_id = t.agency_id and p.user_id = $2 and p.task_id = t.id
      where t.agency_id = $1 and t.deleted_at is null and t.assignee_id = $2 ${statusSql} and ${taskSeenSql(ctx, 't', boardParam)}`, boardParams);
  const placements = rows.map((r) => {
    const placed = sections.find((s) => s.id === r.section_id) ?? null;
    let section = placed ?? byKey.get(byDate(r.due, r.start, today) ?? 'later')!;
    // Like Asana, a task moves up when its day comes: to Next 7 days once it is 7 days out, to Do today on its day.
    // Only a threshold reached after the task was put where it is moves it, so a task someone just placed stays put.
    // Overdue work is always in Today unless the person filed it in a section of their own.
    const first = [r.due, r.start].filter(Boolean).sort()[0] ?? null;
    // A snoozed task is not of today until its day comes, as on Home.
    if (r.snoozed) { if (!placed || placed.builtin === 'today') section = byKey.get('upcoming')!; }
    else if ((!placed || placed.builtin) && first && first < today) section = byKey.get('today')!;
    else if (placed?.builtin === 'recent' && !r.by_person && first) section = byKey.get(byDate(r.due, r.start, today) ?? 'later')!;
    else if (placed?.builtin && placed.builtin !== 'today' && r.placed_on) {
      const d = [r.due, r.start].filter(Boolean).sort()[0] ?? null;
      if (d) {
        const todayFrom = d; const upcomingFrom = addDays(d, -7);
        if (today >= todayFrom && (r.placed_on < todayFrom || !r.by_person)) section = byKey.get('today')!;
        else if (today >= upcomingFrom && placed.builtin === 'later' && r.placed_on < upcomingFrom) section = byKey.get('upcoming')!;
      }
    }
    return { taskId: r.id, sectionId: section.id, position: placed && section.id === placed.id ? Number(r.position ?? 0) : 0, isNew: r.by_person === false && r.placed_on !== null && r.placed_on > addDays(today, -NEW_DAYS) };
  });
  return { sections, placements, today };
}

export async function addSection(ctx: Ctx, name: string): Promise<Section> {
  const clean = name.trim();
  if (!clean) throw badRequest('Give the section a name.');
  const [max] = await query<{ p: number | null }>(`select max(position) as p from task_section where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]);
  const [row] = await query<Section>(`insert into task_section (agency_id, user_id, name, position) values ($1,$2,$3,$4) returning id, name, builtin, position`, [ctx.agency.id, ctx.user.id, clean.slice(0, 80), Number(max?.p ?? 0) + 1000]);
  return row!;
}

export async function changeSection(ctx: Ctx, id: string, input: { name?: string; position?: number }): Promise<Section> {
  const [row] = await query<Section>(`select id, name, builtin, position from task_section where id = $1 and agency_id = $2 and user_id = $3`, [id, ctx.agency.id, ctx.user.id]);
  if (!row) throw notFound('Section');
  const name = input.name !== undefined ? fits(input.name.trim(), 80, 'name') : row.name;
  if (!name) throw badRequest('Give the section a name.');
  const [saved] = await query<Section>(`update task_section set name = $2, position = $3 where id = $1 returning id, name, builtin, position`, [id, name, input.position ?? row.position]);
  return saved!;
}

/** A person's own section can be deleted; its tasks go back to sitting by date. The built-in four stay. */
export async function deleteSection(ctx: Ctx, id: string): Promise<void> {
  const [row] = await query<Section>(`select id, builtin from task_section where id = $1 and agency_id = $2 and user_id = $3`, [id, ctx.agency.id, ctx.user.id]);
  if (!row) throw notFound('Section');
  if (row.builtin) throw badRequest('Recently assigned, Do today, Next 7 days and Do later are always there. You can rename them.');
  await query(`delete from task_placement where agency_id = $1 and user_id = $2 and section_id = $3`, [ctx.agency.id, ctx.user.id, id]);
  await query(`delete from task_section where id = $1`, [id]);
}

/** Moves one of my tasks to a section, at a position (between its neighbours). */
export async function placeTask(ctx: Ctx, input: { taskId: string; sectionId: string; position?: number }): Promise<void> {
  const [section] = await query<{ id: string }>(`select id from task_section where id = $1 and agency_id = $2 and user_id = $3`, [input.sectionId, ctx.agency.id, ctx.user.id]);
  if (!section) throw notFound('Section');
  const task = await getRecord(ctx, 'task', input.taskId);
  if (task.assignee_id !== ctx.user.id) throw forbidden('Only tasks assigned to you can be arranged in My tasks.');
  await query(`insert into task_placement (agency_id, user_id, task_id, section_id, position, placed_at, by_person) values ($1,$2,$3,$4,$5,$6, true)
               on conflict (agency_id, user_id, task_id) do update set section_id = excluded.section_id, position = excluded.position, placed_at = excluded.placed_at, by_person = true`,
  [ctx.agency.id, ctx.user.id, input.taskId, input.sectionId, input.position ?? now().getTime() / 1000, now()]);
}

let installed = false;
/** A new assignment lands in the person's Recently assigned section (Asana). */
export function installMyTasks(): void {
  if (installed) return;
  installed = true;
  onRecordEvent(async (event) => {
    if (event.object !== 'task' || event.type === 'deleted') return;
    const assignee = event.type === 'created' ? event.record.assignee_id : event.changes.assignee_id?.to;
    if (typeof assignee !== 'string' || !assignee) return;
    const [section] = await query<{ id: string }>(`select id from task_section where agency_id = $1 and user_id = $2 and builtin = 'recent'`, [event.ctx.agency.id, assignee]);
    let sectionId = section?.id;
    if (!sectionId) {
      // Their sections are made the first time they open My tasks; make Recently assigned now so the task lands there.
      const [made] = await query<{ id: string }>(`insert into task_section (agency_id, user_id, name, builtin, position) values ($1,$2,'Recently assigned','recent',3500) on conflict (agency_id, user_id, builtin) do update set name = task_section.name returning id`, [event.ctx.agency.id, assignee]);
      sectionId = made!.id;
    }
    await query(`insert into task_placement (agency_id, user_id, task_id, section_id, position, placed_at, by_person) values ($1,$2,$3,$4,$5,$6, false)
                 on conflict (agency_id, user_id, task_id) do update set section_id = excluded.section_id, position = excluded.position, placed_at = excluded.placed_at, by_person = false`,
    [event.ctx.agency.id, assignee, event.record.id, sectionId, -now().getTime() / 1000, now()]);
  });
}

// ---------- team queues ----------

const memberOf = (ids: unknown, userId: string) => Array.isArray(ids) && ids.includes(userId);
export const supervises = (ctx: Ctx) => ctx.can('setup.users') || ctx.can('setup.customize') || hasRole(ctx, 'supervisor');

/** The queues I belong to (all of them for supervisors and admins), each with its open count, plus Unassigned. */
export async function queuesFor(ctx: Ctx) {
  const args: unknown[] = [ctx.agency.id]; const seen = taskSeenSql(ctx, 't', (v) => `$${args.push(v)}`);
  const queues = await query<{ id: string; name: string; description: string | null; color: string | null; member_ids: unknown; open: number }>(
    `select q.id, q.name, q.description, q.color, q.member_ids,
            (select count(*)::int from o_task t where t.agency_id = q.agency_id and t.queue_id = q.id and t.assignee_id is null and ${openTaskSql('t')} and ${seen}) as open
       from o_task_queue q where q.agency_id = $1 and q.deleted_at is null and coalesce(q.active, true) order by q.name`, args);
  const all = supervises(ctx);
  const visible = queues.filter((q) => all || memberOf(q.member_ids, ctx.user.id)).map((q) => ({ id: q.id, name: q.name, description: q.description, color: q.color, open: q.open, member: memberOf(q.member_ids, ctx.user.id), memberCount: Array.isArray(q.member_ids) ? q.member_ids.length : 0 }));
  const [unassigned] = all ? await query<{ n: number }>(`select count(*)::int as n from o_task t where agency_id = $1 and assignee_id is null and queue_id is null and ${openTaskSql('t')} and ${seen}`, args) : [];
  return { queues: visible, unassigned: all ? unassigned?.n ?? 0 : null, canRoute: all, mine: await myTaskCounts(ctx) };
}

/** Takes tasks from a queue (or Unassigned): each becomes the person's own and leaves the queue's open list. */
export async function takeTasks(ctx: Ctx, taskIds: string[]): Promise<{ taken: number; skipped: Array<{ id: string; reason: string }> }> {
  const skipped: Array<{ id: string; reason: string }> = [];
  let taken = 0;
  for (const id of taskIds) {
    const task = await getRecord(ctx, 'task', id).catch(ifMissing(null));
    if (!task) { skipped.push({ id, reason: 'This task wasn’t found, or you don’t have access to it.' }); continue; }
    if (task.assignee_id) { skipped.push({ id, reason: 'This task is already assigned.' }); continue; }
    if (['done', 'cancelled'].includes(String(task.status))) { skipped.push({ id, reason: 'This task is already closed.' }); continue; }
    const closed = await closedLink(ctx.agency.id, ctx.user.id, task);
    if (closed) { skipped.push({ id, reason: `You cannot open this ${closed.noun}.` }); continue; }
    if (task.queue_id) {
      const [q] = await query<{ member_ids: unknown }>(`select member_ids from o_task_queue where id = $1 and agency_id = $2`, [task.queue_id, ctx.agency.id]);
      if (!memberOf(q?.member_ids, ctx.user.id) && !supervises(ctx)) { skipped.push({ id, reason: 'You are not a member of this queue.' }); continue; }
    } else if (!supervises(ctx)) { skipped.push({ id, reason: 'Only a supervisor can take unrouted tasks.' }); continue; }
    // Two people who take it at the same moment: the second is told, instead of taking it away from the first.
    try { await updateRecord(ctx, 'task', id, { assignee_id: ctx.user.id }, { reason: 'Taken from the queue', version: new Date(task.updated_at).toISOString() }); }
    catch (error) { if (!(error instanceof HttpError) || error.statusCode !== 409) throw error; skipped.push({ id, reason: 'Someone else changed it just now.' }); continue; }
    taken += 1;
  }
  return { taken, skipped };
}

// ---------- Task settings ----------

export interface TodoStatus { key: string; label: string; category: 'open' | 'in_progress' | 'waiting' | 'done' | 'cancelled'; active: boolean }
export interface TodoSettings { /** The usual priority of a type of task, for a task that names none. */ priorities: Record<string, 'urgent' | 'high' | 'normal' | 'low'>; statuses: TodoStatus[]; memberRequired: string[]; /** Types of task that are completed only with a file or a note on them. */ /** Days past the date before the backup, then the supervisor, is told. Keyed by task type; '*' is every other type. */ escalation: Record<string, { backup?: number; supervisor?: number }>; evidenceTypes: string[]; /** How many days before its end a consent or an authorization shows on My Work. */ consentDays?: number; authDays?: number; /** Whether people may delete tasks and comments that others wrote. */ deleteOthers: boolean; dailyCapacity?: number; dueDays: DueDays }

/** Until an agency sets its own days: the backup hears after one day, the supervisor after three (PROG-085). An empty list turns it off. */
export const ESCALATE: TodoSettings['escalation'] = { '*': { backup: 1, supervisor: 3 } };
export function todoSettingsOf(settings: Record<string, unknown>): TodoSettings {
  const raw = (settings.todo ?? {}) as Partial<TodoSettings>;
  return { priorities: raw.priorities && typeof raw.priorities === 'object' ? raw.priorities : {}, statuses: Array.isArray(raw.statuses) ? raw.statuses : [], memberRequired: Array.isArray(raw.memberRequired) ? raw.memberRequired : [], escalation: raw.escalation && typeof raw.escalation === 'object' ? raw.escalation : ESCALATE, consentDays: raw.consentDays, authDays: raw.authDays, evidenceTypes: Array.isArray(raw.evidenceTypes) ? raw.evidenceTypes : [], deleteOthers: raw.deleteOthers === true, dailyCapacity: typeof raw.dailyCapacity === 'number' ? raw.dailyCapacity : 6, dueDays: dueDaysOf(settings.todo) };
}

export async function saveTodoSettings(ctx: Ctx, input: Pick<TodoSettings, 'statuses' | 'memberRequired'> & Partial<TodoSettings>): Promise<TodoSettings> {
  const keys = new Set<string>();
  for (const s of input.statuses) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(s.key)) throw badRequest(`“${s.label}” needs a short key of lowercase letters, digits and underscores.`);
    if (keys.has(s.key)) throw badRequest(`Two statuses use the key “${s.key}”.`);
    keys.add(s.key);
  }
  // Each tab of the setup page saves its own part; the parts it does not send stay as they are.
  const saved = { ...((ctx.agency.settings?.todo as object | undefined) ?? {}), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  await query(`update agency set settings = jsonb_set(settings, '{todo}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(saved)]);
  return todoSettingsOf({ todo: saved });
}
