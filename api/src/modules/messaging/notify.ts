// The notification centre. Other modules call notify(agencyId, userId, {...}); each person chooses,
// per kind of event, whether it shows in the app, arrives by email (at once or in a daily or weekly
// summary) and as a browser notification. Email and browser notifications never carry details:
// they say that something is waiting and link back to SupportSync.
import { scopeNow } from '../../db/scope.js';
import { inOwnWords } from '../../platform/engine.js';
import { usDays } from '../../lib/words.js';
import { createPrivateKey, createSign } from 'node:crypto';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { localParts, quietHours } from './rules.js';
import { type EmailPref, type EventPref, userSetting } from './settings.js';

export interface NotificationEvent { key: string; label: string; group: string; description?: string; defaults: EventPref }
const catalog = new Map<string, NotificationEvent>();

/** Modules add their own kinds of notification here so people can choose how to hear about them. */
export function registerNotificationEvent(event: Omit<NotificationEvent, 'defaults'> & { defaults?: Partial<EventPref> }): void {
  catalog.set(event.key, { ...event, defaults: { in_app: true, email: 'off', push: false, sms: false, ...(event.defaults ?? {}) } });
}
export const notificationEvents = () => [...catalog.values()];

registerNotificationEvent({ key: 'message.assigned', group: 'Conversations', label: 'A conversation is assigned to me', defaults: { push: true } });
registerNotificationEvent({ key: 'message.reply', group: 'Conversations', label: 'Someone replies in my conversation', defaults: { push: true } });
registerNotificationEvent({ key: 'message.mention', group: 'Conversations', label: 'Someone mentions me in a note', defaults: { email: 'daily', push: true } });
registerNotificationEvent({ key: 'message.sla', group: 'Conversations', label: 'A reply is nearly due or overdue', defaults: { push: true } });
registerNotificationEvent({ key: 'message.escalated', group: 'Conversations', label: 'A member of my team’s caseload waits past the reply target', defaults: { push: true } });
registerNotificationEvent({ key: 'message.failed', group: 'Conversations', label: 'A message I sent could not be delivered or was stopped' });
registerNotificationEvent({ key: 'message.optout', group: 'Conversations', label: 'A person on my caseload stopped texts', defaults: { push: true } });
registerNotificationEvent({ key: 'message.urgent', group: 'Conversations', label: 'A conversation of mine is marked urgent', defaults: { push: true } });
registerNotificationEvent({ key: 'message.unsnoozed', group: 'Conversations', label: 'A snoozed conversation comes back' });
registerNotificationEvent({ key: 'message.connection', group: 'Conversations', label: 'Texting, email or a mailbox loses its connection', defaults: { email: 'instant', push: true } });
registerNotificationEvent({ key: 'template.waiting', group: 'Message templates', label: 'Wording waits for my approval' });
registerNotificationEvent({ key: 'template.decided', group: 'Message templates', label: 'My wording is approved or returned' });
registerNotificationEvent({ key: 'chat.direct', group: 'Staff chat', label: 'Someone sends me a direct message', defaults: { push: true } });
registerNotificationEvent({ key: 'chat.mention', group: 'Staff chat', label: 'Someone mentions me in a channel', defaults: { push: true } });
registerNotificationEvent({ key: 'chat.reply', group: 'Staff chat', label: 'Someone replies in a chat thread I am part of', defaults: { push: true } });
registerNotificationEvent({ key: 'broadcast.finished', group: 'Broadcasts', label: 'A broadcast I started finishes' });
registerNotificationEvent({ key: 'general', group: 'Everything else', label: 'Other notifications (tasks, calendar, approvals)' });

export interface NotifyInput {
  /** Kind of event, e.g. "message.assigned". Unknown keys use the "Other notifications" preferences. */
  event?: string; title: string; body?: string | null; link?: string | null;
  /** Shown as the icon and used by the filters in the notification list. */
  kind?: string;
  /** Urgent notifications ignore the person's do-not-disturb hours. */
  urgent?: boolean;
  /** Who did it, for the filter by person. Left out, it is the person whose request this is. */
  actorId?: string | null;
  /** The title and the text hold counts and numbers only, so the email may repeat them. Never set it when either can name a person or a health detail. */
  countsOnly?: boolean;
}
export interface NotifyResult { inApp: boolean; email: EmailPref; push: boolean; sms: boolean; id: string | null }

export function prefFor(events: Record<string, Partial<EventPref>>, event: string): EventPref {
  const base = catalog.get(event)?.defaults ?? catalog.get('general')!.defaults;
  return { ...base, ...(events[event] ?? (catalog.has(event) ? {} : events.general) ?? {}) };
}

const appUrl = () => env.WEB_ORIGINS[0] ?? env.BETTER_AUTH_URL;

