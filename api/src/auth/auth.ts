import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { db } from '../db/client.js';
import * as schema from '../db/schema/auth.js';
import { env } from '../env.js';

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
  },
  session: {
    // Health records: sessions end after 12 hours, and after 30 minutes without use (checked in lib/context.ts).
    expiresIn: 60 * 60 * 12,
    updateAge: 60 * 5,
  },
  advanced: { database: { generateId: () => crypto.randomUUID() } },
});

export type Auth = typeof auth;
