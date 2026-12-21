// Calendars and scheduling: calendars, rooms and other resources, appointment types, events and
// appointments (single and repeating), working hours, holidays, the waitlist, recall and public
// booking pages. The calendar screens use /api/calendar/* (routes/calendar.ts); these definitions
// give every record the standard list, form, history, import/export and customisation.
import { badRequest } from '../lib/errors.js';
import { bookingLanguages } from '../lib/booking-language.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { calendarRowFilter, canManageOthers, eventRowFilter } from '../modules/scheduling/access.js';
import { validateBlock, validateHours } from '../modules/scheduling/availability.js';
import { normalizeEvent, normalizeReminders } from '../modules/scheduling/event-rules.js';
import { isValidTimeZone } from '../modules/scheduling/tz.js';
import { area, bool, date, datetime, json, multi, num, pick, ref, tags, text, time, url, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// ----- Dropdown lists. Locked lists are ones the scheduling logic depends on; agencies edit the rest in Setup. -----
list('calendar_type', 'Calendar type', [c('personal', 'Personal'), c('team', 'Shared or team'), c('resource', 'Room or resource'), c('holiday', 'Holidays'), c('external', 'Subscribed (outside calendar)')], true);
list('calendar_access', 'What everyone at the agency can do', [c('none', 'Nothing (only people it is shared with)'), c('free_busy', 'See only free or busy'), c('details', 'See event details'), c('edit', 'Make changes to events')], true);
list('calendar_share_level', 'Sharing level', [c('free_busy', 'See only free or busy'), c('details', 'See all event details'), c('edit', 'Make changes to events'), c('manage', 'Make changes and manage sharing')], true);
list('schedule_resource_type', 'Resource type', [c('room', 'Room'), c('waiting_area', 'Waiting area'), c('location', 'Other place members wait or are seen'), c('vehicle', 'Vehicle'), c('equipment', 'Equipment')]);
list('event_kind', 'Kind of entry', [c('appointment', 'Appointment', 'blue'), c('event', 'Event or meeting', 'cyan'), c('out_of_office', 'Out of office', 'default'), c('focus_time', 'Focus time', 'purple'), c('blocked', 'Blocked time', 'default')], true);
list('appointment_status', 'Appointment status', [
  c('requested', 'Requested (waiting for approval)', 'gold'), c('scheduled', 'Scheduled', 'blue'), c('confirmed', 'Confirmed', 'cyan'), c('checked_in', 'Checked in', 'geekblue'), c('in_session', 'In session', 'purple'),
  c('completed', 'Completed', 'green', true), c('no_show', 'No-show', 'red', true), c('cancelled_by_member', 'Cancelled by member', 'default', true), c('cancelled_by_agency', 'Cancelled by agency', 'default', true), c('rescheduled', 'Rescheduled', 'orange', true),
], true);
list('appointment_cancel_reason', 'Cancellation reason', ['Member request', 'Member is sick', 'No transportation', 'Member could not be reached', 'Staff is out', 'Weather or emergency', 'Scheduling mistake', 'Member no longer in the program', 'Booking request declined', 'Other']);
list('appointment_no_show_reason', 'No-show reason', ['Did not arrive', 'Not home at visit time', 'Did not answer the call', 'Did not join the video visit', 'Arrived too late to be seen', 'Other']);
list('appointment_reschedule_reason', 'Reschedule reason', ['Member request', 'Staff request', 'Staff is out', 'Room not available', 'Interpreter not available', 'Transportation', 'Weather or emergency', 'Other']);
list('appointment_rescheduled_by', 'Rescheduled by', [c('member', 'Member'), c('staff', 'Staff'), c('agency', 'Agency')]);
list('schedule_override_reason', 'Reason for scheduling over a warning', ['Member asked for this time', 'Urgent or crisis visit', 'Supervisor approved', 'Group or joint visit', 'Short overlap is fine', 'Other']);
list('event_location_type', 'Where', [c('site', 'At a site'), c('telehealth', 'Video visit'), c('phone', 'Phone call'), c('member_home', 'Member’s home'), c('community', 'In the community'), c('address', 'Another address')], true);
list('appointment_staff_role', 'Role of each staff member in a visit', [c('co_facilitator', 'Co-facilitator'), c('interpreter', 'Interpreter'), c('supervisor', 'Supervisor'), c('trainee', 'Trainee'), c('observer', 'Observer'), c('driver', 'Driver')]);
list('appointment_modality', 'How the visit happens', [c('in_person', 'In person'), c('video', 'Video'), c('phone', 'Phone'), c('home_visit', 'Home visit'), c('community', 'Community visit')]);
list('event_visibility', 'Visibility', [c('default', 'Calendar default'), c('public', 'Public (anyone who can see the calendar sees details)'), c('private', 'Private (others see only "Busy")')], true);
list('event_show_as', 'Show as', [c('busy', 'Busy'), c('free', 'Free')], true);
list('schedule_weekday', 'Day of the week', [c('mon', 'Monday'), c('tue', 'Tuesday'), c('wed', 'Wednesday'), c('thu', 'Thursday'), c('fri', 'Friday'), c('sat', 'Saturday'), c('sun', 'Sunday')], true);
list('waitlist_status', 'Waitlist status', [c('waiting', 'Waiting', 'blue'), c('offered', 'Slot offered', 'gold'), c('booked', 'Booked', 'green', true), c('removed', 'Removed', 'default', true)], true);
list('time_off_type', 'Time off type', ['Vacation', 'Sick', 'Training', 'Personal', 'Jury duty', 'Bereavement', 'Other']);
list('time_off_approval', 'Approval', [c('not_needed', 'No approval needed'), c('pending', 'Waiting for approval', 'gold'), c('approved', 'Approved', 'green'), c('declined', 'Declined', 'red')], true);
list('appointment_confirmation', 'Confirmation', [c('not_requested', 'Not asked'), c('requested', 'Asked, no answer yet', 'gold'), c('confirmed', 'Confirmed', 'green'), c('declined', 'Said they cannot come', 'red')], true);
list('group_attendance', 'Attendance', [c('attended', 'Attended', 'green'), c('late', 'Arrived late', 'gold'), c('left_early', 'Left early', 'gold'), c('absent', 'Absent', 'red'), c('excused', 'Excused', 'default')]);
list('booking_mode', 'When someone books', [c('instant', 'Confirm right away'), c('request', 'Send a request that staff approve')], true);
list('booking_assignment', 'Who gets the booking', [c('one', 'The staff member on the page'), c('round_robin_availability', 'Whoever is free, in the order listed'), c('round_robin_equal', 'Whoever is free and has the fewest bookings'), c('collective', 'Everyone listed must be free')], true);
list('booking_client_rule', 'Who can book', [c('anyone', 'Anyone'), c('new', 'New people only'), c('existing', 'Existing members only (single-use links)')], true);
list('recall_status', 'Recall status', [c('due', 'Due', 'blue'), c('contacted', 'Contacted', 'gold'), c('scheduled', 'Scheduled', 'green', true), c('closed', 'Closed', 'default', true)]);

const remindersHelp = 'A list of reminders: minutes before the start, and how each is sent.';

defineObject({
  key: 'schedule_resource', label: 'Room or resource', plural: 'Rooms and resources', group: 'scheduling', icon: 'shop',
  description: 'Rooms, vehicles and equipment that can be booked with an appointment.',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('type', 'Type', 'schedule_resource_type', { required: true, default: 'room' }), ref('site_id', 'Site', 'site'),
    num('capacity', 'Capacity', { min: 0 }), tags('features', 'Features', { help: 'For example: wheelchair accessible, video screen, child-friendly.' }), text('color', 'Colour'),
    bool('allow_double_booking', 'Allow two bookings at once', { default: false }), pick('status', 'Status', 'active_status', { default: 'active' }), area('description', 'Notes'),
    bool('on_board', 'Show on the room board', { default: true, help: 'The room board shows where each member who has arrived is. Rooms, waiting areas and other places are on it unless this is switched off.' }), num('board_position', 'Order on the room board', { min: 0 }),
  ],
  sections: [{ key: 'main', label: 'Room or resource', columns: 2, fields: ['name', 'type', 'site_id', 'capacity', 'features', 'color', 'allow_double_booking', 'on_board', 'board_position', 'status', 'description'] }],
  listColumns: ['name', 'type', 'site_id', 'capacity', 'features', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'calendar', label: 'Calendar', plural: 'Calendars', group: 'scheduling', icon: 'calendar', route: '/calendar/settings',
  description: 'A calendar holds events. Each person has their own; teams, programs, sites and rooms can have shared ones.',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('type', 'Type', 'calendar_type', { required: true, default: 'team' }), text('color', 'Colour'), area('description', 'Description'),
    text('time_zone', 'Time zone'), user('staff_id', 'Belongs to', { help: 'For a personal calendar: whose it is.' }), ref('resource_id', 'Room or resource', 'schedule_resource'),
    ref('program_id', 'Program', 'program'), ref('site_id', 'Site', 'site'), text('team_id', 'Team'),
    pick('agency_access', 'Everyone at the agency can', 'calendar_access', { default: 'details' }),
    json('shares', 'Shared with', { help: 'People and teams this calendar is shared with, and what each can do.' }),
    json('default_reminders', 'Default reminders', { help: remindersHelp }), json('default_all_day_reminders', 'Default reminders for all-day events'),
    text('feed_token', 'Subscription link key', { readOnly: true, maxLength: 100 }), bool('feed_include_details', 'Include names and details in the subscription link', { default: false, help: 'Off by default so member names never leave SupportSync through a calendar subscription.' }),
    url('external_url', 'Outside calendar address (iCal)'), datetime('external_synced_at', 'Last refreshed', { readOnly: true }), text('external_error', 'Last refresh problem', { readOnly: true, maxLength: 500 }),
    bool('is_primary', 'Main calendar', { readOnly: true }), pick('status', 'Status', 'active_status', { default: 'active' }), num('position', 'Order'),
  ],
  sections: [
    { key: 'main', label: 'Calendar', columns: 2, fields: ['name', 'type', 'color', 'time_zone', 'staff_id', 'resource_id', 'program_id', 'site_id', 'status', 'description'] },
    { key: 'sharing', label: 'Sharing', columns: 2, fields: ['agency_access', 'shares', 'feed_include_details'] },
    { key: 'reminders', label: 'Reminders', columns: 2, fields: ['default_reminders', 'default_all_day_reminders'] },
    { key: 'outside', label: 'Outside calendar', columns: 2, fields: ['external_url', 'external_synced_at', 'external_error'] },
  ],
  listColumns: ['name', 'type', 'staff_id', 'agency_access', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
  // Only calendars this person can see at all (their own, shared with them, or open to the agency).
  rowFilter: (ctx, param) => calendarRowFilter(ctx, param),
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (next.time_zone && !isValidTimeZone(next.time_zone)) throw badRequest('Choose a valid time zone.');
      if (next.color && !/^(#[0-9a-fA-F]{6}|[a-z]{3,12})$/.test(String(next.color))) throw badRequest('Choose a colour from the list.');
      for (const key of ['default_reminders', 'default_all_day_reminders']) if (next[key] !== undefined) next[key] = normalizeReminders(next[key]);
      if (next.shares !== undefined) {
        const levels = ['free_busy', 'details', 'edit', 'manage'];
        const raw = next.shares === null ? [] : next.shares;
        if (!Array.isArray(raw)) throw badRequest('Sharing must be a list of people or teams.');
        const seen = new Set<string>();
        next.shares = (raw as Array<Record<string, unknown>>).map((s): { user_id?: string; team_id?: string; level: string } => {
          if (!s || (!s.user_id && !s.team_id) || !levels.includes(String(s.level))) throw badRequest('Each share needs a person or team and a level.');
          return s.user_id ? { user_id: String(s.user_id), level: String(s.level) } : { team_id: String(s.team_id), level: String(s.level) };
        }).filter((s) => { const k = s.user_id ?? s.team_id!; if (seen.has(k)) return false; seen.add(k); return true; });
      }
      const type = next.type ?? existing?.type;
      if (type === 'personal' && !(next.staff_id ?? existing?.staff_id)) throw badRequest('Choose whose calendar this is.');
      if (type === 'external' && next.external_url !== undefined && next.external_url && !/^https:\/\//i.test(String(next.external_url).replace(/^webcal:/i, 'https:'))) throw badRequest('The outside calendar address must start with https://');
      if (typeof next.external_url === 'string') next.external_url = next.external_url.replace(/^webcal:/i, 'https:');
    },
  },
});

defineObject({
  key: 'appointment_type', label: 'Appointment type', plural: 'Appointment types', group: 'scheduling', icon: 'tags',
  description: 'The kinds of appointment the agency offers, with how long each takes and the rules for booking it.',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), text('color', 'Colour'), area('description', 'Description', { help: 'Shown on public booking pages.' }),
    num('default_duration', 'Usual length (minutes)', { required: true, default: 60, min: 5, max: 1440 }), multi('modalities', 'How it can happen', 'appointment_modality'),
    pick('default_location_type', 'Usual place', 'event_location_type'), pick('place_of_service', 'Place of service', 'place_of_service'),
    text('service_code', 'Usual procedure code', { format: 'hcpcs' }), pick('note_type', 'Note type to start', 'note_type'),
    num('buffer_before', 'Buffer before (minutes)', { default: 0, min: 0, max: 240 }), num('buffer_after', 'Buffer after (minutes)', { default: 0, min: 0, max: 240 }),
    bool('interpreter_task', 'Make an “arrange an interpreter” task when the member needs one', { default: false, help: 'When an appointment of this type is booked for a member who needs an interpreter, a task is made for the person who booked it.' }),
    bool('ride_task', 'Make a “request a ride” task when transportation is needed', { default: false, help: 'When an appointment of this type is booked with “Transportation needed” ticked, a task is made for the person who booked it.' }),
    bool('telehealth_allowed', 'Can be a video visit', { default: false }), bool('group_allowed', 'Can be a group session', { default: false }), num('capacity', 'Group size limit', { min: 1, visibleWhen: { field: 'group_allowed', in: [true] } }),
    bool('requires_authorization', 'Needs a service authorization', { default: false }), text('intake_form', 'Form to send when booked'), tags('consent_documents', 'Consent documents needed'),
    num('min_notice_minutes', 'Shortest notice (minutes)', { min: 0 }), num('max_advance_days', 'Furthest ahead (days)', { min: 1 }), num('slot_increment', 'Offer start times every (minutes)', { min: 5, max: 240 }),
    json('allowed_staff', 'Staff who can provide it'), json('allowed_programs', 'Programs'), json('allowed_sites', 'Sites'), json('allowed_rooms', 'Rooms'), tags('required_credentials', 'Credentials needed'),
    bool('online_bookable', 'Can be booked online', { default: false }), json('default_reminders', 'Reminders', { help: remindersHelp }),
    bool('follow_up_on_no_show', 'Create a follow-up task after a no-show', { default: true }), pick('status', 'Status', 'active_status', { default: 'active' }), num('position', 'Order'),
  ],
  sections: [
    { key: 'main', label: 'Appointment type', columns: 2, fields: ['name', 'color', 'default_duration', 'modalities', 'default_location_type', 'status', 'description'] },
    { key: 'rules', label: 'Booking rules', columns: 2, fields: ['buffer_before', 'buffer_after', 'min_notice_minutes', 'max_advance_days', 'slot_increment', 'online_bookable', 'telehealth_allowed', 'group_allowed', 'capacity', 'requires_authorization', 'interpreter_task', 'ride_task'] },
    { key: 'who', label: 'Who and where', columns: 2, fields: ['allowed_staff', 'allowed_programs', 'allowed_sites', 'allowed_rooms', 'required_credentials'] },
    { key: 'docs', label: 'Documentation and billing', columns: 2, fields: ['service_code', 'place_of_service', 'note_type', 'intake_form', 'consent_documents', 'default_reminders', 'follow_up_on_no_show'] },
  ],
  listColumns: ['name', 'default_duration', 'modalities', 'service_code', 'online_bookable', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next) => {
      if (next.default_reminders !== undefined) next.default_reminders = normalizeReminders(next.default_reminders);
      if (next.color && !/^(#[0-9a-fA-F]{6}|[a-z]{3,12})$/.test(String(next.color))) throw badRequest('Choose a colour from the list.');
      for (const key of ['allowed_staff', 'allowed_programs', 'allowed_sites', 'allowed_rooms']) {
        if (next[key] !== undefined && next[key] !== null && (!Array.isArray(next[key]) || (next[key] as unknown[]).some((v) => typeof v !== 'string'))) throw badRequest('Choose records from the list.');
      }
    },
  },
});

defineObject({
  key: 'booking_page', label: 'Booking page', plural: 'Booking pages', group: 'scheduling', icon: 'link', route: '/calendar/booking-pages',
  description: 'A public link where people pick a time themselves. Only open times are shown; nothing else about the calendar is exposed.',
  nameField: 'name',
  fields: [
    text('name', 'Page title', { required: true, searchable: true }), text('slug', 'Link name', { required: true, unique: true, maxLength: 60, help: 'The last part of the link, for example "intake-call".' }),
    area('description', 'Introduction'), json('staff_ids', 'Staff'), ref('program_id', 'Program', 'program'), json('appointment_type_ids', 'Appointment types offered'),
    pick('mode', 'When someone books', 'booking_mode', { default: 'request', required: true }), pick('assignment', 'Who gets the booking', 'booking_assignment', { default: 'one', required: true }),
    pick('client_rule', 'Who can book', 'booking_client_rule', { default: 'anyone' }),
    num('window_days', 'How far ahead people can book (days)', { default: 60, min: 1, max: 365 }), num('min_notice_minutes', 'Shortest notice (minutes)', { default: 240, min: 0 }),
    num('max_per_day', 'Most bookings per day', { min: 1 }), num('buffer_before', 'Buffer before (minutes)', { min: 0, max: 240 }), num('buffer_after', 'Buffer after (minutes)', { min: 0, max: 240 }),
    num('slot_increment', 'Offer start times every (minutes)', { min: 5, max: 240 }), json('custom_hours', 'Bookable hours', { help: 'Leave empty to use each person’s working hours.' }), text('time_zone', 'Time zone'),
    json('questions', 'Questions to ask'), json('routing', 'Screening questions'), area('confirmation_message', 'Message after booking'),
    num('cancel_cutoff_hours', 'Changes allowed until (hours before)', { default: 24, min: 0 }), bool('allow_reschedule', 'Let people reschedule', { default: true }), bool('allow_cancel', 'Let people cancel', { default: true }),
    bool('show_staff_names', 'Show staff names', { default: false }), tags('languages', 'Languages'), json('branding', 'Look'), json('translations', 'Translations'),
    pick('location_type', 'Where', 'event_location_type'), ref('site_id', 'Site', 'site'), ref('calendar_id', 'Put bookings on calendar', 'calendar'),
    bool('ask_date_of_birth', 'Ask for date of birth'), bool('ask_medi_cal_id', 'Ask for the Medi-Cal ID (CIN)'), bool('ask_health_plan', 'Ask for the health plan'),
    bool('require_phone', 'Phone number required (for call-back pages)'), bool('offer_text_consent', 'Offer "OK to text me" consent', { default: true }),
    bool('active', 'Open for booking', { default: true }),
  ],
  sections: [
    { key: 'main', label: 'Booking page', columns: 2, fields: ['name', 'slug', 'active', 'description', 'staff_ids', 'program_id', 'appointment_type_ids', 'location_type', 'site_id', 'calendar_id'] },
    { key: 'rules', label: 'Rules', columns: 2, fields: ['mode', 'assignment', 'client_rule', 'window_days', 'min_notice_minutes', 'max_per_day', 'buffer_before', 'buffer_after', 'slot_increment', 'custom_hours', 'time_zone', 'cancel_cutoff_hours', 'allow_reschedule', 'allow_cancel'] },
    { key: 'form', label: 'Form', columns: 1, fields: ['questions', 'routing', 'confirmation_message'] },
    { key: 'look', label: 'Look and languages', columns: 2, fields: ['show_staff_names', 'languages', 'branding', 'translations'] },
  ],
  listColumns: ['name', 'slug', 'mode', 'assignment', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next) => {
      if (typeof next.slug === 'string') {
        next.slug = next.slug.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        if (!next.slug || String(next.slug).length < 3) throw badRequest('The link name needs at least 3 letters or numbers.');
      }
      if (next.time_zone && !isValidTimeZone(next.time_zone)) throw badRequest('Choose a valid time zone.');
      // An empty week is not a schedule: store null so the page falls back to each person's working hours instead of offering nothing.
      if (next.custom_hours !== undefined && next.custom_hours !== null && typeof next.custom_hours === 'object' && !Array.isArray(next.custom_hours) && Object.keys(next.custom_hours as object).length === 0) next.custom_hours = null;
      if (next.custom_hours !== undefined && next.custom_hours !== null) { try { next.custom_hours = validateHours(next.custom_hours); } catch (error) { throw badRequest((error as Error).message); } }
      if (next.languages !== undefined && next.languages !== null) next.languages = bookingLanguages(next.languages);
      for (const key of ['staff_ids', 'appointment_type_ids']) {
        if (next[key] !== undefined && next[key] !== null && (!Array.isArray(next[key]) || (next[key] as unknown[]).some((v) => typeof v !== 'string'))) throw badRequest('Choose records from the list.');
      }
      if (next.questions !== undefined && next.questions !== null) {
        if (!Array.isArray(next.questions) || next.questions.length > 30) throw badRequest('Questions must be a list of up to 30.');
        next.questions = (next.questions as Array<Record<string, unknown>>).map((q, i) => {
          const type = ['text', 'textarea', 'dropdown', 'checkbox', 'phone'].includes(String(q?.type)) ? String(q.type) : 'text';
          if (!q?.label || typeof q.label !== 'string') throw badRequest('Each question needs its wording.');
          return { key: typeof q.key === 'string' && q.key ? q.key : `q${i + 1}`, label: q.label.slice(0, 300), type, required: q.required === true, options: Array.isArray(q.options) ? q.options.map(String).slice(0, 50) : undefined };
        });
      }
    },
  },
});

