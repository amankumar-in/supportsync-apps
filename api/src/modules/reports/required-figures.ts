// The figures of required reports, counted from signed and saved records. Each figure opens the list it counts, so a number is never a mystery.
// The definitions below are the app's until the receiver confirms its own; the report says so.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { DV } from '../programs/services-list.js';
import { isEcmSql } from '../casework/program-rules.js';
import { BEGINS_ON, contactsOf, ecmCases } from '../exchange/contacts.js';
import { NOT_A_CONTACT } from '../clinical/note-rules.js';
import { ABSENT } from '../scheduling/visit-rules.js';
import { attemptCountsSql } from '../programs/outreach.js';
import { count } from '../../lib/words.js';

export type FigureSet = Record<string, number>; export interface Span { from: string; to: string; payerId: string | null }
interface Line { id: string; name: string; detail: string | null; path: string }
interface Set_ { label: string; rows: Array<{ key: string; label: string }>; sql: (key: string) => string; path: (r: { id: string; member_id: string }) => string }

/** ECM cases, by what happened between two days. $1 agency, $2 from, $3 to, $4 plan or null. */
const CASES = `from o_episode e join o_program g on g.id = e.program_id and ${isEcmSql('g')} join o_member m on m.id = e.member_id and m.deleted_at is null where e.agency_id = $1 and e.deleted_at is null and ($4::uuid is null or e.payer_id = $4)`;
const OPENED = BEGINS_ON;
/** Assigned for outreach: the case was open before enrollment on some day of the period. */
const ASSIGNED = `${OPENED} <= $3::date and (e.enrolled_on is null or e.enrolled_on >= $2::date) and (e.closed_on is null or e.closed_on >= $2::date)`;
const TRY = (more = '') => `from o_outreach_attempt a join o_episode e on e.id = a.episode_id join o_program g on g.id = e.program_id and ${isEcmSql('g')} join o_member m on m.id = a.member_id and m.deleted_at is null where a.agency_id = $1 and ${attemptCountsSql('a')} and agency_day(a.agency_id, a.attempted_at) between $2::date and $3::date and ($4::uuid is null or e.payer_id = $4) and (e.enrolled_on is null or e.enrolled_on >= agency_day(a.agency_id, a.attempted_at)) and ${ASSIGNED}${more}`;
const REACHED = ` and a.outcome in ('reached', 'reached_helper', 'booked', 'declined')`;

/** Supervision and administrative notes are not contacts, so they are no service. */
const CONTACT = `n.type <> all(array[${NOT_A_CONTACT.map((x) => `'${x}'`).join(', ')}])`;

