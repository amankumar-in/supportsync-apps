// Asking again who is there once the last proof is older than the limit, before what could hurt if a shared or forgotten phone is in
// the wrong hands (PORT-028, 036, 041, 129, 149, 183): documents, the health record, the care plan, sensitive conversations and
// private to-dos, where and how a visit is, signing, saving or sending records out, changing a phone, email or passkey and closing the
// account. (A password change asks for the current password by itself. Staff give a helper access; members only ask for it.)
// Signing in counts. Precedent: the re-authentication banking apps ask after a while.
// The proof is a passkey (one touch), the password, or a code texted to the number on file; signing in counts.
// Changing how a person is reached, or how they sign in, is `strong`: a texted code does not count, because whoever holds the
// unlocked phone gets the text. Every account is made with a password; a forgotten one is replaced through account recovery
// (recovery.ts), which needs the emailed link and a second proof.
import { generateAuthenticationOptions, verifyAuthenticationResponse, type AuthenticationResponseJSON, type AuthenticatorTransportFuture } from '@simplewebauthn/server';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyRequest } from 'fastify';
import { auth } from '../../auth/auth.js';
import { recordSignIn } from '../../auth/events.js';
import { lockedUntil, lockMessage } from '../../auth/passwords.js';
import { fromServerClock } from '../../auth/sessions.js';
import { queryAs } from '../../db/client.js';
import { enterWay, scopeNow } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { checkCode, textCodeFor } from './recovery.js';
import type { View } from './service.js';

async function sessionOf(request: FastifyRequest) {
  const found = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!found) throw new HttpError(401, 'unauthenticated', 'Please sign in.');
  // Proving who is there is about the sign-in, not about one agency: the request counts as recognized (app.ts).
  if (!scopeNow()?.agency) enterWay('member-website');
  return found;
}

/** `createdAt` null: signing in does not count, the person must have shown it again. `strong`: a texted code does not count. */
export async function recentlyProven(sessionId: string, createdAt: Date | string | null, strong = false): Promise<boolean> {
  const [row] = await queryAs<{ proven_at: Date | null; method: string | null }>('member-website', `select proven_at, method from portal_step_up where session_id = $1`, [sessionId]);
  const shown = row?.proven_at && !(strong && row.method === 'text') ? new Date(row.proven_at).getTime() : 0;
  const last = Math.max(createdAt ? fromServerClock(createdAt).getTime() : 0, shown);
  return now().getTime() - last <= env.STEP_UP_MINUTES * 60_000;
}

/** Refuses with `prove_again` (or `prove_again_strong`) when the last proof in this sign-in is older than the limit. The page asks and sends the request again. */
export async function requireProof(request: FastifyRequest, view: View, { strong = false } = {}): Promise<void> {
  if (view.preview) return;
  const { session } = await sessionOf(request);
  if (!(await recentlyProven(session.id, session.createdAt, strong))) throw new HttpError(403, strong ? 'prove_again_strong' : 'prove_again', view.lang === 'es' ? 'Confirme que es usted.' : 'Confirm it is you.');
}

const proven = (sessionId: string, method: 'passkey' | 'password' | 'text') => queryAs('member-website', `insert into portal_step_up (session_id, proven_at, method) values ($1, $2, $3) on conflict (session_id) do update set proven_at = $2, method = $3, challenge = null`, [sessionId, now(), method]);
const passkeysOf = (userId: string) => queryAs<{ id: string; credential_id: string; public_key: string; counter: number; transports: string | null }>('member-website', `select id, credential_id, public_key, counter, transports from passkey where user_id = $1`, [userId]);
const transportsOf = (t: string | null) => (t ? t.split(',') as AuthenticatorTransportFuture[] : undefined);
const site = () => new URL(env.WEB_ORIGINS[0]!).hostname;

/** What this person can prove themselves with now. A passkey challenge is made only for their own passkeys, so another person's cannot be chosen. */
export async function proofWays(request: FastifyRequest) {
  const { session, user } = await sessionOf(request);
  const keys = await passkeysOf(user.id);
  let passkey = null;
  if (keys.length) {
    passkey = await generateAuthenticationOptions({ rpID: site(), allowCredentials: keys.map((k) => ({ id: k.credential_id, transports: transportsOf(k.transports) })), userVerification: 'required' });
    await queryAs('member-website', `insert into portal_step_up (session_id, challenge) values ($1, $2) on conflict (session_id) do update set challenge = $2`, [session.id, passkey.challenge]);
  }
  return { passkey, can_text: Boolean(await textCodeFor(user.id, { dry: true })) };
}

export async function textProof(request: FastifyRequest) {
  const { user } = await sessionOf(request);
  return { sent: await textCodeFor(user.id, { dry: false, channel: 'step' }) };
}

/** One of: a passkey answer, the password, or the texted code. */
export async function prove(request: FastifyRequest, input: { passkey?: unknown; password?: string; code?: string }) {
  const { session, user } = await sessionOf(request);
  const from = { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
  const refused = () => badRequest(request.headers['x-language'] === 'es' ? 'No funcionó. Inténtelo otra vez.' : 'That did not work. Try again.');
  const until = await lockedUntil(user.email);
  if (until) throw new HttpError(403, 'locked_out', lockMessage(until));
  let ok = false;
  if (input.password) {
    const context = await auth.$context;
    const [account] = await queryAs<{ password: string | null }>('member-website', `select password from account where user_id = $1 and provider_id = 'credential'`, [user.id]);
    ok = Boolean(account?.password) && await context.password.verify({ hash: account!.password!, password: input.password });
    // A wrong password counts toward the same lock as at sign-in.
    if (!ok) await recordSignIn({ email: user.email, userId: user.id, ...from, outcome: 'failed', method: 'password' });
  } else if (input.code) {
    const found = await checkCode(user.id, input.code, ['step']);
    if (found) { ok = true; await queryAs('member-website', `update portal_recovery set used_at = $2 where id = $1`, [found.id, now()]); }
  } else if (input.passkey) {
    const answer = input.passkey as AuthenticationResponseJSON;
    const [row] = await queryAs<{ challenge: string | null }>('member-website', `select challenge from portal_step_up where session_id = $1`, [session.id]);
    const key = (await passkeysOf(user.id)).find((k) => k.credential_id === answer.id);
    if (row?.challenge && key) {
      const result = await verifyAuthenticationResponse({ response: answer, expectedChallenge: row.challenge, expectedOrigin: env.WEB_ORIGINS, expectedRPID: site(), requireUserVerification: true,
        credential: { id: key.credential_id, publicKey: new Uint8Array(Buffer.from(key.public_key, 'base64')), counter: key.counter, transports: transportsOf(key.transports) } }).catch(() => null);
      ok = result?.verified === true;
      if (ok) await queryAs('member-website', `update passkey set counter = $2 where id = $1`, [key.id, result!.authenticationInfo.newCounter]);
    }
  }
  if (!ok) throw refused();
  await proven(session.id, input.password ? 'password' : input.code ? 'text' : 'passkey');
  return { ok: true };
}
