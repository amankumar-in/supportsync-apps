// Shared schedule sets, saved working-hours templates, and what a repeating visit comes to before it is saved.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, deleteRecord, updateRecord } from '../../platform/engine.js';
import { inviteGuests } from './actions.js';
import { validateHours } from './availability.js';
import { canManageOthers } from './access.js';
import { authorizationRoom } from './events.js';
import { describeRRule, expand, parseRRule, RecurrenceError } from './rrule.js';
import { isValidTimeZone, localDate, toLocal } from './tz.js';
defineAction({
    name: 'invite_guests', title: 'Invite guests', effect: 'final', permission: ['calendar_event.view'], description: 'Adds colleagues or outside guests to an entry and tells them. A guest may do this when the organizer allows guests to invite others.',
    input: z.object({ event_id: z.string({ error: 'Entry is required.' }).min(36).max(60).describe('The entry’s instance_id.'), user_ids: z.array(z.string().max(80)).max(50).default([]).describe('Colleagues to invite.'), emails: z.array(z.email('Enter a valid email address.')).max(50).default([]).describe('Outside guests to invite.') }),
    run: (ctx, i) => inviteGuests(ctx, i.event_id, i),
});
const mySets = (ctx) => query(`select s.id, s.name, s.staff_ids, s.resource_ids, s.shared_with, s.team_id, s.owner_id, u.name as owner_name from o_schedule_set s left join "user" u on u.id = s.owner_id
  where s.agency_id = $1 and s.deleted_at is null and (s.owner_id = $2 or s.shared_with = 'agency' or (s.shared_with = 'team' and s.team_id = $3)) order by lower(s.name)`, [ctx.agency.id, ctx.user.id, ctx.membership.team_id]);
