// Everything members sent, or did not, that waits on staff: one queue across the caseload (PORT-089). Each row shows what was
// reported beside what is verified on file. Precedent: the MyChart In Basket review queue.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';

import { visibleIds } from '../../platform/engine.js';
import { pendingChange, shown } from './changes.js';
import { staffReleases } from './releases.js';
import { todayIn, verifiedFact, type TodoRow } from './service.js';

export type Bucket = 'verify' | 'call' | 'change' | 'overdue' | 'paper' | 'explain' | 'release';
export interface QueueItem {
  id: string; type: 'todo' | 'details' | 'signature' | 'release'; bucket: Bucket; member_id: string; member_name: string; title: string; question: string | null; kind: string | null; status: string | null;
  response: TodoRow['response']; reported: string | null; on_file: string | null; responded_name: string | null; responded_as: string | null;
  due_on: string | null; responded_at: Date | null; call_requested_at: Date | null; to: string;
  /** Contact details only: each thing the member changed, what is on the record now and what they sent. */
  fields?: Array<{ label: string; now: string | null; sent: string | null }>;
}
const blank = { question: null, kind: null, status: null, response: null, reported: null, on_file: null, responded_name: null, responded_as: null, due_on: null, responded_at: null, call_requested_at: null };
const NAME = `concat_ws(' ', m.first_name, m.last_name)`;

const CATEGORY_WORDS: Record<string, string> = { general_medical: 'Medical information', health_insurance: 'Health insurance', mental_health: 'Mental health', sud_part2: 'Substance use treatment (Part 2)', sud_other: 'Other substance use', hiv: 'HIV test results', genetic: 'Genetic tests', reproductive_health: 'Reproductive health', gender_affirming_care: 'Gender-affirming care', housing: 'Housing', idd: 'Developmental disability', criminal_legal: 'Criminal legal' };

export async function staffQueue(ctx: Ctx, memberId: string | null = null): Promise<{ items: QueueItem[] }> {
  const agency = ctx.agency.id;
  const todos = await query<TodoRow & { member_name: string }>(
    `select t.*, t.due_on::text as due_on, ${NAME} as member_name from portal_todo t join o_member m on m.id = t.member_id and m.agency_id = t.agency_id and m.deleted_at is null
      where t.agency_id = $1 and ($3::uuid is null or t.member_id = $3) and (t.status in ('reported', 'call_requested') or (t.status in ('open', 'returned') and t.due_on < $2::date)) order by t.responded_at nulls last, t.due_on nulls last, t.created_at limit 500`, [agency, todayIn(ctx.agency.timezone), memberId]);
  const changes = await query<{ member_id: string; member_name: string }>(`select c.member_id, ${NAME} as member_name from portal_change c join o_member m on m.id = c.member_id and m.agency_id = c.agency_id and m.deleted_at is null where c.agency_id = $1 and c.status = 'pending' and ($2::uuid is null or c.member_id = $2) order by c.updated_at limit 200`, [agency, memberId]);
  const signing = await query<{ id: string; request_id: string; title: string; member_id: string; member_name: string; wants_paper_at: Date | null; staff_explain_needed: boolean }>(
    `select s.id, r.id as request_id, r.title, r.member_id, ${NAME} as member_name, s.wants_paper_at, s.staff_explain_needed
       from sig_signer s join o_signature_request r on r.id = s.request_id and r.agency_id = s.agency_id and r.deleted_at is null and r.status in ('sent', 'viewed', 'partly_signed') join o_member m on m.id = r.member_id and m.agency_id = r.agency_id and m.deleted_at is null
      where s.agency_id = $1 and s.status not in ('signed', 'skipped') and (s.wants_paper_at is not null or s.staff_explain_needed) order by s.wants_paper_at nulls last limit 200`, [agency]);
  const releases = await staffReleases(agency, memberId);
  const names = new Map((await query<{ id: string; name: string }>(`select m.id, ${NAME} as name from o_member m where m.agency_id = $1 and m.id = any($2::uuid[]) and m.deleted_at is null`, [agency, releases.map((r) => r.member_id)])).map((m) => [m.id, m.name]));
  const seen = await visibleIds(ctx, 'member', [...new Set([...todos, ...changes, ...signing, ...releases].map((r) => r.member_id))]);
  const papers = await visibleIds(ctx, 'signature_request', [...new Set(signing.map((r) => r.request_id))]);
  const items: QueueItem[] = [];
  const asked = (t: TodoRow) => t.response?.choice === 'needs_change' || t.response?.choice === 'change';
  for (const t of todos.filter((r) => seen.has(r.member_id))) items.push({
    ...blank, id: t.id, type: 'todo', member_id: t.member_id, member_name: t.member_name, kind: t.kind, title: t.title, question: t.question, due_on: t.due_on, status: t.status,
    bucket: t.status === 'call_requested' ? 'call' : t.status === 'reported' ? (asked(t) ? 'change' : 'verify') : 'overdue',
    response: t.response, on_file: t.fact ? shown(t.fact, await verifiedFact(agency, t.member_id, t.fact)) : null, responded_name: t.responded_name, responded_as: t.responded_as, responded_at: t.responded_at, call_requested_at: t.call_requested_at, to: `/o/member/${t.member_id}?tab=member-app`,
  });
  for (const c of changes.filter((r) => seen.has(r.member_id))) {
    const change = await pendingChange(agency, c.member_id);
    if (change) items.push({ ...blank, id: change.id, type: 'details', bucket: 'verify', member_id: c.member_id, member_name: c.member_name, title: 'New contact details', responded_at: change.at, to: `/o/member/${c.member_id}?tab=member-app`,
      fields: change.fields.map((f) => ({ label: f.label, now: f.now, sent: f.sent })),
      reported: change.fields.map((f) => `${f.label}: ${f.sent ?? 'Removed'}`).join(' · '), on_file: change.fields.map((f) => `${f.label}: ${f.now ?? 'Not recorded'}`).join(' · ') });
  }
  for (const s of signing.filter((r) => seen.has(r.member_id) && papers.has(r.request_id))) items.push({ ...blank, id: s.id, type: 'signature', bucket: s.staff_explain_needed ? 'explain' : 'paper', member_id: s.member_id, member_name: s.member_name, title: s.title, responded_at: s.wants_paper_at, to: `/documents/signing/${s.request_id}` });
  for (const r of releases.filter((x) => seen.has(x.member_id) && names.has(x.member_id))) items.push({ ...blank, id: r.id, type: 'release', bucket: 'release', member_id: r.member_id, member_name: names.get(r.member_id)!, title: 'Records to someone else', status: r.form_sent ? 'form_sent' : 'asked', responded_at: new Date(`${r.received_on}T12:00:00Z`),
    reported: `${r.recipient} (${r.contact}) · ${r.what}${r.purpose ? ` · ${r.purpose}` : ''}`, on_file: r.signed ? 'Signed release on file' : r.form_sent ? 'Release form sent, not signed' : 'No release form sent', fields: [{ label: 'Send to', now: null, sent: r.recipient }, { label: 'Fax, address or phone', now: null, sent: r.contact }, { label: 'What', now: null, sent: r.what }, { label: 'Why', now: null, sent: r.purpose }, { label: 'Kinds of information', now: null, sent: r.categories.map((c) => CATEGORY_WORDS[c] ?? c).join(', ') }, { label: 'Until', now: null, sent: r.until_on }], to: `/compliance/records/${r.id}` });
  return { items };
}
