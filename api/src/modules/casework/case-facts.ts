// What a case keeps of facts that other records hold: the last contact, the next one, the outreach made, the day coverage was verified, the ASCMI consent, and the days the first assessment and the first
// care plan were finished. Each is worked out from the notes, attempts, checks, consents, forms and plans themselves (platform/facts.ts), so the case, the lists, the reports and the workflow show one value.
import { atOnce, query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { both, defineCopy, settle, type Change } from '../../platform/facts.js';
import { answersForSql, finishedSql, currentSql } from '../eligibility/latest.js';
import { attemptCountsSql, IN_PERSON_METHODS, outreachMade, outreachMet, outreachRule } from '../programs/outreach.js';
import { provenContactSql } from './standing.js';

export const NEXT_CONTACT_DAYS = 30;
/** How many days may pass between contacts: what the signed contact tier of the assessment asks for (`contact_days` on the case) or the program's own number for the case's acuity, whichever is shorter, else 30. */
export const contactDaysSql = (e: string): string => `coalesce(least(${e}.contact_days, (select nullif(case ${e}.acuity when 'low' then p.contact_days_low when 'normal' then p.contact_days_normal when 'high' then p.contact_days_high when 'urgent' then p.contact_days_urgent end, 0)
  from o_program p where p.agency_id = ${e}.agency_id and p.id = ${e}.program_id)), ${NEXT_CONTACT_DAYS})::int`;
/** When a person last spoke with or saw the member: proven by a signed note, an attempt that reached them or a call from them that was answered, or the day a prior system gave. */
const lastSql = (e: string): string => `greatest(${provenContactSql(e)}, ${e}.prior_contact_on)`;
/** The next contact: a day that a person chose and that still lies after the last contact, else the program's number of days after it. Nobody is due for a contact on a closed case; reopened, it has its date again. */
const nextSql = (e: string): string => `case when ${e}.stage = 'closed' or exists (select 1 from o_member gone where gone.id = ${e}.member_id and gone.agency_id = ${e}.agency_id and gone.date_of_death is not null) then null when ${e}.next_contact_set > coalesce(${lastSql(e)}, '-infinity'::date) then ${e}.next_contact_set else ${lastSql(e)} + ${contactDaysSql(e)} end`;
const open = (e: string) => `coalesce(${e}.stage, 'referral') <> 'closed'`;

/** Whether a signed form of the agency still needs a reviewer: one was asked or returned it, the agency named who reviews assessments, or somebody in training signed it, or the form is final only with a clinician's signature. Without any of these a signed form is finished ("Review status: Not needed"). */
export const needsReviewSql = (r: string): string => `(coalesce(${r}.review_status, 'not_needed') in ('pending', 'returned') or (coalesce(${r}.review_status, 'not_needed') = 'not_needed' and (${r}.clinician_signs is true or
  exists (select 1 from agency a, jsonb_array_elements(case when jsonb_typeof(a.settings #> '{clinical,reviewers}') = 'array' then a.settings #> '{clinical,reviewers}' else '[]'::jsonb end) l where a.id = ${r}.agency_id and l ->> 'type' = 'assessment')
  or coalesce('trainee' = any(held_role_keys(${r}.agency_id, ${r}.signed_by)), false))))`;
/** The first assessment of the case that is finished: the agency's own form once a reviewer approved it, or once it is signed where no review is needed, or the plan's form once it is final. A form without a case belongs to the case that was open that day. */
const assessedSql = (e: string): string => `coalesce(${e}.assessment_set, least(
  (select min(r.administered_on) from o_form_response r where r.agency_id = ${e}.agency_id and r.member_id = ${e}.member_id and r.deleted_at is null and r.category = 'assessment' and ((r.review_status = 'approved' and r.status in ('completed', 'signed', 'amended')) or (r.status in ('signed', 'amended') and not ${needsReviewSql('r')})) and r.practice_mode is not true
     and (r.episode_id = ${e}.id or (r.episode_id is null and r.administered_on between agency_day(${e}.agency_id, ${e}.created_at) and coalesce(${e}.closed_on, 'infinity'::date)))),
  (select min(agency_day(f.agency_id, f.finalized_at)) from o_plan_form f where f.agency_id = ${e}.agency_id and f.episode_id = ${e}.id and f.deleted_at is null and f.form_kind = 'assessment' and f.finalized_at is not null and f.status not in ('cancelled', 'rejected'))))`;
/** The first care plan that was approved, here or on the plan's own form. The initial inquiry form of a plan is not a care plan. */
const plannedSql = (e: string): string => `coalesce(${e}.care_plan_set, least(
  (select min(agency_day(c.agency_id, c.approved_at)) from o_care_plan c where c.agency_id = ${e}.agency_id and c.episode_id = ${e}.id and c.deleted_at is null and c.approved_at is not null),
  (select min(agency_day(f.agency_id, f.finalized_at)) from o_plan_form f where f.agency_id = ${e}.agency_id and f.episode_id = ${e}.id and f.deleted_at is null and f.form_kind = 'care_plan' and f.form_id !~ 'DII' and f.finalized_at is not null and f.status not in ('cancelled', 'rejected'))))`;
const attempts = (e: string, what: string): string => `(select ${what} from o_outreach_attempt o where o.agency_id = ${e}.agency_id and o.episode_id = ${e}.id and ${attemptCountsSql('o')})`;

/** The newest answer about the coverage that pays for the case says active: the day it was given. A newer answer of the same payer that says otherwise takes the day away. */
const verifiedSql = (e: string): string => `(select case when v.active then agency_day(v.agency_id, v.run_at) end from o_eligibility_check v where v.agency_id = ${e}.agency_id and v.member_id = ${e}.member_id and v.active is not null and ${finishedSql('v')} and ${answersForSql('v', `${e}.payer_id`)} order by ${currentSql('v')} limit 1)`;
/** The newest ASCMI consent decides. One that was withdrawn or has run out leaves the question open again. */
const consentSql = (e: string, what: string): string => `(select case when k.status in ('active', 'expiring', 'declined') then ${what} end from o_consent k where k.agency_id = ${e}.agency_id and k.member_id = ${e}.member_id and k.deleted_at is null and k.type like 'ascmi%'
  and k.status in ('active', 'expiring', 'declined', 'expired', 'revoked') order by coalesce(k.signed_on, k.declined_on, agency_day(k.agency_id, k.created_at)) desc, k.created_at desc limit 1)`;

const casesOf = async (c: Change, memberId: unknown): Promise<string[]> => (memberId ? (await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'`, [c.ctx.agency.id, memberId])).map((r) => r.id) : []);
const casesIn = async (c: Change, programId: unknown): Promise<string[]> => (programId ? (await query<{ id: string }>(`select id from o_episode where agency_id = $1 and program_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'`, [c.ctx.agency.id, programId])).map((r) => r.id) : []);
/** A new case, or one of these fields changed. */
const own = (...fields: string[]) => (c: Change) => (c.type === 'created' || c.type === 'restored' || fields.some((f) => c.changes[f]) ? [c.record.id] : []);

export const CONTACT = 'case_contact', OUTREACH = 'case_outreach', ANSWERS = 'case_answers', DONE = 'case_done';
defineCopy({
  key: CONTACT, reason: 'Contacts on file', object: 'episode', first: keepByHand, sets: { last_contact_on: lastSql, next_contact_due: nextSql }, byHand: { next_contact_due: 'next_contact_set' },
  follows: { episode: own('stage', 'acuity', 'contact_days', 'program_id', 'next_contact_due', 'next_contact_set', 'prior_contact_on'), note: (c) => both(c, 'episode_id'), outreach_attempt: (c) => both(c, 'episode_id'),
    member: (c) => (c.changes.date_of_death ? casesOf(c, c.record.id) : []),
    program: (c) => (Object.keys(c.changes).some((k) => k.startsWith('contact_days_')) ? casesIn(c, c.record.id) : []) },
});
defineCopy({
  key: OUTREACH, reason: 'Outreach on file', object: 'episode', first: keepByHand,
  sets: { outreach_attempts: (e) => attempts(e, 'count(*)'), outreach_in_person: (e) => attempts(e, `count(*) filter (where o.method in (${IN_PERSON_METHODS.map((m) => `'${m}'`).join(', ')}))`),
    outreach_started_on: (e) => `coalesce(${e}.outreach_started_set, ${attempts(e, 'min(agency_day(o.agency_id, o.attempted_at))')})` },
  byHand: { outreach_started_on: 'outreach_started_set' },
  // What the plan asks for is a rule with an edition and a day. A closed case keeps the rule it was closed under.
  workSets: ['outreach_attempts_required', 'outreach_minimum_met'],
  work: async (ctx, e) => { if (e.stage === 'closed') return {}; const rule = await outreachRule(query, ctx.agency.id, e, agencyToday(ctx)); return { outreach_attempts_required: rule?.attempts ?? null, outreach_minimum_met: outreachMet(rule, await outreachMade(query, ctx.agency.id, e.id)) }; },
  follows: { episode: own('populations', 'hard_to_reach', 'program_id', 'payer_id', 'outreach_started_on'), outreach_attempt: (c) => both(c, 'episode_id'), program_rule: (c) => casesIn(c, c.record.program_id), member: (c) => (c.changes.interpreter_needed ? casesOf(c, c.record.id) : []) },
});
defineCopy({
  key: ANSWERS, reason: 'Coverage checks and consents on file', object: 'episode', first: keepByHand, when: open,
  sets: { eligibility_verified_on: verifiedSql, consent_status: (e) => consentSql(e, `case when k.status = 'declined' then 'declined' else 'signed' end`), consent_recorded_on: (e) => consentSql(e, 'coalesce(k.signed_on, k.declined_on, agency_day(k.agency_id, k.created_at))') },
  follows: { episode: own('member_id', 'payer_id'), eligibility_check: (c) => casesOf(c, c.record.member_id), consent: (c) => (String(c.record.type ?? '').startsWith('ascmi') ? casesOf(c, c.record.member_id) : []) },
});
defineCopy({
  key: DONE, reason: 'Finished assessment and care plan on file', object: 'episode', first: keepByHand, sets: { assessment_done: assessedSql, care_plan_done: plannedSql }, byHand: { assessment_done: 'assessment_set', care_plan_done: 'care_plan_set' },
  follows: { episode: own('assessment_done', 'care_plan_done'), form_response: async (c) => (c.record.category !== 'assessment' ? [] : [...both(c, 'episode_id'), ...(c.record.episode_id ? [] : await casesOf(c, c.record.member_id))]), care_plan: (c) => both(c, 'episode_id'), plan_form: (c) => both(c, 'episode_id') },
});

/** The case's contacts are up to date before a rule reads them. */
export const settleCase = async (...args: [Parameters<typeof settle>[0], string]): Promise<void> => { for (const key of [CONTACT, OUTREACH]) await settle(args[0], key, [args[1]]); };

/**
 * Once in each agency, for cases from before these fields followed their source: a date that nothing on file proves was put there by a person or came with an import, and stays as that. Without it the
 * first working out would lose the date, so every copy asks for it first (`first`). Whether a person chose the next contact is asked of the history: what the product wrote by itself gave a reason there.
 */
const IMPORTED = `exists (select 1 from import_external_id x where x.agency_id = e.agency_id and x.object = 'episode' and x.record_key = e.id::text)`;
export async function keepByHand(agencyId: string): Promise<void> {
  if ((await query(`select 1 from agency where id = $1 and settings #>> '{case_facts}' = 'on'`, [agencyId])).length) return;
  const byPerson = (field: string) => `(${IMPORTED} or exists (select 1 from audit_log l where l.agency_id = e.agency_id and l.object = 'episode' and l.record_id = e.id::text and l.user_id not like 'system%' and l.reason is null and l.changes ? '${field}'))`;
  await atOnce(async () => {
    await query(
      `update o_episode e set next_contact_set = coalesce(e.next_contact_set, case when e.next_contact_due > coalesce(${provenContactSql('e')}, '-infinity'::date) and e.next_contact_due is distinct from ${provenContactSql('e')} + ${contactDaysSql('e')} and (${provenContactSql('e')} is null or ${byPerson('next_contact_due')}) then e.next_contact_due end),
         prior_contact_on = coalesce(e.prior_contact_on, case when ${provenContactSql('e')} is null and ${IMPORTED} then e.last_contact_on end),
         assessment_set = coalesce(e.assessment_set, case when ${assessedSql('e')} is null then e.assessment_done end), care_plan_set = coalesce(e.care_plan_set, case when ${plannedSql('e')} is null then e.care_plan_done end),
         outreach_started_set = coalesce(e.outreach_started_set, case when e.outreach_started_on is distinct from ${attempts('e', 'min(agency_day(o.agency_id, o.attempted_at))')} then e.outreach_started_on end)
        where e.agency_id = $1 and (e.next_contact_due is not null or e.last_contact_on is not null or e.assessment_done is not null or e.care_plan_done is not null or e.outreach_started_on is not null)`, [agencyId]);
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{case_facts}', '"on"') where id = $1`, [agencyId]);
  });
}
