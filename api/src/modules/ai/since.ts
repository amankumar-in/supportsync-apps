// "Since you were last here": what other people changed on a member since this person last opened them. The app finds the changes itself, from the records and with the
// person's own access; the AI only reads the notes and messages among them and says in two or three lines what matters. Without AI the same changes stand as plain lines.
// Precedents: Epic's "Since last visit" in the storyboard, and Linear's summary of what happened while you were away.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords } from '../../platform/engine.js';
import type { Filter } from '../../platform/types.js';
import { draftKind, type Found } from './drafts.js';
import { named, type Fact, type Known } from './facts.js';
import { generate } from './generate.js';
import { memberFor, newNumbers } from './write.js';

type Row = Record<string, any>;
export interface Change { /** The record it is about. */ id: string; at: string; what: string; path: string | null; known: Known; /** The words that came with it, for the AI. */ words?: Record<string, unknown>; /** Lower stands first. */ rank: number }

/** Views with less than this between them are one stay on the page. */
const PAUSE = `interval '1 hour'`;
/** When this person last had the member open before now, or null. Moving about on the page for an hour does not move it. */
export async function lastHere(agencyId: string, userId: string, memberId: string): Promise<Date | null> {
  const [r] = await query<{ at: Date | null }>(
    `with v as (select at, lead(at, 1, $4::timestamptz) over (order by at) as next from (select at from audit_log where agency_id = $1 and object = 'member' and record_id = $2 and user_id = $3 and action = 'view' order by at desc limit 200) x)
     select max(at) as at from v where next - at >= ${PAUSE}`, [agencyId, memberId, userId, now()]);
  return r?.at ?? null;
}

/** What a colleague did. The app's own follow-ups and copies are no news. */
const byPerson = (r: Row, me: string) => r.created_by !== me && Boolean(r.created_by) && !String(r.created_by).startsWith('system');
const lower = (v: unknown) => String(v ?? '').toLowerCase(); const cut = (v: unknown, n = 1200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''));

