// Test copies and closing, for the console.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { forbidden } from '../../../lib/errors.js';
import { assertAgencyScope, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { loadAgency, platformInfo } from '../tenant-info.js';
import { changeClosing, closingOf, confirmExport, cutConnections, finishClosing, recordKeeping, startClosing, stopClosing } from './closing.js';
import { copiesOf, makeTestCopy, refreshTestCopy, setNightlyReset } from './copies.js';

type P = { Params: Record<string, string> }; const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const reason = z.string().trim().min(3, 'Reason is required.').max(1000);
export async function lifeRoutes(app: FastifyInstance) {
  const mine = async (request: FastifyRequest<P>, confirm = false): Promise<Operator> => { const o = await requireOperator(request, 'tenants.manage'); assertAgencyScope(o, z.uuid().parse(request.params.id)); if (confirm) await requireConfirmed(request, o); return o; }; const base = '/api/console/agencies/:id';
  app.get<P>(`${base}/copies`, async (request) => { await mine(request); const a = await loadAgency(request.params.id!); const i = platformInfo(a); return { copies: await copiesOf(a.id), copy_of: i.copyOf ? { id: i.copyOf, name: (await loadAgency(i.copyOf)).name } : null, kind: i.kind, nightly: i.resetNightly, staff: await query(`select m.user_id as value, u.name || ', ' || r.name as label from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [a.id]) }; });
  app.post<P>(`${base}/copies`, async (request, reply) => { const o = await mine(request, true); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); if (!o.can('packs.manage')) throw forbidden('Your Operator account does not have this permission: Export and install configuration packs.'); reply.code(201); return makeTestCopy(o, request.params.id!, z.object({ name: z.string().trim().min(2, 'Name is required.').max(120), slug: z.string().max(60), staff: z.array(z.string().max(80)).max(50).default([]), endsOn: day.nullish() }).parse(request.body)); });
  app.post<P>(`${base}/refresh`, async (request) => refreshTestCopy(await mine(request, true), request.params.id!, z.object({ records: z.boolean().default(false) }).parse(request.body).records));
  app.put<P>(`${base}/nightly-reset`, async (request) => { await setNightlyReset(await mine(request), request.params.id!, z.object({ on: z.boolean() }).parse(request.body).on); return { ok: true }; });
  app.get<P>(`${base}/closing`, async (request) => { await mine(request); return closingOf(request.params.id!); });
  app.post<P>(`${base}/closing`, async (request) => { await startClosing(await mine(request, true), request.params.id!, z.object({ reason, last_day: day, reference: z.string().max(200).nullish() }).parse(request.body)); return { ok: true }; });
  app.put<P>(`${base}/closing/date`, async (request) => { await changeClosing(await mine(request, true), request.params.id!, z.object({ reason, last_day: day }).parse(request.body)); return { ok: true }; });
  app.post<P>(`${base}/closing/stop`, async (request) => { await stopClosing(await mine(request, true), request.params.id!, z.object({ reason }).parse(request.body).reason); return { ok: true }; });
  app.post<P>(`${base}/closing/export`, async (request) => { await confirmExport(await mine(request), request.params.id!, z.object({ export_id: z.uuid('Export is required.'), to: z.string().trim().min(2, 'Name of the person who confirmed is required.').max(200) }).parse(request.body)); return { ok: true }; });
  app.post<P>(`${base}/closing/keeping`, async (request) => { await recordKeeping(await mine(request), request.params.id!, z.object({ text: z.string().trim().min(3, 'Instruction is required.').max(2000), until: day.nullable().default(null), reference: z.string().trim().min(2, 'Reference of the written instruction is required.').max(200) }).parse(request.body)); return { ok: true }; });
  app.post<P>(`${base}/closing/cut`, async (request) => ({ cut: await cutConnections(await mine(request, true), request.params.id!) }));
  app.post<P>(`${base}/closing/finish`, async (request) => { await finishClosing(await mine(request, true), request.params.id!, z.object({ name: z.string().max(200) }).parse(request.body).name); return { ok: true }; });
}
