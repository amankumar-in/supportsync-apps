// The consents, notices and proofs a program asks for, and where each stands on one case (MEMB-155). The agency chooses
// them on the program. A missing one is shown; it never holds care. Precedent: the document checklist of an enrollment in
// a case management platform.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { MEMBER_WIDE } from '../../objects/consent-types.js';

export interface CaseDocument { key: string; label: string; state: 'present' | 'declined' | 'expired' | 'missing'; on: string | null }

/** Each choice of the program's list: a consent or notice of some type, or a file of some category. */
const WANTED: Record<string, { label: string; consent?: string[]; file?: string }> = {
  ascmi: { label: 'ASCMI consent', consent: ['ascmi_ab133', 'ascmi_non_ab133'] },
  privacy_notice: { label: 'Notice of privacy practices', consent: ['privacy_notice'] },
  services: { label: 'Consent for services', consent: ['services'] },
  release_of_information: { label: 'Release of information', consent: ['release_of_information'] },
  electronic_records: { label: 'Electronic records and signatures', consent: ['electronic_records'] },
  text_messaging: { label: 'Text messages', consent: ['text_messaging'] },
  telehealth: { label: 'Telehealth', consent: ['telehealth_video', 'telehealth_audio'] },
  photo_id: { label: 'Identification', file: 'id' },
  insurance_card: { label: 'Insurance card', file: 'insurance' },
  referral: { label: 'Referral', file: 'referral' },
};

export async function caseDocuments(ctx: Ctx, episode: Record<string, unknown>): Promise<CaseDocument[]> {
  if (!episode.program_id || !ctx.can('consent.view') || !ctx.can('document.view')) return [];
  const [program] = await query<{ required: string[] | null }>(`select required_documents as required from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, episode.program_id]);
  const asked = (program?.required ?? []).filter((k) => WANTED[k]);
  if (!asked.length) return [];
  const today = agencyToday(ctx);
  const listed = () => query<{ id: string; type: string; status: string; signed_on: string | null; expires_on: string | null }>(
    `select id, type, status, signed_on::text, expires_on::text from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null order by signed_on desc nulls last, created_at desc`, [ctx.agency.id, episode.member_id]);
  // One about the whole member counts also when its words closed it with a case; one of the case itself only for whoever opened it.
  const seen = await listed(); const consents = (await openTags('consent check', listed)).filter((c) => MEMBER_WIDE.has(c.type) || seen.some((s) => s.id === c.id));
  const files = await query<{ category: string; on: string | null; expires_on: string | null }>(
    `select category, coalesce(document_date, agency_day($1, created_at))::text as on, expires_on::text from o_document where agency_id = $1 and member_id = $2 and deleted_at is null and category is not null order by 2 desc`, [ctx.agency.id, episode.member_id]);
  return asked.map((key): CaseDocument => {
    const w = WANTED[key]!; const row = (state: CaseDocument['state'], on: string | null = null) => ({ key, label: w.label, state, on });
    if (w.file) {
      const mine = files.filter((f) => f.category === w.file); const good = mine.find((f) => !f.expires_on || f.expires_on >= today);
      return good ? row('present', good.on) : mine[0] ? row('expired', mine[0].expires_on) : row('missing');
    }
    const mine = consents.filter((c) => w.consent!.includes(c.type));
    const good = mine.find((c) => ['active', 'expiring'].includes(c.status) && (!c.expires_on || c.expires_on >= today));
    if (good) return row('present', good.signed_on);
    const last = mine.find((c) => c.status !== 'not_signed' && c.status !== 'superseded');
    if (last?.status === 'declined') return row('declined', last.signed_on);
    return last ? row('expired', last.expires_on) : row('missing');
  });
}
