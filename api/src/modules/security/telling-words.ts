// Whether the words on a paper give away what a tagged case is about. A consent for the whole member stays readable for everybody only while its own words say nothing: one that names a program with a tag,
// somebody who treats substance use, or such a purpose closes with the case (objects/clinical.ts, `tellsRestricted`). It only ever closes more, never less.
import { query } from '../../db/client.js';
import { SENSITIVE_WORDS } from '../health-exchange/sensitivity.js';
import { TELLS } from './part2-mode.js';

/** The rule for notifications, read by the database and here alike (PostgreSQL writes the edge of a word as \m and \M). */
const TREATMENT = new RegExp(TELLS.replace(/\\[mM]/g, '\\b'), 'i');
const SERVICE = /domestic violence|intimate partner|sexual (assault|abuse|health)|\bst[di]s?\b|abortion|psychiatr|mental health|behavioral health|safe house|human trafficking/i;
const KINDS = new Set(['sud_part2', 'sud_other', 'mental_health', 'hiv', 'genetic', 'minor_consent_service', 'reproductive_health', 'gender_affirming_care']);
const TEXTS = ['title', 'recipient_name', 'purpose', 'notes', 'expiry_event', 'ended_reason', 'consent_basis', 'document_ref', 'recording_ref', 'form_number'];
const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** `tells`: the words speak of a kind of care that a tag protects. `tags`: those of the agency's programs that the words name. */
export async function tellingWords(agencyId: string, row: Record<string, unknown>): Promise<{ tells: boolean; tags: string[] }> {
  const [more] = row.recipient_organization_id || row.template_id ? await query<{ words: string | null }>(`select concat_ws(' · ', (select name from o_organization where agency_id = $1 and id = $2), (select name from o_document_template where agency_id = $1 and id = $3)) as words`, [agencyId, row.recipient_organization_id ?? null, row.template_id ?? null]) : [];
  const texts = [...TEXTS.map((k) => row[k]), more?.words].filter((v): v is string => typeof v === 'string' && v.trim() !== ''); const said = plain(texts.join(' · '));
  const programs = texts.length ? await query<{ tag: string; names: string[] }>(`select record_tag as tag, array_remove(array[name, code] || coalesce(aliases, '{}'), null) as names from o_program where agency_id = $1 and record_tag is not null and deleted_at is null`, [agencyId]) : [];
  const tags = [...new Set(programs.filter((p) => p.names.some((n) => n.trim().length > 1 && said.includes(plain(n)))).map((p) => p.tag))];
  const all = texts.join(' · '); return { tags, tells: tags.length > 0 || ((row.categories as string[] | null) ?? []).some((k) => KINDS.has(k)) || TREATMENT.test(all) || SERVICE.test(all) || SENSITIVE_WORDS.some(([re]) => re.test(all)) };
}
