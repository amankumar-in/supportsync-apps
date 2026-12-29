// A paper that holds what a member of 12 to 17 gave or said alone is closed to parents and helpers. Whether it does is read from the record behind it (`recordsSayAloneSql` in minor-rules.ts), and that record can be
// deleted, corrected, replaced or taken off the file. So the answer is written on the paper itself the first time it is yes, goes to every file made from it, and is never taken off: when the source is gone, the paper stays closed.
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { badRequest } from '../../lib/errors.js';
import { an } from '../../lib/words.js';
import { getObject } from '../../platform/registry.js';
import { paperAloneSql, recordsSayAloneSql, rules } from './minor-rules.js';

/** Marks one paper: because of its records, or because a paper it was made from is closed. */
export async function keepClosed(agencyId: string, id: string, from: string[] = []): Promise<void> {
  await openTags('case privacy', () => query(`update o_document d set said_alone = true where d.agency_id = $1 and d.id = $2 and d.said_alone is not true
    and (${recordsSayAloneSql('d')} or exists (select 1 from o_document s where s.agency_id = d.agency_id and s.id = any($3::uuid[]) and ${paperAloneSql('s')}))`, [agencyId, id, from]));
}

/** Marks every paper of a plan form, after each change of it. */
export async function keepFormClosed(agencyId: string, formId: string): Promise<void> {
  await openTags('case privacy', () => query(`update o_document d set said_alone = true where d.agency_id = $1 and d.said_alone is not true
    and d.id in (select unnest(array[f.final_document_id, f.filled_document_id]) from o_plan_form f where f.agency_id = $1 and f.id = $2 union select document_id from doc_link where agency_id = $1 and object = 'plan_form' and record_id = $2) and ${recordsSayAloneSql('d')}`, [agencyId, formId]));
}

/** Marks the paper of a consent, after each change of it. */
export async function keepConsentClosed(agencyId: string, consentId: string): Promise<void> {
  await openTags('case privacy', () => query(`update o_document d set said_alone = true where d.agency_id = $1 and d.said_alone is not true
    and d.id in (select c.document_id from o_consent c where c.agency_id = $1 and c.id = $2 union select r.signed_document_id from o_consent c join o_signature_request r on r.agency_id = c.agency_id and r.id = c.signature_request_id where c.agency_id = $1 and c.id = $2) and ${recordsSayAloneSql('d')}`, [agencyId, consentId]));
}

interface Filed { id: string; number: string; name: string; description: string | null; source: string | null; kind: string; sha256: string; member_id: string | null; closed: boolean | null; young: boolean | null; forms: number }
/** Made out of other documents, by what the file says about itself. */
const JOINED = /^\d+ documents? joined for signing: (.*)\.$/s; const PICTURE = /^PDF copy of “(.*)” made for signing\.$/s;
/** Which files a file was made from, as far as that can still be found, and whether all of them were. */
function madeFrom(d: Filed, all: Filed[], versions: Map<string, string[]>): { from: Filed[]; whole: boolean } | null {
  const own = all.filter((x) => x.id !== d.id && x.member_id === d.member_id);
  if (d.source === 'pages') { const numbers: string[] = d.description?.match(/\b[A-Z]+-\d+\b/g) ?? []; const from = all.filter((x) => numbers.includes(x.number)); return { from, whole: numbers.length > 0 && from.length === new Set(numbers).size }; }
  if (d.source === 'copy') { const from = all.filter((x) => x.id !== d.id && (x.sha256 === d.sha256 || versions.get(x.id)?.includes(d.sha256))); return { from, whole: from.some((x) => x.source !== 'copy') }; }
  const joined = JOINED.exec(d.description ?? '')?.[1]; if (joined !== undefined) { const from = own.filter((x) => joined.includes(x.name)); return { from, whole: from.length >= Number.parseInt(d.description!, 10) }; }
  const picture = PICTURE.exec(d.description ?? '')?.[1]; if (picture !== undefined) { const from = own.filter((x) => x.name === picture); return { from, whole: from.length > 0 }; }
  return null;
}

