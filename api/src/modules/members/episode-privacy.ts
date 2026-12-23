// Whether an Episode is sensitive, and why (MEMB-060, PORT-075, PORT-092). No new rule about what is private: staff mark it, or
// what the chart already restricts says so: a restricted note (its reason), or a restricted diagnosis of a kind a payer or
// another person gets only with the member's permission (the health exchange's categories, as the billing review uses them).
// TODO when area/programs is on main: a domestic violence group, with that module's own check.
import { openTags } from '../../db/scope.js';
import { query } from '../../db/client.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { categoryOf, TAG_KIND } from '../health-exchange/sensitivity.js';

/** Kinds that are not shown to a helper without the member's permission for that kind. */
const PRIVATE: DisclosureCategory[] = ['sud_part2', 'sud_other', 'mental_health', 'hiv', 'genetic', 'minor_consent_service', 'reproductive_health', 'gender_affirming_care'];

export interface EpisodePrivacy {
  /** The kinds of information a permission has to cover. Empty when nothing is private. */
  categories: DisclosureCategory[];
  /** The member consented to it alone as a minor: it is never shown to a helper. */
  never: boolean;
}

/** The sensitive Episodes of one member. An Episode that is not in the map is not sensitive. */
export async function sensitiveEpisodes(agencyId: string, memberId: string): Promise<Map<string, EpisodePrivacy>> {
  const found = new Map<string, Set<DisclosureCategory>>();
  const add = (episode: string, category: DisclosureCategory) => found.set(episode, (found.get(episode) ?? new Set()).add(category));
  const [marked, notes, diagnoses, tagged] = await openTags('case privacy', () => Promise.all([
    query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive`, [agencyId, memberId]),
    query<{ episode_id: string; restriction_reason: string | null }>(`select distinct episode_id, restriction_reason from o_note where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive and episode_id is not null and coalesce(status, '') <> 'entered_in_error'`, [agencyId, memberId]),
    query<{ episode_id: string; code: string | null; description: string | null }>(`select episode_id, code, description from o_diagnosis where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive and episode_id is not null`, [agencyId, memberId]),
    query<{ id: string; tags: string[] }>(`select id, sensitive_tags as tags from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive_tags is not null
      union all select episode_id, sensitive_tags from o_note where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive_tags is not null and episode_id is not null`, [agencyId, memberId]),
  ]));
  for (const row of tagged) for (const tag of row.tags) add(row.id, TAG_KIND[tag] ?? 'general_medical');
  // Marked by hand: medical information at least.
  for (const row of marked) add(row.id, 'general_medical');
  for (const row of notes) add(row.episode_id, row.restriction_reason === 'part2' ? 'sud_part2' : row.restriction_reason === 'minor_consent' ? 'minor_consent_service' : 'general_medical');
  for (const row of diagnoses) {
    const kind = categoryOf({ kind: 'problem', name: row.description ?? '', code: row.code ?? undefined, system: 'icd10', sensitive: true, data: {} } as Parameters<typeof categoryOf>[0]);
    add(row.episode_id, (PRIVATE as string[]).includes(kind) ? (kind as DisclosureCategory) : 'general_medical');
  }
  return new Map([...found].map(([id, categories]) => [id, { categories: [...categories], never: categories.has('minor_consent_service') }]));
}
