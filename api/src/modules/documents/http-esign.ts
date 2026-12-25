// Routes for e-signature (staff side and the signer's private-link side) and for the send ledger.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { assertCan, requireMember } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { createRecord, getRecord, openSql, updateRecord } from '../../platform/engine.js';
import {
  createRequest, inbox, issueLink, myLink, publicAsk, publicConsent, publicDecline, publicDocument, publicExplain, publicIdentity, publicIdentityStart, publicSample, publicSendCode, publicSign, publicScan, publicSignedCopy, publicState,
  documentSettings, placeHelp, recordVerbal, remind, requestDetail, saveSetup, sendRequest, SIGNER_ROLES, staffExplained, startInPerson, suggestSigners, verifyRequest, voidRequest,
} from './esign.js';
import { lockHandedOver, unlockRoute } from './handover.js';
import {
  acceptOffers, answerQuestion, BULK_MOST, correctFields, correctSigner, replaceDocument, createSelfLink, mySignature, publicAttach, publicLinkStart, publicLinkState, publicPassOn, publicQuestion, removeSelfLink, saveMySignature, saveSigningSettings,
  selfLinkState, sendMany, signingReport, signingReportCsv, transferRequest, writeBackOffers,
} from './sign-after.js';
import { FIELD_TYPES, VALIDATIONS } from './sign-fields.js';
import { IDENTITY_CHECKS } from './sign-identity.js';
import { STANDARD, wordingSchema } from './sign-wording.js';
import { publicPaid, publicPay } from './sign-marks.js';
import { askNow, finishEditing } from './sign-path.js';
import './sign-suggest.js';
import { faxAdapter } from './fax.js';
import { assertSubject, getDocument, logAccess, mayName } from './files.js';
import { disposition } from './http-files.js';
import { internal } from './internal.js';
import { readBlob } from './storage.js';

const signer = z.object({
  key: z.string().optional(), kind: z.enum(['member', 'helper', 'staff', 'outside']), name: z.string().trim().min(1, 'Every signer needs a name.').max(160), email: z.string().max(200).nullable().optional(), phone: z.string().max(40).nullable().optional(),
  member_id: z.string().uuid().nullable().optional(), contact_id: z.string().uuid().nullable().optional(), user_id: z.string().nullable().optional(), relationship: z.string().max(200).nullable().optional(),
  position: z.number().int().min(1).max(20).optional(), language: z.enum(['en', 'es']).optional(),
  role: z.enum(SIGNER_ROLES).optional(), message: z.string().max(2000).nullable().optional(), sees: z.array(z.number().int().min(0).max(9)).max(10).nullable().optional(),
  wants: z.array(z.object({ key: z.string().max(40).optional(), label: z.string().max(120), required: z.boolean().optional() })).max(5).nullable().optional(),
  identity: z.enum(IDENTITY_CHECKS).nullable().optional(), host_id: z.string().nullable().optional(), access_code: z.string().max(40).nullable().optional(),
  only_when: z.object({ field: z.string().max(40), value: z.string().max(200) }).nullable().optional(), wait_days: z.number().int().min(1).max(90).nullable().optional(),
});
const props = z.object({
  readOnly: z.boolean(), value: z.string().max(500), prefill: z.string().max(80), writeback: z.boolean(), validation: z.enum(VALIDATIONS).nullable(), pattern: z.string().max(120), maxLength: z.number().int().min(1).max(500),
  tooltip: z.string().max(200), showWhen: z.object({ field: z.string().max(40), value: z.string().max(200) }).nullable(), options: z.array(z.string().max(120)).max(30), formula: z.string().max(300), amount: z.number().positive().max(100_000),
}).partial();
const field = z.object({
  signer: z.union([z.string(), z.number()]), type: z.enum(FIELD_TYPES), page: z.number().int().min(1), x: z.number(), y: z.number(), w: z.number(), h: z.number(),
  required: z.boolean().optional(), label: z.string().max(300).nullable().optional(), choice: z.string().max(1000).nullable().optional(), name: z.string().max(40).nullable().optional(), props: props.nullable().optional(),
});

