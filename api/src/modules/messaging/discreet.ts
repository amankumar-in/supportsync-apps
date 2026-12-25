// Discreet notifications: a member who asked for them, or who has a safety hold, never gets words that say what a message is about or who writes. A lock screen, a shared phone or a shared
// mailbox shows "New notification" and a link, a number to call, or a code the person asked for a moment ago. No agency name (unless the agency gave a neutral one), program, kind of appointment,
// amount, file or staff name leaves. Used by the one sending decision (service.ts, decide) and by the last door (sender.ts), so no part of the product can go around it. Precedent: MyChart notices.
import { neutralLinks } from '../portal/links.js';
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { part2Mode, part2ModeSql } from '../security/part2-mode.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { messagingSettings } from './settings.js';
import { readsMessages } from '../portal/reads-messages.js';
import { emailFoot, optOutIn, type Lang } from './rules.js';

/** What stands in place of the words. `link`: the link that is in the message, for example to the appointment or the form. `site`: the member website. `call`: please call us. `code`: only the code.
 *  `none`: it does not go, because it would say nothing without its words. A link or website that is not there for this person becomes `call`. */
export type DiscreetWay = 'link' | 'site' | 'call' | 'code' | 'none';
export interface DiscreetWords { subject: string | null; body: string }

const LINK = /https?:\/\/[^\s<>"]+/g;
/** The first of our own links in the message, without the agency's short name and with a page name that cannot be read: "/class/…" or "/sign/…" on a lock screen would say what it is.
 *  The web opens `/n/…` and goes on to the page (web/src/platform/OpenLink.tsx). */
export function ownLink(text: string, bases: string[]): string | null {
  const found = (text.match(LINK) ?? []).map((l) => l.replace(/[.,;:!?)]+$/, '')).find((l) => bases.some((b) => b && (l === b || l.startsWith(`${b}/`)))); if (!found) return null;
  try { const u = new URL(found); u.searchParams.delete('agency'); const page = u.pathname; if (page.startsWith('/n/') || /^\/(my\/?)?$/.test(page)) return u.toString(); return `${u.origin}/n/${Buffer.from(`${page}${u.search}${u.hash}`).toString('base64url')}`; } catch { return null; }
}

/** Carriers expect a text to say who sends it, so the agency chooses a neutral name before the first discreet text goes. A code that somebody asked for a moment ago goes without one. */
/** Why only neutral words leave, said to staff: the agency's own rule when it is in Part 2 mode, so that nobody looks for a switch on the member that is off. */
export const discreetBecause = (agency: Pick<AgencyRow, 'settings'> | null | undefined): string => (agency && part2Mode(agency.settings) ? 'Your agency sends only neutral texts and emails (Part 2 mode, in Compliance settings)' : 'The member has discreet notifications');
export const noName = (agency: Pick<AgencyRow, 'settings'> | null | undefined): string => `${discreetBecause(agency)}. Texts are held until your agency has a neutral name: add “Name in discreet notifications” in Setup > Texting and email.`;
/** The exact words that leave, or null when nothing useful is left to say. */
export function discreetWords(channel: 'sms' | 'email', way: DiscreetWay, input: { text: string; name: string | null; phone: string | null; onSite: boolean; lang: Lang; unsubscribeUrl?: string | null }): DiscreetWords | null {
  const { lang } = input; const es = lang === 'es'; const base = publicBaseUrl(); const title = es ? 'Notificación nueva' : 'New notification'; const name = input.name?.trim() || null;
  const code = way === 'code' ? /\b\d{4,8}\b/.exec(input.text)?.[0] ?? null : null;
  const link = way === 'link' ? ownLink(neutralLinks(input.text), [base]) ?? (input.onSite ? `${base}/my` : null) : way === 'site' && input.onSite ? `${base}/my` : null;
  const call = input.phone ? (es ? `Por favor llame al ${input.phone}.` : `Please call ${input.phone}.`) : name ? (es ? 'Por favor llámenos.' : 'Please call us.') : null;
  if (channel === 'sms' && !name && way !== 'code') return null;
  if (way === 'none' || (way === 'code' ? !code : !link && !call)) return null;
  if (channel === 'sms') return { subject: null, body: `${name ? `${name}: ` : ''}${code ? `${es ? 'Código' : 'Code'}: ${code}.` : link ? `${title} ${link}` : `${title}. ${call}`} ${optOutIn(lang)}` };
  const foot = [name, emailFoot('', lang, input.unsubscribeUrl).trim()].filter(Boolean).join('\n');
  return { subject: title, body: `${code ? `${es ? 'Código' : 'Code'}: ${code}` : link ? `${es ? 'Ábrala aquí' : 'Open it here'}: ${link}` : call}${foot ? `\n\n--\n${foot}` : ''}` };
}

