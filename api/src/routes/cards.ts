// Photos of insurance cards and IDs: taking them in and showing them. What is done with them are named actions
// (modules/cards/actions.ts).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import '../modules/cards/actions.js';
import { receiveCard } from '../modules/cards/receive.js';
import { keepScan, scanFor, type ScanKind } from '../modules/cards/scans.js';
import { thumbnail } from '../modules/cards/ocr.js';
import { query } from '../db/client.js';
import { audit } from '../platform/audit.js';
import { isUuid, requireMember } from '../lib/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { getDocument } from '../modules/documents/files.js';
import { readBlob } from '../modules/documents/storage.js';
import { getRecord } from '../platform/engine.js';

const side = z.enum(['front', 'back']);
const send = (reply: FastifyReply, data: Buffer, mime: string) => reply.header('content-type', mime).header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').send(data);

export async function cardRoutes(app: FastifyInstance) {
  app.post('/api/cards/scans', async (request: FastifyRequest) => {
    const ctx = await requireMember(request);
    const { front, back, fields } = await receiveCard(request, ctx.agency.id);
    const input = z.object({ kind: z.enum(['insurance', 'id']), member_id: z.uuid().optional(), coverage_id: z.uuid().optional() }).parse(fields);
    if (input.member_id) await getRecord(ctx, 'member', input.member_id, { audit: false });
    const can = input.kind === 'insurance' ? ctx.can('coverage.edit') || ctx.can('coverage.create') : input.member_id ? ctx.can('member.edit') : ctx.can('member.create') || ctx.can('member.edit');
    if (!can) throw forbidden();
    const id = await keepScan({ agencyId: ctx.agency.id, memberId: input.member_id ?? null, coverageId: input.coverage_id ?? null, kind: input.kind as ScanKind, source: 'staff', front, back, by: { id: ctx.user.id, name: ctx.user.name } });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'member', recordId: input.member_id ?? null, summary: input.kind === 'insurance' ? 'Took a photo of an insurance card' : 'Took a photo of an ID', ip: ctx.ip, userAgent: ctx.userAgent });
    return { scan_id: id };
  });

  app.get<{ Params: { id: string; side: string } }>('/api/cards/scans/:id/:side', async (request, reply) => {
    const ctx = await requireMember(request);
    const which = side.parse(request.params.side); const scan = await scanFor(ctx, request.params.id);
    const sha = which === 'front' ? scan.front_sha256 : scan.back_sha256;
    if (!sha) throw notFound('Photo');
    return send(reply, await thumbnail(await readBlob(ctx.agency.id, sha), 1600), 'image/jpeg');
  });

  // The small pictures on a coverage. Opening one full size goes through the document, which records the view.
  app.get<{ Params: { id: string; side: string } }>('/api/cards/coverage/:id/:side', async (request, reply) => {
    const ctx = await requireMember(request);
    const which = side.parse(request.params.side); const coverage = await getRecord(ctx, 'coverage', request.params.id, { audit: false });
    const id = which === 'front' ? coverage.card_front_id : coverage.card_back_id;
    if (!isUuid(id)) throw notFound('Photo');
    const doc = await getDocument(ctx, id, { viaRecord: true });
    return send(reply, await thumbnail(await readBlob(ctx.agency.id, doc.sha256), 480), 'image/jpeg');
  });

  /** The card photos on file for a member's coverage today, for the Coverage tab and check-in. */
  app.get<{ Params: { memberId: string } }>('/api/cards/members/:memberId', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.memberId)) throw badRequest('Select a member.');
    if (!ctx.can('coverage.view')) throw forbidden();
    await getRecord(ctx, 'member', request.params.memberId, { audit: false });
    const cards = await query(
      `select c.id as coverage_id, coalesce(p.short_name, p.name) as payer, c.member_number_text, c.card_front_id, c.card_back_id, to_char(c.card_taken_on, 'YYYY-MM-DD') as taken_on
         from o_coverage c left join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and c.card_front_id is not null order by c.rank nulls last`, [ctx.agency.id, request.params.memberId]);
    const [site] = await query<{ card_capture: string | null }>(
      `select s.card_capture from o_staff_profile f join o_site s on s.id = f.site_id where f.agency_id = $1 and f.user_id = $2 and f.deleted_at is null limit 1`, [ctx.agency.id, ctx.user.id]);
    return { cards, capture: site?.card_capture ?? null };
  });
}
