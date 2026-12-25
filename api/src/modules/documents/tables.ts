// Tables the documents module owns besides its record types. Additive only.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  // One row per distinct file content an agency holds. The bytes live on disk under UPLOAD_DIR/<agency>/<hash>.
  `create table if not exists doc_blob (
     agency_id uuid not null references agency(id) on delete cascade, sha256 text not null, size bigint not null, mime text not null,
     scan_status text not null default 'not_scanned', scan_detail text, created_at timestamptz not null, primary key (agency_id, sha256))`,
  `create table if not exists doc_version (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, document_id uuid not null,
     version integer not null, sha256 text not null, size bigint not null, mime text not null, name text not null, note text,
     restored_from integer, created_by text, created_at timestamptz not null)`,
  `create unique index if not exists doc_version_idx on doc_version (document_id, version)`,
  `create table if not exists doc_link (
     agency_id uuid not null references agency(id) on delete cascade, document_id uuid not null, object text not null, record_id uuid not null,
     created_by text, created_at timestamptz not null, primary key (document_id, object, record_id))`,
  `create index if not exists doc_link_record_idx on doc_link (agency_id, object, record_id)`,
  `create table if not exists doc_text (
     document_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, content text not null default '',
     tsv tsvector, extracted_with text, updated_at timestamptz not null)`,
  `create index if not exists doc_text_tsv_idx on doc_text using gin (tsv)`,
  // An administrator said that a file which names a member is the agency's own after all.
  `alter table doc_text add column if not exists agency_kept_at timestamptz`,
  `alter table doc_text add column if not exists agency_kept_by text`,
  `create table if not exists doc_template_version (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, template_id uuid not null,
     version integer not null, snapshot jsonb not null, note text, created_by text, created_at timestamptz not null)`,
  `create unique index if not exists doc_template_version_idx on doc_template_version (template_id, version)`,
  // A form filled in by the software and waiting for a person to check it. Rejected drafts are kept.
  `create table if not exists doc_draft (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, template_id uuid not null,
     template_version integer not null, mapping_version integer not null, version integer not null default 1, previous_draft_id uuid,
     document_id uuid, final_document_id uuid, blank_sha256 text not null, source_snapshot jsonb not null, source_hash text not null,
     status text not null default 'draft', fields jsonb not null default '[]', staff_entries jsonb not null default '{}', attestations jsonb not null default '{}',
     object text, record_id uuid, member_id uuid, episode_id uuid, created_by text, created_at timestamptz not null,
     reviewed_by text, reviewed_at timestamptz, review_note text)`,
  `create index if not exists doc_draft_idx on doc_draft (agency_id, status, created_at desc)`,
  `create table if not exists sig_signer (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, request_id uuid not null,
     kind text not null, name text not null, email text, phone text, member_id uuid, contact_id uuid, user_id text, relationship text,
     position integer not null default 1, status text not null default 'waiting', language text not null default 'en',
     token_hash text, token_expires_at timestamptz, in_person_host text, identity_check text not null default 'none', identity_verified_at timestamptz,
     identity_attempts integer not null default 0, check_tries integer not null default 0, explained_at timestamptz, staff_explain_needed boolean not null default false,
     staff_explained_by text, staff_explained_note text, consent_at timestamptz, viewed_at timestamptz, signed_at timestamptz, method text,
     signature_sha256 text, signature_image text, signature_text text, ip text, user_agent text, decline_reason text, verbal jsonb,
     last_notified_at timestamptz, created_at timestamptz not null)`,
  `create index if not exists sig_signer_request_idx on sig_signer (agency_id, request_id, position)`,
  `create unique index if not exists sig_signer_token_idx on sig_signer (token_hash) where token_hash is not null`,
  `create table if not exists sig_field (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, request_id uuid not null,
     signer_id uuid not null, type text not null, page integer not null, x numeric not null, y numeric not null, w numeric not null, h numeric not null,
     required boolean not null default true, label text, value text, filled_at timestamptz)`,
  `create index if not exists sig_field_request_idx on sig_field (request_id)`,
  `alter table sig_field add column if not exists choice text`,
  `alter table sig_signer add column if not exists wants_paper_at timestamptz`,
  // Every signing event, each carrying the hash of the one before it (one chain per agency). Never updated or deleted.
  `create table if not exists sig_event (
     id bigserial primary key, agency_id uuid not null references agency(id) on delete cascade, request_id uuid not null, signer_id uuid,
     kind text not null, body jsonb not null default '{}', at timestamptz not null, prev_hash text not null, hash text not null)`,
  `create index if not exists sig_event_request_idx on sig_event (agency_id, request_id, id)`,
  `create table if not exists sig_code (
     signer_id uuid primary key, code_hash text not null, expires_at timestamptz not null, attempts integer not null default 0)`,
  `create table if not exists doc_reminder_log (document_id uuid not null, kind text not null, at timestamptz not null, primary key (document_id, kind))`,
  // Messages waiting to be sent by the messaging module (same shape the scheduling module uses).
  `create table if not exists outbox_message (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, channel text not null, "to" text not null,
     subject text, body text not null, status text not null default 'queued', related_event_id uuid, related_object text, related_id uuid, member_id uuid,
     user_id text, kind text, attachments jsonb not null default '[]', meta jsonb not null default '{}', send_after timestamptz,
     created_at timestamptz not null default now(), sent_at timestamptz, error text)`,
);
