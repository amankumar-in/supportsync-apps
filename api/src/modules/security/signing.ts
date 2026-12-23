// Who signs is checked at the moment of signing: the person enters their password or signing PIN again (CLIN-067, CLIN-072). The server asks for it,
// so no screen can forget to. Precedent: electronic signature in Epic and TherapyNotes. An agency may accept one check for a short while.
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { auth } from '../../auth/auth.js';
import { policyOf } from '../../auth/policy.js';
import { query, queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { requireMember, type Ctx } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { wrongEntries } from './signals.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists signing_pin (user_id text primary key, hash text not null, updated_at timestamptz not null)`,
  `create table if not exists signing_try (user_id text primary key, failed int not null default 0, locked_until timestamptz)`,
  `create table if not exists signing_ok (user_id text not null, session_id text not null, at timestamptz not null, primary key (user_id, session_id))`,
);

/** Every route that puts a staff member's signature on a record. */
export const SIGNING_ROUTES = new Set(['/api/clinical/notes/:id/sign', '/api/clinical/notes/:id/cosign', '/api/clinical/group-sessions/:id/sign-notes', '/api/clinical/responses/:id/sign', '/api/clinical/supervision-sessions/:id/sign', '/api/clinical/care-plans/:id/submit', '/api/clinical/care-plans/:id/review', '/api/clinical/review-queue/:id/decide', '/api/clinical/notes/:id/amend', '/api/rx/prescriptions/:id/approve', '/api/workforce/supervision/hours/decide', '/api/workforce/supervision/hours/:id/correct']);
/** Downloads that name the people behind a sensitive matter. The password is asked for here whatever the agency chose for signatures. */
export const RELEASE_ROUTES = new Set(['/api/compliance/privacy/:id/affected/report', '/api/compliance/privacy/:id/evidence/:row', '/api/compliance/reports/grievance-log']);
/** Steps of a compliance item that need the password every time, whatever the agency chose for signatures. */
export const GUARDED_STEPS = new Set(['legal_hold:release', 'retention_rule:approve', 'retention_rule:change', 'retention_rule:term', 'retention_rule:remove_term']);
const guarded = (request: FastifyRequest) => { const p = request.params as { object?: string; step?: string }; return request.routeOptions.url === '/api/compliance/case/:object/:id/:step' && GUARDED_STEPS.has(`${p.object}:${p.step}`); };
/** Deleting a draft asks who is there too (CLIN-081). */
const checked = (request: FastifyRequest) => { const url = request.routeOptions.url ?? ''; return SIGNING_ROUTES.has(url) || RELEASE_ROUTES.has(url) || guarded(request) || (url === '/api/actions/:name' && (request.params as { name?: string }).name === 'delete_draft_note'); };
const TRIES = 5; const LOCK_MINUTES = 15; /** How long a check waits for its signature when each signature is checked. */ const ONE_SIGNATURE_MINUTES = 2;

const sessionOf = async (request: FastifyRequest) => (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))?.session.id ?? null;
const passwordOf = async (userId: string) => (await queryAs<{ password: string | null }>('sign-in', `select password from account where user_id = $1 and password is not null limit 1`, [userId]))[0]?.password ?? null;

/** Compares what was typed with the password or the PIN. Wrong entries are counted; too many lock signing, not the account. */
export async function checkIdentity(ctx: Ctx, secret: string, sessionId: string, allowPin = true): Promise<void> {
  // The try is counted before the answer is known, in one step: many guesses sent at the same moment are many tries.
  const [t] = await queryAs<{ failed: number; locked_until: Date | null }>('sign-in', 
    `insert into signing_try as s (user_id, failed) values ($1, 1) on conflict (user_id) do update set failed = case when s.locked_until <= $2 then 1 else s.failed + 1 end, locked_until = case when s.locked_until <= $2 then null else s.locked_until end returning failed, locked_until`, [ctx.user.id, now()]);
  const locked = (until: Date) => new HttpError(429, 'signing_locked', `Too many wrong entries. Try again in ${Math.max(1, Math.ceil((new Date(until).getTime() - now().getTime()) / 60_000))} minutes.`);
  if (t!.locked_until) throw locked(t!.locked_until);
  if (t!.failed > TRIES) throw locked(new Date(now().getTime() + LOCK_MINUTES * 60_000));
  const [pin] = allowPin ? await queryAs<{ hash: string }>('sign-in', `select hash from signing_pin where user_id = $1`, [ctx.user.id]) : []; const password = await passwordOf(ctx.user.id);
  const right = (pin && /^\d{4,12}$/.test(secret) && (await verifyPassword({ hash: pin.hash, password: secret }))) || (password !== null && (await verifyPassword({ hash: password, password: secret })));
  if (!right) {
    const lock = t!.failed >= TRIES;
    if (lock) await queryAs('sign-in', `update signing_try set locked_until = $2 where user_id = $1`, [ctx.user.id, new Date(now().getTime() + LOCK_MINUTES * 60_000)]);
    if (lock) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'security', recordId: ctx.user.id, summary: `Signing locked for ${LOCK_MINUTES} minutes after ${TRIES} wrong entries`, ip: ctx.ip, userAgent: ctx.userAgent });
    if (lock) await wrongEntries(ctx.agency.id, ctx.user.id, TRIES);
    throw fieldError('secret', allowPin && pin ? 'That is not your password or signing PIN.' : 'That is not your password.');
  }
  await queryAs('sign-in', `delete from signing_try where user_id = $1`, [ctx.user.id]); await queryAs('sign-in', `insert into signing_ok (user_id, session_id, at) values ($1, $2, $3) on conflict (user_id, session_id) do update set at = excluded.at`, [ctx.user.id, sessionId, now()]);
}

