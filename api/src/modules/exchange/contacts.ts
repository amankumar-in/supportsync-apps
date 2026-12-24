// What a return file counts as a contact with the member, and which ECM cases make one row. The file (outbound.ts) and its comparison with billing
// (reconcile.ts) both ask here, so that they never count differently.
// ECM interactions are contacts with the member while the member is in ECM. What comes before the start is outreach, and outreach is counted from the
// outreach attempts, the same records the outreach tracker is made of.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { SAME_CONTACT } from '../billing/lines.js';
import { NOT_A_CONTACT } from '../clinical/note-rules.js';
import { firstService } from '../intake/loop.js';
import { joinFlags } from './populations.js';

/** The day a case began: when it was assigned or entered, or the enrollment if that is earlier. A case that came from a prior system is entered long after it began. `e` is o_episode. */
export const BEGINS_ON = `least(coalesce(e.assigned_on, agency_day(e.agency_id, e.created_at)), e.enrolled_on)`;

/** Why a signed contact is not among the ECM interactions of the file. */
export type NotCounted = 'without_member' | 'outreach' | 'before_start' | 'after_end' | 'unsigned' | 'same_contact';
export interface CountedContact { kind: 'note' | 'attempt'; id: string; episode_id: string; member_id: string; date: string; method: string | null; number: string | null; status: string | null; billable: boolean | null; why: NotCounted | null }
type Row = Record<string, unknown>;
export interface EcmCase { episode: Row; /** Every case behind this row, the reported one first. */ ids: string[]; /** Cases of the member that are open at the same time as the reported one. */ alsoOpen: Row[]; /** The benefit start date of the file: the first billable service, or an earlier date on the case. */ benefitStart: string; /** Contacts count from here to `end`. */ start: string; end: string; referrals: string[] }

const day = (value: unknown): string => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === 'string' && value.startsWith('{') ? value.slice(1, -1).split(',').filter(Boolean) : []);
const earliest = (values: unknown[]) => values.map(day).filter(Boolean).sort()[0] ?? '';
const STAGES = ['closed', 'referral', 'outreach', 'closing', 'enrolled'];
const rank = (e: Row) => Math.max(0, STAGES.indexOf(String(e.stage)));

/**
 * One row for one member. Two ECM cases that run at the same time (care management, and care after a release from custody) are one ECM benefit, so
 * the plan gets one row: the open case that is furthest along, with the populations and the earliest dates of both. A case that ended before the next
 * one began keeps its own row, because the plan has to hear of the end.
 */
export async function ecmCases(agencyId: string, episodes: Row[]): Promise<EcmCase[]> {
  const first = await firstService(agencyId, episodes.map((e) => String(e.id)));
  const groups: Row[][] = []; const last = new Map<string, { group: Row[]; until: string }>();
  for (const e of [...episodes].sort((a, b) => day(a.begins_on).localeCompare(day(b.begins_on)))) {
    const until = e.stage === 'closed' ? day(e.closed_on) || '9999-12-31' : '9999-12-31'; const open = last.get(String(e.member_id));
    if (open && day(e.begins_on) <= open.until) { open.group.push(e); if (until > open.until) open.until = until; } else { const group = [e]; groups.push(group); last.set(String(e.member_id), { group, until }); }
  }
  return groups.map((group) => {
    const [main, ...rest] = [...group].sort((a, b) => rank(b) - rank(a) || day(b.closed_on).localeCompare(day(a.closed_on)) || day(a.enrolled_on ?? '9999').localeCompare(day(b.enrolled_on ?? '9999')) || day(a.begins_on).localeCompare(day(b.begins_on))) as [Row, ...Row[]];
    const ids = [main, ...rest].map((e) => String(e.id)); const enrolled = earliest(group.map((e) => e.enrolled_on)); const benefit = earliest(group.map((e) => e.benefit_start)); const service = earliest(ids.map((id) => first.get(id)));
    const episode: Row = rest.length ? { ...main, populations_confirmed: [...new Set(group.flatMap((e) => list(e.populations_confirmed)))], population_flags: joinFlags(group.map((e) => e.population_flags)), enrolled_on: enrolled || null, benefit_start: benefit || null, referral_id: main.referral_id ?? rest.find((e) => e.referral_id)?.referral_id ?? null } : main;
    const ended = main.stage === 'closed'; const end = ended ? [day(main.benefit_end), day(main.closed_on)].filter(Boolean).sort()[0] ?? '' : day(main.benefit_end);
    return { episode, ids, alsoOpen: ended ? [] : rest.filter((e) => e.stage !== 'closed'), benefitStart: earliest([benefit, service]), start: earliest([enrolled, benefit, service]), end, referrals: [...new Set([main, ...rest].flatMap((e) => (e.referral_id ? [String(e.referral_id)] : [])))] };
  });
}

