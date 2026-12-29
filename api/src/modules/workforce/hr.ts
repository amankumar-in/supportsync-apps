// Who does HR's work: accepting documents, hiring checks, exclusion list matches. HR first, then the director, then the administrator of an agency that has neither.
// Precedent: the approval chain of BambooHR, where the next person in line decides while the first is away or is the one it is about.
import { query } from '../../db/client.js';
import { ableTo } from '../../platform/by-role.js';
import { awaySql } from '../casework/caseload-fields.js';

export const HR_LINE = ['hr', 'executive_director', 'agency_admin'];

/** The people whose turn it is: everybody in HR who is here, or else the next in line. Never the person it is about (`not`). When everybody is away the line stands as it is. */
export async function hrPeople(agencyId: string, not?: string | null): Promise<string[]> {
  const able = await ableTo(agencyId, 'credentialing.manage', { first: HR_LINE, not }); if (able.length < 2) return able;
  const rows = new Map((await query<{ user_id: string; roles: string[]; away: boolean }>(`select m.user_id, held_role_keys(m.agency_id, m.user_id) as roles, ${awaySql('m.agency_id', 'm.user_id')} as away from membership m where m.agency_id = $1 and m.user_id = any($2::text[])`, [agencyId, able])).map((r) => [r.user_id, r]));
  const turn = (ids: string[]) => { for (const key of HR_LINE) { const of = ids.filter((id) => rows.get(id)?.roles.includes(key)); if (of.length) return of; } return ids; };
  const here = able.filter((id) => !rows.get(id)?.away); return turn(here.length ? here : able);
}
export const hrFor = async (agencyId: string, not?: string | null): Promise<string | null> => (await hrPeople(agencyId, not))[0] ?? null;
