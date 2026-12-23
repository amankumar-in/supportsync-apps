// Prescribing settings. Prescribing stays off until the agency records a signed contract with a certified prescribing network
// vendor and a business associate agreement; the medication list, allergies and medication reviews work without it (CLIN-216).
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';

export interface RxSettings {
  on: boolean; vendor_name: string | null; vendor_certification: string | null; contract_signed_on: string | null; contract_ends_on: string | null; contract_reference: string | null;
  baa_signed_on: string | null; baa_ends_on: string | null; baa_reference: string | null;
  /** How old a recorded weight may be before weight-based dosing warns. The agency's own policy. */ weight_days: number | null;
  pdmp_name: string | null; pdmp_url: string | null;
}
export const RX_DEFAULTS: RxSettings = { on: false, vendor_name: null, vendor_certification: null, contract_signed_on: null, contract_ends_on: null, contract_reference: null, baa_signed_on: null, baa_ends_on: null, baa_reference: null, weight_days: null, pdmp_name: null, pdmp_url: null };
export const resolveRx = (settings: unknown): RxSettings => ({ ...RX_DEFAULTS, ...((settings as { prescribing?: Partial<RxSettings> } | null)?.prescribing ?? {}) });
export async function rxSettings(agencyId: string): Promise<RxSettings> {
  const [row] = await query<{ settings: unknown }>(`select settings from agency where id = $1`, [agencyId]);
  return resolveRx(row?.settings);
}
/** What is missing before prescribing can be on, or null. */
export function agreementProblem(s: RxSettings, today: string): string | null {
  if (!s.vendor_name?.trim()) return 'Vendor is required.';
  if (!s.vendor_certification?.trim()) return 'Vendor certification is required.';
  if (!s.contract_signed_on) return 'Contract signed date is required.';
  if (!s.baa_signed_on) return 'Business associate agreement signed date is required.';
  if (s.contract_signed_on > today || s.baa_signed_on > today) return 'A signed date cannot be in the future.';
  if (s.contract_ends_on && s.contract_ends_on < today) return 'The vendor contract has ended.';
  if (s.baa_ends_on && s.baa_ends_on < today) return 'The business associate agreement has ended.';
  return null;
}
export async function assertRxOn(ctx: Ctx): Promise<RxSettings> {
  const s = await rxSettings(ctx.agency.id);
  if (!s.on) throw badRequest('Prescribing is off for this agency. An administrator turns it on in Admin.');
  const problem = agreementProblem(s, agencyToday(ctx));
  if (problem) throw badRequest(`Prescribing is stopped. ${problem}`);
  return s;
}
export async function saveRxSettings(ctx: Ctx, patch: Partial<RxSettings>): Promise<RxSettings> {
  if (!ctx.can('setup.agency')) throw forbidden('Only an administrator can change prescribing settings.');
  const before = await rxSettings(ctx.agency.id); const next = { ...before, ...patch };
  if (next.on) { const problem = agreementProblem(next, agencyToday(ctx)); if (problem) throw badRequest(problem); }
  if (next.pdmp_url && !/^https:\/\//.test(next.pdmp_url)) throw badRequest('The monitoring database address must start with https://.');
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{prescribing}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
  const changes = Object.fromEntries((Object.keys(next) as Array<keyof RxSettings>).filter((k) => next[k] !== before[k]).map((k) => [k, { from: before[k], to: next[k] }]));
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: next.on !== before.on ? `Prescribing turned ${next.on ? 'on' : 'off'}` : 'Prescribing settings changed', changes, ip: ctx.ip, userAgent: ctx.userAgent });
  return next;
}
