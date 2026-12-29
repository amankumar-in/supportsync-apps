// What a caseload list shows and filters by that is not typed on the case: the last contact, the next task, when the
// approval ends, the days a contact is overdue and the flags. Worked out when read, so it is never out of date
// (MEMB-173, TASK-224 and TASK-225). The overdue rule is here once: lists, the member's head and My Work read it.
import { programNameSql } from '../../platform/program-name.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { date, num, pick, text, user } from '../../objects/helpers.js';
import { listRecords } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import { sealedFilter } from '../../platform/sealed-fields.js';
import { lastContactSql, authInEffectSql, unitsLeftSql } from './standing.js';
import { attemptCountsSql } from '../programs/outreach.js';

/** The agency's day, as SQL: the product's clock, in the agency's own time zone. */
const todaySql = (e: string) => `agency_day(${e}.agency_id, '${now().toISOString()}'::timestamptz)`;
const OPEN_CASE = (e: string) => `${e}.deleted_at is null and coalesce(${e}.stage, 'referral') <> 'closed'`;
/** Days past the next contact date of an open case; empty when nothing is overdue. */
export const overdueDaysSql = (e: string): string => `(case when ${OPEN_CASE(e)} and ${e}.next_contact_due < ${todaySql(e)} then ${todaySql(e)} - ${e}.next_contact_due end)`;
const openTask = (e: string, column: string) => `(select ${column} from o_task nt where nt.agency_id = ${e}.agency_id and nt.episode_id = ${e}.id and nt.deleted_at is null and nt.status in ('open', 'in_progress', 'waiting') order by nt.due_date nulls last, nt.created_at limit 1)`;
const memberOf = (e: string, column: string) => `(select ${column} from o_member cm where cm.agency_id = ${e}.agency_id and cm.id = ${e}.member_id)`;

const worked = (field: FieldDef, sql: (alias: string) => string): FieldDef => ({ ...field, readOnly: true, sql });

/** Whether this person is out of office right now: an absence on the calendar that nobody declined (MEMB-164). */
export const awaySql = (agency: string, person: string): string => `exists (select 1 from o_calendar_event ab where ab.agency_id = ${agency} and ab.staff_id = ${person} and ab.kind = 'out_of_office' and ab.deleted_at is null
  and coalesce(ab.approval_status, 'not_needed') in ('approved', 'not_needed') and ab.start_at <= '${now().toISOString()}'::timestamptz and ab.end_at > '${now().toISOString()}'::timestamptz)`;
// The backup covers only while the absence lasts: nothing is given or taken back by hand.
export const episodeCoverField: FieldDef = worked(user('covered_by', 'Covered by'), (e) => `(case when ${OPEN_CASE(e)} and ${awaySql(`${e}.agency_id`, `${e}.care_manager_id`)} then ${e}.backup_care_manager_id end)`);
export const taskCoverField: FieldDef = worked(user('covered_by', 'Covered by'), (t) => `(case when ${t}.status in ('open', 'in_progress', 'waiting') and ${awaySql(`${t}.agency_id`, `${t}.assignee_id`)}
  then coalesce(${t}.backup_assignee_id, (select ce.backup_care_manager_id from o_episode ce where ce.agency_id = ${t}.agency_id and ce.id = ${t}.episode_id)) end)`);

/** On the Authorizations list: what is left of the units and of the dates (ELIG-174, ELIG-206). */
export const authorizationListFields: FieldDef[] = [
  worked(num('units_left', 'Units left'), unitsLeftSql),
  worked(num('days_left', 'Days left'), (a) => `(case when ${authInEffectSql(a, todaySql(a))} then ${a}.end_date - ${todaySql(a)} end)`),
];
/** How often the person was tried in this case, by way of trying (MEMB-195). */
export const attemptsByMethodSql = (e: string): string => `(select string_agg(x.method || ' ' || x.n, ', ' order by x.method) from (select case o.method when 'phone' then 'Phone call' when 'text' then 'Text message' when 'street' then 'Street' when 'collateral' then 'Provider or family' when 'in_person' then 'In person' else initcap(o.method) end as method, count(*) as n from o_outreach_attempt o where o.agency_id = ${e}.agency_id and o.episode_id = ${e}.id and ${attemptCountsSql('o')} group by 1) x)`;

export const caseloadFields: FieldDef[] = [
  worked(date('last_contact', 'Last contact'), lastContactSql),
  worked(num('contact_overdue_days', 'Contact overdue (days)'), overdueDaysSql),
  worked(text('next_task', 'Next task'), (e) => openTask(e, 'nt.subject')),
  worked(date('next_task_due', 'Next task due'), (e) => openTask(e, 'nt.due_date')),
  worked(date('authorization_ends', 'Approval ends'), (e) => `(select max(a.end_date) from o_authorization a where a.agency_id = ${e}.agency_id and a.member_id = ${e}.member_id and (a.episode_id is null or a.episode_id = ${e}.id) and a.deleted_at is null and a.status in ('approved', 'partial'))`),
  worked(num('authorization_days_left', 'Approval days left'), (e) => `(select max(a.end_date) - ${todaySql(e)} from o_authorization a where a.agency_id = ${e}.agency_id and a.member_id = ${e}.member_id and (a.episode_id is null or a.episode_id = ${e}.id) and a.deleted_at is null and ${authInEffectSql('a', todaySql(e))})`),
  worked(pick('member_language', 'Language', 'language'), (e) => memberOf(e, 'cm.spoken_language')),
  worked(text('attempts_by_method', 'Attempts by method'), attemptsByMethodSql),
  worked(num('waitlist_place', 'Place in line'), (e) => `(case when ${e}.waitlisted_on is not null then 1 + (select count(*) from o_episode w where w.agency_id = ${e}.agency_id and w.program_id = ${e}.program_id and w.deleted_at is null and w.waitlisted_on is not null and (coalesce(w.waitlist_priority, 0) > coalesce(${e}.waitlist_priority, 0) or (coalesce(w.waitlist_priority, 0) = coalesce(${e}.waitlist_priority, 0) and (w.waitlisted_on, w.id) < (${e}.waitlisted_on, ${e}.id)))) end)`),
  worked(text('member_flags', 'Flags'), (e) => `nullif(concat_ws(', ',
    case when ${memberOf(e, 'cm.safety_hold')} then 'Safety hold' end,
    case when ${OPEN_CASE(e)} and ${e}.stage = 'enrolled' and not exists (select 1 from o_coverage cv where cv.agency_id = ${e}.agency_id and cv.member_id = ${e}.member_id and cv.deleted_at is null and (cv.end_date is null or cv.end_date >= ${todaySql(e)})) then 'No current coverage' end), '')`),
];