const mayChange = (ctx, s) => s.owner_id === ctx.user.id || canManageOthers(ctx);
defineAction({
    name: 'list_schedule_sets', title: 'List schedule sets', effect: 'read', permission: ['calendar_event.view'], description: 'Lists the named groups of staff and rooms the person can show side by side: their own, their team’s and the agency’s.',
    input: z.object({}), run: async (ctx) => ({ sets: (await mySets(ctx)).map((s) => ({ ...s, staff_ids: s.staff_ids ?? [], resource_ids: s.resource_ids ?? [], can_edit: mayChange(ctx, s) })) }),
});
defineAction({
    name: 'save_schedule_set', title: 'Save schedule set', effect: 'change', permission: ['calendar_event.view'], description: 'Saves a named group of staff and rooms to show side by side, for the person, their team or the whole agency.',
    input: z.object({
        id: z.uuid().optional().describe('The set to change. Left out: a new set.'), name: z.string({ error: 'Name is required.' }).trim().min(1, 'Name is required.').max(60).describe('The name.'),
        staff_ids: z.array(z.string().max(80)).max(40).describe('Staff in the set.'), resource_ids: z.array(z.uuid()).max(40).default([]).describe('Rooms and equipment in the set.'),
        shared_with: z.enum(['me', 'team', 'agency']).default('me').describe('Who sees it. Sharing with the agency needs the right to manage other people’s calendars.'),
    }),
    run: async (ctx, { id, ...i }) => {
        if (!i.staff_ids.length && !i.resource_ids.length)
            throw fieldError('staff_ids', 'Choose at least one person or room.');
        if (i.shared_with === 'agency' && !canManageOthers(ctx))
            throw forbidden('Only people who manage others’ calendars can share a set with the agency.');
        if (i.shared_with === 'team' && !ctx.membership.team_id)
            throw fieldError('shared_with', 'You are not on a team.');
        const values = { ...i, team_id: i.shared_with === 'team' ? ctx.membership.team_id : null };
        if (!id)
            return { set: await createRecord(ctx, 'schedule_set', { ...values, owner_id: ctx.user.id }, { system: true }) };
        const before = (await mySets(ctx)).find((s) => s.id === id);
        if (!before)
            throw notFound('Schedule set');
        if (!mayChange(ctx, before))
            throw forbidden('Only the person who made this set can change it.');
        return { set: await updateRecord(ctx, 'schedule_set', id, values, { system: true }) };
    },
});
defineAction({
    name: 'delete_schedule_set', title: 'Delete schedule set', effect: 'change', permission: ['calendar_event.view'], description: 'Deletes a schedule set. The people and rooms in it are not changed.', input: z.object({ id: z.uuid('Set is required.').describe('The set.') }),
    run: async (ctx, i) => {
        const s = (await mySets(ctx)).find((x) => x.id === i.id);
        if (!s)
            throw notFound('Schedule set');
        if (!mayChange(ctx, s))
            throw forbidden('Only the person who made this set can delete it.');
        await deleteRecord(ctx, 'schedule_set', s.id, { system: true });
        return { deleted: true };
    },
});
// ---------- Working-hours templates ----------
defineAction({
    name: 'save_hours_template', title: 'Save working hours template', effect: 'change', permission: ['staff_availability.edit'], description: 'Saves a named week of working hours that can be applied to many people at once. People who already have it keep their hours until it is applied again.',
    input: z.object({
        id: z.uuid().optional().describe('The template to change. Left out: a new one.'), name: z.string({ error: 'Name is required.' }).trim().min(1, 'Name is required.').max(80).describe('The name, for example Monday to Thursday clinic.'),
        hours: z.partialRecord(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']), z.array(z.record(z.string(), z.unknown())).max(12)).describe('Blocks of hours by weekday, each with start and end as HH:MM, and optionally location, site_id, appointment_type_ids, program_ids and payer_ids.'),
        max_per_day: z.number().int().min(1).max(50).nullable().optional().describe('Most appointments per day.'), max_per_week: z.number().int().min(1).max(200).nullable().optional().describe('Most appointments per week.'),
    }),
    run: async (ctx, { id, ...i }) => {
        if (!canManageOthers(ctx))
            throw forbidden('Only people who manage others’ calendars can save templates.');
        let hours;
        try {
            hours = validateHours(i.hours);
        }
        catch (error) {
            throw fieldError('hours', error.message);
        }
        const values = { ...i, hours, is_template: true, staff_id: null };
        if (!id)
            return { template: await createRecord(ctx, 'staff_availability', values, { system: true }) };
        const [old] = await query(`select 1 from o_staff_availability where agency_id = $1 and id = $2 and is_template is true and deleted_at is null`, [ctx.agency.id, id]);
        if (!old)
            throw notFound('Template');
        return { template: await updateRecord(ctx, 'staff_availability', id, values, { system: true }) };
    },
});
defineAction({
    name: 'delete_hours_template', title: 'Delete working hours template', effect: 'change', permission: ['staff_availability.edit'], description: 'Deletes a working-hours template. Hours already given to people stay.', input: z.object({ id: z.uuid('Template is required.').describe('The template.') }),
    run: async (ctx, i) => {
        if (!canManageOthers(ctx))
            throw forbidden('Only people who manage others’ calendars can delete templates.');
        const [old] = await query(`select 1 from o_staff_availability where agency_id = $1 and id = $2 and is_template is true and deleted_at is null`, [ctx.agency.id, i.id]);
        if (!old)
            throw notFound('Template');
        await deleteRecord(ctx, 'staff_availability', i.id, { system: true });
        return { deleted: true };
    },
});
// ---------- What a series comes to ----------
/** Months without the day (the 31st, February 29) are left out, as calendars do: the visit is not moved to another day. */
export function skippedDates(rrule, startDay = 1) {
    const rule = parseRRule(rrule);
    const days = (rule.bymonthday?.length ? rule.bymonthday : [startDay]).filter((d) => d > 28);
    if (!['MONTHLY', 'YEARLY'].includes(rule.freq) || !days.length || rule.byday?.length)
        return null;
    return `Months without day ${Math.max(...days)} are skipped.`;
}
defineAction({
    name: 'check_series', title: 'Check a repeating visit', effect: 'read', permission: ['calendar_event.create'],
    description: 'Says how a repeating visit reads, how many visits it makes, what happens in months without the chosen day, and how many of them fit the authorization’s end date and remaining units.',
    input: z.object({
        rrule: z.string().min(5).max(500).describe('How it repeats, as an RFC 5545 rule.'), start_at: z.iso.datetime({ offset: true }).describe('First start.'), end_at: z.iso.datetime({ offset: true }).describe('First end.'),
        time_zone: z.string().max(60).optional().describe('The zone the visit keeps its clock time in. Left out: the agency’s.'), authorization_id: z.uuid().optional().describe('The authorization the visits count against.'), event_id: z.uuid().optional().describe('The series being changed, so its own visits are not counted twice.'),
        service_code: z.string().max(10).optional().describe('The procedure code, for the units of a visit.'),
    }),
    run: async (ctx, i) => {
        const tz = i.time_zone && isValidTimeZone(i.time_zone) ? i.time_zone : ctx.agency.timezone;
        const start = new Date(i.start_at);
        const minutes = Math.round((new Date(i.end_at).getTime() - start.getTime()) / 60000);
        let occurrences;
        let description;
        let skipped;
        try {
            occurrences = expand({ rrule: i.rrule, dtstart: toLocal(start, tz), tz, limit: 400 });
            description = describeRRule(i.rrule, toLocal(start, tz));
            skipped = skippedDates(i.rrule, toLocal(start, tz).d);
        }
        catch (error) {
            if (error instanceof RecurrenceError)
                throw fieldError('rrule', error.message);
            throw badRequest(error.message);
        }
        const ends = /(?:COUNT|UNTIL)=/i.test(i.rrule);
        const room = i.authorization_id ? await authorizationRoom(ctx, i.authorization_id, { serviceCode: i.service_code ?? null, minutes, excludeIds: i.event_id ? [i.event_id] : [] }) : null;
        let fit = null;
        if (room) {
            const inDates = occurrences.filter((o) => !room.end_date || localDate(o.start, tz) <= room.end_date);
            const byUnits = room.units_left === null || room.units_per_visit <= 0 ? inDates.length : Math.min(inDates.length, Math.floor(room.units_left / room.units_per_visit));
            const last = byUnits ? localDate(occurrences[byUnits - 1].start, tz) : null;
            const stopped = byUnits < inDates.length ? 'units' : inDates.length < occurrences.length || (!ends && Boolean(room.end_date)) ? 'end_date' : null;
            fit = { visits: byUnits, last_day: last, stopped_by: stopped, text: stopped ? `${count(byUnits, 'visit')} ${byUnits === 1 ? 'fits' : 'fit'} the authorization${stopped === 'units' ? `, which has ${count(room.units_left, 'unit')} left` : ''}.` : 'All visits fit the authorization.' };
        }
        return { description, visits: ends && occurrences.length < 400 ? occurrences.length : null, skipped, fit };
    },
});
