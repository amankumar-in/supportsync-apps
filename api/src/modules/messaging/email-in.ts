// An email that arrived: its details come from the mail service, its words are read into known parts, its files are kept with the conversation, and it goes to the
// conversation its address or subject names. Nothing in it is trusted: see rich-text.ts for what may stay and email.ts for the warnings.
import { whyLeftOut } from '../documents/storage.js';
import { env } from '../../env.js';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { fetchReceivedEmail, fetchReceivedFile, type ReceivedEmail } from './adapters.js';
import { inboxOf, isAutomatic, readAddress, threadOfAddress, warningsFor } from './email.js';
import { keepFile, refusedFile, type MessageFile } from './files.js';
import { docText, readEmailHtml, splitQuoted, textDoc, type ReadEmail } from './rich-text.js';
import { receiveInbound, type InboundResult } from './service.js';
import { loadAgency, messagingSettings } from './settings.js';

export interface EmailNotice { emailId: string; from: string | null; to: string[]; subject: string | null; messageId: string | null }
const MAX_FILES = 30; const MAX_FILE = 40 * 1024 * 1024;

/** The agency: the one whose address was written to, or the only one on this server. */
async function placeFor(to: string[]): Promise<{ agencyId: string; queueId: string | null } | null> {
  const found = await inboxOf(to); if (found) return found;
  const all = await query<{ id: string }>(`select id from agency where status <> 'suspended' order by created_at limit 2`); return all.length === 1 ? { agencyId: all[0]!.id, queueId: null } : null;
}

export function readWords(email: Pick<ReceivedEmail, 'text' | 'html'>): ReadEmail & { text: string } {
  const plain = splitQuoted(email.text);
  if (email.html) { const read = readEmailHtml(email.html); if (read.doc) return { ...read, text: docText(read.doc) }; }
  return { doc: null, text: plain.text, quoted: plain.quoted ? textDoc(plain.quoted) : null, images: 0, links: [] };
}

/** `unsubscribe`: the whole answer was that one word. The caller records it for the address. */
export async function receiveEmail(notice: EmailNotice, options: { fetchImpl?: typeof fetch; unsubscribe: (agencyId: string, address: string) => Promise<void> }): Promise<InboundResult | null> {
  const email = await fetchReceivedEmail(notice.emailId, options.fetchImpl);
  const from = readAddress(email?.from ?? notice.from) ?? readAddress(notice.from); if (!from) return null;
  const to = [...new Set([...notice.to, ...(email?.to ?? []), ...(email?.cc ?? [])])]; const place = await placeFor(to); if (!place) return null; enterAgency(place.agencyId);
  const agency = await loadAgency(place.agencyId); if (!agency) return null;
  const read = readWords({ text: email?.text ?? '', html: email?.html ?? null });
  if (/^\s*unsubscribe\s*[.!]?\s*$/i.test(read.text)) { await options.unsubscribe(place.agencyId, from.address); return null; }
  const files: MessageFile[] = []; const left: Array<{ name: string; why: string }> = [];
  for (const file of (email?.files ?? []).filter((f) => !f.inline).slice(0, MAX_FILES)) {
    const data = refusedFile(file.name) || file.size > MAX_FILE ? null : await fetchReceivedFile(notice.emailId, file.id, options.fetchImpl);
    const why = refusedFile(file.name) ? 'programs are refused' : data ? await whyLeftOut(data) : 'the file could not be read or is too large';
    if (data && !why) files.push(await keepFile(agency.id, { name: file.name, mime: file.mime, data, object: 'conversation', recordId: null, uploadedBy: null })); else left.push({ name: file.name, why: why! });
  }
  const settings = messagingSettings(agency); const domains = [settings.inboundEmail, readAddress(env.MAIL_FROM)?.address].flatMap((a) => (a ? [a.toLowerCase().split('@')[1]!] : []));
  const warnings = email ? [...warningsFor(email, read, { name: settings.displayName, domains }), ...left.map((f) => `${f.name} was not kept: ${f.why}.`)] : ['Only the subject arrived. Open the original email to read it.'];
  return receiveInbound(agency.id, {
    channel: 'email', from: from.address, senderName: from.name, to: to[0] ?? null, subject: email?.subject ?? notice.subject, body: read.text || (files.length ? '' : '(The email had no text.)'), doc: read.doc, quoted: read.quoted, images: read.images,
    cc: (email?.cc ?? []).flatMap((c) => { const r = readAddress(c); return r ? [r] : []; }), attachments: files, warnings, providerId: email?.messageId ?? notice.messageId ?? notice.emailId, automatic: email ? isAutomatic(email.headers) : false,
    threadId: to.map((a) => threadOfAddress(readAddress(a)?.address ?? '')).find(Boolean) ?? null, queueId: place.queueId,
  });
}
