// The notification centre. Other modules call notify(agencyId, userId, {...}); each person chooses,
// per kind of event, whether it shows in the app, arrives by email (at once or in a daily or weekly
// summary) and as a browser notification. Email and browser notifications never carry details:
// they say that something is waiting and link back to SupportSync.
import { hold } from '../../lib/job-notices.js';
import { button, type Mail, type MailBlock, mailIn, mailText } from './mail.js';
import { scopeNow } from '../../db/scope.js';
import { inOwnWords } from '../../platform/engine.js';
import { usDays } from '../../lib/words.js';
import { createHash, createPrivateKey, createSign, randomInt } from 'node:crypto';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { localParts, quietHours } from './rules.js';
import { type EmailPref, type EventPref, type NoticePhone, type NotifyPrefs, saveUserSetting, userSetting } from './settings.js';
import { normalizePhone } from '../../platform/engine.js';
import { fieldError } from '../../platform/actions.js';
import { queueOutbox } from '../scheduling/tables.js';
import { staffPath } from '../platform-console/holdings.js';
import { badRequest } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';

export interface NotificationEvent { key: string; label: string; group: string; description?: string; /** Comes through quiet hours unless the agency decides otherwise. */ urgent?: boolean; /** Nobody can turn it off or let it wait: every way they have is used. */ always?: boolean; defaults: EventPref }
const catalog = new Map<string, NotificationEvent>();

/** Modules add their own kinds of notification here so people can choose how to hear about them. */
export function registerNotificationEvent(event: Omit<NotificationEvent, 'defaults'> & { defaults?: Partial<EventPref> }): void {
  catalog.set(event.key, { ...event, defaults: { in_app: true, email: 'off', push: false, text: 'off', ...(event.defaults ?? {}) } });
}
export const notificationEvents = () => [...catalog.values()];

/** One line of a summary: what happened, in words to the reader. The labels of the settings page say when to be told and do not read as news. */
const SUMMARY: Record<string, [one: string, many: string]> = {
  'visit.safety_overdue': ['colleague has not checked out from a visit', 'colleagues have not checked out from visits'], 'calendar.reminder': ['calendar reminder', 'calendar reminders'], 'calendar.arrival': ['member arrived to see you', 'members arrived to see you'],
  'calendar.booking': ['online booking was made or changed', 'online bookings were made or changed'], 'calendar.change': ['change to your events', 'changes to your events'], 'calendar.outside': ['problem with your outside calendar', 'problems with your outside calendar'],
  'eligibility.change': ['coverage change for your members', 'coverage changes for your members'], 'task.assigned': ['new task for you', 'new tasks for you'], 'task.mention': ['mention of you on a task', 'mentions of you on tasks'], 'task.comment': ['new comment on your tasks', 'new comments on your tasks'],
  'task.reminder': ['task reminder', 'task reminders'], 'task.completed': ['task you follow was completed', 'tasks you follow were completed'], 'task.unblocked': ['task you were waiting on was completed', 'tasks you were waiting on were completed'], 'task.escalated': ['overdue task of a colleague you cover', 'overdue tasks of colleagues you cover'],
  'integration.trouble': ['connection to another system stopped working', 'connections to other systems stopped working'], 'message.assigned': ['conversation assigned to you', 'conversations assigned to you'], 'message.reply': ['reply in your conversations', 'replies in your conversations'], 'message.mention': ['mention of you in a note', 'mentions of you in notes'],
  'message.sla': ['reply is due or overdue', 'replies are due or overdue'], 'message.escalated': ['member of your team is waiting too long for a reply', 'members of your team are waiting too long for a reply'], 'message.failed': ['message of yours didn’t go through', 'messages of yours didn’t go through'], 'message.optout': ['person opted out of texts', 'people opted out of texts'],
  'message.urgent': ['urgent conversation', 'urgent conversations'], 'message.unsnoozed': ['snoozed conversation is back', 'snoozed conversations are back'], 'template.waiting': ['message template to approve', 'message templates to approve'], 'template.decided': ['answer on your message template', 'answers on your message templates'],
  'chat.direct': ['direct message', 'direct messages'], 'chat.mention': ['mention of you in staff chat', 'mentions of you in staff chat'], 'chat.reply': ['reply in your chat threads', 'replies in your chat threads'], 'broadcast.finished': ['broadcast of yours finished', 'broadcasts of yours finished'],
  'approval.waiting': ['approval waiting for you', 'approvals waiting for you'], 'approval.decided': ['answer to your approval request', 'answers to your approval requests'], 'automation.notice': ['notice from an automation', 'notices from automations'], 'automation.failed': ['automation failed or was stopped', 'automations failed or were stopped'],
  'visit.draft': ['visit note draft to finish', 'visit note drafts to finish'], 'record.reply': ['reply to your note', 'replies to your notes'], 'record.mention': ['mention of you in a note', 'mentions of you in notes'], 'import.finished': ['import of yours finished', 'imports of yours finished'], 'visit.waiting': ['time someone waited for your video visit', 'times someone waited for your video visits'],
  'safety.crisis': ['person who wrote to us may be in danger', 'people who wrote to us may be in danger'],
  general: ['other notification', 'other notifications'],
};
export const summaryWords = (event: string, n: number, label: string): string => SUMMARY[event]?.[n === 1 ? 0 : 1] ?? label;
export const summaryLine = (event: string, n: number, label: string): string => (SUMMARY[event] ? `${n} ${summaryWords(event, n, label)}` : `${label} (${n})`);

