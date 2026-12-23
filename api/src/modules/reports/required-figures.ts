// The figures of required reports, counted from signed and saved records. Each figure opens the list it counts, so a number is never a mystery.
// The definitions below are the app's until the receiver confirms its own; the report says so.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { count } from '../../lib/words.js';

export type FigureSet = Record<string, number>; export interface Span { from: string; to: string; payerId: string | null }
interface Line { id: string; name: string; detail: string | null; path: string }
interface Set_ { label: string; rows: Array<{ key: string; label: string }>; sql: (key: string) => string; path: (r: { id: string; member_id: string }) => string }

/** ECM cases, by what happened between two days. $1 agency, $2 from, $3 to, $4 plan or null. */
const CASES = `from o_episode e join o_program g on g.id = e.program_id and g.type = 'ecm' join o_member m on m.id = e.member_id and m.deleted_at is null where e.agency_id = $1 and e.deleted_at is null and ($4::uuid is null or e.payer_id = $4)`;
const OPENED = `least(coalesce(e.assigned_on, agency_day(e.agency_id, e.created_at)), e.enrolled_on)`;
/** Assigned for outreach: the case was open before enrollment on some day of the period. */
const ASSIGNED = `${OPENED} <= $3::date and (e.enrolled_on is null or e.enrolled_on >= $2::date) and (e.closed_on is null or e.closed_on >= $2::date)`;
const TRY = (more = '') => `from o_outreach_attempt a join o_episode e on e.id = a.episode_id join o_program g on g.id = e.program_id and g.type = 'ecm' join o_member m on m.id = a.member_id and m.deleted_at is null where a.agency_id = $1 and a.deleted_at is null and a.corrects_id is null and a.method <> 'mass' and coalesce(a.not_billable_reason, '') <> 'no_contact_consent' and agency_day(a.agency_id, a.attempted_at) between $2::date and $3::date and ($4::uuid is null or e.payer_id = $4) and (e.enrolled_on is null or e.enrolled_on >= agency_day(a.agency_id, a.attempted_at)) and ${ASSIGNED}${more}`;
const REACHED = ` and a.outcome in ('reached', 'reached_helper', 'booked', 'declined')`;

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
      const note = (more = '') => `from o_note n join o_episode e on e.id = n.episode_id join o_program g on g.id = e.program_id and g.type = 'ecm' join o_member m on m.id = n.member_id and m.deleted_at is null where n.agency_id = $1 and n.deleted_at is null and n.status in ('signed', 'amended') and n.type <> 'outreach' and coalesce(n.encounter_status, 'completed') = 'completed' and n.service_date between $2::date and $3::date and ($4::uuid is null or e.payer_id = $4) and e.enrolled_on <= $3::date and (e.closed_on is null or e.closed_on >= $2::date)${more}`;
      return ({
        members: `select distinct on (e.member_id) e.member_id::text as id, e.member_id::text, m.last_name || ', ' || m.first_name as name, e.number as detail ${CASES} and e.enrolled_on <= $3::date and (e.closed_on is null or e.closed_on >= $2::date)`,
        served: `select distinct on (n.member_id) n.member_id::text as id, n.member_id::text, m.last_name || ', ' || m.first_name as name, e.number as detail ${note()}`,
        contacts: `select n.id::text, n.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(n.service_date, 'YYYY-MM-DD') as detail ${note()}`,
        in_person: `select n.id::text, n.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(n.service_date, 'YYYY-MM-DD') as detail ${note(` and n.contact_method in ('in_person', 'street')`)}`,
        closed: `select distinct on (e.member_id) e.member_id::text as id, e.member_id::text, m.last_name || ', ' || m.first_name as name, to_char(e.closed_on, 'YYYY-MM-DD') as detail ${CASES} and e.enrolled_on is not null and e.closed_on between $2::date and $3::date`,
      } as Record<string, string>)[k]!;
    },
  },
};
const args = (ctx: Ctx, s: Span) => [ctx.agency.id, s.from, s.to, s.payerId];
export async function figuresFor(ctx: Ctx, set: string, s: Span): Promise<FigureSet> { const f = FIGURES[set]!; const out: FigureSet = {}; for (const r of f.rows) { const [n] = await query<{ n: number }>(`select count(*)::int as n from (${f.sql(r.key)}) x`, args(ctx, s)); out[r.key] = n!.n; } return out; }
/** The rows behind a figure that this person may open; the figure itself counts all of them. */
export async function figureRows(ctx: Ctx, set: string, key: string, s: Span): Promise<Line[]> {
  const f = FIGURES[set]!; const rows = await query<{ id: string; member_id: string; name: string; detail: string | null }>(`select * from (${f.sql(key)}) x order by name, detail limit 1000`, args(ctx, s)); if (!rows.length || !ctx.can('member.view')) return [];
  const { visibleIds } = await import('../../platform/engine.js'); const seen = await visibleIds(ctx, 'member', [...new Set(rows.map((r) => r.member_id))]); return rows.filter((r) => seen.has(r.member_id)).map((r) => ({ id: r.id, name: r.name, detail: r.detail, path: f.path(r) }));
}
export interface Gap { key: string; text: string; who: string | null; path: string | null; step: 'open' | 'write' | 'format' }
/** What would change the figures once somebody finishes it: notes not signed, and cases without a plan. */
export async function gapsFor(ctx: Ctx, set: string, s: Span): Promise<Gap[]> {
  const out: Gap[] = []; const type = set === 'outreach' ? `n.type = 'outreach'` : `n.type <> 'outreach'`;
  const notes = await query<{ n: number; who: string | null; id: string; user_id: string | null }>(`select count(*)::int as n, u.name as who, n.author_id as user_id, min(n.id::text) as id from o_note n join o_episode e on e.id = n.episode_id join o_program g on g.id = e.program_id and g.type = 'ecm' left join "user" u on u.id = n.author_id where n.agency_id = $1 and n.deleted_at is null and n.status in ('draft', 'pending_cosign') and ${type} and n.service_date between $2::date and $3::date and ($4::uuid is null or e.payer_id = $4) group by u.name, n.author_id order by 1 desc limit 5`, args(ctx, s));
  for (const x of notes) out.push({ key: `notes:${x.user_id}`, text: `${count(x.n, 'note')} ${x.n === 1 ? 'is' : 'are'} not signed`, who: x.who, path: x.n === 1 ? `/notes/${x.id}` : '/notes?tab=aging', step: 'open' });
  const [none] = s.payerId ? await query<{ n: number }>(`select count(*)::int as n from o_episode e join o_program g on g.id = e.program_id and g.type = 'ecm' where e.agency_id = $1 and e.deleted_at is null and e.payer_id is null and ${ASSIGNED.replace(/\$4::uuid/g, 'null')}`, [ctx.agency.id, s.from, s.to]) : [];
  if (none?.n) out.push({ key: 'payer', text: `${count(none.n, 'case')} ${none.n === 1 ? 'has' : 'have'} no health plan, so the figures leave ${none.n === 1 ? 'it' : 'them'} out`, who: null, path: '/o/episode', step: 'open' }); return out;
}
