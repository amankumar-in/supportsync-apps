// Runs a server action by name, and lists the ones the person may run.
import { ScheduleConflict, scheduleConflictBody } from '../modules/scheduling/actions.js';
import type { FastifyInstance } from 'fastify';
import { requireMember } from '../lib/context.js';
import { actionsFor, runAction, onlyAsks } from '../platform/actions.js';

export async function actionRoutes(app: FastifyInstance) {
  app.get('/api/actions', async (request) => ({ actions: actionsFor(await requireMember(request)) }));
  app.post<{ Params: { name: string } }>('/api/actions/:name', async (request, reply) => {
    const ctx = await requireMember(request);
    // The page reloads its panels after every change. This tells it that nothing changed (web/src/lib/refresh.ts).
    if (onlyAsks(request.params.name)) reply.header('x-unchanged', '1');
    try { return await runAction(ctx, request.params.name, request.body); }
    catch (error) { if (error instanceof ScheduleConflict) return reply.code(409).send(scheduleConflictBody(error)); throw error; }
  });
}
