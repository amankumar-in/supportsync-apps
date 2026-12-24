// Conversations in the agency's full export, and back from one: every message with its sender, times and attachments, the people in it and the records it
// is linked to. The conversation itself, with its restricted mark, is an ordinary record of the export. A message that was still waiting to go out is
// loaded as canceled: nothing is ever sent because a file was loaded.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import './tables.js';

export const MESSAGE_FILES = { messages: 'messages.csv', people: 'conversation people.csv', links: 'conversation links.csv' } as const;
export const MESSAGE_HEADS = {
  messages: ['Message ID', 'Conversation ID', 'Direction', 'Channel', 'Sender type', 'Sender staff ID', 'Sender record ID', 'Sender', 'On behalf of', 'Recipient ID', 'To address', 'From address', 'Subject', 'Text', 'Text outside', 'Status', 'Purpose', 'Urgent reason', 'Reasons', 'Template ID', 'Attachments', 'Mentions', 'Scheduled', 'Sent', 'Delivered', 'Read', 'Written', 'Removed'],
  people: ['Participant ID', 'Conversation ID', 'Type', 'Staff ID', 'Record type', 'Record ID', 'Name', 'Phone', 'Email', 'About member ID', 'Main person', 'Follows', 'Last read', 'Added'],
  links: ['Link ID', 'Conversation ID', 'Record type', 'Record ID', 'Name', 'Created by', 'Created'],
} as const;
export type Attached = { id: string; name: string; mime?: string; size?: number };
export interface MessageExport { tables: Array<{ name: string; title: string; head: readonly string[]; rows: unknown[][] }>; files: Array<{ name: string; read: () => Promise<Buffer> }> }

/** With `members`, only the conversations about them. */
export async function exportMessages(agencyId: string, members: string[] | null): Promise<MessageExport> {
  const mine = `join o_conversation t on t.id = x.thread_id and t.deleted_at is null where x.agency_id = $1 and ($2::uuid[] is null or t.member_id = any($2))`; const v = [agencyId, members];
  const messages = await query<Record<string, any>>(`select x.*, u.name as staff from msg_message x left join "user" u on u.id = x.author_user_id ${mine} order by x.created_at, x.id`, v); const people = await query<Record<string, any>>(`select x.* from msg_participant x ${mine} order by x.created_at, x.id`, v); const links = await query<Record<string, any>>(`select x.*, u.name as staff from msg_thread_link x left join "user" u on u.id = x.created_by ${mine} order by x.created_at`, v);
  const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...new Set(messages.flatMap((m) => m.mentions as string[]))]])).map((u) => [u.id, u.name])); const ids = [...new Set(messages.flatMap((m) => (m.attachments as Attached[]).map((a) => a.id)))]; const stored = await query<{ id: string; name: string; storage_key: string }>(`select id, name, storage_key from attachment where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and storage_key like 'messaging%'`, [agencyId, ids]);
  return {
    tables: [
      { name: MESSAGE_FILES.messages, title: 'Messages in conversations', head: MESSAGE_HEADS.messages, rows: messages.map((m) => [m.id, m.thread_id, m.direction, m.channel, m.author_kind, m.author_user_id, m.author_ref_id, m.author_name ?? m.staff, m.on_behalf_of, m.recipient_participant_id, m.to_address, m.from_address, m.subject, m.body, m.outside_body, m.status, m.purpose, m.urgent_reason, m.reasons, m.template_id, m.attachments, (m.mentions as string[]).map((id) => names.get(id) ?? '').filter(Boolean).join('; '), m.scheduled_at, m.sent_at, m.delivered_at, m.read_at, m.created_at, m.deleted_at]) },
      { name: MESSAGE_FILES.people, title: 'People in conversations', head: MESSAGE_HEADS.people, rows: people.map((p) => [p.id, p.thread_id, p.kind, p.user_id, p.ref_object, p.ref_id, p.name, p.phone, p.email, p.about_member_id, p.is_primary, p.follower, p.last_read_at, p.created_at]) },
      { name: MESSAGE_FILES.links, title: 'Records linked to conversations', head: MESSAGE_HEADS.links, rows: links.map((l) => [`${l.thread_id}:${l.record_id}`, l.thread_id, l.object, l.record_id, l.name, l.staff, l.created_at]) },
    ],
    files: stored.map((a) => ({ name: `${a.id} ${a.name}`, read: () => readFile(path.resolve(env.UPLOAD_DIR, a.storage_key)) })),
  };
}

