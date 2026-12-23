// Email as a full channel: who gets a copy, where an answer goes, what an email that arrived says about itself, and passing a message on.
// Every copy goes through the same sending rules as the person the message is to (`decide`), when it is written and again when it leaves.
// Precedents: Front (reply all, Cc and Bcc from the address book, forwarding inside the conversation), Gmail (warnings on suspicious email).
import { createHmac } from 'node:crypto';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { addressOf, loadPerson, normalizeAddress, peopleOnAddress, PERSON_OBJECTS, type Person } from './people.js';
import type { ReceivedEmail } from './adapters.js';
import type { ReadEmail } from './rich-text.js';
import type { Purpose } from './rules.js';
import { decide, type ThreadRow } from './service.js';
import { messagingSettings } from './settings.js';

export interface CopyInput { object?: string; id?: string; userId?: string; address?: string; name?: string; /** In the To line instead of Cc. */ to?: boolean }
export interface Copy { name: string; address: string; object?: string; id?: string; userId?: string; to?: boolean }
export const MAX_COPIES = 20;

/** "Dana Lee <Dana@Example.org>" as a name and an address. */
export function readAddress(value: string | null | undefined): { name: string | null; address: string } | null {
  const text = (value ?? '').trim(); const m = /^(.*)<([^<>\s]+@[^<>\s]+)>\s*$/.exec(text);
  const address = (m ? m[2]! : text).toLowerCase(); if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(address)) return null;
  return { name: m?.[1]?.trim().replace(/^"|"$/g, '').trim() || null, address };
}

/** Finds who each copy is for. An address nobody can place is refused: nobody could say whether that person may be written to. */
export async function findCopies(ctx: Ctx, list: CopyInput[]): Promise<{ copies: Copy[]; problems: string[] }> {
  if (list.length > MAX_COPIES) throw badRequest(`An email can have at most ${MAX_COPIES} copies.`);
  const copies: Copy[] = []; const problems: string[] = [];
  const staff = async (where: 'id' | 'email', value: string) => (await query<{ id: string; name: string; email: string }>(`select u.id, u.name, u.email from "user" u join membership m on m.user_id = u.id and m.agency_id = $1 and m.status = 'active' where ${where === 'id' ? 'u.id = $2' : 'lower(u.email) = $2'} limit 1`, [ctx.agency.id, value]))[0];
  const add = (copy: Copy) => { if (!copies.some((c) => c.address === copy.address)) copies.push(copy); };
  for (const item of list) {
    const to = item.to ? { to: true } : {};
    if (item.userId) { const u = await staff('id', item.userId); if (!u) throw notFound('Person'); add({ name: u.name, address: u.email.toLowerCase(), userId: u.id, ...to }); continue; }
    let { object, id } = item;
    if (!object || !id) {
      const read = readAddress(item.address); if (!read) { problems.push(`“${item.address ?? ''}” is not an email address.`); continue; }
      const u = await staff('email', read.address); if (u) { add({ name: u.name, address: read.address, userId: u.id, ...to }); continue; }
      const people = await peopleOnAddress(ctx.agency.id, 'email', read.address);
      if (people.length !== 1) { problems.push(people.length ? `${read.address} is on more than one record. Choose the person by name.` : `${read.address} is not matched to a person. Add them as a contact first.`); continue; }
      object = people[0]!.object; id = people[0]!.id;
    }
    if (object === 'organization') {
      const org = await getRecord(ctx, object, id); const address = readAddress(String(org.email ?? ''))?.address;
      if (!address) { problems.push(`${String(org.name)} has no email address on file.`); continue; }
      add({ name: String(org.name), address, object, id, ...to }); continue;
    }
    if (!PERSON_OBJECTS.includes(object as never)) throw badRequest('Choose a member, a helper, a contact, a lead or an organization.');
    await getRecord(ctx, object, id);
    const person = await loadPerson(ctx.agency.id, object, id); if (!person) throw notFound('Person');
    const address = addressOf(person, 'email'); if (!address) { problems.push(`${person.name} has no email address on file.`); continue; }
    add({ name: person.name, address, object, id, ...to });
  }
  return { copies, problems };
}

