// Tables the member app owns. Additive only. None of them is a record type: members never reach the generic record routes.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  // One sign-in linked to one agency. kind 'member' carries the member it belongs to; kind 'helper' acts only through portal_grant.
  `create table if not exists portal_account (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null,
     kind text not null, member_id uuid, contact_name text, status text not null default 'active', lang text not null default 'en',
     enrolled_channel text, identity_method text, enrolled_by text, enrolled_by_name text, terms_version text, terms_accepted_at timestamptz,
     last_seen_at timestamptz, closed_at timestamptz, closed_by text, closed_reason text, created_at timestamptz not null)`,
  // When the member confirmed how they may be contacted, at set-up (PORT-021). Accounts from before are not asked.
  `do $$ begin if not exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'portal_account' and column_name = 'contact_confirmed_at') then
     alter table portal_account add column contact_confirmed_at timestamptz default now(); alter table portal_account alter column contact_confirmed_at drop default;
   end if; end $$`,
  `create unique index if not exists portal_account_user_idx on portal_account (agency_id, user_id)`,
  `create unique index if not exists portal_account_member_idx on portal_account (agency_id, member_id) where member_id is not null and status = 'active'`,
  // A single-use way in, started by staff. Only the hash of the token is stored.
  `create table if not exists portal_invite (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null,
     contact_id uuid, kind text not null, email text, token_hash text not null unique, expires_at timestamptz not null, attempts integer not null default 0,
     identity_method text, used_at timestamptz, used_account_id uuid, revoked_at timestamptz, revoked_by text,
     created_by text not null, created_by_name text not null, created_at timestamptz not null)`,
  // The code staff give by voice or on paper, never in the message that carries the link (PORT-017).
  `alter table portal_invite add column if not exists code_hash text`,
  `create index if not exists portal_invite_member_idx on portal_invite (agency_id, member_id, created_at desc)`,
  // What one helper may see and do for one member, until when. The family-or-helper record (member_contact) stays the ceiling.
  `create table if not exists portal_grant (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null,
     contact_id uuid not null, account_id uuid, scopes text[] not null default '{}', basis text not null, starts_on date, expires_on date,
     revoked_at timestamptz, revoked_by text, revoked_by_name text, revoked_reason text, created_by text not null, created_by_name text not null,
     created_at timestamptz not null, updated_at timestamptz not null)`,
  `create index if not exists portal_grant_member_idx on portal_grant (agency_id, member_id)`,
  `create index if not exists portal_grant_account_idx on portal_grant (agency_id, account_id)`,
  // Proof, the two named people and the Episodes a grant covers (MEMB-051, 058; PORT-075). Grants made before stay as they were: approved, every Episode that is not sensitive.
  `alter table portal_grant add column if not exists episodes uuid[] not null default '{}'`,
  `alter table portal_grant add column if not exists proof text, add column if not exists checked_by text, add column if not exists checked_by_name text`,
  // Only when the columns are new: from then on an empty approval means waiting for it.
  `do $$ begin if not exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'portal_grant' and column_name = 'approved_at') then
     alter table portal_grant add column approved_at timestamptz, add column approved_by text, add column approved_by_name text;
     update portal_grant set approved_at = created_at, approved_by = created_by, approved_by_name = created_by_name;
   end if; end $$`,
  // A simple to-do staff give a member. Works without any other module.
  `create table if not exists portal_todo (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null,
     kind text not null, title text not null, detail text, question text, due_on date, status text not null default 'open', only_member boolean not null default false,
     response jsonb, responded_at timestamptz, responded_account_id uuid, responded_as text, responded_name text,
     verified_by text, verified_by_name text, verified_at timestamptz, return_reason text, cancel_reason text, call_requested_at timestamptz,
     task_id uuid, created_by text not null, created_by_name text not null, created_at timestamptz not null, updated_at timestamptz not null)`,
  `alter table portal_todo add column if not exists overdue_task_id uuid`,
  `alter table portal_todo add column if not exists spanish jsonb`,
  // Whether the member was told by text or email, and why not when they were not.
  `alter table portal_todo add column if not exists notice jsonb`,
  // The staff task a to-do was made from (TASK-205): what the member sends goes back to it.
  `alter table portal_todo add column if not exists source_task_id uuid`,
  // The Episode the to-do belongs to, and the fact a confirm to-do asks about.
  `alter table portal_todo add column if not exists episode_id uuid`,
  `alter table portal_todo add column if not exists fact text`,
  // Phone, email and address the member sent. Nothing reaches the record, and so no plan form, until staff verify it (PORT-088).
  `create table if not exists portal_change (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, account_id uuid,
     patch jsonb not null, status text not null default 'pending', reason text, decided_by_name text, decided_at timestamptz, created_at timestamptz not null, updated_at timestamptz not null)`,
  `create unique index if not exists portal_change_pending_idx on portal_change (agency_id, member_id) where status = 'pending'`,
  // A file being sent in pieces, so that a dropped connection loses one piece and not the whole photo (PORT-091). Removed once filed, or after two days.
  `create table if not exists portal_upload (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, todo_id uuid not null, account_id uuid,
     name text not null, size integer not null, sha256 text not null, received integer not null default 0, created_at timestamptz not null)`,
  // A file sent from Documents has no to-do until it has arrived whole (PORT-154).
  `alter table portal_upload alter column todo_id drop not null`,
  `alter table portal_upload add column if not exists category text`,
  `alter table portal_upload add column if not exists for_message boolean not null default false`,
  // What a member saved or put away in their own list of conversations. Staff see every message as before (PORT-164).
  `create table if not exists portal_thread_mark (
     agency_id uuid not null references agency(id) on delete cascade, account_id uuid not null, thread_id uuid not null,
     saved boolean not null default false, hidden_at timestamptz, primary key (account_id, thread_id))`,
  // A member asks us to send their records to someone else (PORT-157). Nothing goes until a signed release is on file.
  `create table if not exists portal_upload_part (upload_id uuid not null references portal_upload(id) on delete cascade, at integer not null, bytes bytea not null, primary key (upload_id, at))`,
  // The work a to-do stands for, so that both are finished together (clinical/plan-work.ts).
  `alter table portal_todo add column if not exists source_key text`,
  `create index if not exists portal_todo_member_idx on portal_todo (agency_id, member_id, status)`,
  // Messages from before the Inbox and the member app had one store. Each one is moved to a conversation at start-up (messaging/member-app.ts); nothing writes here now.
  `create table if not exists portal_message (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null,
     thread text not null default 'member', direction text not null, author_account_id uuid, author_user_id text, author_name text not null,
     author_role text, body text not null, read_at timestamptz, created_at timestamptz not null)`,
  `alter table portal_message add column if not exists moved_to uuid`,
  `create index if not exists portal_message_thread_idx on portal_message (agency_id, member_id, thread, created_at)`,
  // Choices that have no home on the member record (discreet notifications, safe number, per-event notices).
  `create table if not exists portal_prefs (
     account_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, discreet boolean not null default false,
     unsafe_to_text boolean not null default false, safe_number text, notify jsonb not null default '{}', appearance text, updated_at timestamptz not null)`,
  // Requests made before records requests had their own register. Each one is moved there at start-up (compliance/member-app.ts).
  `create table if not exists portal_records_request (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null,
     account_id uuid, entered_as text not null, entered_name text not null, want text not null, format text, for_benefits_claim boolean not null default false,
     note text, status text not null default 'received', requested_at timestamptz not null, task_id uuid, status_note text, updated_at timestamptz not null)`,
  `alter table portal_records_request add column if not exists records_request_id uuid`,
  `create index if not exists portal_records_request_idx on portal_records_request (agency_id, member_id, requested_at desc)`,
  // What staff chose to show the member (a document), so nothing appears in the app unless staff shared it.
  `create table if not exists portal_share (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null,
     kind text not null, ref_id uuid not null, shared_by text not null, shared_by_name text not null, shared_at timestamptz not null, viewed_at timestamptz,
     unique (agency_id, member_id, kind, ref_id))`,
  // Everything done in the member app: who did it, for which member, as a member or as a helper, and each refusal with its reason.
  // What a sign-in has shown since it began (step-up.ts). It ends with the sign-in.
  `create table if not exists portal_step_up (session_id text primary key references session(id) on delete cascade, proven_at timestamptz, method text, challenge text)`,
  `alter table portal_step_up add column if not exists method text`,
  `do $$ begin if not exists (select 1 from pg_constraint where conrelid = 'portal_step_up'::regclass and contype = 'f') then
     delete from portal_step_up p where not exists (select 1 from session s where s.id = p.session_id);
     alter table portal_step_up add constraint portal_step_up_session_id_fkey foreign key (session_id) references session(id) on delete cascade; end if; end $$`,
  `create table if not exists portal_recovery (
     id uuid primary key default gen_random_uuid(), user_id text not null, agency_id uuid not null references agency(id) on delete cascade,
     code_hash text not null, channel text not null, created_by text, identity_method text, created_at timestamptz not null,
     expires_at timestamptz not null, attempts integer not null default 0, used_at timestamptz)`,
  `alter table portal_recovery add column if not exists no_notice text`,
  `create index if not exists portal_recovery_user_idx on portal_recovery (user_id, created_at desc)`,
  `create table if not exists portal_event (
     id bigserial primary key, agency_id uuid not null references agency(id) on delete cascade, member_id uuid, account_id uuid, actor_kind text not null,
     actor_name text, action text not null, detail jsonb not null default '{}', at timestamptz not null)`,
  `create index if not exists portal_event_member_idx on portal_event (agency_id, member_id, at desc)`,
);
