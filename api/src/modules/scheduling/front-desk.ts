import { agencyToday } from '../../lib/agency-date.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { HOLIDAY_LISTS } from '../../lib/us-holiday-dates.js';
import { useHolidayList } from '../../lib/us-holidays.js';
// Front desk work as named actions: calling people on the waitlist and the recall list, an agency's own appointment
// statuses, notes still missing, and the fee for a missed visit.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, picklistOptions, updateRecord, visibleIds } from '../../platform/engine.js';
import { schedulingSettings } from './access.js';
import { changeStatus, stepTo } from './actions.js';
import { loadEventRow, parseInstanceId } from './events.js';
import { missingNotes } from './queries.js';
import { calledNameSql } from '../../platform/member-name.js';

type Row = Record<string, any>;
const choice = async (ctx: Ctx, list: string, path: string, value: string) => { if (!(await picklistOptions(ctx.agency.id, list)).some((o) => o.value === value && o.active !== false)) throw fieldError(path, 'Choose a value from the list.'); };

// ---------- Contact attempts ----------

async function logContact(ctx: Ctx, i: { recall_id?: string; waitlist_entry_id?: string; method: string; outcome: string; contacted_at?: string; note?: string; consent_exception?: string; place_of_service?: string }) {
  if (Boolean(i.recall_id) === Boolean(i.waitlist_entry_id)) throw fieldError('recall_id', 'Choose one recall or one waitlist entry.');
  const object = i.recall_id ? 'recall' : 'waitlist_entry';
  if (!ctx.can(`${object}.edit`)) throw forbidden();
  await choice(ctx, 'schedule_contact_method', 'method', i.method); await choice(ctx, 'schedule_contact_outcome', 'outcome', i.outcome);
  const record = await getRecord(ctx, object, (i.recall_id ?? i.waitlist_entry_id)!) as Row;
  if (['scheduled', 'closed', 'booked', 'removed'].includes(String(record.status))) throw conflict(object === 'recall' ? 'This recall is closed.' : 'This waitlist entry is closed.');
  const at = i.contacted_at ? new Date(i.contacted_at) : now();
  if (at.getTime() > now().getTime() + 60_000) throw fieldError('contacted_at', 'The date cannot be in the future.');
  // A call about a recall or a waitlist place is a try to reach the member like any other: it stands in their contact log too.
  if (record.member_id && ctx.can('outreach_attempt.create')) {
    const about = object === 'recall' ? 'About a recall.' : 'About a waitlist place.';
    const method = ({ phone: 'phone', text_message: 'text', email: 'email', in_person: 'in_person', letter: 'mail' } as Record<string, string>)[i.method] ?? 'phone';
    // “Declined” here is the visit, not the program, so the member counts as reached.
    const outcome = i.outcome === 'declined' ? 'reached' : i.outcome;
    const { logContact: logMemberContact } = await import('../casework/contact.js');
    await logMemberContact(ctx, String(record.member_id), { method, outcome, attemptedAt: at.toISOString(), comment: [about, i.outcome === 'declined' ? 'Declined the visit.' : null, i.note].filter(Boolean).join(' '), source: 'schedule', consentException: i.consent_exception ?? null, placeOfService: i.place_of_service ?? null });
  }
  const attempt = await createRecord(ctx, 'schedule_contact', { member_id: record.member_id, ...(i.recall_id ? { recall_id: i.recall_id } : { waitlist_entry_id: i.waitlist_entry_id }), contacted_at: at.toISOString(), contacted_by: ctx.user.id, method: i.method, outcome: i.outcome, note: i.note ?? null }, { system: true });
  const tries = Number(record.attempts ?? 0) + 1;
  const [last] = await query<{ at: Date }>(`select max(contacted_at) as at from o_schedule_contact where agency_id = $1 and deleted_at is null and ${i.recall_id ? 'recall_id' : 'waitlist_entry_id'} = $2`, [ctx.agency.id, record.id]);
  await updateRecord(ctx, object, record.id, i.recall_id ? { attempts: tries, last_contact_at: last!.at.toISOString(), status: 'contacted' } : { last_contact_at: last!.at.toISOString(), last_contact_note: i.note ?? null }, { system: true });
  return { attempt, attempts: i.recall_id ? tries : null };
}
defineAction({
  name: 'log_schedule_contact', title: 'Log contact', effect: 'change', permission: [],
  description: 'Records one try to reach a member about a recall or a waitlist place. Every try is kept; the recall counts them.',
  input: z.object({
    recall_id: z.uuid().optional().describe('The recall. Give this or waitlist_entry_id.'), waitlist_entry_id: z.uuid().optional().describe('The waitlist entry. Give this or recall_id.'),
    method: z.string({ error: 'Method is required.' }).min(1, 'Method is required.').max(80).describe('A value from the contact method list.'), outcome: z.string({ error: 'Outcome is required.' }).min(1, 'Outcome is required.').max(80).describe('reached, left_message, no_answer, wrong_number or declined.'),
    contacted_at: z.iso.datetime({ offset: true }).optional().describe('When. Left out: now.'), note: z.string().trim().max(500).optional().describe('What was said.'),
    consent_exception: z.string().trim().max(500).optional().describe('Why the member was contacted although they had not agreed to it this way. Only when asked for.'),
    place_of_service: z.string().max(4).optional().describe('Where they met, a place of service code. Needed for a contact in person.'),
  }), run: logContact,
});
defineAction({
  name: 'list_schedule_contacts', title: 'List contact attempts', effect: 'read', permission: [], description: 'Lists every try to reach a member about one recall or one waitlist place, newest first.',
  input: z.object({ recall_id: z.uuid().optional().describe('The recall.'), waitlist_entry_id: z.uuid().optional().describe('The waitlist entry.') }),
  run: async (ctx, i) => {
    if (Boolean(i.recall_id) === Boolean(i.waitlist_entry_id)) throw fieldError('recall_id', 'Choose one recall or one waitlist entry.');
    const record = await getRecord(ctx, i.recall_id ? 'recall' : 'waitlist_entry', (i.recall_id ?? i.waitlist_entry_id)!);
    return { attempts: await query(`select c.id, c.contacted_at, c.method, c.outcome, c.note, u.name as staff from o_schedule_contact c left join "user" u on u.id = c.contacted_by where c.agency_id = $1 and c.deleted_at is null and ${i.recall_id ? 'c.recall_id' : 'c.waitlist_entry_id'} = $2 order by c.contacted_at desc, c.created_at desc limit 200`, [ctx.agency.id, record.id]) };
  },
});
defineAction({
  name: 'close_recall', title: 'Close recall', effect: 'change', permission: ['recall.edit'], description: 'Closes a recall that will not be booked, with the reason. A recall that is booked closes by itself.',
  input: z.object({ recall_id: z.uuid('Recall is required.').describe('The recall.'), reason: z.string({ error: 'Reason is required.' }).min(1, 'Reason is required.').max(80).describe('A value from the recall close reason list.'), note: z.string().trim().max(1000).optional().describe('A note.') }),
  run: async (ctx, i) => {
    await choice(ctx, 'recall_close_reason', 'reason', i.reason);
    const recall = await getRecord(ctx, 'recall', i.recall_id);
    if (['scheduled', 'closed'].includes(String(recall.status))) throw conflict('This recall is closed.');
    return { recall: await updateRecord(ctx, 'recall', recall.id, { status: 'closed', close_reason: i.reason, closed_at: now().toISOString(), closed_by: ctx.user.id, ...(i.note ? { notes: [recall.notes, i.note].filter(Boolean).join('\n') } : {}) }, { system: true }) };
  },
});

