// The agency's API: /api/v1/…  Another system calls with a key and gets records, jobs and events. Every answer names the version, the limits and a request number, errors have
// one form, and each call is counted. What the key may see is decided by the same engine as for a person (modules/developer).
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { inAgency } from '../db/scope.js';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { HttpError, logFailure } from '../lib/errors.js';
import '../modules/developer/actions.js';
import { offered } from '../modules/developer/catalog.js';
import { eventsFor, eventTypes } from '../modules/developer/feed.js';
import { extractFile, jobFor, jobResults, startExtract, startLoad, stopJob } from '../modules/developer/jobs.js';
import { callerFor, type Caller } from '../modules/developer/keys.js';
import { countCall, noteCall } from '../modules/developer/limits.js';
import { FILTER_WORDS, openapi, recordType } from '../modules/developer/openapi.js';
import { add, change, gone, list, one, typeFor } from '../modules/developer/records.js';
import '../modules/developer/tables.js';
import { startDeveloperJobs } from '../modules/developer/upkeep.js';
import { API_VERSION, CHANGES, LIMITS, POLICY, VERSIONS } from '../modules/developer/versions.js';

interface Call { id: string; from: number; caller?: Caller; records: number | null; code: string | null }
const calls = new WeakMap<FastifyRequest, Call>();
const moment = z.iso.datetime({ offset: true, error: 'Send a time such as 2026-12-22T18:04:11Z.' }).transform((v) => new Date(v)); const limit = z.coerce.number().int().min(1).max(LIMITS.page).default(50); const cursor = z.string().max(300).optional();
const commas = z.string().max(4000).optional().transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined)); const VALUES = z.record(z.string(), z.unknown());

/** Wrong keys from one address: after a few it has to wait, so that guessing does not keep the server busy. */
const wrong = new Map<string, { n: number; until: number }>(); const WRONG = 20;
const strikes = (ip: string): number => { const w = wrong.get(ip); return w && w.until > now().getTime() ? w.n : 0; };
function strike(ip: string): void { const at = now().getTime(); const w = wrong.get(ip); if (wrong.size > 10_000) for (const [k, v] of wrong) if (v.until <= at) wrong.delete(k); if (w && w.until > at) w.n += 1; else wrong.set(ip, { n: 1, until: at + 60_000 }); }

