// Calendars and scheduling: calendars, rooms and other resources, appointment types, events and
// appointments (single and repeating), working hours, holidays, the waitlist, recall and public
// booking pages. The calendar screens use /api/calendar/* (routes/calendar.ts); these definitions
// give every record the standard list, form, history, import/export and customisation.
import { normalizeRouting, routingProblem, type BookingQuestion } from '../modules/scheduling/booking-routing.js';
import { normalizeGuestReminders } from '../modules/scheduling/guests.js';
import { badRequest } from '../lib/errors.js';
import { bookingLanguages } from '../lib/booking-language.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { calendarRowFilter, canManageOthers, eventRowFilter } from '../modules/scheduling/access.js';
import { validateBlock, validateHours } from '../modules/scheduling/availability.js';
import { normalizeEvent, normalizeReminders } from '../modules/scheduling/event-rules.js';
import { isValidTimeZone } from '../modules/scheduling/tz.js';
import { area, bool, date, datetime, json, money, multi, num, pick, ref, tags, text, time, url, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// ----- Dropdown lists. Locked lists are ones the scheduling logic depends on; agencies edit the rest in Setup. -----
list('session_state', 'Session', [c('member_arrived', 'Member arrived'), c('open', 'In progress'), c('ended', 'Session ended'), c('draft_ready', 'Note draft ready')], true);
list('calendar_type', 'Calendar type', [c('personal', 'Personal'), c('team', 'Shared or team'), c('resource', 'Room or resource'), c('holiday', 'Holidays'), c('external', 'Subscribed (outside calendar)')], true);
list('calendar_access', 'Agency access', [c('none', 'Nothing (only people it is shared with)'), c('free_busy', 'See only free or busy'), c('details', 'See event details'), c('edit', 'Make changes to events')], true);
list('calendar_share_level', 'Sharing level', [c('free_busy', 'See only free or busy'), c('details', 'See all event details'), c('edit', 'Make changes to events'), c('manage', 'Make changes and manage sharing')], true);
list('schedule_resource_type', 'Resource type', [c('room', 'Room'), c('waiting_area', 'Waiting area'), c('location', 'Other place members wait or are seen'), c('vehicle', 'Vehicle'), c('equipment', 'Equipment')]);
list('event_kind', 'Entry type', [c('appointment', 'Appointment', 'blue'), c('event', 'Event or meeting', 'cyan'), c('out_of_office', 'Out of office', 'default'), c('focus_time', 'Focus time', 'purple'), c('blocked', 'Blocked time', 'default')], true);
list('appointment_status', 'Appointment status', [
  c('requested', 'Requested', 'gold'), c('scheduled', 'Scheduled', 'blue'), c('confirmed', 'Confirmed', 'cyan'), c('checked_in', 'Checked in', 'geekblue'), c('in_session', 'In progress', 'purple'),
  c('completed', 'Completed', 'green', true), c('no_show', 'No-show', 'red', true), c('cancelled_by_member', 'Canceled by member', 'default', true), c('cancelled_by_agency', 'Canceled by agency', 'default', true), c('rescheduled', 'Rescheduled', 'orange', true),
], true);
/** Filled from the calendar settings of the agency (`buildSetup` in platform/engine.ts). */
list('appointment_agency_status', 'Agency appointment status', [], true);
list('appointment_cancel_reason', 'Cancellation reason', ['Member request', 'Member is sick', 'No transportation', 'Member could not be reached', { value: 'staff_is_out', label: 'Staff member is out' }, 'Weather or emergency', 'Scheduling mistake', 'Member no longer in the program', { value: 'deceased', label: 'Deceased' }, 'Booking request declined', 'Other']);
list('appointment_no_show_reason', 'No-show reason', ['Did not arrive', 'Not home at visit time', 'Did not answer the call', 'Did not join the video visit', 'Arrived too late to be seen', 'Other']);
list('appointment_reschedule_reason', 'Reschedule reason', ['Member request', 'Staff request', { value: 'staff_is_out', label: 'Staff member is out' }, 'Room not available', 'Interpreter not available', 'Transportation', 'Weather or emergency', 'Other']);
list('appointment_rescheduled_by', 'Rescheduled by', [c('member', 'Member'), c('staff', 'Staff'), c('agency', 'Agency')]);
list('schedule_override_reason', 'Conflict override reason', ['Member asked for this time', 'Urgent or crisis visit', 'Supervisor approved', 'Group or joint visit', 'Short overlap is fine', 'Other']);
list('event_location_type', 'Location type', [c('site', 'At a site'), c('telehealth', 'Video visit'), c('phone', 'Phone call'), c('member_home', 'Member’s home'), c('community', 'In the community'), c('address', 'Another address')], true);
list('appointment_staff_role', 'Staff role', [c('co_facilitator', 'Co-facilitator'), c('interpreter', 'Interpreter'), c('supervisor', 'Supervisor'), c('trainee', 'Trainee'), c('observer', 'Observer'), c('driver', 'Driver')]);
list('appointment_modality', 'Modality', [c('in_person', 'In person'), c('video', 'Video'), c('phone', 'Phone'), c('home_visit', 'Home visit'), c('community', 'Community visit')]);
list('event_visibility', 'Visibility', [c('default', 'Calendar default'), c('public', 'Public (anyone who can see the calendar sees details)'), c('private', 'Private (others see only "Busy")')], true);
list('event_show_as', 'Show as', [c('busy', 'Busy'), c('free', 'Free')], true);
list('schedule_weekday', 'Day of the week', [c('mon', 'Monday'), c('tue', 'Tuesday'), c('wed', 'Wednesday'), c('thu', 'Thursday'), c('fri', 'Friday'), c('sat', 'Saturday'), c('sun', 'Sunday')], true);
list('appointment_cancelled_party', 'Canceled by', [c('member', 'Member'), c('staff', 'Staff'), c('agency', 'Agency')], true);
list('appointment_request_status', 'Request status', [c('open', 'New', 'gold'), c('proposed', 'Time proposed', 'blue'), c('booked', 'Booked', 'green', true), c('declined', 'Declined', 'default', true)], true);
list('appointment_request_decline', 'Request decline reason', ['No open time', 'Not eligible for this service', 'Duplicate request', 'Handled by phone', 'Could not reach the person', 'Other']);
list('participation_evidence', 'Participation evidence', [c('signature', 'Signed in'), c('remote_identity', 'Identity checked by video or phone'), c('staff_verified', 'Identity checked in person')], true);
list('schedule_contact_method', 'Contact method', ['Phone', 'Text message', 'Email', 'In person', 'Letter']);
list('schedule_contact_outcome', 'Contact outcome', [c('reached', 'Reached', 'green'), c('left_message', 'Left a message', 'gold'), c('no_answer', 'No answer'), c('wrong_number', 'Wrong number', 'red'), c('declined', 'Declined', 'red')], true);
list('recall_close_reason', 'Recall close reason', ['Member declined', 'Could not reach the member', 'No longer needed', 'Left the program', 'Other']);
list('schedule_set_sharing', 'Shared with', [c('me', 'Only me'), c('team', 'My team'), c('agency', 'Everyone')], true);
list('appointment_type_messages', 'Messages to members', [c('agency', 'Agency setting'), c('on', 'Always'), c('off', 'Never')], true);
list('booking_access', 'Who can open it', [c('public', 'Anyone with the link'), c('portal', 'Signed-in members'), c('both', 'Anyone with the link and signed-in members')], true);
list('waitlist_status', 'Waitlist status', [c('waiting', 'Waiting', 'blue'), c('offered', 'Slot offered', 'gold'), c('booked', 'Booked', 'green', true), c('removed', 'Removed', 'default', true)], true);
list('time_off_type', 'Time off type', ['Vacation', 'Sick', 'Training', 'Personal', 'Jury duty', 'Bereavement', 'Other']);
list('time_off_approval', 'Approval', [c('not_needed', 'No approval needed'), c('pending', 'Pending approval', 'gold'), c('approved', 'Approved', 'green'), c('declined', 'Declined', 'red')], true);
list('appointment_confirmation', 'Confirmation', [c('not_requested', 'Not asked'), c('requested', 'Asked, no answer yet', 'gold'), c('confirmed', 'Confirmed', 'green'), c('no_reply', 'No reply'), c('declined', 'Said they cannot come', 'red')], true);
list('group_attendance', 'Attendance', [c('attended', 'Attended', 'green'), c('late', 'Arrived late', 'gold'), c('left_early', 'Left early', 'gold'), c('absent', 'Absent', 'red'), c('excused', 'Excused', 'default')]);
list('booking_mode', 'Booking mode', [c('instant', 'Confirm right away'), c('request', 'Send a request that staff approve')], true);
list('booking_assignment', 'Assignment', [c('one', 'The staff member on the page'), c('round_robin_availability', 'Whoever is free, in the order listed'), c('round_robin_equal', 'Whoever is free and has the fewest bookings'), c('collective', 'Everyone listed must be free')], true);
list('booking_client_rule', 'Eligible bookers', [c('anyone', 'Anyone'), c('new', 'New people only'), c('existing', 'Existing members only (single-use links)')], true);
list('recall_status', 'Recall status', [c('due', 'Due', 'blue'), c('contacted', 'Contacted', 'gold'), c('scheduled', 'Scheduled', 'green', true), c('closed', 'Closed', 'default', true)]);

const remindersHelp = 'A list of reminders: minutes before the start, and how each is sent.';

defineObject({
  key: 'schedule_resource', label: 'Room or resource', plural: 'Rooms and resources', group: 'scheduling', icon: 'shop',
  description: 'Bookable rooms, vehicles and equipment',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('type', 'Type', 'schedule_resource_type', { required: true, default: 'room' }), ref('site_id', 'Site', 'site'),
    num('capacity', 'Capacity', { min: 0 }), tags('features', 'Features', { }), text('color', 'Color'),
    bool('allow_double_booking', 'Allow double booking', { default: false }), pick('status', 'Status', 'active_status', { default: 'active' }), area('description', 'Notes'),
    bool('on_board', 'Show on room board', { default: true }), num('board_position', 'Room board order', { min: 0 }),
  ],
  sections: [{ key: 'main', label: 'Room or resource', columns: 2, fields: ['name', 'type', 'site_id', 'capacity', 'features', 'color', 'allow_double_booking', 'on_board', 'board_position', 'status', 'description'] }],
  listColumns: ['name', 'type', 'site_id', 'capacity', 'features', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'calendar', label: 'Calendar', plural: 'Calendars', group: 'scheduling', icon: 'calendar', route: '/calendar/settings',
  description: 'Calendars',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('type', 'Type', 'calendar_type', { required: true, default: 'team' }), text('color', 'Color'), area('description', 'Description'),
    text('time_zone', 'Time zone'), user('staff_id', 'Owner', { }), ref('resource_id', 'Room or resource', 'schedule_resource'),
    ref('program_id', 'Program', 'program'), ref('site_id', 'Site', 'site'), text('team_id', 'Team'),
    pick('agency_access', 'Agency access', 'calendar_access', { default: 'details' }),
    json('shares', 'Shared with', { }),
    json('default_reminders', 'Default reminders', { help: remindersHelp }), json('default_all_day_reminders', 'Default reminders for all-day events'),
    text('feed_token', 'Feed token', { readOnly: true, maxLength: 100 }), bool('feed_include_details', 'Include details in feed', { default: false, help: 'Off by default so member names never leave SupportSync through a calendar subscription.' }),
    url('external_url', 'External calendar URL (iCal)'), datetime('external_synced_at', 'Last synced date', { readOnly: true }), text('external_error', 'Last sync error', { readOnly: true, maxLength: 500 }),
    bool('is_primary', 'Primary calendar', { readOnly: true }), pick('status', 'Status', 'active_status', { default: 'active' }), num('position', 'Order'),
  ],
  sections: [
    { key: 'main', label: 'Calendar', columns: 2, fields: ['name', 'type', 'color', 'time_zone', 'staff_id', 'resource_id', 'program_id', 'site_id', 'status', 'description'] },
    { key: 'sharing', label: 'Sharing', columns: 2, fields: ['agency_access', 'shares', 'feed_include_details'] },
    { key: 'reminders', label: 'Reminders', columns: 2, fields: ['default_reminders', 'default_all_day_reminders'] },
    { key: 'outside', label: 'External calendar', columns: 2, fields: ['external_url', 'external_synced_at', 'external_error'] },
  ],
  listColumns: ['name', 'type', 'staff_id', 'agency_access', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
  // Only calendars this person can see at all (their own, shared with them, or open to the agency).
  rowFilter: (ctx, param) => calendarRowFilter(ctx, param),
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (next.time_zone && !isValidTimeZone(next.time_zone)) throw badRequest('Choose a valid time zone.');
      if (next.color && !/^(#[0-9a-fA-F]{6}|[a-z]{3,12})$/.test(String(next.color))) throw badRequest('Choose a color from the list.');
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
  description: 'Appointment types',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), text('name_es', 'Name in Spanish', { help: 'Members who read Spanish see this on the member website and when booking.' }), text('color', 'Color'), area('description', 'Description', { }),
    area('member_prep', 'What to prepare, in English', { maxLength: 600, help: 'Members read this with their visit on the member website. Say nothing about a diagnosis.' }), area('member_prep_es', 'What to prepare, in Spanish', { maxLength: 600, help: 'Must be written by a qualified person.' }),
    num('default_duration', 'Default duration (minutes)', { required: true, default: 60, min: 5, max: 1440 }), multi('modalities', 'Modalities', 'appointment_modality'),
    pick('default_location_type', 'Default location type', 'event_location_type'), pick('place_of_service', 'Place of service', 'place_of_service'),
    text('service_code', 'Default procedure code', { format: 'hcpcs' }), text('eligibility_service_types', 'Eligibility service type codes', { maxLength: 40, help: 'For example, 30 or MH. Leave empty to use the payer’s or the agency’s default.' }), pick('note_type', 'Default note type', 'note_type'), ref('note_template_id', 'Note template', 'form_definition'),
    num('buffer_before', 'Buffer before (minutes)', { default: 0, min: 0, max: 240 }), num('buffer_after', 'Buffer after (minutes)', { default: 0, min: 0, max: 240 }),
    bool('interpreter_task', 'Create interpreter task', { default: false }),
    bool('ride_task', 'Create transportation task', { default: false }),
    bool('telehealth_allowed', 'Telehealth allowed', { default: false }), bool('group_allowed', 'Group session allowed', { default: false }), num('capacity', 'Group capacity', { min: 1, visibleWhen: { field: 'group_allowed', in: [true] } }),
    bool('requires_authorization', 'Authorization required', { default: false }), text('intake_form', 'Intake form'), multi('required_consents', 'Required consents', 'consent_type'), json('required_forms', 'Required forms', { listOf: 'form_definition' }), tags('consent_documents', 'Required consent documents'),
    num('min_notice_minutes', 'Minimum notice (minutes)', { min: 0 }), num('max_advance_days', 'Maximum advance booking (days)', { min: 1 }), num('slot_increment', 'Slot interval (minutes)', { min: 5, max: 240 }),
    json('allowed_staff', 'Allowed staff', { listOf: 'user' }), json('allowed_programs', 'Allowed programs', { listOf: 'program' }), json('allowed_sites', 'Allowed sites', { listOf: 'site' }), json('allowed_rooms', 'Allowed rooms', { listOf: 'schedule_resource' }), tags('required_credentials', 'Required credentials'),
    bool('online_bookable', 'Online booking', { default: false }), json('default_reminders', 'Reminders', { help: remindersHelp }),
    bool('follow_up_on_no_show', 'Follow-up task on no-show', { default: true }), pick('member_messages', 'Booking, change and cancellation messages', 'appointment_type_messages', { default: 'agency' }), pick('status', 'Status', 'active_status', { default: 'active' }), num('position', 'Order'),
  ],
  sections: [
    { key: 'main', label: 'Appointment type', columns: 2, fields: ['name', 'name_es', 'color', 'default_duration', 'modalities', 'default_location_type', 'status', 'description', 'member_prep', 'member_prep_es'] },
    { key: 'rules', label: 'Booking rules', columns: 2, fields: ['buffer_before', 'buffer_after', 'min_notice_minutes', 'max_advance_days', 'slot_increment', 'online_bookable', 'telehealth_allowed', 'group_allowed', 'capacity', 'requires_authorization', 'interpreter_task', 'ride_task'] },
    { key: 'who', label: 'Staff and location', columns: 2, fields: ['allowed_staff', 'allowed_programs', 'allowed_sites', 'allowed_rooms', 'required_credentials'] },
    { key: 'docs', label: 'Documentation and billing', columns: 2, fields: ['service_code', 'eligibility_service_types', 'place_of_service', 'note_type', 'note_template_id', 'required_consents', 'required_forms', 'default_reminders', 'member_messages', 'follow_up_on_no_show'] },
  ],
  listColumns: ['name', 'default_duration', 'modalities', 'service_code', 'online_bookable', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next) => {
      if (next.default_reminders !== undefined) next.default_reminders = normalizeReminders(next.default_reminders);
      if (next.color && !/^(#[0-9a-fA-F]{6}|[a-z]{3,12})$/.test(String(next.color))) throw badRequest('Choose a color from the list.');
      for (const key of ['allowed_staff', 'allowed_programs', 'allowed_sites', 'allowed_rooms']) {
        if (next[key] !== undefined && next[key] !== null && (!Array.isArray(next[key]) || (next[key] as unknown[]).some((v) => typeof v !== 'string'))) throw badRequest('Choose records from the list.');
      }
    },
  },
});

defineObject({
  key: 'booking_page', label: 'Booking page', plural: 'Booking pages', group: 'scheduling', icon: 'link', route: '/calendar/booking-pages',
  description: 'Public booking page',
  nameField: 'name',
  // A published page books in the agency's name, for anybody: it is for who runs the calendar for others.
  writePermission: 'scheduling.manage_others',
  fields: [
    text('name', 'Page title', { required: true, searchable: true }), text('slug', 'URL ending', { required: true, unique: true, maxLength: 60 }),
    area('description', 'Introduction'), json('staff_ids', 'Staff'), ref('program_id', 'Program', 'program'), json('appointment_type_ids', 'Appointment types'),
    pick('mode', 'Booking mode', 'booking_mode', { default: 'request', required: true }), pick('assignment', 'Assignment', 'booking_assignment', { default: 'one', required: true }),
    pick('client_rule', 'Eligible bookers', 'booking_client_rule', { default: 'anyone' }), pick('access', 'Who can open it', 'booking_access', { default: 'public' }),
    json('member_rules', 'Rules for members'), json('staff_weights', 'Assignment weights'), bool('verify_contact', 'Confirm email or phone with a code', { default: false }), text('calendar_title', 'Title in the calendar file', { maxLength: 80 }), bool('ask_feedback', 'Ask for feedback after the visit', { default: false }),
    num('window_days', 'Booking window (days)', { default: 60, min: 1, max: 365 }), num('min_notice_minutes', 'Minimum notice (minutes)', { default: 240, min: 0 }),
    num('max_per_day', 'Maximum bookings per day', { min: 1 }), num('buffer_before', 'Buffer before (minutes)', { min: 0, max: 240 }), num('buffer_after', 'Buffer after (minutes)', { min: 0, max: 240 }),
    num('slot_increment', 'Slot interval (minutes)', { min: 5, max: 240 }), json('custom_hours', 'Bookable hours', { }), text('time_zone', 'Time zone'),
    json('questions', 'Questions'), json('routing', 'Screening questions'), area('confirmation_message', 'Confirmation message'),
    num('cancel_cutoff_hours', 'Change cutoff (hours)', { default: 24, min: 0 }), bool('allow_reschedule', 'Allow reschedule', { default: true }), bool('allow_cancel', 'Allow cancel', { default: true }),
    bool('show_staff_names', 'Show staff names', { default: false }), tags('languages', 'Languages'), json('branding', 'Branding'), json('translations', 'Translations'),
    pick('location_type', 'Location', 'event_location_type'), ref('site_id', 'Site', 'site'), ref('calendar_id', 'Calendar', 'calendar'),
    bool('ask_date_of_birth', 'Request date of birth'), bool('ask_medi_cal_id', 'Request Medi-Cal ID (CIN)'), bool('ask_health_plan', 'Request health plan'),
    bool('require_phone', 'Phone required'), bool('offer_text_consent', 'Offer text consent', { default: true }), bool('ask_organization', 'Organization required'),
    area('privacy_note', 'Privacy notice'), area('contact_message', 'Message after a contact request'), json('guest_reminders', 'Reminders'), area('follow_up_message', 'Follow-up message'), num('follow_up_hours', 'Follow-up after (hours)', { default: 2, min: 0, max: 336 }), area('no_show_message', 'No-show message'),
    bool('active', 'Published', { default: false }),
  ],
  sections: [
    { key: 'main', label: 'Booking page', columns: 2, fields: ['name', 'slug', 'active', 'description', 'staff_ids', 'program_id', 'appointment_type_ids', 'location_type', 'site_id', 'calendar_id'] },
    { key: 'rules', label: 'Rules', columns: 2, fields: ['mode', 'assignment', 'client_rule', 'window_days', 'min_notice_minutes', 'max_per_day', 'buffer_before', 'buffer_after', 'slot_increment', 'custom_hours', 'time_zone', 'cancel_cutoff_hours', 'allow_reschedule', 'allow_cancel'] },
    { key: 'form', label: 'Form', columns: 1, fields: ['questions', 'routing', 'privacy_note', 'confirmation_message', 'contact_message', 'guest_reminders', 'follow_up_message', 'follow_up_hours', 'no_show_message'] },
    { key: 'look', label: 'Branding and languages', columns: 2, fields: ['show_staff_names', 'languages', 'branding', 'translations'] },
  ],
  listColumns: ['name', 'slug', 'mode', 'assignment', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // A visit type with "Online booking" off cannot be added to a booking page. Pages that already offer it keep it.
      const kept = new Set((existing?.appointment_type_ids as string[] | null | undefined) ?? []);
      const added = Array.isArray(next.appointment_type_ids) ? (next.appointment_type_ids as unknown[]).map(String).filter((id) => !kept.has(id)) : [];
      if (added.length) {
        const [off] = await ctx.query<{ name: string }>(`select name from o_appointment_type where agency_id = $1 and id::text = any($2::text[]) and coalesce(online_bookable, false) = false limit 1`, [ctx.agencyId, added]);
        if (off) throw badRequest(`“${off.name}” has Online booking turned off. Turn it on in the appointment type, or choose another type.`);
      }
      // A page that is on offers at least one type: without one its public address says only that nothing can be booked.
      if (('appointment_type_ids' in next || 'active' in next || !existing) && (next.active ?? existing?.active) !== false && !((next.appointment_type_ids ?? existing?.appointment_type_ids) as unknown[] | null | undefined)?.length) throw badRequest('Choose at least one appointment type, or turn the page off: a page without one offers nothing to book.');
      if (typeof next.slug === 'string') {
        next.slug = next.slug.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        if (!next.slug || String(next.slug).length < 3) throw badRequest('The URL ending needs at least 3 letters or numbers.');
      }
      if (next.time_zone && !isValidTimeZone(next.time_zone)) throw badRequest('Choose a valid time zone.');
      // A booking that is confirmed right away needs a proven email or phone.
      if ((next.mode ?? existing?.mode) === 'instant') next.verify_contact = true;
      // An empty week is not a schedule: store null so the page falls back to each person's working hours instead of offering nothing.
      if (next.custom_hours !== undefined && next.custom_hours !== null && typeof next.custom_hours === 'object' && !Array.isArray(next.custom_hours) && Object.keys(next.custom_hours as object).length === 0) next.custom_hours = null;
      if (next.custom_hours !== undefined && next.custom_hours !== null) { try { next.custom_hours = validateHours(next.custom_hours); } catch (error) { throw badRequest((error as Error).message); } }
      if (next.languages !== undefined && next.languages !== null) next.languages = bookingLanguages(next.languages);
      if (next.member_rules !== undefined && next.member_rules !== null) {
        const r = next.member_rules as Record<string, unknown>; const ids = (v: unknown) => (Array.isArray(v) && v.length ? v.map(String) : null);
        next.member_rules = { appointment_type_ids: ids(r.appointment_type_ids), staff_ids: ids(r.staff_ids), min_notice_minutes: typeof r.min_notice_minutes === 'number' ? Math.max(0, Math.round(r.min_notice_minutes)) : null };
      }
      if (next.staff_weights !== undefined && next.staff_weights !== null) next.staff_weights = Object.fromEntries(Object.entries(next.staff_weights as Record<string, unknown>).map(([k, v]) => [k, Math.min(10, Math.max(1, Math.round(Number(v) || 1)))]));
      for (const key of ['staff_ids', 'appointment_type_ids']) {
        if (next[key] !== undefined && next[key] !== null && (!Array.isArray(next[key]) || (next[key] as unknown[]).some((v) => typeof v !== 'string'))) throw badRequest('Choose records from the list.');
      }
      if (next.questions !== undefined && next.questions !== null) {
        if (!Array.isArray(next.questions) || next.questions.length > 30) throw badRequest('Questions must be a list of up to 30.');
        next.questions = (next.questions as Array<Record<string, unknown>>).map((q, i) => {
          const type = ['text', 'textarea', 'dropdown', 'multiselect', 'checkbox', 'phone'].includes(String(q?.type)) ? String(q.type) : 'text';
          if (!q?.label || typeof q.label !== 'string') throw badRequest('Each question needs its wording.');
          return { key: typeof q.key === 'string' && q.key ? q.key : `q${i + 1}`, label: q.label.slice(0, 300), type, required: q.required === true, options: Array.isArray(q.options) ? q.options.map(String).slice(0, 50) : undefined, before: q.before === true };
        });
      }
      if (next.guest_reminders !== undefined && next.guest_reminders !== null) next.guest_reminders = normalizeGuestReminders(next.guest_reminders);
      if (next.routing !== undefined || next.questions !== undefined || next.appointment_type_ids !== undefined) {
        const routing = normalizeRouting(next.routing === undefined ? existing?.routing : next.routing);
        if (next.routing !== undefined) next.routing = routing;
        const problem = routing && routingProblem(routing, ((next.questions === undefined ? existing?.questions : next.questions) ?? []) as BookingQuestion[], ((next.appointment_type_ids === undefined ? existing?.appointment_type_ids : next.appointment_type_ids) ?? []) as string[]);
        if (problem) throw badRequest(problem);
      }
    },
  },
});

defineObject({
  // Who is busy when, which link or outside entry belongs to it and how it repeats are asked by the calendar itself, so they stay readable. Titles, notes, places and answers do not.
  key: 'calendar_event', taggable: true, noTagsFrom: ['note_id'], unsealed: ['rrule', 'exdates', 'attendees', 'member_ids', 'roster', 'resource_ids', 'reminders', 'guest_permissions', 'telehealth_room', 'confirm_token', 'ics_uid', 'external_source', 'external_etag', 'time_zone', 'end_time_zone', 'color', 'agency_status', 'confirmed_via'],
  label: 'Calendar entry', plural: 'Calendar', group: 'scheduling', icon: 'schedule', phi: true, route: '/calendar', stageField: 'status', dateField: 'start_at',
  description: 'Appointments, meetings, time off and blocked time',
  nameField: 'title',
  fields: [
    text('title', 'Title', { required: true, searchable: true, maxLength: 300 }), pick('kind', 'Kind', 'event_kind', { required: true, default: 'appointment' }),
    ref('calendar_id', 'Calendar', 'calendar', { required: true }), ref('appointment_type_id', 'Appointment type', 'appointment_type'),
    pick('status', 'Status', 'appointment_status', { required: true, default: 'scheduled', ownIn: { field: 'agency_status', list: 'appointment_agency_status' } }),
    datetime('start_at', 'Start date and time', { required: true }), datetime('end_at', 'End date and time', { required: true }), text('time_zone', 'Time zone', { maxLength: 60 }), text('end_time_zone', 'End time zone', { maxLength: 60 }),
    bool('all_day', 'All day', { default: false }), date('start_date', 'Start date'), date('end_date', 'End date'),
    pick('location_type', 'Location', 'event_location_type'), ref('site_id', 'Site', 'site'), ref('room_id', 'Room', 'schedule_resource'), json('resource_ids', 'Additional resources'),
    text('address', 'Address', { maxLength: 500 }), text('location_notes', 'Location notes', { maxLength: 500 }), url('telehealth_url', 'Video link'), text('telehealth_room', 'Video room', { readOnly: true }), pick('session_state', 'Session', 'session_state', { readOnly: true }), json('conference', 'Conferencing'),
    { key: 'description', label: 'Description', type: 'richtext' },
    ref('member_id', 'Member', 'member'), json('member_ids', 'Additional members', { }),
    ref('episode_id', 'Episode', 'episode'), ref('program_id', 'Program', 'program'), ref('authorization_id', 'Authorization', 'authorization'),
    ref('payer_id', 'Payer', 'payer', { }),
    text('service_code', 'Procedure code', { format: 'hcpcs' }), pick('place_of_service', 'Place of service', 'place_of_service'), text('eligibility_service_type', 'Eligibility service type code', { maxLength: 2 }),
    bool('billable', 'Billable', { default: true }), bool('self_pay', 'Self-pay', { default: false }), money('copay', 'Expected copay', { min: 0 }),
    ref('payer_2_id', 'Second payer', 'payer'), ref('payer_3_id', 'Third payer', 'payer'), ref('referring_provider_id', 'Referring provider', 'contact'),
    user('staff_id', 'Staff'), user('organizer_id', 'Organizer', { default: '$me' }), json('attendees', 'Guests'), json('guest_permissions', 'Guest permissions'),
    pick('visibility', 'Visibility', 'event_visibility', { default: 'default' }), pick('show_as', 'Show as', 'event_show_as', { default: 'busy' }), text('color', 'Color'),
    json('attachments', 'Attachments'), json('reminders', 'Reminders', { help: remindersHelp }), bool('use_default_reminders', 'Use default reminders', { default: true }),
    text('rrule', 'Recurrence', { maxLength: 1000 }), json('exdates', 'Excluded dates'), ref('series_id', 'Series', 'calendar_event'), datetime('original_start', 'Original start'),
    datetime('series_until', 'Series end date', { readOnly: true }), ref('split_from_id', 'Split from', 'calendar_event', { readOnly: true }), bool('skip_holidays', 'Skip holidays', { default: false }),
    pick('cancel_reason', 'Cancellation reason', 'appointment_cancel_reason'), text('cancel_note', 'Cancellation note', { maxLength: 1000 }), pick('cancelled_by_party', 'Canceled by', 'appointment_cancelled_party', { readOnly: true }), user('cancelled_by', 'Cancellation recorded by', { readOnly: true }), datetime('cancelled_at', 'Cancellation date', { readOnly: true }), bool('late_cancel', 'Late cancellation', { readOnly: true }),
    pick('no_show_reason', 'No-show reason', 'appointment_no_show_reason'),
    ref('rescheduled_from_id', 'Rescheduled from', 'calendar_event', { readOnly: true }), ref('rescheduled_to_id', 'Rescheduled to', 'calendar_event', { readOnly: true }), pick('reschedule_reason', 'Reschedule reason', 'appointment_reschedule_reason'), pick('rescheduled_by', 'Rescheduled by', 'appointment_rescheduled_by'),
    // Where a visit began and ended, when the plan's rule asks for it (modules/scheduling/visit-location.ts). Shown only on the visit itself.
    json('location_start', 'Location at the start', { readOnly: true, ownScreen: true }), json('location_end', 'Location at the end', { readOnly: true, ownScreen: true }),
    user('safety_user_id', 'Safety check-in by', { readOnly: true }), datetime('safety_started_at', 'Safety check-in started', { readOnly: true }), datetime('safety_expected_end', 'Expected to check out', { readOnly: true }),
    datetime('safety_ended_at', 'Checked out safely', { readOnly: true }), user('safety_contact_id', 'Also alerted', { readOnly: true }), datetime('safety_alerted_at', 'Safety alert sent', { readOnly: true }),
    datetime('checked_in_at', 'Check-in time', { readOnly: true }), user('checked_in_by', 'Checked in by', { readOnly: true }),
    // The room board: where the member is right now, who put them there, and when they were taken off the board.
    ref('placed_location_id', 'Member location', 'schedule_resource', { readOnly: true }), datetime('placed_at', 'Placed at', { readOnly: true }), user('placed_by', 'Placed by', { readOnly: true }), datetime('board_cleared_at', 'Removed from board', { readOnly: true }), datetime('started_at', 'Start time', { readOnly: true }), datetime('completed_at', 'Completion date', { readOnly: true }),
    ref('note_id', 'Note', 'note', { readOnly: true }),
    datetime('contact_confirmed_at', 'Contact details confirmed', { readOnly: true }), user('contact_confirmed_by', 'Confirmed by', { readOnly: true }),
    bool('is_group', 'Group session', { default: false }), bool('open_registration', 'Members can sign up', { default: false }), num('capacity', 'Group capacity', { min: 1 }), json('roster', 'Roster'),
    // The county service the group is given under. It decides who may be on the roster and who may see it (programs/groups.ts).
    pick('group_service', 'Group service', 'plan_service'),
    // A class is a group session with a plan: its topic and objectives are approved by a second person before it is taught.
    bool('is_class', 'Class', { default: false }), text('class_topic', 'Session topic', { maxLength: 200 }), area('class_objectives', 'Objectives'), area('class_followups', 'Session follow-ups'),
    user('class_plan_by', 'Plan author', { readOnly: true }), user('class_approved_by', 'Plan approved by', { readOnly: true }), datetime('class_approved_at', 'Plan approval date', { readOnly: true }),
    bool('interpreter_needed', 'Interpreter needed'), pick('language', 'Language', 'language'), bool('transportation_needed', 'Transportation needed'),
    num('travel_minutes_before', 'Travel before (minutes)', { min: 0, max: 600 }), num('travel_minutes_after', 'Travel after (minutes)', { min: 0, max: 600 }),
    text('conflict_override_reason', 'Conflict override reason', { maxLength: 500 }), user('conflict_override_by', 'Conflict overridden by', { readOnly: true }),
    text('confirm_token', 'Confirmation token', { readOnly: true, maxLength: 100 }), pick('confirmation_status', 'Confirmation status', 'appointment_confirmation', { default: 'not_requested' }),
    datetime('confirmation_requested_at', 'Confirmation requested', { readOnly: true }), datetime('confirmed_at', 'Confirmation date', { readOnly: true }), text('confirmed_via', 'Confirmation method', { readOnly: true }),
    pick('time_off_type', 'Time off type', 'time_off_type', { privateOf: 'staff_id' }), pick('approval_status', 'Approval status', 'time_off_approval'), user('approved_by', 'Decided by', { readOnly: true }),
    bool('auto_decline', 'Auto-decline invitations'), text('out_of_office_message', 'Out-of-office message', { maxLength: 500 }),
    // An agency's own status sits on top of one of the fixed ones, which drive the steps.
    pick('agency_status', 'Agency status', 'appointment_agency_status', { readOnly: true }),
    ref('request_id', 'Appointment request', 'appointment_request', { readOnly: true }), datetime('proposed_at', 'Time proposed', { readOnly: true }), user('proposed_by', 'Proposed by', { readOnly: true }), pick('decline_reason', 'Decline reason', 'appointment_request_decline', { readOnly: true }),
    // A make-up session names the session it replaces; the missed one keeps its own outcome.
    ref('makeup_for_id', 'Make-up for', 'calendar_event', { readOnly: true }), datetime('roll_call_at', 'Roll call confirmed', { readOnly: true }), user('roll_call_by', 'Roll call by', { readOnly: true }),
    ref('booking_page_id', 'Booking page', 'booking_page', { readOnly: true }), ref('lead_id', 'Lead', 'lead'), ref('opportunity_id', 'Opportunity', 'opportunity'), ref('contact_id', 'Contact', 'contact'), ref('organization_id', 'Organization', 'organization'), json('booking_answers', 'Booking answers'), bool('booked_online', 'Booked online', { readOnly: true }),
    text('external_source', 'External calendar', { readOnly: true }), text('external_id', 'External event ID', { readOnly: true, maxLength: 1024 }), text('external_etag', 'External version', { readOnly: true, maxLength: 200 }),
    text('ics_uid', 'iCalendar UID', { readOnly: true, maxLength: 300 }), num('sequence', 'Revision', { readOnly: true }), tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'main', label: 'Entry', columns: 3, fields: ['title', 'kind', 'calendar_id', 'appointment_type_id', 'status', 'start_at', 'end_at', 'time_zone', 'all_day', 'start_date', 'end_date', 'rrule', 'staff_id', 'organizer_id'] },
    { key: 'who', label: 'Member and program', columns: 3, fields: ['member_id', 'member_ids', 'episode_id', 'program_id', 'authorization_id', 'interpreter_needed', 'language', 'transportation_needed'] },
    { key: 'billing', label: 'Billing', columns: 3, fields: ['payer_id', 'payer_2_id', 'payer_3_id', 'service_code', 'place_of_service', 'eligibility_service_type', 'billable', 'self_pay', 'copay', 'referring_provider_id'] },
    { key: 'where', label: 'Location', columns: 3, fields: ['location_type', 'site_id', 'room_id', 'resource_ids', 'address', 'location_notes', 'telehealth_url', 'travel_minutes_before', 'travel_minutes_after'] },
    { key: 'detail', label: 'Details', columns: 2, fields: ['description', 'attendees', 'guest_permissions', 'visibility', 'show_as', 'color', 'reminders', 'use_default_reminders', 'attachments', 'tags'] },
    { key: 'group', label: 'Group session', columns: 3, collapsed: true, fields: ['is_group', 'group_service', 'capacity', 'open_registration', 'roster', 'makeup_for_id', 'roll_call_at', 'roll_call_by'] },
    { key: 'outcome', label: 'Outcome', columns: 3, collapsed: true, fields: ['checked_in_at', 'checked_in_by', 'started_at', 'completed_at', 'note_id', 'confirmation_status', 'confirmed_at', 'cancel_reason', 'cancel_note', 'cancelled_by_party', 'cancelled_by', 'cancelled_at', 'late_cancel', 'no_show_reason', 'reschedule_reason', 'rescheduled_by', 'rescheduled_from_id', 'rescheduled_to_id', 'conflict_override_reason', 'conflict_override_by'] },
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
      // The agency's own status stands on a fixed one: when that moves on, whoever moves it, the old own one goes.
      if (existing?.agency_status && 'status' in next && next.status !== existing.status && next.agency_status === undefined) next.agency_status = null;
      const { checkGroup } = await import('../modules/programs/groups.js'); await checkGroup(ctx, next, existing);
    },
  },
});

