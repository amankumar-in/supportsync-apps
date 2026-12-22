// Runs a server action by name, and lists the ones the person may run.
import type { FastifyInstance } from 'fastify';
import { requireMember } from '../lib/context.js';
import { actionsFor, runAction } from '../platform/actions.js';

export async function actionRoutes(app: FastifyInstance) {
  app.get('/api/actions', async (request) => ({ actions: actionsFor(await requireMember(request)) }));
  app.post<{ Params: { name: string } }>('/api/actions/:name', async (request) => runAction(await requireMember(request), request.params.name, request.body));
}
