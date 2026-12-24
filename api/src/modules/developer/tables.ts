// Tables of the agency's API: keys and their secrets, calls and limits, jobs, events and what was delivered. Secrets of keys are kept as hashes; the signing secret of a
// webhook is sealed with the agency's own key, because each delivery is signed with it.
import { registerDdl } from '../../platform/ddl.js';

const agency = 'agency_id uuid not null references agency(id) on delete cascade';
registerDdl(
  `create table if not exists api_key (
     id uuid primary key default gen_random_uuid(), ${agency}, name text not null, purpose text not null, kind text not null default 'key', organization_id uuid, contact text, scopes jsonb not null, asked jsonb, networks text[] not null default '{}', expires_on date,
     state text not null, created_by text not null, created_by_name text not null, created_at timestamptz not null, decided_by text, decided_by_name text, decided_at timestamptz, decline_reason text, ended_at timestamptz, ended_by_name text, end_reason text, last_used_at timestamptz, last_ip text, warned_on date)`,
  `create index if not exists api_key_agency on api_key (agency_id, state)`,
  `create table if not exists api_secret (id uuid primary key default gen_random_uuid(), ${agency}, key_id uuid not null references api_key(id) on delete cascade, hash text not null unique, shown text not null, created_at timestamptz not null, ends_at timestamptz, last_used_at timestamptz)`,
  `create index if not exists api_secret_key on api_secret (key_id)`,
  `create table if not exists api_minute (${agency}, who text not null, minute timestamptz not null, n integer not null, primary key (agency_id, who, minute))`,
  `create table if not exists api_usage (${agency}, key_id uuid not null references api_key(id) on delete cascade, day date not null, calls integer not null default 0, refused integer not null default 0, limited integer not null default 0, failed integer not null default 0, records bigint not null default 0, primary key (agency_id, key_id, day))`,
  `create table if not exists api_call (id uuid primary key, ${agency}, key_id uuid references api_key(id) on delete cascade, at timestamptz not null, method text not null, path text not null, object text, status integer not null, code text, records integer, ms integer not null)`,
  `create index if not exists api_call_agency on api_call (agency_id, at desc)`,
  `create index if not exists api_call_key on api_call (key_id, at desc)`,
  `create table if not exists api_once (${agency}, key_id uuid not null references api_key(id) on delete cascade, token text not null, digest text not null, object text, record_id uuid, at timestamptz not null, primary key (key_id, token))`,
  `create table if not exists api_job (id uuid primary key default gen_random_uuid(), ${agency}, key_id uuid not null references api_key(id) on delete cascade, object text not null, mode text not null, match_field text, state text not null default 'queued', total integer not null, done integer not null default 0, failed integer not null default 0,
     body bytea, results jsonb not null default '[]', imports uuid[] not null default '{}', problem text, created_at timestamptz not null, started_at timestamptz, lease_until timestamptz, finished_at timestamptz)`,
  `create index if not exists api_job_state on api_job (state, created_at)`,
  `create table if not exists api_event (id uuid primary key default gen_random_uuid(), ${agency}, n bigint generated always as identity, event text not null, object text not null, record_id uuid not null, at timestamptz not null)`,
  `create index if not exists api_event_agency on api_event (agency_id, n)`,
  `create table if not exists api_webhook (id uuid primary key default gen_random_uuid(), ${agency}, name text not null, url text not null, organization_id uuid, own_system boolean not null default false, events text[] not null, secret bytea not null, old_secret bytea, old_until timestamptz,
     state text not null default 'on', paused_why text, created_by text not null, created_by_name text not null, created_at timestamptz not null, updated_at timestamptz not null, last_ok_at timestamptz, failing_since timestamptz, deleted_at timestamptz)`,
  `create index if not exists api_webhook_agency on api_webhook (agency_id) where deleted_at is null`,
  `create table if not exists api_delivery (id uuid primary key default gen_random_uuid(), ${agency}, webhook_id uuid not null references api_webhook(id) on delete cascade, event_id uuid not null, event text not null, object text not null, record_id uuid, event_at timestamptz not null, state text not null default 'waiting', tries integer not null default 0,
     next_at timestamptz, lease_until timestamptz, status integer, problem text, by_name text, created_at timestamptz not null, finished_at timestamptz)`,
  `create index if not exists api_delivery_due on api_delivery (next_at) where state = 'waiting'`,
  `create index if not exists api_delivery_list on api_delivery (agency_id, created_at desc)`,
  `create index if not exists api_delivery_hook on api_delivery (webhook_id, created_at desc)`,
  `create table if not exists api_attempt (id uuid primary key default gen_random_uuid(), ${agency}, delivery_id uuid not null references api_delivery(id) on delete cascade, n integer not null, at timestamptz not null, status integer, problem text, ms integer not null, by_name text)`,
  `create index if not exists api_attempt_delivery on api_attempt (delivery_id, n)`,
);