defineObject({
  key: 'staff_availability', label: 'Working hours', plural: 'Working hours', group: 'scheduling', icon: 'field-time', route: '/calendar/availability',
  description: 'Staff working hours',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true, default: 'Working hours' }), user('staff_id', 'Staff'), bool('is_template', 'Template', { default: false }),
    text('time_zone', 'Time zone'), date('effective_from', 'Effective from'), date('effective_to', 'Effective to'),
    json('hours', 'Weekly hours'), num('max_per_day', 'Maximum appointments per day', { min: 1 }), num('max_per_week', 'Maximum appointments per week', { min: 1 }),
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
  description: 'Daily hours override',
  nameTemplate: '{date}',
  fields: [user('staff_id', 'Staff', { required: true }), date('date', 'Date', { required: true }), json('blocks', 'Hours'), text('reason', 'Reason')],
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
  description: 'Agency holidays',
  nameField: 'name',
  fields: [
    text('name', 'Holiday', { required: true, searchable: true }), date('date', 'Date', { required: true }), bool('repeats_yearly', 'Repeats yearly', { default: false }),
    bool('closed', 'Office closed', { default: true }), ref('site_id', 'Site', 'site'), text('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Holiday', columns: 2, fields: ['name', 'date', 'repeats_yearly', 'closed', 'site_id', 'notes'] }],
  listColumns: ['date', 'name', 'repeats_yearly', 'closed', 'site_id'],
  defaultSort: { field: 'date', dir: 'asc' },
});

