import type { BetterAuthPlugin, GenericEndpointContext } from 'better-auth';
import { sendResetEmail } from './reset-email.js';
import { now } from '../lib/clock.js';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { forgetPasswordExpiry, lockedUntil, lockMessage, passwordProblem, rememberPassword } from './passwords.js';
import { twoFactor } from 'better-auth/plugins';
import { passkeyPlugin, passkeyBefore, passkeyAfter } from './passkeys.js';
import { countryOf, recordSignIn } from './events.js';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { db, query } from '../db/client.js';
import * as schema from '../db/schema/auth.js';
import { env } from '../env.js';

const visitor = (request: Request | undefined) => ({ ip: request?.headers.get('cf-connecting-ip') ?? request?.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null, userAgent: request?.headers.get('user-agent') ?? null, country: countryOf(request?.headers.get('cf-ipcountry')) });

// The proof a reset was let through with, until the answer says whether the password was changed.
const recoveries = new Map<string, { userId: string; id: string; channel: string }>();

/** The code of a reset link, wherever it stands: Better Auth takes it from the address too, so a check that reads only the body is walked around. */
export const resetToken = (ctx: { body?: unknown; query?: unknown }): string | null => { const from = (x: unknown) => { const t = (x as { token?: unknown } | undefined)?.token; return typeof t === 'string' && t ? t : null; }; return from(ctx.body) ?? from(ctx.query); };

/** One line in the sign-in history for a password or code, and, when a member's code is still to come, the note the code page reads. */
async function noteSignIn(ctx: GenericEndpointContext): Promise<void> {
  const returned = (ctx.context as { returned?: unknown }).returned;
  const failed = returned instanceof Error || (returned && typeof returned === 'object' && 'status' in returned && typeof (returned as { status: unknown }).status === 'number' && Number((returned as { status: number }).status) >= 400);
  const body = (ctx.body ?? {}) as { email?: string };
  const session = ctx.context.newSession;
  const secondStep = !failed && returned && typeof returned === 'object' && 'twoFactorRedirect' in (returned as object);
  const found = secondStep && body.email ? await ctx.context.internalAdapter.findUserByEmail(body.email.trim().toLowerCase()) : null;
  // Said only here, after the password was right, so that it tells nobody whether an account exists. A member or a helper is texted a
  // code and has this note with the days a device may be remembered; staff use their authenticator and have none.
  if (ctx.path === '/sign-in/email' && !failed) {
    if (found && (await (await import('../modules/portal/recovery.js')).needsProof(found.user.id))) {
      const { days } = await (await import('../modules/portal/second-step.js')).secondStepRules(found.user.id);
      ctx.setCookie('ss_remember_days', String(days), { path: '/', maxAge: 600, sameSite: 'lax' });
    } else ctx.setCookie('ss_remember_days', '', { path: '/', maxAge: 0 });
  }
  await recordSignIn({
    email: body.email ?? session?.user.email ?? null, userId: session?.user.id ?? found?.user.id ?? null, ...visitor(ctx.request),
    outcome: failed ? 'failed' : secondStep ? 'second_step' : 'success', method: ctx.path === '/sign-in/email' ? 'password' : ctx.path.endsWith('backup-code') ? 'backup_code' : ctx.path.endsWith('otp') ? 'text_code' : 'authenticator',
  }).catch(() => undefined);
}

