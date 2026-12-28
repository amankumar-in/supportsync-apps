// Configuration packs in the console: what an agency's setup holds, copies of it, what an install would change, and the way back.
// Precedents: Salesforce change sets and unlocked packages (compare, validate, deploy, roll back). Research: CONS-030 to CONS-033.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../../../lib/errors.js';
import { assertAgencyScope, requireOperator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { NOT_IN_PACK, SECTION_KEYS } from './safety.js';
import { agencyChoices, agencySections, ensureStarterPacks, exportFromAgency, installIntoMany, listInstalls, listPacks, packDetail, packFile, previewInstall, rollbackInstall, rollbackPreview, updatePack, uploadPack } from './store.js';

type P = { Params: Record<string, string>; Querystring: Record<string, string | undefined> };
const sections = z.array(z.enum(SECTION_KEYS)).max(SECTION_KEYS.length); const words = (n: number) => z.string().trim().max(n);

export async function packsRoutes(app: FastifyInstance) {
  const op = (request: FastifyRequest) => requireOperator(request, 'packs.manage');
  app.get('/api/console/packs', async (request) => { const o = await op(request); return { packs: await listPacks(), refused: await ensureStarterPacks(), agencies: await agencyChoices(o), installs: await listInstalls(o) }; });
  app.get<P>('/api/console/packs/:id', async (request) => { const o = await op(request); const d = await packDetail(request.params.id!); return o.scopeAgencyId ? { ...d, installs: d.installs.filter((i) => i.agency_id === o.scopeAgencyId) } : d; });
  app.patch<P>('/api/console/packs/:id', async (request) => updatePack(await op(request), request.params.id!, z.object({ name: words(120).min(2, 'Name is required.').optional(), description: words(1000).nullable().optional(), archived: z.boolean().optional() }).parse(request.body)));
  app.get<P>('/api/console/packs/:id/file', async (request, reply) => { const f = await packFile(await op(request), request.params.id!, request.query.version ? Number(request.query.version) : null); return reply.header('content-type', 'application/json; charset=utf-8').header('content-disposition', `attachment; filename="${f.fileName}"`).send(JSON.stringify(f.body, null, 2)); });
  app.post('/api/console/packs/upload', { bodyLimit: 10 * 1024 * 1024 }, async (request) => { const o = await op(request); const b = z.object({ content: z.unknown(), packId: z.string().nullish(), name: words(120).optional(), notes: words(1000).nullish() }).parse(request.body); if (!b.content || typeof b.content !== 'object') throw badRequest('This is not a pack file.'); return uploadPack(o, b.content, b); });
  app.post('/api/console/packs/export', async (request) => exportFromAgency(await op(request), z.object({ agencyId: z.uuid('Agency is required.'), sections, packId: z.string().nullish(), name: words(120).optional(), description: words(1000).nullish(), notes: words(1000).nullish(), asTemplate: z.boolean().optional() }).parse(request.body)));
  app.post<P>('/api/console/packs/:id/preview', async (request) => previewInstall(await op(request), request.params.id!, z.object({ agencyId: z.uuid('Agency is required.'), version: z.number().int().nullish(), sections: sections.optional() }).parse(request.body)));
  app.post<P>('/api/console/packs/:id/install', async (request) => {
    const o = await op(request); const b = z.object({ agencyIds: z.array(z.uuid()).min(1, 'Choose at least one agency.').max(200), version: z.number().int().nullish(), sections: sections.optional(), tokens: z.record(z.string(), z.string()).optional() }).parse(request.body); for (const id of b.agencyIds) assertAgencyScope(o, id); await requireConfirmed(request, o);
    return { results: await installIntoMany(o, request.params.id!, { ...b, confirm: true }) };
  });
  app.get<P>('/api/console/packs/installs/:id/rollback', async (request) => rollbackPreview(await op(request), request.params.id!));
  app.post<P>('/api/console/packs/installs/:id/rollback', async (request) => { const o = await op(request); await requireConfirmed(request, o); return rollbackInstall(o, request.params.id!, { confirm: true, reason: z.object({ reason: z.string().trim().min(3, 'Reason is required.').max(1000) }).parse(request.body).reason }); });
  app.get<P>('/api/console/agencies/:id/setup', async (request) => { const o = await op(request); return { sections: await agencySections(request.params.id!, o), installs: await listInstalls(o, { agencyId: request.params.id! }), not_copied: NOT_IN_PACK }; });
}