defineObject({
  key: 'waitlist_entry', taggable: true, label: 'Waitlist entry', plural: 'Waitlist', items: 'Waitlist entries', group: 'scheduling', icon: 'hourglass', phi: true, stageField: 'status', route: '/calendar/waitlist',
  description: 'Appointment waitlist',
  nameTemplate: '{status}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('appointment_type_id', 'Appointment type', 'appointment_type'), ref('program_id', 'Program', 'program'),
    json('preferred_staff', 'Preferred staff', { listOf: 'user' }), multi('preferred_days', 'Preferred days', 'schedule_weekday'), time('time_from', 'Earliest time'), time('time_to', 'Latest time'),
    date('earliest_date', 'Earliest date'), date('latest_date', 'Latest date'), pick('modality', 'Modality', 'appointment_modality'), ref('site_id', 'Site', 'site'),
    pick('urgency', 'Urgency', 'priority', { default: 'normal' }), pick('status', 'Status', 'waitlist_status', { default: 'waiting', required: true, later: true }),
    datetime('last_contact_at', 'Last contact date', { later: true }), text('last_contact_note', 'Last contact note', { maxLength: 500, later: true }), datetime('offered_at', 'Slot offered', { readOnly: true }),
    ref('booked_event_id', 'Booked appointment', 'calendar_event', { readOnly: true }), text('removed_reason', 'Removal reason', { later: true }), area('notes', 'Notes'),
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
  key: 'recall', taggable: true, label: 'Recall', plural: 'Recall list', items: 'Recalls', group: 'scheduling', icon: 'notification', phi: true, route: '/calendar/recalls', stageField: 'status', dateField: 'due_date',
  description: 'Follow-up recalls',
  nameTemplate: '{reason}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), date('due_date', 'Due date', { required: true }), text('reason', 'Reason', { required: true }),
    ref('appointment_type_id', 'Appointment type', 'appointment_type'), user('staff_id', 'Staff'), pick('status', 'Status', 'recall_status', { default: 'due', required: true, later: true }),
    num('attempts', 'Attempts', { default: 0, min: 0, readOnly: true }), datetime('last_contact_at', 'Last attempt date', { readOnly: true }), ref('booked_event_id', 'Booked appointment', 'calendar_event', { readOnly: true }),
    pick('close_reason', 'Close reason', 'recall_close_reason', { readOnly: true }), datetime('closed_at', 'Close date', { readOnly: true }), user('closed_by', 'Closed by', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Recall', columns: 2, fields: ['member_id', 'due_date', 'reason', 'appointment_type_id', 'staff_id', 'status', 'attempts', 'last_contact_at', 'booked_event_id', 'close_reason', 'closed_at', 'closed_by', 'notes'] }],
  related: [{ object: 'schedule_contact', field: 'recall_id', label: 'Attempts' }],
  listColumns: ['due_date', 'member_id', 'reason', 'staff_id', 'status', 'attempts', 'last_contact_at'],
  defaultSort: { field: 'due_date', dir: 'asc' },
});

defineObject({
  key: 'appointment_request', taggable: true, label: 'Appointment request', plural: 'Appointment requests', group: 'scheduling', icon: 'inbox', phi: true, stageField: 'status', route: '/approvals?tab=scheduling&list=booking',
  description: 'Appointments asked for in the member website',
  nameTemplate: '{status}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('reason', 'Reason for the visit', { maxLength: 500 }), text('preferred', 'Preferred days or times', { maxLength: 300 }), text('asked_by', 'Requested by', { readOnly: true, maxLength: 200 }),
    pick('status', 'Status', 'appointment_request_status', { default: 'open', required: true, readOnly: true }), ref('event_id', 'Appointment', 'calendar_event', { readOnly: true }),
    pick('decline_reason', 'Decline reason', 'appointment_request_decline', { readOnly: true }), text('answer_note', 'Note', { maxLength: 1000 }), user('answered_by', 'Answered by', { readOnly: true }), datetime('answered_at', 'Answer date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Request', columns: 2, fields: ['member_id', 'status', 'reason', 'preferred', 'asked_by', 'event_id', 'decline_reason', 'answer_note', 'answered_by', 'answered_at'] }],
  listColumns: ['member_id', 'reason', 'preferred', 'status', 'created_at', 'answered_by'],
  defaultSort: { field: 'created_at', dir: 'asc' },
});