defineObject({
  key: 'calendar_event', label: 'Calendar entry', plural: 'Calendar', group: 'scheduling', icon: 'schedule', phi: true, route: '/calendar', stageField: 'status', dateField: 'start_at',
  description: 'Appointments, meetings, time off and blocked time. Repeating entries are stored once with their repeat rule.',
  nameField: 'title',
  fields: [
    text('title', 'Title', { required: true, searchable: true, maxLength: 300 }), pick('kind', 'Kind', 'event_kind', { required: true, default: 'appointment' }),
    ref('calendar_id', 'Calendar', 'calendar', { required: true }), ref('appointment_type_id', 'Appointment type', 'appointment_type'),
    pick('status', 'Status', 'appointment_status', { required: true, default: 'scheduled' }),
    datetime('start_at', 'Starts', { required: true }), datetime('end_at', 'Ends', { required: true }), text('time_zone', 'Time zone', { maxLength: 60 }), text('end_time_zone', 'End time zone', { maxLength: 60 }),
    bool('all_day', 'All day', { default: false }), date('start_date', 'First day'), date('end_date', 'Last day'),
    pick('location_type', 'Where', 'event_location_type'), ref('site_id', 'Site', 'site'), ref('room_id', 'Room', 'schedule_resource'), json('resource_ids', 'Other rooms, vehicles and equipment'),
    text('address', 'Address', { maxLength: 500 }), text('location_notes', 'Location notes', { maxLength: 500 }), url('telehealth_url', 'Video link'), text('telehealth_room', 'Video room', { readOnly: true }), json('conference', 'Conferencing'),
    { key: 'description', label: 'Description', type: 'richtext' },
    ref('member_id', 'Member', 'member'), json('member_ids', 'Other members in the session', { help: 'For couple or family sessions. The main member above is the one billed.' }),
    ref('episode_id', 'Episode', 'episode'), ref('program_id', 'Program', 'program'), ref('authorization_id', 'Authorization', 'authorization'),
    ref('payer_id', 'Payer', 'payer', { help: 'The member’s health plan on the day of the visit. Filled in from their coverage when the visit is booked.' }),
    text('service_code', 'Procedure code', { format: 'hcpcs' }), pick('place_of_service', 'Place of service', 'place_of_service'),
    user('staff_id', 'Staff'), user('organizer_id', 'Organizer', { default: '$me' }), json('attendees', 'Guests'), json('guest_permissions', 'Guests can'),
    pick('visibility', 'Visibility', 'event_visibility', { default: 'default' }), pick('show_as', 'Show as', 'event_show_as', { default: 'busy' }), text('color', 'Colour'),
    json('attachments', 'Attachments'), json('reminders', 'Reminders', { help: remindersHelp }), bool('use_default_reminders', 'Use the calendar’s default reminders', { default: true }),
    text('rrule', 'Repeats', { maxLength: 1000 }), json('exdates', 'Dates removed from the series'), ref('series_id', 'Part of repeating entry', 'calendar_event'), datetime('original_start', 'Original time of this occurrence'),
    datetime('series_until', 'Series ends', { readOnly: true }), ref('split_from_id', 'Continued from', 'calendar_event', { readOnly: true }), bool('skip_holidays', 'Skip holidays', { default: false }),
    pick('cancel_reason', 'Cancellation reason', 'appointment_cancel_reason'), text('cancel_note', 'Cancellation note', { maxLength: 1000 }), user('cancelled_by', 'Cancelled by', { readOnly: true }), datetime('cancelled_at', 'Cancelled', { readOnly: true }), bool('late_cancel', 'Late cancellation', { readOnly: true }),
    pick('no_show_reason', 'No-show reason', 'appointment_no_show_reason'),
    ref('rescheduled_from_id', 'Rescheduled from', 'calendar_event', { readOnly: true }), ref('rescheduled_to_id', 'Rescheduled to', 'calendar_event', { readOnly: true }), pick('reschedule_reason', 'Reschedule reason', 'appointment_reschedule_reason'), pick('rescheduled_by', 'Rescheduled by', 'appointment_rescheduled_by'),
    datetime('checked_in_at', 'Checked in', { readOnly: true }), user('checked_in_by', 'Checked in by', { readOnly: true }),
    // The room board: where the member is right now, who put them there, and when they were taken off the board.
    ref('placed_location_id', 'Where the member is now', 'schedule_resource', { readOnly: true }), datetime('placed_at', 'Placed there', { readOnly: true }), user('placed_by', 'Placed by', { readOnly: true }), datetime('board_cleared_at', 'Taken off the room board', { readOnly: true }), datetime('started_at', 'Session started', { readOnly: true }), datetime('completed_at', 'Completed', { readOnly: true }),
    ref('note_id', 'Note', 'note', { readOnly: true }),
    bool('is_group', 'Group session', { default: false }), num('capacity', 'Group size limit', { min: 1 }), json('roster', 'Roster'),
    // A class is a group session with a plan: its topic and objectives are approved by a second person before it is taught.
    bool('is_class', 'Class', { default: false }), text('class_topic', 'Topic of this session', { maxLength: 200 }), area('class_objectives', 'Objectives'), area('class_followups', 'Follow-ups from this session'),
    user('class_plan_by', 'Plan written by', { readOnly: true }), user('class_approved_by', 'Plan approved by', { readOnly: true }), datetime('class_approved_at', 'Plan approved', { readOnly: true }),
    bool('interpreter_needed', 'Interpreter needed'), pick('language', 'Language', 'language'), bool('transportation_needed', 'Transportation needed'),
    num('travel_minutes_before', 'Travel time before (minutes)', { min: 0, max: 600 }), num('travel_minutes_after', 'Travel time after (minutes)', { min: 0, max: 600 }),
    text('conflict_override_reason', 'Reason for scheduling over a warning', { maxLength: 500 }), user('conflict_override_by', 'Warning overridden by', { readOnly: true }),
    text('confirm_token', 'Confirmation link key', { readOnly: true, maxLength: 100 }), pick('confirmation_status', 'Confirmation', 'appointment_confirmation', { default: 'not_requested' }),
    datetime('confirmation_requested_at', 'Confirmation asked', { readOnly: true }), datetime('confirmed_at', 'Confirmed', { readOnly: true }), text('confirmed_via', 'Confirmed through', { readOnly: true }),
    pick('time_off_type', 'Time off type', 'time_off_type'), pick('approval_status', 'Approval', 'time_off_approval'), user('approved_by', 'Decided by', { readOnly: true }),
    bool('auto_decline', 'Decline new invitations automatically'), text('out_of_office_message', 'Out of office message', { maxLength: 500 }),
    ref('booking_page_id', 'Booking page', 'booking_page', { readOnly: true }), ref('lead_id', 'Lead', 'lead'), json('booking_answers', 'Booking answers'), bool('booked_online', 'Booked online', { readOnly: true }),
    text('external_source', 'Outside calendar', { readOnly: true }), text('external_id', 'Outside event ID', { readOnly: true, maxLength: 1024 }), text('external_etag', 'Outside version', { readOnly: true, maxLength: 200 }),
    text('ics_uid', 'Calendar file ID', { readOnly: true, maxLength: 300 }), num('sequence', 'Revision', { readOnly: true }), tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'main', label: 'Entry', columns: 3, fields: ['title', 'kind', 'calendar_id', 'appointment_type_id', 'status', 'start_at', 'end_at', 'time_zone', 'all_day', 'start_date', 'end_date', 'rrule', 'staff_id', 'organizer_id'] },
    { key: 'who', label: 'Member and program', columns: 3, fields: ['member_id', 'member_ids', 'episode_id', 'program_id', 'authorization_id', 'service_code', 'place_of_service', 'interpreter_needed', 'language', 'transportation_needed'] },
    { key: 'where', label: 'Where', columns: 3, fields: ['location_type', 'site_id', 'room_id', 'resource_ids', 'address', 'location_notes', 'telehealth_url', 'travel_minutes_before', 'travel_minutes_after'] },
    { key: 'detail', label: 'Details', columns: 2, fields: ['description', 'attendees', 'guest_permissions', 'visibility', 'show_as', 'color', 'reminders', 'use_default_reminders', 'attachments', 'tags'] },
    { key: 'group', label: 'Group session', columns: 3, collapsed: true, fields: ['is_group', 'capacity', 'roster'] },
    { key: 'outcome', label: 'What happened', columns: 3, collapsed: true, fields: ['checked_in_at', 'checked_in_by', 'started_at', 'completed_at', 'note_id', 'confirmation_status', 'confirmed_at', 'cancel_reason', 'cancel_note', 'cancelled_by', 'cancelled_at', 'late_cancel', 'no_show_reason', 'reschedule_reason', 'rescheduled_by', 'rescheduled_from_id', 'rescheduled_to_id', 'conflict_override_reason', 'conflict_override_by'] },
    { key: 'timeoff', label: 'Time off', columns: 3, collapsed: true, fields: ['time_off_type', 'approval_status', 'approved_by', 'auto_decline', 'out_of_office_message'] },
  ],
  listColumns: ['start_at', 'title', 'kind', 'status', 'member_id', 'staff_id', 'appointment_type_id', 'location_type', 'calendar_id'],
  defaultSort: { field: 'start_at', dir: 'desc' },
  // Calendar sharing and the private flag also apply to lists, search, totals, exports and direct links.
  rowFilter: (ctx, param) => eventRowFilter(ctx, param),
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const [agency] = await ctx.query<{ timezone: string }>(`select timezone from agency where id = $1`, [ctx.agencyId]);
      normalizeEvent(next, existing, agency?.timezone ?? 'America/Los_Angeles');
    },
  },
});

