import { registerPrintMarks } from './platform/print-marks.js';
import { onlyAsking } from './lib/ask-first.js';
import { ScheduleConflict, scheduleConflictBody } from './modules/scheduling/actions.js';
import { registerDoor } from './modules/crisis/door.js';
import { freshSpanish, spanishHeader } from './modules/languages/review.js';
import { keepSeen } from './modules/portal/service.js';
import { withOwnWords } from './lib/nouns.js';
import { knownWords } from './platform/engine.js';
import { leaving } from './lib/leaving.js';
import { newReference, noteServerError, watchTraffic } from './modules/platform-console/health.js';
import { refuseWhileReadOnly } from './modules/platform-console/read-only.js';
import { closedNow } from './modules/platform-console/service.js';
import { hideRestricted, mayHoldCodes } from './modules/billing/restricted.js';
import { hideProgramIds, seesCodes } from './platform/program-name.js';
import { CARRIES_AMOUNTS, hideRates, mayHoldRates } from './modules/billing/rates-hidden.js';
import { supportAnswers } from './modules/platform-console/support-access.js';
import { registerPens } from './modules/clinical/pen.js';
import { errorIn as sentenceIn, spanishFor, wantsSpanish } from './lib/spanish.js';
import { PERSON_HEADER, refuseOtherPerson, registerTabPerson, TAB_HEADER } from './lib/tab-person.js';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import { fromNodeHeaders } from 'better-auth/node';
import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import './lib/zod-messages.js';
import './objects/index.js';
import { checkSession } from './auth/sessions.js';
import { auth } from './auth/auth.js';
import { ssoRoutes } from './auth/sso.js';
import { query, tookTooLong } from './db/client.js';
import { across, enterWay, requestScope, runScope, type Scope, type Way } from './db/scope.js';
import { env } from './env.js';
import { now } from './lib/clock.js';
import { askedAt, MEMBER_ROUTES } from './lib/own-addresses.js';
import { dropForeignCookie } from './lib/same-site.js';
import { freshOwnAddresses } from './modules/messaging/own-domain.js';
import { AGENCY_HEADER, requireMember } from './lib/context.js';
import { forbidden, HttpError, logFailure, unauthenticated } from './lib/errors.js';
import { platformRoutes } from './platform/routes.js';
import { SITE_ORIGINS } from './lib/learning-origin.js';
import { learningRoutes } from './modules/learning/http.js';
import { validateRegistry } from './platform/registry.js';
import { moduleRoutes } from './routes/index.js';
import { noteRefusal, registerAuditOfRequests } from './platform/audit-requests.js';
import { registerRequestKeys } from './platform/request-keys.js';
import { registerHandover } from './modules/documents/handover.js';

/** Addresses that work without a staff sign-in. Each finds its agency by a token or a name in the address and goes on inside it. */
const OPEN: Array<[start: string, way: Way]> = [['/api/public/', 'public'], ['/fhir/', 'connected-app'], ['/api/v1/', 'connected-app'], ['/api/messaging/webhooks/', 'public'], ['/api/messaging/unsubscribe/', 'public'], ['/api/status', 'public'], ['/api/portal/face', 'public'], ['/api/portal/recovery/', 'sign-in'], ['/api/auth/', 'sign-in'], ['/api/invitations/', 'sign-in'],
  // The pictures of a video visit's waiting room and backgrounds, shown to a guest who has only the link; the agency's own speech service, with its shared secret; and an error in a page before sign-in.
  ['/api/visits/media/', 'public'], ['/api/speech/worker/', 'public'], ['/api/client-errors', 'public']];
const openWay = (url: string): Way | null => OPEN.find(([start]) => url.startsWith(start))?.[1] ?? null;

/** The headers our own pages send. They stand on another address than the server, so the browser asks first whether each is allowed; one that is missing here stops the whole request. */
export const OWN_HEADERS = ['Content-Type', 'Authorization', AGENCY_HEADER, 'x-request-key', 'x-device-time', 'x-language', 'x-activity-at', 'x-window', 'x-restricted-open', 'x-medication-reason', 'x-portal-account', 'x-portal-member', 'x-share-view',
  'x-form-proof', 'x-partner-session', 'x-pay-check', 'x-remember-device', 'x-request-reference', 'x-visit-ticket', TAB_HEADER];
/** What the sign-in, the recovery and the sign-out use. Everything else under /api/auth is about an account that is open. */
const OPEN_AUTH = /^\/api\/auth\/(sign-(in|out)|get-session$|passkey\/(generate-authenticate-options|verify-authentication)$|two-factor\/(verify-|send-otp)|request-password-reset|reset-password|sso\/|ok$|error)/;