/** The check each running signature used up. */
const used = new WeakMap<FastifyRequest, { userId: string; session: string; at: Date }>();

export function registerSigning(app: FastifyInstance): void {
  app.addHook('preHandler', async (request) => {
    const step = guarded(request); const release = step || RELEASE_ROUTES.has(request.routeOptions.url ?? ''); if (request.method !== 'POST' || !checked(request)) return;
    const ctx = await requireMember(request); const { signingCheck, signingMinutes } = policyOf(ctx.agency); if (signingCheck === 'off' && !release) return;
    // Returning work to its author signs nothing.
    if ((request.body as { decision?: string } | null)?.decision === 'returned' || (request.body as { approve?: boolean } | null)?.approve === false) return;
    const session = await sessionOf(request); const minutes = signingCheck === 'each' || release ? ONE_SIGNATURE_MINUTES : signingMinutes;
    // The check is used up before the signature, in one step, so that two signatures sent at the same moment can't share it. A file that names people always uses up its own.
    const from = new Date(now().getTime() - minutes * 60_000); const each = signingCheck === 'each' || release;
    const [ok] = await queryAs<{ at: Date }>('sign-in', each ? `delete from signing_ok where user_id = $1 and session_id = $2 and at >= $3 returning at` : `select at from signing_ok where user_id = $1 and session_id = $2 and at >= $3`, [ctx.user.id, session, from]);
    if (ok && each) used.set(request, { userId: ctx.user.id, session: session!, at: ok.at });
    if (!ok) throw new HttpError(403, 'identity_needed', step ? 'Enter your password or signing PIN to go on.' : release ? 'Enter your password or signing PIN to download this file.' : 'Enter your password or signing PIN to sign.');
  });
  // A signature that was refused gives the check back, so the person fixes the note and does not type twice. Its time stays the same, and a newer check wins.
  app.addHook('onResponse', async (request, reply) => {
    const u = used.get(request); if (!u || reply.statusCode < 400) return; used.delete(request);
    await queryAs('sign-in', `insert into signing_ok (user_id, session_id, at) values ($1, $2, $3) on conflict (user_id, session_id) do nothing`, [u.userId, u.session, u.at]);
  });
  const secret = z.object({ secret: z.string().min(1, 'Password is required.').max(200) });
  app.post('/api/security/signing/check', async (request) => { const ctx = await requireMember(request); await checkIdentity(ctx, secret.parse(request.body).secret, (await sessionOf(request))!); return { ok: true }; });
  app.get('/api/security/signing', async (request) => { const ctx = await requireMember(request); return { pin: (await queryAs('sign-in', `select 1 from signing_pin where user_id = $1`, [ctx.user.id])).length > 0 }; });
  app.post('/api/security/signing/pin', async (request) => {
    const ctx = await requireMember(request); const b = z.object({ password: z.string().min(1, 'Password is required.').max(200), pin: z.string().regex(/^\d{4,12}$/, 'Use 4 to 12 digits.').nullable() }).parse(request.body);
    await checkIdentity(ctx, b.password, (await sessionOf(request))!, false).catch((e) => { if (e instanceof HttpError && e.statusCode === 400) throw fieldError('password', 'That is not your password.'); throw e; });
    if (b.pin && (/^(\d)\1+$/.test(b.pin) || '01234567890'.includes(b.pin) || '09876543210'.includes(b.pin))) throw fieldError('pin', 'Choose digits that are harder to guess.');
    if (b.pin) await queryAs('sign-in', `insert into signing_pin (user_id, hash, updated_at) values ($1, $2, $3) on conflict (user_id) do update set hash = excluded.hash, updated_at = excluded.updated_at`, [ctx.user.id, await hashPassword(b.pin), now()]); else await queryAs('sign-in', `delete from signing_pin where user_id = $1`, [ctx.user.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'security', recordId: ctx.user.id, summary: b.pin ? 'Signing PIN set' : 'Signing PIN removed', ip: ctx.ip, userAgent: ctx.userAgent }); return { pin: Boolean(b.pin) };
  });
}
