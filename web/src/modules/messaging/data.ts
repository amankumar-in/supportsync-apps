// Shapes and small helpers shared by the communication screens.
import { handOver } from '../documents/api';
import type { OpenCrisis } from '../crisis/CrisisMark';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { JSONContent } from '@tiptap/core';
import type { Person } from '../../lib/types';
import dayjs from 'dayjs';
import { zoned } from '../../lib/format';

export type Channel = 'secure' | 'sms' | 'email' | 'note';
export type Purpose = 'operational' | 'action_prompt' | 'secure_prompt' | 'sensitive';
export type View = 'mine' | 'unassigned' | 'team' | 'all' | 'waiting' | 'closed' | 'snoozed' | 'mentions' | 'shared' | 'unmatched' | 'escalated' | 'sent' | 'scheduled' | 'failed' | 'spam' | 'trash';
export type SlaState = 'none' | 'waiting' | 'warning' | 'breached' | 'met' | 'met_late';

export interface Thread {
  id: string; subject: string; status: 'open' | 'pending' | 'closed'; priority: string | null; category: string | null; channel: string | null; assignee_id: string | null; assignee_name?: string | null;
  queue_id: string | null; queue_name?: string | null; tags: string[] | null; member_id: string | null; linked_object: string | null; linked_id: string | null; linked_name: string | null; external_address: string | null;
  /** Only on a conversation with a sensitive tag. */ sensitive_tags?: string[] | null;
  episode_id?: string | null; forced_level?: string | null; sensitive: boolean | null; replies_off: boolean | null; snoozed_until: string | null; snoozed: boolean; last_message_at: string | null; last_inbound_at: string | null; last_preview: string | null; waiting_since: string | null;
  message_count: number | null; created_at: string; unread?: boolean; /** What it may be, in words, while the mark of a possible crisis stands. */ crisis?: string | null; /** Nobody has opened a message that AI did not read for danger. */ words_only?: boolean; person_name?: string | null; person_kind?: string | null; /** The member a helper writes about. */ member_name?: string | null; spam_at?: string | null; trashed_at?: string | null; escalated_at?: string | null; has_attachments?: boolean; merged_into_id: string | null;
  sla: { state: SlaState; dueAt: string | null; minutesLeft: number | null };
}
/** Somebody who gets a copy of an email. */
export interface Copy { name?: string | null; address?: string | null; object?: string | null; id?: string | null; userId?: string | null; to?: boolean }
export interface Attachment { id: string; name: string; mime?: string; size?: number }
export interface Message {
  id: string; thread_id: string; direction: 'in' | 'out' | 'internal'; channel: Channel | 'event' | 'call' | 'fax' | 'voicemail'; author_kind: string; author_user_id: string | null; author_name: string | null; recipient_participant_id: string | null;
  to_address: string | null; from_address: string | null; subject: string | null; body: string; outside_body: string | null; status: string; purpose: Purpose | null; urgent_reason: string | null; reasons: string[];
  attachments: Attachment[]; mentions: string[]; meta: Record<string, unknown>; scheduled_at: string | null; sent_at: string | null; delivered_at: string | null; read_at: string | null; /** When staff first opened what came in. */ staff_opened_at?: string | null; created_at: string;
  cc?: Copy[] | null; bcc?: Copy[] | null; doc?: JSONContent | null; quoted?: JSONContent | null; template_id?: string | null;
}
export interface Participant { id: string; kind: string; user_id: string | null; ref_object: string | null; ref_id: string | null; name: string; phone: string | null; email: string | null; is_primary: boolean; follower: boolean; last_read_at: string | null }
export interface ChannelOption { channel: Channel; label: string; available: boolean; reasons: string[]; /** The page where the first reason is put right, and what it takes to open it. */ fix?: { label: string; to: string; may: string } | null; note: string | null; address: string | null; holdUntil: string | null; simulated: boolean; ownWords?: string | null }
export interface ThreadDetail {
  /** The agency's own fields and their values. */ custom: Record<string, unknown>;
  words_only?: boolean; crisis?: OpenCrisis | null; care_warning: string | null; about_member: string | null; sensitive_because: string | null; thread: Thread; participants: Participant[]; messages: Message[]; links: Array<{ object: string; record_id: string; name: string | null }>;
  presence: Array<{ user_id: string; user_name: string | null; state: 'viewing' | 'replying'; at: string }>; queue: { id: string; name: string; first_response_minutes: number | null } | null;
  channels: ChannelOption[]; person: { object: string; id: string; name: string; language: string | null; safetyHold: boolean; memberId: string | null; memberName: string | null; kind: string } | null; primaryParticipantId: string | null;
  /** Who else is on the last email, for Reply all. */ others: Copy[]; replySubject: string | null; drafts: Array<{ id: string; user_id: string; user_name: string; shared: boolean; content: Record<string, unknown>; version: number; updated_at: string }>;
}
export interface Template { id: string; name: string; channel: 'any' | 'secure' | 'sms' | 'email'; purpose: Purpose; language: string | null; variant_of_id: string | null; subject: string | null; body: string; approved: boolean | null; active: boolean | null; scope: string | null; owner_id: string | null; folder: string | null; shortcut: string | null; used_for?: string | null }
/** Open from and to (HH:mm) for each day the office is open. */
export type OfficeHours = Partial<Record<'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat', { from: string; to: string }>>;
export interface Queue { id: string; name: string; description: string | null; member_ids: string[] | null; assignment_method: string | null; first_response_minutes: number | null; max_open_per_person: number | null; categories: string[] | null; is_default: boolean | null; active: boolean | null; email_address?: string | null; from_name?: string | null; office_hours?: OfficeHours | null; after_hours_template_id?: string | null; next_response_minutes?: number | null; email_signature?: string | null; role_access?: Record<string, string> | null; /** My role may change how it works. */ manages?: boolean }
export interface Dropped { channel: string; name: string; since: string; why: string | null }
export interface Connection { channel: 'sms' | 'email'; connected: boolean; /** simulator: set up or not, nothing leaves this agency. */ mode: 'live' | 'simulator' | 'off'; provider: string | null; from: string | null; message: string; missing: string[] }
export interface Settings {
  displayName: string; quietStart: string | null; quietEnd: string | null; capPerDay: number | null; capPerWeek: number | null; capsConfirmed: boolean; givenTopics: string[]; freeTextSms: boolean; requireVerified: boolean; maxSmsLength: number | null;
  responseTargetMinutes: number | null; helpPhone: string | null; discreetName: string | null; secureLink: string | null; inboundEmail: string | null; emailNotice: string | null; languageNotice: string | null; officeHours: OfficeHours | null; defaultLanguage: string;
  broadcastTo: Array<'member' | 'lead'>; textDetails: 'agreed' | 'all'; startRestores: boolean;
}
export interface MergeField { key: string; label: string; group: 'person' | 'sender' | 'agency' | 'appointment' }
export interface Bootstrap {
  counts: Record<View | 'unread', number> & { queues: Record<string, number>; tags: Record<string, number> }; queues: Queue[]; templates: Template[]; tags: string[]; settings: Settings; connections: Connection[]; dropped: Dropped[]; mergeFields: MergeField[]; /** What a list of members or leads may be chosen by. */ broadcastFields: Record<string, string[]>;
  me: { signature: string | null; signatureDoc: JSONContent | null; undoSeconds: number; outOfOffice: { from: string | null; until: string | null; coverUserId?: string | null; coverQueueId?: string | null; note?: string | null } }; chatUnread: number; roles: Array<{ key: string; name: string }>; devTools: boolean;
}
export interface Check { code: string; label: string; passed: boolean; message: string | null; effect: 'block' | 'hold' }
export interface SendResult {
  outcome: 'sent' | 'queued' | 'held' | 'blocked' | 'preview'; message: Message | null; reasons: string[]; checks: Check[]; outside: { subject: string | null; body: string; html?: string | null } | null; sendAt: string | null; undoUntil?: string | null; simulated: boolean;
  missing: string[]; usedFallbackLanguage: boolean; prompt?: SendResult | null; noNotice?: string[];
}