/** What others did since then, the most telling first. Each kind is left out when this person may not see it. */
export async function changesSince(ctx: Ctx, memberId: string, since: Date): Promise<Change[]> {
  const me = ctx.user.id; const zone = ctx.agency.timezone; const today = dayIn(zone, now()); const from = since.toISOString(); const out: Change[] = [];
  const day = (v: unknown) => { const d = usDay(v instanceof Date || String(v).length > 10 ? dayIn(zone, new Date(iso(v))) : String(v)); return d.endsWith(`, ${today.slice(0, 4)}`) ? d.slice(0, -6) : d; };
  const list = async (key: string, filters: Filter[], pageSize = 8): Promise<Row[]> => (ctx.can(`${key}.view`) ? named(ctx, key, (await listRecords(ctx, key, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...filters], sort: [{ field: 'created_at', dir: 'desc' }], pageSize })).records as Row[]) : []);
  const after = (field: string): Filter => ({ field, op: 'gt', value: from }); const L = (r: Row, k: string) => String((r._labels as Row | undefined)?.[k] ?? '').trim();
  const add = (rank: number, r: Row, at: unknown, what: string, path: string | null, known: Known, words?: Record<string, unknown>) => out.push({ id: String(r.id), at: iso(at), what, path, known, words, rank });

  const [stays, notes, visits, missed, tasks, auths, checks, meds, allergies, forms, plans, referrals, files, calls] = await Promise.all([
    list('transition_event', [after('created_at')]), list('note', [after('signed_at'), { field: 'status', op: 'in', value: ['signed', 'amended'] }], 12), list('calendar_event', [after('created_at'), { field: 'start_at', op: 'gt', value: now().toISOString() }], 4),
    list('calendar_event', [after('updated_at'), { field: 'start_at', op: 'lte', value: addDays(today, 60) }, { field: 'status', op: 'in', value: ['no_show', 'cancelled_by_member', 'cancelled_by_agency'] }], 5), list('task', [after('created_at'), { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }]),
    list('authorization', [after('updated_at')], 4), list('eligibility_check', [after('created_at')], 4), list('medication', [after('updated_at')]), list('allergy', [after('created_at')], 5), list('form_response', [after('completed_at')], 6),
    list('care_plan', [after('approved_at'), { field: 'status', op: 'eq', value: 'active' }], 1), list('referral_out', [after('updated_at')], 6), list('document', [after('created_at'), { field: 'source', op: 'eq', value: 'upload' }], 5), list('outreach_attempt', [after('created_at')], 6),
  ]);
  for (const t of stays) add(1, t, t.created_at, `${L(t, 'type') || 'Hospital stay'}${t.facility ? ` at ${t.facility}` : ''}${t.discharge_date ? `, discharged ${day(t.discharge_date)}` : t.admit_date ? `, admitted ${day(t.admit_date)}` : ''}`, `/clinical/hospital-follow-ups/${t.id}`, ['plan', 'facility'].includes(String(t.source)) ? 'verified' : 'staff_entered', { reason: cut(t.reason), notes: cut(t.notes) });
  for (const n of notes) if (n.author_id !== me) add(3, n, n.signed_at, `Note by ${L(n, 'author_id') || 'a colleague'}, ${day(n.service_date)}`, `/notes/${n.id}`, 'verified', { type: L(n, 'type'), by: L(n, 'author_id'), service_date: n.service_date, narrative: cut(n.narrative), member_response: cut(n.member_response), plan: cut(n.plan) });
  for (const e of missed) if (e.updated_by !== me) add(3, e, e.updated_at, `${L(e, 'appointment_type_id') || e.title || 'Appointment'} of ${day(e.start_at)}: ${lower(L(e, 'status'))}`, `/appointments/${e.id}`, 'staff_entered', { reason: L(e, 'cancel_reason') || undefined });
  for (const v of visits) if (v.created_by !== me) add(6, v, v.created_at, `${L(v, 'appointment_type_id') || v.title || 'Appointment'} booked for ${day(v.start_at)}`, `/appointments/${v.id}`, 'staff_entered');
  for (const a of auths) { const decided = a.decision_on && ['approved', 'partial', 'denied', 'withdrawn'].includes(String(a.status)); if (a.updated_by !== me && (decided ? String(a.decision_on) >= dayIn(zone, since) : iso(a.created_at) > from)) add(decided ? 2 : 6, a, a.updated_at, `Authorization${a.plan_reference ? ` ${a.plan_reference}` : ''} ${lower(L(a, 'status') || a.status)}${decided && a.status !== 'denied' && a.end_date ? ` until ${day(a.end_date)}` : ''}`, `/o/member/${memberId}?tab=case-authorization`, decided ? 'verified' : 'staff_entered', { reason: cut(a.denial_reason) }); }
  // An eligibility answer is news only when it is another one than before.
  const news = checks.find((c) => c.has_changes === true || c.active === false); if (news) add(2, news, news.created_at, news.active === false ? `Coverage not active when checked ${day(news.created_at)}` : `Coverage changed: ${news.change_summary || news.headline || `checked ${day(news.created_at)}`}`.replace(/\.$/, ''), `/o/member/${memberId}?tab=eligibility`, 'verified');
  for (const m of meds) if (m.updated_by !== me) { const stopped = String(m.status) !== 'active'; const fresh = iso(m.created_at) > from; if (stopped || fresh) add(2, m, m.updated_at, `${stopped ? 'Medicine stopped' : 'Medicine added'}: ${[m.name, m.dose].filter(Boolean).join(' ')}`, `/o/member/${memberId}?tab=medications`, m.last_verified_on ? 'verified' : ['member', 'family'].includes(String(m.source)) ? 'member_reported' : 'staff_entered', { reason: cut(m.stop_reason) }); }
  for (const a of allergies) if (a.created_by !== me) add(1, a, a.created_at, `Allergy added: ${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`, `/o/member/${memberId}?tab=allergies`, 'staff_entered');
  for (const f of forms) if (f.completed_by !== me) add(4, f, f.completed_at, `${f.form_name || 'Form'} completed${f.total_score !== null && f.total_score !== undefined ? `, score ${f.total_score}${f.score_band ? ` (${f.score_band})` : ''}` : ''}`, `/forms/responses/${f.id}`, f.fill_source === 'member' ? 'member_reported' : 'staff_entered');
  for (const p of plans) if (p.approved_by !== me) add(5, p, p.approved_at, `Care plan approved${p.version ? `, version ${p.version}` : ''}`, `/care-plans/${p.id}`, 'verified');
  for (const r of referrals) if (r.updated_by !== me) { const state = lower(L(r, 'loop_status') || L(r, 'status')); if (iso(r.created_at) > from || (r.last_status_on && String(r.last_status_on) >= dayIn(zone, since))) add(4, r, r.updated_at, `Referral to ${r.organization_name || L(r, 'organization_id') || 'an organization'} for ${lower(L(r, 'service') || r.service)}${state ? `: ${state}` : ''}`, `/referrals-out/${r.id}`, 'staff_entered', { outcome: cut(r.outcome_notes, 400) }); }
  for (const c of calls) if (c.staff_id !== me) add(4, c, c.attempted_at, `${L(c, 'method') || 'Contact'} by ${L(c, 'staff_id') || 'a colleague'}, ${day(c.attempted_at)}: ${lower(L(c, 'outcome'))}`, `/o/member/${memberId}?tab=timeline`, 'staff_entered', { comment: cut(c.comment, 600) });
  for (const t of tasks) if (t.assignee_id === me && t.source === 'person' && byPerson(t, me)) add(4, t, t.created_at, `New task for you: ${t.subject}${t.due_date ? `, due ${day(t.due_date)}` : ''}`, `/tasks?task=${t.id}`, 'staff_entered', { details: cut(t.description, 400) });
  for (const d of files) if (byPerson(d, me)) add(5, d, d.created_at, `File added: ${d.name}`, `/documents?doc=${d.id}`, 'staff_entered');
  if (ctx.can('conversation.view')) {
    const threads = (await listRecords(ctx, 'conversation', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 20 })).records.filter((t) => !t.sensitive).map((t) => String(t.id));
    const said = threads.length ? await query<Row>(`select id::text, thread_id::text, body, created_at from msg_message where agency_id = $1 and thread_id::text = any($2::text[]) and direction = 'in' and deleted_at is null and created_at > $3 order by created_at desc limit 5`, [ctx.agency.id, threads, from]) : [];
    if (said.length) add(2, { id: said[0]!.id }, said[0]!.created_at, `${count(said.length, 'message')} from the member, the last on ${day(said[0]!.created_at)}`, `/inbox?c=${said[0]!.thread_id}`, 'member_reported', { messages_newest_first: said.map((m) => ({ at: m.created_at, text: cut(m.body, 600) })) });
  }
  const told = new Set<string>(); return out.sort((a, b) => a.rank - b.rank || b.at.localeCompare(a.at)).filter((c) => !told.has(c.what) && Boolean(told.add(c.what)));
}

