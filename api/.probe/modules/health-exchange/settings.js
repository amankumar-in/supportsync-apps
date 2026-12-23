// Health record exchange settings, kept with the other agency settings.
import { query } from '../../db/client.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
export const DEFAULTS = { owner_id: null, member_apps: true, share_codes: true };
export const resolveExchange = (settings) => ({ ...DEFAULTS, ...(settings?.health_exchange ?? {}) });
export async function saveExchange(ctx, next) {
    if (!ctx.can('setup.integrations'))
        throw forbidden('Only an administrator can change these settings.');
    if (next.owner_id && !(await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'outside_record.edit' = any(r.permissions)`, [ctx.agency.id, next.owner_id])).length)
        throw badRequest('Choose an active staff member whose role reviews outside records.');
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{health_exchange}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: 'Health record exchange settings changed', changes: Object.fromEntries(Object.keys(next).map((k) => [k, { from: resolveExchange(ctx.agency.settings)[k], to: next[k] }]).filter(([, v]) => v.from !== v.to)) });
    return next;
}