/** Booking the visit closes what was waiting for it: the member's recall of the same type, or the recall the visit was booked from. */
export async function closeRecallsFor(ctx: Ctx, event: { id: string; member_id: string | null; appointment_type_id: string | null }, recallId?: string | null): Promise<void> {
  if (!event.member_id) return;
  const open = await query<{ id: string }>(`select id from o_recall where agency_id = $1 and deleted_at is null and member_id = $2 and status in ('due', 'contacted') and (id = $3 or ($3::uuid is null and appointment_type_id is not null and appointment_type_id = $4)) order by due_date limit 1`,
    [ctx.agency.id, event.member_id, recallId ?? null, event.appointment_type_id]);
  for (const r of open) await updateRecord(ctx, 'recall', r.id, { status: 'scheduled', booked_event_id: event.id, closed_at: now().toISOString(), closed_by: ctx.user.id }, { system: true });
}
/** A cancelled or missed visit opens its recall again: the member still has to be seen. */
export async function reopenRecallsFor(ctx: Ctx, eventId: string): Promise<void> {
  const booked = await query<{ id: string; attempts: number | null }>(`select id, attempts from o_recall where agency_id = $1 and deleted_at is null and booked_event_id = $2 and status = 'scheduled'`, [ctx.agency.id, eventId]);
  for (const r of booked) await updateRecord(ctx, 'recall', r.id, { status: r.attempts ? 'contacted' : 'due', booked_event_id: null, closed_at: null, closed_by: null }, { system: true });
}