registerNotificationEvent({ key: 'message.assigned', group: 'Conversations', label: 'A conversation is assigned to me', defaults: { push: true } });
registerNotificationEvent({ key: 'message.reply', group: 'Conversations', label: 'Someone replies in my conversation', defaults: { push: true } });
registerNotificationEvent({ key: 'message.mention', group: 'Conversations', label: 'Someone mentions me in an internal note', defaults: { email: 'daily', push: true } });
registerNotificationEvent({ key: 'message.sla', group: 'Conversations', label: 'A reply is nearly due or overdue', defaults: { push: true } });
registerNotificationEvent({ key: 'message.escalated', group: 'Conversations', label: 'Reply overdue for a member on my team’s caseload', urgent: true, defaults: { push: true } });
registerNotificationEvent({ key: 'message.failed', group: 'Conversations', label: 'A message I sent could not be delivered or was stopped' });
registerNotificationEvent({ key: 'message.optout', group: 'Conversations', label: 'Someone on my caseload opted out of texts', defaults: { push: true } });
registerNotificationEvent({ key: 'message.urgent', group: 'Conversations', label: 'A conversation of mine is marked urgent', defaults: { push: true } });
registerNotificationEvent({ key: 'message.unsnoozed', group: 'Conversations', label: 'A snoozed conversation comes back' });
registerNotificationEvent({ key: 'message.connection', group: 'Conversations', label: 'Texting, email or a mailbox loses its connection', defaults: { email: 'instant', push: true } });
registerNotificationEvent({ key: 'template.waiting', group: 'Message templates', label: 'Message template pending my approval' });
registerNotificationEvent({ key: 'template.decided', group: 'Message templates', label: 'My message template is approved or returned' });
registerNotificationEvent({ key: 'chat.direct', group: 'Staff chat', label: 'Someone sends me a direct message', defaults: { push: true } });
registerNotificationEvent({ key: 'chat.mention', group: 'Staff chat', label: 'Someone mentions me in a channel', defaults: { push: true } });
registerNotificationEvent({ key: 'chat.reply', group: 'Staff chat', label: 'Someone replies in a chat thread I am part of', defaults: { push: true } });
registerNotificationEvent({ key: 'broadcast.finished', group: 'Broadcasts', label: 'A broadcast I started finishes' });
registerNotificationEvent({ key: 'general', group: 'Everything else', label: 'Other notifications' });