defineObject({
  key: 'staff_availability', label: 'Working hours', plural: 'Working hours', group: 'scheduling', icon: 'field-time', route: '/calendar/availability',
  description: 'When each person works, by weekday, with as many blocks per day as needed. A template can be applied to many people.',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true, default: 'Working hours' }), user('staff_id', 'Staff'), bool('is_template', 'Template', { default: false, help: 'A template belongs to nobody; apply it to people to give them these hours.' }),
    text('time_zone', 'Time zone'), date('effective_from', 'Applies from'), date('effective_to', 'Applies until'),
    json('hours', 'Hours by weekday'), num('max_per_day', 'Most appointments per day', { min: 1 }), num('max_per_week', 'Most appointments per week', { min: 1 }),
    pick('status', 'Status', 'active_status', { default: 'active' }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Working hours', columns: 2, fields: ['name', 'staff_id', 'is_template', 'time_zone', 'effective_from', 'effective_to', 'hours', 'max_per_day', 'max_per_week', 'status', 'notes'] }],
  listColumns: ['name', 'staff_id', 'is_template', 'effective_from', 'effective_to', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
  rowFilter: (ctx, param) => (canManageOthers(ctx) ? null : `t.staff_id = ${param(ctx.user.id)} or t.is_template is true`),
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (next.time_zone && !isValidTimeZone(next.time_zone)) throw badRequest('Choose a valid time zone.');
      if (next.hours !== undefined) { try { next.hours = validateHours(next.hours); } catch (error) { throw badRequest((error as Error).message); } }
      const template = next.is_template ?? existing?.is_template;
      if (!template && !(next.staff_id ?? existing?.staff_id)) throw badRequest('Choose whose working hours these are, or mark them as a template.');
      const from = next.effective_from ?? existing?.effective_from;
      const to = next.effective_to ?? existing?.effective_to;
      if (from && to && String(to) < String(from)) throw badRequest('"Applies until" cannot be before "Applies from".');
    },
  },
});