export const FIGURES: Record<string, Set_> = {
  outreach: {
    label: 'ECM outreach', path: (r) => `/o/member/${r.member_id}?group=case`,
    rows: [{ key: 'assigned', label: 'Members assigned for outreach' }, { key: 'tried', label: 'Members with at least one attempt' }, { key: 'attempts', label: 'Outreach attempts' }, { key: 'reached', label: 'Members reached' }, { key: 'enrolled', label: 'Members enrolled' }, { key: 'no_contact', label: 'Enrolled with no logged contact in the period' }],
    sql: (k) => ({
      assigned: `select distinct on (e.member_id) e.member_id::text as id, e.member_id::text, m.last_name || ', ' || m.first_name as name, e.number as detail ${CASES} and ${ASSIGNED}`,
      tried: `select distinct on (a.member_id) a.member_id::text as id, a.member_id::text, m.last_name || ', ' || m.first_name as name, e.number as detail ${TRY()}`,
      attempts: `select a.id::text, a.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(agency_day(a.agency_id, a.attempted_at), 'YYYY-MM-DD') as detail ${TRY()}`,
      reached: `select distinct on (a.member_id) a.member_id::text as id, a.member_id::text, m.last_name || ', ' || m.first_name as name, e.number as detail ${TRY(REACHED)}`,
      enrolled: `select distinct on (e.member_id) e.member_id::text as id, e.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(e.enrolled_on, 'YYYY-MM-DD') as detail ${CASES} and ${ASSIGNED} and e.enrolled_on between $2::date and $3::date`,
      // What makes the figures add up: enrolled minus these is never more than the members reached.
      no_contact: `select distinct on (e.member_id) e.member_id::text as id, e.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(e.enrolled_on, 'YYYY-MM-DD') as detail ${CASES} and ${ASSIGNED} and e.enrolled_on between $2::date and $3::date and e.member_id not in (select a.member_id ${TRY(REACHED)})`,
    } as Record<string, string>)[k]!,
  },
  services: {
    label: 'ECM services', path: (r) => `/o/member/${r.member_id}?group=case`,
    rows: [{ key: 'members', label: 'Members enrolled in the period' }, { key: 'served', label: 'Members with a signed service' }, { key: 'contacts', label: 'Signed services' }, { key: 'in_person', label: 'In-person services' }, { key: 'closed', label: 'Members whose services ended' }],
    sql: (k) => {
      return ({
        members: `select distinct on (e.member_id) e.member_id::text as id, e.member_id::text, m.last_name || ', ' || m.first_name as name, e.number as detail ${CASES} and e.enrolled_on <= $3::date and (e.closed_on is null or e.closed_on >= $2::date)`,
        closed: `select distinct on (e.member_id) e.member_id::text as id, e.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(e.closed_on, 'YYYY-MM-DD') as detail ${CASES} and e.enrolled_on is not null and e.closed_on between $2::date and $3::date`,
      } as Record<string, string>)[k]!;
    },
  },
};
/** Sessions of county referrals. Attendance is read from the roster; units and invoice lines from what staff decided for each session. */
const MISSED = ABSENT.map((x) => `'${x}'`).join(', ');
const COUNTY = `from o_county_authorization c join o_member m on m.id = c.member_id and m.deleted_at is null where c.agency_id = $1 and c.deleted_at is null and c.status in ('active', 'closed') and ($4::uuid is null or c.payer_id = $4)`;
const ROLL = (more: string) => `from o_calendar_event t cross join lateral jsonb_array_elements(coalesce(t.roster, '[]'::jsonb)) x join o_member m on m.id::text = x->>'member_id' and m.deleted_at is null where t.agency_id = $1 and t.deleted_at is null and t.is_group is true and t.rrule is null and x->>'status' = 'enrolled' and agency_day(t.agency_id, t.start_at) between $2::date and $3::date and exists (select 1 from o_county_authorization c where c.agency_id = $1 and c.member_id = m.id and c.deleted_at is null and c.status in ('active', 'closed') and (t.program_id is null or t.program_id = c.program_id) and ($4::uuid is null or c.payer_id = $4)) ${more}`;
const SPENT = (more: string) => `from county_session s join o_county_authorization c on c.id = s.county_authorization_id join o_member m on m.id = s.member_id and m.deleted_at is null where s.agency_id = $1 and s.on_date between $2::date and $3::date and ($4::uuid is null or c.payer_id = $4) ${more}`;
const PERSON = `m.last_name || ', ' || m.first_name as name`; const ROLLED = `select t.id::text || ':' || m.id::text as id, m.id::text as member_id, ${PERSON}, to_char(agency_day(t.agency_id, t.start_at), 'YYYY-MM-DD') || ' ' || t.title as detail`; const LINE = `select s.id::text, s.member_id::text, ${PERSON}, to_char(s.on_date, 'YYYY-MM-DD') as detail`;
Object.assign(FIGURES, {
  county_progress: {
    label: 'County progress report', path: (r) => `/o/member/${r.member_id}?group=case`,
    rows: [{ key: 'participants', label: 'Participants with an active referral' }, { key: 'new', label: 'Referrals received' }, { key: 'reached', label: 'Participants reached' }, { key: 'attended', label: 'Sessions attended' }, { key: 'missed', label: 'Sessions missed' }, { key: 'closed', label: 'Referrals closed' }],
    sql: (k) => ({
      participants: `select distinct on (c.member_id) c.member_id::text as id, c.member_id::text, ${PERSON}, c.number as detail ${COUNTY} and c.start_date <= $3::date and (c.closed_on is null or c.closed_on >= $2::date)`,
      new: `select c.id::text, c.member_id::text, ${PERSON}, c.number as detail ${COUNTY} and coalesce(c.version, 1) = 1 and agency_day(c.agency_id, c.received_at) between $2::date and $3::date`,
      reached: `select distinct on (c.member_id) c.member_id::text as id, c.member_id::text, ${PERSON}, c.number as detail ${COUNTY} and agency_day(c.agency_id, c.reached_at) between $2::date and $3::date`,
      attended: `${ROLLED} ${ROLL(`and x->>'attendance' is not null and x->>'attendance' not in (${MISSED})`)}`, missed: `${ROLLED} ${ROLL(`and x->>'attendance' in (${MISSED})`)}`,
      closed: `select c.id::text, c.member_id::text, ${PERSON}, c.number as detail ${COUNTY} and c.closed_on between $2::date and $3::date`,
    } as Record<string, string>)[k]!,
  },
  county_attendance: {
    label: 'County attendance exhibit', path: (r) => `/o/member/${r.member_id}?group=case`,
    rows: [{ key: 'attended', label: 'Attended' }, { key: 'signed', label: 'With a signature or identity check' }, { key: 'unsigned', label: 'Without a signature or identity check' }, { key: 'missed', label: 'Missed' }, { key: 'makeups', label: 'Make-ups attended' }],
    sql: (k) => { const came = `and x->>'attendance' is not null and x->>'attendance' not in (${MISSED})`; return `${ROLLED} ${ROLL(({ attended: came, signed: `${came} and x->>'evidence' is not null`, unsigned: `${came} and x->>'evidence' is null`, missed: `and x->>'attendance' in (${MISSED})`, makeups: `${came} and x->'makeup_for' is not null` } as Record<string, string>)[k]!)}`; },
  },
  county_invoice: {
    label: 'County invoice evidence', path: (r) => `/o/member/${r.member_id}?group=case`,
    rows: [{ key: 'lines', label: 'Sessions on the invoice' }, { key: 'participants', label: 'Participants on the invoice' }, { key: 'undecided', label: 'Sessions with no invoice decision' }, { key: 'outside', label: 'Sessions outside the authorized dates' }],
    sql: (k) => (k === 'participants' ? `select distinct on (s.member_id) s.member_id::text as id, s.member_id::text, ${PERSON}, c.number as detail ${SPENT('and s.invoice is true')}` : `${LINE} ${SPENT(({ lines: 'and s.invoice is true', undecided: 'and s.invoice is null', outside: 'and s.outside_dates' } as Record<string, string>)[k]!)}`),
  },
} satisfies Record<string, Set_>);
/** The figures of ECM services that are contacts: the same ones the file to the health plan counts (exchange/contacts.ts), so that the report and the file never differ. */
const FROM_CONTACTS = ['served', 'contacts', 'in_person'];
async function countedNotes(ctx: Ctx, s: Span): Promise<Array<{ id: string; method: string | null }>> {
  const episodes = await query<Record<string, unknown>>(`select e.id, e.member_id, e.payer_id, e.stage, e.enrolled_on, e.benefit_start, e.benefit_end, e.closed_on, e.referral_id, e.populations_confirmed, ${BEGINS_ON} as begins_on ${CASES}
    and (e.closed_on is null or e.closed_on >= $2::date) and ${BEGINS_ON} <= $3::date`, args(ctx, s));
  const plans = new Map<string, Array<Record<string, unknown>>>(); for (const e of episodes) { const key = String(e.payer_id); plans.set(key, [...(plans.get(key) ?? []), e]); }
  const cases = (await Promise.all([...plans.values()].map((list) => ecmCases(ctx.agency.id, list)))).flat(); return (await contactsOf(ctx.agency.id, ctx.agency.timezone, cases, s.from, s.to)).filter((c) => c.kind === 'note' && !c.why).map((c) => ({ id: c.id, method: c.method }));
}
/** What a figure asks the database, with its values. */
async function question(ctx: Ctx, set: string, key: string, s: Span): Promise<[string, unknown[]]> {
  if (set !== 'services' || !FROM_CONTACTS.includes(key)) return [FIGURES[set]!.sql(key), args(ctx, s)];
  const notes = await countedNotes(ctx, s); const ids = notes.filter((n) => key !== 'in_person' || ['in_person', 'street'].includes(String(n.method))).map((n) => n.id); const from = `from o_note n join o_member m on m.id = n.member_id and m.deleted_at is null left join o_episode e on e.id = n.episode_id where n.agency_id = $1 and n.id = any($2::uuid[])`;
  return [key === 'served' ? `select distinct on (n.member_id) n.member_id::text as id, n.member_id::text, m.last_name || ', ' || m.first_name as name, e.number as detail ${from}` : `select n.id::text, n.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(n.service_date, 'YYYY-MM-DD') as detail ${from}`, [ctx.agency.id, ids]];
}
const args = (ctx: Ctx, s: Span) => [ctx.agency.id, s.from, s.to, s.payerId];
/** What is owed counts every record. The list behind a figure shows only what the person may open. */
export const figuresFor = (ctx: Ctx, set: string, s: Span): Promise<FigureSet> => openTags('plan and state figures', () => countFigures(ctx, set, s));
async function countFigures(ctx: Ctx, set: string, s: Span): Promise<FigureSet> { const f = FIGURES[set]!; const out: FigureSet = {}; for (const r of f.rows) { const [sql, values] = await question(ctx, set, r.key, s); const [n] = await query<{ n: number }>(`select count(*)::int as n from (${sql}) x`, values); out[r.key] = n!.n; } return out; }
/** The invoice each session was sent on. Billing makes the invoice and its number; the evidence only names it. */
async function invoiceOf(ctx: Ctx, rows: Array<{ id: string; member_id: string }>): Promise<Map<string, string>> {
  const { countyInvoiceNumbers } = await import('../billing/claim-county.js'); const sent = await countyInvoiceNumbers(ctx.agency.id, [...new Set(rows.map((r) => r.member_id))]); if (!sent.size) return new Map();
  const events = await query<{ id: string; at: string }>(`select id::text, member_id::text || ':' || event_id::text as at from county_session where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, rows.map((r) => r.id)]);
  return new Map(events.flatMap((e) => { const n = sent.get(e.at); return n ? [[e.id, n] as const] : []; }));
}
/** The rows behind a figure that this person may open; the figure itself counts all of them. */
export async function figureRows(ctx: Ctx, set: string, key: string, s: Span): Promise<Line[]> {
  const f = FIGURES[set]!; const [sql, values] = await question(ctx, set, key, s); const rows = await query<{ id: string; member_id: string; name: string; detail: string | null }>(`select * from (${sql}) x order by name, detail limit 1000`, values); if (!rows.length || !ctx.can('member.view')) return [];
  const { visibleIds } = await import('../../platform/engine.js'); const seen = await visibleIds(ctx, 'member', [...new Set(rows.map((r) => r.member_id))]); 
  // Who takes part in a domestic violence group is named only to people with that permission; the figure still counts them.
  const kept = new Set(ctx.can('dv.roster') || !set.startsWith('county_') ? [] : (await query<{ member_id: string }>(`select distinct member_id::text as member_id from o_county_authorization where agency_id = $1 and service = any($2::text[]) and member_id is not null`, [ctx.agency.id, DV])).map((r) => r.member_id));
  const shown = rows.filter((r) => seen.has(r.member_id) && !kept.has(r.member_id)); const numbers = set === 'county_invoice' && key === 'lines' ? await invoiceOf(ctx, shown) : null;
  return shown.map((r) => ({ id: r.id, name: r.name, detail: numbers ? `${r.detail ?? ''}, ${numbers.get(r.id) ? `invoice ${numbers.get(r.id)}` : 'not on a sent invoice yet'}` : r.detail, path: f.path(r) }));
}
export interface Gap { key: string; text: string; who: string | null; path: string | null; step: 'open' | 'write' | 'format' }
/** What would change the figures once somebody finishes it: notes not signed, and cases without a plan. */
export async function gapsFor(ctx: Ctx, set: string, s: Span): Promise<Gap[]> {
  if (set.startsWith('county_')) return countyGaps(ctx, s); const out: Gap[] = []; const type = set === 'outreach' ? `n.type = 'outreach'` : `n.type <> 'outreach' and ${CONTACT} and coalesce(n.encounter_status, 'completed') = 'completed' and n.member_present is not false and coalesce(n.contact_method, '') <> 'collateral'`;
  const notes = await query<{ n: number; who: string | null; id: string; user_id: string | null }>(`select count(*)::int as n, u.name as who, n.author_id as user_id, min(n.id::text) as id from o_note n join o_episode e on e.id = n.episode_id join o_program g on g.id = e.program_id and ${isEcmSql('g')} left join "user" u on u.id = n.author_id where n.agency_id = $1 and n.deleted_at is null and n.status in ('draft', 'pending_cosign') and ${type} and n.service_date between $2::date and $3::date and ($4::uuid is null or e.payer_id = $4) group by u.name, n.author_id order by 1 desc limit 5`, args(ctx, s));
  for (const x of notes) out.push({ key: `notes:${x.user_id}`, text: `${count(x.n, 'note')} ${x.n === 1 ? 'is' : 'are'} not signed`, who: x.who, path: x.n === 1 ? `/notes/${x.id}` : '/notes?tab=aging', step: 'open' });
  const [none] = s.payerId ? await query<{ n: number }>(`select count(*)::int as n from o_episode e join o_program g on g.id = e.program_id and ${isEcmSql('g')} where e.agency_id = $1 and e.deleted_at is null and e.payer_id is null and ${ASSIGNED.replace(/\$4::uuid/g, 'null')}`, [ctx.agency.id, s.from, s.to]) : [];
  if (none?.n) out.push({ key: 'payer', text: `${count(none.n, 'case')} ${none.n === 1 ? 'has' : 'have'} no health plan, so the figures leave ${none.n === 1 ? 'it' : 'them'} out`, who: null, path: '/o/episode', step: 'open' }); return out;
}
/** Dates of a repeating class that were held and that nobody marked: they are not stored on their own yet. One for each enrolled participant of a county referral. */
async function unmarkedDates(ctx: Ctx, s: Span): Promise<number> {
  const { expandRows, loadRows } = await import('../scheduling/events.js'); const from = new Date(`${addDays(s.from, -1)}T00:00:00Z`); const to = new Date(Math.min(now().getTime(), new Date(`${addDays(s.to, 2)}T00:00:00Z`).getTime())); if (to <= from) return 0;
  const { instances } = await expandRows(ctx.agency.id, await openTags('plan and state figures', () => loadRows(ctx.agency.id, from, to, { where: 't.is_group is true and t.rrule is not null' })), from, to, ctx.agency.timezone); const held = instances.filter((x) => { const on = dayIn(ctx.agency.timezone, x.start); return on >= s.from && on <= s.to && x.start <= now(); }); if (!held.length) return 0;
  const referred = await query<{ member_id: string; program_id: string }>(`select distinct member_id::text, program_id::text from o_county_authorization where agency_id = $1 and deleted_at is null and status in ('active', 'closed') and member_id is not null and ($2::uuid is null or payer_id = $2)`, [ctx.agency.id, s.payerId ?? null]);
  return held.reduce((n, x) => n + (x.row.roster ?? []).filter((e) => e.status === 'enrolled' && referred.some((r) => r.member_id === e.member_id && (!x.row.program_id || x.row.program_id === r.program_id))).length, 0);
}
/** What is unfinished in a county's month: sessions without attendance or without a decision on units. */
async function countyGaps(ctx: Ctx, s: Span): Promise<Gap[]> {
  const out: Gap[] = []; const [roll] = await query<{ n: number }>(`select count(*)::int as n from (${ROLLED} ${ROLL(`and x->>'attendance' is null and t.start_at <= $5 and coalesce(t.status, '') <> 'cancelled'`)}) y`, [...args(ctx, s), now()]); const waiting = (roll?.n ?? 0) + (await unmarkedDates(ctx, s)); if (waiting) out.push({ key: 'attendance', text: `${count(waiting, 'participant')} without attendance`, who: null, path: '/calendar', step: 'open' });
  const [units] = await query<{ n: number }>(`select count(*)::int as n from (${ROLLED} ${ROLL(`and x->>'attendance' is not null and not exists (select 1 from county_session k where k.event_id = t.id and k.member_id = m.id and k.units is not null)`)}) y`, args(ctx, s)); if (units?.n) out.push({ key: 'units', text: `${count(units.n, 'session')} without a decision on units`, who: null, path: '/county-referrals', step: 'open' }); return out;
}
