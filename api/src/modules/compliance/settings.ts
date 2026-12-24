// The agency's compliance settings, kept with the other agency settings.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { checkPart2Mode } from '../security/part2-mode.js';
import { DEFAULTS, settingsProblem, UNCONFIRMED, type ComplianceSettings } from './rules.js';

export const resolveSettings = (settings: unknown): ComplianceSettings => ({ ...DEFAULTS, ...(((settings as { compliance?: Partial<ComplianceSettings> } | null)?.compliance) ?? {}) });
/** Read from the database: a request that just changed a setting must not use the older copy it signed in with. */
export async function settingsFor(agencyId: string): Promise<ComplianceSettings> {
  const [row] = await query<{ settings: unknown }>(`select settings from agency where id = $1`, [agencyId]);
  return resolveSettings(row?.settings);
}
export async function saveSettings(ctx: Ctx, patch: Partial<ComplianceSettings>): Promise<ComplianceSettings> {
  const before = await settingsFor(ctx.agency.id);
  const next = { ...before, ...patch };
  const problem = settingsProblem(next); if (problem) throw badRequest(problem);
  for (const id of [next.privacy_officer_id, next.backup_officer_id]) if (id && !(await active(ctx.agency.id, id))) throw badRequest('Choose a staff member.');
  if (next.privacy_officer_id && next.privacy_officer_id === next.backup_officer_id) throw badRequest('Choose a different person as backup.');
  const [held] = await query<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [ctx.agency.id]); await checkPart2Mode(ctx.agency.id, held?.settings, { ...held?.settings, compliance: next });
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{compliance}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
  const changes = Object.fromEntries((Object.keys(next) as Array<keyof ComplianceSettings>).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k])).map((k) => [k, { from: before[k], to: next[k] }]));
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: 'Compliance settings changed', changes, ip: ctx.ip, userAgent: ctx.userAgent });
  // The limits and the privacy officer reach the grievances that are open now, not only the next one.
  if (['ack_days', 'resolution_days', 'expedited_hours', 'privacy_officer_id', 'backup_officer_id'].some((k) => k in changes)) { const { systemCtx } = await import('../workflow/store.js'); await (await import('./grievances.js')).settleGrievances(await systemCtx(ctx.agency.id)).catch((e: unknown) => console.error('Grievances could not catch up', e)); }
  return next;
}
const active = async (agencyId: string, userId: string) => (await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agencyId, userId])).length > 0;

export const unconfirmed = (s: ComplianceSettings): string[] => UNCONFIRMED.filter((k) => !s.confirmed.includes(k));

/** Who gets new compliance work: the Privacy Officer, else the backup, else the first person who runs compliance. Never the person it is about. */
export async function officerFor(agencyId: string, notThese: Array<string | null | undefined> = []): Promise<string | null> {
  const s = await settingsFor(agencyId);
  const no = new Set(notThese.filter(Boolean));
  for (const id of [s.privacy_officer_id, s.backup_officer_id]) if (id && !no.has(id) && (await active(agencyId, id))) return id;
  const people = await query<{ user_id: string }>(
    `select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'compliance.manage' = any(held_permissions(m.agency_id, m.user_id))
      order by (coalesce(r.based_on, r.key) = 'privacy_officer') desc, m.created_at`, [agencyId]);
  return people.find((p) => !no.has(p.user_id))?.user_id ?? null;
}