export const auth = betterAuth({
  appName: 'SupportSync',
  baseURL: env.BETTER_AUTH_URL,
  basePath: '/api/auth',
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.WEB_ORIGINS,
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    // A reset link works once and for 30 minutes. The email goes through the agency's outbox, like
    // every other message, so it is logged and sent by the messaging module.
    resetPasswordTokenExpiresIn: 30 * 60,
    // Not waited for: the time of the answer must not tell whether the address has an account.
    sendResetPassword: async ({ user, url, token }) => { void sendResetEmail(user, url, token).catch((error: unknown) => console.error('A password reset email could not be made', error)); },
  },
  // Limits per network address: sign-in attempts and reset requests cannot be repeated rapidly.
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: { '/sign-in/email': { window: 60, max: 10 }, '/request-password-reset': { window: 3600, max: 5 }, '/reset-password': { window: 600, max: 10 }, '/passkey/verify-authentication': { window: 60, max: 10 }, '/two-factor/send-otp': { window: 3600, max: 6 }, '/two-factor/verify-otp': { window: 300, max: 10 }, '/two-factor/verify-totp': { window: 300, max: 10 }, '/two-factor/verify-backup-code': { window: 300, max: 10 } },
  },
  session: {
    // Health records: every session also ends 12 hours after sign-in and after 30 minutes without the
    // person using the app. Both limits are enforced in auth/sessions.ts on every signed-in request,
    // because Better Auth renews a session whenever requests keep arriving.
    expiresIn: 60 * 60 * 12,
    updateAge: 60 * 5,
  },
  // Two-step verification: an authenticator app (TOTP) with one-time backup codes. Agencies can require it (Admin › Security).
  plugins: [twoFactor({ issuer: 'SupportSync', skipVerificationOnEnable: false,
    // Members and helpers only, where their agency asks for it (modules/portal/second-step.ts).
    otpOptions: { period: 10, storeOTP: 'hashed', sendOTP: async ({ user, otp }) => { await (await import('../modules/portal/second-step.js')).sendSecondStepCode(user.id, otp); } } }),
    // After two-step verification in this list, so that its hook sees whether a code is still to come.
    { id: 'password-sign-in', hooks: { after: [{ matcher: (ctx) => ctx.path === '/sign-in/email', handler: createAuthMiddleware(async (ctx) => { await noteSignIn(ctx); }) }] } } satisfies BetterAuthPlugin,
    passkeyPlugin()],
  // Every sign-in attempt, success or failure, goes to the agency's sign-in history (Admin › Security).
  hooks: {
    // Repeated failures lock a sign-in, and a new password meets the agency's rules (auth/passwords.ts).
    before: createAuthMiddleware(async (ctx) => {
      const body = (ctx.body ?? {}) as { email?: string; newPassword?: string };
      await passkeyBefore(ctx);
      if (ctx.path === '/sign-in/email' && typeof body.email === 'string') {
        const until = await lockedUntil(body.email.trim());
        if (!until) {
          // Whether a member's password takes the second step is decided here, just before Better Auth reads the flag.
          const found = await ctx.context.internalAdapter.findUserByEmail(body.email.trim().toLowerCase(), { includeAccounts: true });
          const password = found?.accounts.find((a) => a.providerId === 'credential');
          if (!found || !password) return;
          const step = await import('../modules/portal/second-step.js'); const recovery = await import('../modules/portal/recovery.js');
          if (!(await recovery.needsProof(found.user.id))) return;
          // A member or helper is never kept signed in after the browser closes, whichever page they sign in on.
          const forget = { context: { body: { ...(ctx.body as object), rememberMe: false } } };
          const kept = await ctx.getSignedCookie(step.REMEMBER_COOKIE, ctx.context.secret);
          const { take } = await step.takesSecondStep(found.user.id, { value: kept || null, changedAt: password.updatedAt ? new Date(password.updatedAt) : null });
          if (Boolean((found.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled) !== take) await ctx.context.internalAdapter.updateUser(found.user.id, { twoFactorEnabled: take });
          return forget;
        }
        await recordSignIn({ email: body.email, userId: null, ...visitor(ctx.request), outcome: 'locked', method: 'password' }).catch(() => undefined);
        throw new APIError('FORBIDDEN', { code: 'LOCKED_OUT', message: lockMessage(until) });
      }
      if ((ctx.path !== '/change-password' && ctx.path !== '/reset-password') || typeof body.newPassword !== 'string') return;
      let userId: string | null = null;
      const token = ctx.path === '/reset-password' ? resetToken(ctx) : null;
      if (token) userId = (await query<{ value: string }>(`select value from verification where identifier = $1`, [`reset-password:${token}`]))[0]?.value ?? null;
      else if (ctx.path === '/change-password') userId = (await getSessionFromCtx(ctx).catch(() => null))?.user.id ?? null;
      if (!userId) return;
      const problem = await passwordProblem(body.newPassword, { userId });
      if (problem) throw new APIError('BAD_REQUEST', { code: 'PASSWORD_REFUSED', message: problem });
      // After the password rules, so that a password refused costs no code; before anything is remembered.
      // A member's or helper's emailed link needs a second proof with it (modules/portal/recovery.ts).
      const link = ctx.path === '/reset-password' ? resetToken(ctx) : null;
      if (link) {
        const recovery = await import('../modules/portal/recovery.js'); const userId = await recovery.userOfToken(link);
        if (userId && await recovery.needsProof(userId)) {
          const found = await recovery.checkCode(userId, (ctx.body as { code?: unknown } | undefined)?.code);
          if (!found) throw new APIError('BAD_REQUEST', { code: 'RECOVERY_CODE', message: 'That code did not work. Ask for a new code, or call your care team.' });
          recoveries.set(link, { userId, ...found });
        }
      }
      // Kept before it is replaced. If the change then fails, the entry is only the password still in use.
      await rememberPassword(userId); forgetPasswordExpiry(userId);
    }),
    after: createAuthMiddleware(async (ctx) => {
      await passkeyAfter(ctx, visitor(ctx.request));
      if (ctx.path === '/reset-password') {
        const token = resetToken(ctx); const proof = token ? recoveries.get(token) : undefined;
        if (proof && !(ctx.context.returned instanceof Error)) { recoveries.delete(token!); await (await import('../modules/portal/recovery.js')).recovered(proof.userId, proof).catch((error: unknown) => console.error('A recovery could not be recorded', error)); }
        return;
      }
      if (ctx.path === '/two-factor/verify-otp' && ctx.headers?.get('x-remember-device') === '1' && ctx.context.newSession) {
        const step = await import('../modules/portal/second-step.js'); const userId = ctx.context.newSession.user.id; const { days } = await step.secondStepRules(userId);
        if (days > 0) await ctx.setSignedCookie(step.REMEMBER_COOKIE, step.rememberValue(userId, days), ctx.context.secret, { path: '/', maxAge: days * 86_400, httpOnly: true, sameSite: 'lax', secure: env.BETTER_AUTH_URL.startsWith('https:') });
      }
      // A password sign-in is noted by the plugin below, which runs after the second step has had its say.
      if (['/two-factor/verify-totp', '/two-factor/verify-backup-code', '/two-factor/verify-otp'].includes(ctx.path)) await noteSignIn(ctx);
    }),
  },
  // Behind Cloudflare and Coolify's proxy the visitor's address arrives in these headers.
  advanced: { database: { generateId: () => crypto.randomUUID() }, ipAddress: { ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for', 'x-real-ip'] } },
});

export type Auth = typeof auth;
