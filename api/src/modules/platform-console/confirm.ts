// Changes that take something away from an agency, or let something out, ask the Operator for the password again. The answer holds for
// ten minutes in the same sign-in. Precedents: GitHub sudo mode; Okta step-up. Research: CONS-002, CONS-216.
import { fromNodeHeaders } from 'better-auth/node';
import { verifyPassword } from 'better-auth/crypto';
import type { FastifyRequest } from 'fastify';
import { auth } from '../../auth/auth.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import type { Operator } from './access.js';

registerDdl(`create table if not exists pc_confirm (user_id text not null, session_id text not null, at timestamptz, failed integer not null default 0, locked_until timestamptz, primary key (user_id, session_id))`);
const HOLDS_MS = 10 * 60_000; const TRIES = 5; const LOCK_MS = 15 * 60_000;
const sessionOf = async (request: FastifyRequest) => (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))!.session.id;
export async function confirmOperator(request: FastifyRequest, o: Operator, password: string): Promise<void> {
  const session = await sessionOf(request); const [t] = await query<{ failed: number; locked_until: Date | null }>(`select max(failed)::int as failed, max(locked_until) as locked_until from pc_confirm where user_id = $1`, [o.user.id]); if (t?.locked_until && new Date(t.locked_until) > now()) throw new HttpError(429, 'locked', 'Too many wrong entries. Try again in a few minutes.');
  const [a] = await query<{ password: string }>(`select password from account where user_id = $1 and password is not null limit 1`, [o.user.id]); const right = Boolean(a) && (await verifyPassword({ hash: a!.password, password })); const failed = right ? 0 : (t?.locked_until ? 0 : t?.failed ?? 0) + 1;
  await query(`insert into pc_confirm (user_id, session_id, at, failed, locked_until) values ($1,$2,$3,$4,$5) on conflict (user_id, session_id) do update set at = coalesce(excluded.at, pc_confirm.at), failed = excluded.failed, locked_until = excluded.locked_until`, [o.user.id, session, right ? now() : null, failed, failed >= TRIES ? new Date(now().getTime() + LOCK_MS) : null]); if (!right) throw badRequest('That is not your password.');
}
export async function requireConfirmed(request: FastifyRequest, o: Operator): Promise<void> { const [c] = await query<{ at: Date | null }>(`select at from pc_confirm where user_id = $1 and session_id = $2`, [o.user.id, await sessionOf(request)]); if (!c?.at || new Date(c.at).getTime() < now().getTime() - HOLDS_MS) throw new HttpError(403, 'confirm_identity', 'Enter your password to continue.'); }