export interface NotifyInput {
  /** Kind of event, e.g. "message.assigned". Unknown keys use the "Other notifications" preferences. */
  event?: string; title: string; body?: string | null; link?: string | null;
  /** Shown as the icon and used by the filters in the notification list. */
  kind?: string;
  /** Comes through the person's quiet hours, unless the agency decided otherwise for this kind (Admin, Texting and email, Notifications to staff). */
  urgent?: boolean;
  /** Who did it, for the filter by person. Left out, it is the person whose request this is. */
  actorId?: string | null;
  /** The title and the text hold counts and numbers only, so the email may repeat them. Never set it when either can name a person or a health detail. */
  countsOnly?: boolean;
}
export interface NotifyResult { inApp: boolean; email: EmailPref; push: boolean; text: boolean; id: string | null }

export function prefFor(events: Record<string, Partial<EventPref>>, event: string): EventPref {
  const own = catalog.get(event); const base = own?.defaults ?? catalog.get('general')!.defaults; if (own?.always) return base;
  return { ...base, ...(events[event] ?? (catalog.has(event) ? {} : events.general) ?? {}) };
}

const appUrl = () => env.WEB_ORIGINS[0] ?? env.BETTER_AUTH_URL;

/** Tells one person about something, the way they have chosen to hear about it. Never throws: a failed notification must not undo the work that caused it. */
export async function notify(agencyId: string, userId: string | null | undefined, input: NotifyInput): Promise<NotifyResult> {
  const nothing: NotifyResult = { inApp: false, email: 'off', push: false, text: false, id: null };
  if (!userId) return nothing;
  input = { ...input, title: usDays(input.title), ...(input.body ? { body: usDays(input.body) } : {}) };
  try {
    const member = await query<{ email: string; timezone: string; agency: string; urgent_events: Record<string, boolean> | null; ours: boolean }>(
      `select u.email, a.timezone, a.name as agency, coalesce(a.settings->'platform'->>'company' = 'true', false) as ours, a.settings #> '{messaging,urgentEvents}' as urgent_events from membership m join "user" u on u.id = m.user_id join agency a on a.id = m.agency_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [agencyId, userId]);
    if (!member[0]) return nothing;
    // Our own sales tells only whoever works in it today.
    if (member[0].ours && !(await (await import('../platform-console/sales/door.js')).onlySales([{ id: userId }])).length) return nothing;
    input = { ...input, title: await inOwnWords(agencyId, input.title), ...(input.body ? { body: await inOwnWords(agencyId, input.body) } : {}) };
    const setting = await userSetting(agencyId, userId);
    const event = input.event ?? 'general';
    const pref = prefFor(setting.notify.events, event);
    // A job that finds many at once tells them as one. Anything urgent is told as it is.
    const own = catalog.get(event);
    if (!input.urgent && !own?.urgent && !own?.always && hold({ agencyId, userId, kind: event, title: input.title, body: input.body, link: input.link, words: (n) => summaryLine(event, n, own?.label ?? catalog.get('general')!.label), send: () => notify(agencyId, userId, input), sum: (title, body, link) => notify(agencyId, userId, { event, kind: input.kind, title, body, link, countsOnly: true }) })) return { ...nothing, inApp: true };
    const at = now();
    const paused = Boolean(setting.notify.pausedUntil && new Date(setting.notify.pausedUntil) > at);
    // Do not disturb and being out of office both hold back email and browser notices; the list in the app still fills.
    const away = async () => (await (await import('../tasks/away.js')).outNow(agencyId, member[0]!.timezone, [userId])).length > 0;
    const urgent = catalog.get(event)?.always || (member[0].urgent_events?.[event] ?? input.urgent ?? catalog.get(event)?.urgent ?? false);
    const dnd = !urgent && (paused || quietHours(at, member[0].timezone, setting.notify.quietStart, setting.notify.quietEnd).quiet || await away());
    let id: string | null = null;
    if (pref.in_app) {
      const rows = await query<{ id: string }>(
        `insert into notification (agency_id, user_id, kind, title, body, link, created_at, event, actor_id, severity) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [agencyId, userId, input.kind ?? event.split('.')[0] ?? 'info', input.title.slice(0, 300), input.body?.slice(0, 1000) ?? null, input.link ?? null, at, event, input.actorId ?? scopeNow()?.user ?? null, input.urgent ? 'urgent' : 'normal']);
      id = rows[0]?.id ?? null;
    }
    if (pref.email === 'instant' && !dnd) {
      // Words that only count, such as the end of an import, may stand in the email. Everything else may name a person, so it is left out.
      if (catalog.get(event)?.always) await queueStaffEmail(agencyId, userId, member[0].email, `Urgent: open SupportSync now (${member[0].agency})`, mailIn('en', 'Act now', `Someone who wrote to ${member[0].agency} may be in danger. You have an urgent task.`, button('Open the task', `${appUrl()}${staffPath(member[0].ours, input.link ?? '/tasks')}`)), 'notification');
      else await queueStaffEmail(agencyId, userId, member[0].email, input.countsOnly ? input.title : `${member[0].agency}: you have a new notification`, input.countsOnly
        ? mailIn('en', input.title, input.body, button('Open', `${appUrl()}${staffPath(member[0].ours, input.link ?? '/notifications')}`), { kind: 'link', before: '', label: 'Choose which emails you get', url: `${appUrl()}${staffPath(member[0].ours, '/notifications')}` })
        : mailIn('en', 'You have a new notification', `There is something new for you at ${member[0].agency}.`, button('View notification', `${appUrl()}${staffPath(member[0].ours, input.link ?? '/notifications')}`), privately(member[0].ours)), 'notification');
      if (id) await query(`update notification set emailed_at = $2 where id = $1`, [id, at]);
    }
    let pushed = false;
    if (pref.push && !dnd && setting.push_subscriptions.length) pushed = (await Promise.all(setting.push_subscriptions.map((s) => sendPush(s.endpoint)))).some(Boolean);
    const texted = pref.text === 'instant' && !dnd && await textStaff(agencyId, userId, setting.notify.phone, member[0].agency, catalog.get(event)?.always === true);
    return { inApp: pref.in_app, email: pref.email, push: pushed, text: texted, id };
  } catch {
    return nothing;
  }
}

