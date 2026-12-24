import { query } from '../../db/client.js';
import type { View } from './service.js';

/** What a staff member is to this member, in the member's words. A job title or system role is never shown to a member or helper. */
export async function teamRole(view: View): Promise<(userId: string | null | undefined) => string | null> {
  const es = view.lang === 'es';
  const rows = await query<{ user_id: string }>(
    `select user_id from o_care_team_member where agency_id = $1 and member_id = $2 and user_id is not null and deleted_at is null and coalesce(active, true)`,
    [view.agency.id, view.member.id]);
  const team = new Set(rows.map((r) => r.user_id));
  return (userId) => {
    if (!userId) return null;
    if (userId === view.member.care_manager_id) return es ? 'coordinación de atención' : 'care manager';
    if (userId === view.member.backup_care_manager_id) return es ? 'coordinación de atención, suplente' : 'backup care manager';
    return team.has(userId) ? (es ? 'equipo de atención' : 'care team') : null;
  };
}
