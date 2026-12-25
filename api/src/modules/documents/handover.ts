// In person signing on a staff device (FORM-217): from the moment the signer's page opens, the staff sign-in that handed the
// device over does nothing until that staff member enters their password or signing PIN. Precedent: the kiosk mode of DocuSign.
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { auth } from '../../auth/auth.js';
import { query } from '../../db/client.js';
import { across } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { requireMember } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { checkIdentity } from '../security/signing.js';
import './sign-tables.js';

const cookieToken = (request: FastifyRequest) => /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/.exec(request.headers.cookie ?? '')?.[1];
const sessionOf = async (request: FastifyRequest) => (cookieToken(request) ? auth.api.getSession({ headers: fromNodeHeaders(request.headers) }) : null);

/** Called when an in-person signing page is opened: locks the host's session in that browser, and only theirs. */
export async function lockHandedOver(request: FastifyRequest, hostUserId: string, agencyId: string): Promise<void> {
  const session = await sessionOf(request);
  if (!session || session.user.id !== hostUserId) return;
  await query(`insert into sig_lock (session_token, user_id, agency_id, at) values ($1,$2,$3,$4) on conflict (session_token) do nothing`, [session.session.token, hostUserId, agencyId, now()]);
}

/** A page that members use on a device of the agency (check-in at the front desk): staff who are signed in in that browser are locked the same way. Nobody else's sign-in is touched. */
export async function lockStaffHere(request: FastifyRequest, agencyId: string): Promise<void> {
  const session = await sessionOf(request);
  if (!session) return;
  const [staff] = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agencyId, session.user.id]);
  if (staff) await query(`insert into sig_lock (session_token, user_id, agency_id, at) values ($1,$2,$3,$4) on conflict (session_token) do nothing`, [session.session.token, session.user.id, agencyId, now()]);
}

/** Registered for every route in app.ts: a handed-over sign-in reaches only the signing pages, unlocking and signing out. */
export function registerHandover(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    const path = request.url.split('?')[0]!;
    if (!path.startsWith('/api/') && !path.startsWith('/fhir/')) return;
    if (path.startsWith('/api/public/') || path.startsWith('/api/auth/') || path === '/api/esign/unlock') return;
    const raw = cookieToken(request);
    if (raw && (await across('sign-in', () => query(`select 1 from sig_lock where session_token = $1`, [decodeURIComponent(raw).split('.')[0]]))).length) throw new HttpError(423, 'handed_over', 'This device was handed to a signer. Enter your password or signing PIN to continue.');
  });
}

export function unlockRoute(app: FastifyInstance): void {
  app.post('/api/esign/unlock', async (request) => {
    const ctx = await requireMember(request);
    const { secret } = z.object({ secret: z.string().min(1, 'Password is required.').max(200) }).parse(request.body);
    const session = (await sessionOf(request))!.session;
    await checkIdentity(ctx, secret, session.id);
    await query(`delete from sig_lock where session_token = $1`, [session.token]);
    return { ok: true };
  });
}