export async function developerRoutes(app: FastifyInstance) {
  app.setErrorHandler((error, request, reply) => {
    const call = calls.get(request); const known = error as Error & { statusCode?: number; code?: string; fields?: Array<{ path: string; message: string }> }; let status = known.statusCode ?? 500; let code = 'server_error'; let message = 'Something went wrong on our side. Send the request again.'; let fields: Array<{ path: string; message: string }> | undefined;
    if (error instanceof ZodError) { status = 400; code = 'invalid_input'; fields = error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })); message = fields.length === 1 ? `${fields[0]!.path ? `${fields[0]!.path}: ` : ''}${fields[0]!.message}` : `${fields.length} inputs are wrong.`; }
    else if (error instanceof HttpError) { code = known.code === 'bad_request' ? 'invalid_input' : known.code!; message = error.message; const inside = (request.body as { fields?: unknown } | null)?.fields; fields = known.fields?.map((f) => ({ path: inside && !f.path.includes('.') && f.path !== 'Idempotency-Key' ? `fields.${f.path}` : f.path, message: f.message })); }
    // An address with something that is not an ID in its place points at nothing.
    else if (known.code === '22P02') { status = 404; code = 'not_found'; message = 'This record was not found.'; } else if (status < 500) { code = status === 413 ? 'too_large' : 'invalid_input'; message = status === 413 ? 'The request is too large. Send a load in several jobs.' : known.message; }
    if (status >= 500) request.log.error(error); if (status >= 500 && env.NODE_ENV === 'test') console.error(error); if (call) call.code = code; if (status === 401) reply.header('www-authenticate', 'Bearer');
    return reply.code(status).send({ error: { code, message, ...(fields?.length ? { fields } : {}), request_id: call?.id ?? null } });
  });
  app.addHook('onRequest', async (request, reply) => { const id = randomUUID(); calls.set(request, { id, from: performance.now(), records: null, code: null }); void reply.header('x-request-id', id).header('x-api-version', API_VERSION).header('cache-control', 'no-store'); });
  app.addHook('preHandler', async (request, reply) => {
    const call = calls.get(request)!; if (strikes(request.ip) >= WRONG) { void reply.header('retry-after', '60'); throw new HttpError(429, 'too_many_calls', 'Too many calls with a wrong key from this address. Wait a minute.'); }
    try { call.caller = await callerFor(request.headers.authorization, request.ip, String(request.headers['user-agent'] ?? '').slice(0, 300)); } catch (e) { if (e instanceof HttpError && e.statusCode === 401) strike(request.ip); throw e; }
    const room = await countCall(call.caller.agency.id, call.caller.key.id); void reply.header('ratelimit-limit', String(room.limit)).header('ratelimit-remaining', String(room.left)).header('ratelimit-reset', String(room.seconds));
    if (room.over) { void reply.header('retry-after', String(room.seconds)); throw new HttpError(429, 'too_many_calls', room.over === 'key' ? `This key may call ${LIMITS.keyMinute} times a minute. Go on in ${room.seconds} seconds.` : `All keys of this agency together may call ${LIMITS.agencyMinute.toLocaleString('en-US')} times a minute. Go on in ${room.seconds} seconds.`); }
  });
  app.addHook('onResponse', async (request, reply) => {
    const call = calls.get(request); const c = call?.caller; if (!c) return; const type = (request.params as { type?: string } | null)?.type ?? null;
    await inAgency(c.agency.id, () => noteCall({ id: call.id, agencyId: c.agency.id, timezone: c.agency.timezone, keyId: c.key.id, method: request.method, path: (request.routeOptions.url ?? '').replace(`/api/${API_VERSION}`, '').replace(':type', type && /^[a-z0-9_]{1,80}$/.test(type) ? type : ':type').slice(0, 200), object: type?.slice(0, 80) ?? null, status: reply.statusCode, code: call.code, records: call.records, ms: Math.round(performance.now() - call.from) })).catch(logFailure('An API call could not be counted'));
  });
  const at = `/api/${API_VERSION}`; const caller = (r: FastifyRequest) => calls.get(r)!.caller!; const counted = <T>(r: FastifyRequest, n: number, body: T): T => { calls.get(r)!.records = n; return body; };
  const typed = (r: FastifyRequest) => (r.params as { type: string }).type; const idOf = (r: FastifyRequest) => (r.params as { id: string }).id;

  app.get(`${at}/me`, async (request) => { const { key, agency } = caller(request); const s = key.scopes; return { name: key.name, agency: { name: agency.name, time_zone: agency.timezone }, records: s.records, load: s.load, extract: s.extract, amounts: s.amounts, expires_on: key.expires_on, limits: { calls_per_minute: LIMITS.keyMinute, calls_per_minute_agency: LIMITS.agencyMinute, records_per_page: LIMITS.page, records_per_load: LIMITS.loadRows } }; });
  app.get(`${at}/record-types`, async (request) => { const c = caller(request); const all = await offered(c.agency); return { data: Object.entries(c.key.scopes.records).flatMap(([k, access]) => { const x = all.get(k); return x ? [{ record_type: k, label: x.object.label, plural: x.object.plural, access, write: x.write, why_read_only: x.why }] : []; }) }; });
  app.get(`${at}/record-types/:type`, async (request) => { const c = caller(request); return recordType(c.ctx, await typeFor(c, typed(request)), c.key.scopes.records[typed(request)]!); });
  app.get(`${at}/openapi.json`, async (request) => { const c = caller(request); return openapi(c.ctx, await offered(c.agency), Object.keys(c.key.scopes.records)); });
  app.get(`${at}/changelog`, async () => ({ versions: VERSIONS, changes: CHANGES, policy: POLICY }));

  // ----- Records -----
  app.get(`${at}/records/:type`, async (request) => {
    const q = z.object({ limit, cursor, updated_since: moment.optional(), fields: commas }).strict().parse(request.query); const r = await list(caller(request), typed(request), q); return counted(request, r.data.length, r);
  });
  app.post(`${at}/records/:type/search`, async (request) => {
    const b = z.object({ q: z.string().trim().max(200).optional(), filters: z.array(z.object({ field: z.string().max(200), op: z.enum(FILTER_WORDS), value: z.unknown().optional() })).max(30).optional(), match: z.enum(['and', 'or']).optional(), updated_since: moment.optional(), fields: z.array(z.string().max(200)).max(500).optional(), limit, cursor }).strict().parse(request.body ?? {});
    const r = await list(caller(request), typed(request), b); return counted(request, r.data.length, r);
  });
  app.get(`${at}/records/:type/deleted`, async (request) => { const q = z.object({ since: moment, limit, cursor }).strict().parse(request.query); const r = await gone(caller(request), typed(request), q.since, q.cursor, q.limit); return counted(request, r.data.length, r); });
  app.get(`${at}/records/:type/:id`, async (request) => counted(request, 1, await one(caller(request), typed(request), idOf(request))));
  app.post(`${at}/records/:type`, async (request, reply) => {
    const b = z.object({ fields: VALUES }).strict().parse(request.body ?? {}); const once = request.headers['idempotency-key']; const r = await add(caller(request), typed(request), b.fields, once === undefined ? undefined : String(once));
    return reply.code(r.repeated ? 200 : 201).send(counted(request, 1, r.record));
  });
  app.patch(`${at}/records/:type/:id`, async (request) => { const b = z.object({ fields: VALUES, version: z.string().max(60).optional() }).strict().parse(request.body ?? {}); return counted(request, 1, await change(caller(request), typed(request), idOf(request), b.fields, b.version)); });

  // ----- Jobs -----
  app.post(`${at}/jobs/load`, async (request, reply) => { const b = z.object({ record_type: z.string().max(80), mode: z.enum(['create', 'upsert']).default('create'), match_field: z.string().max(80).nullish(), records: z.array(VALUES).min(1) }).strict().parse(request.body ?? {}); return reply.code(202).send(counted(request, b.records.length, await startLoad(caller(request), b))); });
  app.post(`${at}/jobs/extract`, async (request, reply) => { const b = z.object({ record_types: z.array(z.string().max(80)).max(500).optional(), updated_since: z.iso.datetime({ offset: true }).nullish(), reason: z.string().trim().min(5).max(500) }).strict().parse(request.body ?? {}); return reply.code(202).send(await startExtract(caller(request), b)); });
  app.get(`${at}/jobs/:id`, async (request) => jobFor(caller(request), idOf(request)));
  app.get(`${at}/jobs/:id/results`, async (request) => { const q = z.object({ limit: z.coerce.number().int().min(1).max(1000).default(200), cursor: z.string().regex(/^\d{1,6}$/).optional() }).strict().parse(request.query); const r = await jobResults(caller(request), idOf(request), Number(q.cursor ?? 0), q.limit); return counted(request, r.data.length, r); });
  app.get(`${at}/jobs/:id/files/:name`, async (request, reply: FastifyReply) => { const p = request.params as { id: string; name: string }; return reply.type('application/x-ndjson').send(await extractFile(caller(request), p.id, p.name)); });
  app.post(`${at}/jobs/:id/stop`, async (request) => stopJob(caller(request), idOf(request)));

  // ----- Events -----
  app.get(`${at}/events`, async (request) => { const q = z.object({ since: moment.optional(), event: commas, limit, cursor }).strict().parse(request.query); const r = await eventsFor(caller(request), { since: q.since, events: q.event, cursor: q.cursor, limit: q.limit }); return counted(request, r.data.length, r); });
  app.get(`${at}/event-types`, async (request) => { const c = caller(request); return { data: await eventTypes(c.agency, Object.keys(c.key.scopes.records)) }; });
  app.route({ method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], url: `${at}/*`, handler: async () => { throw new HttpError(404, 'unknown_address', 'There is nothing at this address. GET /openapi.json lists every one.'); } });

  if (env.NODE_ENV !== 'test' && !env.DISABLE_JOBS) app.addHook('onReady', async () => { startDeveloperJobs(app.log); });
}