// Each try to reach a member about a recall or a waitlist place, written once and never changed.
defineObject({
  key: 'schedule_contact', label: 'Contact attempt', plural: 'Contact attempts', group: 'scheduling', icon: 'phone', phi: true, hidden: true,
  description: 'Recall and waitlist contact attempts',
  nameTemplate: '{outcome}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('recall_id', 'Recall', 'recall'), ref('waitlist_entry_id', 'Waitlist entry', 'waitlist_entry'), datetime('contacted_at', 'Date', { required: true }), user('contacted_by', 'Staff', { default: '$me' }),
    pick('method', 'Method', 'schedule_contact_method', { required: true }), pick('outcome', 'Outcome', 'schedule_contact_outcome', { required: true }), text('note', 'Note', { maxLength: 500 }),
  ],
  sections: [{ key: 'main', label: 'Attempt', columns: 2, fields: ['member_id', 'contacted_at', 'contacted_by', 'method', 'outcome', 'note'] }],
  listColumns: ['contacted_at', 'method', 'outcome', 'contacted_by', 'note'],
  defaultSort: { field: 'contacted_at', dir: 'desc' },
});

defineObject({
  key: 'schedule_set', label: 'Schedule set', plural: 'Schedule sets', group: 'scheduling', icon: 'team', hidden: true, everyoneViews: true,
  description: 'Staff and rooms shown side by side',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 60 }), json('staff_ids', 'Staff', { listOf: 'user' }), json('resource_ids', 'Rooms and equipment', { listOf: 'schedule_resource' }),
    pick('shared_with', 'Shared with', 'schedule_set_sharing', { required: true, default: 'me' }), text('team_id', 'Team', { readOnly: true, maxLength: 60 }),
  ],
  sections: [{ key: 'main', label: 'Schedule set', columns: 2, fields: ['name', 'shared_with', 'staff_ids', 'resource_ids'] }],
  listColumns: ['name', 'shared_with', 'owner_id'],
  defaultSort: { field: 'name', dir: 'asc' },
  rowFilter: (ctx, param) => `t.owner_id = ${param(ctx.user.id)} or t.shared_with = 'agency' or (t.shared_with = 'team' and t.team_id = ${param(ctx.membership.team_id ?? '')})`,
});