/** Why each copy may not go, by address. `about`: the member this conversation is with or about. */
export async function copyProblems(agency: AgencyRow, copies: Copy[], message: { purpose: Purpose; body: string; subject: string | null; about: string | null; toAddress: string | null }): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const why = async (copy: Copy): Promise<string | null> => {
    if (copy.address === message.toAddress) return `${copy.name} already gets this email.`;
    if (copy.userId) return (await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agency.id, copy.userId])).length ? null : `${copy.name} no longer works here.`;
    // An organization on an email about a member would be told about them: Forward records that instead.
    if (copy.object === 'organization') return message.about ? `This conversation is about a member. Use Forward to include ${copy.name}: it records what is shared.` : null;
    const person = copy.object && copy.id ? await loadPerson(agency.id, copy.object, copy.id) : null; if (!person) return `${copy.name} no longer has a record.`;
    if (addressOf(person, 'email') !== copy.address) return `The email address of ${person.name} changed. Choose them again.`;
    // Everybody on an email sees the others. A copy would tell an outsider that this person is a member.
    if (message.about && person.memberId !== message.about) return `This conversation is about a member. ${person.name} is not one of their helpers. Use Forward, which records what is shared.`;
    if (!message.about && person.memberId) return `${person.name} is ${person.kind === 'member' ? 'a member' : 'a member’s helper'}. A copy would show that to everyone on this email. Write to them in their own conversation.`;
    const built = await decide(agency, { person, channel: 'email', purpose: message.purpose, body: message.body, subject: message.subject, fromApprovedTemplate: true });
    const stop = built.decision.checks.find((c) => !c.passed && c.effect === 'block' && c.code !== 'details' && c.code !== 'length'); return stop ? `${person.name}: ${stop.message}` : null;
  };
  for (const copy of copies) { const problem = await why(copy); if (problem) out.set(copy.address, problem); }
  return out;
}

export const aboutMember = (thread: Pick<ThreadRow, 'member_id'>, person: Pick<Person, 'memberId'> | null): string | null => person?.memberId ?? thread.member_id;

// ---------- Where an answer goes ----------

const mark = (threadId: string) => { const hex = threadId.replaceAll('-', '').toLowerCase(); return `t${hex}${createHmac('sha256', env.BETTER_AUTH_SECRET).update(`email-thread:${hex}`).digest('hex').slice(0, 12)}`; };
/** The agency's address with a sign for the conversation, so that an answer finds it even when the subject was changed. */
export const answerAddress = (inbox: string, threadId: string): string => { const [local, domain] = inbox.toLowerCase().split('@'); return `${local!.split('+')[0]}+${mark(threadId)}@${domain}`; };
/** The conversation an address names, when the sign is really ours. */
export function threadOfAddress(address: string): string | null {
  const m = /\+(t([0-9a-f]{32})[0-9a-f]{12})@/.exec(address.toLowerCase()); if (!m) return null;
  const id = m[2]!.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'); return mark(id) === m[1] ? id : null;
}
export const withoutMark = (address: string): string => address.toLowerCase().replace(/\+[^@]*@/, '@');

/** How an email from a conversation signs itself: the team inbox's own name and address, else the agency's. */
export async function senderOf(agency: AgencyRow, thread: Pick<ThreadRow, 'id' | 'queue_id'>): Promise<{ name: string; replyTo: string | null }> {
  const settings = messagingSettings(agency);
  const [queue] = thread.queue_id ? await query<{ from_name: string | null; email_address: string | null }>(`select from_name, email_address from o_message_queue where agency_id = $1 and id = $2 and deleted_at is null`, [agency.id, thread.queue_id]) : [];
  const inbox = queue?.email_address || settings.inboundEmail;
  return { name: queue?.from_name?.trim() || settings.displayName, replyTo: inbox ? answerAddress(inbox, thread.id) : null };
}

/** The agency and team inbox behind an address that was written to. */
export async function inboxOf(addresses: string[]): Promise<{ agencyId: string; queueId: string | null; address: string } | null> {
  for (const raw of addresses) {
    const read = readAddress(raw); if (!read) continue; const address = withoutMark(read.address);
    const [queue] = await query<{ id: string; agency_id: string }>(`select id, agency_id from o_message_queue where lower(email_address) = $1 and deleted_at is null order by created_at limit 1`, [address]);
    if (queue) return { agencyId: queue.agency_id, queueId: queue.id, address: read.address };
    const [agency] = await query<{ id: string }>(`select id from agency where lower(settings->'messaging'->>'inboundEmail') = $1 limit 1`, [address]);
    if (agency) return { agencyId: agency.id, queueId: null, address: read.address };
  }
  return null;
}

