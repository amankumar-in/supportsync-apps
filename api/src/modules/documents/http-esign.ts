// Routes for e-signature (staff side and the signer's private-link side) and for the send ledger.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { assertCan, requireMember } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import {
  createRequest, inbox, issueLink, myLink, publicAsk, publicConsent, publicDecline, publicDocument, publicExplain, publicIdentity, publicSample, publicSendCode, publicSign, publicSignedCopy, publicState,
  recordVerbal, remind, requestDetail, saveSetup, sendRequest, staffExplained, startInPerson, suggestSigners, verifyRequest, voidRequest,
} from './esign.js';
import { faxAdapter } from './fax.js';
import { getDocument, logAccess } from './files.js';
import { disposition } from './http-files.js';
import { internal } from './internal.js';
import { readBlob } from './storage.js';

const signer = z.object({
  key: z.string().optional(), kind: z.enum(['member', 'helper', 'staff', 'outside']), name: z.string().trim().min(1, 'Every signer needs a name.').max(160), email: z.string().max(200).nullable().optional(), phone: z.string().max(40).nullable().optional(),
  member_id: z.string().uuid().nullable().optional(), contact_id: z.string().uuid().nullable().optional(), user_id: z.string().nullable().optional(), relationship: z.string().max(200).nullable().optional(),
  position: z.number().int().min(1).max(20).optional(), language: z.enum(['en', 'es']).optional(),
});
const field = z.object({
  signer: z.union([z.string(), z.number()]), type: z.enum(['signature', 'initials', 'date', 'text', 'checkbox']), page: z.number().int().min(1), x: z.number(), y: z.number(), w: z.number(), h: z.number(),
  required: z.boolean().optional(), label: z.string().max(300).nullable().optional(), choice: z.string().max(1000).nullable().optional(),
});

// A small guard against guessing on the public signing routes: at most 60 calls a minute from one address.
const hits = new Map<string, { count: number; reset: number }>();
function throttle(request: FastifyRequest) {
  const key = request.ip;
  const at = Date.now();
  const entry = hits.get(key);
  if (!entry || entry.reset < at) { hits.set(key, { count: 1, reset: at + 60_000 }); if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < at) hits.delete(k); return; }
  if (++entry.count > 60) throw new HttpError(429, 'too_many', 'Too many tries. Wait a minute and try again.');
}
const agent = (request: FastifyRequest) => String(request.headers['user-agent'] ?? '');