async function recalls(ctx: Ctx, i: { status?: 'open' | 'closed'; staff_id?: string; appointment_type_id?: string; due_by?: string }) {
  const rows = await query<Row>(
    `select r.*, r.due_date::text as due_date, ${calledNameSql('m')} as member_name, coalesce(m.safe_phone, m.phone) as phone, (m.safe_phone is not null) as safe_number, t.name as type_name, u.name as staff_name, e.start_at as booked_at
       from o_recall r join o_member m on m.id = r.member_id and m.deleted_at is null left join o_appointment_type t on t.id = r.appointment_type_id left join "user" u on u.id = r.staff_id left join o_calendar_event e on e.id = r.booked_event_id
      where r.agency_id = $1 and r.deleted_at is null and r.status = any($2::text[]) and ($3::text is null or r.staff_id = $3) and ($4::uuid is null or r.appointment_type_id = $4) and ($5::date is null or r.due_date <= $5::date) order by r.due_date, r.created_at limit 1000`,
    [ctx.agency.id, i.status === 'closed' ? ['scheduled', 'closed'] : ['due', 'contacted'], i.staff_id ?? null, i.appointment_type_id ?? null, i.due_by ?? null]);
  const seen = await visibleIds(ctx, 'member', [...new Set(rows.map((r) => String(r.member_id)))]);
  const mine = await visibleIds(ctx, 'recall', rows.map((r) => String(r.id)));
  return { recalls: rows.filter((r) => seen.has(r.member_id) && mine.has(r.id)).map((r) => ({ id: r.id, member_id: r.member_id, member_name: r.member_name, phone: r.phone, due_date: r.due_date, reason: r.reason, appointment_type_id: r.appointment_type_id, type_name: r.type_name, staff_id: r.staff_id, staff_name: r.staff_name,
    status: r.status, attempts: Number(r.attempts ?? 0), last_contact_at: r.last_contact_at, close_reason: r.close_reason, closed_at: r.closed_at, booked_event_id: r.booked_event_id, booked_at: r.booked_at, notes: r.notes })) };
}
defineAction({
  name: 'list_recalls', title: 'List recalls', effect: 'read', permission: ['recall.view'], description: 'Lists members due to be called back for a visit, by due date, with the tries made so far.',
  input: z.object({ status: z.enum(['open', 'closed']).optional().describe('open (still to book) or closed (booked or closed with a reason). Left out: open.'), staff_id: z.string().max(80).optional().describe('Only this staff member’s.'), appointment_type_id: z.uuid().optional().describe('Only this appointment type.'), due_by: z.iso.date().optional().describe('Due on or before this day.') }), run: recalls,
});

