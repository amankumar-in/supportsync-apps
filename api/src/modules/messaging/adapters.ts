// One interface for everything that carries a message out of SupportSync. Texts go through Twilio,
// email through ZeptoMail (Zoho). Without keys the simulator stands in: nothing leaves this computer, the
// message is marked "simulated", and the screens say plainly that the channel is not connected.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../env.js';
import { splitQuoted } from './rich-text.js';

export interface OutboundMessage {
  id: string; channel: 'sms' | 'email'; to: string; subject: string | null; body: string; /** The same words with the agency's logo and color. */ html?: string | null; from?: string | null;
  /** Email only. */ moreTo?: string[]; cc?: string[]; bcc?: string[]; replyTo?: string | null; /** The sender's name; the address stays the connected one, or `fromAddress`. */ fromName?: string | null; /** The agency's own address, proven (own-domain.ts). */ fromAddress?: string | null;
  /** `content` is text, or the bytes of a file. */
  attachments?: Array<{ filename: string; content_type?: string; content: string | Buffer; /** Shown inside the words, which name it by this. */ cid?: string }>; statusCallbackUrl?: string | null; headers?: Record<string, string>;
}
export interface DeliveryResult { ok: boolean; providerId: string | null; status: 'sent' | 'delivered' | 'failed'; error: string | null; retry: boolean; simulated: boolean }
export interface DeliveryAdapter {
  key: 'twilio' | 'zeptomail' | 'simulator';
  label: string;
  channel: 'sms' | 'email';
  /** True only when real messages can leave. */
  live: boolean;
  from: string | null;
  send(message: OutboundMessage, fetchImpl?: typeof fetch): Promise<DeliveryResult>;
}

const twilio = () => ({ sid: process.env.TWILIO_ACCOUNT_SID?.trim() || null, token: process.env.TWILIO_AUTH_TOKEN?.trim() || null, from: process.env.TWILIO_FROM?.trim() || null });
export const twilioConfigured = () => { const t = twilio(); return Boolean(t.sid && t.token && t.from); };
export const zeptoConfigured = () => Boolean(env.ZEPTOMAIL_TOKEN && env.ZEPTOMAIL_API_URL && env.MAIL_FROM);

const failure = (error: string, retry: boolean): DeliveryResult => ({ ok: false, providerId: null, status: 'failed', error, retry, simulated: false });

/** Plain-language reason for the Twilio error codes staff are most likely to meet. */
export function twilioErrorText(code: number | string | null | undefined, fallback?: string | null): string {
  switch (Number(code)) {
    case 21211: case 21614: return 'This number can’t receive texts. Enter a mobile number.';
    case 21610: return 'This number opted out of texts with the carrier (replied STOP).';
    case 21408: return 'Texting to this region is not turned on for the agency’s number.';
    case 30003: return 'The phone is switched off or out of reach.';
    case 30004: return 'The phone blocked the message.';
    case 30005: return 'The number is no longer in service.';
    case 30006: return 'This is a landline or can’t receive texts.';
    case 30007: return 'The carrier filtered the message.';
    case 30034: return 'The agency’s texting number is not registered with carriers yet.';
    default: return fallback?.trim() || 'The text could not be delivered.';
  }
}

export const twilioAdapter: DeliveryAdapter = {
  key: 'twilio', label: 'Twilio', channel: 'sms', live: true,
  get from() { return twilio().from; },
  async send(message, fetchImpl = fetch) {
    const t = twilio();
    if (!t.sid || !t.token || !t.from) return failure('Texting is not connected yet.', false);
    const form = new URLSearchParams({ To: message.to, Body: message.body });
    if (t.from.startsWith('MG')) { form.set('MessagingServiceSid', t.from); if (message.from) form.set('From', message.from); } else form.set('From', message.from || t.from);
    if (message.statusCallbackUrl) form.set('StatusCallback', message.statusCallbackUrl);
    let response: Response;
    try {
      response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, {
        method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${t.sid}:${t.token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString(), signal: AbortSignal.timeout(20_000),
      });
    } catch { return failure('The texting service could not be reached.', true); }
    const data = (await response.json().catch(() => ({}))) as { sid?: string; status?: string; code?: number; message?: string };
    if (!response.ok) return failure(twilioErrorText(data.code, response.status === 401 ? 'The texting service rejected the account keys.' : data.message), response.status >= 500 || response.status === 429);
    return { ok: true, providerId: data.sid ?? null, status: 'sent', error: null, retry: false, simulated: false };
  },
};

