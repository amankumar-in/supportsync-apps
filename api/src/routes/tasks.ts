// Task routes beyond the generic record routes: comments with mentions, undo delete, deleted tasks, the workload view.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember } from '../lib/context.js';
import { notFound } from '../lib/errors.js';
import { addComment, dayIn, deletedTasks, installTaskEvents, restoreTask, runTaskJobsForAll, taskCounts } from '../modules/tasks/service.js';

let timer: NodeJS.Timeout | null = null;

export async function taskRoutes(app: FastifyInstance) {
  installTaskEvents();
  if (!timer && process.env.NODE_ENV !== 'test' && !['1', 'true', 'yes', 'on'].includes(String(process.env.DISABLE_JOBS ?? '').toLowerCase())) {
    timer = setInterval(() => void runTaskJobsForAll(), 60_000);
    timer.unref();
  }

  app.post<{ Params: { id: string } }>('/api/tasks/:id/comments', async (request, reply) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Task');
    const body = z.object({ body: z.string().max(5000) }).parse(request.body);
    reply.code(201);
    return addComment(ctx, request.params.id, body.body);
  });

  app.post<{ Params: { id: string } }>('/api/tasks/:id/restore', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Task');
    return restoreTask(ctx, request.params.id);
  });

  app.get('/api/tasks/deleted', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    return { tasks: await deletedTasks(ctx) };
  });

  /** Tasks per person: open, overdue, due today, undated, high priority, completed in the last week. */
  app.get<{ Querystring: { scope?: string } }>('/api/tasks/workload', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'task.view');
    const today = dayIn(now(), ctx.agency.timezone);
    const everyone = ctx.role.record_access === 'all' || ctx.can('setup.customize');
    let ids: string[] | undefined;
    if (!everyone || request.query.scope === 'team') {
      const team = ctx.membership.team_id;
      ids = team ? (await (await import('../db/client.js')).query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and team_id = $2 and status = 'active'`, [ctx.agency.id, team])).map((r) => r.user_id) : [ctx.user.id];
    }
    return { today, people: await taskCounts(ctx.agency.id, today, ids) };
  });
}
