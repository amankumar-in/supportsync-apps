// Migrations of every agency for SupportSync's onboarding team: how far each one is, never what is in it; and the templates
// (headings, field choices and notes of a prior system's export) that the next agency starts from.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { notFound } from '../../../lib/errors.js';
import { listForOperators } from '../../migration/view.js';
import { consoleAudit, requireOperator } from '../access.js';

type P = { Params: { id: string } };
const template = z.object({ name: z.string().trim().min(2, 'Name is required.').max(120), source_system: z.string().trim().min(2, 'Prior system is required.').max(120), notes: z.string().trim().max(4000).nullable() });
export async function importsRoutes(app: FastifyInstance) {
  app.get('/api/console/migrations', async (request) => {
    const o = await requireOperator(request, 'imports.manage');
    return { migrations: await listForOperators(o.scopeAgencyId), templates: await query(`select id, source_system, name, notes, made_by_name, made_at, jsonb_array_length(content->'sheets') as files from mig_template order by source_system, name`) };
  });
  app.patch<P>('/api/console/migration-templates/:id', async (request) => {
    const o = await requireOperator(request, 'imports.manage'); const b = template.parse(request.body); const id = z.uuid().parse(request.params.id); const [old] = await query<{ name: string }>(`select name, source_system, notes from mig_template where id = $1`, [id]); if (!old) throw notFound('Template');
    await query(`update mig_template set name = $2, source_system = $3, notes = $4 where id = $1`, [id, b.name, b.source_system, b.notes || null]); await consoleAudit(o, { action: 'template_changed', area: 'migration', target: b.name, summary: `Changed the migration template ${b.name}`, before: old, after: b }); return { ok: true };
  });
  app.delete<P>('/api/console/migration-templates/:id', async (request) => {
    const o = await requireOperator(request, 'imports.manage'); const [t] = await query<{ name: string }>(`delete from mig_template where id = $1 returning name`, [z.uuid().parse(request.params.id)]); if (!t) throw notFound('Template'); await consoleAudit(o, { action: 'template_deleted', area: 'migration', target: t.name, summary: `Deleted the migration template ${t.name}`, before: t }); return { ok: true };
  });
}