export interface MessageLoad { agencyId: string; dry: boolean; id: (old: string) => string | null; staff: (name: string) => string | null; file: (id: string, name: string) => Promise<Buffer | null>; clean: (v: string) => string }
export type Loaded = { state: 'created' | 'unchanged' | 'failed'; detail: string | null };
const blank = (v: string | undefined) => (v === undefined || v === '' ? null : v);
/** Puts the files of a message beside it, under new IDs. A trial run writes none. */
export async function keepAttachments(w: Pick<MessageLoad, 'agencyId' | 'dry' | 'file'>, object: 'conversation' | 'chat_channel', recordId: string, list: Attached[], at: string, notes: string[]): Promise<Attached[]> {
  const files: Attached[] = []; for (const a of list) { const data = await w.file(a.id, a.name); if (!data) { notes.push(`The attachment ${a.name} is not in the export.`); continue; } if (w.dry) { files.push(a); continue; } const [row] = await query<{ id: string }>(`insert into attachment (agency_id, object, record_id, name, mime, size, storage_key, category, created_at) values ($1,$2,$3,$4,$5,$6,'pending','message',$7) returning id`, [w.agencyId, object, recordId, a.name, a.mime ?? 'application/octet-stream', data.length, at]); const key = path.join('messaging', w.agencyId, row!.id); const full = path.resolve(env.UPLOAD_DIR, key); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, data); await query(`update attachment set storage_key = $2 where id = $1`, [row!.id, key]); files.push({ ...a, id: row!.id }); } return files;
}
/** People come first: a message names its recipient by their place in the conversation. */
export async function loadParticipant(w: MessageLoad, r: Record<string, string>, map: Map<string, string>): Promise<Loaded> {
  const thread = w.id(r['Conversation ID']!); if (!thread) return { state: 'failed', detail: 'The conversation wasn’t found.' }; const ref = blank(r['Record ID']) ? w.id(r['Record ID']!) : null; const user = r['Type'] === 'staff' || blank(r['Staff ID']) ? w.staff(w.clean(r['Name']!)) : null; if (blank(r['Record ID']) && !ref) return { state: 'failed', detail: 'The person’s record wasn’t found.' };
  const [has] = await query<{ id: string }>(`select id from msg_participant where thread_id = $1 and kind = $2 and user_id is not distinct from $3 and ref_id is not distinct from $4::uuid and name = $5 limit 1`, [thread, r['Type'], user, ref, w.clean(r['Name']!)]); if (has) { map.set(r['Participant ID']!, has.id); return { state: 'unchanged', detail: null }; }
  const [made] = await query<{ id: string }>(`insert into msg_participant (agency_id, thread_id, kind, user_id, ref_object, ref_id, name, phone, email, about_member_id, is_primary, follower, last_read_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`, [w.agencyId, thread, r['Type'], user, blank(r['Record type']), ref, w.clean(r['Name']!), blank(w.clean(r['Phone'] ?? '')), blank(w.clean(r['Email'] ?? '')), blank(r['About member ID']) ? w.id(r['About member ID']!) : null, r['Main person'] === 'true', r['Follows'] === 'true', blank(r['Last read']), r['Added']]); map.set(r['Participant ID']!, made!.id); return { state: 'created', detail: null };
}
export async function loadMessage(w: MessageLoad, r: Record<string, string>, people: Map<string, string>): Promise<Loaded> {
  const thread = w.id(r['Conversation ID']!); if (!thread) return { state: 'failed', detail: 'The conversation wasn’t found.' }; const names = new Map<string, string>(); const body = w.clean(r['Text'] ?? '').replace(/@\[([^\]]+)\]\(([^)]+)\)/g, (_all, name: string, old: string) => { const id = w.staff(name) ?? names.get(old); return id ? `@[${name}](${id})` : `@${name}`; });
  const [has] = await query(`select 1 from msg_message where thread_id = $1 and created_at = $2 and direction = $3 and channel = $4 and body = $5 limit 1`, [thread, r['Written'], r['Direction'], r['Channel'], body]); const listed = JSON.parse(blank(r['Attachments']) ?? '[]') as Attached[]; if (has) { for (const a of listed) await w.file(a.id, a.name); return { state: 'unchanged', detail: null }; } const notes: string[] = []; const files: Attached[] = [];
  files.push(...(await keepAttachments(w, 'conversation', thread, listed, r['Written']!, notes)));
  const waiting = ['scheduled', 'queued', 'sending'].includes(r['Status']!); const sender = blank(r['Sender']) === null ? null : w.clean(r['Sender']!); const user = blank(r['Sender staff ID']) && sender ? w.staff(sender) : null;
  await query(`insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_user_id, author_ref_id, author_name, on_behalf_of, recipient_participant_id, to_address, from_address, subject, body, outside_body, status, purpose, urgent_reason, reasons, template_id, attachments, mentions, meta, scheduled_at, sent_at, delivered_at, read_at, created_at, deleted_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)`,
    [w.agencyId, thread, r['Direction'], r['Channel'], r['Sender type'], user, blank(r['Sender record ID']) ? w.id(r['Sender record ID']!) : null, sender, blank(w.clean(r['On behalf of'] ?? '')), blank(r['Recipient ID']) ? people.get(r['Recipient ID']!) ?? null : null, blank(w.clean(r['To address'] ?? '')), blank(w.clean(r['From address'] ?? '')), blank(w.clean(r['Subject'] ?? '')), body, blank(w.clean(r['Text outside'] ?? '')), waiting ? 'cancelled' : r['Status'], blank(r['Purpose']), blank(w.clean(r['Urgent reason'] ?? '')), blank(r['Reasons']) ?? '[]', blank(r['Template ID']) ? w.id(r['Template ID']!) : null, JSON.stringify(files), (blank(r['Mentions']) ?? '').split('; ').map((n) => w.staff(n)).filter(Boolean), JSON.stringify({ loaded_at: now().toISOString(), old_id: r['Message ID'] }), blank(r['Scheduled']), blank(r['Sent']), blank(r['Delivered']), blank(r['Read']), r['Written'], blank(r['Removed'])]);
  if (waiting) notes.push('It was queued to send, so it was imported as canceled.'); return { state: 'created', detail: notes.join(' ') || null };
}
export async function loadLink(w: MessageLoad, r: Record<string, string>): Promise<Loaded> { const thread = w.id(r['Conversation ID']!); const record = w.id(r['Record ID']!); if (!thread || !record) return { state: 'failed', detail: 'The conversation or record wasn’t found.' }; const made = await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning 1`, [w.agencyId, thread, r['Record type'], record, blank(w.clean(r['Name'] ?? '')), blank(r['Created by']) ? w.staff(w.clean(r['Created by']!)) : null, r['Created']]); return { state: made.length ? 'created' : 'unchanged', detail: null }; }
