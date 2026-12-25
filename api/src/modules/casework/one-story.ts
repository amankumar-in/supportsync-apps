// The stage of a case, its engagement, the status of its referral and the status of the member are set in different steps by different people, and each may say more than the others. What they may not do is
// contradict one another: an enrolled member who is a "Prospect", a case at work whose referral still waits to be accepted, somebody enrolled whose engagement is "Pending outreach". Here stands which one
// gives way, once, for every step, import and older record. The case leads: it holds the work. Precedent: record-triggered field updates of a Salesforce household, where the account follows its open cases.
import { query } from '../../db/client.js';
import { both, defineCopy, type Change } from '../../platform/facts.js';

export const MEMBER_STATUS = 'member_status'; export const ENGAGED = 'case_engagement'; export const ACCEPTED = 'referral_accepted';
const newOr = (...fields: string[]) => (c: Change) => (c.type === 'created' || c.type === 'restored' || fields.some((f) => c.changes[f]) ? [c.record.id] : []);

const cases = (m: string, which: string) => `exists (select 1 from o_episode e where e.agency_id = ${m}.agency_id and e.member_id = ${m}.id and e.deleted_at is null and ${which})`;
/** When the member's status last became this one, from the history. A day that a person typed says when it was so, not when they decided it. */
const became = (m: string, status: string) => `(select max(l.at) from audit_log l where l.agency_id = ${m}.agency_id and l.object = 'member' and l.record_id = ${m}.id::text and l.changes #>> '{status,to}' = '${status}')`;
const moved = (to?: string) => `(select max(s.at) from stage_move s where s.agency_id = e.agency_id and s.object = 'episode' and s.record_id = e.id${to ? ` and s.to_stage = '${to}'` : ''})`;
// Somebody marked inactive comes back with a case that was opened, or taken up again, afterwards. What a person decided stands against the case that was already there, whichever day they gave.
// Without a history (an import) the case has to be younger than the member's record.
const back = (m: string) => `coalesce(greatest(e.created_at, ${moved()}) > ${became(m, 'inactive')}, agency_day(e.agency_id, e.created_at) > greatest(${m}.inactive_on, agency_day(${m}.agency_id, ${m}.created_at)) or (${m}.inactive_reason is null and (${m}.inactive_on is null or agency_day(e.agency_id, e.created_at) = ${m}.inactive_on)))`;
// The closing of the last case makes the member inactive, once. Whoever is set back to active by hand afterwards stays so.
const left = (m: string) => `${moved('closed')} > coalesce(${became(m, 'active')}, ${m}.created_at)`;
const memberStatus = (m: string) => `case
  when coalesce(${m}.status, 'prospect') = 'prospect' and ${cases(m, `e.stage in ('enrolled', 'closing') and (e.stage = 'enrolled' or e.enrolled_on is not null)`)} then 'active'
  when ${m}.status = 'inactive' and ${cases(m, `e.stage = 'enrolled' and ${back(m)}`)} then 'active'
  when ${m}.status = 'inactive' and ${cases(m, `coalesce(e.stage, 'referral') in ('referral', 'outreach') and ${back(m)}`)} then 'prospect'
  when ${m}.status = 'active' and ${cases(m, `e.stage = 'closed' and ${left(m)}`)} and not ${cases(m, `coalesce(e.stage, 'referral') <> 'closed'`)} then 'inactive'
  else ${m}.status end`;
defineCopy({
  key: MEMBER_STATUS, rule: true, reason: 'The member’s cases', object: 'member', when: (m) => `${m}.status is distinct from 'deceased' and ${memberStatus(m)} is distinct from ${m}.status`,
  sets: {
    status: memberStatus, inactive_on: (m) => `case when ${memberStatus(m)} = 'inactive' then coalesce((select max(e.closed_on) from o_episode e where e.agency_id = ${m}.agency_id and e.member_id = ${m}.id and e.deleted_at is null), ${m}.inactive_on) end`,
    inactive_reason: () => 'null::text',
  },
  follows: { episode: (c) => (newOr('stage', 'enrolled_on', 'member_id')(c).length || c.type === 'deleted' ? both(c, 'member_id') : []) },
});

/** Somebody who is or was enrolled has agreed. What they decided since (declined) stands. */
defineCopy({
  key: ENGAGED, rule: true, reason: 'The member is enrolled', object: 'episode', when: (e) => `(${e}.stage = 'enrolled' or ${e}.enrolled_on is not null) and coalesce(${e}.engagement_status, 'pending') in ('pending', 'outreach_initiated')`,
  sets: { engagement_status: () => `'accepted'`, engagement_status_date: (e) => `coalesce(${e}.enrolled_on, ${e}.engagement_status_date)` }, follows: { episode: newOr('stage', 'enrolled_on', 'engagement_status') },
});

// A case that was opened for a referral, or for the same program after the referral came in, is the answer to it: nobody is asked to accept it once more.
const answer = (r: string) => `(select x.id, x.created_at from o_episode x where x.agency_id = ${r}.agency_id and x.deleted_at is null and x.member_id = ${r}.member_id
  and (x.referral_id = ${r}.id or x.id = ${r}.episode_id or (${r}.program_id is not null and x.program_id = ${r}.program_id and (${r}.service_key is null or x.service_key is null or x.service_key = ${r}.service_key) and x.created_at >= ${r}.received_at))
  order by (x.referral_id = ${r}.id or x.id = ${r}.episode_id) desc, x.created_at limit 1)`;
const of = (r: string, what: string) => `(select ${what} from ${answer(r)} a)`;
defineCopy({
  key: ACCEPTED, rule: true, reason: 'Its case was opened', object: 'referral',
  when: (r) => `coalesce(${r}.status, 'new') in ('new', 'in_review', 'waiting', 'waitlisted') and coalesce(${r}.direction, 'in') <> 'out' and ${r}.member_id is not null and exists ${answer(r)}`,
  sets: {
    status: () => `'converted'`, episode_id: (r) => of(r, 'a.id'), decided_at: (r) => `greatest(${of(r, 'a.created_at')}, ${r}.received_at)`, status_date: (r) => `agency_day(${r}.agency_id, greatest(${of(r, 'a.created_at')}, ${r}.received_at))`,
    acknowledged_at: (r) => `coalesce(${r}.acknowledged_at, greatest(${of(r, 'a.created_at')}, ${r}.received_at))`, waitlist_priority: () => 'null::int', waitlisted_on: () => 'null::date',
  },
  follows: {
    referral: newOr('episode_id', 'member_id', 'status'),
    episode: async (c) => (c.type === 'created' || c.type === 'restored' || c.changes.referral_id || c.changes.program_id
      ? (await query<{ id: string }>(`select id from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'new') in ('new', 'in_review', 'waiting', 'waitlisted')`, [c.ctx.agency.id, c.record.member_id])).map((x) => x.id) : []),
  },
});
