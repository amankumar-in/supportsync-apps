// Calendar tasks as named server actions, for the screens and for the AI. (Creating and changing entries still has its own
// routes; they move here with the AI work.)
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { getEvent } from './queries.js';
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
    if (!/^https:\/\//i.test(server)) throw fieldError('server', 'Enter an address that starts with https://.');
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
  input: z.object({}), run: async (ctx) => ({ rules: outsideRules(ctx.agency), roles: await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1 order by name`, [ctx.agency.id]), connections: await agencyConnections(ctx) }),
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