/** Tells one person about something, the way they have chosen to hear about it. Never throws: a failed notification must not undo the work that caused it. */
export async function notify(agencyId: string, userId: string | null | undefined, input: NotifyInput): Promise<NotifyResult> {
  const nothing: NotifyResult = { inApp: false, email: 'off', push: false, sms: false, id: null };
  if (!userId) return nothing;
  input = { ...input, title: usDays(input.title), ...(input.body ? { body: usDays(input.body) } : {}) };
  try {
    const member = await query<{ email: string; timezone: string; agency: string; through: boolean; sender: string }>(
      `select u.email, a.timezone, a.name as agency, coalesce((a.settings->'messaging'->>'urgentThroughQuiet')::boolean, true) as through, coalesce(nullif(a.settings->'messaging'->>'displayName', ''), a.name) as sender from membership m join "user" u on u.id = m.user_id join agency a on a.id = m.agency_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [agencyId, userId]);
    if (!member[0]) return nothing;
    input = { ...input, title: await inOwnWords(agencyId, input.title), ...(input.body ? { body: await inOwnWords(agencyId, input.body) } : {}) };
    const setting = await userSetting(agencyId, userId);
    const event = input.event ?? 'general';
    const pref = prefFor(setting.notify.events, event);
    const at = now();
    const paused = Boolean(setting.notify.pausedUntil && new Date(setting.notify.pausedUntil) > at);
    // Do not disturb and being out of office both hold back email and browser notices; the list in the app still fills.
    const away = async () => (await (await import('../tasks/away.js')).outNow(agencyId, member[0]!.timezone, [userId])).length > 0;
    const dnd = !(input.urgent && member[0].through) && (paused || quietHours(at, member[0].timezone, setting.notify.quietStart, setting.notify.quietEnd).quiet || await away());
    let id: string | null = null;
    if (pref.in_app) {
      const rows = await query<{ id: string }>(
        `insert into notification (agency_id, user_id, kind, title, body, link, created_at, event, actor_id, severity) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [agencyId, userId, input.kind ?? event.split('.')[0] ?? 'info', input.title.slice(0, 300), input.body?.slice(0, 1000) ?? null, input.link ?? null, at, event, input.actorId ?? scopeNow()?.user ?? null, input.urgent ? 'urgent' : 'normal']);
      id = rows[0]?.id ?? null;
    }
    if (pref.email === 'instant' && !dnd) {
      await queueStaffEmail(agencyId, userId, member[0].email, input.countsOnly ? input.title : `${member[0].agency}: something needs your attention`, `${input.countsOnly ? [input.title, input.body].filter(Boolean).join('\n') : 'Something needs your attention in SupportSync.'}\n\nSign in to review: ${appUrl()}${input.link ?? '/notifications'}\n\n${input.countsOnly ? '' : 'This email leaves out the details on purpose. '}Change which emails you get: ${appUrl()}/notifications`, 'notification');
      if (id) await query(`update notification set emailed_at = $2 where id = $1`, [id, at]);
    }
    let pushed = false;
    if (pref.push && !dnd && setting.push_subscriptions.length) pushed = (await Promise.all(setting.push_subscriptions.map((s) => sendPush(s.endpoint)))).some(Boolean);
    const texted = pref.sms && !dnd ? await (await import('./staff-texts.js')).textStaff(agencyId, userId, member[0].sender).catch(() => false) : false;
    return { inApp: pref.in_app, email: pref.email, push: pushed, sms: texted, id };
  } catch {
    return nothing;
  }
}

export const notifyMany = (agencyId: string, userIds: Array<string | null | undefined>, input: NotifyInput) =>
  Promise.all([...new Set(userIds.filter((id): id is string => Boolean(id)))].map((id) => notify(agencyId, id, input)));

async function queueStaffEmail(agencyId: string, userId: string, to: string, subject: string, body: string, kind: string): Promise<void> {
  await query(
    `insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, user_id, kind, meta, created_at) values ($1,'email',$2,$2,$3,$4,'queued',$5,$6,$7,$8)`,
    [agencyId, to, subject, body, userId, kind, JSON.stringify({ staff: true }), now()]);
}

/**
 * Summaries of what waits. Runs from the background loop. Daily goes once the person's chosen hour has passed (weekly: on Mondays);
 * hourly goes at most once an hour, and not in quiet hours. Unread notifications of the kinds they chose are counted: counts only, no details.
 */
