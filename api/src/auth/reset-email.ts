// The email with the link for a new password, for staff and for members and their helpers. The link works once and for 30 minutes (auth.ts); only the newest one works.
// The page answers the same whether or not the address is known, and this file never says otherwise: an address without an account gets nothing.
import { phoneText } from '../lib/words.js';
import { button, hello, mailIn, mailText, small } from '../modules/messaging/mail.js';
import { query, queryAs } from '../db/client.js';
import { dayIn } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import { memberPath, neutralLinks } from '../modules/portal/links.js';
import { part2ModeSql } from '../modules/security/part2-mode.js';
import { publicBaseUrl } from '../modules/scheduling/access.js';

interface Person { id: string; name: string; email: string }
interface Agency { id: string; name: string; slug: string; phone: string | null; lang?: string; timezone?: string }

/** The agencies where this person signs in to the member website, the one named in the address first. */
const memberAgency = async (userId: string, slug: string | null): Promise<Agency | null> => (await queryAs<Agency>('sign-in', `select a.id, a.name, a.slug, a.phone, a.timezone, p.lang from portal_account p join agency a on a.id = p.agency_id
  where p.user_id = $1 and p.status = 'active' and a.status <> 'closed' order by (a.slug = $2) desc nulls last, p.last_seen_at desc nulls last limit 1`, [userId, slug]))[0] ?? null;
const staffAgency = async (userId: string): Promise<Agency | null> => (await queryAs<Agency>('sign-in', `select a.id, a.name, a.slug, a.phone from membership m join agency a on a.id = m.agency_id where m.user_id = $1 order by m.status = 'active' desc, m.created_at limit 1`, [userId]))[0] ?? null;

export async function sendResetEmail(user: Person, url: string, token: string): Promise<void> {
  const mine = `reset-password:${token}`; const drop = (which: '=' | '<>') => queryAs('sign-in', `delete from verification where value = $1 and identifier like 'reset-password:%' and identifier ${which} $2`, [user.id, mine]);
  // At most three reset emails an hour per person, whoever asks.
  const at = now().toISOString(); const [recent] = await query<{ n: number }>(`select count(*)::int as n from outbox_message where user_id = $1 and kind = 'password_reset' and created_at > $2::timestamptz - interval '1 hour'`, [user.id, at]); 
  // Too many: no new link, and the one already sent goes on working, so that nobody can switch off another person's link by asking.
  if ((recent?.n ?? 0) >= 3) { await drop('='); return; }
  await drop('<>');
  // Asked on the member website, or by somebody who only has an account there: the link leads there. Everybody else is staff.
  const link = new URL(url); const back = new URL(neutralLinks(link.searchParams.get('callbackURL') || '/'), publicBaseUrl()); /* asked at an agency's own address: the link leads through ours, which always works */ const asked = back.pathname.startsWith('/my/');
  const staff = await staffAgency(user.id); const member = asked || !staff ? await memberAgency(user.id, back.searchParams.get('agency')) : null; const agency = member ?? staff; if (!agency) return;
  link.searchParams.set('callbackURL', member ? `${back.origin}${memberPath(agency, '/new-password')}` : `${back.origin}/reset-password`);
  // Safe contact: nothing goes to an address the member was found not safe to reach at. The page answers the same, and the agency is the way in.
  const own = member ? (await query<{ member_id: string | null; discreet: boolean }>(
    `select pa.member_id, (coalesce((to_jsonb(m)->>'discreet_notices')::boolean, p.discreet, false) or ${part2ModeSql('pa.agency_id')}) as discreet from portal_account pa left join o_member m on m.id = pa.member_id left join portal_prefs p on p.account_id = pa.id
      where pa.user_id = $1 and pa.agency_id = $2`, [user.id, member.id]))[0] : undefined;
  if (own?.member_id && await (await import('../modules/programs/safe-contact.js')).safeContactProblem(agency.id, own.member_id, dayIn(member!.timezone!), user.email)) return;
  const es = member?.lang === 'es'; const call = agency.phone ? (es ? ` o llamarnos al ${phoneText(agency.phone)}` : ` or call us at ${phoneText(agency.phone)}`) : '';
  // To a member the email says nothing about care, and does not use their name: other people may read the mailbox.
  // With discreet notifications on, the email is the neutral notice and the link, nothing about who it is from.
  const mail = own?.discreet ? null
    : es ? mailIn('es', 'Elija una contraseña nueva', hello(null, 'es'), `Recibimos una solicitud de una contraseña nueva para su cuenta de ${agency.name}.`, button('Elegir contraseña', String(link), true), small(`El enlace sirve una sola vez, durante 30 minutos. Si no lo pidió, puede ignorar este correo${call}. Su contraseña sigue igual.`))
    : mailIn('en', 'Choose a new password', hello(member ? null : user.name.split(' ')[0]), `We received a request for a new password for your ${agency.name} account.`, button('Choose a new password', String(link), true), small(`This link works once, for the next 30 minutes. If you didn’t ask for it, you can ignore this email${member ? call : ''}. Your password stays the same.`));
  const subject = own?.discreet ? (es ? 'Notificación nueva' : 'New notification') : member ? (es ? `Su contraseña de ${agency.name}` : `Your password for ${agency.name}`) : 'Reset your SupportSync password';
  const body = mail ? `${mailText(mail)}${member ? '' : '\n\n--\nSupportSync\nYou get this because you have a SupportSync sign-in.'}` : String(link);
  await query(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, user_id, kind, attachments, meta, created_at) values ($1,'email',$2,$2,$3,$4,'queued',$5,'password_reset','[]',$7,$6)`, [agency.id, user.email, subject, body, user.id, at, JSON.stringify({ ...(member ? {} : { staff: true, product: true }), ...(mail ? { mail } : {}) })]);
}
