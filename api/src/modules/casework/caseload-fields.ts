// What a caseload list shows and filters by that is not typed on the case: the last contact, the next task, when the
// approval ends, the days a contact is overdue and the flags. Worked out when read, so it is never out of date
// (MEMB-173, TASK-224 and TASK-225). The overdue rule is here once: lists, the member's head and My Work read it.
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { date, num, pick, text } from '../../objects/helpers.js';
import { listRecords } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import { lastContactSql } from './standing.js';

/** The agency's day, as SQL: the product's clock, in the agency's own time zone. */
const todaySql = (e: string) => `agency_day(${e}.agency_id, '${now().toISOString()}'::timestamptz)`;
const OPEN_CASE = (e: string) => `${e}.deleted_at is null and coalesce(${e}.stage, 'referral') <> 'closed'`;
/** Days past the next contact date of an open case; empty when nothing is overdue. */
export const overdueDaysSql = (e: string): string => `(case when ${OPEN_CASE(e)} and ${e}.next_contact_due < ${todaySql(e)} then ${todaySql(e)} - ${e}.next_contact_due end)`;
const openTask = (e: string, column: string) => `(select ${column} from o_task t where t.agency_id = ${e}.agency_id and t.episode_id = ${e}.id and t.deleted_at is null and t.status in ('open', 'in_progress', 'waiting') order by t.due_date nulls last, t.created_at limit 1)`;
const memberOf = (e: string, column: string) => `(select ${column} from o_member cm where cm.agency_id = ${e}.agency_id and cm.id = ${e}.member_id)`;

const worked = (field: FieldDef, sql: (alias: string) => string): FieldDef => ({ ...field, readOnly: true, sql });

export const caseloadFields: FieldDef[] = [
  worked(date('last_signed_contact', 'Last contact'), lastContactSql),
  worked(num('contact_overdue_days', 'Contact overdue (days)'), overdueDaysSql),
  worked(text('next_task', 'Next task'), (e) => openTask(e, 't.subject')),
  worked(date('next_task_due', 'Next task due'), (e) => openTask(e, 't.due_date')),
  worked(date('authorization_ends', 'Approval ends'), (e) => `(select max(a.end_date) from o_authorization a where a.agency_id = ${e}.agency_id and a.member_id = ${e}.member_id and (a.episode_id is null or a.episode_id = ${e}.id) and a.deleted_at is null and a.status in ('approved', 'partial'))`),
  worked(pick('member_language', 'Language', 'language'), (e) => memberOf(e, 'cm.spoken_language')),
  worked(text('member_flags', 'Flags'), (e) => `nullif(concat_ws(', ',
    case when ${memberOf(e, 'cm.safety_hold')} then 'Safety hold' end,
    case when ${OPEN_CASE(e)} and ${e}.stage = 'enrolled' and not exists (select 1 from o_coverage cv where cv.agency_id = ${e}.agency_id and cv.member_id = ${e}.member_id and cv.deleted_at is null and (cv.end_date is null or cv.end_date >= ${todaySql(e)})) then 'No current coverage' end), '')`),
];

export const memberOverdueField: FieldDef = worked(num('contact_overdue_days', 'Contact overdue (days)'),
  (m) => `(select max(${overdueDaysSql('oe')}) from o_episode oe where oe.agency_id = ${m}.agency_id and oe.member_id = ${m}.id)`);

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
