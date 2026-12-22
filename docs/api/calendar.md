# Calendar and scheduling API

For the web and mobile engineers. Everything a calendar screen needs is here; you should not need to read the server code.

- Signed-in routes: `/api/calendar/*`. Send the session cookie and the `x-agency-id` header like every other route.
- Routes that need no sign-in (booking pages, a member's appointment link, waitlist offers, calendar feeds): `/api/public/*`.
- Record types also have the standard record API (`/api/o/<object>/...`: list, form, history, import/export, saved views). Use it for Setup screens (appointment types, rooms, holidays, booking pages, waitlist list, recall list). Use `/api/calendar/*` for anything on the calendar itself: it applies sharing, privacy, repeat rules, conflict checks and undo, which the generic record API does not.
- Errors: `{ code, message, fields? }`. Show `message` as written. Scheduling warnings come back as **409** `schedule_conflict` (see [Conflicts](#conflicts)). A stale save is **409** `conflict`.
- Times are ISO 8601 UTC instants (`2027-03-15T16:00:00.000Z`). Dates are `YYYY-MM-DD`. Time zones are IANA names.

Code: `api/src/routes/calendar.ts`, `api/src/modules/scheduling/`, record types in `api/src/objects/scheduling.ts`. Tests: `api/test/scheduling/`.

## 1. Words used here

| Word | Meaning |
|---|---|
| Calendar | A container of entries. Types: `personal` (one per person, made automatically), `team`, `resource`, `holiday`, `external` (subscribed iCal address). |
| Entry / event | One row on a calendar. `kind`: `appointment`, `event` (meeting), `out_of_office`, `focus_time`, `blocked`. |
| Series | A repeating entry. Stored once with an `rrule`; the server expands it. |
| Occurrence | One date of a series, named by its key: its **original local start** as `YYYYMMDDTHHMMSS` (for example `20270315T090000`). |
| Exception | An occurrence that was changed on its own. It has its own stored row with `series_id` and `original_start`. |
| Level | What you may do on a calendar: `free_busy`, `details`, `edit`, `manage`. |

## 2. The event object

Returned by every route that returns events. A viewer who may only see free/busy gets the **busy shape**.

### Full shape (`access: "details"`)

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | The stored row. For a generated occurrence this is the **series** id. |
| `instance_id` | string | Unique per thing drawn on the grid. `"<id>_<occurrence>"` for a generated occurrence, otherwise `id`. Use as the React key and in URLs: every `:id` route accepts it. |
| `series_id` | uuid or null | The series this belongs to (its own id for a generated occurrence, the parent for an exception). |
| `occurrence` | string or null | Occurrence key, for generated occurrences only. |
| `is_recurring`, `is_exception` | boolean | |
| `version` | string | Send back as `version` when saving; a mismatch gives 409. |
| `access` | `"details"` | |
| `can_edit` | boolean | |
| `calendar_id`, `calendar_color` | | |
| `kind`, `title`, `description` (HTML), `status`, `color` | | `color` falls back to the appointment type's colour. |
| `start_at`, `end_at` | instant | For an occurrence: that occurrence's times. `end_at` is exclusive. |
| `all_day`, `start_date`, `end_date` | | `end_date` is the last day, inclusive. |
| `time_zone`, `end_time_zone` | | |
| `rrule`, `exdates` | | On series (and generated occurrences). RFC 5545 rule without the `RRULE:` prefix. |
| `original_start` | instant | On exceptions. |
| `staff_id`, `organizer_id` | user id | |
| `attendees` | array | `{ type: "staff"|"member"|"guest", user_id?, member_id?, email?, name?, optional, role?, rsvp: "yes"|"no"|"maybe"|null, rsvp_note?, proposed_start?, proposed_end?, responded_at? }` |
| `guest_permissions` | `{ modify, invite, see_guests }` | |
| `member_id`, `member_ids`, `episode_id`, `program_id`, `authorization_id`, `appointment_type_id`, `service_code`, `place_of_service` | | `member_ids` are the other members of a couple or family session. |
| `location_type` | `site`, `telehealth`, `phone`, `member_home`, `community`, `address` | |
| `site_id`, `room_id`, `resource_ids`, `address`, `location_notes`, `telehealth_url`, `telehealth_room`, `conference` | | `telehealth_room` is a unique key made for video visits without a link; the telehealth module turns it into a join link. |
| `visibility` | `default`, `public`, `private` | |
| `show_as` | `busy`, `free` | |
| `reminders` | `[{ minutes, channel: "in_app"|"email"|"sms", audience?: "staff"|"member" }]` | Empty with `use_default_reminders: true` means the calendar's and appointment type's defaults apply. |
| `attachments`, `tags` | | |
| `is_group`, `capacity`, `roster` | | Roster: `[{ member_id, status: "enrolled"|"waitlisted"|"removed", attendance, attendance_note?, note_id?, added_at }]` |
| `checked_in_at`, `checked_in_by`, `started_at`, `completed_at`, `note_id` | | |
| `cancel_reason`, `cancel_note`, `cancelled_by`, `cancelled_at`, `late_cancel`, `no_show_reason` | | |
| `rescheduled_from_id`, `rescheduled_to_id`, `reschedule_reason`, `rescheduled_by` | | |
| `confirmation_status`, `confirmation_requested_at`, `confirmed_at`, `confirmed_via` | | |
| `confirm_token` | string | Only when `can_edit`. The member's link is `<web>/appointment/<confirm_token>`. |
| `approval_status`, `approved_by`, `time_off_type`, `auto_decline`, `out_of_office_message` | | For `out_of_office`. |
| `interpreter_needed`, `language`, `transportation_needed`, `travel_minutes_before`, `travel_minutes_after` | | Travel minutes count as busy time. |
| `conflict_override_reason`, `conflict_override_by` | | |
| `booking_page_id`, `booked_online`, `booking_answers`, `lead_id` | | |
| `external_source`, `external_id` | | `google`, `microsoft` or `ical` for entries that came from outside. |
| `_labels` | object | Names for ids: `staff_id`, `organizer_id`, `member_id`, `appointment_type_id`, `site_id`, `room_id`, `program_id`, `calendar_id`, plus maps `resources`, `members`, `users`. Member names are `null` for viewers without permission to see members. |

Plus any custom fields the agency added to the Calendar entry record type.

### Busy shape (`access: "busy"`)

`{ id, instance_id, series_id, occurrence, is_recurring, is_exception, calendar_id, start_at, end_at, all_day, start_date, end_date, time_zone, show_as, staff_id, kind: "busy"|"out_of_office", title: "Busy"|"Out of office", status: "scheduled"|"cancelled", access: "busy", can_edit: false, _labels: { staff_id } }`

### Status values (`appointment_status`, locked list)

`requested` (online booking waiting for approval), `scheduled`, `confirmed`, `checked_in`, `in_session`, `completed`, `no_show`, `cancelled_by_member`, `cancelled_by_agency`, `rescheduled`. Labels and colours come from `/api/meta` picklists. Reasons are agency-editable lists: `appointment_cancel_reason`, `appointment_no_show_reason`, `appointment_reschedule_reason`, `schedule_override_reason`.

## 3. Who sees what

- You always see and manage your own personal calendar.
- Other calendars: the highest of (a) a share that names you or your team, (b) the calendar's "everyone at the agency can" setting (`agency_access`, default `details`), which applies only if your role can view calendar entries.
- `private` events show as **Busy** to everyone except the organizer, the staff member, guests, and people with `edit` or `manage` on the calendar.
- Schedulers (role reaches all records and can edit calendar entries; `me.is_scheduler`) can book and change `appointment`, `out_of_office` and `blocked` entries on anyone's calendar. Private entries stay Busy to them.
- A guest can always see an event they are invited to and can answer it.
- Search never matches the text of an event you only see as Busy.

## 4. Start-up

### `GET /api/calendar/bootstrap`

One call when the calendar opens.

```jsonc
{
  "me": { "id", "name", "calendar_id", "is_scheduler", "can_override_conflicts" },
  "time_zone": "America/Los_Angeles",            // agency time zone
  "settings": { /* per-person settings, section 12 */ },
  "agency_settings": { /* section 12 */ },
  "calendars": [{ "id", "name", "type", "color", "description", "time_zone", "staff_id", "resource_id", "program_id", "site_id", "team_id",
                  "level", "is_mine", "default_reminders", "default_all_day_reminders", "external_url", "external_synced_at", "external_error",
                  // only when level is "manage":
                  "agency_access", "shares": [{ "user_id" | "team_id", "level" }], "feed_url", "feed_include_details" }],
  "appointment_types": [{ "id", "name", "color", "description", "default_duration", "modalities", "default_location_type", "service_code", "place_of_service",
                          "buffer_before", "buffer_after", "telehealth_allowed", "group_allowed", "capacity", "requires_authorization", "intake_form",
                          "min_notice_minutes", "max_advance_days", "slot_increment", "allowed_staff", "allowed_programs", "allowed_sites", "allowed_rooms",
                          "online_bookable", "default_reminders", "note_type" }],
  "resources": [{ "id", "name", "type", "site_id", "capacity", "features", "color", "allow_double_booking" }],
  "staff": [{ "id", "name", "image", "title", "credentials", "team_id", "languages", "calendar_id", "color" }],
  "sites": [{ "id", "name" }],
  "permissions": { "calendar_event": { "view", "create", "edit", "delete" }, "calendar": {…}, "appointment_type": {…}, "schedule_resource": {…},
                   "staff_availability": {…}, "agency_holiday": {…}, "waitlist_entry": {…}, "booking_page": {…}, "recall": {…} },
  "status_actions": ["approve", "confirm", "check_in", "start", "complete", "no_show", "reopen"],
  "sync_providers": [{ "provider": "google", "name": "Google Calendar", "available": false }, …]
}
```

## 5. Reading events

### `GET /api/calendar/events`

Events for many calendars at once, with repeating entries already expanded.

| Query | |
|---|---|
| `from`, `to` | Required instants. Up to 400 days. |
| `calendar_ids` | Comma list. Omit for every calendar you can see. |
| `staff_ids` | Only entries that involve these people (staff, guest, or on their personal calendar). Use for provider columns. |
| `resource_ids` | Only entries that use these rooms or resources. Use for room columns. |
| `member_ids` | Only entries for these members. |
| `site_ids`, `statuses`, `kinds`, `appointment_type_ids` | Comma lists. |
| `include` | Comma list of `holidays` (default), `tasks`, `working_hours` (needs `staff_ids`). |
| `hide_declined` | `true` leaves out events you declined. |

```jsonc
{
  "events": [ /* event objects, ordered by start */ ],
  "holidays": [{ "id", "holiday_id", "kind": "holiday", "title", "all_day": true, "start_date", "end_date", "closed", "site_id" }],
  "tasks": [{ "id": "task_<uuid>", "task_id", "kind": "task", "title", "status", "priority", "all_day", "start_date", "start_at", "end_at", "staff_id", "member_id", "done" }],
  "working_hours": { "<user id>": [{ "start", "end", "location", "site_id" }] | null },   // null = no working hours set
  "skipped_holidays": [{ "series_id", "date", "holiday" }],   // occurrences left out because the series skips holidays
  "range": { "from", "to" }
}
```

Tasks are read from the task record type (due date, due time); change them through `/api/o/task`.

### `GET /api/calendar/events/:id`

`:id` is an `id` or an `instance_id`. Returns `{ event, series }`. `series` is null for a one-off, otherwise `{ id, rrule, description, start_at, end_at, exdates, version }` where `description` is plain language ("Every 2 weeks on Monday and Wednesday, 10 times").

### `GET /api/calendar/agenda?date=YYYY-MM-DD&days=1&staff_ids=&calendar_ids=&format=csv`

Day-by-day list (default: your own day). `{ time_zone, days: [{ date, events, tasks, holidays }] }`. `days` up to 62 (use for the Schedule view and infinite scroll). `format=csv` downloads a day sheet (needs the export permission).

### `GET /api/calendar/search`

`q` (title, description, address, staff, site, appointment type, and member name or number if you may see members), `member_id`, `staff_id`, `appointment_type_id`, `status`, `kind` (comma lists), `site_id`, `from`, `to` (default one year each way), `limit` (default 100, max 500). Returns `{ total, events }`: upcoming first in order, then past going backwards.

### `GET /api/calendar/members/:memberId/appointments`

`{ next, previous, upcoming: [], past: [], counts: { completed, no_show, cancelled, late_cancel } }`. `next` and `previous` skip cancelled ones.

### Other lists

- `GET /api/calendar/requests` → `{ booking_requests: [], time_off: [] }` waiting for a decision.
- `GET /api/calendar/missing-notes?staff_id=me|all|<id>` → `{ after_days, not_confirmed, events: [… + days_since] }`: completed appointments with no signed note.
- `GET /api/calendar/trash` → `{ events: [… + deleted_at, can_purge] }` (last 30 days; older entries are removed by a job, appointments and entries with a member never). `POST /api/calendar/trash/:id/restore`. The action `delete_calendar_entry_forever` removes one for good.
- `GET /api/calendar/events/:id/messages` → `{ messages: [{ channel, kind, status, subject, send_after, created_at, sent_at, error, to_member }], reminders: [{ occurrence, reminder, recipient, outcome, created_at }] }` for the delivery status panel.
- `GET /api/calendar/events/:id/ics` → the event as a calendar file.
- History of one entry: `GET /api/o/calendar_event/:id/history` (standard record API).

## 6. Creating and changing

Every route in this section returns an **action result**:

```jsonc
{
  "event": { /* the event, or null after a delete */ },
  "related": [ /* other entries the action touched, e.g. the first half of a split series */ ],
  "warnings": [ /* warnings that were overridden with a reason */ ],
  "undo_id": "uuid or null"
  // plus extras named per route
}
```

Shared options (send only what applies):

| Option | |
|---|---|
| `scope` | For a repeating entry: `this`, `following`, `all`. Default: `this` when an occurrence is named, otherwise `all`. |
| `occurrence` | The occurrence key. Not needed when the URL uses an `instance_id`. |
| `version` | The event's `version`. |
| `override_reason` | Reason for saving despite warnings. |
| `notify` | `true` emails guests (with a calendar file) and messages the member if the agency switched that on. In-app notifications to the staff involved are always sent. |
| `notify_note` | Text added to the guest email. |

### `POST /api/calendar/events` → 201

```jsonc
{ "event": { /* fields */ }, "override_reason": null, "notify": false, "skip_occurrences": ["20270319T090000"], "check_conflicts": true }
```

Fields you can set: everything in the full shape that is not server-set. Useful defaults:

- No `calendar_id`: the entry goes on the personal calendar of `staff_id` (or yours).
- `appointment_type_id` fills `end_at` (from the usual length), `service_code`, `place_of_service`, `location_type`.
- No `title`: the appointment type's name.
- All-day: send `all_day: true` with `start_date` and `end_date` (inclusive).
- Repeating: send `rrule`. `cap_to_authorization: true` ends the series on the authorization's last day. `skip_holidays: true` leaves out closed holidays; the result lists them in `skipped_holidays`.
- `kind: "out_of_office"` gets `approval_status: "pending"` when the agency requires approval; the result has `affected` (appointments in the way).

### `PATCH /api/calendar/events/:id`

```jsonc
{ "changes": { /* fields to change */ }, "scope": "this", "occurrence": "20270315T090000", "version": "…", "override_reason": null, "notify": false }
```

How the three scopes behave:

| Scope | What happens |
|---|---|
| `this` | The occurrence gets its own row (an exception). The series is untouched. The repeat rule cannot be changed here. |
| `following` | The series is split. The first part ends just before the occurrence; a new series starts at it with the change. `event` is the new series; the first part is in `related`. |
| `all` | The series itself changes. If `changes` has new times and an occurrence is named, the whole series moves by the same amount (a Monday 9:00 occurrence dragged to Tuesday 10:00 moves every occurrence one day and one hour). Removed dates and exceptions follow when they still line up, otherwise they are dropped. |

### `POST /api/calendar/events/:id/move`

For drag, resize and dropping on another column. Body: any of `start_at`, `end_at`, `all_day`, `start_date`, `end_date`, `staff_id`, `room_id`, `calendar_id`, plus the shared options. Dropping on another person also moves the entry to that person's calendar when it sat on a personal one. Show a toast with Undo using `undo_id`.

### `DELETE /api/calendar/events/:id?scope=&occurrence=&notify=true`

Result has `deleted: true`. `scope=this` removes one date, `following` ends the series there, `all` removes it. Deleted entries go to the trash for 30 days.

### `POST /api/calendar/events/:id/duplicate` → 201

`{ start_at?, end_at?, calendar_id?, keep_series?, occurrence? }`. Use `calendar_id` for "copy to calendar".

### `POST /api/calendar/undo`

`{ undo_id }` → `{ summary, event_ids, events }`. Puts back everything the action changed (also a split series or a bulk reassignment). Only the person who did it, once, within 24 hours.

### `POST /api/calendar/events/:id/status`

`{ action, occurrence?, reason?, note?, version? }`

| `action` | From | To | Also |
|---|---|---|---|
| `approve` | requested | scheduled | For online booking requests. |
| `confirm` | requested, scheduled | confirmed | |
| `check_in` | scheduled, confirmed | checked_in | Sets `checked_in_at`; notifies the staff member in app. |
| `start` | scheduled, confirmed, checked_in | in_session | Sets `started_at`. |
| `complete` | scheduled, confirmed, checked_in, in_session | completed | Sets `completed_at`. |
| `no_show` | scheduled, confirmed | no_show | `reason` from `appointment_no_show_reason`. Result may have `follow_up_task_id`. |
| `reopen` | any closed or in-progress status | scheduled | Clears the timestamps. |

On a series, name the occurrence; it becomes an exception.

### `POST /api/calendar/events/:id/cancel`

`{ reason (required, from appointment_cancel_reason), note?, cancelled_by: "member"|"staff"|"agency", scope?, occurrence?, notify?, version? }`. Result may have `waitlist_suggestions` (see section 10) and `follow_up_task_id`. `late_cancel` is set when a member cancels inside the agency's late-cancel window.

### `POST /api/calendar/events/:id/reschedule`

`{ start_at, end_at?, staff_id?, room_id?, calendar_id?, reason?, rescheduled_by?: "member"|"staff"|"agency", occurrence?, notify?, override_reason?, version? }`

Keeps history: the old appointment becomes `rescheduled` and points to the new one (`rescheduled_to_id`); `event` is the new appointment (`rescheduled_from_id`), the old one is in `related`. Not allowed once checked in. Use this when the reason matters; use `move` for a plain drag.

### `POST /api/calendar/events/:id/note`

`{ occurrence?, member_id? }` → `{ note, created, event }` (201 when created). The appointment must be `completed`. Creates a draft note prefilled with member, episode, program, date of service, start and end time, minutes, procedure code, site, place of service and authorization, and links it (`note_id`). Calling again returns the same note. For a group, pass `member_id` for each attendee's note.

### `POST /api/calendar/events/:id/rsvp`

`{ response: "yes"|"no"|"maybe", note?, proposed_start?, proposed_end?, occurrence?, scope?: "this"|"all" }`. Only guests. The organizer is notified.

### `POST /api/calendar/events/:id/accept-proposal`

`{ user_id, override_reason?, notify? }`. Moves the event to the time that guest proposed.

### `POST /api/calendar/events/:id/roster` (group sessions)

`{ add?: [member ids], remove?: [member ids], attendance?: [{ member_id, attendance, note? }], occurrence?, scope?: "this"|"all" }`

Past capacity, new members are waitlisted; a freed place goes to whoever has waited longest. Extras: `waitlisted`, `promoted`. Attendance values come from the `group_attendance` list and always apply to one session.

### `POST /api/calendar/events/:id/time-off-decision`

`{ approve: boolean, note? }`. The person's supervisor or a scheduler. Result has `affected` when approved.

### `POST /api/calendar/events/:id/request-confirmation`

`{ channel?: "sms"|"email" }` → `{ queued: true, channel, send_after }` or `{ queued: false, reason: "no_permission"|"no_contact_details"|"safety_hold"|"quiet_hours"|"member_not_found" }`.

### `POST /api/calendar/bulk-reassign`

When someone is out. `{ from_staff_id, from, to, to_staff_id?, action: "preview"|"reassign"|"cancel", instance_ids?, reason?, override_reason?, notify? }` (up to three months).

`{ results: [{ instance_id, event, outcome: "ready"|"has_warnings"|"reassigned"|"cancelled"|"skipped_warnings"|"not_allowed"|"failed", warnings, message? }], summary: { total, ready, has_warnings, reassigned, cancelled, skipped, failed }, undo_id }`

Call `preview` first, show the warnings, then `reassign` (with `override_reason` to include the ones with warnings).

## 7. Conflicts

Any create, change, move or reschedule checks the new time. If there are warnings and no `override_reason`, nothing is saved and the answer is:

```jsonc
// HTTP 409
{ "code": "schedule_conflict", "message": "Ana Ortiz already has \"Intake\" at this time.", "can_override": true,
  "warnings": [{ "code", "message", "subject_id"?, "subject_name"?, "event_id"?, "occurrence"? }] }
```

Show the messages. To go ahead, ask for a reason (list: `schedule_override_reason`) and send the same request again with `override_reason`. The reason is stored on the entry and in the audit trail.

| `code` | |
|---|---|
| `staff_double_booked`, `room_double_booked`, `member_double_booked` | |
| `outside_working_hours`, `time_off`, `holiday` | |
| `buffer` | Too close to another appointment for the appointment type's buffer. |
| `daily_limit`, `weekly_limit` | The person's cap on appointments. |
| `authorization` | Not approved, date outside it, no units left, or the type needs one and none is linked. |
| `type_not_allowed` | The person is not set up for this appointment type. |

For a series, the next 60 occurrences (one year) are checked and each warning carries its `occurrence`. Either override all with a reason, or resend with those keys in `skip_occurrences`.

Entries marked `show_as: "free"`, cancelled ones and time off still waiting for approval never conflict. Only `appointment` and `event` kinds are checked.

`POST /api/calendar/conflicts` checks without saving: `{ event: { fields }, id?, occurrence? }` → `{ warnings, can_override, occurrences_checked }`. Use it for the live warning in the editor.

## 8. Availability questions

### `POST /api/calendar/free-busy`

`{ from, to, staff_ids: [], resource_ids: [] }` (up to 62 days) → `{ staff: { "<id>": { busy: [{start,end}], out_of_office: [{start,end}], working_hours: [{start,end}] | null } }, resources: { "<id>": { busy: [] } } }`. Times only; never what the events are.

### `POST /api/calendar/find-time`

```jsonc
{ "from", "to",                      // up to 124 days
  "duration_minutes": 60,
  "required_staff_ids": [], "optional_staff_ids": [],
  "resource_ids": [],                // any ONE of these must be free…
  "room": { "site_id", "min_capacity", "features": [] },   // …or any room that fits this
  "appointment_type_id", "program_id", "site_id", "modality",
  "weekdays": ["mon","wed"], "time_from": "09:00", "time_to": "12:00",
  "step_minutes": 15, "limit": 10, "ignore_event_id", "ignore_working_hours": false, "spread": true }
```

→ `{ suggestions: [{ start_at, end_at, room_id, optional_free: [], optional_busy: [] }], rooms: { "<id>": "Room A" } }`

Everyone required must be free and inside their working hours; closed holidays are left out; the appointment type's buffers are kept. With `spread` (default) at most three suggestions per day.

### `GET /api/calendar/next-available`

`appointment_type_id`, `staff_ids`, `site_id`, `modality`, `language`, `weekdays`, `time_from`, `time_to`, `from`, `days` (default 30), `duration_minutes`, `per_staff` (default 5) → `{ duration_minutes, staff: [{ staff_id, staff_name, slots: [{ start_at, end_at }] }] }`, soonest first.

### `POST /api/calendar/recurrence/preview`

`{ rrule, start_at, time_zone, count: 10 }` → `{ description, occurrences: [{ occurrence, start_at }], ends }`. Use it under the repeat picker.

Rules the server understands: `FREQ` daily, weekly, monthly, yearly; `INTERVAL`; `COUNT` or `UNTIL`; `BYDAY` (also `2TU`, `-1FR`, `5FR`); `BYMONTHDAY` (negative counts from the end); `BYMONTH`; `BYSETPOS`; `WKST`. Presets: daily `FREQ=DAILY`; weekly on this weekday `FREQ=WEEKLY;BYDAY=MO`; every weekday `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`; monthly on this date `FREQ=MONTHLY`; monthly on the nth weekday `FREQ=MONTHLY;BYDAY=3MO`; last weekday `FREQ=MONTHLY;BYDAY=-1FR`; annually `FREQ=YEARLY`.

## 9. Calendars, sharing, files and feeds

| Route | |
|---|---|
| `GET /api/calendar/calendars` | `{ calendars }` with `level`. |
| `POST /api/calendar/calendars` | `{ name, type: "team"|"resource"|"holiday"|"external", color?, description?, time_zone?, resource_id?, program_id?, site_id?, team_id?, agency_access?, shares?, default_reminders?, external_url? }`. `external` needs `external_url` (https or webcal) and is read at once. |
| `PATCH /api/calendar/calendars/:id` | Needs `manage`. Any of the create fields plus `default_all_day_reminders`, `feed_include_details`, `status`, `position`. Sharing: `agency_access` (`none`, `free_busy`, `details`, `edit`) and `shares: [{ user_id | team_id, level }]` with levels `free_busy`, `details`, `edit`, `manage`. |
| `DELETE /api/calendar/calendars/:id?move_to=<calendar>` or `?delete_events=true` | Not for personal calendars. |
| `POST /api/calendar/calendars/:id/feed` | `{ action: "create"|"reset"|"remove" }` → `{ feed_url }`. The secret address to paste into Google, Outlook or Apple Calendar. `reset` cuts off the old address. |
| `POST /api/calendar/calendars/:id/import` | `{ ics: "<file text>", kind? }` → `{ created, updated, skipped, removed, problems: [] }`. Importing the same file again updates instead of doubling. CSV import: `/api/o/calendar_event/import`. |
| `POST /api/calendar/calendars/:id/refresh` | Re-reads a subscribed outside calendar now (it also refreshes every 30 minutes). |
| `GET /api/calendar/calendars/:id/export.ics` | Whole calendar as a file (needs the export permission). |

The feed (`GET /api/public/calendar/feed/<token>.ics`) carries only times and the appointment type or "Busy" unless `feed_include_details` is on. Member names never appear by default.

## 10. Working hours, waitlist, booking pages

### Working hours

`hours` is `{ mon: [{ start: "09:00", end: "12:00", location?, site_id?, appointment_type_ids?, program_ids?, modalities? }], tue: […], … }`. Several blocks per day are fine; they may not overlap. A block with `appointment_type_ids`, `program_ids` or `modalities` can only be booked for those.

| Route | |
|---|---|
| `GET /api/calendar/availability?staff_id=` | `{ staff_id, schedules: [{ id, name, time_zone, effective_from, effective_to, hours, max_per_day, max_per_week, … }], overrides: [{ id, date, blocks, reason }], templates: [] }`. Yours without permission; others need the working-hours permission. |
| `PUT /api/calendar/availability` | `{ id?, staff_id?, is_template?, name?, time_zone?, effective_from?, effective_to?, hours, max_per_day?, max_per_week?, notes? }`. When several schedules cover a date, the one that started most recently applies. |
| `DELETE /api/calendar/availability/:id` | |
| `PUT /api/calendar/availability/overrides` | `{ staff_id?, date, blocks: [], reason? }`. Replaces that day. Empty `blocks` means not working. |
| `DELETE /api/calendar/availability/overrides/:id` | |
| `POST /api/calendar/availability/apply-template` | `{ template_id, staff_ids, effective_from?, effective_to?, replace? }` |

Someone with no working hours set counts as always available for staff scheduling, and as **not bookable** on public booking pages.

### Waitlist

Entries are the `waitlist_entry` record type (`/api/o/waitlist_entry`).

- `GET /api/calendar/waitlist/matches?start=&end=&staff_id=&appointment_type_id=&site_id=&modality=&limit=` → `{ matches: [{ id, score, reasons: [], entry: { id, member_id, member_name, appointment_type_id, urgency, status, preferred_days, time_from, time_to, created_at, last_contact_at, days_waiting } }] }`, best first. The same list comes back as `waitlist_suggestions` after a cancel or reschedule.
- `POST /api/calendar/waitlist/offer` `{ entry_ids, slot: { start_at, end_at, staff_id, appointment_type_id?, calendar_id?, site_id?, location_type? }, channel? }` → `{ results: [{ waitlist_entry_id, offered, channel?, send_after?, reason? }] }`. Each member gets a link; the first to accept gets the appointment and the others are told it is taken.
- `POST /api/calendar/waitlist/:id/book` `{ event: { start_at, end_at, staff_id, … }, override_reason?, notify? }` → action result (201); marks the entry booked.

### Booking pages (staff side)

Pages are the `booking_page` record type. Fields: `name`, `slug`, `description`, `staff_ids`, `appointment_type_ids`, `program_id`, `mode` (`instant`, `request`), `assignment` (`one`, `round_robin_availability`, `round_robin_equal`, `collective`), `client_rule` (`anyone`, `new`, `existing`), `window_days`, `min_notice_minutes`, `max_per_day`, `buffer_before`, `buffer_after`, `slot_increment`, `custom_hours` (same shape as `hours`; empty uses each person's working hours), `time_zone`, `questions: [{ key, label, type: text|textarea|dropdown|checkbox|phone, required, options? }]`, `routing` (stored and returned as is), `confirmation_message`, `cancel_cutoff_hours`, `allow_reschedule`, `allow_cancel`, `show_staff_names`, `languages`, `branding`, `translations`, `location_type`, `site_id`, `calendar_id`, `active`.

- `GET /api/calendar/booking-pages` → `{ pages: [{ id, name, slug, mode, assignment, active, staff_ids, appointment_type_ids, url, api_path }] }`
- `POST /api/calendar/booking-pages/:id/link` `{ member_id?, appointment_type_id?, expires_in_days? }` → `{ token, url, expires_at }`. A single-use link; with `member_id` the booking is made for that member instead of creating a lead.
- `GET /api/calendar/booking-pages/:id/analytics?days=90` → `{ bookings, waiting_for_approval, cancelled, rescheduled, completed, no_show, popular_hours: [], popular_days: [] }`

## 11. Public routes (no sign-in)

Rate limited per address. They return only what the visitor needs.

### Booking page

- `GET /api/public/booking/:agencySlug/:pageSlug?link=` → `{ agency: { name, branding }, page: { title, description, mode, time_zone, questions, routing, languages, branding, translations, window_days, allow_reschedule, allow_cancel, cancel_cutoff_hours, location_type, staff: [names, only if the page shows them], personal_link }, appointment_types: [{ id, name, description, color, duration_minutes, modalities }] }`
- `GET /api/public/booking/:agencySlug/:pageSlug/slots?type=&from=YYYY-MM-DD&to=YYYY-MM-DD&link=` → `{ time_zone, duration_minutes, slots: [{ start, end }], days: ["YYYY-MM-DD"] }`. Up to two months per call. Show times in the visitor's own zone; `days` is for the month picker.
- `POST /api/public/booking/:agencySlug/:pageSlug/book` → 201

  ```jsonc
  { "appointment_type_id", "start", "first_name", "last_name", "email", "phone", "answers": { "q1": "…" }, "time_zone", "language", "link", "website": "" }
  ```

  `website` is a hidden field people leave empty. An email or a phone number is required. Answer: `{ status: "scheduled"|"requested", start, end, time_zone, appointment_type, confirmation_message, manage_token, manage_url, ics_url, intake_form }`. A time someone else just took gives 409 "That time was just taken."

  What it creates: a lead (source "Website form") and an appointment for the staff member. `request` pages create it as `requested` (it holds the time) until staff approve it.

### A member's own appointment link (`/appointment/<token>` in the web app)

- `GET /api/public/appointment/:token` → `{ agency: { name, phone, branding }, status, start, end, time_zone, location_type, confirmed, can_confirm, can_cancel, can_reschedule, late_cancel_hours }`
- `POST /api/public/appointment/:token/confirm`
- `POST /api/public/appointment/:token/cancel` `{ reason? }`
- `POST /api/public/appointment/:token/reschedule` `{ start }` (only bookings made on a booking page, same staff member)
- `GET /api/public/appointment/:token/slots?from=&to=` → open times for rescheduling
- `GET /api/public/appointment/:token/ics`

Each POST answers with the same shape as the GET. Reminder texts and emails carry this link.

### Waitlist offer (`/offer/<token>`)

- `GET /api/public/offer/:token` → `{ agency, start, end, time_zone, status: "offered"|"accepted"|"filled"|"expired" }`
- `POST /api/public/offer/:token/accept` → same shape. `filled` means someone else took it.

### Feed

`GET /api/public/calendar/feed/<token>.ics`

## 12. Settings

### Per person: `GET` / `PUT /api/calendar/settings`

`GET` → `{ settings, working_hours }`. `PUT` takes any subset and returns `{ settings }`.

| Setting | Values | Default |
|---|---|---|
| `default_view` | `day`, `week`, `work_week`, `month`, `year`, `schedule`, `custom`, `staff`, `rooms` | `week` |
| `custom_view` | `{ unit: "days"|"weeks", count: 2–7 }` | 4 days |
| `week_start` | `0` Sunday, `1` Monday, `6` Saturday | `0` |
| `time_format` | `12h`, `24h` | `12h` |
| `default_duration` | minutes | `60` |
| `default_reminders` | reminders | 10 minutes, in app |
| `time_zone`, `secondary_time_zone` | IANA or null (null = agency zone) | null |
| `show_weekends`, `show_declined`, `show_week_numbers` | boolean | true, true, false |
| `density` | `15`, `30`, `60` minutes per row | `30` |
| `selected_calendars` | calendar ids, or null for all | null |
| `site_filter` | site ids | `[]` |
| `keyboard_shortcuts` | boolean | true |
| `daily_agenda_email`, `daily_agenda_time` | boolean, `HH:MM` | false, `07:00` |
| `saved_filters` | anything the screen wants to remember | `{}` |

Saving `default_reminders` also sets them on your personal calendar.

### Agency: `GET` / `PUT /api/calendar/settings/agency` (PUT needs the customise permission)

`{ late_cancel_hours, time_off_needs_approval, follow_up_task_on_no_show, follow_up_task_on_late_cancel, missing_note_days, notify_member: { created, changed, cancelled }, member_reminders: [], reminder_templates: { en: { sms, email_subject, email_body, confirm_sms }, <language>: {…} }, not_confirmed: [] }`

`not_confirmed` names settings still on SupportSync's proposed default (`late_cancel_hours`, `missing_note_days`); show them as "not confirmed" in Setup. `GET` also returns `merge_fields` (`first_name`, `date`, `time`, `staff`, `location`, `agency`, `link`) and `lists` (the dropdown lists to link to from this screen). Holidays are the `agency_holiday` record type.

## 13. Reminders and messages

A job runs every minute (off when `DISABLE_JOBS` is set).

- Which reminders apply: the entry's own `reminders` if it has any (or `use_default_reminders` is false); otherwise staff get the calendar's defaults and the member gets the appointment type's reminders, or the agency's `member_reminders`.
- `in_app` reminders become notifications (`GET /api/notifications`, kind `reminder`).
- `sms` and `email` reminders become rows in `outbox_message` with status `queued`. Sending is the messaging module's job.
- A member is only messaged if their record allows it (`ok_text`, `ok_email`), they have the phone or email, and they are not on a safety hold. During their quiet hours the message is held (`send_after`) until quiet hours end; if that would be after the appointment starts it is skipped.
- Member messages say the agency, date, time and a link. No program, staff surname, diagnosis or note content.
- Each reminder is sent once (also across restarts). The outcome is in `GET /api/calendar/events/:id/messages`.
- The daily agenda email goes to staff who turned it on.

## 14. Outside calendars (Google, Microsoft 365, Apple and CalDAV)

Signing in uses two routes; everything else is a named action (`POST /api/actions/<name>`, `modules/scheduling/named-actions.ts`).

| Route or action | |
|---|---|
| `POST /api/calendar/connections/start` | `{ provider, redirect_uri }` → `{ url, state }`. Send the browser to `url`. The web page is `/settings/accounts`. |
| `POST /api/calendar/connections/finish` | `{ state, code }` (from the provider's redirect) → `{ connection, calendars }`. The account's main calendar is chosen for the person. |
| `list_outside_calendars` | Providers (available, allowed for this role) and the person's connections with `state`: `connected`, `choose_calendar`, `paused`, `sign_in`, `error`. |
| `connect_caldav_calendar` | Apple iCloud or another CalDAV server, with an app password. Kept encrypted (`CALENDAR_TOKEN_KEY`). |
| `list_calendars_in_account`, `change_outside_calendar` | Main calendar, more calendars to read, direction, details, pause. |
| `sync_outside_calendar`, `disconnect_outside_calendar` | A job also syncs every 2 minutes. After a failure it waits longer each time. |
| `list_outside_calendar_changes`, `answer_outside_calendar_change` | An appointment with a member moved or deleted outside waits here (Approvals › Scheduling requests › Changed outside). |
| `list_agency_outside_calendars`, `set_outside_calendar_rule` | Which providers staff may use, by role, and who is connected (Admin › Scheduling rules). |
| `snooze_calendar_reminder`, `record_calendar_print` | Used by the reminder pop-up and by the print record. |

Behaviour to explain in the UI:

- Outside events arrive as private entries: colleagues see "Busy".
- Appointments are sent out as "Appointment (type)" with no member name or notes, unless the person turns on `push_details`.
- An edit made outside never moves an appointment here. Other entries sync both ways.
- `available: false` means the server has no credentials for that provider yet: hide or disable the button.

### Other named actions

| Action | |
|---|---|
| `search_calendar` | Words, member, staff, type, status, program, calendar, site, dates, upcoming only. An entry the person sees only as "Busy" never matches. |
| `find_open_times` | Open times by staff member. `every: true` lists all of them. Screen: Calendar › Find open time (`FindOpenTime.tsx`). |
| `book_appointment` | Books a visit or a series. Conflicts answer 409 `schedule_conflict`; send `override_reason`, or `skip_dates` with the occurrence keys from the warnings, or both. |
| `list_reminder_run`, `send_reminder_run` | One day's appointments with the reminder each member would get, why someone gets none, the last reminder and the answer. Screen: Calendar › Reminders. |
| `list_appointment_requests`, `accept_appointment_request`, `propose_appointment_time`, `decline_appointment_request` | One queue for booking pages and the member app. A proposed time is held as `requested` with `proposed_at`; the person answers it with `accept` or `decline` on their appointment link, or in the member app. A decline reason is never sent. |
| `confirm_group_roll_call`, `list_makeup_sessions`, `book_makeup_session` | Attendance for one session with topic, real start and evidence of taking part. A make-up line names the missed session, which keeps its own outcome. With `participation_evidence_required`, a participant without evidence gets a task and only their charge is held. |
| `list_recalls`, `log_schedule_contact`, `list_schedule_contacts`, `close_recall` | The recall list. Booking a visit of the same type closes the recall; cancelling or missing it opens the recall again. |
| `set_appointment_status` | One of the agency's own statuses (`agency_statuses`). Each stands on a fixed status, which decides steps, reports and billing. |
| `list_missing_notes` | Completed visits with no signed note, by staff, program and site. |
| `charge_missed_visit_fee` | Bills the agency's own fee for a no-show or late cancellation. Refused for a Medi-Cal member. |
| `list_schedule_sets`, `save_schedule_set`, `delete_schedule_set` | Named groups of staff and rooms, for the person, the team or the agency. |
| `preview_calendar_import`, `import_calendar_entries`, `export_calendar` | Calendar files and spreadsheets. The preview saves nothing. An export has times only, unless `details` with a `reason` and the right to export data. |
| `save_hours_template`, `delete_hours_template` | Weeks of working hours applied with `POST /api/calendar/availability/apply-template`. Hours that start later end the current ones the day before. |
| `check_series` | How a repeating visit reads, months it skips, and how many visits fit the authorization's end date and units. |
| `invite_guests` | Adds guests. A guest may do it when `guest_permissions.invite` is not false. |
| `list_check_in_points`, `save_check_in_point` | Self check-in pages (`/check-in/:token`). Public: `GET` and `POST /api/public/check-in/:token` with `last_name` and `date_of_birth`. A stranger and someone with no visit get the same answer; 15 misses pause the page for ten minutes. |
| `list_visit_feedback` | Ratings and comments. Public: `GET` and `POST /api/public/feedback/:token`. Sent when `feedback_after_visit` is on, or by a booking page with `ask_feedback`. |
| `show_day_route` | One person's in-person visits in order, with the drive between them. Screen: Calendar › Day route. |

- Drive times need `GEOCODE_URL` (Nominatim search API) and `ROUTE_SERVICE_URL` (OSRM). Without them the screen says "Not connected" and uses the travel minutes entered on the appointments. Addresses are looked up once and kept for 180 days.
- Links to Google Maps show only when the agency turns on `map_links` (Admin › Scheduling rules), because a link sends the address to Google.
- A confidential address shows only to the member's care managers, the person making the visit and people with `phi.sensitive`.
- A member with a minor's own consent, a confidential address or a domestic violence flag gets only "Please call us" by text and email, and no offer of a time.

## 15. Record types (standard record API)

| Object | Use |
|---|---|
| `calendar_event` | Entries. Prefer `/api/calendar/*`. |
| `calendar` | Calendars. |
| `schedule_resource` | Rooms, vehicles, equipment: `name`, `type`, `site_id`, `capacity`, `features`, `allow_double_booking`. |
| `appointment_type` | See bootstrap for fields. |
| `staff_availability`, `availability_override` | Working hours. |
| `agency_holiday` | `name`, `date`, `repeats_yearly`, `closed`, `site_id`. |
| `waitlist_entry` | `member_id`, `appointment_type_id`, `preferred_staff`, `preferred_days`, `time_from`, `time_to`, `earliest_date`, `latest_date`, `modality`, `site_id`, `urgency`, `status`. |
| `booking_page` | Section 10. |
| `recall` | Members due for a follow-up: `member_id`, `due_date`, `reason`, `status`, `attempts`. |

Dropdown lists (in `/api/meta`): `appointment_status`, `event_kind`, `event_location_type`, `event_visibility`, `event_show_as`, `calendar_type`, `calendar_access`, `calendar_share_level`, `appointment_modality`, `appointment_cancel_reason`, `appointment_no_show_reason`, `appointment_reschedule_reason`, `appointment_rescheduled_by`, `schedule_override_reason`, `schedule_resource_type`, `schedule_weekday`, `waitlist_status`, `time_off_type`, `time_off_approval`, `appointment_confirmation`, `group_attendance`, `booking_mode`, `booking_assignment`, `booking_client_rule`, `recall_status`.

## 16. Not done, simulated or not yet verified

- **Google and Microsoft sync have not been run against live accounts.** No credentials exist in this environment. The Google adapter follows the published Calendar API (events.list with syncToken, insert, patch, delete) and is tested against a fake HTTP layer; the sync engine is tested against a fake adapter with a real database. Microsoft reads repeating events as separate occurrences and does not send changed single occurrences out.
- Sending texts and emails is the messaging module's job; scheduling only queues them.
- The generic record API (`/api/o/calendar_event`) does not apply calendar sharing or the private flag. Screens must use `/api/calendar/*`.
- The map services for drive times are not connected. No no-show fees, no credential-expiry or eligibility checks at booking, no kiosk check-in, no copay collection. The data to hang them on is there (addresses, travel minutes, status flow).
- Server settings read from the environment: `CALENDAR_TOKEN_KEY` (32+ characters, encrypts outside-calendar tokens), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT`, `PUBLIC_WEB_URL` (links in messages), `PUBLIC_API_URL` (feed addresses), `DISABLE_JOBS`.