const Said = z.object({ lines: z.array(z.object({ text: z.string().trim().min(3).max(240), sources: z.array(z.string().max(6)).min(1).max(4) })).min(1).max(3) });
/** Worth reading for somebody: words that a person would otherwise have to open and read. */
const hasWords = (c: Change[]) => c.some((x) => Object.values(x.words ?? {}).some((v) => (typeof v === 'string' ? v.length > 30 : Array.isArray(v))));
/** Prepared only for whom this person is about to open: a visit today or tomorrow, a task that is due, or a new message. For everybody else the plain lines are there at once. */
draftKind('since', {
  find: async (agency) => {
    const zone = agency.timezone || 'America/Los_Angeles'; const today = dayIn(zone, now()); const at = now();
    const rows = await query<{ owner_id: string; member_id: string }>(
      `select distinct x.owner_id, x.member_id from (
         select v.staff_id as owner_id, v.member_id::text from o_calendar_event v where v.agency_id = $1 and v.deleted_at is null and v.staff_id is not null and v.member_id is not null and coalesce(v.status, 'scheduled') in ('scheduled', 'confirmed') and v.start_at between $2::timestamptz and $2::timestamptz + interval '36 hours'
         union all select t.assignee_id, t.member_id::text from o_task t where t.agency_id = $1 and t.deleted_at is null and t.member_id is not null and t.assignee_id is not null and t.status in ('open', 'in_progress') and t.due_date between $3::date - 1 and $3::date + 1
         union all select c.assignee_id, c.member_id::text from o_conversation c where c.agency_id = $1 and c.deleted_at is null and c.member_id is not null and c.assignee_id is not null and exists (select 1 from msg_message m where m.thread_id = c.id and m.direction = 'in' and m.created_at > $2::timestamptz - interval '2 days')
       ) x where not exists (select 1 from ai_draft d where d.agency_id = $1 and d.kind = 'since' and d.owner_id = x.owner_id and d.member_id::text = x.member_id and d.created_at > $2::timestamptz - interval '8 hours')
         and exists (select 1 from audit_log a where a.agency_id = $1 and a.object = 'member' and a.record_id = x.member_id and a.user_id = x.owner_id and a.action = 'view') limit 40`, [agency.id, at, today]);
    const out: Found[] = [];
    for (const r of rows) { const since = await lastHere(agency.id, r.owner_id, r.member_id); if (since && since.getTime() > at.getTime() - 120 * 86_400_000) out.push({ material: `${r.member_id}:${r.owner_id}:${since.toISOString()}:${today}`, owner_id: r.owner_id, member_id: r.member_id, record_type: 'member', record_id: r.member_id }); }
    return out;
  },
  // It fits as long as the person has not been here again in the meantime.
  still: async (d) => { const last = await lastHere(d.agency_id, d.owner_id, d.record_id); return Boolean(last && last.toISOString() === d.content.since); },
  make: async (reader, f) => {
    const since = await lastHere(reader.agency.id, reader.user.id, f.member_id!); if (!since) return null; const all = await changesSince(reader, f.member_id!, since); if (!hasWords(all)) return null;
    const changes = all.slice(0, 14); const { member, pronouns } = await memberFor(reader, f.member_id); const today = dayIn(reader.agency.timezone, now());
    const data = { member: { first_name: member?.first_name, pronouns: member?.pronouns }, today, reader_was_last_here: dayIn(reader.agency.timezone, since), changes_most_telling_first: changes.map((c, i) => ({ source: `C${i + 1}`, on: dayIn(reader.agency.timezone, new Date(c.at)), what: c.what, how_known: c.known, ...c.words })) };
    const r = await generate(reader, {
      kind: 'draft_since', material: { data, pronouns }, schema: Said,
      task: 'A staff member opens this member again. Say what they must know that others did or heard since they were last here, in at most three lines, the one that changes their next step first. One line is one short sentence with who and the date. Join changes that belong together. When two sources disagree, say so in one line and name both. Say what a member reported as reported. Leave out what is routine or already settled, and never write that nothing happened. Today, yesterday, tomorrow or a weekday in a note counts from the date of that note: write it so that it is right today, or leave the day out. Say what a message in another language means in English. One line is enough when only one thing matters.',
      form: '{"lines": [{"text": "one short sentence", "sources": ["C1"]}]}',
      check: (v) => v.lines.flatMap((l, i) => { const missing = l.sources.filter((s) => !changes[Number(s.slice(1)) - 1] || !/^C\d+$/.test(s)); const bad = newNumbers(l.text, data); return [...(missing.length ? [`Line ${i + 1}: there is no source ${missing.join(', ')}.`] : []), ...(bad.length ? [`Line ${i + 1}: these numbers are not in the data: ${bad.join(', ')}.`] : [])]; }),
    });
    const used = [...new Set(r.lines.flatMap((l) => l.sources))].map((s) => changes[Number(s.slice(1)) - 1]!); const facts: Fact[] = used.map((c) => ({ label: c.what, path: c.path, known: c.known }));
    return { title: 'Since you were last here', made_from: count(all.length, 'change'), content: { since: since.toISOString(), lines: r.lines.map((l) => l.text), facts } };
  },
});

defineAction({
  name: 'since_last_here', title: 'See what changed since you were last here', effect: 'read', permission: ['member.view'], description: 'What other people changed on a member since this person last opened them: notes, messages, visits, medicines, coverage and more, each with its record.',
  input: z.object({ member_id: z.uuid().describe('The member.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id, { audit: false }); const since = await lastHere(ctx.agency.id, ctx.user.id, i.member_id); if (!since) return { since: null, changes: [] };
    return { since: since.toISOString(), changes: (await changesSince(ctx, i.member_id, since)).map(({ words: _w, rank: _r, ...c }) => c) };
  },
});
