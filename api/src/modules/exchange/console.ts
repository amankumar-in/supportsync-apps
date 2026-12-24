// The console's side of plan file layouts: load DHCS's next edition of a file, read what it changes, put it in use, and keep the value lists.
import { assertClean } from '../documents/storage.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dayIn } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import { consoleAudit, requireOperator } from '../platform-console/access.js';
import { activateEdition, dropValueList, editionSummary, editionWorkbook, layoutsForConsole, loadValueList, retireEdition, stageEdition, VALUE_LISTS } from './layouts.js';
import { FILE_KINDS, FILE_NAMES, isFileKind, type FileKind, type ValueListKey } from './schema.js';

const Meta = z.object({ kind: z.enum(FILE_KINDS as [FileKind, ...FileKind[]], 'File is required.'), edition: z.string().trim().min(3, 'Edition is required.').max(80), sourceTitle: z.string().trim().min(5, 'Document is required.').max(300), effectiveOn: z.iso.date('Start date is required.') });
const id = z.object({ id: z.uuid() }); const listKey = z.object({ key: z.enum(Object.keys(VALUE_LISTS) as [ValueListKey, ...ValueListKey[]]) });
const may = 'readiness.manage' as const;

export async function planFileLayoutRoutes(app: FastifyInstance) {
  app.get('/api/console/plan-file-layouts', async (request) => { await requireOperator(request); return layoutsForConsole(dayIn(null)); });
  app.get('/api/console/plan-file-layouts/workbook/:kind', async (request, reply) => {
    await requireOperator(request); const { kind } = z.object({ kind: z.string() }).parse(request.params); if (!isFileKind(kind)) throw badRequest('Unknown kind of file.'); const q = z.object({ version: z.string().max(120).optional() }).parse(request.query);
    return reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('Content-Disposition', `attachment; filename="${kind}_layout.xlsx"`).send(await editionWorkbook(kind, q.version));
  });
  app.post('/api/console/plan-file-layouts', async (request, reply) => {
    const o = await requireOperator(request, may); const part = await request.file(); if (!part) throw badRequest('Choose the workbook.');
    const data = await part.toBuffer(); if (part.file.truncated) throw badRequest('The file is too large.'); await assertClean(data); let raw: unknown; try { raw = JSON.parse((part.fields.meta as { value?: string } | undefined)?.value ?? '{}'); } catch { throw badRequest('The details could not be read.'); }
    const meta = Meta.parse(raw); const made = await stageEdition(meta, data, part.filename, o.user.name);
    await consoleAudit(o, { action: 'plan_file_layout.add', area: 'forms', summary: `Added the edition ${meta.edition} of the ${FILE_NAMES[meta.kind].name}: ${editionSummary(made.changes)}` }); return reply.code(201).send(made);
  });
  app.post('/api/console/plan-file-layouts/:id/activate', async (request) => { const o = await requireOperator(request, may); const e = await activateEdition(id.parse(request.params).id, o.user.name); await consoleAudit(o, { action: 'plan_file_layout.activate', area: 'forms', summary: `Put the edition ${e.edition} of the ${FILE_NAMES[e.kind].name} in use from ${e.effective_on}` }); return { ok: true }; });
  app.post('/api/console/plan-file-layouts/:id/retire', async (request) => { const o = await requireOperator(request, may); const e = await retireEdition(id.parse(request.params).id); await consoleAudit(o, { action: 'plan_file_layout.retire', area: 'forms', summary: `Took the edition ${e.edition} of the ${FILE_NAMES[e.kind].name} out of use` }); return { ok: true }; });
  app.put('/api/console/plan-file-layouts/lists/:key', async (request) => {
    const o = await requireOperator(request, may); const { key } = listKey.parse(request.params); const b = z.object({ source: z.string().trim().min(3, 'Document is required.').max(200), edition: z.string().trim().min(1, 'Edition is required.').max(80), text: z.string().max(200_000).nullish(), pattern: z.string().max(120).nullish() }).parse(request.body);
    const n = await loadValueList({ key, ...b }, o.user.name); await consoleAudit(o, { action: 'plan_file_layout.list', area: 'forms', summary: `Loaded ${VALUE_LISTS[key].name} from ${b.source}, ${b.edition}${n ? `: ${n} codes` : ''}` }); return { ok: true, count: n };
  });
  app.delete('/api/console/plan-file-layouts/lists/:key', async (request) => { const o = await requireOperator(request, may); const { key } = listKey.parse(request.params); await dropValueList(key); await consoleAudit(o, { action: 'plan_file_layout.list_removed', area: 'forms', summary: `Took ${VALUE_LISTS[key].name} out of use` }); return { ok: true }; });
}
