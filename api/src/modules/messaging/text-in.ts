// A text that arrived: whose number it was written to, whether the provider already answered STOP or HELP, and its pictures, which are kept with the conversation. Nothing in it is trusted.
import { whyLeftOut } from '../documents/storage.js';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';
import { fetchTextMedia } from './adapters.js';
import { keepFile, type MessageFile } from './files.js';
import { numberAt } from './numbers.js';
import { receiveInbound, type InboundResult } from './service.js';

/** The agency that has the number, or the only one on this server. */
async function placeOf(to: string | null | undefined): Promise<{ agencyId: string; queueId: string | null; answersKeywords: boolean } | null> {
  const n = await numberAt(to); if (n) return { agencyId: n.agency_id, queueId: n.queue_id, answersKeywords: n.answers_keywords };
  const all = await query<{ id: string }>(`select id from agency where status <> 'suspended' order by created_at limit 2`); return all.length === 1 ? { agencyId: all[0]!.id, queueId: null, answersKeywords: false } : null;
}
const ENDINGS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'audio/mpeg': 'mp3', 'audio/amr': 'amr', 'text/vcard': 'vcf', 'text/x-vcard': 'vcf' };
/** What a file from outside is until staff check it. */
export const UNVERIFIED = 'Member reported - not verified';

/** Twilio's fields of one inbound text. */
export async function receiveText(params: Record<string, string>, fetchImpl?: typeof fetch): Promise<InboundResult | null> {
  if (!params.From) return null; const place = await placeOf(params.To); if (!place) return null; enterAgency(place.agencyId);
  if (params.MessageSid && (await query(`select 1 from msg_message where agency_id = $1 and meta->>'provider_id' = $2 limit 1`, [place.agencyId, params.MessageSid])).length) return { handled: 'duplicate', threadId: null, messageId: null, reply: null };
  const files: MessageFile[] = []; const lost: string[] = [];
  for (let i = 0; i < Math.min(Number(params.NumMedia) || 0, 10); i += 1) {
    const mime = (params[`MediaContentType${i}`] ?? '').split(';')[0]!.toLowerCase(); const name = `${mime.startsWith('image/') ? 'Picture' : 'File'} ${i + 1}${ENDINGS[mime] ? `.${ENDINGS[mime]}` : ''}`;
    const data = await fetchTextMedia(params[`MediaUrl${i}`] ?? '', fetchImpl);
    const why = data ? await whyLeftOut(data) : 'it could not be read';
    if (data && !why) files.push(await keepFile(place.agencyId, { name, mime, data, object: 'conversation', recordId: null, uploadedBy: null, description: UNVERIFIED })); else lost.push(`${name} was not kept: ${why}. Ask the person to send it again.`);
  }
  return receiveInbound(place.agencyId, { channel: 'sms', from: params.From, to: params.To ?? null, body: params.Body?.trim() || (files.length || lost.length ? '' : params.Body ?? ''), providerId: params.MessageSid ?? null, attachments: files, warnings: lost, queueId: place.queueId, answered: place.answersKeywords || Boolean(params.OptOutType) });
}

/** A message that claims to come from the provider but is not signed by it. Refused, and written down once an hour for each sender, so that a flood cannot fill the log. */
export async function noteBadSignature(what: string, ip: string, to?: string | null): Promise<void> {
  const agencyId = (await numberAt(to))?.agency_id ?? null; const summary = `Refused ${what} without a valid signature`;
  if ((await query(`select 1 from audit_log where action = 'security_event' and summary = $1 and ip is not distinct from $2 and agency_id is not distinct from $3 and at > $4 limit 1`, [summary, ip, agencyId, new Date(now().getTime() - 3600_000)])).length) return;
  await audit({ agencyId, userName: 'Texting and email', action: 'security_event', summary, ip });
}
