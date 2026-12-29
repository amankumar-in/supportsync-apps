// What the cards of a member's first page say: a hospital stay that is being followed up, what happened last, the next visit, health in three lines and the people
// around the member. Every part is read with the person's own access, so a card never says what its own list would keep back.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { daysBetween } from '../clinical/rules.js';
import { ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords, RESTRICTED } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';

type Filter = { field: string; op: 'eq' | 'in' | 'gte' | 'is_empty' | 'is_not_empty'; value?: unknown };
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const stamp = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)) : '');
/** Formatted words as plain ones, short enough for two lines. */
const plain = (v: unknown, max = 220) => {
  const s = String(v ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, s.lastIndexOf(' ', max))}…` : s;
};

export async function overviewCards(ctx: Ctx, memberId: string) {
  const member = await getRecord(ctx, 'member', memberId); const today = agencyToday(ctx); const mine: Filter = { field: 'member_id', op: 'eq', value: memberId };
  const list = async (object: string, filters: Filter[], sort?: { field: string; dir: 'asc' | 'desc' }, pageSize = 20): Promise<RecordRow[]> => {
    if (!ctx.can(`${object}.view`)) return [];
    const rows = await listRecords(ctx, object, { filters: [mine, ...filters], ...(sort ? { sort: [sort] } : {}), pageSize }).then((r) => r.records).catch(ifMissing([] as RecordRow[]));
    return rows.filter((r) => (r._labels as Record<string, string> | undefined)?.episode_id !== RESTRICTED);
  };

  const [stays, notes, attempts, talks, papers, visits, diagnoses, medicines, results, contacts, team] = await Promise.all([
    list('transition_event', [{ field: 'status', op: 'eq', value: 'open' }], { field: 'admit_date', dir: 'desc' }, 1),
    list('note', [{ field: 'status', op: 'in', value: ['signed', 'amended', 'pending_cosign'] }], { field: 'service_date', dir: 'desc' }, 3),
    list('outreach_attempt', [], { field: 'attempted_at', dir: 'desc' }, 3),
    list('conversation', [{ field: 'last_inbound_at', op: 'is_not_empty' }], { field: 'last_message_at', dir: 'desc' }, 3),
    list('document', [{ field: 'error_at', op: 'is_empty' }], { field: 'created_at', dir: 'desc' }, 20),
    list('calendar_event', [{ field: 'start_at', op: 'gte', value: `${today}T00:00:00` }, { field: 'status', op: 'in', value: ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'] }], { field: 'start_at', dir: 'asc' }, 1),
    list('diagnosis', [{ field: 'status', op: 'eq', value: 'active' }], { field: 'is_primary', dir: 'desc' }, 8),
    list('medication', [{ field: 'status', op: 'eq', value: 'active' }], { field: 'start_date', dir: 'desc' }, 50),
    list('lab_result', [{ field: 'flag', op: 'is_not_empty' }], { field: 'collected_on', dir: 'desc' }, 10),
    list('member_contact', [{ field: 'revoked_on', op: 'is_empty' }], undefined, 10),
    list('care_team_member', [{ field: 'active', op: 'eq', value: true }], { field: 'is_primary', dir: 'desc' }, 10),
  ]);

  const s = stays[0]; let stay = null;
  if (s) {
    // The day by which the screening is asked for is the day of its task.
    const [screen] = await query<{ due: string | null }>(`select to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and source_key like $2 and deleted_at is null and status not in ('done', 'canceled') limit 1`, [ctx.agency.id, `%:${String(s.id)}:screen`]);
    const admit = day(s.admit_date); const discharge = day(s.discharge_date);
    stay = {
      id: String(s.id), type: String(s.type ?? ''), facility: s.facility ? String(s.facility) : null, reason: s.reason ? String(s.reason) : null, admit, discharge,
      nights: admit && discharge ? daysBetween(admit, discharge) : null, learned: day(s.learned_on) ?? day(s.created_at),
      contact: { done: day(s.follow_up_done_on), due: day(s.follow_up_due) },
      screen: { done: day(s.screened_on), due: screen?.due ?? null },
      visit: { done: day(s.pcp_visit_on), due: day(s.visit_due) },
    };
  }

  const said = [
    ...notes.map((n) => ({ kind: 'note' as const, id: String(n.id), at: day(n.service_date) ?? '', method: (n.contact_method as string | null) ?? null, type: (n.type as string | null) ?? null, by: (n.author_id as string | null) ?? null, words: plain(n.narrative), title: null as string | null, to: `/notes/${String(n.id)}` })),
    ...attempts.map((a) => ({ kind: 'attempt' as const, id: String(a.id), at: stamp(a.attempted_at), method: (a.method as string | null) ?? null, type: (a.outcome as string | null) ?? null, by: (a.staff_id as string | null) ?? null, words: plain(a.comment), title: null, to: `/o/member/${memberId}?tab=calls` })),
    ...talks.map((c) => ({ kind: 'message' as const, id: String(c.id), at: stamp(c.last_message_at), method: (c.channel as string | null) ?? null, type: null, by: null, words: plain(c.last_preview), title: c.subject ? String(c.subject) : null, to: `/inbox?thread=${String(c.id)}` })),
    // The locked copy that the product makes of a finished record is that record again, not a paper that came.
    // A paper stands on its own day, as in the list of documents; one that is still out for a signature has not come yet.
    ...papers.filter((d) => d.kind !== 'record_copy' && !['out', 'sent', 'viewed', 'partly_signed'].includes(String(d.signature_status ?? ''))).map((d) => ({ kind: 'paper' as const, id: String(d.id), at: day(d.document_date) ?? stamp(d.created_at), method: null, type: (d.category as string | null) ?? null, by: null, words: '', title: String(d.name ?? 'Document').replace(/\.(json|xml|hl7|txt|pdf|docx?|xlsx?|csv|jpe?g|png|heic|tiff?)$/i, ''), to: `/o/member/${memberId}?tab=documents` })),
  ].filter((x) => x.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);

  const visit = visits[0] ? (() => {
    const v = visits[0]; const at = String(v.location_type ?? '');
    const home = at === 'member_home' && !((member._masked ?? []) as string[]).includes('street') ? [member.street, member.city].filter(Boolean).join(', ') : '';
    return { id: String(v.id), start_at: stamp(v.start_at), all_day: v.all_day === true, name: String((v._labels as Record<string, string> | undefined)?.appointment_type_id ?? v.title ?? 'Visit'), where: home || (v.location_notes ? String(v.location_notes) : null), staff_id: (v.staff_id as string | null) ?? null };
  })() : null;

  const recent = addDays(today, -30); const flagged = results.find((r) => String(r.flag) !== 'normal' && (day(r.collected_on) ?? '') >= addDays(today, -365));
  const health = ctx.can('diagnosis.view') || ctx.can('medication.view') || ctx.can('lab_result.view') ? {
    // Illnesses first, then housing and other social needs (the Z codes).
    conditions: ctx.can('diagnosis.view') ? [...diagnoses].sort((a, b) => Number(/^Z/i.test(String(a.code ?? ''))) - Number(/^Z/i.test(String(b.code ?? '')))).map((d) => ({ name: String(d.description ?? d.code ?? ''), code: d.code ? String(d.code) : null })).filter((d) => d.name) : null,
    medicines: ctx.can('medication.view') ? { count: medicines.length, changed: day(medicines.find((m) => (day(m.start_date) ?? '') >= recent)?.start_date) } : null,
    result: flagged ? { name: String(flagged.test_name ?? 'Result'), // The unit and how it was taken stand with the result on Orders and results; a percent sign stays, it is part of the number.
      value: flagged.unit === '%' ? `${String(flagged.value ?? '')}%` : String(flagged.value ?? ''), flag: String(flagged.flag), on: day(flagged.collected_on) } : null,
  } : null;

  return {
    today, stay, latest: said, visit, health,
    contacts: contacts.filter((c) => !c.valid_until || day(c.valid_until)! >= today).map((c) => ({ id: String(c.id), name: [c.first_name, c.last_name].filter(Boolean).join(' '), relationship: (c.relationship as string | null) ?? null, authorized: c.may_discuss === true, phone: c.phone && !((c._masked ?? []) as string[]).includes('phone') ? String(c.phone) : null })),
    team: team.map((t) => ({ id: String(t.id), user_id: (t.user_id as string | null) ?? null, name: t.name ? String(t.name) : null, role: (t.role as string | null) ?? null, organization: t.organization_name ? String(t.organization_name) : null, phone: t.phone && !((t._masked ?? []) as string[]).includes('phone') ? String(t.phone) : null })),
  };
}

defineAction({
  name: 'get_member_overview', title: 'See what a member’s first page shows', effect: 'read', permission: ['member.view'],
  description: 'A hospital stay being followed up, the latest contacts and papers, the next visit, health in brief and the people around the member.',
  input: z.object({ member_id: z.uuid().describe('The member') }),
  run: (ctx, i) => overviewCards(ctx, i.member_id),
});
