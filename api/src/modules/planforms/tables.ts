// The plan's blank forms as published, kept once for all agencies with their fingerprint, so a form is always filled on
// the exact edition its field map was made for.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists plan_form_blank (
     form_set text not null, form_id text not null, sha256 text not null, bytes bytea not null, fetched_at timestamptz not null default now(), source text not null,
     primary key (form_set, form_id))`,
  `create table if not exists plan_form_edition_check (
     form_set text not null, form_id text not null, checked_at timestamptz not null default now(), matches boolean not null, found_sha256 text, message text,
     primary key (form_set, form_id))`,
  // Blanks an agency adds for a plan whose forms have no field map. One row is one edition and never changes: a form keeps the edition it was made on, and a new edition is a new row.
  ...['agency_id uuid references agency(id) on delete cascade', 'payer_id uuid', 'title text', 'kind text', 'number text', 'edition text', 'language text', 'file_name text', 'mime text', 'added_by_name text', 'checked_on date', 'checked_by_name text', 'replaces text', 'retired_at timestamptz'].map((c) => `alter table plan_form_blank add column if not exists ${c}`),
  `create index if not exists plan_form_blank_payer_idx on plan_form_blank (agency_id, payer_id) where agency_id is not null`,
);