export async function esignRoutes(app: FastifyInstance) {
  // ----- Staff -----
  app.get('/api/esign/inbox', async (request) => inbox(await requireMember(request)));

  app.get<{ Querystring: { member?: string } }>('/api/esign/suggest', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'signature_request.view');
    return suggestSigners(ctx, request.query.member ?? null);
  });

  app.post('/api/esign/requests', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({
      document_id: z.string().uuid().optional(), template_id: z.string().uuid().optional(), title: z.string().max(200).optional(), member_id: z.string().uuid().nullable().optional(), episode_id: z.string().uuid().nullable().optional(),
      object: z.string().nullable().optional(), record_id: z.string().uuid().nullable().optional(), signers: z.array(signer).max(10).optional(),
    }).parse(request.body);
    reply.code(201);
    return createRequest(ctx, { documentId: body.document_id, templateId: body.template_id, title: body.title, memberId: body.member_id, episodeId: body.episode_id, object: body.object, recordId: body.record_id, signers: body.signers });
  });

  app.get<{ Params: { id: string } }>('/api/esign/requests/:id', async (request) => requestDetail(await requireMember(request), request.params.id));

  app.put<{ Params: { id: string } }>('/api/esign/requests/:id', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({
      title: z.string().trim().min(1).max(200).optional(), order_mode: z.enum(['sequential', 'parallel']).optional(), identity_check: z.enum(['none', 'dob_phone', 'code']).optional(), message: z.string().max(2000).nullable().optional(),
      expires_at: z.string().datetime({ offset: true }).nullable().optional(), remind_every_days: z.number().int().min(0).max(30).nullable().optional(), require_explanation: z.boolean().optional(), verbal_allowed: z.boolean().optional(),
      category: z.string().max(60).nullable().optional(), signers: z.array(signer).max(10).optional(), fields: z.array(field).max(200).optional(),
    }).parse(request.body);
    await saveSetup(ctx, request.params.id, body);
    return requestDetail(ctx, request.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/send', async (request) => sendRequest(await requireMember(request), request.params.id));
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/remind', async (request) => remind(await requireMember(request), request.params.id));
  app.get<{ Params: { id: string } }>('/api/esign/requests/:id/verify', async (request) => verifyRequest(await requireMember(request), request.params.id));
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/void', async (request) => {
    const ctx = await requireMember(request);
    await voidRequest(ctx, request.params.id, z.object({ reason: z.string().max(500) }).parse(request.body).reason);
    return requestDetail(ctx, request.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/my-link', async (request) => myLink(await requireMember(request), request.params.id));
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/link', async (request) => issueLink(await requireMember(request), request.params.id, request.params.signer));
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/in-person', async (request) => startInPerson(await requireMember(request), request.params.id, request.params.signer));
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/explained', async (request) => {
    const ctx = await requireMember(request);
    await staffExplained(ctx, request.params.id, request.params.signer, z.object({ note: z.string().max(1000) }).parse(request.body).note);
    return requestDetail(ctx, request.params.id);
  });
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/verbal', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ witness: z.string().max(160), recording_reference: z.string().max(200).nullable().optional(), answer: z.string().max(300).nullable().optional(), script_read: z.boolean(), note: z.string().max(1000).nullable().optional(), ticked: z.array(z.string().uuid()).max(100).optional() }).parse(request.body);
    await recordVerbal(ctx, request.params.id, request.params.signer, body);
    return requestDetail(ctx, request.params.id);
  });

  // ----- Signers (private link, no account). Every answer is the same shape for a wrong link, so links cannot be guessed at. -----
  app.get<{ Params: { token: string } }>('/api/public/sign/:token', async (request) => { throttle(request); return publicState(request.params.token); });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/code', async (request) => { throttle(request); return publicSendCode(request.params.token, request.ip); });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/identity', async (request) => {
    throttle(request);
    const body = z.object({ date_of_birth: z.string().max(10).optional(), phone_last4: z.string().max(10).optional(), code: z.string().max(10).optional() }).parse(request.body ?? {});
    return publicIdentity(request.params.token, body, request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/sign/:token/sample', async (request, reply) => {
    throttle(request);
    const bytes = await publicSample(request.params.token, request.ip);
    return reply.header('content-type', 'application/pdf').header('content-disposition', disposition('Sample.pdf', true)).header('cache-control', 'private, no-store').send(bytes);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/consent', async (request) => {
    throttle(request);
    const body = z.object({ agree: z.boolean(), language: z.enum(['en', 'es']).optional() }).parse(request.body);
    return publicConsent(request.params.token, body.agree, request.ip, agent(request), body.language);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/ask', async (request) => {
    throttle(request);
    const body = z.object({ ask: z.enum(['paper', 'call']), language: z.enum(['en', 'es']).optional() }).parse(request.body);
    return publicAsk(request.params.token, body.ask, body.language ?? null, request.ip);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/explain', async (request) => {
    throttle(request);
    return publicExplain(request.params.token, z.object({ answer: z.string().max(300) }).parse(request.body).answer, request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/sign/:token/document', async (request, reply) => {
    throttle(request);
    const bytes = await publicDocument(request.params.token, request.ip, agent(request));
    return reply.header('content-type', 'application/pdf').header('content-disposition', disposition('Document.pdf', true)).header('cache-control', 'private, no-store').send(bytes);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/sign', async (request) => {
    throttle(request);
    const body = z.object({ method: z.enum(['draw', 'type', 'upload']), image: z.string().max(900_000).nullable().optional(), typed: z.string().max(200).nullable().optional(), values: z.record(z.string(), z.string().max(600)).optional(), language: z.enum(['en', 'es']).optional() }).parse(request.body);
    return publicSign(request.params.token, body, request.ip, agent(request));
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/decline', async (request) => {
    throttle(request);
    return publicDecline(request.params.token, z.object({ reason: z.string().max(1000) }).parse(request.body).reason, request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/sign/:token/copy', async (request, reply) => {
    throttle(request);
    const { bytes, name } = await publicSignedCopy(request.params.token, request.ip);
    return reply.header('content-type', 'application/pdf').header('content-disposition', disposition(name, false)).header('cache-control', 'private, no-store').send(bytes);
  });

  // ----- Send ledger -----
  app.get('/api/documents/fax/status', async (request) => { await requireMember(request); return faxAdapter().status(); });

  app.get<{ Querystring: { document?: string; status?: string; route?: string; q?: string; member?: string } }>('/api/documents/sends', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_send.view');
    const params: unknown[] = [ctx.agency.id];
    const where = ['s.agency_id = $1', 's.deleted_at is null'];
    const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    if (request.query.document) add('s.document_id = ?', request.query.document);
    if (request.query.status) add('s.status = ?', request.query.status);
    if (request.query.route) add('s.route = ?', request.query.route);
    if (request.query.member) add('s.member_id = ?', request.query.member);
    if (request.query.q?.trim()) add(`(s.destination ilike ? or s.number ilike $${params.length + 1} or s.ack_reference ilike $${params.length + 1} or d.name ilike $${params.length + 1})`, `%${request.query.q.trim()}%`);
    if (!ctx.can('phi.sensitive')) where.push('coalesce(d.sensitive, false) = false');
    if (ctx.role.record_access !== 'all') add('(s.owner_id = ? or s.sent_by = $' + (params.length + 1) + ')', ctx.user.id);
    const sends = await query(
      `select s.id, s.number, s.document_id, d.name as document_name, d.version as current_version, s.document_version, s.file_sha256, s.member_id, s.destination, s.destination_detail, s.route, s.status, s.sent_by, s.sent_at,
              s.ack_reference, s.ack_date, s.ack_recorded_by, s.outcome_reason, s.retry_of_id, s.retry_reason, s.note
         from o_document_send s left join o_document d on d.id = s.document_id where ${where.join(' and ')} order by s.sent_at desc limit 500`, params);
    return { sends };
  });

  app.post('/api/documents/sends', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_send.create');
    const body = z.object({
      document_id: z.string().uuid(), destination: z.string().trim().min(1, 'Say where it was sent.').max(200), destination_detail: z.string().max(300).nullable().optional(), route: z.enum(['portal', 'secure_email', 'fax', 'mail', 'sftp', 'hand', 'other']),
      sent_at: z.string().datetime({ offset: true }).optional(), note: z.string().max(2000).nullable().optional(), retry_reason: z.string().max(1000).nullable().optional(), ack_reference: z.string().max(200).nullable().optional(),
      ack_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), transmit: z.boolean().optional(),
    }).parse(request.body);
    const doc = await getDocument(ctx, body.document_id);
    // The file must still be exactly what was stored before anything is recorded as sent.
    const data = await readBlob(ctx.agency.id, doc.sha256);
    const { transmit, ...values } = body;
    let reference: string | null = null;
    if (transmit) {
      if (body.route !== 'fax') throw badRequest('Only faxes can be sent from here. For other ways, send the document yourself and record it.');
      const fax = faxAdapter();
      if (!fax.connected) throw conflict(fax.status().detail);
      if (!body.destination_detail?.trim()) throw badRequest('Enter the fax number.');
      reference = (await fax.send({ agencyId: ctx.agency.id, to: body.destination_detail, fileName: `${doc.number}.pdf`, data })).reference;
    }
    const send = await createRecord(ctx, 'document_send', internal({ ...values, ...(body.ack_reference ? { status: 'acknowledged' } : {}), ...(reference ? { transmission_ref: reference } : {}) }), { system: Boolean(reference) });
    await logAccess(ctx, doc, 'send', `Recorded as sent to ${body.destination} (${send.number as string})`);
    reply.code(201);
    return send;
  });

  /** Records what came back: the confirmation number, then accepted or rejected. What was sent cannot be edited. */
  app.patch<{ Params: { id: string } }>('/api/documents/sends/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_send.edit');
    const body = z.object({
      status: z.enum(['sent', 'acknowledged', 'accepted', 'rejected', 'failed']).optional(), ack_reference: z.string().max(200).nullable().optional(), ack_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      outcome_reason: z.string().max(2000).nullable().optional(), note: z.string().max(2000).nullable().optional(),
    }).parse(request.body);
    await getRecord(ctx, 'document_send', request.params.id);
    return updateRecord(ctx, 'document_send', request.params.id, body);
  });
}
