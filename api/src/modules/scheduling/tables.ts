// Tables the scheduling module owns besides its record types. Created at start-up, additive only.
import { attachedFiles } from '../../db/files.js';
import { type Mail, mailText } from '../messaging/mail.js';
import { optOutIn } from '../messaging/rules.js';
import { now } from '../../lib/clock.js';
import { query } from '../../db/client.js';
import { registerTables } from '../../platform/ddl.js';

// Made at start-up with all other tables (platform/ddl.ts). The running application may not make tables, so there is nothing left to do later.
registerTables(create);
export const ensureSchedulingTables = (): Promise<void> => Promise.resolve();

async function create(): Promise<void> {
  // Calendars made with the old library colors move to the theme's muted hues (same order, so each keeps its place).
  await query(`do $$ begin if exists (select 1 from information_schema.tables where table_name = 'o_calendar') then
    update o_calendar set color = m.to_color from (values ('#1677ff','#2b5c9a'),('#13c2c2','#2a8383'),('#52c41a','#3c7d52'),('#fa8c16','#c47426'),('#eb2f96','#9a4a78'),('#722ed1','#6a5a96'),('#2f54eb','#3e5294'),('#a0d911','#76903a'),('#fa541c','#c4553b'),('#faad14','#b8861f')) as m(from_color, to_color)
     where lower(o_calendar.color) = m.from_color; end if; end $$`);
  // Messages waiting to be sent by the messaging module. Scheduling only ever adds rows with status "queued".
  await query(`create table if not exists outbox_message (
    id uuid primary key default gen_random_uuid(),
    agency_id uuid not null references agency(id) on delete cascade,
    channel text not null,
    "to" text,
    to_address text,
    subject text,
    body text not null,
    status text not null default 'queued',
    related_event_id uuid,
    related_object text,
    related_id uuid,
    member_id uuid,
    user_id text,
    kind text,
    attachments jsonb not null default '[]',
    meta jsonb not null default '{}',
    send_after timestamptz,
    created_at timestamptz not null default now(),
    sent_at timestamptz,
    error text
  )`);
  for (const column of ['to_address text', 'subject text', 'related_event_id uuid', 'related_object text', 'related_id uuid', 'member_id uuid', 'user_id text', 'kind text', `attachments jsonb not null default '[]'`, `meta jsonb not null default '{}'`, 'send_after timestamptz', 'sent_at timestamptz', 'error text']) {
    await query(`alter table outbox_message add column if not exists ${column}`);
  }
  await query(`create index if not exists outbox_message_status_idx on outbox_message (status, created_at)`);
  await query(`create index if not exists outbox_message_event_idx on outbox_message (agency_id, related_event_id)`);

  // One row per reminder already handled, so a reminder is never sent twice (also across server restarts).
  await query(`create table if not exists calendar_reminder_log (
    agency_id uuid not null references agency(id) on delete cascade,
    event_id uuid not null,
    occurrence text not null,
    reminder text not null,
    recipient text not null,
    outcome text not null,
    created_at timestamptz not null default now(),
    primary key (event_id, occurrence, reminder, recipient)
  )`);

  // What an action changed, kept for a day so the person who did it can undo it.
  await query(`create table if not exists calendar_undo (
    id uuid primary key default gen_random_uuid(),
    agency_id uuid not null references agency(id) on delete cascade,
    user_id text not null,
    summary text not null,
    ops jsonb not null,
    created_at timestamptz not null default now(),
    used_at timestamptz
  )`);

  // Connections to Google Calendar and Microsoft 365. Tokens are stored encrypted (see crypto.ts).
  await query(`create table if not exists calendar_connection (
    id uuid primary key default gen_random_uuid(),
    agency_id uuid not null references agency(id) on delete cascade,
    user_id text not null,
    provider text not null,
    account_email text,
    tokens_enc text not null,
    calendar_id uuid,
    external_calendar_id text,
    direction text not null default 'two_way',
    push_details boolean not null default false,
    sync_cursor text,
    status text not null default 'active',
    last_synced_at timestamptz,
    last_error text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`);
  // More calendars to read, retry times and the sign-in state came with the connection screens.
  await query(`alter table calendar_connection add column if not exists external_name text, add column if not exists read_calendars jsonb not null default '[]',
    add column if not exists failures integer not null default 0, add column if not exists retry_at timestamptz, add column if not exists needs_sign_in boolean not null default false`);
  // An appointment moved or deleted in someone's outside calendar: nothing changes here until a person answers.
  await query(`create table if not exists calendar_outside_change (
    id uuid primary key default gen_random_uuid(),
    agency_id uuid not null references agency(id) on delete cascade,
    connection_id uuid not null references calendar_connection(id) on delete cascade,
    event_id uuid not null,
    kind text not null,
    occurrence text not null default '',
    start_at timestamptz,
    end_at timestamptz,
    status text not null default 'open',
    answered_by text,
    answered_at timestamptz,
    created_at timestamptz not null
  )`);
  await query(`create table if not exists calendar_snooze (
    id uuid primary key default gen_random_uuid(),
    agency_id uuid not null references agency(id) on delete cascade,
    user_id text not null,
    title text not null,
    link text,
    due_at timestamptz not null
  )`);
  await query(`create unique index if not exists calendar_outside_change_open_idx on calendar_outside_change (connection_id, event_id, occurrence) where status = 'open'`);
  await query(`create index if not exists calendar_connection_user_idx on calendar_connection (agency_id, user_id)`);
  await query(`create table if not exists calendar_oauth_state (
    state text primary key,
    agency_id uuid not null references agency(id) on delete cascade,
    user_id text not null,
    provider text not null,
    redirect_uri text not null,
    created_at timestamptz not null default now()
  )`);

  // Open-slot offers sent to people on the waitlist, and single-use booking links.
  await query(`create table if not exists calendar_slot_offer (
    id uuid primary key default gen_random_uuid(),
    agency_id uuid not null references agency(id) on delete cascade,
    token text not null unique,
    waitlist_entry_id uuid not null,
    member_id uuid not null,
    slot_key text not null,
    start_at timestamptz not null,
    end_at timestamptz not null,
    staff_id text,
    appointment_type_id uuid,
    calendar_id uuid,
    details jsonb not null default '{}',
    status text not null default 'offered',
    event_id uuid,
    created_by text,
    created_at timestamptz not null default now(),
    answered_at timestamptz
  )`);
  await query(`create index if not exists calendar_slot_offer_slot_idx on calendar_slot_offer (agency_id, slot_key)`);
  await query(`create table if not exists calendar_booking_link (
    token text primary key,
    agency_id uuid not null references agency(id) on delete cascade,
    booking_page_id uuid not null,
    member_id uuid,
    preset jsonb not null default '{}',
    expires_at timestamptz,
    used_at timestamptz,
    created_by text,
    created_at timestamptz not null default now()
  )`);

  // The two scheduling permissions were added after the first agencies were set up. Give them once to
  // the standard roles that are meant to have them; after that, each agency's own choices in Setup stand.
  await query(`create table if not exists calendar_startup_step (
    key text not null,
    agency_id uuid not null references agency(id) on delete cascade,
    done_at timestamptz not null default now(),
    primary key (key, agency_id)
  )`);
  const pending = await query<{ id: string }>(`select a.id from agency a where not exists (select 1 from calendar_startup_step s where s.key = 'grant_scheduling_permissions' and s.agency_id = a.id)`);
  for (const agency of pending) {
    await query(
      `update role set permissions = (select array_agg(distinct p) from unnest(permissions || $2::text[]) p), updated_at = now()
       where agency_id = $1 and key = any($3::text[]) and not (permissions @> $2::text[])`,
      [agency.id, ['scheduling.override_conflicts', 'scheduling.manage_others'], ['agency_admin', 'supervisor', 'intake_coordinator']],
    );
    await query(`insert into calendar_startup_step (key, agency_id) values ('grant_scheduling_permissions', $1) on conflict do nothing`, [agency.id]);
  }

  // Moving and cancelling became rights of their own: every role that could change appointments keeps them, and every role
  // that could book over warnings keeps the authorization ones. After this, each agency's own choices stand.
  for (const agency of await query<{ id: string }>(`select a.id from agency a where not exists (select 1 from calendar_startup_step s where s.key = 'split_scheduling_permissions' and s.agency_id = a.id)`)) {
    await query(`update role set permissions = (select array_agg(distinct p) from unnest(permissions || array['scheduling.reschedule', 'scheduling.cancel']) p), updated_at = $2 where agency_id = $1 and 'calendar_event.edit' = any(permissions)`, [agency.id, now()]);
    await query(`update role set permissions = (select array_agg(distinct p) from unnest(permissions || array['scheduling.override_authorization']) p), updated_at = $2 where agency_id = $1 and 'scheduling.override_conflicts' = any(permissions)`, [agency.id, now()]);
    await query(`insert into calendar_startup_step (key, agency_id) values ('split_scheduling_permissions', $1) on conflict do nothing`, [agency.id]);
  }

  // Seeing what colleagues have on their calendars became a right of its own: every role with the calendar keeps it, once.
  for (const agency of await query<{ id: string }>(`select a.id from agency a where not exists (select 1 from calendar_startup_step s where s.key = 'view_others_permission' and s.agency_id = a.id)`)) {
    await query(`update role set permissions = (select array_agg(distinct p) from unnest(permissions || array['scheduling.view_others']) p), updated_at = $2 where agency_id = $1 and 'calendar_event.view' = any(permissions)`, [agency.id, now()]);
    await query(`insert into calendar_startup_step (key, agency_id) values ('view_others_permission', $1) on conflict do nothing`, [agency.id]);
  }

  // Indexes for range queries on the events table. The table itself is created by the record engine.
  const [exists] = await query(`select to_regclass('o_calendar_event') as t`);
  if (exists?.t) {
    await query(`create index if not exists o_calendar_event_range_idx on o_calendar_event (agency_id, calendar_id, start_at, end_at) where deleted_at is null`);
    await query(`create index if not exists o_calendar_event_start_idx on o_calendar_event (agency_id, start_at) where deleted_at is null`); // A search over all calendars, by date.
    await query(`create index if not exists o_calendar_event_staff_idx on o_calendar_event (agency_id, staff_id, start_at) where deleted_at is null`);
    await query(`create index if not exists o_calendar_event_member_idx on o_calendar_event (agency_id, member_id, start_at) where deleted_at is null`);
    await query(`create index if not exists o_calendar_event_external_idx on o_calendar_event (agency_id, calendar_id, external_id) where external_id is not null`);
  }
}

