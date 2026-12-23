// Tables the forms module owns besides its record types. Additive only.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists form_comment (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, response_id uuid not null, by_id text not null, by_name text not null, at timestamptz not null, body text not null)`,
  `create index if not exists form_comment_of on form_comment (agency_id, response_id, at)`,
  // Questions and sections kept once and reused; a form remembers which revision it took.
  `create table if not exists form_block (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, kind text not null, content jsonb not null, revision int not null default 1, updated_at timestamptz not null, updated_by text not null, deleted_at timestamptz)`,
  // A private link to one assignment or one form: only the hash of its token is kept, with the check it asks and how often that failed.
  `create table if not exists form_link (token_hash text primary key, agency_id uuid not null references agency(id) on delete cascade, kind text not null, target_id uuid not null, identity_check text not null default 'none', code_hash text, attempts int not null default 0, expires_at timestamptz not null, created_by text not null, created_at timestamptz not null)`,
  `create index if not exists form_link_of on form_link (agency_id, kind, target_id)`,
  `alter table form_link add column if not exists session_hash text`,
  // Made to be handed to the person on a staff device: opening it locks the staff sign-in until they enter their password.
  `alter table form_link add column if not exists kiosk boolean not null default false`,
);
