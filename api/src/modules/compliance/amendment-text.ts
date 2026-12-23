// The words of a correction to the record, and which corrections go along when a record leaves (45 CFR 164.526(c)(1) and (d)(5)).
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { longDay } from '../../lib/words.js';
import type { RecordRow } from '../../platform/types.js';
import { textToPdf } from '../documents/pdf.js';

export interface Concerned { object: string; record_id: string; label: string; sensitive?: boolean }
export const concerned = (r: RecordRow): Concerned[] => (r.amend_records as Concerned[] | null) ?? [];
/** The four grounds on which a correction can be refused, 164.526(a)(2). */
export const AMENDMENT_GROUNDS: Record<string, string> = {
  not_ours: 'We did not create the record. The person or organization that created it can correct it.',
  not_in_record: 'The information is not part of the records we use to make decisions about you.',
  not_available: 'The law does not let us show this record to you, so it cannot be corrected on request.',
  accurate: 'We checked the record, and it is accurate and complete.',
};

/** What has to go along when the disputed or corrected record leaves, 164.526(c)(1) and (d)(5). Null when nothing does. */
export function amendmentText(r: RecordRow, only: Concerned[] = concerned(r)): string | null {
  const refused = r.amendment_decision === 'denied'; if (!r.amendment_decision || (refused && !r.disagreement && !r.amend_attach)) return null;
  const said = [r.request_note, r.amend_to ? `It should say: ${String(r.amend_to)}` : null].filter(Boolean).join('\n\n');
  return [
    `# ${refused ? 'Request for a correction' : 'Correction'} ${String(r.number)}`, `Records: ${only.map((c) => c.label).join('; ')}`, `## Request of ${longDay(r.received_on)}\n${said || 'Not recorded'}`,
    `## Decision of ${longDay(r.completed_on)}: ${refused ? 'denied' : 'accepted'}\n${refused ? `${AMENDMENT_GROUNDS[String(r.amendment_ground)] ?? ''}\n\n` : ''}${String(r.amendment_reason ?? '')}`,
    r.disagreement ? `## Statement of disagreement, ${longDay(r.disagreement_on)}\n${String(r.disagreement)}` : '', r.rebuttal ? `## Our answer to the statement\n${String(r.rebuttal)}` : '',
  ].filter(Boolean).join('\n\n');
}
/** Every correction that goes along with these records, each once. A fixed copy or a file counts as the record it was made from. */
export async function amendmentsOf(ctx: Pick<Ctx, 'agency'>, memberId: string, records: Array<{ object: string; id: string }> | 'all'): Promise<Array<{ number: string; text: string; records: Concerned[]; document_id: string | null }>> {
  const rows = await query<RecordRow>(`select id, number, request_note, amend_to, amend_records, received_on::text as received_on, completed_on::text as completed_on, amendment_decision, amendment_ground, amendment_reason, disagreement, disagreement_on::text as disagreement_on, rebuttal, amend_attach, amend_document_id
    from o_records_request where agency_id = $1 and member_id = $2 and kind = 'amendment' and amendment_decision is not null and deleted_at is null order by completed_on, number`, [ctx.agency.id, memberId]); if (!rows.length) return [];
  const ids = new Set(records === 'all' ? [] : records.map((x) => `${x.object}:${x.id}`));
  if (records !== 'all') {
    // A goal is part of its care plan, which is the record a correction names.
    const goals = records.filter((x) => x.object === 'care_plan_goal').map((x) => x.id); if (goals.length) for (const g of await query<{ id: string }>(`select distinct care_plan_id::text as id from o_care_plan_goal where agency_id = $1 and id = any($2::uuid[]) and care_plan_id is not null`, [ctx.agency.id, goals])) ids.add(`care_plan:${g.id}`);
    const files = records.filter((x) => x.object === 'document').map((x) => x.id);
    if (files.length) for (const l of await query<{ object: string; record_id: string }>(`select object, record_id from record_copy where agency_id = $1 and document_id = any($2::uuid[]) union select l.object, l.record_id::text from doc_link l join o_document d on d.id = l.document_id where l.agency_id = $1 and l.document_id = any($2::uuid[]) and d.kind = 'record_copy'`, [ctx.agency.id, files])) ids.add(`${l.object}:${l.record_id}`);
  }
  // Only the records that leave are named: another one of the same request may be private.
  return rows.flatMap((r) => {
    const going = concerned(r).filter((c) => records === 'all' || ids.has(`${c.object}:${c.record_id}`)); const text = going.length ? amendmentText(r, going) : null;
    return text ? [{ number: String(r.number), text, records: going, document_id: (r.amend_document_id as string | null) ?? null }] : [];
  });
}
export const amendmentPdf = (ctx: Pick<Ctx, 'agency'>, a: { number: string; text: string }) => textToPdf({ title: `Correction ${a.number}`, body: a.text, agencyName: ctx.agency.name, footer: a.number });

