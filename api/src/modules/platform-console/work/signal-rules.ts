// The six signs that an agency needs a call, their limits, and how each is worked out from what the product already knows. Every limit is a setting with a name; there is
// no score and no hidden formula. A sign counts, it never names anybody, and what is about members is hidden below five. Precedent: the named risk signals of customer success tools such as Vitally, without their score.
import { query } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { count, usDay } from '../../../lib/words.js';
import { listProjects } from '../onboarding/projects.js';

export type SignalKey = 'setup_late' | 'no_admin' | 'never_signed_in' | 'signatures' | 'sending_fails' | 'same_problem';
export type Limits = Record<string, number>;
interface Limit { key: string; label: string; unit: string; shipped: number; min: number; max: number }
interface Rule { title: string; /** What usually helps. */ helps: string; limits: Limit[] }
/** Fewer than this of anything about members says too much about one of them. */
export const HIDDEN_BELOW = 5;
const l = (key: string, label: string, unit: string, shipped: number, min: number, max: number): Limit => ({ key, label, unit, shipped, min, max });
export const RULES: Record<SignalKey, Rule> = {
  setup_late: { title: 'Setup is behind its date', helps: 'Go through the open steps together and agree on a new date.', limits: [l('days', 'Shows after', 'days late', 1, 1, 60), l('strong', 'Strong after', 'days late', 14, 2, 180)] },
  no_admin: { title: 'No administrator signed in', helps: 'Ask who looks after SupportSync there now, and whether they can sign in.', limits: [l('days', 'Shows after', 'days', 14, 3, 90), l('strong', 'Strong after', 'days', 30, 4, 180)] },
  never_signed_in: { title: 'Invited staff never signed in', helps: 'Offer a short start session, and send the invitations again.', limits: [l('days', 'Invited more than', 'days ago', 7, 1, 60), l('count', 'Shows from', 'people', 3, 1, 100), l('strong', 'Strong from', 'people', 10, 2, 500)] },
  signatures: { title: 'Signatures wait longer than usual', helps: 'Ask whether a supervisor is away, and show how to hand reviews to someone else.', limits: [l('times', 'Usual time, multiplied by', '', 2, 1, 10), l('count', 'Shows from', 'notes or care plans', 5, HIDDEN_BELOW, 200), l('strong', 'Strong from', 'notes or care plans', 20, HIDDEN_BELOW + 1, 1000)] },
  sending_fails: { title: 'Claims or plan files keep failing', helps: 'Look at the reasons together. Often one setting repairs them all.', limits: [l('days', 'Counted over', 'days', 14, 3, 60), l('count', 'Shows from', 'failures', 5, HIDDEN_BELOW, 200), l('strong', 'Strong from', 'failures', 20, HIDDEN_BELOW + 1, 1000)] },
  same_problem: { title: 'The same problem came back', helps: 'Find the cause instead of repairing it again, and tell the agency what changes.', limits: [l('days', 'Counted over', 'days', 30, 7, 120), l('count', 'Shows from', 'times', 3, 2, 50), l('strong', 'Strong from', 'times', 6, 3, 100)] },
};
export const SIGNALS = Object.keys(RULES) as SignalKey[];
export const shipped = (key: SignalKey): Limits => Object.fromEntries(RULES[key].limits.map((x) => [x.key, x.shipped]));

export interface Found { agencyId: string; /** The day since when it is so. */ since: string; n: number; strong: boolean; /** One sentence with the numbers. */ said: string }
const day = (at: Date | string): string => dayIn(DEFAULT_ZONE, new Date(at)); const ago = (days: number) => new Date(now().getTime() - days * 86_400_000);
const between = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
/** A usual time needs enough of a past to be usual. */
const LEAST_PAST = 10; const PAST_DAYS = 180;