// ---------- Agency statuses, notes, fee ----------

defineAction({
  name: 'set_appointment_status', title: 'Set appointment status', effect: 'change', permission: ['calendar_event.edit'],
  description: 'Gives an appointment one of the agency’s own statuses. When it stands on a different fixed status, the appointment is moved to that one first.',
  input: z.object({ event_id: z.string({ error: 'Appointment is required.' }).min(36).max(60).describe('The appointment’s instance_id.'), status: z.string({ error: 'Status is required.' }).min(1).max(60).describe('The key of an agency status, from the scheduling settings.'), version: z.string().max(60).optional().describe('The version when the appointment was opened.') }),
  run: async (ctx, i) => {
    const wanted = schedulingSettings(ctx.agency).agency_statuses.find((s) => s.key === i.status && s.active !== false);
    if (!wanted) throw fieldError('status', 'Choose a status from the list.');
    const { id, occurrence } = parseInstanceId(i.event_id);
    const row = await loadEventRow(ctx.agency.id, id);
    if (!row) throw notFound('Appointment');
    const step = stepTo(wanted.base);
    if (row.status !== wanted.base || (row.rrule && occurrence)) {
      if (!step) throw fieldError('status', 'This status can’t be set manually.');
      return changeStatus(ctx, id, row.status === 'requested' && wanted.base === 'scheduled' ? 'approve' : step, { occurrence, version: i.version, agency_status: wanted.key });
    }
    return changeStatus(ctx, id, 'agency_status', { occurrence, version: i.version, agency_status: wanted.key });
  },
});
defineAction({
  name: 'list_missing_notes', title: 'List missing notes', effect: 'read', permission: ['calendar_event.view'], description: 'Lists completed appointments with no signed note after the agency’s number of days.',
  input: z.object({ staff_id: z.string().max(80).optional().describe('One staff member. "all" needs the right to manage other people’s calendars. Left out: the person asking.'), program_id: z.uuid().optional().describe('Only this program.'), site_id: z.uuid().optional().describe('Only this site.') }),
  run: (ctx, i) => missingNotes(ctx, ctx.can('scheduling.manage_others') ? (i.staff_id === 'all' ? null : i.staff_id ?? ctx.user.id) : ctx.user.id, { program_id: i.program_id, site_id: i.site_id }),
});
defineAction({
  name: 'charge_missed_visit_fee', title: 'Charge missed appointment fee', effect: 'final', permission: ['billing.post'],
  description: 'Bills a member the agency’s fee for a no-show or late cancellation. Refused for a Medi-Cal member and where the agency set no fee.',
  input: z.object({ event_id: z.uuid('Appointment is required.').describe('The missed appointment.') }), run: async (ctx, i) => (await import('../billing/visit-link.js')).chargeMissedVisit(ctx, i.event_id),
});
defineAction({
  name: 'use_holiday_list', title: 'Use a public holiday list', effect: 'change', permission: ['agency_holiday.create', 'agency_holiday.delete'],
  description: 'Replaces the public holidays on the agency’s holiday list with those of the chosen list, for this year and the next four. Holidays that staff added stay.',
  input: z.object({ list: z.enum(HOLIDAY_LISTS).describe('us_federal or california_state.') }),
  run: async (ctx, i) => { const added = await useHolidayList(ctx.agency.id, i.list, Number(agencyToday(ctx).slice(0, 4))); invalidateAgencySetup(ctx.agency.id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency_holiday', recordId: null, summary: `Holiday list: ${i.list === 'us_federal' ? 'United States federal' : 'California state'}`, ip: ctx.ip, userAgent: ctx.userAgent }); return { added }; },
});
