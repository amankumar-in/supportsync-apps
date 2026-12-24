// The agency's rules for its document library: what may leave, how long Trash is kept, and which file types are refused.
import { settingWords } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';

export interface LibrarySettings {
  /** Links anyone can open, for files about no member. Off until an administrator allows it. */
  public_links: boolean;
  /** Links for named people outside, who prove their email address with a code. */
  guest_links: boolean;
  /** When any stand here, only addresses at these domains can be invited, and a link for anyone is not offered. */
  share_domains: string[];
  /** Links an outside person uploads through. */
  upload_links: boolean;
  /** Days a file stays in Trash before it may be deleted permanently. Nothing is deleted by itself. */
  trash_days: number;
  /** File endings this agency refuses on top of the product's list. */
  blocked_types: string[];
  /** The largest file a person may add, in MB. */
  max_file_mb: number;
  /** A warning shows once this share of the storage limit is used. */
  storage_warn_percent: number;
}
export const LIBRARY_DEFAULTS: LibrarySettings = { public_links: false, guest_links: false, share_domains: [], upload_links: true, trash_days: 30, blocked_types: [], max_file_mb: 25, storage_warn_percent: 90 };
export const librarySettings = (agency: { settings?: Record<string, unknown> | null }): LibrarySettings => ({ ...LIBRARY_DEFAULTS, ...((agency.settings?.document_library ?? {}) as Partial<LibrarySettings>) });

/** Whether this address may be invited. */
export const mayInvite = (s: LibrarySettings, email: string): boolean => s.share_domains.length === 0 || s.share_domains.includes(email.split('@').pop()!.toLowerCase());

export async function saveLibrarySettings(ctx: Ctx, patch: Partial<LibrarySettings>): Promise<LibrarySettings> {
  const next = { ...librarySettings(ctx.agency), ...patch };
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{document_library}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed document library settings: ${settingWords(Object.keys(patch))}`, ip: ctx.ip });
  return next;
}
