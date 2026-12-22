// The wording behind consent forms: who approved the English text, and each translation with who made it and who approved it.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  // One row per form and language. An approval holds only for the exact text it was given for (approved_hash).
  `create table if not exists consent_text (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, form_key text not null, language text not null,
     texts jsonb not null default '{}', source text, translator_name text, translator_qualification text, publication text,
     approved_by_name text, approved_on date, approved_hash text, approved_user text, approved_at timestamptz, saved_by text, saved_at timestamptz not null)`,
  `create unique index if not exists consent_text_idx on consent_text (agency_id, form_key, language)`,
);