defineObject({
  key: 'availability_override', label: 'Changed hours for a day', plural: 'Changed hours for a day', group: 'scheduling', icon: 'carry-out', hidden: true,
  description: 'Different working hours on one date, without changing the weekly schedule. No blocks means not working that day.',
  nameTemplate: '{date}',
  fields: [user('staff_id', 'Staff', { required: true }), date('date', 'Date', { required: true }), json('blocks', 'Hours that day'), text('reason', 'Reason')],
  sections: [{ key: 'main', label: 'Changed hours', columns: 2, fields: ['staff_id', 'date', 'blocks', 'reason'] }],
  listColumns: ['date', 'staff_id', 'reason'],
  defaultSort: { field: 'date', dir: 'desc' },
  rowFilter: (ctx, param) => (canManageOthers(ctx) ? null : `t.staff_id = ${param(ctx.user.id)}`),
  hooks: {
    beforeSave: (_ctx, next) => {
      if (next.blocks !== undefined) {
        const raw = next.blocks === null ? [] : next.blocks;
        if (!Array.isArray(raw)) throw badRequest('Hours must be a list of blocks.');
        try { next.blocks = raw.map((b) => validateBlock(b)); } catch (error) { throw badRequest((error as Error).message); }
      }
    },
  },
});

defineObject({
  key: 'agency_holiday', label: 'Holiday', plural: 'Holidays', group: 'scheduling', icon: 'gift',
  description: 'Days the agency observes. They show on every calendar and warn when something is scheduled on them.',
  nameField: 'name',
  fields: [
    text('name', 'Holiday', { required: true, searchable: true }), date('date', 'Date', { required: true }), bool('repeats_yearly', 'Same date every year', { default: false }),
    bool('closed', 'Agency is closed', { default: true, help: 'When on, scheduling on this day shows a warning and public booking is not offered.' }), ref('site_id', 'Only at site', 'site'), text('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Holiday', columns: 2, fields: ['name', 'date', 'repeats_yearly', 'closed', 'site_id', 'notes'] }],
  listColumns: ['date', 'name', 'repeats_yearly', 'closed', 'site_id'],
  defaultSort: { field: 'date', dir: 'asc' },
});

