// Shapes returned by /api/calendar/* (see docs/api/calendar.md).

export type ViewKey = 'day' | 'week' | 'work_week' | 'month' | 'year' | 'schedule' | 'custom' | 'staff' | 'rooms';
export type EventKind = 'appointment' | 'event' | 'out_of_office' | 'focus_time' | 'blocked' | 'busy' | 'task' | 'holiday';
export type Level = 'free_busy' | 'details' | 'edit' | 'manage';
export type Scope = 'this' | 'following' | 'all';

export interface Reminder { minutes: number; channel: 'in_app' | 'email' | 'sms' | 'call'; audience?: 'staff' | 'member' }
export interface Attendee {
  type: 'staff' | 'member' | 'guest'; user_id?: string; member_id?: string; email?: string; name?: string; optional?: boolean; role?: string;
  rsvp?: 'yes' | 'no' | 'maybe' | null; rsvp_note?: string; proposed_start?: string; proposed_end?: string; responded_at?: string;
}
export interface RosterEntry { member_id: string; status: 'enrolled' | 'waitlisted' | 'removed'; attendance?: string | null; attendance_note?: string; note_id?: string; added_at?: string;
  evidence?: 'signature' | 'remote_identity' | 'staff_verified'; evidence_at?: string; makeup_for?: { event_id: string; date: string }; makeup_event_id?: string }
import type { About } from '../../lib/restricted';

export interface EventLabels {
  staff_id?: string | null; organizer_id?: string | null; member_id?: string | null; member_phones?: string[]; appointment_type_id?: string | null; site_id?: string | null; room_id?: string | null;
  payer_id?: string | null; payer_2_id?: string | null; payer_3_id?: string | null; referring_provider_id?: string | null; lead_id?: string | null; opportunity_id?: string | null; contact_id?: string | null; organization_id?: string | null;
  program_id?: string | null; calendar_id?: string | null; resources?: Record<string, string>; members?: Record<string, string | null>; users?: Record<string, string>;
}

export interface CalEvent {
  id: string; instance_id: string; series_id: string | null; occurrence: string | null; is_recurring: boolean; is_exception: boolean; version?: string;
  /** An entry of a restricted case that is not opened: its time, staff and room. `open_with` is there for somebody on it who may open it. */
  restricted?: boolean; open_with?: About; sensitive_tags?: string[] | null;
  access: 'details' | 'busy'; can_edit: boolean; locked?: boolean; calendar_id: string; calendar_color?: string | null;
  kind: EventKind; title: string; description?: string | null; status: string; color?: string | null;
  start_at: string; end_at: string; all_day: boolean; start_date?: string | null; end_date?: string | null; time_zone?: string | null; end_time_zone?: string | null;
  rrule?: string | null; exdates?: string[] | null; original_start?: string | null;
  staff_id?: string | null; organizer_id?: string | null; attendees?: Attendee[] | null; guest_permissions?: { modify?: boolean; invite?: boolean; see_guests?: boolean } | null;
  member_id?: string | null; member_ids?: string[] | null; episode_id?: string | null; program_id?: string | null; authorization_id?: string | null; eligibility_service_type?: string | null;
  appointment_type_id?: string | null; service_code?: string | null; place_of_service?: string | null;
  location_type?: string | null; site_id?: string | null; room_id?: string | null; resource_ids?: string[] | null; address?: string | null; home_address?: string | null; home_phone?: string | null; location_notes?: string | null;
  telehealth_url?: string | null; telehealth_room?: string | null; conference?: Record<string, unknown> | null;
  visibility?: 'default' | 'public' | 'private' | null; show_as?: 'busy' | 'free' | null; reminders?: Reminder[] | null; use_default_reminders?: boolean | null;
  attachments?: Array<{ name?: string; url?: string; document_id?: string }> | null; tags?: string[] | null;
  is_group?: boolean | null; capacity?: number | null; roster?: RosterEntry[] | null; is_class?: boolean | null; group_service?: string | null; class_topic?: string | null;
  checked_in_at?: string | null; checked_in_by?: string | null; started_at?: string | null; completed_at?: string | null; note_id?: string | null;
  cancel_reason?: string | null; cancel_note?: string | null; cancelled_by?: string | null; cancelled_by_party?: string | null; agency_status?: string | null; roll_call_at?: string | null; cancelled_at?: string | null; late_cancel?: boolean | null; no_show_reason?: string | null;
  rescheduled_from_id?: string | null; rescheduled_to_id?: string | null; reschedule_reason?: string | null; rescheduled_by?: string | null;
  confirmation_status?: string | null; confirmed_at?: string | null; confirmed_via?: string | null; confirm_token?: string | null;
  approval_status?: string | null; approved_by?: string | null; time_off_type?: string | null; auto_decline?: boolean | null; out_of_office_message?: string | null;
  interpreter_needed?: boolean | null; language?: string | null; transportation_needed?: boolean | null; travel_minutes_before?: number | null; travel_minutes_after?: number | null;
  conflict_override_reason?: string | null; booking_page_id?: string | null; booked_online?: boolean | null; booking_answers?: Record<string, unknown> | null;
  external_source?: string | null; skip_holidays?: boolean | null; created_at?: string; created_by?: string | null; deleted_at?: string | null; days_since?: number;
  /** Set when the calendar is filtered by reminder status. */
  reminder_state?: 'not_sent' | 'waiting' | 'confirmed' | 'declined' | 'failed';
  _labels?: EventLabels;
  /** Set on the screen only: an entry that is waiting for the server to answer. */
  _pending?: boolean;
  // Tasks and holidays share the grid.
  task_id?: string; done?: boolean; workflow_step?: boolean; priority?: string | null; holiday_id?: string; closed?: boolean;
  [custom: string]: unknown;
}

