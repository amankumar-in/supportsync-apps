// The addresses connected apps call: /fhir/<agency>/…  Read-only, except a partner's system may hand in records. Errors are
// answered as FHIR OperationOutcome, OAuth errors as OAuth asks, and an HL7 message with its acknowledgment.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { env } from '../env.js';
import { dayIn } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import type { AgencyRow } from '../lib/context.js';
import { HttpError, logFailure } from '../lib/errors.js';
import { limitTries } from '../lib/tries.js';
import { resolveExchange } from '../modules/health-exchange/settings.js';
import { inputOf, interfacesOn, openApi, OPS, refusedService, type File } from '../modules/portal/connected.js';
import { viewOfConnection, type View } from '../modules/portal/service.js';
import { keepTally } from '../modules/portal/visibility.js';
import { bulkFile, bulkStatus, cancelBulk, startBulk } from '../modules/export/bulk-fhir.js';
import * as fhir from '../modules/health-exchange/fhir-api.js';
import { acknowledge, looksLikeHl7, readHl7 } from '../modules/health-exchange/hl7.js';
import { decode, receiveRecord, zonedFor } from '../modules/health-exchange/receive.js';
import * as smart from '../modules/health-exchange/smart.js';
import { agencyBySlug, fhirBase } from './health-exchange.js';

const FHIR_JSON = 'application/fhir+json; charset=utf-8';
interface Found { agency: AgencyRow; base: string; caller?: fhir.Caller }
const found = new WeakMap<FastifyRequest, Found>();

