import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember } from '../lib/context.js';
import '../modules/resources/directory.js';
import '../modules/resources/needs.js';
import { sharePaper } from '../modules/resources/share.js';
import { audit } from '../platform/audit.js';

export async function resourceRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/resources/shares/:id/paper', async (request, reply) => {
    const ctx = await requireMember(request); const id = z.uuid().parse(request.params.id); const made = await sharePaper(ctx, id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'resource_share', recordId: id, rows: made.listings, summary: 'Shared listings made as PDF' });
    return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').header('content-disposition', `inline; filename="${made.name}"`).send(made.bytes);
  });
}