defineObject({
  key: 'waitlist_entry', label: 'Waitlist entry', plural: 'Waitlist', group: 'scheduling', icon: 'hourglass', phi: true, stageField: 'status', route: '/calendar/waitlist',
  description: 'Members waiting for an appointment. When a slot opens, the best matches are suggested.',
  nameTemplate: '{status}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('appointment_type_id', 'Appointment type', 'appointment_type'), ref('program_id', 'Program', 'program'),
    json('preferred_staff', 'Preferred staff'), multi('preferred_days', 'Preferred days', 'schedule_weekday'), time('time_from', 'Not before'), time('time_to', 'Not after'),
    date('earliest_date', 'Earliest date'), date('latest_date', 'Latest date'), pick('modality', 'How', 'appointment_modality'), ref('site_id', 'Site', 'site'),
    pick('urgency', 'Urgency', 'priority', { default: 'normal' }), pick('status', 'Status', 'waitlist_status', { default: 'waiting', required: true }),
    datetime('last_contact_at', 'Last contact'), text('last_contact_note', 'Last contact note', { maxLength: 500 }), datetime('offered_at', 'Slot offered', { readOnly: true }),
    ref('booked_event_id', 'Booked appointment', 'calendar_event', { readOnly: true }), text('removed_reason', 'Reason removed'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Waitlist entry', columns: 2, fields: ['member_id', 'appointment_type_id', 'program_id', 'urgency', 'status', 'preferred_staff', 'preferred_days', 'time_from', 'time_to', 'earliest_date', 'latest_date', 'modality', 'site_id', 'last_contact_at', 'last_contact_note', 'offered_at', 'booked_event_id', 'removed_reason', 'notes'] }],
  listColumns: ['member_id', 'appointment_type_id', 'urgency', 'status', 'preferred_days', 'created_at', 'last_contact_at'],
  defaultSort: { field: 'created_at', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next) => {
      if (next.preferred_staff !== undefined && next.preferred_staff !== null && (!Array.isArray(next.preferred_staff) || (next.preferred_staff as unknown[]).some((v) => typeof v !== 'string'))) throw badRequest('Choose preferred staff from the list.');
      if (next.time_from && next.time_to && String(next.time_to) <= String(next.time_from)) throw badRequest('"Not after" must be later than "Not before".');
    },
  },
});

defineObject({
  key: 'recall', label: 'Recall', plural: 'Recall list', group: 'scheduling', icon: 'notification', phi: true, stageField: 'status', dateField: 'due_date',
  description: 'Members due for a follow-up appointment by a date, with each attempt to reach them.',
  nameTemplate: '{reason}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), date('due_date', 'Due by', { required: true }), text('reason', 'Reason', { required: true }),
    ref('appointment_type_id', 'Appointment type', 'appointment_type'), user('staff_id', 'Staff'), pick('status', 'Status', 'recall_status', { default: 'due', required: true }),
    num('attempts', 'Attempts', { default: 0, min: 0 }), datetime('last_contact_at', 'Last attempt'), ref('booked_event_id', 'Booked appointment', 'calendar_event'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Recall', columns: 2, fields: ['member_id', 'due_date', 'reason', 'appointment_type_id', 'staff_id', 'status', 'attempts', 'last_contact_at', 'booked_event_id', 'notes'] }],
  listColumns: ['due_date', 'member_id', 'reason', 'staff_id', 'status', 'attempts', 'last_contact_at'],
  defaultSort: { field: 'due_date', dir: 'asc' },
});
