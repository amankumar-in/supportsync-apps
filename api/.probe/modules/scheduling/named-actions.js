// Calendar tasks as named server actions, for the screens and for the AI. (Creating and changing entries still has its own
// routes; they move here with the AI work.)
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import './day-route.js';
import './calendar-setup.js';
import './feedback.js';
import './front-desk.js';
import './kiosk.js';
import './import-export.js';
import './group-roll.js';
import './requests.js';
import './reminder-run.js';
import { createEvent } from './actions.js';
import { getEvent, nextAvailable, searchEvents } from './queries.js';
import { startOfDay, WEEKDAYS } from './tz.js';
import { answerOutsideChange, outsideChanges } from './outside-changes.js';
import { OUTSIDE_PROVIDERS, outsideRules } from './outside-rules.js';
import { purgeEntry } from './trash.js';
import { snoozeReminder } from './snooze.js';
import { agencyConnections, configureConnection, connectCaldav, disconnect, externalCalendars, listConnections, providers, syncNow } from './sync/engine.js';
const connection = z.uuid('Connection is required.').describe('The outside calendar connection, from list_outside_calendars.');
defineAction({
    name: 'list_outside_calendars', title: 'List outside calendars', effect: 'read', permission: [],
    description: 'Lists the person’s own connected outside calendars (Google Calendar, Microsoft 365, Apple or CalDAV) with their state and last sync, and which kinds may be connected.',
    input: z.object({}), run: async (ctx) => ({ providers: providers(ctx), connections: await listConnections(ctx) }),
});
defineAction({
    name: 'list_calendars_in_account', title: 'List calendars in account', effect: 'read', permission: [],
    description: 'Lists the calendars inside one connected outside account, to choose which one gets work entries and which are read.',
    input: z.object({ connection_id: connection }), run: async (ctx, i) => ({ calendars: await externalCalendars(ctx, i.connection_id) }),
});
defineAction({
    name: 'connect_caldav_calendar', title: 'Connect Apple or CalDAV calendar', effect: 'change', permission: [],
    description: 'Connects a calendar on Apple iCloud or another CalDAV server with an app password the person made on the provider’s site. The person types the password on screen; never ask for it in chat.',
    input: z.object({
        server: z.string().trim().min(1, 'Server is required.').max(500).describe('The server’s https address, for example https://caldav.icloud.com.'),
        username: z.string().trim().min(1, 'User name is required.').max(200).describe('The account’s user name, usually its email address.'),
        app_password: z.string().min(1, 'App password is required.').max(200).describe('An app password made on the provider’s site. Not the person’s own password.'),
    }),
    run: (ctx, i) => {
        const server = /^https?:\/\//i.test(i.server) ? i.server : `https://${i.server}`;
        if (!/^https:\/\//i.test(server))
            throw fieldError('server', 'Enter an address that starts with https://.');
        return connectCaldav(ctx, { server, username: i.username, password: i.app_password });
    },
});
defineAction({
    name: 'change_outside_calendar', title: 'Change outside calendar settings', effect: 'change', permission: [],
    description: 'Changes how one connected outside calendar syncs. Changing the main calendar or the direction removes what the old choice left behind.',
    input: z.object({
        connection_id: connection,
        external_calendar_id: z.string().min(1).max(1024).optional().describe('The outside calendar that work entries are written to and read from.'),
        read_calendar_ids: z.array(z.string().max(1024)).max(20).optional().describe('Other calendars in the same account whose busy time is read. Send the whole list.'),
        direction: z.enum(['two_way', 'import_only', 'export_only']).optional().describe('two_way: both; import_only: outside to SupportSync; export_only: SupportSync to outside.'),
        push_details: z.boolean().optional().describe('Send titles and details outside. Works only where the agency allows it.'),
        paused: z.boolean().optional().describe('True stops syncing and keeps the connection.'),
    }), run: async (ctx, { connection_id: id, ...settings }) => ({ connection: await configureConnection(ctx, id, settings) }),
});
defineAction({
    name: 'sync_outside_calendar', title: 'Sync now', effect: 'change', permission: [], description: 'Syncs one connected outside calendar at once.',
    input: z.object({ connection_id: connection }), run: (ctx, i) => syncNow(ctx, i.connection_id),
});
defineAction({
    name: 'disconnect_outside_calendar', title: 'Disconnect outside calendar', effect: 'final', permission: [],
    description: 'Ends a connection: outside busy time leaves the person’s calendar here and the stored access is deleted.',
    input: z.object({ connection_id: connection, remove_written: z.boolean().default(true).describe('Also remove the entries SupportSync wrote to the outside calendar.') }),
    run: (ctx, i) => disconnect(ctx, i.connection_id, i.remove_written),
});
defineAction({
    name: 'list_outside_calendar_changes', title: 'List changes made outside', effect: 'read', permission: ['calendar_event.view'],
    description: 'Lists appointments that were moved or deleted in someone’s outside calendar and still need an answer. The appointments themselves have not changed.',
    input: z.object({}), run: async (ctx) => ({ changes: await outsideChanges(ctx) }),
});
defineAction({
    name: 'answer_outside_calendar_change', title: 'Answer a change made outside', effect: 'final', permission: ['calendar_event.edit'],
    description: 'Accepts or declines an appointment change made in an outside calendar. Accepting moves or cancels the appointment and can message the member; declining puts the outside entry back.',
    input: z.object({
        id: z.uuid('Change is required.').describe('The change, from list_outside_calendar_changes.'), accept: z.boolean().describe('True to accept, false to decline.'),
        override_reason: z.string().trim().max(500).optional().describe('Why the new time is booked over a conflict. Asked for only when there is one.'),
        cancel_reason: z.string().max(60).optional().describe('Required to accept a deletion: a value from the cancel reason list.'),
        notify: z.boolean().optional().describe('Message the member about the change, where they allow it.'),
    }), run: (ctx, i) => answerOutsideChange(ctx, i),
});
defineAction({
    name: 'snooze_calendar_reminder', title: 'Snooze reminder', effect: 'change', permission: [], description: 'Marks a calendar reminder as read and reminds the person again after some minutes.',
    input: z.object({ notification_id: z.uuid('Reminder is required.').describe('The reminder notification.'), minutes: z.number().int().min(1).max(1440).describe('How many minutes to wait.') }),
    run: (ctx, i) => snoozeReminder(ctx, i.notification_id, i.minutes),
});
defineAction({
    name: 'delete_calendar_entry_forever', title: 'Delete forever', effect: 'final', permission: ['calendar_event.delete'],
    description: 'Permanently removes a deleted calendar entry from the trash. Refused for appointments and anything tied to a member, a note or a charge, which are kept as records.',
    input: z.object({ id: z.uuid('Entry is required.').describe('The deleted entry.') }), run: (ctx, i) => purgeEntry(ctx, i.id),
});
defineAction({
    name: 'list_agency_outside_calendars', title: 'List staff outside calendars', effect: 'read', permission: ['setup.customize'],
    description: 'Lists which staff have connected which outside calendars, and the agency’s rules for them.',
    input: z.object({}), run: async (ctx) => ({ rules: outsideRules(ctx.agency), roles: await query(`select key, name from role where agency_id = $1 order by name`, [ctx.agency.id]), connections: await agencyConnections(ctx) }),
});
defineAction({
    name: 'set_outside_calendar_rule', title: 'Set outside calendar rule', effect: 'change', permission: ['setup.customize'],
    description: 'Allows or stops one kind of outside calendar for the agency, or limits it to some roles. Stopping it stops existing connections from syncing.',
    input: z.object({ provider: z.enum(OUTSIDE_PROVIDERS).describe('google, microsoft, caldav (Apple and other servers) or ics (subscribed and published calendar links).'), on: z.boolean().describe('Whether it is allowed.'), roles: z.array(z.string().max(80)).max(50).default([]).describe('Role keys it is limited to. Empty means every role.') }),
    run: async (ctx, i) => {
        const next = { ...outsideRules(ctx.agency), [i.provider]: { on: i.on, roles: i.roles } };
        await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{outside_calendars}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
        invalidateAgencySetup(ctx.agency.id);
        await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'calendar.outside_rule', object: 'agency', recordId: ctx.agency.id, summary: `${i.provider}: ${i.on ? (i.roles.length ? `allowed for ${i.roles.join(', ')}` : 'allowed') : 'not allowed'}`, ip: ctx.ip });
        return { rules: next };
    },
});
defineAction({
    name: 'record_calendar_print', title: 'Record a calendar print', effect: 'change', permission: ['calendar_event.view'],
    description: 'Writes a print of the calendar, the day sheet or one appointment to the audit log. The screens call it when the person prints; it does not print anything.',
    input: z.object({
        what: z.enum(['calendar', 'day_sheet', 'appointment']).describe('What was printed.'),
        date: z.iso.date().optional().describe('The day shown, as YYYY-MM-DD.'),
        event_id: z.uuid().optional().describe('The appointment, when one was printed.'),
    }),
    run: async (ctx, i) => {
        const event = i.event_id ? (await getEvent(ctx, i.event_id, null)).event : null;
        await audit({
            agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: 'calendar_event', recordId: i.event_id ?? null, recordLabel: event ? String(event.title ?? '') : null,
            summary: `Printed ${i.what === 'appointment' ? 'an appointment' : `the ${i.what === 'day_sheet' ? 'day sheet' : 'calendar'}${i.date ? ` for ${i.date}` : ''}`}`, ip: ctx.ip, userAgent: ctx.userAgent,
        });
        return { recorded: true };
    },
});
const day = z.iso.date();
const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
defineAction({
    name: 'search_calendar', title: 'Search the calendar', effect: 'read', permission: ['calendar_event.view'],
    description: 'Finds calendar entries by words, member, staff, type, status, program, calendar, site and dates. Only entries the person may see are returned, upcoming ones first.',
    input: z.object({
        q: z.string().trim().max(200).optional().describe('Words in the title, notes, place, staff name, member name or record number.'),
        member_id: z.uuid().optional().describe('Only this member.'), staff_id: z.string().max(80).optional().describe('Only this staff member.'),
        appointment_type_id: z.uuid().optional().describe('Only this appointment type.'), program_id: z.uuid().optional().describe('Only this program.'), site_id: z.uuid().optional().describe('Only this site.'),
        calendar_ids: z.array(z.uuid()).max(100).optional().describe('Only these calendars.'), statuses: z.array(z.string().max(40)).max(20).optional().describe('Appointment statuses, for example scheduled, completed or no_show.'),
        from: day.optional().describe('First day, YYYY-MM-DD. Left out: one year back.'), to: day.optional().describe('Last day, YYYY-MM-DD. Left out: one year ahead.'),
        upcoming_only: z.boolean().default(false).describe('Leave out entries that have started.'), limit: z.number().int().min(1).max(500).default(200).describe('The most entries to return.'),
    }),
    run: (ctx, { statuses, upcoming_only, from, to, ...i }) => {
        if (from && to && to < from)
            throw fieldError('to', 'To must be the same day as From or later.');
        const tz = ctx.agency.timezone;
        const at = now();
        let start = from ? startOfDay(from, tz) : null;
        if (upcoming_only && (!start || start < at))
            start = at;
        const end = to ? startOfDay(nextDay(to), tz) : start ? new Date(start.getTime() + 366 * 86_400_000) : null;
        if (end && end <= at && upcoming_only)
            return Promise.resolve({ total: 0, events: [] });
        if (end && !start)
            start = new Date(end.getTime() - 2 * 366 * 86_400_000);
        return searchEvents(ctx, { ...i, status: statuses, kind: statuses?.length ? ['appointment'] : undefined, from: start?.toISOString(), to: end?.toISOString() });
    },
});
defineAction({
    name: 'find_open_times', title: 'Find open times', effect: 'read', permission: ['calendar_event.view'],
    description: 'Lists open appointment times by staff member, from their working hours, existing entries, buffers and holidays. Use it before booking.',
    input: z.object({
        from: day.describe('First day to look at, YYYY-MM-DD.'), days: z.number().int().min(1).max(62).default(14).describe('How many days to look at.'),
        appointment_type_id: z.uuid().optional().describe('The appointment type. It sets the length, the buffers and which staff may take it.'), duration_minutes: z.number().int().min(5).max(480).optional().describe('Length in minutes, when it differs from the type.'),
        staff_ids: z.array(z.string().max(80)).max(40).optional().describe('Only these staff.'), site_id: z.uuid().optional().describe('Only working hours at this site, or at any site.'),
        modality: z.string().max(40).optional().describe('How the visit happens, a value from the modality list.'), language: z.string().max(40).optional().describe('The language staff should speak, a value from the language list.'),
        weekdays: z.array(z.enum(WEEKDAYS)).max(7).optional().describe('Only these days of the week.'),
        time_from: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM.').optional().describe('Not before this time of day, HH:MM.'), time_to: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM.').optional().describe('Not after this time of day, HH:MM.'),
        back_to_back: z.boolean().default(false).describe('With every: true, only times that do not overlap each other.'),
        every: z.boolean().default(false).describe('True lists every open time. False gives a few for each staff member.'),
    }),
    run: (ctx, { from, ...i }) => {
        if (i.time_from && i.time_to && i.time_to <= i.time_from)
            throw fieldError('time_to', 'Not after must be later than Not before.');
        return nextAvailable(ctx, { ...i, from: new Date(Math.max(startOfDay(from, ctx.agency.timezone).getTime(), now().getTime())).toISOString() });
    },
});
defineAction({
    name: 'book_appointment', title: 'Book appointment', effect: 'change', permission: ['calendar_event.create'],
    description: 'Books a visit with a member, or a series of them. The program, plan, authorization and interpreter need come from the member’s record. A conflict is answered with the list of warnings; send override_reason to book anyway, or skip_dates to leave dates out of a series.',
    input: z.object({
        member_id: z.uuid('Member is required.').describe('The member.'), start_at: z.iso.datetime({ offset: true, error: 'Start time is required.' }).describe('Start, as an ISO date and time with its offset.'),
        end_at: z.iso.datetime({ offset: true }).optional().describe('End. Left out: the length of the appointment type.'), staff_id: z.string().max(80).optional().describe('Who sees the member. Left out: the person booking.'),
        appointment_type_id: z.uuid().optional().describe('The appointment type.'), location_type: z.enum(['site', 'telehealth', 'phone', 'member_home', 'community', 'address']).optional().describe('Where it happens. Left out: the appointment type’s own.'),
        site_id: z.uuid().optional().describe('The site.'), room_id: z.uuid().optional().describe('The room.'), title: z.string().trim().max(200).optional().describe('A title, when it should differ from the appointment type.'),
        description: z.string().max(5000).optional().describe('Notes for staff.'), rrule: z.string().max(500).optional().describe('How it repeats, as an RFC 5545 rule such as FREQ=WEEKLY;COUNT=6.'),
        skip_dates: z.array(z.string().max(20)).max(400).optional().describe('Dates to leave out of the series, by the occurrence key given in the warnings.'),
        recall_id: z.uuid().optional().describe('The recall this visit answers; it closes with the booking.'),
        notify_member: z.boolean().default(false).describe('Text or email the member about the booking, when they agreed to it.'), override_reason: z.string().trim().max(500).optional().describe('Why it is booked in spite of the warnings.'),
    }),
    run: (ctx, { skip_dates, notify_member, override_reason, recall_id, ...event }) => createEvent(ctx, { ...event, kind: 'appointment' }, { recall_id, notify: notify_member, override_reason: override_reason ?? null, skip_occurrences: skip_dates }),
});