/** The contacts of these cases in a period. `why` is null for those the file counts. */
export const contactsOf = (agencyId: string, timezone: string, cases: EcmCase[], from: string, to: string): Promise<CountedContact[]> => openTags('plan and state figures', () => countContacts(agencyId, timezone, cases, from, to));
async function countContacts(agencyId: string, timezone: string, cases: EcmCase[], from: string, to: string): Promise<CountedContact[]> {
  const of = new Map(cases.flatMap((c) => c.ids.map((id) => [id, c] as const))); const ids = [...of.keys()]; if (!ids.length) return [];
  const notes = await query<Omit<CountedContact, 'why' | 'kind'> & { type: string | null; member_present: boolean | null }>(
    `select id, episode_id, member_id, service_date::text as date, contact_method as method, number, status, billable, type, member_present from o_note
      where agency_id = $1 and episode_id = any($2::uuid[]) and deleted_at is null and status in ('signed', 'amended', 'pending_cosign') and coalesce(encounter_status, 'completed') = 'completed'
        and coalesce(type, '') <> all($5::text[]) and service_date between $3::date and $4::date order by service_date, number`, [agencyId, ids, from, to, NOT_A_CONTACT]);
  const counted: CountedContact[] = notes.map(({ type, member_present, ...n }) => {
    const c = of.get(n.episode_id)!;
    const why: NotCounted | null = n.status === 'pending_cosign' ? 'unsigned' : member_present === false || n.method === 'collateral' ? 'without_member' : !c.start || n.date < c.start ? 'before_start' : type === 'outreach' ? 'outreach' : c.end && n.date > c.end ? 'after_end' : null;
    return { ...n, kind: 'note' as const, why };
  });
  const interactions = new Set(counted.filter((n) => !n.why).map((n) => n.number));
  const attempts = await query<Omit<CountedContact, 'why' | 'kind'> & { same_as: string | null }>(
    `select o.id, o.episode_id, o.member_id, to_char((o.attempted_at at time zone $5)::date, 'YYYY-MM-DD') as date, case when o.method = 'collateral' then coalesce(o.took_place, o.method) else o.method end as method, null::text as number, o.outcome as status, o.billable,
            (select l.non_billable_reason from o_service_line l where l.outreach_attempt_id = o.id and l.deleted_at is null and l.status = 'non_billable' and l.non_billable_reason like $6 limit 1) as same_as
       from o_outreach_attempt o where o.agency_id = $1 and o.episode_id = any($2::uuid[]) and o.deleted_at is null and coalesce(o.not_billable_reason, '') <> 'no_contact_consent' and coalesce(o.method, '') <> 'mass'
        and (o.attempted_at at time zone $5)::date between $3::date and $4::date and not exists (select 1 from o_outreach_attempt x where x.corrects_id = o.id and x.deleted_at is null) order by o.attempted_at`, [agencyId, ids, from, to, timezone, `${SAME_CONTACT}%`]);
  return [...counted, ...attempts.map(({ same_as, ...o }) => {
    const c = of.get(o.episode_id)!;
    // One contact is counted once: an attempt that billing found to be the same contact as a note is the note's interaction, as long as the note is counted.
    const why: NotCounted | null = same_as && interactions.has(same_as.slice(SAME_CONTACT.length).trim().split(' ')[0]!) ? 'same_contact' : c.end && o.date > c.end ? 'after_end' : null;
    return { ...o, kind: 'attempt' as const, why };
  })];
}
