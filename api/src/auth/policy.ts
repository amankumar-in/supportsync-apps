// The agency's security policy (Admin › Security): password length, session limits and whether two-step
// verification is required. Limits can only be made stricter than the HIPAA defaults in auth/sessions.ts.
import { z } from 'zod';
import { query } from '../db/client.js';

export interface SecurityPolicy { minPasswordLength: number; idleMinutes: number; maxHours: number; requireTwoStep: 'off' | 'admins' | 'everyone' }
export const DEFAULT_POLICY: SecurityPolicy = { minPasswordLength: 12, idleMinutes: 30, maxHours: 12, requireTwoStep: 'off' };
export const policySchema = z.object({
  minPasswordLength: z.number().int().min(12).max(64), idleMinutes: z.number().int().min(5).max(30), maxHours: z.number().int().min(1).max(12), requireTwoStep: z.enum(['off', 'admins', 'everyone']),
}).partial();

export function policyOf(agency: { settings?: Record<string, unknown> | null }): SecurityPolicy {
  const saved = ((agency.settings ?? {}) as { security?: Partial<SecurityPolicy> }).security ?? {};
  const parsed = policySchema.safeParse(saved);
  return { ...DEFAULT_POLICY, ...(parsed.success ? parsed.data : {}) };
}

const cache = new Map<string, { at: number; value: { idleMinutes: number; maxHours: number } }>();
/** The strictest session limits among the agencies a person belongs to (a session is not tied to one agency). */
export async function sessionLimitsFor(userId: string): Promise<{ idleMinutes: number; maxHours: number }> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const rows = await query<{ settings: Record<string, unknown> | null }>(`select a.settings from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.status = 'active'`, [userId]);
  const value = rows.reduce((acc, r) => { const p = policyOf({ settings: r.settings }); return { idleMinutes: Math.min(acc.idleMinutes, p.idleMinutes), maxHours: Math.min(acc.maxHours, p.maxHours) }; }, { idleMinutes: DEFAULT_POLICY.idleMinutes, maxHours: DEFAULT_POLICY.maxHours });
  cache.set(userId, { at: Date.now(), value });
  return value;
}
export const forgetSessionLimits = () => cache.clear();
