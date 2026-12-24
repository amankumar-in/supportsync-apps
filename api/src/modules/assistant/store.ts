// What the assistant keeps: conversations, what was said to and by the model, each step it took, and steps that wait for the
// person's click. All of it can hold member data, so it stays in the agency's records and only its own person can open it.
import type { Did, Question, Read } from './tools.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import type { CardSpec } from './catalog.js';
import type { ChatMessage } from './provider.js';

registerDdl(
  `create table if not exists assistant_conversation (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, title text not null, created_at timestamptz not null, updated_at timestamptz not null, deleted_at timestamptz)`,
  `create index if not exists assistant_conversation_idx on assistant_conversation (agency_id, user_id, updated_at desc)`,
  `create table if not exists assistant_message (id bigserial primary key, conversation_id uuid not null references assistant_conversation(id) on delete cascade, message jsonb not null, shown jsonb, at timestamptz not null)`,
  `create index if not exists assistant_message_idx on assistant_message (conversation_id, id)`,
  `create table if not exists assistant_run (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, conversation_id uuid not null references assistant_conversation(id) on delete cascade, user_id text not null, role_key text not null, status text not null, model text, config text, input_tokens int not null default 0, cached_tokens int not null default 0, output_tokens int not null default 0, error text, started_at timestamptz not null, ended_at timestamptz)`,
  `create index if not exists assistant_run_idx on assistant_run (agency_id, started_at desc)`,
  `create table if not exists assistant_step (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, conversation_id uuid not null references assistant_conversation(id) on delete cascade, run_id uuid not null, user_id text not null, call_id text not null, action text not null, title text not null, effect text not null, input jsonb not null, details jsonb, status text not null, result text, created_at timestamptz not null, expires_at timestamptz, decided_at timestamptz)`,
  `alter table assistant_step add column if not exists button text`,
  // A step that the person's own browser runs. It holds what the card asks for, never what was answered.
  `alter table assistant_step add column if not exists card jsonb`,
  `create index if not exists assistant_step_idx on assistant_step (conversation_id, created_at)`,
  `create index if not exists assistant_step_agency on assistant_step (agency_id, created_at desc)`,
);

export interface Conversation { id: string; agency_id: string; user_id: string; title: string; created_at: Date; updated_at: Date }
export interface Step { id: string; agency_id: string; conversation_id: string; run_id: string; user_id: string; call_id: string; action: string; title: string; effect: string; input: Record<string, unknown>; details: Array<{ label: string; value: string; path?: string }> | null; button?: string | null; card?: CardSpec | null; status: string; result: string | null; created_at: Date; expires_at: Date | null }
/** What the chat draws: the person's words, the assistant's, the steps between them, a question, a page it opened. */
export type Shown = { kind: 'user'; text: string; page?: string | null; files?: string[] } | { kind: 'text'; text: string } | { kind: 'step'; title: string; ok: boolean; note?: string | null; read?: Read; did?: Did; one?: string; link?: { path: string; title: string } } | { kind: 'confirm'; step_id: string } | { kind: 'ask'; questions: Question[] } | { kind: 'open'; path: string; title: string } | { kind: 'error'; text: string }
  /** The report behind an answer. Only how it was asked is kept: the numbers are read again with the access of whoever opens the chat. */
  | { kind: 'report'; report_id?: string; definition?: unknown; body?: unknown };

export async function conversationOf(ctx: Ctx, id: string): Promise<Conversation> { const [c] = await query<Conversation>(`select * from assistant_conversation where id = $1 and agency_id = $2 and user_id = $3 and deleted_at is null`, [id, ctx.agency.id, ctx.user.id]); if (!c) throw notFound('Conversation'); return c; }
export async function addMessage(conversationId: string, message: ChatMessage | null, shown: Shown[] | null): Promise<void> { await query(`insert into assistant_message (conversation_id, message, shown, at) values ($1, $2, $3, $4)`, [conversationId, JSON.stringify(message), shown ? JSON.stringify(shown) : null, now()]); await query(`update assistant_conversation set updated_at = $2 where id = $1`, [conversationId, now()]); }
export const history = async (conversationId: string): Promise<ChatMessage[]> => (await query<{ message: ChatMessage | null }>(`select message from assistant_message where conversation_id = $1 order by id`, [conversationId])).flatMap((m) => (m.message ? [m.message] : []));
export async function shownOf(conversationId: string): Promise<Array<Shown & { at: Date }>> { return (await query<{ shown: Shown[] | null; at: Date }>(`select shown, at from assistant_message where conversation_id = $1 and shown is not null order by id`, [conversationId])).flatMap((m) => (m.shown ?? []).map((s) => ({ ...s, at: m.at }))); }
