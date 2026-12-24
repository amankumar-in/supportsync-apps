// What signing adds to its own tables (the signer, field and trail tables are in tables.ts). Additive only.
import { registerDdl } from '../../platform/ddl.js';
import './tables.js';

registerDdl(
  `alter table sig_signer add column if not exists role text not null default 'signer', add column if not exists message text, add column if not exists sees jsonb, add column if not exists wants jsonb,
     add column if not exists attached jsonb, add column if not exists identity_want text, add column if not exists host_id text, add column if not exists stepup_user text, add column if not exists meaning text, add column if not exists sample_at timestamptz, add column if not exists not_sent text`,
  // The consent basis as it was when this person signed (documents/basis.ts). Written once, with the signature.
  `alter table sig_signer add column if not exists basis jsonb`,
  `alter table sig_signer add column if not exists signature_style int`,
  // Set on a link given during a video visit: it ends with that visit.
  `alter table sig_signer add column if not exists visit_id uuid`,
  // Who is asked only when an answer says so, who waits some days before they are asked, and the code the sender tells somebody.
  `alter table sig_signer add column if not exists only_when jsonb, add column if not exists wait_days int, add column if not exists not_before timestamptz, add column if not exists access_hash text, add column if not exists proof jsonb`,
  // What a signer drew in a drawing box, and the payment a payment box started.
  `alter table sig_field add column if not exists image bytea, add column if not exists payment_id uuid, add column if not exists pay_url text`,
  `alter table sig_field add column if not exists name text, add column if not exists props jsonb`,
  // A question a signer asked inside the request, with the answer staff gave.
  `create table if not exists sig_question (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, request_id uuid not null, signer_id uuid not null,
     question text not null, asked_at timestamptz not null, answer text, answered_by text, answered_name text, answered_at timestamptz)`,
  `create index if not exists sig_question_idx on sig_question (agency_id, request_id, asked_at)`,
  // A staff member's own signature picture, kept to place by their own click after they enter their password.
  `create table if not exists sig_staff_signature (user_id text primary key, image bytea not null, saved_at timestamptz not null)`,
  // A link that makes a new request for each person who opens it.
  `create table if not exists sig_self_link (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, template_id uuid not null, token_hash text not null,
     active boolean not null default true, used int not null default 0, created_by text not null, created_at timestamptz not null)`,
  `create unique index if not exists sig_self_link_token_idx on sig_self_link (token_hash)`,
  // A staff sign-in handed to a signer: nothing but signing works until the staff member enters their password or PIN.
  `create table if not exists sig_lock (session_token text primary key, user_id text not null, agency_id uuid not null references agency(id) on delete cascade, at timestamptz not null)`,
);
// The newest hash of each agency's signing trail, copied once a day into the audit log.
registerDdl(`create table if not exists sig_anchor (agency_id uuid not null references agency(id) on delete cascade, day date not null, hash text not null, events bigint not null, at timestamptz not null, primary key (agency_id, day))`,
  `alter table sig_anchor add column if not exists kept boolean not null default false`);
// Requests made before the links stood beside the payload (`keys`).
registerDdl(`update o_signature_request set keys = coalesce((select jsonb_object_agg(k, v) from jsonb_each(payload) p(k, v) where k in ('kind', 'form_key', 'packet', 'packet_position', 'revokes', 'own_part2', 'self_link', 'batch', 'renews') and v <> 'null'::jsonb), '{}'::jsonb) where keys is null and jsonb_typeof(payload) = 'object' and sensitive_tags is null`);
