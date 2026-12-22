// Video visits. One visit per appointment occurrence. A seat is one person's place in a visit; the log is the
// permanent record of who joined, how and when, and of every host action. The log is only ever added to.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists video_visit (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, event_id uuid not null, occurrence text not null default '', room text not null,
     member_id uuid, episode_id uuid, host_id text, status text not null default 'not_started', modality text not null default 'video',
     locked boolean not null default false, passcode_hash text, started_at timestamptz, ended_at timestamptz, ended_by text,
     outcome text, outcome_by text, outcome_at timestamptz, outcome_note text,
     identity_check jsonb, location_check jsonb, callback_check jsonb, consent_check jsonb, late_prompt_at timestamptz,
     created_at timestamptz not null default now(), unique (agency_id, event_id, occurrence))`,
  `create index if not exists video_visit_room_idx on video_visit (room)`,
  `create table if not exists visit_seat (
     id uuid primary key default gen_random_uuid(), visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null,
     ticket text not null unique, role text not null, user_id text, portal_account_id uuid, name text not null, guest_role text, language text,
     state text not null default 'waiting', how text not null default 'video', device text, consent jsonb,
     joined_at timestamptz not null default now(), admitted_at timestamptz, left_at timestamptz, last_seen_at timestamptz, removed_at timestamptz)`,
  `create index if not exists visit_seat_visit_idx on visit_seat (visit_id)`,
  `create table if not exists visit_guest_link (
     token text primary key, visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null, role_label text not null,
     created_by text not null, created_at timestamptz not null default now(), expires_at timestamptz not null, used_at timestamptz, seat_id uuid)`,
  `create table if not exists visit_log (
     id bigserial primary key, visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null, at timestamptz not null,
     kind text not null, seat_id uuid, label text, role text, user_id text, how text, device text, detail jsonb, correction_of bigint)`,
  `create index if not exists visit_log_visit_idx on visit_log (visit_id, at)`,
  // The care side: the note written from the visit, and what staff type during it.
  `alter table video_visit add column if not exists note_id uuid`,
  `alter table video_visit add column if not exists staff_notes text`,
  `alter table video_visit add column if not exists staff_notes_at timestamptz`,
  `alter table video_visit add column if not exists staff_notes_by text`,
  // Another staff member a host asked to join this one visit.
  `create table if not exists visit_staff_invite (visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null, user_id text not null, invited_by text not null, invited_at timestamptz not null, primary key (visit_id, user_id))`,
  // A sound recording made for the visit note, with every participant's consent, and its transcript.
  `create table if not exists visit_recording (
     id uuid primary key default gen_random_uuid(), visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null, mime text not null, bytes bytea not null, size int not null,
     seconds int, started_at timestamptz, recorded_by text not null, recorded_by_name text, consents jsonb, created_at timestamptz not null,
     transcript jsonb, transcript_source text, transcribed_at timestamptz, transcribed_by text, deleted_at timestamptz, deleted_by text, delete_reason text)`,
  `create index if not exists visit_recording_visit_idx on visit_recording (visit_id)`,
  // A post-call transcript is made in the background: its state, and why it failed if it did.
  `alter table visit_recording add column if not exists transcript_status text`,
  `alter table visit_recording add column if not exists transcript_error text`,
  // A transcript that was being made when the server stopped can never finish: mark it so it can be asked for again.
  `update visit_recording set transcript_status = 'failed', transcript_error = 'The server restarted. Try again.' where transcript_status = 'running'`,
  // What was said during the visit, one line per stretch of speech, from live captions. Lines are kept only while
  // the visit is being recorded, which needs everyone's consent.
  `create table if not exists visit_caption (
     id bigserial primary key, visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null, at timestamptz not null,
     seat_id uuid, speaker text not null, role text, language text, text text not null)`,
  `create index if not exists visit_caption_visit_idx on visit_caption (visit_id, at)`,
  `create index if not exists video_visit_member_idx on video_visit (agency_id, member_id, created_at desc)`,
);