export async function sendDigests(): Promise<number> {
  const at = now();
  const rows = await query<{ agency_id: string; user_id: string; notify: { events?: Record<string, Partial<EventPref>>; digestHour?: number; quietStart?: string | null; quietEnd?: string | null; pausedUntil?: string | null }; digest_sent_at: string | null; hourly_sent_at: string | null; email: string; timezone: string; agency: string }>(
    `select s.agency_id, s.user_id, s.notify, s.digest_sent_at, s.hourly_sent_at, u.email, a.timezone, a.name as agency
       from msg_user_setting s join membership m on m.agency_id = s.agency_id and m.user_id = s.user_id and m.status = 'active' join "user" u on u.id = s.user_id join agency a on a.id = s.agency_id
      where s.notify::text like '%"hourly"%' or s.notify::text like '%"daily"%' or s.notify::text like '%"weekly"%'`);
  let sent = 0;
  for (const row of rows) await inAgency(row.agency_id, async () => {
    const local = localParts(at, row.timezone); const events = row.notify.events ?? {};
    const of = (p: EmailPref[]) => notificationEvents().filter((e) => p.includes(prefFor(events, e.key).email));
    const send = async (wanted: NotificationEvent[], since: Date) => {
      if (!wanted.length) return;
      const counts = await query<{ event: string; count: number }>(
        `select coalesce(event, 'general') as event, count(*)::int as count from notification where agency_id = $1 and user_id = $2 and read_at is null and archived_at is null and created_at > $3 group by 1`, [row.agency_id, row.user_id, since]);
      const lines = wanted.map((e) => ({ label: e.label, count: counts.filter((c) => c.event === e.key || (e.key === 'general' && !notificationEvents().some((k) => k.key === c.event))).reduce((n, c) => n + c.count, 0) })).filter((l) => l.count > 0);
      if (!lines.length) return;
      await queueStaffEmail(row.agency_id, row.user_id, row.email, `Your summary from ${row.agency}`,
        `Waiting for you in SupportSync:\n\n${lines.map((l) => `- ${l.count} × ${l.label}`).join('\n')}\n\nOpen your notifications: ${appUrl()}/notifications\n\nThis summary leaves out the details on purpose.`, 'digest');
      sent += 1;
    };
    const quiet = Boolean(row.notify.pausedUntil && new Date(row.notify.pausedUntil) > at) || quietHours(at, row.timezone, row.notify.quietStart ?? null, row.notify.quietEnd ?? null).quiet;
    const hourly = row.hourly_sent_at ? new Date(row.hourly_sent_at) : null;
    if (!quiet && (!hourly || at.getTime() - hourly.getTime() >= 3600_000)) {
      await query(`update msg_user_setting set hourly_sent_at = $3 where agency_id = $1 and user_id = $2`, [row.agency_id, row.user_id, at]);
      await send(of(['hourly']), hourly ?? new Date(at.getTime() - 3600_000));
    }
    const last = row.digest_sent_at ? new Date(row.digest_sent_at) : null;
    if (local.hour < (row.notify.digestHour ?? 8) || (last && at.getTime() - last.getTime() < 20 * 3600_000)) return;
    await query(`update msg_user_setting set digest_sent_at = $3 where agency_id = $1 and user_id = $2`, [row.agency_id, row.user_id, at]);
    await send(of(local.weekday === 1 ? ['daily', 'weekly'] : ['daily']), last ?? new Date(at.getTime() - 7 * 86400_000));
  });
  return sent;
}

// ---------- Browser notifications (Web Push) ----------
// Sent without a payload, so nothing about a member ever passes through a browser vendor's servers.
// The page's service worker shows "You have a new notification" and opens SupportSync.

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');
export const vapid = () => ({ publicKey: process.env.VAPID_PUBLIC_KEY?.trim() || null, privateKey: process.env.VAPID_PRIVATE_KEY?.trim() || null, subject: process.env.VAPID_SUBJECT?.trim() || `mailto:${env.MAIL_FROM?.replace(/^.*<|>.*$/g, '') || 'admin@example.test'}` });
export const pushConfigured = () => { const v = vapid(); return Boolean(v.publicKey && v.privateKey); };

/** The signed "who is sending" header a push service asks for (VAPID, RFC 8292). */
export function vapidAuthorization(endpoint: string, keys: { publicKey: string; privateKey: string; subject: string }, atMs: number): string {
  const pub = Buffer.from(keys.publicKey, 'base64url');
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID public key must be an uncompressed P-256 point.');
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33, 65)) } });
  const unsigned = `${b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(atMs / 1000) + 12 * 3600, sub: keys.subject }))}`;
  const signature = createSign('SHA256').update(unsigned).sign({ key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** Wakes one browser. Returns false when push is not set up or the browser's subscription is gone. */
export async function sendPush(endpoint: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const keys = vapid();
  if (!keys.publicKey || !keys.privateKey) return false;
  try {
    const response = await fetchImpl(endpoint, { method: 'POST', headers: { authorization: vapidAuthorization(endpoint, { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: keys.subject }, now().getTime()), ttl: '3600', urgency: 'normal', 'content-length': '0' }, signal: AbortSignal.timeout(10_000) });
    if (response.status === 404 || response.status === 410) await query(`update msg_user_setting set push_subscriptions = coalesce((select jsonb_agg(s) from jsonb_array_elements(push_subscriptions) s where s->>'endpoint' <> $1), '[]'::jsonb) where push_subscriptions::text like '%' || $1 || '%'`, [endpoint]);
    return response.ok;
  } catch { return false; }
}
