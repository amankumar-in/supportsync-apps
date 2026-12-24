// Sign-in with a passkey (face, fingerprint or screen lock) for members and their helpers. The password stays. The table and the
// plugin are set up once, here, so that staff sign-in can use them later; today a staff or operator account is refused, because
// a passkey would skip the agency's two-step verification.
import { passkey } from '@better-auth/passkey';
import { APIError, getSessionFromCtx } from 'better-auth/api';
import { queryAs } from '../db/client.js';
import { env } from '../env.js';
import { recordSignIn } from './events.js';


export const passkeyPlugin = () => passkey({
  rpID: new URL(env.WEB_ORIGINS[0]!).hostname,
  rpName: 'SupportSync',
  origin: env.WEB_ORIGINS,
  // A passkey is the phone's face, fingerprint or screen lock: without that check it would be only the unlocked phone.
  authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  authentication: {
    // Checked again at sign-in: a member who has since become staff keeps no way around the second step.
    afterVerification: async ({ clientData }) => {
      const [own] = await queryAs<{ user_id: string }>('sign-in', `select user_id from passkey where credential_id = $1`, [clientData.id]);
      if (!own || !(await mayUsePasskey(own.user_id))) throw new APIError('FORBIDDEN', { code: 'PASSKEY_NOT_OFFERED', message: 'Sign in with your email and password.' });
    },
  },
});

/** A member or a helper with an open account, or an Operator of SupportSync's console; no other person who works at an agency, whose two-step rule a passkey would pass by. */
export async function mayUsePasskey(userId: string): Promise<boolean> {
  // An Operator may, also with a place in the sales workspace: a passkey with the device's own check is stronger than a password and a code.
  const [row] = await queryAs<{ ok: boolean }>('sign-in', `select exists (select 1 from platform_admin where user_id = $1)
       or (exists (select 1 from portal_account where user_id = $1 and status = 'active') and not exists (select 1 from membership where user_id = $1 and status = 'active')) as ok`, [userId]);
  return row?.ok === true;
}

type Ctx = Parameters<typeof getSessionFromCtx>[0] & { path: string; body?: unknown; context: { returned?: unknown; newSession?: { user: { id: string; email: string } } | null } };

export async function passkeyBefore(ctx: unknown): Promise<void> {
  const c = ctx as Ctx;
  // Adding or removing a way to sign in asks again who is there.
  // Adding one asks for the password or another proof even straight after signing in: an open page is not enough to add a way in.
  if (['/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/delete-passkey'].includes(c.path)) {
    const found = await getSessionFromCtx(c).catch(() => null);
    const { recentlyProven } = await import('../modules/portal/step-up.js');
    const operator = found ? await isOperator(found.user.id) : false;
    const proven = !found ? true : operator ? await (await import('../modules/platform-console/passkey-sessions.js')).passwordJustGiven(found.user.id, found.session.id) : await recentlyProven(found.session.id, c.path === '/passkey/delete-passkey' ? found.session.createdAt : null, true);
    if (!proven) throw new APIError('FORBIDDEN', { code: 'prove_again_strong', message: 'Confirm it is you.' });
  }
  if (!['/passkey/generate-register-options', '/passkey/verify-registration'].includes(c.path)) return;
  const session = await getSessionFromCtx(c).catch(() => null);
  if (!session || !(await mayUsePasskey(session.user.id))) throw new APIError('FORBIDDEN', { code: 'PASSKEY_NOT_OFFERED', message: 'Passkeys are offered on the member website.' });
}
const isOperator = async (userId: string): Promise<boolean> => (await queryAs('sign-in', `select 1 from platform_admin where user_id = $1`, [userId])).length > 0;

export async function passkeyAfter(ctx: unknown, from: { ip: string | null; userAgent: string | null; country?: string | null }): Promise<void> {
  const c = ctx as Ctx;
  if (!c.path.startsWith('/passkey/')) return;
  const failed = c.context.returned instanceof Error;
  if (c.path === '/passkey/verify-authentication') {
    const session = c.context.newSession;
    // The console lets an Operator with a passkey in only on a sign-in made with it (CONS-002).
    if (!failed && session) { const made = (c.context as { newSession?: { session?: { id: string } } }).newSession?.session?.id; if (made && (await isOperator(session.user.id))) await (await import('../modules/platform-console/passkey-sessions.js')).passkeySession(made); }
    await recordSignIn({ email: session?.user.email ?? null, userId: session?.user.id ?? null, ...from, outcome: failed ? 'failed' : 'success', method: 'passkey' }).catch(() => undefined);
    return;
  }
  if (failed || (c.path !== '/passkey/verify-registration' && c.path !== '/passkey/delete-passkey')) return;
  const session = await getSessionFromCtx(c).catch(() => null);
  if (!session) return;
  // Whoever adds one has just given the password and the passkey's own check: this sign-in counts, so that the console does not close on them.
  if (await isOperator(session.user.id)) { if (c.path === '/passkey/verify-registration') await (await import('../modules/platform-console/passkey-sessions.js')).passkeySession(session.session.id); return; }
  // Told and recorded by the member website (modules/portal/security.ts); loaded here so that sign-in does not depend on it at start.
  const { passkeyChanged } = await import('../modules/portal/security.js');
  await passkeyChanged(session.user.id, c.path === '/passkey/verify-registration' ? 'added' : 'removed').catch((error: unknown) => console.error('A passkey change could not be told', error));
}
