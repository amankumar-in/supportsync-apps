// Sign-in with a passkey (face, fingerprint or screen lock) for members, their helpers and staff. For staff it is the first way to sign in: it proves the device and the person
// at once, so it stands in place of the second step (auth/devices.ts). The same holds for an Operator of the console (platform-console/two-step.ts).
import { passkey } from '@better-auth/passkey';
import { APIError, getSessionFromCtx } from 'better-auth/api';
import { queryAs } from '../db/client.js';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { countryOf, placeOf, recordSignIn } from './events.js';
import { type From, abroad, factOf, mayChangeWays, onlyFor, tellStaff, waysOf, worksHere } from './devices.js';
import { policyOf } from './policy.js';


export const passkeyPlugin = () => passkey({
  rpID: new URL(env.WEB_ORIGINS[0]!).hostname,
  rpName: 'SupportSync',
  origin: env.WEB_ORIGINS,
  // A passkey is the phone's face, fingerprint or screen lock: without that check it would be only the unlocked phone.
  authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  authentication: {
    // Checked again at sign-in: a member who has since become staff keeps no way around the second step.
    afterVerification: async ({ clientData, ctx }) => {
      const [own] = await queryAs<{ user_id: string }>('sign-in', `select user_id from passkey where credential_id = $1`, [clientData.id]);
      if (!own || !(await mayUsePasskey(own.user_id))) throw new APIError('FORBIDDEN', { code: 'PASSKEY_NOT_OFFERED', message: 'Sign in with your email and password.' });
      const h = ctx.headers; if (await abroad(own.user_id, { ip: h?.get('cf-connecting-ip') ?? null, userAgent: h?.get('user-agent') ?? null, country: countryOf(h?.get('cf-ipcountry')), place: placeOf(h ?? undefined) })) throw new APIError('FORBIDDEN', { code: 'OUTSIDE_US', message: 'Your agency allows sign-in only from the United States.' });
    },
  },
});

/** Staff, an Operator of the console, and a member or a helper with an open account. */
export async function mayUsePasskey(userId: string): Promise<boolean> {
  const [row] = await queryAs<{ ok: boolean }>('sign-in', `select exists (select 1 from membership where user_id = $1 and status = 'active')
       or exists (select 1 from platform_admin where user_id = $1) or exists (select 1 from portal_account where user_id = $1 and status = 'active') as ok`, [userId]);
  return row?.ok === true;
}

/** Works at an agency or for SupportSync: the member website's own checks are not theirs. */
const isStaff = async (userId: string): Promise<boolean> => (await worksHere(userId)) || (await queryAs('sign-in', `select 1 from platform_admin where user_id = $1`, [userId])).length > 0;

type Ctx = Parameters<typeof getSessionFromCtx>[0] & { path: string; body?: unknown; context: { returned?: unknown; newSession?: { user: { id: string; email: string } } | null } };

export async function passkeyBefore(ctx: unknown): Promise<void> {
  const c = ctx as Ctx;
  if (['/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/delete-passkey', '/two-factor/enable', '/two-factor/disable', '/two-factor/generate-backup-codes'].includes(c.path)) {
    const found = await getSessionFromCtx(c).catch(() => null);
    if (found && (await isStaff(found.user.id))) return staffBefore(c, found);
  }
  // Adding or removing a way to sign in asks again who is there.
  // Adding one asks for the password or another proof even straight after signing in: an open page is not enough to add a way in.
  if (['/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/delete-passkey'].includes(c.path)) {
    const found = await getSessionFromCtx(c).catch(() => null);
    const { recentlyProven } = await import('../modules/portal/step-up.js');
    if (found && !(await recentlyProven(found.session.id, c.path === '/passkey/delete-passkey' ? found.session.createdAt : null, true))) throw new APIError('FORBIDDEN', { code: 'prove_again_strong', message: 'Confirm it is you.' });
  }
  if (!['/passkey/generate-register-options', '/passkey/verify-registration'].includes(c.path)) return;
  const session = await getSessionFromCtx(c).catch(() => null);
  if (!session || !(await mayUsePasskey(session.user.id))) throw new APIError('FORBIDDEN', { code: 'PASSKEY_NOT_OFFERED', message: 'Passkeys are offered on the member website.' });
}

