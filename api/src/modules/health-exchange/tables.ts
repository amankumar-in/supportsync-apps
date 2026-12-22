// Tables beside the record types: the entries of an outside record, connected apps and their access, and what they read.
// Access codes, tokens and secrets are kept only as hashes.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists outside_item (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, record_id uuid not null, position integer not null, kind text not null, entry jsonb not null, restricted boolean not null default false,
     state text not null default 'open', object text, target_id uuid, reason text, decided_by text, decided_at timestamptz, unique (record_id, position))`,
  `create index if not exists outside_item_agency on outside_item (agency_id, record_id)`,
  `create index if not exists outside_item_target on outside_item (agency_id, target_id) where target_id is not null`,
  `create table if not exists fhir_app (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, name text not null, kind text not null, client_id text not null unique, secret_hash text, keys jsonb, redirect_uris jsonb not null default '[]', scopes text not null, launch_url text,
     organization_id uuid, purpose text, contact text, may_send boolean not null default false, status text not null default 'active', created_by text not null, created_at timestamptz not null, disabled_at timestamptz, last_used_at timestamptz)`,
  `create index if not exists fhir_app_agency on fhir_app (agency_id, status)`,
  `alter table fhir_app add column if not exists may_bulk boolean not null default false`,
  // One sign-in in progress: what the app asked for, then the code it exchanges once.
  `create table if not exists fhir_grant (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, app_id uuid not null, redirect_uri text not null, state text, challenge text not null, asked text not null, launch_member_id uuid, launch_user_id text, created_at timestamptz not null, expires_at timestamptz not null,
     code_hash text unique, code_expires_at timestamptz, used_at timestamptz, scopes text, member_id uuid, user_id text, account_id uuid, denied_at timestamptz)`,
  // One connection. The refresh token changes at each use; a used one coming back closes the connection.
  `create table if not exists fhir_token (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, app_id uuid not null, grant_id uuid, access_hash text not null unique, access_expires_at timestamptz not null, refresh_hash text unique, last_refresh_hash text, refresh_expires_at timestamptz,
     scopes text not null, member_id uuid, user_id text, account_id uuid, created_at timestamptz not null, last_used_at timestamptz, revoked_at timestamptz, revoked_reason text)`,
  `create index if not exists fhir_token_member on fhir_token (agency_id, member_id) where revoked_at is null`,
  `create table if not exists fhir_launch (hash text primary key, agency_id uuid not null, app_id uuid not null, member_id uuid, user_id text not null, expires_at timestamptz not null, used_at timestamptz)`,
  `create table if not exists fhir_assertion (agency_id uuid not null, jti text not null, expires_at timestamptz not null, primary key (agency_id, jti))`,
  `create table if not exists fhir_request (id bigserial primary key, agency_id uuid not null, app_id uuid, member_id uuid, at timestamptz not null, action text not null, resource text, status integer not null, results integer)`,
  `create index if not exists fhir_request_app on fhir_request (agency_id, app_id, at desc)`,
  // A record the member lets someone open once with a code.
  `create table if not exists share_code (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, member_id uuid not null, account_id uuid, code_hash text not null unique, shared_with text not null, created_at timestamptz not null, expires_at timestamptz not null, attempts integer not null default 0,
     opened_at timestamptz, opened_by text, view_hash text, view_expires_at timestamptz, cancelled_at timestamptz)`,
);