/** How a person said that they want no more messages. */
export const OPT_OUT_METHODS: Record<string, string> = { voice: 'By phone', in_person: 'In person', app: 'In the member website', writing: 'In writing' };
export const VIEW_LABELS: Record<View, string> = { mine: 'Mine', unassigned: 'Unassigned', team: 'My team', all: 'All', waiting: 'Waiting for their reply', closed: 'Closed', snoozed: 'Snoozed', mentions: 'Mentions', shared: 'Shared with me', unmatched: 'Unmatched', escalated: 'Escalated', sent: 'Sent', scheduled: 'Scheduled', failed: 'Not sent or delivered', spam: 'Spam', trash: 'Trash' };
export const CHANNEL_LABELS: Record<string, string> = { secure: 'Secure message', sms: 'Text message', email: 'Email', note: 'Internal note', call: 'Call', fax: 'Fax', voicemail: 'Voicemail', todo: 'Member to-do', event: 'Activity' };
export const PURPOSE_LABELS: Record<Purpose, string> = { operational: 'Operational notice', action_prompt: 'Action prompt', secure_prompt: 'Secure message prompt', sensitive: 'Sensitive' };
export const PURPOSE_HELP: Record<Purpose, string> = {
  operational: 'Everyday notices with no health details, such as “please call us” or office hours.',
  action_prompt: 'Tells the person they have something to review. No details.',
  secure_prompt: 'Only says “You have a new secure message”. Your own words stay in the secure inbox.',
  sensitive: 'Only says “Please call us”. Use for anything private or during a safety hold.',
};
/** What leaves in place of the words that were typed, or null when the words themselves go. */
export function fixedWords(channel: string | null, purpose: Purpose): string | null {
  if (channel !== 'sms' && channel !== 'email') return null; const what = channel === 'sms' ? 'text' : 'email';
  if (purpose === 'sensitive') return `The ${what} will only say “Please call us”.`;
  if (purpose === 'secure_prompt') return `The ${what} will only say “You have a new secure message”.`;
  return channel === 'sms' && purpose === 'action_prompt' ? 'The text will only say “You have 1 item to review”, with the link.' : null;
}
export const STATUS_LABELS: Record<string, string> = { open: 'Open', pending: 'Waiting for their reply', closed: 'Closed' };
export const MESSAGE_STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: 'Sending', color: 'processing' }, scheduled: { label: 'Waiting to send', color: 'gold' }, sent: { label: 'Sent', color: 'default' }, delivered: { label: 'Delivered', color: 'success' },
  failed: { label: 'Not delivered', color: 'error' }, blocked: { label: 'Not sent', color: 'error' }, cancelled: { label: 'Canceled', color: 'default' }, received: { label: 'Received', color: 'default' },
};