export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  validateRegistry();
  // Loading every route from source takes longer than the usual ten seconds on a computer that has not done it before.
  // A signed link carries what it is about (an unsubscribe link holds the email address), so a part of an address can be long.
  const app = Fastify({ routerOptions: { maxParamLength: 600 }, trustProxy: true, logController: new LogController({ disableRequestLogging: true }), bodyLimit: 20 * 1024 * 1024, pluginTimeout: 60_000, ...options });

  // One line for each request, with the number that every line of the request carries. Who asked and for which agency stand there as IDs once they are known (lib/safe-log.ts, nameInLog).
  app.addHook('onResponse', (request, reply, done) => { if (request.url !== '/health') request.log.info({ req: request, status: reply.statusCode, ms: Math.round(reply.elapsedTime) }, 'request'); done(); });
  // Fastify's own answer writes the whole address into the log.
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ code: 'not_found', message: sentenceIn(request.headers, 'This page was not found.') }));

  // An agency's own address opens its member website only; work of staff and the console answer at ours.
  app.addHook('onRequest', async (request, reply) => { await freshOwnAddresses(); if (askedAt(request.headers) && !MEMBER_ROUTES.test(request.url)) return reply.code(404).send({ code: 'not_found', message: 'Not found.' }); });
  app.addHook('onRequest', async (request) => { dropForeignCookie(request); });
  // Before anything else: a request reaches no agency until its person, link or address is recognized (db/scope.ts).
  const scopes = new WeakMap<object, Scope>();
  app.addHook('onRequest', (request, _reply, done) => { const scope = requestScope(openWay(request.url)); scopes.set(request, scope); runScope(scope, done); });
  // Reading the body of a request happens on the connection, which knows nothing of the request, so its scope is taken up again.
  app.addHook('preValidation', (request, _reply, done) => runScope(scopes.get(request)!, done));

  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    if (!body) return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new HttpError(400, 'invalid_json', 'The request body is not valid JSON.'), undefined);
    }
  });

  await app.register(helmet, { crossOriginResourcePolicy: { policy: 'same-site' } });
  // Connected apps call the FHIR service from their own sites with a token, never with a cookie, so any site may ask there.
  await app.register(cors, {
    delegator: (request, done) => done(null, (request.url ?? '').startsWith('/fhir/')
      ? { origin: '*', credentials: false, methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Prefer'], maxAge: 86400 }
      // The agency's API is called with a key, never with a cookie. From a browser only our own explorer calls it: a key does not belong in a web page.
      : (request.url ?? '').startsWith('/api/v1/') ? { origin: env.WEB_ORIGINS, credentials: false, methods: ['GET', 'POST', 'PATCH', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'], exposedHeaders: ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After', 'X-Request-Id', 'X-API-Version'], maxAge: 86400 }
      : { origin: (request.url ?? '').startsWith('/api/learning/') ? [...env.WEB_ORIGINS, ...SITE_ORIGINS] : env.WEB_ORIGINS, credentials: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'], allowedHeaders: OWN_HEADERS, exposedHeaders: ['Content-Disposition', 'x-unchanged', 'x-document-access', 'x-conversation', 'x-file-sha256', 'x-thumbnail-wanted', 'x-spanish', 'x-support-now', 'x-support-line', PERSON_HEADER], maxAge: 86400 }),
  });
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 10 } });
  // The live room of a video visit. Messages are small: they only help two devices find each other.
  await app.register(websocket, { options: { maxPayload: 512 * 1024 } });

  watchTraffic(app); registerPrintMarks(app); registerAuditOfRequests(app, (request) => scopes.get(request));
  app.setErrorHandler((error, request, reply) => {
    const errorIn = (headers: Record<string, unknown>, sentence: string) => withOwnWords(knownWords(request.ownAgency), sentenceIn(headers, sentence), true);
    // A calendar entry saved from anywhere (the calendar, the general record save, the API) answers with its warnings.
    if (error instanceof ScheduleConflict) return reply.code(409).send({ ...scheduleConflictBody(error), message: `${error.warnings.map((w) => w.message).join(' ')} To give a reason and save anyway, save it from the calendar.` });
    if (error instanceof HttpError) {
      void noteRefusal(request, error).catch(logFailure('A refusal could not be written to the audit trail'));
      const fields = (error as HttpError & { fields?: unknown }).fields;
      const details = (error as HttpError & { details?: unknown }).details;
      return reply.code(error.statusCode).send({ code: error.code, message: errorIn(request.headers, error.message), ...(fields ? { fields } : {}), ...(details ? { details } : {}) });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        code: 'invalid_input',
        message: errorIn(request.headers, error.issues.length === 1 ? error.issues[0]!.message : 'Some fields need attention: ' + error.issues.map((i) => i.message).join(' ')),
        fields: error.issues.map((i) => ({ path: i.path.join('.'), message: errorIn(request.headers, i.message) })),
      });
    }
    // An address with something that is not an id in the place of one points at nothing (Postgres 22P02 for a uuid).
    if ((error as { code?: string }).code === '22P02' && /type uuid/.test((error as Error).message)) return reply.code(404).send({ code: 'not_found', message: errorIn(request.headers, 'This record was not found.') });
    // A day that no calendar has, such as February 30, that got as far as the database (Postgres 22008 and 22007): the person's mistake, not the server's.
    if (['22008', '22007'].includes((error as { code?: string }).code ?? '')) return reply.code(400).send({ code: 'invalid_input', message: errorIn(request.headers, 'That is not a real date. Check the day and the month.') });
    // The database stopped a question at its time limit. The person hears that, and the page does not ask again by itself (web main.tsx).
    if (tookTooLong(error)) { request.log.error({ err: error }, 'stopped at the time limit'); return reply.code(503).header('retry-after', '30').send({ code: 'took_too_long', message: errorIn(request.headers, 'This took too long and was stopped. Try again in a moment, or narrow what you asked for.') }); }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode && statusCode < 500) return reply.code(statusCode).send({ code: 'bad_request', message: errorIn(request.headers, (error as Error).message) });
    // The person sees a number that support can look up (console, System health). It names nobody.
    const reference = newReference(); request.log.error({ err: error, reference }); if (!onlyAsking()) void noteServerError(request, error, reference).catch(logFailure('A server error could not be noted'));
    if (env.NODE_ENV === 'test') console.error(error);
    return reply.code(500).send({ code: 'server_error', message: errorIn(request.headers, 'Something went wrong. Please try again.'), reference });
  });

  // A sentence sent back with a finished step is answered in the page's language too.
  app.addHook('preSerialization', async (request, _reply, payload) => {
    const sentence = (payload as { message?: unknown } | null)?.message;
    return wantsSpanish(request.headers) && (payload as { ok?: unknown }).ok === true && typeof sentence === 'string' ? { ...(payload as object), message: spanishFor(sentence) ?? sentence } : payload;
  });

  // A maintenance that closes the app: the console, the status page and what other systems deliver stay open.
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || /^\/api\/(console|status|auth|messaging\/webhooks)\b/.test(request.url)) return; const m = await closedNow().catch(() => null); if (!m) return;
    return reply.header('retry-after', String(Math.max(30, Math.ceil((new Date(m.ends_at).getTime() - now().getTime()) / 1000)))).code(503).send({ code: 'maintenance', message: 'SupportSync is closed for maintenance.', until: m.ends_at });
  });
  // Read-only mode for everybody: nothing is saved, whatever way it comes. One agency's own is asked where the agency is known (lib/context.ts, portal/service.ts).
  app.addHook('preHandler', async (request) => { await refuseWhileReadOnly(request, null); });
  // The same change sent twice is made once. A kept answer is read again only by a sign-in that is still open.
  registerRequestKeys(app, async (request) => {
    const found = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }); if (!found) { if (openWay(request.url)) return; throw new HttpError(401, 'unauthenticated', 'Sign in to continue.'); } refuseOtherPerson(request, found.user.id);
    const v = await across('sign-in', () => checkSession({ ...found.session, userId: found.user.id }, request.headers['x-activity-at'])); // A page without a sign-in (a booking page, a form) is not behind the staff member's locked screen in the same browser.
    if (!v.ok) { if (openWay(request.url)) return; throw new HttpError(v.code === 'session_locked' ? 423 : 401, v.code, v.message); }
    enterWay('sign-in');
  });

  // Diagnosis codes of a restricted record leave a charge or claim only for people who may read them.
  app.addHook('preSerialization', async (request, reply, payload) => {
    if (!payload || typeof payload !== 'object' || reply.statusCode >= 400 || !mayHoldCodes(request.url)) return payload;
    return hideRestricted(() => requireMember(request), request.url, payload);
  });
  // Where a program reads "Restricted" beside a member, its ID does not leave either. Members read their own records on the member website, and Operators see no members.
  app.addHook('preSerialization', async (request, reply, payload) => (!payload || typeof payload !== 'object' || reply.statusCode >= 400 || !/^\/api\/(?!portal\b|public\b|console\b|v1\b)/.test(request.url) ? payload : hideProgramIds(payload, async () => seesCodes(await requireMember(request)))));
  // Rates, expected and paid amounts leave billing's answers for people without "Rates: view".
  app.addHook('preSerialization', async (request, reply, payload) => (!payload || typeof payload !== 'object' || reply.statusCode >= 400 || !mayHoldRates(request.url) ? payload : hideRates(() => requireMember(request), payload)));
  app.addHook('preHandler', async (request) => { if (CARRIES_AMOUNTS.test(request.url) && !(await requireMember(request)).can('rate.view')) throw forbidden('Your role can’t view rates and amounts, so you can’t see billed amounts.'); });

  // The host asks here whether this server may take traffic: the database answers and files can be written.
  app.get('/health', async (_request, reply) => {
    if (leaving()) return reply.code(503).send({ status: 'leaving' });
    await across('start-up', () => query('select 1')); const { access, mkdir, constants } = await import('node:fs/promises'); await mkdir(env.UPLOAD_DIR, { recursive: true }); await access(env.UPLOAD_DIR, constants.W_OK);
    return { status: 'ok' };
  });

  ssoRoutes(app);
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    async handler(request, reply) {
      // Accounts are created by invitation only (see routes/setup.ts), never by open sign-up.
      if (request.url.startsWith('/api/auth/sign-up')) return reply.code(404).send({ code: 'not_found', message: 'Not found.' });
      const url = new URL(request.url, env.BETTER_AUTH_URL);
      // Behind a locked screen, or after the time of a sign-in, nothing about the account can be read or changed here either.
      if (!OPEN_AUTH.test(url.pathname)) { const found = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }); if (found) { try { refuseOtherPerson(request, found.user.id); } catch (e) { const refused = e as HttpError; return reply.code(409).send({ code: refused.code, message: refused.message }); } } const v = found ? await across('sign-in', () => checkSession({ ...found.session, userId: found.user.id }, undefined, request.headers['user-agent'])) : null; if (v && !v.ok) return reply.code(v.code === 'session_locked' ? 423 : 401).send({ code: v.code, message: v.message }); }
      const response = await auth.handler(
        new Request(url, {
          method: request.method,
          headers: fromNodeHeaders(request.headers),
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        }),
      );
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() !== 'set-cookie') reply.header(key, value);
      });
      // The sign-in ends with the browser: its cookie never outlives the window (PLAT-108).
      const cookies = response.headers.getSetCookie().map((c) => (/session_(token|data)=[^;]/.test(c) ? c.replace(/;\s*(Max-Age=[1-9]\d*|Expires=[^;]+)/gi, '') : c));
      if (cookies.length) reply.header('set-cookie', cookies);
      return reply.send(response.body ? await response.text() : null);
    },
  });

  // No answer with somebody's data is kept by the browser, so Back shows nothing after sign-out. What may be kept says so itself.
  // What the member website showed or refused in this answer, with the reasons (PORT-057).
  app.addHook('onSend', async (request) => { await keepSeen(request); });
  app.addHook('onSend', async (request, reply) => { if (request.url.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store'); });
  // What a member or visitor writes is checked for danger before the answer leaves (crisis/door.ts).
  registerDoor(app, (request) => scopes.get(request));
  // A page of members is in Spanish only as far as somebody approved it (languages/review.ts).
  app.addHook('onRequest', async () => { await freshSpanish(); });
  app.addHook('onSend', async (request, reply) => { if (/^\/api\/(portal|public|visits|status)\b/.test(request.url)) reply.header('x-spanish', spanishHeader(scopes.get(request)?.agency)); });
  // A route that forgot to ask who is there hands nothing out (PLAT-030): without a recognized person, link or agency the answer is a refusal. Addresses without a sign-in stand in OPEN.
  app.addHook('onSend', async function refuseUnrecognized(request, reply) {
    // A browser on another address asks first whether it may send the request. That question carries no sign-in, and its answer holds headers only.
    if (request.method === 'OPTIONS') return; const scope = scopes.get(request);
    if (reply.statusCode < 400 && request.url.startsWith('/api/') && !openWay(request.url) && !request.staff && !scope?.agency && !scope?.way) { reply.code(401); throw unauthenticated(); }
  });
  // On the app itself, before any route: a hook inside one group of routes does not cover the others.
  registerTabPerson(app);
  supportAnswers(app);
  registerPens(app);
  // A staff sign-in handed to a signer reaches nothing else until it is unlocked.
  registerHandover(app);
  await app.register(moduleRoutes);
  await app.register(platformRoutes);
  await app.register(learningRoutes);
  return app;
}
