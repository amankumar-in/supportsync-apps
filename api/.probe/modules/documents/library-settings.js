// The agency's rules for its document library: what may leave, how long Trash is kept, and which file types are refused.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';
export const LIBRARY_DEFAULTS = { public_links: false, upload_links: true, trash_days: 30, blocked_types: [], storage_warn_percent: 90 };
export const librarySettings = (agency) => ({ ...LIBRARY_DEFAULTS, ...(agency.settings?.document_library ?? {}) });
export async function saveLibrarySettings(ctx, patch) {
    const next = { ...librarySettings(ctx.agency), ...patch };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{document_library}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed document library settings: ${Object.keys(patch).join(', ')}`, ip: ctx.ip });
    return next;
}