export interface CalendarInfo {
  id: string; name: string; type: 'personal' | 'team' | 'resource' | 'holiday' | 'external'; color: string | null; description: string | null; time_zone: string | null;
  staff_id: string | null; resource_id: string | null; program_id: string | null; site_id: string | null; team_id: string | null;
  level: Level; is_mine: boolean; default_reminders: Reminder[]; default_all_day_reminders: Reminder[];
  external_url: string | null; external_synced_at: string | null; external_error: string | null;
  agency_access?: 'none' | 'free_busy' | 'details' | 'edit'; shares?: Array<{ user_id?: string; team_id?: string; level: Level }>; feed_url?: string | null; feed_include_details?: boolean;
}
export interface AppointmentType {
  id: string; name: string; color: string | null; description: string | null; default_duration: number; modalities: string[] | null; default_location_type: string | null;
  service_code: string | null; place_of_service: string | null; buffer_before: number | null; buffer_after: number | null; telehealth_allowed: boolean | null; group_allowed: boolean | null;
  capacity: number | null; requires_authorization: boolean | null; intake_form: string | null; min_notice_minutes: number | null; max_advance_days: number | null; slot_increment: number | null;
  allowed_staff: string[] | null; allowed_programs: string[] | null; allowed_sites: string[] | null; allowed_rooms: string[] | null; online_bookable: boolean | null; default_reminders: Reminder[] | null; note_type: string | null;
}
export interface Resource { id: string; name: string; type: string; site_id: string | null; capacity: number | null; features: string[] | null; color: string | null; allow_double_booking: boolean | null }
export interface StaffInfo { id: string; name: string; image: string | null; title: string | null; credentials: string | null; team_id: string | null; languages: string[] | null; specialties?: string[] | null; populations?: string[] | null; calendar_id: string | null; color: string | null }

export interface ScheduleSet { name: string; staff_ids: string[]; resource_ids: string[] }
export interface SavedFilters {
  other_calendars?: string[]; staff_columns?: string[]; room_columns?: string[]; schedule_sets?: ScheduleSet[]; show_tasks?: boolean; show_expirations?: boolean; show_holidays?: boolean;
  statuses?: string[]; type_ids?: string[]; kinds?: string[]; program_ids?: string[]; team_ids?: string[]; staff_ids?: string[]; calendar_colors?: Record<string, string>;
  zoom?: number; rail_open?: boolean; tz_prompt_dismissed?: string; booked_only?: boolean; reminders?: string[]; open_slots?: boolean; hidden_calendars?: string[];
}
export interface CalSettings {
  default_view: ViewKey; custom_view: { unit: 'days' | 'weeks'; count: number }; week_start: 0 | 1 | 6; time_format: '12h' | '24h'; default_duration: number; default_reminders: Reminder[];
  time_zone: string | null; secondary_time_zone: string | null; show_weekends: boolean; show_declined: boolean; show_week_numbers: boolean; side_by_side_day?: boolean; density: 15 | 30 | 60;
  selected_calendars: string[] | null; site_filter: string[]; keyboard_shortcuts: boolean; daily_agenda_email: boolean; daily_agenda_time: string; saved_filters: SavedFilters;
}
export interface AgencyStatus { key: string; label: string; color: string | null; base: string; active: boolean }
export interface AgencySchedulingSettings {
  participation_evidence_required?: boolean; missed_alert_count?: number | null; missed_alert_days?: number | null; no_show_fee?: number | null; late_cancel_fee?: number | null;
  agency_statuses?: AgencyStatus[]; status_rules?: Record<string, string[]>; status_labels?: Array<{ value: string; label: string; color?: string | null }>;
  week_start?: 0 | 1 | 6; type_color_style?: 'fill' | 'outline'; offer_expires_hours?: number | null; feed_refresh_minutes?: number; sync_minutes?: number; feedback_after_visit?: boolean; check_in_details?: boolean; search_scope?: 'own' | 'team' | 'agency'; contact_from?: string; contact_to?: string;
  map_links?: boolean; late_cancel_hours: number; time_off_needs_approval: boolean; follow_up_task_on_no_show: boolean; follow_up_task_on_late_cancel: boolean; missing_note_days: number; locked_statuses?: string[]; room_double_booking?: 'block' | 'warn'; credential_rule?: 'off' | 'warn' | 'block'; note_without_appointment?: boolean;
  notify_member: { created: boolean; changed: boolean; cancelled: boolean }; member_reminders: Reminder[];
  not_confirmed: string[];
  outside_detail?: { allowed: boolean; agreement: string | null; by: string | null; at: string | null };
}
type Crud = { view: boolean; create: boolean; edit: boolean; delete: boolean };
export interface Bootstrap {
  me: { id: string; name: string; calendar_id: string; is_scheduler: boolean; can_override_conflicts: boolean; can_manage_others?: boolean };
  time_zone: string; settings: CalSettings; agency_settings: AgencySchedulingSettings; /** Video visits: how long before the start "Join" is offered. */ join_minutes?: number;
  calendars: CalendarInfo[]; appointment_types: AppointmentType[]; resources: Resource[]; staff: StaffInfo[]; sites: Array<{ id: string; name: string }>;
  permissions: Record<'calendar_event' | 'calendar' | 'appointment_type' | 'schedule_resource' | 'staff_availability' | 'agency_holiday' | 'waitlist_entry' | 'booking_page' | 'recall', Crud>;
  status_actions: string[]; status_from?: Record<string, string[]>; sync_providers: Array<{ provider: string; name: string; available: boolean }>;
}