// Guards on the public signing routes. Each link has its own allowance, so that many people signing from one office address do not
// stop each other (ten signers at once make some 150 calls); the address keeps a much higher ceiling against guessing and flooding.
const PER_LINK = 60;
const PER_ADDRESS = 900;
const hits = new Map<string, { count: number; reset: number }>();
function count(key: string, most: number, at: number) {
  const entry = hits.get(key);
  if (!entry || entry.reset < at) { hits.set(key, { count: 1, reset: at + 60_000 }); if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < at) hits.delete(k); return; }
  if (++entry.count > most) throw new HttpError(429, 'too_many', 'Too many tries. Wait a minute and try again.');
}
function throttle(request: FastifyRequest) {
  const at = Date.now(); const { token } = request.params as { token?: string };
  count(`a:${request.ip}`, PER_ADDRESS, at);
  if (token) count(`l:${token}`, PER_LINK, at);
}
const agent = (request: FastifyRequest) => String(request.headers['user-agent'] ?? '');

export async function esignRoutes(app: FastifyInstance) {
  // ----- Staff -----
  unlockRoute(app);
  app.get('/api/esign/inbox', async (request) => inbox(await requireMember(request)));

  app.get<{ Querystring: { member?: string; opportunity?: string } }>('/api/esign/suggest', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'signature_request.view');
    return suggestSigners(ctx, request.query.member ?? null, z.uuid().nullish().parse(request.query.opportunity) ?? null);
  });

  app.post('/api/esign/requests', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({
      document_id: z.string().uuid().optional(), document_ids: z.array(z.string().uuid()).max(10).optional(), template_id: z.string().uuid().optional(), title: z.string().max(200).optional(), member_id: z.string().uuid().nullable().optional(), episode_id: z.string().uuid().nullable().optional(),
      object: z.string().nullable().optional(), record_id: z.string().uuid().nullable().optional(), signers: z.array(signer).max(20).optional(),
    }).parse(request.body);
    // The request carries the member's facts and goes on their record, so it takes someone who may open the member and the record it is about.
    await assertSubject(ctx, { memberId: body.member_id, episodeId: body.episode_id, object: body.object, recordId: body.record_id }); for (const s of body.signers ?? []) await assertSubject(ctx, { memberId: s.member_id });
    reply.code(201);
    return createRequest(ctx, { documentId: body.document_id, documentIds: body.document_ids, templateId: body.template_id, title: body.title, memberId: body.member_id, episodeId: body.episode_id, object: body.object, recordId: body.record_id, signers: body.signers });
  });

  app.get<{ Params: { id: string } }>('/api/esign/requests/:id', async (request) => {
    const ctx = await requireMember(request);
    const detail = await requestDetail(ctx, request.params.id);
    return { ...detail, offers: await writeBackOffers(ctx, detail.request as never) };
  });

  app.put<{ Params: { id: string } }>('/api/esign/requests/:id', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({
      title: z.string().trim().min(1).max(200).optional(), order_mode: z.enum(['sequential', 'parallel']).optional(), identity_check: z.enum(IDENTITY_CHECKS).optional(), message: z.string().max(2000).nullable().optional(),
      expires_at: z.string().datetime({ offset: true }).nullable().optional(), remind_every_days: z.number().int().min(0).max(30).nullable().optional(), require_explanation: z.boolean().optional(), verbal_allowed: z.boolean().optional(),
      category: z.string().max(60).nullable().optional(), signers: z.array(signer).max(20).optional(), fields: z.array(field).max(200).optional(),
      first_reminder_days: z.number().int().min(0).max(60).nullable().optional(), expiry_warning_days: z.number().int().min(0).max(60).nullable().optional(), may_pass_on: z.boolean().optional(),
    }).parse(request.body);
    await saveSetup(ctx, request.params.id, body);
    return requestDetail(ctx, request.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/send', async (request) => sendRequest(await requireMember(request), request.params.id, z.object({ paper: z.boolean().optional() }).parse(request.body ?? {})));
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/remind', async (request) => remind(await requireMember(request), request.params.id));
  app.get<{ Params: { id: string } }>('/api/esign/requests/:id/verify', async (request) => verifyRequest(await requireMember(request), request.params.id));
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/void', async (request) => {
    const ctx = await requireMember(request);
    await voidRequest(ctx, request.params.id, z.object({ reason: z.string().max(500) }).parse(request.body).reason);
    return requestDetail(ctx, request.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/my-link', async (request) => myLink(await requireMember(request), request.params.id));
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/link', async (request) => issueLink(await requireMember(request), request.params.id, request.params.signer));
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/in-person', async (request) => startInPerson(await requireMember(request), request.params.id, request.params.signer, z.object({ visit_id: z.string().uuid().nullable().optional() }).parse(request.body ?? {}).visit_id ?? null));
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/explained', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ note: z.string().max(1000), way: z.enum(['in_person', 'phone']).optional() }).parse(request.body);
    await staffExplained(ctx, request.params.id, request.params.signer, body.note, body.way);
    return requestDetail(ctx, request.params.id);
  });
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/verbal', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ witness: z.string().max(160).nullable().optional(), recording_reference: z.string().max(200).nullable().optional(), recording_agreed: z.boolean().optional(), answer: z.string().max(300).nullable().optional(), script_read: z.boolean(), note: z.string().max(1000).nullable().optional(), ticked: z.array(z.string().uuid()).max(100).optional() }).parse(request.body);
    await recordVerbal(ctx, request.params.id, request.params.signer, body);
    return requestDetail(ctx, request.params.id);
  });

  app.get<{ Params: { id: string }; Querystring: { anchor?: string } }>('/api/esign/requests/:id/help', async (request) => placeHelp(await requireMember(request), request.params.id, request.query.anchor?.slice(0, 80) || null));
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/document', async (request) => {
    const ctx = await requireMember(request);
    const out = await replaceDocument(ctx, request.params.id, z.object({ document_id: z.string().uuid() }).parse(request.body).document_id);
    return { ...(await requestDetail(ctx, request.params.id)), moved: out.moved };
  });
  app.put<{ Params: { id: string } }>('/api/esign/requests/:id/fields', async (request) => {
    const ctx = await requireMember(request);
    await correctFields(ctx, request.params.id, z.object({ fields: z.array(field).max(200) }).parse(request.body).fields);
    return requestDetail(ctx, request.params.id);
  });
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/correct', async (request) => {
    const body = z.object({ name: z.string().max(160).optional(), email: z.string().max(200).nullable().optional(), phone: z.string().max(40).nullable().optional(), language: z.enum(['en', 'es']).optional(), message: z.string().max(2000).nullable().optional(), identity: z.enum(IDENTITY_CHECKS).optional(), access_code: z.string().max(40).nullable().optional() }).parse(request.body);
    return correctSigner(await requireMember(request), request.params.id, request.params.signer, body);
  });
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/pass-on', async (request) => {
    const ctx = await requireMember(request);
    await finishEditing(ctx, request.params.id);
    return requestDetail(ctx, request.params.id);
  });
  app.post<{ Params: { id: string; signer: string } }>('/api/esign/requests/:id/signers/:signer/ask-now', async (request) => {
    const ctx = await requireMember(request);
    await askNow(ctx, request.params.id, z.string().uuid().parse(request.params.signer));
    return requestDetail(ctx, request.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/transfer', async (request) => {
    const ctx = await requireMember(request);
    await transferRequest(ctx, request.params.id, z.object({ user_id: z.string().min(1) }).parse(request.body).user_id);
    return { ok: true };
  });
  app.post<{ Params: { id: string; question: string } }>('/api/esign/requests/:id/questions/:question/answer', async (request) => {
    const ctx = await requireMember(request);
    await answerQuestion(ctx, request.params.id, z.string().uuid().parse(request.params.question), z.object({ answer: z.string().max(2000) }).parse(request.body).answer);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/esign/requests/:id/offers', async (request) => acceptOffers(await requireMember(request), request.params.id, z.object({ field_ids: z.array(z.string().uuid()).max(100) }).parse(request.body).field_ids));
  app.get('/api/esign/my-signature', async (request) => mySignature(await requireMember(request)));
  app.put('/api/esign/my-signature', { bodyLimit: 1_500_000 }, async (request) => saveMySignature(await requireMember(request), z.object({ image: z.string().max(900_000).nullable() }).parse(request.body).image));
  app.get('/api/esign/settings', async (request) => { const ctx = await requireMember(request); assertCan(ctx, 'signature_request.view'); return { ...documentSettings(ctx.agency), standard_wording: STANDARD }; });
  app.put('/api/esign/settings', async (request) => {
    const body = z.object({
      signing_expiry_days: z.number().int().min(1).max(365), reminder_days: z.number().int().min(0).max(30), first_reminder_days: z.number().int().min(0).max(60),
      expiry_warning_days: z.number().int().min(0).max(60), require_meaning: z.boolean(), disclosure_approval: z.string().max(300), law_confirmed: z.string().trim().max(300), wording: wordingSchema,
    }).partial().parse(request.body);
    return saveSigningSettings(await requireMember(request), body);
  });
  app.post('/api/esign/bulk', async (request) => {
    const body = z.object({
      template_id: z.string().uuid(), title: z.string().max(200).nullable().optional(), member_ids: z.array(z.string().uuid()).max(BULK_MOST).optional(), group_id: z.string().uuid().nullable().optional(),
      people: z.array(z.object({ name: z.string().max(160), email: z.string().max(200).nullable().optional(), phone: z.string().max(40).nullable().optional() })).max(BULK_MOST).optional(),
    }).parse(request.body);
    return sendMany(await requireMember(request), body);
  });
  app.get<{ Params: { id: string } }>('/api/esign/templates/:id/link', async (request) => selfLinkState(await requireMember(request), request.params.id));
  app.post<{ Params: { id: string } }>('/api/esign/templates/:id/link', async (request) => createSelfLink(await requireMember(request), request.params.id));
  app.delete<{ Params: { id: string } }>('/api/esign/templates/:id/link', async (request) => removeSelfLink(await requireMember(request), request.params.id));
  const period = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
  app.get('/api/esign/report', async (request) => signingReport(await requireMember(request), period.parse(request.query)));
  app.get('/api/esign/report.csv', async (request, reply) => {
    const csv = await signingReportCsv(await requireMember(request), period.parse(request.query));
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', disposition('Signing report.csv', false)).send(`\uFEFF${csv}`);
  });

  // ----- Signers (private link, no account). Every answer is the same shape for a wrong link, so links cannot be guessed at. -----
  app.get<{ Params: { token: string } }>('/api/public/sign/:token', async (request) => {
    throttle(request);
    const { host, agency_id, ...state } = await publicState(request.params.token);
    // Handed over on a staff device: that staff sign-in is locked from this moment.
    if (host) await lockHandedOver(request, host, agency_id);
    return state;
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/question', async (request) => {
    throttle(request);
    return publicQuestion(request.params.token, z.object({ question: z.string().max(1000) }).parse(request.body).question, request.ip);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/attach', { bodyLimit: 8_000_000 }, async (request) => {
    throttle(request);
    return publicAttach(request.params.token, z.object({ key: z.string().max(60), name: z.string().max(200), data: z.string().max(7_000_000) }).parse(request.body), request.ip);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/pass-on', async (request) => {
    throttle(request);
    return publicPassOn(request.params.token, z.object({ name: z.string().max(160), email: z.string().max(200) }).parse(request.body), request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/sign-link/:token', async (request) => { throttle(request); return publicLinkState(request.params.token); });
  app.post<{ Params: { token: string } }>('/api/public/sign-link/:token', async (request) => {
    throttle(request);
    return publicLinkStart(request.params.token, z.object({ name: z.string().max(160), email: z.string().max(200).nullable().optional(), language: z.enum(['en', 'es']).optional() }).parse(request.body));
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/code', async (request) => { throttle(request); return publicSendCode(request.params.token, request.ip); });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/identity', async (request) => {
    throttle(request);
    const body = z.object({ date_of_birth: z.string().max(10).optional(), phone_last4: z.string().max(10).optional(), code: z.string().max(4000).optional(), password: z.string().max(200).optional(), access_code: z.string().max(40).optional(), state: z.string().max(200).optional() }).parse(request.body ?? {});
    return publicIdentity(request.params.token, body, request.ip);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/identity/start', async (request) => { throttle(request); return publicIdentityStart(request.params.token); });
  app.post<{ Params: { token: string; field: string } }>('/api/public/sign/:token/pay/:field', async (request) => { throttle(request); return publicPay(request.params.token, z.string().uuid().parse(request.params.field), request.ip); });
  app.get<{ Params: { token: string; field: string } }>('/api/public/sign/:token/pay/:field', async (request) => { throttle(request); return publicPaid(request.params.token, z.string().uuid().parse(request.params.field)); });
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
    const body = z.object({ ask: z.enum(['paper', 'call', 'screen']), language: z.enum(['en', 'es']).optional() }).parse(request.body);
    return publicAsk(request.params.token, body.ask, body.language ?? null, request.ip);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/explain', async (request) => {
    throttle(request);
    return publicExplain(request.params.token, z.object({ answer: z.string().max(300).optional() }).parse(request.body ?? {}).answer ?? '', request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/sign/:token/document', async (request, reply) => {
    throttle(request);
    const bytes = await publicDocument(request.params.token, request.ip, agent(request));
    return reply.header('content-type', 'application/pdf').header('content-disposition', disposition('Document.pdf', true)).header('cache-control', 'private, no-store').send(bytes);
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/sign', { bodyLimit: 6_000_000 }, async (request) => {
    throttle(request);
    const body = z.object({ method: z.enum(['draw', 'type', 'upload', 'tap', 'saved', 'approve', 'seen']), image: z.string().max(900_000).nullable().optional(), typed: z.string().max(200).nullable().optional(), style: z.number().int().min(1).max(3).nullable().optional(), values: z.record(z.string(), z.string().max(600)).optional(), drawings: z.record(z.string(), z.string().max(900_000)).optional(), language: z.enum(['en', 'es']).optional(), secret: z.string().max(200).optional(), meaning: z.enum(['author', 'reviewer', 'approver']).optional(), other_name: z.boolean().optional() }).parse(request.body);
    return publicSign(request.params.token, body, request.ip, agent(request));
  });
  app.post<{ Params: { token: string } }>('/api/public/sign/:token/decline', async (request) => {
    throttle(request);
    return publicDecline(request.params.token, z.object({ reason: z.string().max(1000) }).parse(request.body).reason, request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/sign/:token/scan', async (request, reply) => {
    throttle(request);
    const file = await publicScan(request.params.token, request.ip);
    return reply.header('content-type', file.mime).header('content-disposition', `attachment; filename="${file.name.replace(/[^\w .-]/g, '')}"`).header('cache-control', 'no-store').send(file.bytes);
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
    where.push(mayName(ctx, (v) => { params.push(v); return `$${params.length}`; }));
    const p = (v: unknown) => `$${params.push(v)}`; where.push(`(s.sent_by = ${p(ctx.user.id)} or ${openSql(ctx, 'document_send', 's.id', p)})`);
    const sends = await query(
      `select s.id, s.number, s.document_id, d.name as document_name, d.version as current_version, s.document_version, s.file_sha256, s.member_id, s.destination, s.destination_detail, s.route, s.status, s.sent_by, s.sent_at,
              s.ack_reference, s.ack_date, s.ack_recorded_by, s.outcome_reason, s.retry_of_id, s.retry_reason, s.note
         from o_document_send s left join o_document d on d.id = s.document_id where ${where.join(' and ')} order by s.sent_at desc limit 500`, params);
    return { sends };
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
