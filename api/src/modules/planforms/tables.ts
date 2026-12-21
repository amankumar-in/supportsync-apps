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
);
