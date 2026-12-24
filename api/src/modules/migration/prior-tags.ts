// A restricted record of the prior system is as closed as one written here, from the moment it is imported: its sensitivity gives it the sensitive tags of
// platform/sensitive.ts, so the database keeps it back and seals its words and its file, and a sharing check knows which kind of information it is.
// Precedent: Salesforce Data Loader with Shield field restrictions, where a loaded row meets the rules of the org at once (MIGR-049).
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { tagKeyReady } from '../../db/tags.js';
import { TAG_KEYS, type SensitiveTag } from '../../platform/sensitive.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { part2Mode, part2ModeSql } from '../security/part2-mode.js';

/** One label of an old system can cover two kinds: the record then gets the tags of both. "Other restricted" names no kind, so it stays restricted until a person tags it. */
const TAGS: Record<string, SensitiveTag[]> = { sud_part2: ['part2'], minor_consent: ['minor_consent'], reproductive: ['sensitive_service', 'abortion'], gender_affirming: ['sensitive_service'], mental_health: ['mental_health'], hiv: ['hiv'] };
/** What a permission to share has to cover. */
export const PRIOR_KIND: Record<string, DisclosureCategory> = { sud_part2: 'sud_part2', minor_consent: 'minor_consent_service', reproductive: 'reproductive_health', gender_affirming: 'gender_affirming_care', mental_health: 'mental_health', hiv: 'hiv' };

/** The tags a prior record takes. The one for substance use treatment exists only at an agency in Part 2 mode; until then such a record is restricted and the privacy officer is asked. */
export async function tagsOfPrior(agencyId: string, row: Record<string, unknown>): Promise<SensitiveTag[]> {
  const tags = TAGS[String(row.sensitivity ?? 'none')] ?? []; if (!tags.length || !row.member_id || !tagKeyReady()) return []; if (!tags.includes('part2')) return tags;
  const [a] = await query<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [agencyId]); return part2Mode(a?.settings) ? tags : [];
}

/** After an import wrote one: its file is sealed like its words, and it has at least the tags of the record it stands beside (an earlier version). */
export async function closePrior(agencyId: string, id: string, atLeast: readonly string[] = []): Promise<void> {
  const [r] = await query<{ sha256: string | null; tags: string[] | null; sensitivity: string | null }>(`select sha256, sensitive_tags as tags, sensitivity from o_legacy_record where agency_id = $1 and id = $2`, [agencyId, id]); if (!r) return;
  const all = TAG_KEYS.filter((t) => r.tags?.includes(t) || atLeast.includes(t)); const { systemCtx } = await import('../workflow/store.js');
  if (all.length > (r.tags?.length ?? 0)) { const { setTags } = await import('../security/sensitive-records.js'); await setTags(await systemCtx(agencyId), 'legacy_record', id, all); }
  else if (all.length && r.sha256) { const { sealBlobs } = await import('../documents/storage.js'); await sealBlobs(agencyId, [r.sha256]); }
  if (r.sensitivity === 'sud_part2' && !all.includes('part2')) { const { part2Arrived } = await import('../security/part2-mode.js'); await part2Arrived(await systemCtx(agencyId)); }
}

/** Restricted records imported before their type could carry a tag, before the server had its key or before the agency turned on Part 2 mode. */
export async function priorTagsCatchUp(): Promise<number> {
  if (!tagKeyReady()) return 0; const { across } = await import('../../db/scope.js'); let done = 0;
  const waiting = await across('jobs', () => openTags('inherit', () => query<{ id: string; agency_id: string; member_id: string; sensitivity: string }>(`select t.id, t.agency_id, t.member_id, t.sensitivity from o_legacy_record t where t.deleted_at is null and t.member_id is not null and t.sensitive_tags is null and (t.sensitivity = any($1) or (t.sensitivity = 'sud_part2' and ${part2ModeSql('t.agency_id')}))`, [Object.keys(TAGS).filter((k) => k !== 'sud_part2')])));
  for (const r of waiting) await inAgency(r.agency_id, () => openTags('inherit', async () => { const tags = await tagsOfPrior(r.agency_id, r); if (tags.length) { await closePrior(r.agency_id, r.id, tags); done++; } }));
  return done;
}