export function useBootstrap(enabled = true) {
  return useQuery({ queryKey: ['messaging', 'bootstrap'], queryFn: () => api<Bootstrap>('/api/messaging/bootstrap'), staleTime: 30_000, refetchInterval: 60_000, enabled });
}
export function useThread(id: string | null | undefined) {
  return useQuery({ queryKey: ['messaging', 'thread', id], queryFn: () => api<ThreadDetail>(`/api/messaging/threads/${id}`), enabled: Boolean(id), refetchInterval: 15_000 });
}
export function useRefreshMessaging() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['messaging'] });
}

export const errorText = (e: unknown, fallback = 'Something went wrong. Please try again.') => (e instanceof Error && e.message ? e.message : fallback);

/** isSame drops the time zone and compares the computer's days; the written day is the agency's. */
const sameDay = (a: ReturnType<typeof zoned>, b: ReturnType<typeof zoned>) => a.format('YYYY-MM-DD') === b.format('YYYY-MM-DD');
/** "3:42 PM" today, "Tue" this week, "Dec 3" this year, else the full date. */
export function shortWhen(value: string | null | undefined): string {
  if (!value) return '';
  const d = zoned(value); const today = zoned();
  if (sameDay(d, today)) return d.format('h:mm A');
  if (today.diff(d, 'day') < 6) return d.format('ddd');
  return d.year() === today.year() ? d.format('MMM D') : d.format('MMM D, YYYY');
}
export const fullWhen = (value: string | null | undefined) => (value ? zoned(value).format('ddd, MMM D, YYYY h:mm A') : '');
/** Takes a day of the agency (YYYY-MM-DD), not a moment: a moment would move it by the time zone. */
export const dayLabel = (day: string) => { const t = zoned(); const d = dayjs(day); return day === t.format('YYYY-MM-DD') ? 'Today' : day === t.subtract(1, 'day').format('YYYY-MM-DD') ? 'Yesterday' : d.format(d.year() === t.year() ? 'dddd, MMMM D' : 'MMMM D, YYYY'); };