export async function fhirRoutes(app: FastifyInstance) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_r, body, done) => { const out: Record<string, unknown> = {}; for (const [k, v] of new URLSearchParams(body as string)) out[k] = k in out ? [out[k], v].flat() : v; done(null, out); });
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_r, body, done) => done(null, body));

  app.setErrorHandler((error, request, reply) => {
    reply.header('cache-control', 'no-store'); const e = error as Error & { statusCode?: number };
    if (error instanceof smart.OAuthError) { if (error.status === 401) reply.header('www-authenticate', 'Basic realm="fhir"'); return reply.code(error.status).send({ error: error.code, error_description: error.message }); }
    const status = error instanceof fhir.FhirError ? error.status : error instanceof HttpError ? error.statusCode : error instanceof ZodError ? 400 : e.statusCode && e.statusCode < 500 ? e.statusCode : 500; if (status >= 500) request.log.error(error);
    if (status === 401) reply.header('www-authenticate', 'Bearer'); const f = found.get(request); if (f?.caller) void fhir.logRequest(f.agency.id, { appId: f.caller.app.id, memberId: null, action: request.method, resource: null, status, results: null }).catch(() => undefined);
    return reply.code(status).type(FHIR_JSON).send(JSON.stringify(fhir.outcome(error instanceof fhir.FhirError ? error.code : status === 404 ? 'not-found' : status === 403 ? 'forbidden' : status >= 500 ? 'exception' : 'invalid', status >= 500 ? 'Something went wrong. Please try again.' : e.message)));
  });
  app.addHook('preHandler', async (request) => { const slug = (request.params as { slug?: string }).slug; if (slug) { const agency = await agencyBySlug(slug); found.set(request, { agency, base: fhirBase(agency.slug) }); } });
  const here = (request: FastifyRequest) => found.get(request)!;
  const caller = async (request: FastifyRequest): Promise<fhir.Caller> => { const h = here(request); const b = await smart.bearer(h.agency, request.headers.authorization); if (!b) throw new fhir.FhirError(401, 'login', 'Sign in to continue.'); return (h.caller = await fhir.callerOf(h.agency, h.base, b)); };
  const send = async (request: FastifyRequest, reply: FastifyReply, c: fhir.Caller, body: Record<string, unknown>, action: string, resource: string) => { const rows = body.resourceType === 'Bundle' ? Number(body.total ?? 0) : 1; const member = c.onlyMember ?? (/Patient\/([0-9a-f-]{36})/.exec(JSON.stringify((body.entry as unknown[] | undefined)?.[0] ?? body))?.[1] ?? null); await fhir.logRequest(c.agency.id, { appId: c.app.id, memberId: member, action, resource, status: 200, results: rows }); return reply.type(FHIR_JSON).header('cache-control', 'no-store').send(JSON.stringify(body)); };
  const slug = '/fhir/:slug';

  app.get(`${slug}/metadata`, async (request, reply) => { const h = here(request); return reply.type(FHIR_JSON).send(JSON.stringify(fhir.capability(h.agency, h.base))); });
  app.get(`${slug}/.well-known/smart-configuration`, async (request) => fhir.smartConfiguration(here(request).base));

  // ----- Sign-in -----
  app.get(`${slug}/auth/authorize`, async (request, reply) => { const h = here(request); const r = await smart.startSignIn(h.agency, h.base, request.query as Record<string, unknown>); return reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer').redirect('redirect' in r ? r.redirect : `${env.WEB_ORIGINS[0] ?? ''}/connect/${r.grantId}`); });
  const call = (request: FastifyRequest): smart.TokenCall => {
    const m = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(String(request.headers.authorization ?? '')); let basic: smart.TokenCall['basic'] = null; if (m) { const text = Buffer.from(m[1]!, 'base64').toString(); const at = text.indexOf(':'); if (at > 0) try { basic = { id: decodeURIComponent(text.slice(0, at)), secret: decodeURIComponent(text.slice(at + 1)) }; } catch { basic = null; } }
    const body = request.body; if (!body || Buffer.isBuffer(body) || typeof body !== 'object') throw new smart.OAuthError('invalid_request', 'Send the request as a form.'); return { body: body as Record<string, unknown>, basic, tokenUrl: `${here(request).base}/auth/token` };
  };
  app.post(`${slug}/auth/token`, async (request, reply) => { reply.header('cache-control', 'no-store').header('pragma', 'no-cache'); return smart.issueToken(here(request).agency, call(request)); });
  app.post(`${slug}/auth/revoke`, async (request) => { await smart.revokeToken(here(request).agency, call(request)); return {}; });
  app.post(`${slug}/auth/introspect`, async (request, reply) => { reply.header('cache-control', 'no-store'); return smart.introspect(here(request).agency, call(request)); });

  // ----- Records a partner's system hands in: a C-CDA or CCR document, a FHIR bundle or HL7 messages -----
  app.post(`${slug}/records`, { bodyLimit: 20 * 1024 * 1024 }, async (request, reply) => {
    const c = await caller(request); if (c.app.kind !== 'system' || !c.app.may_send) throw new fhir.FhirError(403, 'forbidden', 'This connection may not send records.'); const data = request.body; if (!Buffer.isBuffer(data) || !data.length) throw new fhir.FhirError(400, 'required', 'Send the record as the body of the request.');
    const text = decode(data); const hl7 = looksLikeHl7(text); const messages = (() => { try { return hl7 ? readHl7(text, zonedFor(c.agency.timezone)) : []; } catch { return []; } })();
    try {
      const done = await receiveRecord(c.ctx, { data, fileName: `${c.app.name} ${dayIn(c.agency.timezone, now())}`, connection: { id: c.app.id, name: c.app.name } }); await fhir.logRequest(c.agency.id, { appId: c.app.id, memberId: null, action: 'receive', resource: hl7 ? 'HL7' : 'Document', status: 200, results: done.records.length });
      if (hl7) return reply.type('application/hl7-v2').send(messages.map((m) => acknowledge(m, now(), null)).join('')); return reply.code(201).type(FHIR_JSON).send(JSON.stringify(fhir.outcome('informational', done.repeated ? `Already received as ${done.records[0]!.number}.` : `Received as ${done.records.map((r) => r.number).join(', ')}.`, 'information')));
    } catch (error) { if (!hl7) throw error; const known = error instanceof HttpError; if (!known) request.log.error(error); await fhir.logRequest(c.agency.id, { appId: c.app.id, memberId: null, action: 'receive', resource: 'HL7', status: known ? error.statusCode : 500, results: 0 }); return reply.type('application/hl7-v2').send(acknowledge(messages[0] ?? null, now(), known ? error.message : 'The message could not be saved. Send it again.')); }
  });

  // ----- What a member's app may do beside reading: forms, booking, messages, visit links, documents (portal/connected.ts) -----
  await app.register(async (inner) => {
    inner.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_r, body, done) => { try { done(null, body ? JSON.parse(body as string) : undefined); } catch { done(new HttpError(400, 'invalid_json', 'The request body is not valid JSON.'), undefined); } });
    inner.setErrorHandler((error, request, reply) => {
      const e = error as Error & { statusCode?: number; code?: string }; const status = error instanceof HttpError ? error.statusCode : error instanceof ZodError ? 400 : e.statusCode && e.statusCode < 500 ? e.statusCode : 500; if (status >= 500) request.log.error(error); if (status === 401) reply.header('www-authenticate', 'Bearer');
      const field = error instanceof ZodError ? error.issues[0] : null;
      return reply.code(status).header('cache-control', 'no-store').send({ code: error instanceof HttpError ? error.code : status >= 500 ? 'error' : 'invalid', message: status >= 500 ? 'Something went wrong. Please try again.' : field ? `${field.path.join('.') || 'Input'}: ${field.message}` : e.message });
    });
    inner.get(`${slug}/services/openapi.json`, async (request) => openApi(here(request).base));
    for (const o of OPS) inner.route({ method: o.method, url: `${slug}/services/${o.path}`, handler: async (request, reply) => {
      const h = here(request); const ended = () => new HttpError(401, 'signed_out', 'This connection has ended. Sign in again.'); const b = await smart.bearer(h.agency, request.headers.authorization); if (!b || b.app.kind !== 'member' || !b.token.account_id || !b.token.member_id) throw ended();
      limitTries(request, `services:${b.token.id}`, 120); let status = 200; let view: View | null = null;
      try {
        if (!interfacesOn(h.agency) || !resolveExchange(h.agency.settings).member_apps) throw new HttpError(403, 'not_available', 'The agency does not offer this.'); if (!smart.servicesIn(b.token.scopes).includes(o.service)) throw refusedService();
        view = await viewOfConnection(h.agency.id, b.token.account_id, b.token.member_id, { ip: request.ip, lang: request.headers['x-language'] });
        const answer = await o.run(view, inputOf(o, { params: request.params, query: request.query, body: request.body }, String(request.headers['user-agent'] ?? '') || null)); reply.header('cache-control', 'no-store'); if (!o.file) return answer ?? { ok: true };
        const f = answer as File; return reply.type(f.mime).header('x-content-type-options', 'nosniff').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`).send(f.data);
      } catch (error) { status = error instanceof HttpError ? error.statusCode : error instanceof ZodError ? 400 : 500; throw error; }
      finally {
        if (view?.seen) await keepTally(h.agency.id, view.member.id, { key: view.account!.id, name: `${view.actorName} (${b.app.name})` }, view.seen);
        await fhir.logRequest(h.agency.id, { appId: b.app.id, memberId: b.token.member_id, action: status >= 400 ? o.method : o.method === 'GET' ? 'read' : 'change', resource: o.service, status, results: null }).catch(logFailure('Connected app request could not be logged'));
      }
    } });
  });

  // ----- Bulk export -----
  for (const [path, group] of [['$export', false], ['Patient/$export', false], ['Group/:id/$export', true]] as const) app.get(`${slug}/${path}`, async (request, reply) => { const c = await caller(request); const id = await startBulk(c, request.query as Record<string, unknown>, group ? (request.params as { id: string }).id : null, `${c.base}${request.url.replace(/^\/fhir\/[^/]+/, '')}`, String(request.headers.prefer ?? '')); return reply.code(202).header('content-location', `${c.base}/bulk/${id}`).type(FHIR_JSON).send(JSON.stringify(fhir.outcome('informational', 'The export was started.', 'information'))); });
  app.get(`${slug}/bulk/:id`, async (request, reply) => { const c = await caller(request); const r = await bulkStatus(c, (request.params as { id: string }).id); if (!r.done) return reply.code(202).header('x-progress', r.progress.replace(/[^\x20-\x7e]/g, '')).header('retry-after', '20').send(); return reply.header('expires', r.expires).header('cache-control', 'no-store').type('application/json').send(JSON.stringify(r.manifest)); });
  app.get(`${slug}/bulk/:id/:name`, async (request, reply) => { const c = await caller(request); const p = request.params as { id: string; name: string }; return reply.type('application/fhir+ndjson').header('cache-control', 'no-store').send(await bulkFile(c, p.id, p.name)); });
  app.delete(`${slug}/bulk/:id`, async (request, reply) => { await cancelBulk(await caller(request), (request.params as { id: string }).id); return reply.code(202).send(); });

  // ----- Reading -----
  app.get(`${slug}/Patient/:id/$everything`, async (request, reply) => { const c = await caller(request); return send(request, reply, c, await fhir.everything(c, (request.params as { id: string }).id), 'everything', 'Patient'); });
  app.get(`${slug}/Binary/:id`, async (request, reply) => { const c = await caller(request); const f = await fhir.binary(c, (request.params as { id: string }).id); await fhir.logRequest(c.agency.id, { appId: c.app.id, memberId: c.onlyMember, action: 'read', resource: 'Binary', status: 200, results: 1 }); return reply.type(f.mime).header('cache-control', 'no-store').send(f.data); });
  app.post(`${slug}/:type/_search`, async (request, reply) => { const c = await caller(request); const type = (request.params as { type: string }).type; const body = request.body && !Buffer.isBuffer(request.body) ? request.body as Record<string, unknown> : {}; return send(request, reply, c, await fhir.search(c, type, { ...(request.query as Record<string, unknown>), ...body }), 'search', type); });
  app.get(`${slug}/:type/:id`, async (request, reply) => { const c = await caller(request); const p = request.params as { type: string; id: string }; return send(request, reply, c, await fhir.readOne(c, p.type, p.id), 'read', p.type); });
  app.get(`${slug}/:type`, async (request, reply) => { const c = await caller(request); const type = (request.params as { type: string }).type; return send(request, reply, c, await fhir.search(c, type, request.query as Record<string, unknown>), 'search', type); });
}