const refuse = (code: string, message: string) => { throw new APIError('FORBIDDEN', { code, message }); };
/** Staff change how they sign in from a sign-in that used one of the ways they have, and prove again who they are when that was more than 15 minutes ago. */
async function staffBefore(c: Ctx, found: { session: { id: string; createdAt: Date }; user: { id: string } }): Promise<void> {
  const problem = await mayChangeWays({ id: found.session.id, userId: found.user.id }); if (problem) refuse('SIGN_IN_AGAIN', problem);
  if (!c.path.startsWith('/passkey/')) return; // The others ask for the password themselves.
  const { provenIn } = await import('../modules/security/signing.js'); const [asked] = await queryAs('sign-in', `select 1 from pc_confirm where user_id = $1 and session_id = $2 and at > $3`, [found.user.id, found.session.id, new Date(now().getTime() - 10 * 60_000)]); // The console asks for the password in its own dialog.
  // The first passkey right after signing in through the agency's provider, which may be the only way this person has.
  const first = c.path !== '/passkey/delete-passkey' && onlyFor(await factOf(found.session.id)) && new Date(found.session.createdAt).getTime() > now().getTime() - 15 * 60_000;
  if (!asked && !first && !(await provenIn(found.user.id, found.session))) refuse('identity_needed', 'Enter your password or use your passkey to go on.');
  if (c.path !== '/passkey/delete-passkey' || (await waysOf(found.user.id)).passkeys > 1) return;
  const agencies = await queryAs<{ settings: Record<string, unknown> }>('sign-in', `select a.settings from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.status = 'active'`, [found.user.id]);
  if (agencies.some((a) => policyOf(a).ssoRequired && policyOf(a).ssoLocalAdmins.includes(found.user.id))) refuse('LAST_PASSKEY', 'Your agency counts on this passkey when its single sign-on is down. Add another one before you remove it.');
  if (agencies.some((a) => !policyOf(a).passwordSignIn)) refuse('LAST_PASSKEY', 'This is your only passkey. Add another one before you remove it.');
}

export async function passkeyAfter(ctx: unknown, from: From): Promise<void> {
  const c = ctx as Ctx;
  if (!c.path.startsWith('/passkey/')) return;
  const failed = c.context.returned instanceof Error;
  if (c.path === '/passkey/verify-authentication') {
    const session = c.context.newSession;
    await recordSignIn({ email: session?.user.email ?? null, userId: session?.user.id ?? null, ...from, outcome: failed ? 'failed' : 'success', method: 'passkey' }).catch(() => undefined);
    return;
  }
  if (failed || (c.path !== '/passkey/verify-registration' && c.path !== '/passkey/delete-passkey')) return;
  const session = await getSessionFromCtx(c).catch(() => null);
  if (!session) return;
  if (await isStaff(session.user.id)) {
    const added = c.path === '/passkey/verify-registration';
    // The person has just used the new passkey here, so this sign-in counts as one with it.
    if (added) await queryAs('sign-in', `update session_fact set method = case when method = 'sso' then method else 'passkey' end, second = case when method = 'sso' then 'passkey' else second end, key_bound = (select device_type = 'singleDevice' from passkey where user_id = $2 order by created_at desc limit 1) where session_id = $1`, [session.session.id, session.user.id]);
    await tellStaff(session.user.id, added ? 'Added a passkey' : 'Removed a passkey', added ? 'A passkey was added to your account' : 'A passkey was removed from your account', from).catch((error: unknown) => console.error('A passkey change could not be told', error));
  }
  // Told and recorded by the member website (modules/portal/security.ts); loaded here so that sign-in does not depend on it at start.
  const { passkeyChanged } = await import('../modules/portal/security.js');
  await passkeyChanged(session.user.id, c.path === '/passkey/verify-registration' ? 'added' : 'removed').catch((error: unknown) => console.error('A passkey change could not be told', error));
}
