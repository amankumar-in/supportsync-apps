// Tables that are not record types: the rows of each file, what each row became, the history of
// every file, and the agency's exchange settings.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  // One row of a file: as received (raw), in statewide form (values), its problems, and what happened to it.
  `create table if not exists exchange_file_row (
     id uuid primary key default gen_random_uuid(),
     agency_id uuid not null,
     file_id uuid not null,
     row_index integer not null,
     raw jsonb not null default '{}',
     "values" jsonb not null default '{}',
     extras jsonb not null default '{}',
     problems jsonb not null default '[]',
     row_key text,
     member_id uuid,
     member_label text,
     match_status text,
     match_reason text,
     candidates jsonb not null default '[]',
     change text,
     change_cells jsonb not null default '[]',
     overrides jsonb not null default '{}',
     links jsonb not null default '[]',
     excluded boolean not null default false,
     excluded_reason text,
     result jsonb,
     resolved_by text,
     resolved_at timestamptz,
     applied_at timestamptz,
     unique (file_id, row_index)
   )`,
  `create index if not exists exchange_file_row_file on exchange_file_row (file_id, row_index)`,
  `create index if not exists exchange_file_row_review on exchange_file_row (agency_id, match_status) where match_status = 'review'`,
  `create index if not exists exchange_file_row_member on exchange_file_row (agency_id, member_id)`,
  // A row with errors or an unclear person waits for a decision: who works on it, what the match said before the errors held it, and when the plan was asked.
  `alter table exchange_file_row add column if not exists owner_id text`,
  `alter table exchange_file_row add column if not exists fits text`,
  `alter table exchange_file_row add column if not exists asked_on date`,
  `alter table exchange_file_row add column if not exists asked_note text`,
  // What a question must find in a row whose words are encrypted: how bad its problems are, and what kind of row the plan says it is.
  `alter table exchange_file_row add column if not exists levels text[]`,
  `alter table exchange_file_row add column if not exists record_type text`,
  // Which record a file row created or updated, so the same plan fact never creates a second record.
  `create table if not exists exchange_record_link (
     id uuid primary key default gen_random_uuid(),
     agency_id uuid not null,
     link_key text not null,
     object text not null,
     record_id uuid not null,
     file_id uuid,
     created_at timestamptz not null default now(),
     unique (agency_id, link_key)
   )`,
  // One line per file and destination: the key is made from the file's fingerprint and where it goes, so a retry can never become a second delivery.
  `create table if not exists exchange_send (
     id uuid primary key default gen_random_uuid(),
     agency_id uuid not null references agency(id) on delete cascade,
     file_id uuid not null,
     payer_id uuid,
     connection_id uuid,
     file_version integer,
     route text not null,
     destination text not null,
     send_key text not null,
     by_hand boolean not null default false,
     state text not null,
     tries integer not null default 0,
     next_try_at timestamptz,
     sent_at timestamptz,
     recorded_at timestamptz not null,
     user_id text,
     user_name text,
     owner_id text,
     reference text,
     sent_name text,
     sent_sha256 text,
     sent_size bigint,
     encrypted boolean not null default false,
     problem text,
     unique (agency_id, send_key)
   )`,
  `create index if not exists exchange_send_file on exchange_send (file_id)`,
  // A person with the right allowed a way that is not the plan's usual one, or a second destination, with a reason.
  `create table if not exists exchange_send_approval (
     id uuid primary key default gen_random_uuid(),
     agency_id uuid not null references agency(id) on delete cascade,
     file_id uuid not null,
     route text not null,
     reason text not null,
     by_id text not null,
     by_name text not null,
     at timestamptz not null
   )`,
  // The password or key of a connection, encrypted with the agency's own key. It is written and replaced, and never shown.
  `create table if not exists exchange_secret (
     connection_id uuid primary key,
     agency_id uuid not null references agency(id) on delete cascade,
     sealed bytea not null,
     set_by text,
     set_at timestamptz not null
   )`,
  // Our private key for files a plan encrypts to us, itself encrypted with the agency's key.
  `create table if not exists exchange_file_key (
     connection_id uuid primary key,
     agency_id uuid not null references agency(id) on delete cascade,
     sealed bytea not null,
     made_by text,
     made_at timestamptz not null
   )`,
  `create table if not exists exchange_connection_event (
     id uuid primary key default gen_random_uuid(),
     agency_id uuid not null references agency(id) on delete cascade,
     connection_id uuid not null,
     at timestamptz not null,
     user_id text,
     user_name text,
     action text not null,
     ok boolean not null,
     summary text not null
   )`,
  `create index if not exists exchange_connection_event_of on exchange_connection_event (connection_id, at desc)`,
  // Everything that happened to a file, in order: who, when, what.
  `create table if not exists exchange_event (
     id uuid primary key default gen_random_uuid(),
     agency_id uuid not null,
     file_id uuid,
     at timestamptz not null default now(),
     user_id text,
     user_name text,
     action text not null,
     summary text,
     detail jsonb not null default '{}'
   )`,
  `create index if not exists exchange_event_file on exchange_event (file_id, at)`,
  `create index if not exists exchange_event_agency on exchange_event (agency_id, at desc)`,
  // The last value a plan's file gave for a member field, with its row: the source shown beside the value on the member.
  `create table if not exists exchange_plan_value (
     agency_id uuid not null,
     member_id uuid not null,
     field text not null,
     value text not null,
     file_id uuid,
     updated_at timestamptz not null default now(),
     primary key (agency_id, member_id, field)
   )`,
  `alter table exchange_plan_value add column if not exists row_id uuid`,
  `alter table exchange_plan_value add column if not exists row_index integer`,
  // Every version of a plan's setup. A row without a number is a planned change; it gets one on the day it counts from.
  `create table if not exists exchange_profile_version (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, profile_id uuid not null, version integer, effective_on date not null, reason text not null, status text not null,
     snapshot jsonb not null, patch jsonb not null default '{}', changed_by text, changed_by_name text not null, changed_at timestamptz not null, applied_at timestamptz
   )`,
  `create unique index if not exists exchange_profile_version_number on exchange_profile_version (profile_id, version)`,
  `create unique index if not exists exchange_profile_version_planned on exchange_profile_version (profile_id) where version is null`,
  `create table if not exists exchange_settings (
     agency_id uuid primary key,
     settings jsonb not null default '{}',
     updated_at timestamptz,
     updated_by text
   )`,
);