export function slaText(sla: Thread['sla']): { text: string; color: string } | null {
  const left = sla.minutesLeft ?? 0;
  const span = (m: number) => (Math.abs(m) >= 1440 ? `${Math.round(Math.abs(m) / 1440)} d` : Math.abs(m) >= 60 ? `${Math.round(Math.abs(m) / 60)} h` : `${Math.max(1, Math.abs(m))} min`);
  switch (sla.state) {
    case 'waiting': return { text: `Reply due in ${span(left)}`, color: 'default' };
    case 'warning': return { text: `Reply due in ${span(left)}`, color: 'warning' };
    case 'breached': return { text: `Reply overdue by ${span(left)}`, color: 'error' };
    case 'met_late': return { text: 'Replied late', color: 'default' };
    default: return null;
  }
}

/** Turns "@Avery Admin" typed in a note into the form the server reads, for people on the team. */
export function encodeMentions(text: string, people: Person[]): string {
  let out = text;
  for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) {
    if (!p.name) continue;
    out = out.split(`@${p.name}`).join(`@[${p.name}](${p.id})`);
  }
  return out;
}
export const mentionParts = (text: string): Array<{ text: string; mention?: boolean }> => {
  const parts: Array<{ text: string; mention?: boolean }> = [];
  let last = 0;
  for (const m of text.matchAll(/@\[([^\]]+)\]\([A-Za-z0-9_-]+\)/g)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ text: `@${m[1]}`, mention: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
};
export const fileSize = (n?: number) => (!n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const GSM = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà^{}\\[~]|€';
export function smsCount(text: string): { length: number; segments: number; wide: boolean } {
  const wide = [...text].some((ch) => !GSM.includes(ch));
  const length = text.length;
  const single = wide ? 70 : 160; const multi = wide ? 67 : 153;
  return { length, segments: length === 0 ? 0 : length <= single ? 1 : Math.ceil(length / multi), wide };
}

export async function uploadFile(file: File, scope: 'conversation' | 'chat', recordId?: string | null): Promise<Attachment> {
  return api<Attachment>('/api/messaging/files', { json: { upload_id: await handOver(file), scope, ...(recordId ? { recordId } : {}) } });
}

/** Who may open this conversation and its member: only they are offered, wherever a colleague is brought in. */
export const useColleagues = (threadId: string, on: boolean) => useQuery({ queryKey: ['messaging', 'colleagues', threadId], enabled: on, staleTime: 60_000, queryFn: () => api<{ ids: string[] }>(`/api/messaging/threads/${threadId}/colleagues`) });

/** One refusal at a time: the server puts first what stops everything, then what the person can put right. The next one shows when this one is solved; the preview lists every rule. */
export const firstReason = (reasons: string[] | null | undefined): string => reasons?.[0] ?? 'The message was not sent.';
