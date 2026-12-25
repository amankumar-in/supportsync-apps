// Task routes beyond the generic record routes: comments with mentions, undo delete, deleted tasks, the workload view.
import '../modules/tasks/plain-view.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember } from '../lib/context.js';
import { forbidden, notFound } from '../lib/errors.js';
import { getRecord, updateRecord } from '../platform/engine.js';
import '../modules/tasks/actions.js';
import { myDay } from '../modules/tasks/my-day.js';
import { addComment, orderSubtasks, REACTIONS, reactToComment, subtaskCounts, dayIn, deletedTasks, installTaskEvents, restoreTask, runTaskJobsForAll, taskCounts, workloadByDay } from '../modules/tasks/service.js';
import { offOn } from '../modules/tasks/away.js';
import { addSection, changeSection, deleteSection, installMyTasks, myBoard, placeTask, queuesFor, supervises, saveTodoSettings, takeTasks, todoSettingsOf } from '../modules/tasks/my.js';
import { every, type Job } from '../lib/jobs.js';

let timer: Job | null = null;

export async function taskRoutes(app: FastifyInstance) {
  installTaskEvents();
  installMyTasks();
  if (!timer && process.env.NODE_ENV !== 'test' && !['1', 'true', 'yes', 'on'].includes(String(process.env.DISABLE_JOBS ?? '').toLowerCase())) {
    timer = every(() => void runTaskJobsForAll(), 60_000);
  }

  app.post<{ Params: { id: string } }>('/api/tasks/:id/comments', async (request, reply) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Task');
    const body = z.object({ body: z.string().max(5000).default(''), rich: z.string().max(200_000).nullish(), files: z.array(z.uuid()).max(20).optional(), mentions: z.array(z.string().max(64)).max(20).optional(), parent_id: z.uuid().optional() }).parse(request.body);
    reply.code(201);
    return addComment(ctx, request.params.id, body.body, body);
  });

  // Following is a choice about one's own notices, so anyone who may open the task may make it.
  app.post<{ Params: { id: string } }>('/api/tasks/:id/follow', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Task');
    const { follow } = z.object({ follow: z.boolean() }).parse(request.body);
    const task = await getRecord(ctx, 'task', request.params.id);
    const others = ((task.watcher_ids as string[] | null) ?? []).filter((id) => id !== ctx.user.id);
    await updateRecord(ctx, 'task', task.id, { watcher_ids: follow ? [...others, ctx.user.id] : others }, { system: true });
    return { following: follow };
  });
  app.post<{ Params: { id: string } }>('/api/tasks/:id/restore', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Task');
    return restoreTask(ctx, request.params.id);
  });

  // My day: appointments, video visits and tasks for one day, in one list.
  app.get('/api/my-day', async (request) => myDay(await requireMember(request), z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(request.query).date));
  app.get('/api/tasks/deleted', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    return { tasks: await deletedTasks(ctx) };
  });


  // ----- My tasks (Asana My Tasks: personal sections) -----
  app.get<{ Querystring: { show?: string } }>('/api/tasks/my', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    const show = request.query.show === 'completed' ? 'completed' : request.query.show === 'all' ? 'all' : 'incomplete';
    return myBoard(ctx, { show });
  });
  app.post('/api/tasks/my/sections', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ name: z.string().max(80) }).parse(request.body);
    reply.code(201);
    return addSection(ctx, body.name);
  });
  app.patch<{ Params: { id: string } }>('/api/tasks/my/sections/:id', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Section');
    return changeSection(ctx, request.params.id, z.object({ name: z.string().max(80).optional(), position: z.number().optional() }).parse(request.body));
  });
  app.delete<{ Params: { id: string } }>('/api/tasks/my/sections/:id', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Section');
    await deleteSection(ctx, request.params.id);
    return { ok: true };
  });
  app.post('/api/tasks/my/place', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ taskId: z.uuid(), sectionId: z.uuid(), position: z.number().optional() }).parse(request.body);
    await placeTask(ctx, body);
    return { ok: true };
  });

  // ----- Team queues (Salesforce queues) -----
  app.get('/api/tasks/queues', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    return queuesFor(ctx);
  });
  app.post('/api/tasks/take', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.edit');
    return takeTasks(ctx, z.object({ ids: z.array(z.uuid()).min(1).max(200) }).parse(request.body).ids);
  });

  app.post<{ Params: { id: string } }>('/api/tasks/comments/:id/react', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Comment');
    return reactToComment(ctx, request.params.id, z.object({ emoji: z.enum(REACTIONS) }).parse(request.body).emoji);
  });
  app.get('/api/tasks/subtask-counts', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    return { counts: await subtaskCounts(ctx) };
  });
  app.put<{ Params: { id: string } }>('/api/tasks/:id/subtask-order', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Task');
    await orderSubtasks(ctx, request.params.id, z.object({ ids: z.array(z.uuid()).max(200) }).parse(request.body).ids);
    return { ok: true };
  });

  // ----- Task settings (benchmark EHR To Do Configuration) -----
  app.get('/api/tasks/setup', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    return { ...todoSettingsOf(ctx.agency.settings), canEdit: ctx.can('setup.customize') };
  });
  app.put('/api/tasks/setup', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({
      statuses: z.array(z.object({ key: z.string().max(40), label: z.string().min(1).max(60), category: z.enum(['open', 'in_progress', 'waiting', 'done', 'cancelled']), active: z.boolean() })).max(60),
      memberRequired: z.array(z.string().max(60)).max(100),
      consentDays: z.number().int().min(1).max(365).optional(),
      authDays: z.number().int().min(1).max(365).optional(),
      evidenceTypes: z.array(z.string().max(60)).max(100).optional(),
      escalation: z.record(z.string().max(60), z.object({ backup: z.number().int().min(1).max(90).optional(), supervisor: z.number().int().min(1).max(180).optional() })).optional(),
      priorities: z.record(z.string().max(60), z.enum(['urgent', 'high', 'normal', 'low'])).optional(),
      deleteOthers: z.boolean().optional(),
      dailyCapacity: z.number().int().min(1).max(50).optional(),
      dueDays: z.object({ urgent: z.number().int().min(0).max(60), high: z.number().int().min(0).max(60), normal: z.number().int().min(0).max(60), low: z.number().int().min(0).max(60) }).optional(),
    }).parse(request.body);
    return saveTodoSettings(ctx, body);
  });

  /** Tasks per person: open, overdue, due today, undated, high priority, completed in the last week. */
  app.get<{ Querystring: { scope?: string; from?: string; days?: string } }>('/api/tasks/workload', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    // Other people's workload is the supervisor's view.
    if (!supervises(ctx)) throw forbidden('Only a supervisor or an administrator sees workload.');
    const today = dayIn(now(), ctx.agency.timezone);
    const everyone = ctx.role.record_access === 'all' || ctx.can('setup.customize');
    let ids: string[] | undefined;
    if (!everyone || request.query.scope === 'team') {
      const team = ctx.membership.team_id;
      ids = team ? (await (await import('../db/client.js')).query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and team_id = $2 and status = 'active'`, [ctx.agency.id, team])).map((r) => r.user_id) : [ctx.user.id];
    }
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String((request.query as { from?: string }).from ?? '')) ? String((request.query as { from?: string }).from) : today;
    const days = Math.min(Math.max(Number((request.query as { days?: string }).days ?? 7) || 7, 1), 28);
    const to = new Date(new Date(`${from}T12:00:00Z`).getTime() + (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const capacity = Number(((ctx.agency.settings.todo ?? {}) as { dailyCapacity?: number }).dailyCapacity ?? 6) || 6;
    return { today, from, to, capacity, people: await taskCounts(ctx.agency.id, today, ids), byDay: await workloadByDay(ctx.agency.id, from, to, today, ids, { capacity, timezone: ctx.agency.timezone }) };
  });

  /** Who is off on a day, so that work is not given to them. Never the kind of leave. */
  app.get<{ Querystring: { on?: string } }>('/api/tasks/away', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(request.query.on ?? '')) ? String(request.query.on) : dayIn(now(), ctx.agency.timezone);
    const people = (await (await import('../db/client.js')).query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [ctx.agency.id])).map((r) => r.user_id);
    return { on: day, off: await offOn(ctx.agency.id, ctx.agency.timezone, day, people) };
  });
}