defineObject({
  key: 'visit_feedback', taggable: true, label: 'Visit feedback', plural: 'Visit feedback', group: 'scheduling', icon: 'smile', phi: true, dateField: 'given_at',
  description: 'Ratings and comments after a visit',
  nameTemplate: '{rating}',
  fields: [
    datetime('given_at', 'Date', { readOnly: true }), num('rating', 'Rating', { readOnly: true, min: 1, max: 5 }), text('comment', 'Comment', { readOnly: true, maxLength: 1000, searchable: true }), ref('event_id', 'Appointment', 'calendar_event', { readOnly: true }), ref('member_id', 'Member', 'member', { readOnly: true }),
    user('staff_id', 'Staff', { readOnly: true }), ref('appointment_type_id', 'Appointment type', 'appointment_type', { readOnly: true }), ref('booking_page_id', 'Booking page', 'booking_page', { readOnly: true }), pick('language', 'Language', 'language', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Feedback', columns: 2, fields: ['rating', 'given_at', 'comment', 'staff_id', 'appointment_type_id', 'member_id', 'event_id', 'language'] }],
  listColumns: ['given_at', 'rating', 'comment', 'staff_id', 'appointment_type_id', 'member_id'],
  defaultSort: { field: 'given_at', dir: 'desc' },
  hooks: { beforeSave: (ctx) => { if (!ctx.system) throw badRequest('Member feedback can’t be edited.'); } },
});
