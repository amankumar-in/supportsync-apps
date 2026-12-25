// Tables the compliance module owns besides its record types. Additive only.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists privacy_affected (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, incident_id uuid not null, member_id uuid not null,
     found_by text not null, added_by text not null, added_at timestamptz not null, method text, sent_on date, sent_by text, sent_by_name text, document_id uuid, unique (incident_id, member_id))`,
  // A member found after the breach decision keeps the day they were found and why.
  `alter table privacy_affected add column if not exists found_on date, add column if not exists found_why text`,
  // One row for each record that could answer a records request. state: included, withheld (by a licensed reviewer), hidden (the
  // visibility rule keeps it from a representative; staff see why, the requester never does) or left_out (staff narrowed the request).
  `create table if not exists records_request_item (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, request_id uuid not null,
     object text not null, record_id uuid not null, section text not null, label text not null, item_date date, sensitive boolean not null default false,
     state text not null default 'included', state_reason text, asked_by text, asked_by_name text, asked_reason text,
     reviewer_id text, reviewer_name text, reviewer_license text, ground text, blocking_exception text, decided_at timestamptz,
     second_reviewer_name text, second_decision text, second_reason text, second_at timestamptz, released boolean not null default false,
     unique (request_id, object, record_id))`,
  `alter table records_request_item add column if not exists ground_code text`,
  // Sensitive tags of the record: its line is shown only to people who may open it (platform/sensitive.ts).
  `alter table records_request_item add column if not exists tags text[]`,
  `create index if not exists records_request_item_idx on records_request_item (agency_id, request_id, section, item_date)`,
  `create table if not exists policy_ack (
     agency_id uuid not null references agency(id) on delete cascade, policy_id uuid not null, version text not null, user_id text not null, user_name text not null, at timestamptz not null, primary key (policy_id, version, user_id))`,
  // What was on file when an incident opened: audit entries and record versions, kept as they were, with a fingerprint. Rows are only added.
  `create table if not exists privacy_evidence (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, incident_id uuid not null,
     taken_at timestamptz not null, taken_by_name text not null, why text not null, from_at timestamptz, to_at timestamptz, events integer not null, versions integer not null, cut boolean not null default false, sha256 text not null, content jsonb not null)`,
  `create index if not exists privacy_evidence_idx on privacy_evidence (agency_id, incident_id, taken_at)`,
  // The charts of an audit, with the reviewer's answers by the position of the question.
  `create table if not exists chart_audit_chart (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, audit_id uuid not null, episode_id uuid not null, member_id uuid not null, staff_id text, program_id uuid,
     answers jsonb not null default '{}', findings text, score numeric, reviewed_at timestamptz, reviewed_by text, reviewed_by_name text, added_at timestamptz not null, unique (audit_id, episode_id))`,
  `create index if not exists chart_audit_chart_idx on chart_audit_chart (agency_id, audit_id)`,
  `alter table privacy_affected add column if not exists safe_note text`, `alter table privacy_affected add column if not exists substitute boolean not null default false`,
);
