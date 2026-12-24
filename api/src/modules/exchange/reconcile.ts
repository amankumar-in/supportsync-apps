// Comparing a return file with billing. The contacts a file reports for its period and the services billed for the
// same period come from one service record, so they should tell the same story. This lists where they do not:
// a reported contact with no charge, a charge that is held or not yet sent, and a billed service that the file
// does not carry. It changes nothing; each difference links to the record where a person fixes it.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { isEcmSql } from '../casework/program-rules.js';
import { NOT_A_CONTACT } from '../clinical/note-rules.js';
import { contactsOf, type CountedContact, type NotCounted } from './contacts.js';
import { ecmCasesFor } from './outbound.js';

export interface Difference {
  code: 'not_signed' | 'no_charge' | 'held' | 'not_on_claim' | 'claim_not_sent' | 'billed_not_reported' | 'billed_member_not_in_file';
  date: string; what: string; message: string;
  /** Where to fix it. */
  link: { path: string; label: string };
}
export interface MemberCompare {
  memberId: string; member: string; inFile: boolean; reported: number; billedAndSent: number; notBillable: number; differences: Difference[];
}
export interface Reconciliation {
  fileId: string; kind: string; periodStart: string; periodEnd: string; canCompare: boolean; why: string | null;
  totals: { reported: number; billedAndSent: number; notBillable: number; differences: number; membersWithDifferences: number; members: number };
  byCode: Array<{ code: Difference['code']; label: string; count: number }>;
  members: MemberCompare[];
}

const CODE_LABEL: Record<Difference['code'], string> = {
  not_signed: 'Not reported: the note is not signed', no_charge: 'Reported, but there is no charge', held: 'Reported, but the charge is on hold', not_on_claim: 'Reported, but the charge is not on a claim yet',
  claim_not_sent: 'Reported, but the claim has not been sent', billed_not_reported: 'Billed, but not in this file', billed_member_not_in_file: 'Billed, but the member is not in this file',
};
const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
const METHOD: Record<string, string> = { in_person: 'in person', phone: 'by phone', video: 'by video', text: 'by text', email: 'by email', street: 'street outreach', home: 'home visit', letter: 'by letter', mail: 'by mail' };
const how = (method: string | null) => (method ? METHOD[method] ?? method.replace(/_/g, ' ') : 'method not recorded');

const WHY: Record<Exclude<NotCounted, 'unsigned' | 'without_member' | 'same_contact'>, string> = {
  outreach: 'This charge comes from an outreach note. The file counts outreach from the outreach attempts, so record the attempt.', before_start: 'This charge comes from a contact before ECM started. The file counts it as outreach only when an outreach attempt is recorded.',
  after_end: 'This charge comes from a contact after ECM ended. Check the closing date or the date of the contact.',
};
interface Line { id: string; number: string; member_id: string; note_id: string | null; outreach_attempt_id: string | null; date: string; status: string; hold_reason: string | null; hold_detail: string | null; non_billable_reason: string | null; claim_id: string | null; claim_number: string | null; claim_status: string | null; code: string | null }