/** "Harbor Care <mail@example.org>": the name an email shows, with the connected address. */
export const namedSender = (name: string | null | undefined, from: string): string => {
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from.trim(); const plain = [...(name ?? '')].filter((ch) => ch >= ' ').join('').replace(/["<>\\]/g, '').trim();
  return plain ? `"${plain}" <${address}>` : from;
};

/** "Name <address>" or a bare address, as ZeptoMail wants it. */
const person = (value: string) => { const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value); return m ? { address: m[2]!.trim(), ...(m[1]!.trim() ? { name: m[1]!.trim() } : {}) } : { address: value.trim() }; };
const inbox = (value: string) => ({ email_address: person(value) });
const MAX_MAIL = 15 * 1024 * 1024;
/** The send address differs by region and is copied from the agent's page: the whole address, or only its start. */
export const zeptoUrl = () => { const url = env.ZEPTOMAIL_API_URL!.trim().replace(/\/+$/, ''); return /\/email$/.test(url) ? url : `${url.replace(/\/v1\.1$/, '')}/v1.1/email`; };
const UNSURE = 'Unknown, check before sending again. The email service did not say whether it took the message.';

export const zeptoAdapter: DeliveryAdapter = {
  key: 'zeptomail', label: 'ZeptoMail', channel: 'email', live: true,
  get from() { return env.MAIL_FROM ?? null; },
  async send(message, fetchImpl = fetch) {
    if (!zeptoConfigured()) return failure('Email is not connected yet.', false);
    const pictures = (message.attachments ?? []).filter((a) => a.cid && message.html).map((a) => ({ cid: a.cid!, name: a.filename, mime_type: a.content_type || 'image/png', content: Buffer.from(a.content as Buffer).toString('base64') }));
    const files = (message.attachments ?? []).filter((a) => !a.cid || !message.html).map((a) => ({ name: a.filename, mime_type: a.content_type || 'application/octet-stream', content: (typeof a.content === 'string' ? Buffer.from(a.content, 'utf8') : a.content).toString('base64') }));
    const sender = person(message.from || namedSender(message.fromName, message.fromAddress ?? env.MAIL_FROM!));
    const body = JSON.stringify({
      from: sender, to: [message.to, ...(message.moreTo ?? [])].map(inbox), subject: message.subject || '(no subject)', textbody: message.body, ...(message.html ? { htmlbody: message.html } : {}),
      ...(message.cc?.length ? { cc: message.cc.map(inbox) } : {}), ...(message.bcc?.length ? { bcc: message.bcc.map(inbox) } : {}), ...(message.replyTo ? { reply_to: [person(message.replyTo)] } : {}),
      ...(message.headers && Object.keys(message.headers).length ? { mime_headers: message.headers } : {}), ...(files.length ? { attachments: files } : {}), ...(pictures.length ? { inline_images: pictures } : {}),
      client_reference: message.id, track_opens: false, track_clicks: false, // nothing watches what a member opens or follows
    });
    if (Buffer.byteLength(body) > MAX_MAIL) return failure('The email and its files are larger than 15 MB, the most the email service takes. Remove a file, or share it in a secure message.', false);
    const token = env.ZEPTOMAIL_TOKEN!.trim().replace(/^zoho-enczapikey\s+/i, '');
    let response: Response;
    try {
      response = await fetchImpl(zeptoUrl(), { method: 'POST', headers: { authorization: `Zoho-enczapikey ${token}`, 'content-type': 'application/json', accept: 'application/json' }, body, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      // Only a connection that was never made is safe to try again: the service takes no key against sending twice.
      const code = (error as { cause?: { code?: string } }).cause?.code ?? '';
      return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT/.test(code) ? failure('The email service could not be reached.', true) : failure(UNSURE, false);
    }
    type Answer = { request_id?: string; data?: { error_code?: string; message?: string }; error?: { code?: string; message?: string; details?: Array<{ code?: string; message?: string; target?: string }> } };
    const data = (await response.json().catch(() => ({}))) as Answer;
    if (response.ok) return { ok: true, providerId: data.request_id ?? message.id, status: 'sent', error: null, retry: false, simulated: false };
    if (response.status === 429) return failure('The email service is busy. The message will be tried again.', true);
    if (response.status === 401 || response.status === 403) return failure('The email account’s key was refused.', false);
    if (response.status >= 500) return failure(UNSURE, false);
    const said = data.error?.details?.map((d) => [d.message, d.target].filter(Boolean).join(': ')).filter(Boolean).join('; ') || data.error?.message || data.data?.message;
    return failure(`The email service refused the message${said ? `: ${said}` : ''}.`.slice(0, 300), false);
  },
};

let simulatorSerial = 0;
const simulator = (channel: 'sms' | 'email'): DeliveryAdapter => ({
  key: 'simulator', label: 'Simulator', channel, live: false, from: channel === 'sms' ? '+15555550100' : 'simulator@example.test',
  async send(message) {
    // A fictional address ending in 0000 (or "fail@") lets a developer see what a failed delivery looks like.
    if (/0000$/.test(message.to) || /^fail@/i.test(message.to)) return failure(`Simulated failure: the ${channel === 'sms' ? 'number is no longer in service' : 'email address does not accept mail'}.`, false);
    simulatorSerial += 1;
    return { ok: true, providerId: `SIM-${Date.now().toString(36)}-${simulatorSerial}`, status: 'delivered', error: null, retry: false, simulated: true };
  },
});
export const simulators = { sms: simulator('sms'), email: simulator('email') };

/** The carrier for a channel. Real sending needs keys; in production without keys nothing is sent at all. Anywhere else texts stay in the simulator, whatever keys are there: they can never reach a real phone. */
export function adapterFor(channel: 'sms' | 'email'): DeliveryAdapter | null {
  if (channel === 'sms' && twilioConfigured() && env.NODE_ENV === 'production') return twilioAdapter;
  if (channel === 'email' && zeptoConfigured()) return zeptoAdapter;
  return env.NODE_ENV === 'production' ? null : simulators[channel];
}

export interface ChannelStatus { channel: 'sms' | 'email'; connected: boolean; mode: 'live' | 'simulator' | 'off'; provider: string | null; from: string | null; message: string; missing: string[] }
export function channelStatus(channel: 'sms' | 'email'): ChannelStatus {
  const adapter = adapterFor(channel);
  const missing = channel === 'sms'
    ? (['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'] as const).filter((k) => !process.env[k]?.trim())
    : (['ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM'] as const).filter((k) => !env[k]);
  const word = channel === 'sms' ? 'Texting' : 'Email';
  if (adapter?.live) return { channel, connected: true, mode: 'live', provider: adapter.label, from: adapter.from, message: `${word} is connected.`, missing: [] };
  if (adapter) return { channel, connected: false, mode: 'simulator', provider: null, from: adapter.from, message: `${word} is not connected yet. Messages are simulated on this computer and do not reach anyone.`, missing };
  return { channel, connected: false, mode: 'off', provider: null, from: null, message: `${word} is not connected yet. Nothing can be sent until it is.`, missing };
}

// ---------- Checking that a webhook really came from the carrier ----------

const safeEqual = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Twilio signs the full URL followed by every posted field (sorted by name, name then value) with the account's auth token. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params).sort().reduce((acc, key) => acc + key + params[key], url);
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}
export function validTwilioSignature(authToken: string | null | undefined, signature: string | null | undefined, url: string, params: Record<string, string>): boolean {
  if (!authToken || !signature) return false;
  return safeEqual(twilioSignature(authToken, url, params), signature);
}

/** Resend signs webhooks the Svix way: HMAC-SHA256 of "id.timestamp.body" with the base64 secret after "whsec_". */
export function svixSignature(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  return createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
}
export function validSvixSignature(secret: string | null | undefined, headers: { id?: string; timestamp?: string; signature?: string }, body: string, nowMs: number, toleranceSeconds = 300): boolean {
  if (!secret || !headers.id || !headers.timestamp || !headers.signature) return false;
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > toleranceSeconds) return false;
  const expected = svixSignature(secret, headers.id, headers.timestamp, body);
  return headers.signature.split(' ').some((part) => { const [version, value] = part.split(','); return version === 'v1' && Boolean(value) && safeEqual(value!, expected); });
}

/** ZeptoMail signs the body it posts with the agent's authentication key: "producer-signature: ts=…;s=<base64, URL encoded>;s-algorithm=HmacSHA256". */
export function validZeptoSignature(key: string | null | undefined, header: string | null | undefined, body: string, nowMs: number, toleranceSeconds = 600): boolean {
  if (!key || !header) return false;
  const parts = Object.fromEntries(header.split(';').map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
  if (parts['s-algorithm'] !== 'HmacSHA256' || !parts.s || Math.abs(nowMs - Number(parts.ts)) > toleranceSeconds * 1000 || !Number.isFinite(Number(parts.ts))) return false;
  let given: string; try { given = decodeURIComponent(parts.s); } catch { return false; }
  return safeEqual(createHmac('sha256', key).update(body).digest('base64'), given);
}

/** What happened to sent emails, from a ZeptoMail notice. Each entry names the email by our own reference and the service's. */
export interface MailNotice { ids: string[]; what: 'delivered' | 'bounced' | 'complaint'; to: string[] }
export function zeptoNotices(event: unknown): MailNotice[] {
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : v ? [v] : []);
  const top = (event ?? {}) as Record<string, unknown>; const named = list(top.event_name).map(String);
  return list(top.event_message ?? top).flatMap((m) => {
    const words = [...named, ...list(m.event_name).map(String), ...list(m.event_data).map((d: any) => String(d?.object ?? ''))].join(' ').toLowerCase().replace(/[^a-z ]/g, '');
    const what = /hardbounce/.test(words) ? 'bounced' as const : /feedback|fbl|complaint/.test(words) ? 'complaint' as const : /delivered/.test(words) && !/undelivered/.test(words) ? 'delivered' as const : null;
    if (!what) return []; // a soft bounce is tried again by the service; opens and clicks are never asked for
    const info = list(m.email_info)[0] ?? {};
    const ids = [...new Set([info.client_reference, m.request_id, info.email_reference].filter((x): x is string => typeof x === 'string' && x.length > 0))];
    const to = list(info.to).map((t: any) => String(t?.email_address?.address ?? t?.address ?? '')).filter(Boolean);
    return ids.length ? [{ ids, what, to }] : [];
  });
}

export interface ReceivedEmail {
  text: string; html: string | null; from: string | null; cc: string[]; to: string[]; replyTo: string[]; headers: Record<string, string>; subject: string | null; messageId: string | null;
  authentication: { spf?: string; dkim?: string; dmarc?: string } | null; files: Array<{ id: string; name: string; mime: string; size: number; inline: boolean }>;
}
/** Reads an email Resend received (the webhook carries only its details). */
export async function fetchReceivedEmail(emailId: string, fetchImpl: typeof fetch = fetch): Promise<ReceivedEmail | null> {
  if (!env.RESEND_API_KEY) return null;
  try {
    const response = await fetchImpl(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, { headers: { authorization: `Bearer ${env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    const data = (await response.json()) as { text?: string | null; html?: string | null; from?: string; to?: string[]; cc?: string[]; reply_to?: string[]; headers?: Record<string, string> | null; subject?: string | null; message_id?: string | null;
      authentication?: ReceivedEmail['authentication']; attachments?: Array<{ id: string; filename?: string | null; content_type?: string | null; content_disposition?: string | null; content_id?: string | null; size?: number }> };
    return {
      text: data.text?.trim() ?? '', html: data.html ?? null, from: data.from ?? null, cc: data.cc ?? [], to: data.to ?? [], replyTo: data.reply_to ?? [], subject: data.subject ?? null, messageId: data.message_id ?? null, authentication: data.authentication ?? null,
      headers: Object.fromEntries(Object.entries(data.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])),
      files: (data.attachments ?? []).map((a, i) => ({ id: a.id, name: a.filename?.trim() || `File ${i + 1}`, mime: a.content_type || 'application/octet-stream', size: a.size ?? 0, inline: a.content_disposition === 'inline' && Boolean(a.content_id) })),
    };
  } catch { return null; }
}
/** The bytes of one file of a received email. Null when it could not be read: the message says so. */
export async function fetchReceivedFile(emailId: string, fileId: string, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  if (!env.RESEND_API_KEY) return null;
  try {
    const about = await fetchImpl(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(fileId)}`, { headers: { authorization: `Bearer ${env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(20_000) });
    const url = about.ok ? ((await about.json()) as { download_url?: string }).download_url : null; if (!url?.startsWith('https://')) return null;
    const file = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) }); return file.ok ? Buffer.from(await file.arrayBuffer()) : null;
  } catch { return null; }
}

const MAX_MAIL_FILES = 25; const MAX_MAIL_FILE = 25 * 1024 * 1024;
/** The files of a received email. Pictures inside a signature are left out. A file that can't be fetched is named, never left out silently. */
export async function fetchReceivedFiles(emailId: string, fetchImpl: typeof fetch = fetch): Promise<{ files: Array<{ filename: string; content: Buffer }>; lost: string[] }> {
  const files: Array<{ filename: string; content: Buffer }> = []; const lost: string[] = []; if (!env.RESEND_API_KEY) return { files, lost };
  try {
    const list = await fetchImpl(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments?limit=100`, { headers: { authorization: `Bearer ${env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(20_000) });
    if (!list.ok) return { files, lost: ['the attachments'] };
    const { data = [] } = (await list.json()) as { data?: Array<{ filename?: string | null; size?: number; content_disposition?: string | null; content_id?: string | null; download_url: string }> };
    for (const [i, a] of data.entries()) {
      if (/^inline/i.test(a.content_disposition ?? '') && a.content_id) continue; const filename = a.filename?.trim() || `Attachment ${i + 1}`;
      try {
        if (files.length >= MAX_MAIL_FILES || (a.size ?? 0) > MAX_MAIL_FILE) throw new Error('too large'); const got = await fetchImpl(a.download_url, { signal: AbortSignal.timeout(30_000) }); if (!got.ok) throw new Error(String(got.status));
        files.push({ filename, content: Buffer.from(await got.arrayBuffer()) });
      } catch { lost.push(filename); }
    }
  } catch { lost.push('the attachments'); }
  return { files, lost };
}

/** A picture or file of an inbound text. Only the texting provider's own address is asked, with the account's key; the store it points on to never sees the key. */
export async function fetchTextMedia(url: string, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  const t = twilio(); if (!t.sid || !t.token || !/^https:\/\/api\.twilio\.com\//.test(url)) return null;
  try {
    const got = await fetchImpl(url, { headers: { authorization: `Basic ${Buffer.from(`${t.sid}:${t.token}`).toString('base64')}` }, signal: AbortSignal.timeout(30_000) }); if (!got.ok || Number(got.headers.get('content-length') ?? 0) > MAX_MAIL_FILE) return null;
    const data = Buffer.from(await got.arrayBuffer()); return data.length && data.length <= MAX_MAIL_FILE ? data : null;
  } catch { return null; }
}

/** Removes the quoted earlier messages from an email reply so the thread shows only what is new. */
export const stripQuotedReply = (text: string): string => splitQuoted(text).text;
