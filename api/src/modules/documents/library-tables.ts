// Tables of the document library: sharing, links, requests, locks, comments, shortcuts, uploads in parts and the
// unfiled queue. Additive only.
import { registerDdl } from '../../platform/ddl.js';
import './tables.js'; // Its statements change tables that this file makes first.

registerDdl(
  // One grant per file or folder and per person, role, team or the whole agency. Rights flow down folders.
  `create table if not exists doc_grant (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, target_type text not null, target_id uuid not null,
     who_type text not null, who_id text not null, level text not null, created_by text, created_at timestamptz not null default now())`,
  `create unique index if not exists doc_grant_one on doc_grant (target_type, target_id, who_type, who_id)`,
  `create index if not exists doc_grant_who on doc_grant (agency_id, who_type, who_id)`,
  // A category with lines here opens only to the people, roles and teams named (and to whoever added a document).
  `create table if not exists doc_category_access (agency_id uuid not null references agency(id) on delete cascade, category text not null, who_type text not null, who_id text not null, created_by text, created_at timestamptz not null, primary key (agency_id, category, who_type, who_id))`,
  // A link someone outside the agency can open ('view'), or upload into without seeing anything ('request').
  `create table if not exists doc_public_link (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null, target_type text not null, target_id uuid not null,
     token_hash text not null unique, title text, member_id uuid, password_hash text, expires_at timestamptz not null, no_download boolean not null default false, watermark boolean not null default false,
     opens integer not null default 0, uploads integer not null default 0, last_used_at timestamptz, created_by text, created_at timestamptz not null, revoked_at timestamptz)`,
  `create index if not exists doc_public_link_target on doc_public_link (agency_id, target_type, target_id)`,
  `create table if not exists doc_access_request (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, target_type text not null, target_id uuid not null,
     user_id text not null, note text, status text not null default 'pending', decided_by text, decided_at timestamptz, created_at timestamptz not null)`,
  `create unique index if not exists doc_access_request_open on doc_access_request (target_type, target_id, user_id) where status = 'pending'`,
  `create table if not exists doc_shortcut (
     agency_id uuid not null references agency(id) on delete cascade, document_id uuid not null, folder_id uuid not null, created_by text, created_at timestamptz not null default now(), primary key (document_id, folder_id))`,
  // A lock ends by itself at `until`; a check-out stays until it is checked in.
  `create table if not exists doc_lock (
     document_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, kind text not null default 'lock', user_id text not null, until timestamptz, note text, created_at timestamptz not null)`,
  `create table if not exists doc_comment (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, document_id uuid not null, parent_id uuid,
     body text not null, mentions text[] not null default '{}', page integer, created_by text not null, created_at timestamptz not null, resolved_by text, resolved_at timestamptz)`,
  `create index if not exists doc_comment_doc on doc_comment (agency_id, document_id, created_at)`,
  // A file too big or too fragile to send in one request arrives in parts; parts left for a day are removed.
  `create table if not exists doc_upload (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, name text not null, size bigint not null,
     received bigint not null default 0, fields jsonb not null default '{}', created_at timestamptz not null)`,
  // Files without a home yet: scans, faxes, email, uploads and dictation text.
  `create table if not exists doc_intake (
     document_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, source text not null, sender text, cover jsonb,
     received_at timestamptz not null, filed_at timestamptz, filed_by text, needs_check boolean not null default false)`,
  `create index if not exists doc_intake_open on doc_intake (agency_id, received_at) where filed_at is null`,
  // What a category asks for and where its files stand in a member's, organization's, staff member's or claim's folders.
  `create table if not exists doc_category_setup (
     agency_id uuid not null references agency(id) on delete cascade, category text not null, required_fields text[] not null default '{}', folders jsonb not null default '{}', label text, primary key (agency_id, category))`,
  `create table if not exists doc_tag_color (agency_id uuid not null references agency(id) on delete cascade, tag text not null, color text not null, primary key (agency_id, tag))`,
  // A small picture of one file content, made once. The bytes are those of the file it was made from, so it is read only through a document the person may open.
  `create table if not exists doc_thumb (agency_id uuid not null references agency(id) on delete cascade, sha256 text not null, image bytea, primary key (agency_id, sha256))`,
  // Scans waiting to be read for search text, one at a time.
  `create table if not exists doc_ocr (document_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, sha256 text not null, status text not null default 'waiting', queued_at timestamptz not null, done_at timestamptz)`,
  // A link is for anyone who has it, or for the people it names ('invited'), who prove their address with a code.
  `alter table doc_public_link add column if not exists audience text not null default 'anyone'`,
  // The to-do of a member that a file sent through this link answers.
  `alter table doc_public_link add column if not exists todo_id uuid`,
  `create table if not exists doc_link_guest (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, link_id uuid not null references doc_public_link(id) on delete cascade, email text not null,
     code_hash text, code_until timestamptz, code_sent_at timestamptz, tries integer not null default 0, session_hash text, session_until timestamptz, opens integer not null default 0, last_opened_at timestamptz)`,
  `create unique index if not exists doc_link_guest_one on doc_link_guest (link_id, email)`,
  // What each person wants to hear about a folder and what is under it.
  `create table if not exists doc_folder_watch (
     agency_id uuid not null references agency(id) on delete cascade, folder_id uuid not null, user_id text not null, events text[] not null, primary key (folder_id, user_id))`,
  // One scanner folder or fax service that may hand in files. Only the hash of its key is kept.
  `create table if not exists doc_intake_key (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, source text not null, key_hash text not null unique, user_id text not null, created_at timestamptz not null,
     last_used_at timestamptz, files integer not null default 0, revoked_at timestamptz)`,
  // A file the virus scanner stopped: who sent it and what was found. The file itself lies outside the store and no route opens it.
  `create table if not exists doc_quarantine (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text, sha256 text not null, size bigint not null, found text, scanner text not null, sent_by text, at timestamptz not null, removed_at timestamptz, removed_by text)`,
  `alter table doc_blob add column if not exists verified_at timestamptz`,
  `alter table doc_blob add column if not exists mismatch_at timestamptz`,
);