export interface OutboxInput {
  agencyId: string; channel: 'sms' | 'email'; to: string; subject?: string | null; /** The words, or an email made of its parts (messaging/mail.ts), which goes out as a page and as plain text. */ body: string | Mail;
  eventId?: string | null; memberId?: string | null; userId?: string | null; kind: string;
  attachments?: Array<{ filename: string; content_type: string; content: string }>; meta?: Record<string, unknown>; sendAfter?: Date | null; at: Date;
  /** The language of a text, for its way to stop. */ language?: 'en' | 'es';
}

/** Every text to a phone says how to stop them, but the one that confirms a stop. One that is checked again as it leaves (`recheck`) gets the line there.
 *  A link at the end keeps its own line, so that no period joins the address. */
const withStop = (body: string, lang: 'en' | 'es'): string => {
  const text = body.trim();
  return /\bSTOP\b/.test(text) ? text : `${text}${/https?:\/\/\S+$/.test(text) ? '\n' : /[.!?]$/.test(text) ? ' ' : '. '}${optOutIn(lang)}`;
};

/** Queues a text message or email. Sending is the messaging module's job. */
export async function queueOutbox(input: OutboxInput, q: typeof query = query): Promise<string> {
  const mail = typeof input.body === 'string' ? null : input.body; const body = typeof input.body === 'string' ? input.body : mailText(input.body);
  const rows = await q<{ id: string }>(
    `insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, related_event_id, related_object, related_id, member_id, user_id, kind, attachments, meta, send_after, created_at)
     values ($1,$2,$3,$3,$4,$5,'queued',$6,$7,$6,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [input.agencyId, input.channel, input.to, input.subject ?? null, input.channel === 'sms' && input.meta?.recheck !== true && input.kind !== 'optout_confirmation' ? withStop(body, input.language ?? 'en') : body, input.eventId ?? null, input.eventId ? 'calendar_event' : null, input.memberId ?? null, input.userId ?? null, input.kind,
      JSON.stringify(attachedFiles(input.agencyId, input.attachments)), JSON.stringify({ ...input.meta, ...(mail ? { mail } : {}) }), input.sendAfter ?? null, input.at],
  );
  return rows[0]!.id;
}