/** Compares what an ECM return file, outreach tracker or Community Supports return file reports with what was billed for its period. */
export async function reconcile(ctx: Ctx, fileId: string): Promise<Reconciliation> {
  const [file] = await query<{ id: string; kind: string; direction: string; payer_id: string | null; period_start: string | null; period_end: string | null }>(
    `select id, kind, direction, payer_id, to_char(period_start, 'YYYY-MM-DD') as period_start, to_char(period_end, 'YYYY-MM-DD') as period_end from o_exchange_file where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, fileId]);
  if (!file) throw notFound('File');
  if (file.direction !== 'outbound' || !['ECM_RTF', 'OUTREACH', 'CS_RTF'].includes(file.kind)) throw badRequest('Only a return file or an outreach tracker can be compared with billing.');
  const empty = { reported: 0, billedAndSent: 0, notBillable: 0, differences: 0, membersWithDifferences: 0, members: 0 };
  const base = { fileId, kind: file.kind, periodStart: file.period_start ?? '', periodEnd: file.period_end ?? '' };
  if (!file.payer_id || !file.period_start || !file.period_end) return { ...base, canCompare: false, why: 'The file has no plan or period, so there is nothing to compare it with.', totals: empty, byCode: [], members: [] };
  const tz = ctx.agency.timezone || 'America/Los_Angeles';
  const program = file.kind === 'CS_RTF' ? `p.type = 'cs'` : isEcmSql('p');
  const args = [ctx.agency.id, file.payer_id, file.period_start, file.period_end];
  const rows = await query<{ member_id: string; member_label: string | null; excluded: boolean }>(`select member_id, member_label, excluded from exchange_file_row where file_id = $1 and member_id is not null`, [fileId]);
  const inFile = new Set(rows.filter((r) => !r.excluded).map((r) => r.member_id));
  const leftOut = new Set(rows.filter((r) => r.excluded && !inFile.has(r.member_id)).map((r) => r.member_id));

  // What the file reports. The ECM return file counts contacts by its own rule (contacts.ts); the tracker lists the outreach attempts up to the enrollment;
  // the Community Supports file is compared with the notes of its cases.
  // The file covers the contacts of restricted cases as well, so the comparison counts them; it names no program.
  const found: CountedContact[] = await openTags('plan and state figures', async () => file.kind === 'ECM_RTF' ? await contactsOf(ctx.agency.id, tz, await ecmCasesFor(ctx.agency.id, file.payer_id!, file.period_start!, file.period_end!), file.period_start!, file.period_end!)
    : file.kind === 'CS_RTF' ? await query<CountedContact>(
    `select 'note' as kind, n.id, n.episode_id, n.member_id, n.service_date::text as date, n.contact_method as method, n.number, n.status, n.billable, case when n.status = 'pending_cosign' then 'unsigned' end as why
       from o_note n join o_episode e on e.id = n.episode_id and e.deleted_at is null join o_program p on p.id = e.program_id
      where n.agency_id = $1 and n.deleted_at is null and e.payer_id = $2 and p.type = 'cs' and n.status in ('signed', 'amended', 'pending_cosign') and coalesce(n.encounter_status, 'completed') = 'completed' and coalesce(n.type, '') <> all($5::text[]) and n.service_date between $3::date and $4::date`, [...args, NOT_A_CONTACT])
    : await query<CountedContact>(
    `select 'attempt' as kind, o.id, o.episode_id, o.member_id, to_char((o.attempted_at at time zone $5)::date, 'YYYY-MM-DD') as date, o.method, null::text as number, o.outcome as status, o.billable, null::text as why
       from o_outreach_attempt o join o_episode e on e.id = o.episode_id and e.deleted_at is null join o_program p on p.id = e.program_id
      where o.agency_id = $1 and o.deleted_at is null and e.payer_id = $2 and ${isEcmSql('p')} and coalesce(o.method, '') <> 'mass' and coalesce(o.not_billable_reason, '') <> 'no_contact_consent' and (o.attempted_at at time zone $5)::date between $3::date and $4::date
        and (e.enrolled_on is null or (o.attempted_at at time zone $5)::date <= e.enrolled_on)
        and not exists (select 1 from o_outreach_attempt x where x.corrects_id = o.id and x.deleted_at is null)`, [...args, tz]));
  const contacts = found.filter((c) => !c.why || c.why === 'unsigned'); const whyNot = new Map(found.filter((c) => c.why && c.why !== 'unsigned').map((c) => [c.id, c.why!]));
  const lines = await query<Line>(
    `select l.id, l.number, l.member_id, l.note_id, l.outreach_attempt_id, to_char(l.service_date, 'YYYY-MM-DD') as date, l.status, l.hold_reason, l.hold_detail, l.non_billable_reason, l.claim_id, c.number as claim_number, c.status as claim_status,
            nullif(concat_ws(' ', l.service_code, l.modifier_1, l.modifier_2), '') as code
       from o_service_line l left join o_claim c on c.id = l.claim_id and c.deleted_at is null left join o_program p on p.id = l.program_id
      where l.agency_id = $1 and l.deleted_at is null and l.voided_at is null and l.payer_id = $2 and l.service_date between $3::date and $4::date and (p.id is null or ${program})
        ${file.kind === 'OUTREACH' ? 'and (l.outreach_attempt_id is not null or l.is_outreach)' : ''}`, args);
  const names = new Map<string, string>(rows.map((r) => [r.member_id, r.member_label ?? '']));
  const ids = [...new Set(contacts.map((c) => c.member_id).concat(lines.map((l) => l.member_id)))].filter((id) => !names.get(id));
  if (ids.length) for (const m of await query<{ id: string; name: string }>(`select id, concat_ws(', ', last_name, first_name) as name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids])) names.set(m.id, m.name);

  const byNote = new Map(lines.filter((l) => l.note_id).map((l) => [l.note_id!, l]));
  const byAttempt = new Map(lines.filter((l) => l.outreach_attempt_id).map((l) => [l.outreach_attempt_id!, l]));
  const members = new Map<string, MemberCompare>();
  const of = (id: string) => { let m = members.get(id); if (!m) { m = { memberId: id, member: names.get(id) || 'Member', inFile: inFile.has(id), reported: 0, billedAndSent: 0, notBillable: 0, differences: [] }; members.set(id, m); } return m; };
  const matched = new Set<string>();
  const chargePath = (line: Line) => ({ path: `/billing/charges?charge=${line.id}`, label: `Open charge ${line.number}` });
  for (const c of contacts) {
    if (!inFile.has(c.member_id)) continue;
    const m = of(c.member_id);
    if (!c.why) m.reported += 1;
    const what = c.kind === 'note' ? `Note ${c.number ?? ''} (${how(c.method)})`.replace(/\s+\(/, ' (') : `Outreach attempt (${how(c.method)})`;
    const line = c.kind === 'note' ? byNote.get(c.id) : byAttempt.get(c.id);
    const notePath = { path: c.kind === 'note' ? `/notes/${c.id}` : `/o/outreach_attempt/${c.id}`, label: c.kind === 'note' ? `Open note ${c.number ?? ''}`.trim() : 'Open the outreach attempt' };
    if (line) matched.add(line.id);
    if (!line) {
      // A note that says it is not billable, and an attempt that does not count toward billing, are reported without a charge on purpose.
      if (c.billable === false) { m.notBillable += 1; continue; }
      if (c.why) { m.differences.push({ code: 'not_signed', date: c.date, what, message: 'The file does not count this contact, because its note is not signed yet. A charge is made when it is signed.', link: notePath }); continue; }
      m.differences.push({ code: 'no_charge', date: c.date, what, message: 'The file counts this contact and no charge exists for it.', link: notePath });
    } else if (line.status === 'non_billable') m.notBillable += 1;
    else if (line.status === 'held') m.differences.push({ code: 'held', date: c.date, what, message: `Charge ${line.number} is on hold${line.hold_detail ? `: ${line.hold_detail}` : line.hold_reason ? `: ${line.hold_reason.replace(/_/g, ' ')}` : ''}.`, link: chargePath(line) });
    else if (!line.claim_id) m.differences.push({ code: 'not_on_claim', date: c.date, what, message: `Charge ${line.number} is ready and not on a claim yet.`, link: chargePath(line) });
    else if (!SENT.includes(String(line.claim_status))) m.differences.push({ code: 'claim_not_sent', date: c.date, what, message: `Claim ${line.claim_number ?? ''} has not been sent yet.`, link: { path: `/billing/claims/${line.claim_id}`, label: `Open claim ${line.claim_number ?? ''}`.trim() } });
    else m.billedAndSent += 1;
  }
  // Billed services the file does not carry.
  for (const line of lines) {
    if (matched.has(line.id) || line.status === 'non_billable') continue;
    // Billed, and rightly not among the member's contacts: the service was for the member, who was not there.
    const why = whyNot.get(line.note_id ?? '') ?? whyNot.get(line.outreach_attempt_id ?? ''); if (why === 'without_member' || why === 'same_contact') { matched.add(line.id); continue; }
    const m = of(line.member_id);
    const what = `Charge ${line.number}${line.code ? ` (${line.code})` : ''}`;
    if (!inFile.has(line.member_id)) m.differences.push({ code: 'billed_member_not_in_file', date: line.date, what, message: leftOut.has(line.member_id) ? 'A service was billed in this period for a member whose row a reviewer left out of this file.' : 'A service was billed in this period for a member who has no row in this file.', link: chargePath(line) });
    else m.differences.push({ code: 'billed_not_reported', date: line.date, what, message: why ? WHY[why as keyof typeof WHY] : line.note_id || line.outreach_attempt_id ? 'This charge comes from a contact the file does not count (another case, or a contact changed after the file was built).' : 'This charge was entered by hand and has no note or outreach attempt behind it, so the file does not count it.', link: chargePath(line) });
  }
  const list = [...members.values()].map((m) => ({ ...m, differences: m.differences.sort((a, b) => a.date.localeCompare(b.date)) })).sort((a, b) => b.differences.length - a.differences.length || a.member.localeCompare(b.member));
  const all = list.flatMap((m) => m.differences);
  const codes = Object.keys(CODE_LABEL) as Array<Difference['code']>;
  return {
    ...base, canCompare: true, why: null,
    totals: { reported: list.reduce((n, m) => n + m.reported, 0), billedAndSent: list.reduce((n, m) => n + m.billedAndSent, 0), notBillable: list.reduce((n, m) => n + m.notBillable, 0), differences: all.length, membersWithDifferences: list.filter((m) => m.differences.length).length, members: list.length },
    byCode: codes.map((code) => ({ code, label: CODE_LABEL[code], count: all.filter((d) => d.code === code).length })).filter((c) => c.count > 0),
    members: list.filter((m) => m.differences.length),
  };
}
