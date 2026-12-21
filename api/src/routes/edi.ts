// Electronic exchange with payers through one adapter (modules/edi): connection readiness, authorization requests
// (278), enrollment files (834) and collecting files from a payer's folder.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { assertCan, requireMember } from '../lib/context.js';
import { badRequest } from '../lib/errors.js';
import { getRecord, updateRecord } from '../platform/engine.js';
import { collect, partnerFor, readiness, sendFile, type EdiTransaction } from '../modules/edi/adapter.js';
import { applyAuthorizationResponse, build278 } from '../modules/edi/authorization278.js';
import { import834 } from '../modules/edi/enrollment834.js';

const TRANSACTIONS: EdiTransaction[] = ['270', '276', '278', '837p', 'ack', '835', '834', 'mif', 'rtf'];
const id = z.object({ id: z.string().uuid() });

export async function ediRoutes(app: FastifyInstance) {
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

  /** Builds the 278 request for an authorization and sends it by the payer's route, or returns it to download. */
  app.post<{ Params: { id: string } }>('/api/edi/authorizations/:id/request', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'authorization.edit');
    const { send } = z.object({ send: z.boolean().optional() }).parse(request.body ?? {});
    const authorization = await getRecord(ctx, 'authorization', id.parse(request.params).id);
    if (!authorization.payer_id || !authorization.member_id) throw badRequest('The authorization needs its member and payer.');
    const member = await getRecord(ctx, 'member', String(authorization.member_id));
    const payer = await getRecord(ctx, 'payer', String(authorization.payer_id));
    const partner = await partnerFor(ctx, String(payer.id), '278');
    const [counted] = await query<{ n: number }>(`select count(*)::int + 1 as n from edi_transfer where agency_id = $1 and transaction = '278' and direction = 'out'`, [ctx.agency.id]);
    const next = counted?.n ?? 1;
    const envelope = partner?.envelope ?? { senderId: String((ctx.agency.settings as { billing?: { edi?: { senderId?: string } } }).billing?.edi?.senderId ?? 'SENDERID'), senderQualifier: 'ZZ', receiverId: String(payer.edi_receiver_id ?? payer.payer_id ?? 'RECEIVERID'), receiverQualifier: 'ZZ', applicationReceiver: String(payer.edi_receiver_id ?? payer.payer_id ?? ''), usage: 'T' as const };
    const text = build278({ authorization, member, payer, agency: { name: ctx.agency.name, npi: ctx.agency.npi ?? null }, envelope, control: Number(next) || 1 });
    const fileName = `278_${String(authorization.number)}.x12`;
    if (!send) return { fileName, text, missing: readiness(partner, '278') };
    const result = await sendFile(ctx, String(payer.id), '278', { name: fileName, text });
    if (result.ok) await updateRecord(ctx, 'authorization', String(authorization.id), { status: authorization.status === 'draft' ? 'submitted' : authorization.status, requested_on: authorization.requested_on ?? new Date().toISOString().slice(0, 10), submitted_via: `278 (${result.route})` }, { reason: 'Authorization request sent electronically' });
    return { fileName, text, result };
  });

  app.post('/api/edi/278-response', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'authorization.edit');
    const { text } = z.object({ text: z.string().min(10).max(2_000_000) }).parse(request.body);
    return applyAuthorizationResponse(ctx, text);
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