export const notifyMany = (agencyId: string, userIds: Array<string | null | undefined>, input: NotifyInput) =>
  Promise.all([...new Set(userIds.filter((id): id is string => Boolean(id)))].map((id) => notify(agencyId, id, input)));

/** Why the email says so little, and where to choose which emails come. */
const privately = (ours: boolean): MailBlock => ({ kind: 'link', before: 'To protect privacy, our emails leave out the details.', label: 'Choose which emails you get', url: `${appUrl()}${staffPath(ours, '/notifications')}` });
async function queueStaffEmail(agencyId: string, userId: string, to: string, subject: string, mail: Mail, kind: string): Promise<void> {
  await query(
    `insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, user_id, kind, meta, created_at) values ($1,'email',$2,$2,$3,$4,'queued',$5,$6,$7,$8)`,
    [agencyId, to, subject, mailText(mail), userId, kind, JSON.stringify({ staff: true, mail }), now()]);
}

/** At most one text in ten minutes, however much happens: the text only says that something waits. */
const TEXT_GAP = 10 * 60_000;
/** A text to the person's own confirmed number. It never says what the notification is about. A number that answered STOP gets nothing. */
async function textStaff(agencyId: string, userId: string, phone: NoticePhone | null | undefined, agency: string, /** Somebody may be in danger: it goes whatever was texted before. */ rightAway = false): Promise<boolean> {
  if (!phone?.confirmed_at) return false; const at = now();
  if ((await query(`select 1 from msg_optout where agency_id = $1 and channel = 'sms' and address = $2`, [agencyId, phone.number])).length) return false;
  const [mine] = await query(`insert into msg_user_setting (agency_id, user_id, texted_at, updated_at) values ($1,$2,$3,$3) on conflict (agency_id, user_id) do update set texted_at = excluded.texted_at where msg_user_setting.texted_at is null or msg_user_setting.texted_at <= $4 returning user_id`, [agencyId, userId, at, new Date(at.getTime() - (rightAway ? 0 : TEXT_GAP))]);
  if (!mine) return false;
  await queueOutbox({ agencyId, channel: 'sms', to: phone.number, body: rightAway ? `${agency}: URGENT. Open SupportSync now.` : `${agency}: you have a new notification in SupportSync.`, kind: 'notification', userId, meta: { staff: true }, at }); return true;
}

