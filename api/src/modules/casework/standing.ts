// Three questions that many screens answer about a case: when was the member last in contact, was there a contact this month, and which authorization is ending. Each has one definition, here.
// The supervisor's figures, supervision, My work, the case page and the reports use it, so that they show the same number.
import { NOT_A_CONTACT } from '../clinical/note-rules.js';

const quoted = (list: readonly string[]) => list.map((x) => `'${x}'`).join(', ');

/** A contact with the member that a signed note proves: the service took place, the member took part, and it was not a meeting of staff or paperwork. */
export const memberContactSql = (n: string): string =>
  `${n}.deleted_at is null and ${n}.status in ('signed', 'amended') and coalesce(${n}.type, '') not in (${quoted(NOT_A_CONTACT)}) and coalesce(${n}.encounter_status, 'completed') = 'completed' and ${n}.member_present is not false and coalesce(${n}.contact_method, '') <> 'collateral'`;
/** The same for one note in hand. */
export const isMemberContact = (note: Record<string, unknown>): boolean =>
  ['signed', 'amended'].includes(String(note.status ?? '')) && !NOT_A_CONTACT.includes(String(note.type ?? '')) && String(note.encounter_status ?? 'completed') === 'completed' && note.member_present !== false && note.contact_method !== 'collateral';
/** The day of the last signed contact on a case: what the monthly contact rules and reports count. */
export const lastSignedContactSql = (e: string): string => `(select max(lc.service_date) from o_note lc where lc.agency_id = ${e}.agency_id and lc.episode_id = ${e}.id and ${memberContactSql('lc')})`;
/**
 * “Last contact”, the same day on the Episodes list, the case page, supervision and My work: when a person last spoke with or saw the member.
 * That is an attempt that reached them, a call from them that was answered, a signed note of a service they were part of, or a day on file from a prior system. The case keeps that day, worked out in case-facts.ts and nowhere else.
 */
export const lastContactSql = (e: string): string => `${e}.last_contact_on`;
/** Days on which the member, or who speaks for them, called and was spoken with (log_conversation_call). A missed call, a voicemail or a wrong number is none. */
const answeredCallSql = (e: string): string => `(select max(agency_day(mc.agency_id, mc.created_at)) from msg_message mc where mc.agency_id = ${e}.agency_id and mc.contact_episode_id = ${e}.id and mc.deleted_at is null)`;
/** The same from the notes, attempts and answered calls themselves. The newest day counts, so a call that is written as a note too counts once. Only case-facts.ts asks this; everything else reads the day on the case. */
export const provenContactSql = (e: string): string => `greatest(${lastSignedContactSql(e)}, ${answeredCallSql(e)}, (select max(agency_day(ra.agency_id, ra.attempted_at)) from o_outreach_attempt ra
  where ra.agency_id = ${e}.agency_id and ra.episode_id = ${e}.id and ra.deleted_at is null and ra.outcome in ('reached', 'reached_helper', 'booked') and not exists (select 1 from o_outreach_attempt rc where rc.corrects_id = ra.id and rc.deleted_at is null)))`;
/** How many signed contacts a case had between two days. */
export const contactsSql = (e: string, from: string, to: string): string => `(select count(*) from o_note lc where lc.agency_id = ${e}.agency_id and lc.episode_id = ${e}.id and lc.service_date between ${from} and ${to} and ${memberContactSql('lc')})`;
/** An enrolled member without a signed contact since the first of the month. A case in outreach has its own rule: no attempt in 7 days. */
export const noContactSql = (e: string, monthStart: string): string => `${e}.stage = 'enrolled' and not exists (select 1 from o_note lc where lc.agency_id = ${e}.agency_id and lc.episode_id = ${e}.id and lc.service_date >= ${monthStart} and ${memberContactSql('lc')})`;

/**
 * Another authorization that takes over from this one: same member, plan and program, the same kind (outreach or services), and it ends later. Community Supports are separate services of one
 * program, so there the service code has to match too.
 */
export const takesOverSql = (a: string, statuses: readonly string[] = ['approved', 'partial']): string =>
  `exists (select 1 from o_authorization nx where nx.agency_id = ${a}.agency_id and nx.member_id = ${a}.member_id and nx.payer_id = ${a}.payer_id and nx.id <> ${a}.id and nx.deleted_at is null and nx.status in (${quoted(statuses)})
     and (coalesce(nx.type, '') = 'outreach') = (coalesce(${a}.type, '') = 'outreach') and (nx.program_id is null or ${a}.program_id is null or nx.program_id = ${a}.program_id)
     and (nx.service_code is null or ${a}.service_code is null or nx.service_code = ${a}.service_code or not exists (select 1 from o_program px where px.id = ${a}.program_id and px.type = 'cs'))
     and (nx.status not in ('approved', 'partial') or coalesce(nx.end_date, 'infinity'::date) > ${a}.end_date))`;
/** The open case an authorization belongs to: the one it names, or any open case of the member when it names none. */
export const caseOfAuthSql = (a: string, e: string): string => `${e}.agency_id = ${a}.agency_id and ${e}.deleted_at is null and coalesce(${e}.stage, 'referral') <> 'closed' and ${e}.member_id = ${a}.member_id and (${a}.episode_id is null or ${e}.id = ${a}.episode_id)`;
/** An approved authorization for services that ends between two days, on an open case, with nothing approved after it. */
export const authEndingSql = (a: string, from: string, to: string): string =>
  `${a}.deleted_at is null and ${a}.status in ('approved', 'partial') and coalesce(${a}.type, 'initial') <> 'outreach' and ${a}.end_date between ${from} and ${to} and exists (select 1 from o_episode ex where ${caseOfAuthSql(a, 'ex')}) and not ${takesOverSql(a)}`;
/** An approved authorization whose dates include the day. */
export const authInEffectSql = (a: string, on: string): string => `${a}.status in ('approved', 'partial') and (${a}.start_date is null or ${a}.start_date <= ${on}) and (${a}.end_date is null or ${a}.end_date >= ${on})`;
/** Units still to use, before booked visits. Nothing when the plan stated no units. */
export const unitsLeftSql = (a: string): string => `case when ${a}.units_authorized is not null then greatest(0, ${a}.units_authorized - coalesce(${a}.units_used, 0) - coalesce(${a}.units_booked, 0)) end`;
