import { now } from '../lib/clock.js';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { forgetPasswordExpiry, lockedUntil, lockMessage, passwordProblem, rememberPassword } from './passwords.js';
import { twoFactor } from 'better-auth/plugins';
import { recordSignIn } from './events.js';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { db, query } from '../db/client.js';
import * as schema from '../db/schema/auth.js';
import { env } from '../env.js';

const visitor = (request: Request | undefined) => ({ ip: request?.headers.get('cf-connecting-ip') ?? request?.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null, userAgent: request?.headers.get('user-agent') ?? null });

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
    sendResetPassword: async ({ user, url, token }) => {
      // Only the newest link works: earlier ones for this person stop working.
      await query(`delete from verification where value = $1 and identifier like 'reset-password:%' and identifier <> $2`, [user.id, `reset-password:${token}`]);
      // At most three reset emails an hour per person, whoever asks.
      const [recent] = await query<{ n: number }>(`select count(*)::int as n from outbox_message where user_id = $1 and kind = 'password_reset' and created_at > $2::timestamptz - interval '1 hour'`, [user.id, now().toISOString()]);
      if ((recent?.n ?? 0) >= 3) return;
      const [membership] = await query<{ agency_id: string; name: string }>(`select m.agency_id, a.name from membership m join agency a on a.id = m.agency_id where m.user_id = $1 order by m.status = 'active' desc, m.created_at limit 1`, [user.id]);
      if (!membership) return;
      await query(
        `insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, user_id, kind, attachments, meta, created_at) values ($1,'email',$2,$2,$3,$4,'queued',$5,'password_reset','[]','{}',$6)`,
        [membership.agency_id, user.email, 'Reset your SupportSync password', [`Hello ${user.name},`, '', `Someone asked to reset the password for your ${membership.name} sign-in. If it was you, open this link within 30 minutes to choose a new password:`, '', url, '', 'If it was not you, ignore this email: your password stays the same.'].join('\n'), user.id, now().toISOString()],
      );
    },
  },
  // Limits per network address: sign-in attempts and reset requests cannot be repeated rapidly.
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: { '/sign-in/email': { window: 60, max: 10 }, '/request-password-reset': { window: 3600, max: 5 }, '/reset-password': { window: 600, max: 10 }, '/two-factor/verify-totp': { window: 300, max: 10 }, '/two-factor/verify-backup-code': { window: 300, max: 10 } },
  },
  session: {
    // Health records: every session also ends 12 hours after sign-in and after 30 minutes without the
    // person using the app. Both limits are enforced in auth/sessions.ts on every signed-in request,
    // because Better Auth renews a session whenever requests keep arriving.
    expiresIn: 60 * 60 * 12,
    updateAge: 60 * 5,
  },
  // Two-step verification: an authenticator app (TOTP) with one-time backup codes. Agencies can require it (Admin › Security).
  plugins: [twoFactor({ issuer: 'SupportSync', skipVerificationOnEnable: false })],
  // Every sign-in attempt, success or failure, goes to the agency's sign-in history (Admin › Security).
  hooks: {
    // Repeated failures lock a sign-in, and a new password meets the agency's rules (auth/passwords.ts).
    before: createAuthMiddleware(async (ctx) => {
      const body = (ctx.body ?? {}) as { email?: string; newPassword?: string; token?: string };
      if (ctx.path === '/sign-in/email' && typeof body.email === 'string') {
        const until = await lockedUntil(body.email.trim());
        if (!until) return;
        await recordSignIn({ email: body.email, userId: null, ...visitor(ctx.request), outcome: 'locked', method: 'password' }).catch(() => undefined);
        throw new APIError('FORBIDDEN', { code: 'LOCKED_OUT', message: lockMessage(until) });
      }
      if ((ctx.path !== '/change-password' && ctx.path !== '/reset-password') || typeof body.newPassword !== 'string') return;
      let userId: string | null = null;
      if (ctx.path === '/reset-password' && body.token) userId = (await query<{ value: string }>(`select value from verification where identifier = $1`, [`reset-password:${body.token}`]))[0]?.value ?? null;
      else userId = (await getSessionFromCtx(ctx).catch(() => null))?.user.id ?? null;
      if (!userId) return;
      const problem = await passwordProblem(body.newPassword, { userId });
      if (problem) throw new APIError('BAD_REQUEST', { code: 'PASSWORD_REFUSED', message: problem });
      // Kept before it is replaced. If the change then fails, the entry is only the password still in use.
      await rememberPassword(userId); forgetPasswordExpiry(userId);
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (!['/sign-in/email', '/two-factor/verify-totp', '/two-factor/verify-backup-code'].includes(ctx.path)) return;
      const returned = ctx.context.returned as unknown;
      const failed = returned instanceof Error || (returned && typeof returned === 'object' && 'status' in returned && typeof (returned as { status: unknown }).status === 'number' && Number((returned as { status: number }).status) >= 400);
      const body = (ctx.body ?? {}) as { email?: string };
      const session = ctx.context.newSession;
      const secondStep = !failed && returned && typeof returned === 'object' && 'twoFactorRedirect' in (returned as object);
      await recordSignIn({
        email: body.email ?? session?.user.email ?? null, userId: session?.user.id ?? null, ...visitor(ctx.request),
        outcome: failed ? 'failed' : secondStep ? 'second_step' : 'success', method: ctx.path === '/sign-in/email' ? 'password' : ctx.path.endsWith('backup-code') ? 'backup_code' : 'authenticator',
      }).catch(() => undefined);
    }),
  },
  // Behind Cloudflare and Coolify's proxy the visitor's address arrives in these headers.
  advanced: { database: { generateId: () => crypto.randomUUID() }, ipAddress: { ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for', 'x-real-ip'] } },
});

export type Auth = typeof auth;