type Period = 'hourly' | 'daily' | 'weekly';
/**
 * Summaries by email and by text, each hour, each day at the person's own time, or on Mondays. Unread notifications of the kinds chosen are
 * counted; a summary holds counts and no details. Kinds nobody changed follow their standard, so a person who never opened the settings gets theirs too.
 */
export async function sendDigests(): Promise<number> {
  const at = now(); let sent = 0;
  const rows = await query<{ agency_id: string; user_id: string; notify: Partial<NotifyPrefs> | null; digest_sent_at: Date | null; hourly_sent_at: Date | null; email: string; timezone: string; agency: string; ours: boolean }>(
    `select m.agency_id, m.user_id, coalesce(a.settings->'platform'->>'company' = 'true', false) as ours, s.notify, s.digest_sent_at, s.hourly_sent_at, u.email, a.timezone, a.name as agency
       from membership m join "user" u on u.id = m.user_id join agency a on a.id = m.agency_id left join msg_user_setting s on s.agency_id = m.agency_id and s.user_id = m.user_id where m.status = 'active'`);
  for (const row of rows) await inAgency(row.agency_id, async () => {
    if (row.ours && !(await (await import('../platform-console/sales/door.js')).onlySales([{ id: row.user_id }])).length) return;
    const local = localParts(at, row.timezone); const own = row.notify?.events ?? {}; const kinds = notificationEvents();
    const daily = local.hour >= (row.notify?.digestHour ?? 8) && !(row.digest_sent_at && at.getTime() - new Date(row.digest_sent_at).getTime() < 20 * 3600_000);
    const quiet = quietHours(at, row.timezone, row.notify?.quietStart ?? null, row.notify?.quietEnd ?? null).quiet || Boolean(row.notify?.pausedUntil && new Date(row.notify.pausedUntil) > at);
    const hourly = !quiet && !(row.hourly_sent_at && at.getTime() - new Date(row.hourly_sent_at).getTime() < 3600_000);
    const now_: Period[] = [...(hourly ? ['hourly' as const] : []), ...(daily ? ['daily' as const, ...(local.weekday === 1 ? ['weekly' as const] : [])] : [])];
    const byEmail = kinds.filter((e) => now_.includes(prefFor(own, e.key).email as Period)); const byText = row.notify?.phone?.confirmed_at ? kinds.filter((e) => now_.includes(prefFor(own, e.key).text as Period)) : [];
    if (daily) await query(`insert into msg_user_setting (agency_id, user_id, digest_sent_at, updated_at) values ($1,$2,$3,$3) on conflict (agency_id, user_id) do update set digest_sent_at = excluded.digest_sent_at`, [row.agency_id, row.user_id, at]);
    if (!byEmail.length && !byText.length) return;
    // Each kind counts from its own last summary: what an hourly one told is not told again by it.
    const lastDay = row.digest_sent_at ? new Date(row.digest_sent_at) : new Date(at.getTime() - 7 * 86400_000); const lastHour = row.hourly_sent_at ? new Date(row.hourly_sent_at) : new Date(at.getTime() - 3600_000);
    const news = await query<{ event: string; created_at: Date }>(`select coalesce(event, 'general') as event, created_at from notification where agency_id = $1 and user_id = $2 and read_at is null and archived_at is null and created_at > $3`, [row.agency_id, row.user_id, new Date(Math.min(lastDay.getTime(), lastHour.getTime()))]);
    const count = (key: string, period: string) => news.filter((n) => (n.event === key || (key === 'general' && !catalog.has(n.event))) && new Date(n.created_at) > (period === 'hourly' ? lastHour : lastDay)).length;
    const lines = byEmail.map((e) => ({ key: e.key, label: e.label, count: count(e.key, prefFor(own, e.key).email) })).filter((l) => l.count > 0);
    const texts = byText.some((e) => count(e.key, prefFor(own, e.key).text) > 0);
    if (hourly && (lines.length || texts)) await query(`insert into msg_user_setting (agency_id, user_id, hourly_sent_at, updated_at) values ($1,$2,$3,$3) on conflict (agency_id, user_id) do update set hourly_sent_at = excluded.hourly_sent_at`, [row.agency_id, row.user_id, at]);
    if (texts && await textStaff(row.agency_id, row.user_id, row.notify!.phone, row.agency)) sent += 1;
    if (!lines.length) return;
    await queueStaffEmail(row.agency_id, row.user_id, row.email, `Your summary from ${row.agency}`,
      mailIn('en', 'Your summary', `Here is what is waiting for you at ${row.agency}.`, { kind: 'list', items: lines.map((l) => ({ side: String(l.count), text: summaryWords(l.key, l.count, l.label) })) }, button('Open your notifications', `${appUrl()}${staffPath(row.ours, '/notifications')}`), privately(row.ours)), 'digest');
    sent += 1;
  });
  return sent;
}