export interface Holiday { id: string; holiday_id: string; kind: 'holiday'; title: string; all_day: true; start_date: string; end_date: string; closed: boolean; site_id: string | null }
export interface WorkingBlock { start: string; end: string; location?: string | null; site_id?: string | null }
export interface EventsResult {
  events: CalEvent[]; holidays?: Holiday[]; tasks?: CalEvent[]; working_hours?: Record<string, WorkingBlock[] | null>;
  skipped_holidays?: Array<{ series_id: string; date: string; holiday: string }>; range: { from: string; to: string };
}
export interface Warning { code: string; message: string; subject_id?: string; subject_name?: string; event_id?: string; occurrence?: string; /** The agency's rule refuses this; no reason overrides it. */ blocking?: boolean; /** Only a question (an unusually long visit): yes needs no reason and no right to override. */ ask?: boolean }
export interface ActionResult {
  event: CalEvent | null; related?: CalEvent[]; warnings?: Warning[]; undo_id: string | null; deleted?: boolean;
  missed_alert?: { missed: number; days: number; task_id: string }; missed_fee?: { amount: number }; missing_evidence?: string[]; required?: boolean;
  waitlist_suggestions?: WaitlistMatch[]; follow_up_task_id?: string | null; affected?: CalEvent[]; skipped_holidays?: Array<{ date: string; holiday: string }>; waitlisted?: string[]; ends_with_authorization?: string; promoted?: string[];
}
export interface SeriesException { occurrence: string; original_start: string | null; kind: 'removed' | 'cancelled' | 'moved' | 'changed'; id: string | null; start_at: string | null }
export interface SeriesInfo { id: string; rrule: string; description: string; start_at: string; end_at: string; exdates: string[] | null; version: string; exceptions?: SeriesException[] }
export interface WaitlistMatch {
  id: string; score: number; reasons: string[];
  entry: { id: string; member_id: string; member_name: string | null; appointment_type_id: string | null; urgency: string | null; status: string; preferred_days: string[] | null; time_from: string | null; time_to: string | null; created_at: string; last_contact_at: string | null; days_waiting: number };
}
export interface HoursBlock { start: string; end: string; location?: string | null; site_id?: string | null; appointment_type_ids?: string[]; program_ids?: string[]; modalities?: string[]; payer_ids?: string[] }
export type WeekHours = Partial<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', HoursBlock[]>>;
export interface AvailabilitySchedule { id: string; name: string; staff_id: string | null; time_zone: string | null; effective_from: string | null; effective_to: string | null; hours: WeekHours; max_per_day: number | null; max_per_week: number | null; notes?: string | null }
export interface AvailabilityResult {
  staff_id: string; schedules: AvailabilitySchedule[]; overrides: Array<{ id: string; staff_id: string; date: string; blocks: HoursBlock[]; reason: string | null }>;
  templates?: Array<{ id: string; name: string; time_zone: string | null; hours: WeekHours; max_per_day: number | null; max_per_week: number | null }>;
}

/** What a new or edited entry looks like while it is still on the screen. */
export interface Draft {
  id?: string; instance_id?: string; occurrence?: string | null; version?: string; is_recurring?: boolean;
  kind: 'appointment' | 'event' | 'out_of_office' | 'focus_time' | 'blocked' | 'task';
  title?: string; calendar_id?: string; staff_id?: string | null; start_at: string; end_at: string; all_day?: boolean; start_date?: string; end_date?: string;
  [field: string]: unknown;
}