/** What was on file before papers were marked: the papers themselves, also when their record is deleted, and every file made from them. Where a file about a member of 12 to 17 was made from something that can't be found any more, it is closed. */
export async function keepAllClosed(): Promise<number> {
  let marked = 0;
  for (const a of await query<{ id: string }>(`select id from agency`)) await inAgency(a.id, () => openTags('case privacy', async () => {
    const mark = async (ids: string[]) => { if (ids.length) marked += (await query(`update o_document set said_alone = true where agency_id = $1 and id = any($2::uuid[]) and said_alone is not true returning id`, [a.id, ids])).length; };
    await mark((await query<{ id: string }>(`select d.id from o_document d where d.agency_id = $1 and d.said_alone is not true and ${recordsSayAloneSql('d')}`, [a.id])).map((d) => d.id));
    // Everything about whoever has such a paper or was 12 to 17 when the file came, and what lost its member.
    const all = await query<Filed>(`select d.id, d.number, d.name, d.description, d.source, d.kind, d.sha256, d.member_id, d.said_alone as closed, (select count(*)::int from doc_link l join o_plan_form f on f.agency_id = l.agency_id and f.id = l.record_id where l.agency_id = d.agency_id and l.document_id = d.id and l.object = 'plan_form') + (select count(*)::int from o_plan_form f where f.agency_id = d.agency_id and (f.final_document_id = d.id or f.filled_document_id = d.id)) as forms,
        (d.created_at >= m.date_of_birth + interval '${rules.ownConsentAge} years' and d.created_at < m.date_of_birth + interval '${rules.adultAge} years') as young
      from o_document d left join o_member m on m.agency_id = d.agency_id and m.id = d.member_id where d.agency_id = $1 and (d.member_id is null or d.said_alone is true
        or (d.created_at >= m.date_of_birth + interval '${rules.ownConsentAge} years' and d.created_at < m.date_of_birth + interval '${rules.adultAge} years') or exists (select 1 from o_document c where c.agency_id = d.agency_id and c.member_id = d.member_id and c.said_alone is true))`, [a.id]);
    if (!all.some((d) => d.closed || d.young)) return;
    const versions = new Map<string, string[]>(); for (const v of await query<{ document_id: string; sha256: string }>(`select document_id, sha256 from doc_version where agency_id = $1 and document_id = any($2::uuid[])`, [a.id, all.map((d) => d.id)])) versions.set(v.document_id, [...(versions.get(v.document_id) ?? []), v.sha256]);
    const signed = new Map((await query<{ made: string; from: string }>(`select signed_document_id as made, document_id as from from o_signature_request where agency_id = $1 and signed_document_id is not null and document_id is not null`, [a.id])).map((r) => [r.made, r.from]));
    // Taken off a form or consent, or replaced there: the history says so, but not always whether that one was private, so the file is closed.
    const taken = new Set((await query<{ id: string }>(`select record_id as id from audit_log where agency_id = $1 and object = 'document' and action = 'document_unlink' and summary = any($2::text[])
      union select v.old from audit_log l cross join lateral (values (l.changes->'document_id'->>'from'), (l.changes->'final_document_id'->>'from'), (l.changes->'filled_document_id'->>'from')) v(old) where l.agency_id = $1 and l.object in ('plan_form', 'consent') and v.old is not null`,
      [a.id, ['plan_form', 'consent'].map((o) => `Removed from ${an(getObject(o)!.label.toLowerCase())}`)])).map((r) => r.id));
    for (let more = true; more;) {
      more = false; const same = new Set(all.filter((d) => d.closed).flatMap((d) => [d.sha256, ...(versions.get(d.id) ?? [])])); const closed = new Set(all.filter((d) => d.closed).map((d) => d.id));
      for (const d of all) {
        if (d.closed) continue; const made = madeFrom(d, all, versions);
        // A finished plan form whose form nobody finds.
        const lost = Boolean(d.young) && ((made !== null && !made.whole) || (d.source === 'generated' && ['form_final', 'copy_sheet'].includes(d.kind) && d.forms === 0) || taken.has(d.id));
        if (same.has(d.sha256) || closed.has(signed.get(d.id) ?? '') || made?.from.some((x) => x.closed) || lost) { d.closed = true; more = true; }
      }
    }
    await mark(all.filter((d) => d.closed).map((d) => d.id));
  }));
  return marked;
}

/** Refuses to send such a paper to one of the member's parents or helpers, known by name, email or number. A social worker is no helper of this kind. */
export async function refuseHelper(agencyId: string, memberId: string, documentId: string, to: Array<string | null | undefined>): Promise<void> {
  const [closed] = await openTags('case privacy', () => query(`select 1 from o_document d where d.agency_id = $1 and d.id = $2 and ${paperAloneSql('d')}`, [agencyId, documentId])); if (!closed) return;
  const plain = (s: unknown) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim(); const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '').slice(-10);
  const people = await query<{ name: string; email: string | null; phone: string | null }>(`select concat_ws(' ', first_name, last_name) as name, email, phone from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null and relationship is distinct from 'social_worker'`, [agencyId, memberId]);
  const given = to.map(plain).filter(Boolean);
  if (people.some((p) => given.some((t) => (plain(p.name) && t.includes(plain(p.name))) || (plain(p.email) && t.includes(plain(p.email))) || (digits(p.phone).length === 10 && digits(t) === digits(p.phone))))) throw badRequest('This document holds what the member said in private. A parent or helper can’t get it.');
}