/** "RE: Fwd: [Team] Visit" and "Visit" are one subject. */
export const baseSubject = (subject: string | null | undefined): string => bareSubject(subject).toLowerCase();
export const answerSubject = (subject: string | null | undefined): string | null => { const bare = bareSubject(subject); return bare ? `Re: ${bare}`.slice(0, 200) : null; };
const bareSubject = (subject: string | null | undefined): string => {
  let s = (subject ?? '').trim(); let before;
  do { before = s; s = s.replace(/^\s*((re|fw|fwd|rv|res|aw|wg|antw)(\[\d+\])?\s*:|\[[^\]]{1,40}\])\s*/i, ''); } while (s !== before);
  return s.replace(/\s+/g, ' ').trim();
};

// ---------- What an email that arrived says about itself ----------

const hostOf = (value: string): string | null => { const m = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/:?#]|$)/i.exec(value.trim()); return m ? m[1]!.toLowerCase() : null; };
const siteOf = (host: string) => host.split('.').slice(-2).join('.');

/** Signs of an email that is not what it says. Shown over the message; nothing is deleted for them. */
export function warningsFor(email: Pick<ReceivedEmail, 'from' | 'replyTo' | 'authentication' | 'files'>, read: Pick<ReadEmail, 'links'> | null, agency: { name: string; domains: string[] }): string[] {
  const out: string[] = []; const from = readAddress(email.from); if (!from) return out;
  const domain = from.address.split('@')[1]!; const auth = email.authentication;
  if (auth?.dmarc === 'fail' || (auth?.spf === 'fail' && auth.dkim !== 'pass')) out.push(`The sender could not be checked. This email may not be from ${from.address}.`);
  const inName = /[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}/i.exec(from.name ?? '')?.[0]?.toLowerCase();
  if (inName && inName !== from.address) out.push(`The name shows ${inName}, but the email came from ${from.address}.`);
  const name = agency.name.trim().toLowerCase();
  if (name.length > 3 && (from.name ?? '').toLowerCase().includes(name) && !agency.domains.includes(domain)) out.push(`The name says ${agency.name}, but the email came from outside.`);
  const other = email.replyTo.map(readAddress).find((r) => r && siteOf(r.address.split('@')[1]!) !== siteOf(domain)); if (other) out.push(`Answers would go to another address: ${other.address}.`);
  const lie = read?.links.find((l) => { const shown = hostOf(l.text); const real = hostOf(l.href); return shown && real && siteOf(shown) !== siteOf(real); }); if (lie) out.push(`A link shows ${hostOf(lie.text)} but opens ${hostOf(lie.href)}.`);
  const file = email.files.find((f) => /\.(html?|zip|rar|7z|docm|xlsm|pptm|one)$/i.test(f.name)); if (file) out.push(`Open ${file.name} only if you expected it. Files of this kind can carry harmful programs.`);
  return out;
}

/** Sent by a machine (an away note, a delivery report): it needs no answer and never gets an automatic one. */
export const isAutomatic = (headers: Record<string, string>): boolean => (Boolean(headers['auto-submitted']) && headers['auto-submitted']!.toLowerCase() !== 'no') || /\b(bulk|junk|auto_reply|list)\b/i.test(headers.precedence ?? '') || Boolean(headers['x-autoreply'] ?? headers['x-auto-response-suppress'] ?? headers['list-id']);

/** Who else was on an email, for Reply all: everyone but the person who gets the answer anyway and the agency's own inboxes. */
export async function othersOn(agency: AgencyRow, cc: Array<{ name: string | null; address: string }>, toAddress: string | null): Promise<Copy[]> {
  const settings = messagingSettings(agency); const own = new Set([settings.inboundEmail?.toLowerCase(), ...(await query<{ a: string }>(`select lower(email_address) as a from o_message_queue where agency_id = $1 and email_address is not null and deleted_at is null`, [agency.id])).map((r) => r.a)]);
  const out: Copy[] = [];
  for (const { name, address } of cc) {
    if (address === toAddress || own.has(withoutMark(address)) || out.some((o) => o.address === address)) continue;
    const people = await peopleOnAddress(agency.id, 'email', address); const one = people.length === 1 ? people[0]! : null;
    out.push({ name: one?.name ?? name ?? address, address, ...(one ? { object: one.object, id: one.id } : {}) });
  }
  return out;
}
export const plainAddress = (value: string) => normalizeAddress('email', readAddress(value)?.address ?? value);