export const memberOverdueField: FieldDef = worked(num('contact_overdue_days', 'Contact overdue (days)'),
  (m) => `(select max(${overdueDaysSql('oe')}) from o_episode oe where oe.agency_id = ${m}.agency_id and oe.member_id = ${m}.id)`);

/** A member by a plan's number on one of their coverages. The number is kept encrypted: only the whole number finds them, by its key. */
const planNumber: NonNullable<FieldDef['findBy']> = (m, agencyId, filter, p) => {
  const without = ['ne', 'not_in', 'not_contains', 'is_empty'].includes(filter.op); const any = ['is_empty', 'is_not_empty'].includes(filter.op);
  const same = sealedFilter({ key: 'member_number_text', label: 'Policy or plan number', sealed: true }, agencyId, { op: any ? 'is_not_empty' : without ? (filter.op === 'not_in' ? 'in' : filter.op === 'not_contains' ? 'contains' : 'eq') : filter.op, value: filter.value }, 'pn.member_number_text', 'pn.member_number_text__match', p);
  return `${without ? 'not ' : ''}exists (select 1 from o_coverage pn where pn.agency_id = ${m}.agency_id and pn.member_id = ${m}.id and pn.deleted_at is null and ${same})`;
};

/** What the member list says about coverage and cases (MEMB-001). Tagged cases are hidden by the database itself, so they are not named here. */
const openCases = (m: string, column: string, join = '') => `(select ${column} from o_episode me ${join} where me.agency_id = ${m}.agency_id and me.member_id = ${m}.id and ${OPEN_CASE('me')})`;
export const memberListFields: FieldDef[] = [
  worked(text('primary_payer', 'Primary payer'), (m) => `(select py.name from o_coverage cv join o_payer py on py.agency_id = cv.agency_id and py.id = cv.payer_id where cv.agency_id = ${m}.agency_id and cv.member_id = ${m}.id and cv.deleted_at is null
    and (cv.end_date is null or cv.end_date >= ${todaySql(m)}) order by cv.effective_date desc nulls last, cv.created_at desc limit 1)`),
  worked(text('programs', 'Programs'), (m) => openCases(m, `string_agg(distinct ${programNameSql('mp', 'me.member_id', 'me')}, ', ')`, 'join o_program mp on mp.agency_id = me.agency_id and mp.id = me.program_id')),
  // The extra fields of an advanced search (MEMB-003): a plan's member number, and the people around the member.
  { ...worked(text('policy_numbers', 'Policy or plan number', { help: 'Found by the whole number.' }), (m) => `(select string_agg(pn.member_number_text, ', ') from (select distinct on (pn.member_number_text__match) pn.member_number_text from o_coverage pn where pn.agency_id = ${m}.agency_id and pn.member_id = ${m}.id and pn.deleted_at is null and pn.member_number_text is not null) pn)`), findBy: planNumber },
  worked(text('family_names', 'Family or helper'), (m) => `(select string_agg(fc.first_name || ' ' || fc.last_name, ', ' order by fc.last_name) from o_member_contact fc where fc.agency_id = ${m}.agency_id and fc.member_id = ${m}.id and fc.deleted_at is null)`),
  worked(text('attempts_by_method', 'Outreach attempts'), (m) => openCases(m, `nullif(string_agg(${attemptsByMethodSql('me')}, '; '), '')`)),
  worked(text('case_stages', 'Case stage'), (m) => openCases(m, "string_agg(distinct initcap(coalesce(me.stage, 'referral')), ', ')")),
];

export interface ContactDue { episode_id: string; member_id: string; care_manager_id: string | null; due: string; days_overdue: number; stage: string }

/** Contacts and outreach that are due today or overdue, as far as this person may see. The one source for work lists. */
export async function contactsDue(ctx: Ctx, options: { userId?: string; today: string; limit?: number }): Promise<ContactDue[]> {
  const found = await listRecords(ctx, 'episode', {
    filters: [{ field: 'next_contact_due', op: 'lte', value: options.today }, { field: 'stage', op: 'ne', value: 'closed' }, ...(options.userId ? [{ field: 'care_manager_id', op: 'eq' as const, value: options.userId }] : [])],
    sort: [{ field: 'next_contact_due', dir: 'asc' }], page: 1, pageSize: options.limit ?? 200,
  });
  return found.records.map((e) => ({
    episode_id: String(e.id), member_id: String(e.member_id), care_manager_id: (e.care_manager_id as string | null) ?? null, stage: String(e.stage),
    due: String(e.next_contact_due).slice(0, 10), days_overdue: Number(e.contact_overdue_days ?? 0),
  }));
}
