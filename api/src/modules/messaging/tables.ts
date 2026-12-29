// Tables the communications module owns besides its record types (conversation, message_queue,
// message_template, broadcast). Created at start-up, additive only.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  // ----- Delivery queue (shared with other modules; scheduling may have created it first with its own column names) -----
  `create table if not exists outbox_message (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, channel text not null,
     "to" text, to_address text, subject text, body text not null, status text not null default 'queued', error text, provider_id text,
     related_object text, related_id uuid, related_event_id uuid, member_id uuid, user_id text, kind text,
     attachments jsonb not null default '[]', meta jsonb not null default '{}', send_after timestamptz, scheduled_at timestamptz,
     sent_at timestamptz, delivered_at timestamptz, created_by text, created_at timestamptz not null default now(),
     attempts integer not null default 0, next_attempt_at timestamptz)`,
  ...['to_address text', 'subject text', 'error text', 'provider_id text', 'related_object text', 'related_id uuid', 'member_id uuid', 'user_id text', 'kind text',
    `attachments jsonb not null default '[]'`, `meta jsonb not null default '{}'`, 'send_after timestamptz', 'scheduled_at timestamptz', 'sent_at timestamptz', 'delivered_at timestamptz',
    'created_by text', 'attempts integer not null default 0', 'next_attempt_at timestamptz'].map((column) => `alter table outbox_message add column if not exists ${column}`),
  // An email may carry copies and its formatted form.
  ...[`cc jsonb not null default '[]'`, `bcc jsonb not null default '[]'`, 'html text'].map((column) => `alter table outbox_message add column if not exists ${column}`),
  `alter table outbox_message alter column "to" drop not null`,
  `create index if not exists outbox_message_due_idx on outbox_message (status, next_attempt_at) where status = 'queued'`,
  `create index if not exists outbox_message_provider_idx on outbox_message (provider_id) where provider_id is not null`,
  `create index if not exists outbox_message_address_idx on outbox_message (agency_id, channel, to_address, created_at)`,

  // ----- Conversations -----
  `create table if not exists msg_message (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, thread_id uuid not null,
     direction text not null, channel text not null, author_kind text not null default 'staff', author_user_id text, author_ref_id uuid, author_name text, on_behalf_of text,
     recipient_participant_id uuid, to_address text, from_address text, subject text, body text not null default '', outside_body text,
     status text not null default 'sent', purpose text, urgent_reason text, reasons jsonb not null default '[]', outbox_id uuid, template_id uuid,
     attachments jsonb not null default '[]', mentions text[] not null default '{}', meta jsonb not null default '{}',
     scheduled_at timestamptz, sent_at timestamptz, delivered_at timestamptz, created_at timestamptz not null, deleted_at timestamptz)`,
  // When the person opened a secure message in the member app.
  `alter table msg_message add column if not exists read_at timestamptz`,
  // When the first staff member opened a message that came in.
  `alter table msg_message add column if not exists staff_opened_at timestamptz`,
  // The AI may not read it (a restricted conversation, or the agency turned AI off), so only its words were checked for danger. Said until somebody has opened it (staff_opened_at).
  `alter table msg_message add column if not exists words_only boolean not null default false`,
  `create index if not exists msg_message_words_only_idx on msg_message (thread_id) where words_only and staff_opened_at is null`,
  // The case that an answered call from the member, or from who speaks for them, counts for as a contact (casework/standing.ts). Empty for every other message.
  `alter table msg_message add column if not exists contact_episode_id uuid`,
  `create index if not exists msg_message_contact_idx on msg_message (contact_episode_id, created_at) where contact_episode_id is not null`,
  // Copies: [{name, address, object?, id?, userId?}]. `doc` and `quoted` hold formatted words as known parts (rich-text.ts), never HTML.
  ...[`cc jsonb not null default '[]'`, `bcc jsonb not null default '[]'`, 'doc jsonb', 'quoted jsonb'].map((column) => `alter table msg_message add column if not exists ${column}`),
  // Mail to a person's own address: only they read it, and whoever got approved access (COMM-276).
  `alter table o_conversation add column if not exists private_to text`,
  `create index if not exists msg_message_thread_idx on msg_message (thread_id, created_at)`,
  `create index if not exists msg_message_search_idx on msg_message using gin (to_tsvector('simple', coalesce(subject, '') || ' ' || body))`,
  `create index if not exists msg_message_outbox_idx on msg_message (outbox_id) where outbox_id is not null`,
  // An email whose words stay here: the email carries only a link, the person opens it with a password, and it ends.
  `create table if not exists msg_secure_email (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, message_id uuid not null unique references msg_message(id) on delete cascade,
     token_hash text not null unique, password_hash text not null, expires_at timestamptz not null, revoked_at timestamptz, opens integer not null default 0, last_opened_at timestamptz, created_at timestamptz not null)`,
  `create table if not exists msg_participant (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, thread_id uuid not null,
     kind text not null, user_id text, ref_object text, ref_id uuid, name text not null, phone text, email text, about_member_id uuid,
     is_primary boolean not null default false, follower boolean not null default true, last_read_at timestamptz, mentioned_at timestamptz, created_at timestamptz not null)`,
  `create index if not exists msg_participant_thread_idx on msg_participant (thread_id)`,
  `create index if not exists msg_participant_user_idx on msg_participant (agency_id, user_id) where user_id is not null`,
  `create index if not exists msg_participant_ref_idx on msg_participant (agency_id, ref_object, ref_id)`,
  `create table if not exists msg_thread_link (
     agency_id uuid not null, thread_id uuid not null, object text not null, record_id uuid not null, name text, created_by text, created_at timestamptz not null,
     primary key (thread_id, object, record_id))`,
  `create index if not exists msg_thread_link_record_idx on msg_thread_link (agency_id, object, record_id)`,
  // The linked record is a restricted episode: the conversation stays sensitive while the link stands (COMM-111).
  `alter table msg_thread_link add column if not exists keeps_sensitive boolean not null default false`,
  `create table if not exists msg_presence (
     agency_id uuid not null, thread_id uuid not null, user_id text not null, user_name text, state text not null, at timestamptz not null, primary key (thread_id, user_id))`,

  // What somebody is still writing: one answer per person and conversation, and any number of new messages. A shared one is written by the whole team inbox.
  `create table if not exists msg_draft (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, thread_id uuid, user_id text not null, shared boolean not null default false,
     content jsonb not null default '{}', preview text, version integer not null default 1, updated_by text, updated_at timestamptz not null, created_at timestamptz not null)`,
  `create unique index if not exists msg_draft_reply_idx on msg_draft (thread_id, user_id) where thread_id is not null`,
  `create index if not exists msg_draft_user_idx on msg_draft (agency_id, user_id, updated_at desc)`,

  // ----- Permission, ownership and opt-out -----
  `create table if not exists msg_address (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, channel text not null, address text not null,
     person_object text not null, person_id uuid not null, verified_at timestamptz, verified_by text, verified_how text, created_at timestamptz not null,
     unique (agency_id, channel, address, person_object, person_id))`,
  // What a person agreed to for one number or address. A row is never edited: a change ends it and adds the next one.
  `create table if not exists msg_agreement (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, person_object text not null, person_id uuid not null, member_id uuid,
     channel text not null, address text not null, basis text not null, topics text[] not null default '{}', how text not null, document_id uuid, consent_id uuid, note text, agreed_on date not null,
     recorded_by text, created_at timestamptz not null, ended_at timestamptz, ended_by text, ended_why text)`,
  `create index if not exists msg_agreement_person_idx on msg_agreement (agency_id, person_object, person_id, channel)`,
  `create unique index if not exists msg_agreement_open_idx on msg_agreement (agency_id, person_object, person_id, channel, address) where ended_at is null`,
  // The agency's texting numbers (numbers.ts). One number belongs to one agency.
  `create table if not exists msg_number (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, label text not null, address text not null, toll_free boolean not null default false, queue_id uuid,
     registration text not null default 'not_started', free_to_member text not null default 'unknown', free_proof text, answers_keywords boolean not null default false, is_main boolean not null default false,
     retired_at timestamptz, updated_by text, updated_at timestamptz not null, created_at timestamptz not null)`,
  `create unique index if not exists msg_number_address_idx on msg_number (address) where retired_at is null`,
  `create unique index if not exists msg_number_main_idx on msg_number (agency_id) where is_main and retired_at is null`,
  `create table if not exists msg_optout (
     agency_id uuid not null references agency(id) on delete cascade, channel text not null, address text not null, opted_out_at timestamptz not null,
     keyword text, source text, primary key (agency_id, channel, address))`,
  `create table if not exists msg_consent_log (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, channel text not null, address text not null, action text not null, keyword text,
     people jsonb not null default '[]', honor_by date, applied_at timestamptz, source text, created_by text, created_at timestamptz not null)`,
  `alter table msg_consent_log add column if not exists method text`,
  `create index if not exists msg_consent_log_idx on msg_consent_log (agency_id, created_at desc)`,
  `create table if not exists msg_block_log (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, channel text not null, to_address text, person_object text, person_id uuid, member_id uuid,
     thread_id uuid, message_id uuid, broadcast_id uuid, purpose text, outcome text not null, reasons jsonb not null default '[]', checks jsonb not null default '[]',
     created_by text, created_at timestamptz not null)`,
  `alter table msg_block_log add column if not exists related_object text, add column if not exists related_id uuid, add column if not exists template_id uuid`,
  `create index if not exists msg_block_log_idx on msg_block_log (agency_id, created_at desc)`,
  `create index if not exists msg_block_log_member_idx on msg_block_log (agency_id, member_id)`,

  // ----- Rules, personal settings -----
  `create table if not exists msg_rule (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, position integer not null default 0,
     active boolean not null default true, "when" jsonb not null default '{}', "then" jsonb not null default '{}', matched_count integer not null default 0, last_matched_at timestamptz,
     created_by text, created_at timestamptz not null)`,
  // Every wording a template has had, with who wrote, translated and approved it (template-versions.ts).
  `create table if not exists msg_template_version (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, template_id uuid not null, number integer not null, state text not null, subject text, body text not null, purpose text not null,
     written_by text, written_at timestamptz not null, decided_by text, decided_at timestamptz, note text, translator_name text, translator_qualification text, counsel_name text, offers_checked jsonb not null default '[]', longest integer)`,
  `alter table msg_template_version add column if not exists told_at timestamptz`,
  // Approved for a later day: from then on it is the wording in use.
  `alter table msg_template_version add column if not exists starts_on date`,
  `create index if not exists msg_template_version_idx on msg_template_version (template_id, number)`,
  // Members who were told that texts are not encrypted and want the details in them all the same (text-details.ts).
  `create table if not exists msg_text_detail (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, how text not null, language text not null, words text not null, version_id uuid,
     shown_at timestamptz not null, shown_by text, ended_at timestamptz, ended_by text, ended_why text)`,
  `create index if not exists msg_text_detail_idx on msg_text_detail (agency_id, member_id) where ended_at is null`,
  // Messages from these numbers and addresses go straight to spam.
  `create table if not exists msg_blocked_sender (
     agency_id uuid not null references agency(id) on delete cascade, channel text not null, address text not null, blocked_by text, created_at timestamptz not null, primary key (agency_id, channel, address))`,
  `create table if not exists msg_user_setting (
     agency_id uuid not null references agency(id) on delete cascade, user_id text not null, signature text, out_of_office jsonb not null default '{}',
     notify jsonb not null default '{}', digest_sent_at timestamptz, push_subscriptions jsonb not null default '[]', updated_at timestamptz, primary key (agency_id, user_id))`,
  `alter table msg_user_setting add column if not exists hourly_sent_at timestamptz`,
  // The signature with its formatting, and how long a message can be taken back after Send.
  `alter table msg_user_setting add column if not exists signature_doc jsonb`,
  `alter table msg_user_setting add column if not exists reply_signature_doc jsonb`,
  `alter table msg_user_setting add column if not exists undo_seconds integer`,
  // Signatures a person keeps and picks from while writing (COMM-046).
  `alter table msg_user_setting add column if not exists named_signatures jsonb`,

  // ----- Broadcast results -----
  `create table if not exists msg_broadcast_recipient (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, broadcast_id uuid not null, person_object text not null, person_id uuid not null, name text,
     address text, language text, status text not null default 'pending', reasons jsonb not null default '[]', body text, outbox_id uuid, send_at timestamptz, sent_at timestamptz,
     unique (broadcast_id, person_object, person_id))`,
  `create index if not exists msg_broadcast_recipient_idx on msg_broadcast_recipient (broadcast_id, status)`,

  // ----- Staff chat -----
  `create table if not exists chat_channel (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null, name text, topic text,
     team_id uuid, program_id uuid, is_private boolean not null default false, dm_key text, archived_at timestamptz, created_by text, created_at timestamptz not null, last_message_at timestamptz)`,
  `create unique index if not exists chat_channel_dm_idx on chat_channel (agency_id, dm_key) where dm_key is not null`,
  `create table if not exists chat_member (
     channel_id uuid not null references chat_channel(id) on delete cascade, agency_id uuid not null, user_id text not null, last_read_at timestamptz, muted boolean not null default false,
     joined_at timestamptz not null, primary key (channel_id, user_id))`,
  `create index if not exists chat_member_user_idx on chat_member (agency_id, user_id)`,
  // Who has the product open in front of them, for the presence dot in staff chat. One line per person, no history.
  `create table if not exists staff_presence (
     agency_id uuid not null references agency(id) on delete cascade, user_id text not null, seen_at timestamptz not null, primary key (agency_id, user_id))`,
  `create table if not exists chat_message (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, channel_id uuid not null references chat_channel(id) on delete cascade, parent_id uuid, user_id text not null,
     body text not null, attachments jsonb not null default '[]', mentions text[] not null default '{}', reactions jsonb not null default '{}', reply_count integer not null default 0,
     edited_at timestamptz, deleted_at timestamptz, created_at timestamptz not null)`,
  `create index if not exists chat_message_channel_idx on chat_message (channel_id, created_at)`,
  `create index if not exists chat_message_search_idx on chat_message using gin (to_tsvector('simple', body))`,
  // What a message said before each edit, kept with the record (a deleted message keeps its words in `body`).
  `alter table chat_message add column if not exists history jsonb not null default '[]'`,
  // One #general per agency. Two first visits at once could make two; the later one keeps its messages under another name.
  `update chat_channel c set name = 'general-2' where c.kind = 'channel' and c.name = 'general' and not c.is_private and c.archived_at is null
     and exists (select 1 from chat_channel o where o.agency_id = c.agency_id and o.kind = 'channel' and o.name = 'general' and not o.is_private and o.archived_at is null and (o.created_at, o.id) < (c.created_at, c.id))`,
  `create unique index if not exists chat_channel_general_idx on chat_channel (agency_id) where kind = 'channel' and name = 'general' and not is_private and archived_at is null`,

  // ----- Notification centre (extends the platform's notification table) -----
  `alter table msg_user_setting add column if not exists hourly_sent_at timestamptz, add column if not exists texted_at timestamptz`,
  `alter table notification add column if not exists event text`,
  `alter table notification add column if not exists snoozed_until timestamptz`,
  `alter table notification add column if not exists archived_at timestamptz`,
  `alter table notification add column if not exists emailed_at timestamptz`,
  `alter table notification add column if not exists bookmarked_at timestamptz`,
  `alter table notification add column if not exists severity text`,
  `alter table notification add column if not exists not_useful_at timestamptz`,
  `alter table notification add column if not exists actor_id text`,
);
