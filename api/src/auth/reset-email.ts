// The email with the link for a new password, for staff and for members and their helpers. The link works once and for 30 minutes (auth.ts); only the newest one works.
// The page answers the same whether or not the address is known, and this file never says otherwise: an address without an account gets nothing.
import { query, queryAs } from '../db/client.js';
import { now } from '../lib/clock.js';
import { memberPath } from '../modules/portal/links.js';
import { publicBaseUrl } from '../modules/scheduling/access.js';

interface Person { id: string; name: string; email: string }
interface Agency { id: string; name: string; slug: string; phone: string | null; lang?: string }

/** The agencies where this person signs in to the member website, the one named in the address first. */
const memberAgency = async (userId: string, slug: string | null): Promise<Agency | null> => (await queryAs<Agency>('sign-in', `select a.id, a.name, a.slug, a.phone, p.lang from portal_account p join agency a on a.id = p.agency_id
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
  const link = new URL(url); const back = new URL(link.searchParams.get('callbackURL') || '/', publicBaseUrl()); const asked = back.pathname.startsWith('/my/');
  const staff = await staffAgency(user.id); const member = asked || !staff ? await memberAgency(user.id, back.searchParams.get('agency')) : null; const agency = member ?? staff; if (!agency) return;
  link.searchParams.set('callbackURL', member ? `${back.origin}${memberPath(agency, '/new-password')}` : `${back.origin}/reset-password`);
  const es = member?.lang === 'es'; const call = agency.phone ? (es ? ` o llámenos al ${agency.phone}` : ` or call us at ${agency.phone}`) : '';
  // To a member the email says nothing about care, and does not use their name: other people may read the mailbox.
  const [subject, body] = member
    ? es ? [`Su contraseña de ${agency.name}`, ['Hola:', '', `Alguien pidió una contraseña nueva para su cuenta de ${agency.name}. Si fue usted, abra este enlace en los próximos 30 minutos y elija una:`, '', String(link), '', `Si no fue usted, no haga nada${call}. Su contraseña sigue igual.`, '', agency.name]]
      : [`Your password for ${agency.name}`, ['Hello,', '', `Someone asked for a new password for your ${agency.name} account. If it was you, open this link within 30 minutes and choose one:`, '', String(link), '', `If it was not you, do nothing${call}. Your password stays the same.`, '', agency.name]]
    : ['Reset your SupportSync password', [`Hello ${user.name},`, '', `Someone asked to reset the password for your ${agency.name} sign-in. If it was you, open this link within 30 minutes to choose a new password:`, '', String(link), '', 'If it was not you, ignore this email: your password stays the same.']];
  await query(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, user_id, kind, attachments, meta, created_at) values ($1,'email',$2,$2,$3,$4,'queued',$5,'password_reset','[]','{}',$6)`, [agency.id, user.email, subject, (body as string[]).join('\n'), user.id, at]);
}
