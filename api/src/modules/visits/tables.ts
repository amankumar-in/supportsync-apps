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
  // Each member of a group visit, confirmed for themselves, and who of them a person in the room is.
  `create table if not exists visit_member_check (visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, seat_name text, identity jsonb, location jsonb, primary key (visit_id, member_id))`,
  `alter table visit_seat add column if not exists member_id uuid`,
  `alter table video_visit add column if not exists group_session_id uuid`,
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
  // Where the session takes place: a video room, a phone call, or in person. Checks, recording and the note work the same way for each.
  `alter table video_visit add column if not exists place text not null default 'video'`,
  // Somebody said no when the recording was first asked for: this session is not recorded, however often it is asked again.
  `alter table video_visit add column if not exists capture_declined jsonb`,
  // One recording from start to stop: who agreed, every pause, how it ended, and what the person who took their agreement back wants done.
  `create table if not exists visit_capture (
     id uuid primary key, visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, started_at timestamptz not null, ended_at timestamptz, ended_reason text,
     started_by text, started_by_name text, consents jsonb not null default '[]', pauses jsonb not null default '[]', withdrawn jsonb)`,
  `create index if not exists visit_capture_visit_idx on visit_capture (visit_id, started_at)`,
  `alter table visit_recording add column if not exists capture_id uuid`,
  // Sound and words are kept sealed with the agency's own key. A row from before that is sealed by the hourly job.
  `alter table visit_recording add column if not exists sealed boolean not null default false`,
  `alter table visit_recording add column if not exists audio_deleted_at timestamptz`,
  `alter table video_visit add column if not exists people jsonb`,
  `alter table video_visit add column if not exists by_hand jsonb`,
  `alter table video_visit add column if not exists consent_ask_at timestamptz`,
  // The words of a recording. The machine's own text is version 1; every correction is a version more, with who made it.
  `create table if not exists visit_transcript (
     id uuid primary key default gen_random_uuid(), recording_id uuid not null references visit_recording(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, version int not null, source text not null, sealed bytea not null,
     made_at timestamptz not null, made_by text, made_by_name text, unique (recording_id, version))`,
  `create table if not exists visit_recording_share (recording_id uuid not null references visit_recording(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, user_id text not null, shared_by text not null, reason text not null, shared_at timestamptz not null, primary key (recording_id, user_id))`,
  `alter table visit_caption add column if not exists capture_id uuid`,
  `alter table visit_caption add column if not exists seconds real`,
  `alter table visit_caption add column if not exists sealed bytea`,
  `create table if not exists visit_personal_room (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, token text not null unique, made_at timestamptz not null, primary key (agency_id, user_id))`,
  // Pictures and videos of the waiting room. They are shown to anybody who has a visit link, so they hold no personal information.
  `create table if not exists visit_media (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, mime text not null, bytes bytea not null, size int not null, made_by text not null, made_at timestamptz not null)`,
  // Files sent in the chat and pictures taken in a visit. The bytes are sealed, and go away when the visit ends unless they were filed on the member.
  `create table if not exists visit_file (
     id uuid primary key default gen_random_uuid(), visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, kind text not null default 'chat', seat_id uuid, by_name text not null, name text not null, mime text not null, size int not null,
     sealed bytea, scanned text, at timestamptz not null, agreed jsonb, document_id uuid)`,
  `create index if not exists visit_file_visit_idx on visit_file (visit_id)`,
  `create table if not exists visit_chat (id bigserial primary key, visit_id uuid not null references video_visit(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, at timestamptz not null, by_name text not null, sealed bytea not null)`,
  `alter table video_visit add column if not exists chat_document_id uuid`,
  `alter table video_visit add column if not exists private boolean not null default false`,
  `alter table visit_staff_invite add column if not exists purpose text not null default 'care'`,
  `alter table visit_staff_invite add column if not exists agreed jsonb`,
  // What staff dictated after a session, or as a file, waiting to become a draft.
  `create table if not exists visit_dictation (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, owner_id text not null, owner_name text not null, member_id uuid, visit_id uuid references video_visit(id) on delete set null, name text not null, mime text not null, size int not null, seconds int,
     sealed bytea, words bytea, status text not null, problem text, simulated boolean not null default false, made_at timestamptz not null, matched_at timestamptz, deleted_at timestamptz)`,
  `create index if not exists visit_dictation_owner_idx on visit_dictation (agency_id, owner_id, made_at)`,
  // Drafts of notes and of summaries for the member. The text is sealed, belongs to its writer alone until approved, and is deleted when it expires.
  `create table if not exists visit_scribe (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, visit_id uuid references video_visit(id) on delete cascade, dictation_id uuid references visit_dictation(id) on delete cascade, owner_id text not null, owner_role text, member_id uuid, kind text not null, status text not null, stage text, problem text,
     options jsonb not null default '{}', template_form_id uuid, template_version int, note_type text, sealed bytea, model text, config text, created_at timestamptz not null, made_at timestamptz, session_ended_at timestamptz, expires_at timestamptz, warned_at timestamptz,
     decided_at timestamptz, decided_by text, decided_by_name text, edit_class text, kept real, rating text, rating_reasons jsonb, rating_text text, note_id uuid, sent_at timestamptz)`,
  `create index if not exists visit_scribe_visit_idx on visit_scribe (visit_id)`,
  `create index if not exists visit_scribe_open_idx on visit_scribe (agency_id, status)`,
);
