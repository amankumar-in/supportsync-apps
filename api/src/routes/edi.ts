// Electronic exchange with payers through one adapter (modules/edi): connection readiness, plan answers to
// authorization requests (278; requests are sent from billing/auth-request), enrollment files (834) and collecting
// files from a payer's folder.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { assertCan, requireMember } from '../lib/context.js';
import { getRecord } from '../platform/engine.js';
import { collect, partnerFor, readiness, type EdiTransaction } from '../modules/edi/adapter.js';
import { startCollecting } from '../modules/edi/collect-job.js';
import { import834 } from '../modules/edi/enrollment834.js';
import '../modules/integrations/service.js';
import '../modules/integrations/routes-register.js';
import '../modules/integrations/sent.js';
import { startFailureSorting } from '../modules/integrations/failures.js';
import '../modules/integrations/fax-numbers.js';
import { startHeldSends } from '../modules/integrations/held.js';

const TRANSACTIONS: EdiTransaction[] = ['270', '276', '278', '837p', '837i', 'ack', '835', '834', 'mif', 'rtf'];
const id = z.object({ id: z.string().uuid() });

export async function ediRoutes(app: FastifyInstance) {
  if (process.env.DISABLE_JOBS !== 'true' && process.env.NODE_ENV !== 'test') app.addHook('onReady', async () => { startCollecting(app.log); startHeldSends(app.log); startFailureSorting(app.log); });
  /** Each payer's routes and what is still missing for each transaction. */
  app.get('/api/edi/partners', async (request) => {
    const ctx = await requireMember(request);
    const payers = await query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [ctx.agency.id]);
    const out = [];
    for (const p of payers) {
      const rows = [];
      for (const t of TRANSACTIONS) {
        const partner = await partnerFor(ctx, p.id, t);
        rows.push({ transaction: t, route: partner?.route ?? null, connectionId: partner?.connection.id ?? null, usage: partner?.envelope.usage ?? null, certified: partner?.certified ?? false, missing: readiness(partner, t) });
      }
      out.push({ payerId: p.id, payer: p.name, transactions: rows });
    }
    const recent = await query(`select transaction, direction, route, file_name, ok, message, at from edi_transfer where agency_id = $1 order by at desc limit 50`, [ctx.agency.id]);
    return { payers: out, recent };
  });

  app.post('/api/edi/278-response', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'authorization.edit');
    const { text } = z.object({ text: z.string().min(10).max(2_000_000) }).parse(request.body);
    const { applyAnswer278 } = await import('../modules/billing/auth-request.js');
    return applyAnswer278(ctx, text);
  });

  app.post('/api/edi/834', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'member.create');
    const { payerId, text, fileName } = z.object({ payerId: z.string().uuid(), text: z.string().min(10).max(20_000_000), fileName: z.string().max(200).nullable().optional() }).parse(request.body);
    await getRecord(ctx, 'payer', payerId);
    return import834(ctx, payerId, text, fileName ?? null);
  });

  app.post<{ Params: { id: string } }>('/api/edi/connections/:id/collect', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.edit');
    return { files: await collect(ctx, id.parse(request.params).id) };
  });
}
