import { ZodError } from 'zod';
import { env } from '../env.js';
import { dayIn } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import { HttpError } from '../lib/errors.js';
import { bulkFile, bulkStatus, cancelBulk, startBulk } from '../modules/export/bulk-fhir.js';
import * as fhir from '../modules/health-exchange/fhir-api.js';
import { acknowledge, looksLikeHl7, readHl7 } from '../modules/health-exchange/hl7.js';
import { decode, receiveRecord, zonedFor } from '../modules/health-exchange/receive.js';
import * as smart from '../modules/health-exchange/smart.js';
import { agencyBySlug, fhirBase } from './health-exchange.js';
const FHIR_JSON = 'application/fhir+json; charset=utf-8';
const found = new WeakMap();
export async function fhirRoutes(app) {
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_r, body, done) => { const out = {}; for (const [k, v] of new URLSearchParams(body))
        out[k] = k in out ? [out[k], v].flat() : v; done(null, out); });
    app.addContentTypeParser('*', { parseAs: 'buffer' }, (_r, body, done) => done(null, body));
    app.setErrorHandler((error, request, reply) => {
        reply.header('cache-control', 'no-store');
        const e = error;
        if (error instanceof smart.OAuthError) {
            if (error.status === 401)
                reply.header('www-authenticate', 'Basic realm="fhir"');
            return reply.code(error.status).send({ error: error.code, error_description: error.message });
        }
        const status = error instanceof fhir.FhirError ? error.status : error instanceof HttpError ? error.statusCode : error instanceof ZodError ? 400 : e.statusCode && e.statusCode < 500 ? e.statusCode : 500;
        if (status >= 500)
            request.log.error(error);
        if (status === 401)
            reply.header('www-authenticate', 'Bearer');
        const f = found.get(request);
        if (f?.caller)
            void fhir.logRequest(f.agency.id, { appId: f.caller.app.id, memberId: null, action: request.method, resource: null, status, results: null }).catch(() => undefined);
        return reply.code(status).type(FHIR_JSON).send(JSON.stringify(fhir.outcome(error instanceof fhir.FhirError ? error.code : status === 404 ? 'not-found' : status === 403 ? 'forbidden' : status >= 500 ? 'exception' : 'invalid', status >= 500 ? 'Something went wrong. Please try again.' : e.message)));
    });
    app.addHook('preHandler', async (request) => { const slug = request.params.slug; if (slug) {
        const agency = await agencyBySlug(slug);
        found.set(request, { agency, base: fhirBase(agency.slug) });
    } });
    const here = (request) => found.get(request);
    const caller = async (request) => { const h = here(request); const b = await smart.bearer(h.agency, request.headers.authorization); if (!b)
        throw new fhir.FhirError(401, 'login', 'Sign in to continue.'); return (h.caller = await fhir.callerOf(h.agency, h.base, b)); };
    const send = async (request, reply, c, body, action, resource) => { const rows = body.resourceType === 'Bundle' ? Number(body.total ?? 0) : 1; const member = c.onlyMember ?? (/Patient\/([0-9a-f-]{36})/.exec(JSON.stringify(body.entry?.[0] ?? body))?.[1] ?? null); await fhir.logRequest(c.agency.id, { appId: c.app.id, memberId: member, action, resource, status: 200, results: rows }); return reply.type(FHIR_JSON).header('cache-control', 'no-store').send(JSON.stringify(body)); };
    const slug = '/fhir/:slug';
    app.get(`${slug}/metadata`, async (request, reply) => { const h = here(request); return reply.type(FHIR_JSON).send(JSON.stringify(fhir.capability(h.agency, h.base))); });
    app.get(`${slug}/.well-known/smart-configuration`, async (request) => fhir.smartConfiguration(here(request).base));
    // ----- Sign-in -----
    app.get(`${slug}/auth/authorize`, async (request, reply) => { const h = here(request); const r = await smart.startSignIn(h.agency, h.base, request.query); return reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer').redirect('redirect' in r ? r.redirect : `${env.WEB_ORIGINS[0] ?? ''}/connect/${r.grantId}`); });
    const call = (request) => {
        const m = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(String(request.headers.authorization ?? ''));
        let basic = null;
        if (m) {
            const text = Buffer.from(m[1], 'base64').toString();
            const at = text.indexOf(':');
            if (at > 0)
                try {
                    basic = { id: decodeURIComponent(text.slice(0, at)), secret: decodeURIComponent(text.slice(at + 1)) };
                }
                catch {
                    basic = null;
                }
        }
        const body = request.body;
        if (!body || Buffer.isBuffer(body) || typeof body !== 'object')
            throw new smart.OAuthError('invalid_request', 'Send the request as a form.');
        return { body: body, basic, tokenUrl: `${here(request).base}/auth/token` };
    };
    app.post(`${slug}/auth/token`, async (request, reply) => { reply.header('cache-control', 'no-store').header('pragma', 'no-cache'); return smart.issueToken(here(request).agency, call(request)); });
    app.post(`${slug}/auth/revoke`, async (request) => { await smart.revokeToken(here(request).agency, call(request)); return {}; });
    app.post(`${slug}/auth/introspect`, async (request, reply) => { reply.header('cache-control', 'no-store'); return smart.introspect(here(request).agency, call(request)); });
    // ----- Records a partner's system hands in: a C-CDA or CCR document, a FHIR bundle or HL7 messages -----
    app.post(`${slug}/records`, { bodyLimit: 20 * 1024 * 1024 }, async (request, reply) => {
        const c = await caller(request);
        if (c.app.kind !== 'system' || !c.app.may_send)
            throw new fhir.FhirError(403, 'forbidden', 'This connection may not send records.');
        const data = request.body;
        if (!Buffer.isBuffer(data) || !data.length)
            throw new fhir.FhirError(400, 'required', 'Send the record as the body of the request.');
        const text = decode(data);
        const hl7 = looksLikeHl7(text);
        const messages = (() => { try {
            return hl7 ? readHl7(text, zonedFor(c.agency.timezone)) : [];
        }
        catch {
            return [];
        } })();
        try {
            const done = await receiveRecord(c.ctx, { data, fileName: `${c.app.name} ${dayIn(c.agency.timezone, now())}`, connection: { id: c.app.id, name: c.app.name } });
            await fhir.logRequest(c.agency.id, { appId: c.app.id, memberId: null, action: 'receive', resource: hl7 ? 'HL7' : 'Document', status: 200, results: done.records.length });
            if (hl7)
                return reply.type('application/hl7-v2').send(messages.map((m) => acknowledge(m, now(), null)).join(''));
            return reply.code(201).type(FHIR_JSON).send(JSON.stringify(fhir.outcome('informational', done.repeated ? `Already received as ${done.records[0].number}.` : `Received as ${done.records.map((r) => r.number).join(', ')}.`, 'information')));
        }
        catch (error) {
            if (!hl7)
                throw error;
            const known = error instanceof HttpError;
            if (!known)
                request.log.error(error);
            return reply.type('application/hl7-v2').send(acknowledge(messages[0] ?? null, now(), known ? error.message : 'The message could not be saved. Send it again.'));
        }
    });
    // ----- Bulk export -----
    for (const [path, group] of [['$export', false], ['Patient/$export', false], ['Group/:id/$export', true]])
        app.get(`${slug}/${path}`, async (request, reply) => { const c = await caller(request); const id = await startBulk(c, request.query, group ? request.params.id : null, `${c.base}${request.url.replace(/^\/fhir\/[^/]+/, '')}`, String(request.headers.prefer ?? '')); return reply.code(202).header('content-location', `${c.base}/bulk/${id}`).type(FHIR_JSON).send(JSON.stringify(fhir.outcome('informational', 'The export was started.', 'information'))); });
    app.get(`${slug}/bulk/:id`, async (request, reply) => { const c = await caller(request); const r = await bulkStatus(c, request.params.id); if (!r.done)
        return reply.code(202).header('x-progress', r.progress.replace(/[^\x20-\x7e]/g, '')).header('retry-after', '20').send(); return reply.header('expires', r.expires).header('cache-control', 'no-store').type('application/json').send(JSON.stringify(r.manifest)); });
    app.get(`${slug}/bulk/:id/:name`, async (request, reply) => { const c = await caller(request); const p = request.params; return reply.type('application/fhir+ndjson').header('cache-control', 'no-store').send(await bulkFile(c, p.id, p.name)); });
    app.delete(`${slug}/bulk/:id`, async (request, reply) => { await cancelBulk(await caller(request), request.params.id); return reply.code(202).send(); });
    // ----- Reading -----
    app.get(`${slug}/Patient/:id/$everything`, async (request, reply) => { const c = await caller(request); return send(request, reply, c, await fhir.everything(c, request.params.id), 'everything', 'Patient'); });
    app.get(`${slug}/Binary/:id`, async (request, reply) => { const c = await caller(request); const f = await fhir.binary(c, request.params.id); await fhir.logRequest(c.agency.id, { appId: c.app.id, memberId: c.onlyMember, action: 'read', resource: 'Binary', status: 200, results: 1 }); return reply.type(f.mime).header('cache-control', 'no-store').send(f.data); });
    app.post(`${slug}/:type/_search`, async (request, reply) => { const c = await caller(request); const type = request.params.type; const body = request.body && !Buffer.isBuffer(request.body) ? request.body : {}; return send(request, reply, c, await fhir.search(c, type, { ...request.query, ...body }), 'search', type); });
    app.get(`${slug}/:type/:id`, async (request, reply) => { const c = await caller(request); const p = request.params; return send(request, reply, c, await fhir.readOne(c, p.type, p.id), 'read', p.type); });
    app.get(`${slug}/:type`, async (request, reply) => { const c = await caller(request); const type = request.params.type; return send(request, reply, c, await fhir.search(c, type, request.query), 'search', type); });
}