// ---------- The person's own number ----------
const CODE_MINUTES = 10; const codeHash = (agencyId: string, userId: string, number: string, code: string) => createHash('sha256').update(`${agencyId}:${userId}:${number}:${code}`).digest('hex');
/** Sends a code to a number the person typed. At most five an hour, so that nobody uses it to bother a stranger. */
export async function askNoticePhone(ctx: Ctx, typed: string): Promise<{ sent: true }> {
  const number = normalizePhone(typed); if (!number || !/^\+1\d{10}$/.test(number)) throw fieldError('number', 'Enter a US mobile number with its area code.');
  if ((await query(`select 1 from msg_optout where agency_id = $1 and channel = 'sms' and address = $2`, [ctx.agency.id, number])).length) throw fieldError('number', 'This number stopped texts from the agency. Text START to the agency’s number first.');
  const s = await userSetting(ctx.agency.id, ctx.user.id); const at = now(); const asked = (s.notify.phone?.asked ?? []).filter((x) => at.getTime() - new Date(x).getTime() < 3600_000); if (asked.length >= 5) throw badRequest('Five codes were sent within an hour. Try again later.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await saveUserSetting(ctx.agency.id, ctx.user.id, { notify: { ...s.notify, phone: { number, confirmed_at: null, code_hash: codeHash(ctx.agency.id, ctx.user.id, number, code), code_until: new Date(at.getTime() + CODE_MINUTES * 60_000).toISOString(), tries: 0, asked: [...asked, at.toISOString()] } } });
  await queueOutbox({ agencyId: ctx.agency.id, channel: 'sms', to: number, body: `${code} is your SupportSync code. It ends in ${CODE_MINUTES} minutes.`, kind: 'staff_code', userId: ctx.user.id, meta: { staff: true, secret: true }, at }); return { sent: true };
}
export async function confirmNoticePhone(ctx: Ctx, code: string): Promise<{ number: string }> {
  const s = await userSetting(ctx.agency.id, ctx.user.id); const p = s.notify.phone; const at = now();
  if (!p?.code_hash || !p.code_until || new Date(p.code_until) < at || (p.tries ?? 0) >= 5) throw fieldError('code', 'This code has ended. Send a new one.');
  const good = codeHash(ctx.agency.id, ctx.user.id, p.number, code.trim()) === p.code_hash;
  await saveUserSetting(ctx.agency.id, ctx.user.id, { notify: { ...s.notify, phone: good ? { number: p.number, confirmed_at: at.toISOString() } : { ...p, tries: (p.tries ?? 0) + 1 } } });
  if (!good) throw fieldError('code', 'The code is incorrect.'); return { number: p.number };
}
export async function removeNoticePhone(ctx: Ctx): Promise<{ ok: true }> { const s = await userSetting(ctx.agency.id, ctx.user.id); await saveUserSetting(ctx.agency.id, ctx.user.id, { notify: { ...s.notify, phone: null } }); return { ok: true }; }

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