/** Who gets neutral words: a member who asked, one with a safety hold, and everybody while the agency is in Part 2 mode, where its name alone can say what somebody is treated for. */
const DISCREET = `coalesce(discreet_notices, false) or coalesce(safety_hold, false) or ${part2ModeSql('o_member.agency_id')}`;

/** The same words for a part of the product that writes its own message and shows it before it goes (appointments, class reminders, invitations). Undefined: this member did not ask for it. */
export async function discreetFor(agency: AgencyRow, memberId: string, channel: 'sms' | 'email', text: string, lang: Lang): Promise<DiscreetWords | null | undefined> {
  const [m] = await query<{ on: boolean }>(`select ${DISCREET} as on from o_member where agency_id = $1 and id = $2`, [agency.id, memberId]); if (!m?.on) return undefined;
  const s = messagingSettings(agency); return discreetWords(channel, 'link', { text, name: s.discreetName, phone: s.helpPhone, onSite: await readsMessages(agency.id, { object: 'member', id: memberId }), lang });
}

export interface AtTheDoor { discreet: boolean; unsafeToText: boolean; lang: string | null; memberId: string | null }
/** What the members behind an address asked for. Used for messages that name no person: somebody who books online with their own number is still the member who asked for this. */
export async function askedFor(agencyId: string, memberId: string | null, channel: 'sms' | 'email', address: string): Promise<AtTheDoor> {
  const digits = address.replace(/\D/g, '').slice(-10);
  const rows = await query<{ id: string; discreet: boolean; unsafe: boolean; lang: string | null }>(
    `select id, (${DISCREET}) as discreet, coalesce(unsafe_to_text, false) as unsafe, written_language as lang from o_member
      where agency_id = $1 and deleted_at is null and (id = $2 or ${channel === 'sms' ? `(length($3) = 10 and $3 in (right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10), right(regexp_replace(coalesce(phone_alt, ''), '\\D', '', 'g'), 10)))` : `lower(email) = $3`})`,
    [agencyId, memberId, channel === 'sms' ? digits : address.toLowerCase()]);
  const quiet = rows.find((r) => r.discreet); return { discreet: Boolean(quiet), unsafeToText: rows.some((r) => r.unsafe), lang: (quiet ?? rows[0])?.lang ?? null, memberId: quiet?.id ?? null };
}

/** How many members this concerns, so that Setup asks for the name only where it is needed. */
export const discreetMembers = async (agencyId: string): Promise<number> => (await query<{ n: number }>(`select count(*)::int as n from o_member where agency_id = $1 and deleted_at is null and (${DISCREET})`, [agencyId]))[0]?.n ?? 0;

/** Once: the choice was kept with the website account, where nothing that sends could see it. It is on the member's record now, also for members without an account. A safety hold turns it on. */
export async function moveDiscreet(): Promise<void> {
  await query(`with old as (select p.account_id, a.member_id, a.agency_id from portal_prefs p join portal_account a on a.id = p.account_id where p.discreet),
    moved as (update o_member m set discreet_notices = true from old where old.member_id = m.id and old.agency_id = m.agency_id)
    update portal_prefs p set discreet = false from old where old.account_id = p.account_id`);
  await query(`update o_member set discreet_notices = true where safety_hold = true and coalesce(discreet_notices, false) = false`);
}
