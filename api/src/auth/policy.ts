// The agency's security policy (Admin › Security): password length, session limits and whether two-step
// verification is required. Limits can only be made stricter than the HIPAA defaults in auth/sessions.ts.
import { z } from 'zod';
import { accessHoursSchema, type AccessHours } from './access-hours.js';
import { query, queryAs } from '../db/client.js';

export interface SecurityPolicy { minPasswordLength: number; idleMinutes: number; maxHours: number; requireTwoStep: 'off' | 'admins' | 'everyone';
  /** How many earlier passwords cannot be chosen again. */ passwordHistory: number; passwordExpiryDays: number | null; /** When expiry was turned on. */ passwordExpirySince: string | null;
  lockoutAttempts: number; lockoutMinutes: number; accessHours: AccessHours | null;
  /** Whether a person proves who they are when they sign: each time, once for a while, or not again. */ signingCheck: 'each' | 'minutes' | 'off'; signingMinutes: number;
  /** Whether staff may also sign in with a password and an authenticator app. At an agency with real records it is off until an administrator allows it (PLAT-084). */ passwordSignIn: boolean;
  /** Administrators need a passkey that stays on one device. */ adminDeviceKeys: boolean; /** A shorter idle time on phones and tablets. Null: the same as on a computer. */ idleMinutesPhone: number | null; /** How long before the lock the screen says so, in seconds. */ warnSeconds: number; /** No sign-in of staff from outside the United States. */ usOnly: boolean;
  /** Everybody signs in through the agency's identity provider. Set only by `require_single_sign_on`. */ ssoRequired: boolean; /** Administrators who may still use their own passkey, for the day the provider is down. */ ssoLocalAdmins: string[] }
export const DEFAULT_POLICY: SecurityPolicy = { minPasswordLength: 12, idleMinutes: 15, maxHours: 12, requireTwoStep: 'off', idleMinutesPhone: null, warnSeconds: 60, signingCheck: 'each', signingMinutes: 15, passwordHistory: 4, passwordExpiryDays: null, passwordExpirySince: null, lockoutAttempts: 10, lockoutMinutes: 15, accessHours: null, passwordSignIn: true, adminDeviceKeys: false, usOnly: false, ssoRequired: false, ssoLocalAdmins: [] };
export const policySchema = z.object({
  minPasswordLength: z.number().int().min(12).max(64), /* Saved when the limit was 30: read as 15, never as a longer time. */ idleMinutes: z.number().int().min(5).max(30).transform((n) => Math.min(n, 15)), idleMinutesPhone: z.number().int().min(2, 'Enter 2 minutes or more.').max(15, 'Enter 15 minutes or fewer.').nullable(), warnSeconds: z.number().int().min(20, 'Enter 20 seconds or more.').max(120, 'Enter 120 seconds or fewer.'), maxHours: z.number().int().min(1).max(12), requireTwoStep: z.enum(['off', 'admins', 'everyone']), signingCheck: z.enum(['each', 'minutes', 'off']), signingMinutes: z.number().int().min(5).max(60),
  passwordHistory: z.number().int().min(0).max(24), passwordExpiryDays: z.number().int().min(30).max(365).nullable(), passwordExpirySince: z.iso.datetime().nullable(), lockoutAttempts: z.number().int().min(3).max(10), lockoutMinutes: z.number().int().min(15).max(1440), accessHours: accessHoursSchema.nullable(),
  passwordSignIn: z.boolean(), adminDeviceKeys: z.boolean(), usOnly: z.boolean(), ssoRequired: z.boolean(), ssoLocalAdmins: z.array(z.string()).max(10),
}).partial();

export const twoStepAlways = (agency: { settings?: unknown }): boolean => ((agency.settings ?? {}) as { platform?: { kind?: string } }).platform?.kind === 'production';
export function policyOf(agency: { settings?: Record<string, unknown> | null }): SecurityPolicy {
  const saved = ((agency.settings ?? {}) as { security?: Partial<SecurityPolicy> }).security ?? {};
  const parsed = policySchema.safeParse(saved);
  // At an agency with real records everybody signs in with two steps, and no setting turns that off (PLAT-080). Demos and practice agencies hold fictional records.
  return { ...DEFAULT_POLICY, ...(parsed.success ? parsed.data : {}), ...(twoStepAlways(agency) ? { requireTwoStep: 'everyone' as const, passwordSignIn: parsed.success && parsed.data.passwordSignIn === true } : { passwordSignIn: true }) };
}

/** How long a person without staff access may leave the page alone before the session ends. The screen of staff locks instead, and their session goes on. */
const MEMBER_IDLE_MINUTES = 30;
export interface Limits { idleMinutes: number; /** The same or shorter, on a phone or tablet. */ idlePhone: number; warnSeconds: number; maxHours: number; staff: boolean }
const cache = new Map<string, { at: number; value: Limits }>();
/** The strictest session limits among the agencies a person belongs to (a session is not tied to one agency). */
export async function sessionLimitsFor(userId: string): Promise<Limits> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const rows = await queryAs<{ settings: Record<string, unknown> | null }>('sign-in', `select a.settings from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.status = 'active'`, [userId]);
  const value: Limits = rows.reduce<Limits>((acc, r) => { const p = policyOf({ settings: r.settings }); const idle = Math.min(acc.idleMinutes, p.idleMinutes); return { idleMinutes: idle, idlePhone: Math.min(acc.idlePhone, idle, p.idleMinutesPhone ?? idle), warnSeconds: Math.max(acc.warnSeconds, p.warnSeconds), maxHours: Math.min(acc.maxHours, p.maxHours), staff: true }; }, { idleMinutes: rows.length ? DEFAULT_POLICY.idleMinutes : MEMBER_IDLE_MINUTES, idlePhone: rows.length ? DEFAULT_POLICY.idleMinutes : MEMBER_IDLE_MINUTES, warnSeconds: 0, maxHours: DEFAULT_POLICY.maxHours, staff: false });
  cache.set(userId, { at: Date.now(), value });
  return value;
}
export const forgetSessionLimits = () => cache.clear();

/** Phones and tablets, by what the browser says it is. An iPad that calls itself a Mac counts as a computer; the longest time of the agency still holds there. */
export const handheld = (agent: string | string[] | undefined): boolean => /\b(iPhone|iPad|iPod|Android|Mobile|Tablet)\b/i.test(String(agent ?? ''));
export const idleOn = (limits: Limits, agent: string | string[] | undefined): number => (handheld(agent) ? limits.idlePhone : limits.idleMinutes);
