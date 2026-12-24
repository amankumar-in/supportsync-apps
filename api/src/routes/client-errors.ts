// Errors that happen in the browser, saved so a blank or broken screen is found without waiting for someone to
// report it. The route needs no sign-in (the sign-in page and the public pages can fail too), so it is small,
// limited per address, and stores no query string and nothing typed by a person.
import { maskValues } from '../lib/safe-log.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { across } from '../db/scope.js';
import { now } from '../lib/clock.js';
import { assertCan, requireMember } from '../lib/context.js';
import { HttpError, ifMissing } from '../lib/errors.js';
import { registerDdl } from '../platform/ddl.js';

registerDdl(`create table if not exists client_error (
  id bigserial primary key, at timestamptz not null, agency_id uuid, user_id text,
  kind text not null, message text not null, stack text, path text, release text, user_agent text)`);
registerDdl(`alter table client_error add column if not exists reference text`);
registerDdl(`create index if not exists client_error_at on client_error (at desc)`);

const KEEP_DAYS = 30;
const body = z.object({
  kind: z.enum(['render', 'script', 'promise', 'chunk']),
  message: z.string().max(500),
  stack: z.string().max(6000).optional(),
  path: z.string().max(300).optional(),
  release: z.string().max(60).optional(),
  /** The number the person was shown. */
  reference: z.string().regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/).optional(),
});

const hits = new Map<string, number[]>();
function limit(request: FastifyRequest, max: number, windowMs: number): void {
  const at = Date.now();
  const recent = (hits.get(request.ip) ?? []).filter((t) => at - t < windowMs);
  if (recent.length >= max) throw new HttpError(429, 'too_many_requests', 'Too many requests.');
  recent.push(at);
  hits.set(request.ip, recent);
  if (hits.size > 5000) hits.clear();
}

/** Only the path of a screen: an address's query string can carry a name or a search, and the last part of a public link opens something. */
const pathOnly = (value: string | undefined): string | null => (value ? value.split(/[?#]/)[0]!.replace(/\/(?![0-9a-f]{8}-[0-9a-f]{4}-)[\w-]{20,}/gi, '/:link').slice(0, 300) : null);

export async function saveClientError(input: z.infer<typeof body>, who: { agencyId: string | null; userId: string | null }, userAgent: string | null): Promise<void> {
  await query(
    `insert into client_error (at, agency_id, user_id, kind, message, stack, path, release, user_agent, reference) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [now(), who.agencyId, who.userId, input.kind, input.message, input.stack ?? null, pathOnly(input.path), input.release ?? null, userAgent?.slice(0, 300) ?? null, input.reference ?? null],
  );
  await query(`delete from client_error where at < $1::timestamptz - make_interval(days => $2)`, [now(), KEEP_DAYS]);
}

export async function clientErrors(agencyId: string, limitRows: number) {
  return query(
    `select id, at, kind, message, stack, path, release, user_agent, user_id from client_error where agency_id = $1 or agency_id is null order by at desc limit $2`,
    [agencyId, limitRows],
  );
}

export async function clientErrorRoutes(app: FastifyInstance) {
  app.post('/api/client-errors', async (request, reply) => {
    limit(request, 20, 60_000);
    const input = body.parse(request.body);
    const ctx = await requireMember(request).catch(ifMissing(null));
    const save = () => saveClientError(input, { agencyId: ctx?.agency.id ?? null, userId: ctx?.user.id ?? null }, String(request.headers['user-agent'] ?? '') || null);
    await (ctx ? save() : across('public', save)); // A page without a sign-in belongs to no agency yet.
    request.log.warn({ clientError: { kind: input.kind, message: maskValues(input.message), path: pathOnly(input.path), release: input.release } }, 'browser error');
    return reply.code(204).send();
  });
  app.get<{ Querystring: { limit?: string } }>('/api/client-errors', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.agency');
    return { errors: await clientErrors(ctx.agency.id, Math.min(Number(request.query.limit) || 100, 500)) };
  });
}