/** `ids`: the real agencies to look at. Practice agencies are never among them. */
export const FIND: Record<SignalKey, (ids: string[], x: Limits) => Promise<Found[]>> = {
  setup_late: async (ids, x) => {
    const today = dayIn(DEFAULT_ZONE);
    return (await listProjects()).filter((p) => ids.includes(p.agency_id) && p.status === 'active' && p.health !== 'complete' && p.target_on && p.target_on <= addDays(today, -x.days!)).map((p) => {
      const n = between(p.target_on!, today); return { agencyId: p.agency_id, since: p.target_on!, n, strong: n >= x.strong!, said: `The target was ${usDay(p.target_on!)}. ${p.done} of ${count(p.total, 'step')} ${p.done === 1 ? 'is' : 'are'} done.` };
    });
  },
  no_admin: async (ids, x) => {
    // Who joined and never came back counts from the day the agency was made. An agency whose administrators have not joined yet shows under invited staff.
    const rows = await query<{ id: string; admins: number; last: Date }>(`select a.id, count(m.user_id)::int as admins, greatest(a.created_at, max(e.at)) as last from agency a join membership m on m.agency_id = a.id and m.status = 'active' and held_permissions(m.agency_id, m.user_id) @> array['setup.users', 'setup.roles']
      left join lateral (select max(at) as at from auth_event e where e.user_id = m.user_id and e.outcome = 'success') e on true where a.id = any($1::uuid[]) group by a.id, a.created_at`, [ids]);
    return rows.filter((r) => new Date(r.last) < ago(x.days!)).map((r) => { const n = between(day(r.last), dayIn(DEFAULT_ZONE)); return { agencyId: r.id, since: day(r.last), n, strong: n >= x.strong!, said: `None of ${count(r.admins, 'administrator')} signed in for ${count(n, 'day')}.` }; });
  },
  never_signed_in: async (ids, x) => (await query<{ id: string; n: number; first: Date; staff: number }>(`select m.agency_id as id, count(*) filter (where i.at < $2)::int as n, min(i.at) filter (where i.at < $2) as first, (select count(*)::int from membership s where s.agency_id = m.agency_id and s.status in ('invited', 'active')) as staff
      from membership m join "user" u on u.id = m.user_id join lateral (select min(created_at) as at from invitation i where i.agency_id = m.agency_id and lower(i.email) = lower(u.email)) i on true where m.agency_id = any($1::uuid[]) and m.status = 'invited' group by 1`, [ids, ago(x.days!)]))
    .filter((r) => r.n >= x.count!).map((r) => ({ agencyId: r.id, since: day(r.first), n: r.n, strong: r.n >= x.strong!, said: `${r.n} of ${count(r.staff, 'person', 'people')} never accepted the invitation.` })),
  signatures: async (ids, x) => {
    // Each kind against this agency's own usual time, so that a careful agency is not compared with a quick one.
    const rows = await query<{ id: string; kind: 'note' | 'plan'; usual: number; n: number; first: Date }>(`with w as (
        select agency_id, 'note' as kind, signed_at as asked, case when status <> 'pending_cosign' then cosigned_at end as done, status = 'pending_cosign' as open from o_note where agency_id = any($1::uuid[]) and deleted_at is null and signed_at is not null and (status = 'pending_cosign' or cosigned_at > $2)
        union all select agency_id, 'plan', submitted_at, case when status <> 'in_review' then approved_at end, status = 'in_review' from o_care_plan where agency_id = any($1::uuid[]) and deleted_at is null and submitted_at is not null and (status = 'in_review' or approved_at > $2)),
      usual as (select agency_id, kind, percentile_cont(0.5) within group (order by greatest(extract(epoch from done - asked), 0)) as s from w where done is not null group by 1, 2 having count(*) >= ${LEAST_PAST})
      select w.agency_id as id, w.kind, (u.s / 86400)::float as usual, count(*)::int as n, min(w.asked + make_interval(secs => greatest(u.s * $3, 86400))) as first from w join usual u on u.agency_id = w.agency_id and u.kind = w.kind where w.open and w.asked + make_interval(secs => greatest(u.s * $3, 86400)) < $4 group by 1, 2, 3`, [ids, ago(PAST_DAYS), x.times!, now()]);
    const words = (r: { kind: string; usual: number; n: number }) => `${r.n < HIDDEN_BELOW ? `Fewer than ${HIDDEN_BELOW} ${r.kind === 'note' ? 'notes' : 'care plans'}` : count(r.n, r.kind === 'note' ? 'note' : 'care plan')} (usually signed in ${r.usual < 1 ? 'less than a day' : count(Math.round(r.usual), 'day')})`;
    return ids.flatMap((id) => { const mine = rows.filter((r) => r.id === id); const n = mine.reduce((s, r) => s + r.n, 0); if (n < Math.max(x.count!, HIDDEN_BELOW)) return []; return [{ agencyId: id, since: day(mine.map((r) => new Date(r.first)).sort((a, b) => a.getTime() - b.getTime())[0]!), n, strong: n >= x.strong!, said: `${mine.map(words).join(' and ')} wait for a signature.` }]; });
  },
  sending_fails: async (ids, x) => {
    const rows = await query<{ id: string; kind: 'claim' | 'file'; n: number; first: Date }>(`select agency_id as id, 'claim' as kind, count(*)::int as n, min(coalesce(sent_at, created_at)) as first from o_claim_submission where agency_id = any($1::uuid[]) and deleted_at is null and status = 'rejected' and coalesce(sent_at, created_at) > $2 group by 1
      union all select agency_id, 'file', count(*)::int, min(recorded_at) from exchange_send where agency_id = any($1::uuid[]) and state in ('failed', 'unsure', 'lost') and recorded_at > $2 group by 1`, [ids, ago(x.days!)]);
    const words = (r: { kind: string; n: number }) => (r.n < HIDDEN_BELOW ? `fewer than ${HIDDEN_BELOW} ${r.kind === 'claim' ? 'claims' : 'plan files'}` : count(r.n, r.kind === 'claim' ? 'claim' : 'plan file'));
    return ids.flatMap((id) => { const mine = rows.filter((r) => r.id === id); const n = mine.reduce((s, r) => s + r.n, 0); if (n < Math.max(x.count!, HIDDEN_BELOW)) return []; return [{ agencyId: id, since: day(mine.map((r) => new Date(r.first)).sort((a, b) => a.getTime() - b.getTime())[0]!), n, strong: n >= x.strong!, said: `In the last ${x.days} days, ${mine.map(words).join(' and ')} failed.` }]; });
  },
  same_problem: async (ids, x) => {
    const rows = await query<{ id: string; what: string; n: number; first: Date }>(`select agency_id as id, 'Support access was asked for' as what, count(*)::int as n, min(requested_at) as first from pc_support_access where agency_id = any($1::uuid[]) and renews_id is null and requested_at > $2 group by 1
      union all select agency_id, max(title), count(*)::int, min(first_at) from pc_alert where agency_id = any($1::uuid[]) and first_at > $2 group by agency_id, key`, [ids, ago(x.days!)]);
    return ids.flatMap((id) => { const top = rows.filter((r) => r.id === id && r.n >= x.count!).sort((a, b) => b.n - a.n)[0]; return top ? [{ agencyId: id, since: day(top.first), n: top.n, strong: top.n >= x.strong!, said: `${top.what}: ${top.n} times in ${x.days} days.` }] : []; });
  },
};
