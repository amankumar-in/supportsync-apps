// The agency's security policy (Admin › Security): password length, session limits and whether two-step
// verification is required. Limits can only be made stricter than the HIPAA defaults in auth/sessions.ts.
import { z } from 'zod';
import { accessHoursSchema, type AccessHours } from './access-hours.js';
import { query, queryAs } from '../db/client.js';

export interface SecurityPolicy { minPasswordLength: number; idleMinutes: number; maxHours: number; requireTwoStep: 'off' | 'admins' | 'everyone';
  /** How many earlier passwords cannot be chosen again. */ passwordHistory: number; passwordExpiryDays: number | null; /** When expiry was turned on. */ passwordExpirySince: string | null;
  lockoutAttempts: number; lockoutMinutes: number; accessHours: AccessHours | null;
  /** Whether a person proves who they are when they sign: each time, once for a while, or not again. */ signingCheck: 'each' | 'minutes' | 'off'; signingMinutes: number }
export const DEFAULT_POLICY: SecurityPolicy = { minPasswordLength: 12, idleMinutes: 30, maxHours: 12, requireTwoStep: 'off', signingCheck: 'each', signingMinutes: 15, passwordHistory: 4, passwordExpiryDays: null, passwordExpirySince: null, lockoutAttempts: 10, lockoutMinutes: 15, accessHours: null };
export const policySchema = z.object({
  minPasswordLength: z.number().int().min(12).max(64), idleMinutes: z.number().int().min(5).max(30), maxHours: z.number().int().min(1).max(12), requireTwoStep: z.enum(['off', 'admins', 'everyone']), signingCheck: z.enum(['each', 'minutes', 'off']), signingMinutes: z.number().int().min(5).max(60),
  passwordHistory: z.number().int().min(0).max(24), passwordExpiryDays: z.number().int().min(30).max(365).nullable(), passwordExpirySince: z.iso.datetime().nullable(), lockoutAttempts: z.number().int().min(3).max(10), lockoutMinutes: z.number().int().min(15).max(1440), accessHours: accessHoursSchema.nullable(),
}).partial();

export const twoStepAlways = (agency: { settings?: unknown }): boolean => ((agency.settings ?? {}) as { platform?: { kind?: string } }).platform?.kind === 'production';
export function policyOf(agency: { settings?: Record<string, unknown> | null }): SecurityPolicy {
  const saved = ((agency.settings ?? {}) as { security?: Partial<SecurityPolicy> }).security ?? {};
  const parsed = policySchema.safeParse(saved);
  // At an agency with real records everybody signs in with two steps, and no setting turns that off (PLAT-080). Demos and practice agencies hold fictional records.
  return { ...DEFAULT_POLICY, ...(parsed.success ? parsed.data : {}), ...(twoStepAlways(agency) ? { requireTwoStep: 'everyone' as const } : {}) };
}

const cache = new Map<string, { at: number; value: { idleMinutes: number; maxHours: number } }>();
/** The strictest session limits among the agencies a person belongs to (a session is not tied to one agency). */
export async function sessionLimitsFor(userId: string): Promise<{ idleMinutes: number; maxHours: number }> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const rows = await queryAs<{ settings: Record<string, unknown> | null }>('sign-in', `select a.settings from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.status = 'active'`, [userId]);
  const value = rows.reduce((acc, r) => { const p = policyOf({ settings: r.settings }); return { idleMinutes: Math.min(acc.idleMinutes, p.idleMinutes), maxHours: Math.min(acc.maxHours, p.maxHours) }; }, { idleMinutes: DEFAULT_POLICY.idleMinutes, maxHours: DEFAULT_POLICY.maxHours });
  cache.set(userId, { at: Date.now(), value });
  return value;
}
export const forgetSessionLimits = () => cache.clear();
