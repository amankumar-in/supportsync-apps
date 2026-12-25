// Our own demos, run from the console (precedents: Chili Piper's meeting list with its queue of requests, Calendly's availability page).
// Nothing is kept twice: a demo is the appointment in the sales workspace's calendar, its hours are the working hours of the people who give
// it, days off are the workspace's holidays and changed days, and the length and notice stand on the booking page that visitors see.
// A message from the website is an entry on the lead's timeline, marked answered there.
import { query } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { addDays, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { createRecord, deleteRecord, picklistOptions, updateRecord } from '../../../platform/engine.js';

import { cancelEvent, changeStatus, rescheduleEvent, updateEvent } from '../../scheduling/actions.js';
import { ensurePersonalCalendar, publicBaseUrl } from '../../scheduling/access.js';
import { holidaysBetween } from '../../scheduling/events.js';
import { pageSlots, publicBook } from '../../scheduling/booking.js';
import type { Operator } from '../access.js';
import { operatorCtx } from '../packs/sections.js';
import { companyAgency, DEMO_PAGE_SLUG, joinCompany } from './company.js';

interface Page { id: string; name: string; slug: string; staff_ids: string[] | null; appointment_type_ids: string[] | null; window_days: number | null; min_notice_minutes: number | null; slot_increment: number | null; buffer_before_min: number | null; buffer_after_min: number | null; max_per_day: number | null; active: boolean | null }
export interface Sales { company: Awaited<ReturnType<typeof companyAgency>> & object; page: Page; ctx: Ctx }

/** Does the work in the sales workspace, as the Operator. The console's permission was checked by the route. */
export async function inSales<T>(operator: Operator, work: (sales: Sales) => Promise<T>): Promise<T> {
  const company = await companyAgency();
  if (!company) throw badRequest('Create the sales workspace first.');
  return inAgency(company.id, async () => {
    const [page] = await query<Page>(`select * from o_booking_page where agency_id = $1 and slug = $2 and deleted_at is null`, [company.id, DEMO_PAGE_SLUG]);
    if (!page) throw badRequest('The demo booking page is missing. Open the sales workspace again from the console.');
    return work({ company, page, ctx: operatorCtx(company, operator, 'console') });
  });
}

export const bookingPageUrl = (slug: string, pageSlug: string) => `${publicBaseUrl()}/book/${slug}/${pageSlug}`;

// ---------- The list ----------

const DEMO_SELECT = `select e.id, e.status, e.start_at, e.end_at, e.staff_id, u.name as host, t.name as type, e.location_type, e.telehealth_url, e.booked_online, e.booking_answers, e.cancel_note, e.cancel_reason,
    (select a.body from activity a where a.agency_id = e.agency_id and a.object = 'lead' and a.record_id = l.id and a.type = 'form' and a.body is not null order by a.occurred_at desc limit 1) as wrote,
    l.id as lead_id, l.company, l.first_name, l.last_name, l.email, l.phone, coalesce(e.opportunity_id, l.converted_opportunity_id) as opportunity_id, o.name as opportunity, o.stage
  from o_calendar_event e left join "user" u on u.id = e.staff_id left join o_appointment_type t on t.id = e.appointment_type_id
    left join o_lead l on l.id = e.lead_id left join o_opportunity o on o.id = coalesce(e.opportunity_id, l.converted_opportunity_id)`;

interface DemoRow { telehealth_url: string | null; wrote: string | null; id: string; status: string; start_at: Date; end_at: Date; staff_id: string | null; host: string | null; type: string | null; location_type: string | null; booked_online: boolean | null; booking_answers: { contact?: Record<string, string | null> | null; labelled?: Array<{ label: string; value: unknown }> } | null; cancel_note: string | null; cancel_reason: string | null; lead_id: string | null; company: string | null; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; opportunity_id: string | null; opportunity: string | null; stage: string | null }

function present(row: DemoRow) {
  const given = row.booking_answers?.contact;
  return {
    id: row.id, status: row.status, start: row.start_at, end: row.end_at, host_id: row.staff_id, host: row.host, type: row.type, video: row.location_type === 'telehealth', online: row.booked_online === true,
    organization: row.company || given?.organization || null, name: [given?.first_name || row.first_name, given?.last_name || row.last_name].filter(Boolean).join(' ') || null,
    email: given?.email || row.email, phone: given?.phone || row.phone,
    wrote: row.wrote, join: row.telehealth_url,
    answers: (row.booking_answers?.labelled ?? []).filter((a) => a.value !== null && String(a.value).length > 0).map((a) => ({ label: a.label, value: [a.value].flat().join(', ') })),
    lead_id: row.lead_id, opportunity_id: row.opportunity_id, opportunity: row.opportunity, stage: row.stage, reason: row.cancel_note || row.cancel_reason,
  };
}

const CANCELLED = `('cancelled_by_member', 'cancelled_by_agency')`;

export async function listDemos({ company, page }: Sales, when: 'upcoming' | 'past') {
  const types = page.appointment_type_ids ?? [];
  const upcoming = when === 'upcoming';
  const rows = await query<DemoRow>(`${DEMO_SELECT}
    where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.appointment_type_id = any($2::uuid[]) and e.status <> 'rescheduled'
      and ${upcoming ? `e.end_at > $3 and e.status not in ${CANCELLED}` : `(e.end_at <= $3 or e.status in ${CANCELLED})`}
    order by e.start_at ${upcoming ? 'asc' : 'desc'} limit 500`, [company.id, types, now()]);
  return rows.map(present);
}

async function demoRow({ company, page }: Sales, id: string): Promise<DemoRow> {
  const [row] = await query<DemoRow>(`${DEMO_SELECT} where e.agency_id = $1 and e.id = $2 and e.deleted_at is null and e.appointment_type_id = any($3::uuid[])`, [company.id, id, page.appointment_type_ids ?? []]);
  if (!row) throw notFound('Demo');
  return row;
}
export const oneDemo = async (sales: Sales, id: string) => present(await demoRow(sales, id));

// ---------- What can be done with a demo ----------

/** Somebody who gives demos, or can: everyone with a place in the sales workspace. */
export async function people({ company }: Sales): Promise<Array<{ id: string; name: string; email: string }>> {
  return query(`select u.id, u.name, u.email from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [company.id]);
}
async function assertHost(sales: Sales, staffId: string): Promise<void> {
  if (!(await people(sales)).some((p) => p.id === staffId)) throw badRequest('Choose someone from the sales team.');
}

export const cancelReasons = async ({ company }: Sales) => (await picklistOptions(company.id, 'appointment_cancel_reason')).filter((o) => o.active !== false && !o.value.startsWith('member')).map((o) => ({ value: o.value, label: o.label }));

export async function markDemo(sales: Sales, id: string, as: 'confirm' | 'held' | 'missed'): Promise<void> {
  const row = await demoRow(sales, id);
  if (as !== 'confirm' && row.start_at > now()) throw badRequest('This demo has not started yet.');
  await changeStatus(sales.ctx, row.id, as === 'confirm' ? 'confirm' : as === 'held' ? 'complete' : 'no_show', {});
}

export async function freeSlots(sales: Sales, input: { demo_id?: string; type_id?: string; staff_id?: string; from?: string; to?: string }) {
  const row = input.demo_id ? await demoRow(sales, input.demo_id) : null;
  const [own] = row ? await query<{ appointment_type_id: string }>(`select appointment_type_id from o_calendar_event where id = $1 and agency_id = $2`, [row.id, sales.company.id]) : [];
  const type = own?.appointment_type_id ?? input.type_id ?? sales.page.appointment_type_ids?.[0];
  if (!type) throw badRequest('Choose the kind of demo.');
  const staff = input.staff_id ?? row?.staff_id;
  if (staff) await assertHost(sales, staff);
  return pageSlots(sales.company as Parameters<typeof pageSlots>[0], sales.page.id, type, staff ? [staff] : sales.page.staff_ids ?? [], input.from, input.to, row?.id);
}

export async function moveDemo(sales: Sales, id: string, input: { start: string; staff_id?: string }): Promise<void> {
  const row = await demoRow(sales, id);
  if (input.staff_id) await assertHost(sales, input.staff_id);
  // A time that was taken in the meantime is refused by the calendar's own conflict check.
  const moved = await rescheduleEvent(sales.ctx, row.id, { start_at: input.start, staff_id: input.staff_id && input.staff_id !== row.staff_id ? input.staff_id : undefined, notify: true });
  if (row.opportunity_id) await query(`update o_calendar_event set opportunity_id = $2 where id = any($3::uuid[]) and agency_id = $1`, [sales.company.id, row.opportunity_id, moved.event_ids]);
  if (row.opportunity_id) await updateRecord(sales.ctx, 'opportunity', row.opportunity_id, { next_step_date: dayIn(sales.company.timezone, new Date(input.start)) }, { system: true });
}

/** The same time, another person: the visitor is not written to, their link and the video room stay. */
export async function reassignDemo(sales: Sales, id: string, staffId: string): Promise<void> {
  const row = await demoRow(sales, id);
  await assertHost(sales, staffId);
  if (row.staff_id === staffId) return;
  const calendar = await ensurePersonalCalendar(sales.ctx, staffId);
  await updateEvent(sales.ctx, row.id, { staff_id: staffId, organizer_id: staffId, owner_id: staffId, calendar_id: calendar.id }, { notify: false });
}

export async function cancelDemo(sales: Sales, id: string, input: { by: 'us' | 'them'; reason: string; note?: string | null }): Promise<void> {
  const row = await demoRow(sales, id);
  await cancelEvent(sales.ctx, row.id, { reason: input.reason, note: input.note ?? null, cancelled_by: input.by === 'them' ? 'member' : 'agency', notify: true });
  if (row.opportunity_id) await updateRecord(sales.ctx, 'opportunity', row.opportunity_id, { next_step: 'Rebook the demo' }, { system: true });
}

// ---------- Booking for somebody ----------

export interface ForSomebody { type_id?: string; start: string; staff_id?: string; first_name: string; last_name?: string; email: string; phone?: string; organization?: string; message_id?: string; language?: 'en' | 'es' }

export async function bookFor(sales: Sales, input: ForSomebody, ip: string): Promise<void> {
  if (input.staff_id) await assertHost(sales, input.staff_id);
  await publicBook(sales.company.slug, sales.page.slug, {
    appointment_type_id: input.type_id ?? sales.page.appointment_type_ids?.[0], start: input.start, first_name: input.first_name, last_name: input.last_name, email: input.email, phone: input.phone,
    organization: input.organization, language: input.language, time_zone: sales.company.timezone,
  }, ip, { staffId: input.staff_id });
  if (input.message_id) await markAnswered(sales, input.message_id);
}

// ---------- Messages and requests ----------

/** What asks for an answer: the website's forms, a web-to-lead form and a contact request from a booking page. */
const ASKING = `a.agency_id = $1 and a.object = 'lead' and a.type = 'form' and (a.meta ? 'web' or a.meta ? 'form_id' or a.meta ->> 'ask' = 'true')`;

export async function listMessages({ company }: Sales, when: 'open' | 'answered') {
  const rows = await query<{ id: string; subject: string; body: string | null; meta: Record<string, unknown>; occurred_at: Date; lead_id: string; company: string | null; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; opportunity_id: string | null }>(
    `select a.id, a.subject, a.body, a.meta, a.occurred_at, l.id as lead_id, l.company, l.first_name, l.last_name, l.email, l.phone, l.converted_opportunity_id as opportunity_id
       from activity a join o_lead l on l.id = a.record_id and l.agency_id = a.agency_id and l.deleted_at is null
      where ${ASKING} and (a.meta ->> 'answered_at') is ${when === 'open' ? 'null' : 'not null'}
      order by a.occurred_at ${when === 'open' ? 'asc' : 'desc'} limit 500`, [company.id]);
  return rows.map((r) => {
    const web = r.meta.web as { kind?: string; days?: string[]; times?: string[]; wanted?: string | null; page?: string | null; job_title?: string | null } | undefined;
    return {
      id: r.id, at: r.occurred_at, kind: web?.kind === 'demo' ? 'demo' as const : 'message' as const, subject: r.subject, text: r.body,
      name: [r.first_name, r.last_name].filter(Boolean).join(' ') || null, first_name: r.first_name, last_name: r.last_name, organization: r.company, email: r.email, phone: r.phone, job_title: web?.job_title ?? null,
      days: web?.days ?? [], times: web?.times ?? [], wanted: web?.wanted ?? null, lead_id: r.lead_id, opportunity_id: r.opportunity_id,
      answered_at: (r.meta.answered_at as string | undefined) ?? null, answered_by: (r.meta.answered_by as string | undefined) ?? null,
    };
  });
}
export async function openCount({ company }: Sales): Promise<number> {
  const [row] = await query<{ n: number }>(`select count(*)::int as n from activity a join o_lead l on l.id = a.record_id and l.agency_id = a.agency_id and l.deleted_at is null where ${ASKING} and (a.meta ->> 'answered_at') is null`, [company.id]);
  return row!.n;
}

export async function markAnswered({ company, ctx }: Sales, id: string): Promise<void> {
  const at = now();
  const [row] = await query<{ record_id: string }>(
    `update activity a set meta = a.meta || jsonb_build_object('answered_at', $3::text, 'answered_by', $4::text), updated_at = $5 where ${ASKING} and a.id = $2 returning a.record_id`,
    [company.id, id, at.toISOString(), ctx.user.name.replace(/ \(console\)$/, ''), at]);
  if (!row) throw notFound('Message');
  await query(`update o_lead set first_response_at = coalesce(first_response_at, $3) where agency_id = $1 and id = $2`, [company.id, row.record_id, at]);
}

// ---------- From a demo onwards ----------

/** The opportunity a demo belongs to, for a demo agency to be asked for from it. */
export async function demoOpportunity(sales: Sales, id: string): Promise<string> {
  const row = await demoRow(sales, id);
  if (!row.opportunity_id) throw badRequest('This demo has no opportunity yet.');
  return row.opportunity_id;
}

/** Lets somebody with the console into the sales workspace: with the sales settings as its administrator, else for organizations, contacts and sales. */
export async function enterSales({ company }: Sales, operator: Operator): Promise<{ id: string }> {
  const [has] = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [company.id, operator.user.id]);
  if (!has) await joinCompany(company.id, operator.user.id, operator.can('sales.settings') ? 'agency_admin' : 'outreach_marketing');
  return { id: company.id };
}

// ---------- When demos can be booked ----------

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Hours = Partial<Record<(typeof WEEK)[number], Array<{ start: string; end: string }>>>;

export async function settings(sales: Sales) {
  const { company, page } = sales;
  const types = await query<{ id: string; name: string; default_duration: number; offered: boolean }>(
    `select id, name, default_duration, id = any($2::uuid[]) as offered from o_appointment_type where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' and online_bookable is true order by position nulls last, name`,
    [company.id, page.appointment_type_ids ?? []]);
  const team = await people(sales);
  const hours = await query<{ staff_id: string; hours: Hours | null }>(
    `select distinct on (staff_id) staff_id, hours from o_staff_availability where agency_id = $1 and deleted_at is null and coalesce(is_template, false) = false and coalesce(status, 'active') = 'active' order by staff_id, created_at desc`, [company.id]);
  const today = dayIn(company.timezone);
  const changed = await query<{ id: string; date: string; name: string | null; staff_id: string }>(
    `select id, date, reason as name, staff_id from o_availability_override where agency_id = $1 and deleted_at is null and date between $2::date and $3::date and jsonb_array_length(coalesce(blocks, '[]'::jsonb)) = 0`, [company.id, today, addDays(today, 730)]);
  // The year ahead: a holiday that repeats stands with its next day.
  const holidays = (await holidaysBetween(company.id, today, addDays(today, 365))).filter((h) => h.closed && !h.site_id);
  const off = [...changed, ...holidays.map((h) => ({ id: h.id, date: h.date, name: h.name, staff_id: null }))].sort((a, b) => a.date.localeCompare(b.date));
  return {
    time_zone: company.timezone,
    url: bookingPageUrl(company.slug, page.slug),
    open: page.active !== false,
    notice_hours: Math.round((page.min_notice_minutes ?? 0) / 60), days_ahead: page.window_days ?? 60, every_minutes: page.slot_increment ?? 30,
    gap_before: page.buffer_before_min ?? 0, gap_after: page.buffer_after_min ?? 0, max_per_day: page.max_per_day,
    types, hosts: page.staff_ids ?? [],
    people: team.map((p) => ({ ...p, hours: hours.find((h) => h.staff_id === p.id)?.hours ?? null })),
    days_off: off.map((d) => ({ id: d.id, date: d.date, name: d.name, staff_id: d.staff_id })),
  };
}

export interface Rules { open: boolean; notice_hours: number; days_ahead: number; every_minutes: number; gap_before: number; gap_after: number; max_per_day: number | null; hosts: string[]; types: Array<{ id: string; minutes: number; offered: boolean }> }

export async function saveRules(sales: Sales, input: Rules): Promise<void> {
  const { company, page, ctx } = sales;
  for (const id of input.hosts) await assertHost(sales, id);
  const offered = input.types.filter((t) => t.offered).map((t) => t.id);
  if (input.open && !input.hosts.length) throw badRequest('Choose who gives demos.');
  if (input.open && !offered.length) throw badRequest('Offer at least one kind of demo.');
  for (const type of input.types) {
    const [row] = await query<{ default_duration: number }>(`select default_duration from o_appointment_type where agency_id = $1 and id = $2 and deleted_at is null`, [company.id, type.id]);
    if (!row) throw notFound('Kind of demo');
    if (row.default_duration !== type.minutes) await updateRecord(ctx, 'appointment_type', type.id, { default_duration: type.minutes }, { system: true });
  }
  await updateRecord(ctx, 'booking_page', page.id, {
    active: input.open, min_notice_minutes: input.notice_hours * 60, window_days: input.days_ahead, slot_increment: input.every_minutes, buffer_before_min: input.gap_before, buffer_after_min: input.gap_after,
    max_per_day: input.max_per_day, staff_ids: input.hosts, appointment_type_ids: offered,
  }, { system: true });
}

export async function setHosts(sales: Sales, hosts: string[]): Promise<void> {
  for (const id of hosts) await assertHost(sales, id);
  await updateRecord(sales.ctx, 'booking_page', sales.page.id, { staff_ids: hosts }, { system: true });
}

export async function saveHours(sales: Sales, staffId: string, hours: Hours): Promise<void> {
  const { company, ctx } = sales;
  await assertHost(sales, staffId);
  const rows = await query<{ id: string }>(`select id from o_staff_availability where agency_id = $1 and staff_id = $2 and deleted_at is null and coalesce(is_template, false) = false and coalesce(status, 'active') = 'active' order by created_at desc`, [company.id, staffId]);
  if (rows[0]) await updateRecord(ctx, 'staff_availability', rows[0].id, { hours }, { system: true });
  else await createRecord(ctx, 'staff_availability', { name: 'Working hours', staff_id: staffId, status: 'active', hours }, { system: true });
  // One set of hours a person: an older one would add to what was just saved.
  for (const old of rows.slice(1)) await updateRecord(ctx, 'staff_availability', old.id, { status: 'inactive' }, { system: true });
}

export async function addDayOff(sales: Sales, input: { date: string; staff_id?: string | null; name?: string | null }): Promise<void> {
  const { company, ctx } = sales;
  if (input.date < dayIn(company.timezone) || input.date > addDays(dayIn(company.timezone), 730)) throw badRequest('Choose a day from today on.');
  if (!input.staff_id) { await createRecord(ctx, 'agency_holiday', { name: input.name?.trim() || 'Day off', date: input.date, closed: true }, { system: true }); return; }
  await assertHost(sales, input.staff_id);
  const [has] = await query<{ id: string }>(`select id from o_availability_override where agency_id = $1 and staff_id = $2 and date = $3::date and deleted_at is null`, [company.id, input.staff_id, input.date]);
  const values = { blocks: [], reason: input.name?.trim() || 'Day off' };
  if (has) await updateRecord(ctx, 'availability_override', has.id, values, { system: true });
  else await createRecord(ctx, 'availability_override', { staff_id: input.staff_id, date: input.date, ...values }, { system: true });
}

export async function removeDayOff({ company, ctx }: Sales, id: string): Promise<void> {
  const [mine] = await query(`select 1 from o_availability_override where agency_id = $1 and id = $2 and deleted_at is null`, [company.id, id]);
  const [all] = mine ? [] : await query(`select 1 from o_agency_holiday where agency_id = $1 and id = $2 and deleted_at is null`, [company.id, id]);
  if (!mine && !all) throw notFound('Day off');
  await deleteRecord(ctx, mine ? 'availability_override' : 'agency_holiday', id, { system: true });
}
