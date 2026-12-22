// Tables beside the time records: who uses the clock, every change to an entry, comments, correction requests, decisions on meal
// periods, payroll files, and reminders already sent.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists time_person (
     agency_id uuid not null, user_id text not null, clock boolean not null default false, exempt boolean not null default false, payroll_id text, waiver_first_on date, waiver_second_on date, updated_by text, updated_at timestamptz, primary key (agency_id, user_id))`,
  // One running entry per person, whatever two browsers do at the same moment.
  `create unique index if not exists time_entry_one_open on o_time_entry (agency_id, user_id) where status = 'open' and deleted_at is null`,
  `create index if not exists time_entry_person_day on o_time_entry (agency_id, user_id, day)`,
  `create unique index if not exists time_card_one on o_time_card (agency_id, user_id, period_start) where deleted_at is null`,
  `create index if not exists staff_time_person_day on o_staff_time (agency_id, user_id, date)`,
  `create unique index if not exists funding_source_one_per_plan on o_funding_source (agency_id, payer_id) where type = 'medi_cal_plan' and system_created and deleted_at is null`,
  `create table if not exists time_change (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, entry_id uuid not null, user_id text not null, action text not null, before jsonb, after jsonb, reason text not null, by_id text not null, by_name text not null, at timestamptz not null)`,
  `create index if not exists time_change_entry on time_change (agency_id, entry_id)`,
  `create table if not exists time_comment (id uuid primary key default gen_random_uuid(), agency_id uuid not null, entry_id uuid not null, by_id text not null, by_name text not null, text text not null, at timestamptz not null)`,
  `create index if not exists time_comment_entry on time_comment (agency_id, entry_id)`,
  `create table if not exists time_request (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, user_id text not null, entry_id uuid, action text not null, day date not null, kind text, start_at timestamptz, end_at timestamptz, place text, reason text not null,
     status text not null default 'pending', decided_by text, decided_by_name text, decided_at timestamptz, note text, created_at timestamptz not null)`,
  `create index if not exists time_request_person on time_request (agency_id, user_id, status)`,
  `create table if not exists time_meal (agency_id uuid not null, user_id text not null, day date not null, premium boolean not null, note text, by_id text not null, by_name text not null, at timestamptz not null, primary key (agency_id, user_id, day))`,
  `create table if not exists time_export (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, kind text not null, period_start date not null, period_end date not null, rows integer not null, people integer not null, csv text not null, by_id text not null, by_name text not null, at timestamptz not null)`,
  `create index if not exists time_export_agency on time_export (agency_id, at desc)`,
  `create table if not exists time_notice (agency_id uuid not null, key text not null, at timestamptz not null, primary key (agency_id, key))`,
  `create table if not exists time_off_allowance (agency_id uuid not null, user_id text not null, type text not null, year integer not null, hours numeric(7,2) not null, updated_by text not null, updated_at timestamptz not null, primary key (agency_id, user_id, type, year))`,
  `create table if not exists time_run (agency_id uuid primary key, ran_on date not null)`,
);
