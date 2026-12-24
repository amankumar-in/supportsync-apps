// Health record exchange settings, kept with the other agency settings.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';

export interface ExchangeSettings {
  /** Who confirms the member when a record cannot be matched, and reviews records of members without a care manager. */
  owner_id: string | null;
  /** Members may connect apps to their record in the member app. */
  member_apps: boolean;
  /** Members may give a one-time code that opens their summary. */
  share_codes: boolean;
}
export const DEFAULTS: ExchangeSettings = { owner_id: null, member_apps: true, share_codes: true };
export const resolveExchange = (settings: unknown): ExchangeSettings => ({ ...DEFAULTS, ...((settings as { health_exchange?: Partial<ExchangeSettings> } | null)?.health_exchange ?? {}) });

export async function saveExchange(ctx: Ctx, next: ExchangeSettings): Promise<ExchangeSettings> {
  if (!ctx.can('setup.integrations')) throw forbidden('Only an administrator can change these settings.');
  if (next.owner_id && !(await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'outside_record.edit' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, next.owner_id])).length) throw badRequest('Choose an active staff member whose role reviews outside records.');
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{health_exchange}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: 'Health record exchange settings changed', changes: Object.fromEntries((Object.keys(next) as Array<keyof ExchangeSettings>).map((k) => [k, { from: resolveExchange(ctx.agency.settings)[k], to: next[k] }]).filter(([, v]) => (v as { from: unknown }).from !== (v as { to: unknown }).to)) });
  return next;
}
