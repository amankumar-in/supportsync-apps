// The member's own sign-ins (PORT-032) and asking to stop a service (PORT-043). Precedent: MyChart's Security settings:
// where you are signed in, and one button that signs out everywhere.
import { securityMail } from './security-mail.js';
import { endAllSessions, liveSessions } from '../../auth/sessions.js';
import { queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { conflict, logFailure } from '../../lib/errors.js';
import { sendToPerson } from '../messaging/send.js';
import { followUp, logEvent, neutral, type View } from './service.js';

/** What kind of device, in words a member knows. */
function device(agent: string | null, es: boolean): string {
  const a = agent ?? '';
  if (/iPhone/.test(a)) return 'iPhone';
  if (/iPad/.test(a)) return 'iPad';
  if (/Android/.test(a)) return es ? 'Teléfono o tableta Android' : 'Android phone or tablet';
  if (/Windows/.test(a)) return es ? 'Computadora Windows' : 'Windows computer';
  if (/Mac OS X/.test(a)) return 'Mac';
  return es ? 'Otro dispositivo' : 'Another device';
}

/** The signed-in person's own: a helper sees the helper's sign-ins, never the member's. */
function own(view: View): string {
  if (view.preview || !view.account) throw neutral();
  return view.account.user_id;
}

export async function signIns(view: View, currentId: string | null) {
  const sessions = await liveSessions(own(view));
  return { sessions: sessions.map((s) => ({ device: device(s.userAgent, view.lang === 'es'), last_active: s.lastActiveAt, current: s.id === currentId })) };
}

export async function signOutEverywhere(view: View) {
  await endAllSessions(own(view));
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'signed_out_everywhere' });
  return { ok: true };
}

/** A person decides and contacts the member; nothing is closed by this, and no care depends on an answer here. */
export async function askToStop(view: View) {
  own(view);
  if (!view.self) throw neutral();
  const task = await followUp(view, ['Call the member, who asks to stop a service', 'Call: wants to stop a service'], 'The member chose "I want to stop this service" on the member website. Call them, confirm what they want, and record it. Do not close the case from this request alone.', 'call', `stop_service:${view.member.id}`);
  if (!task) throw conflict(view.lang === 'es' ? 'No pudimos enviarlo. Llame a su equipo de atención.' : 'We could not send this. Please call your care team.');
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'stop_service_requested' });
  return { ok: true };
}

/** A way to sign in was added or removed: recorded at each agency where the person has an account, and a new one is told to them
 *  (PORT-023), and so is a removed one, by the messaging rules, which hold safe contact. */
export async function passkeyChanged(userId: string, what: 'added' | 'removed'): Promise<void> {
  const accounts = await queryAs<{ id: string; agency_id: string; kind: string; member_id: string | null; grant_contact: string | null }>('member-website', `select pa.id, pa.agency_id, pa.kind, pa.member_id, (select g.contact_id from portal_grant g where g.account_id = pa.id limit 1) as grant_contact
       from portal_account pa where pa.user_id = $1 and pa.status = 'active'`, [userId]);
  for (const a of accounts) {
    await inAgency(a.agency_id, () => logEvent({ agencyId: a.agency_id, memberId: a.member_id, accountId: a.id, actorKind: a.kind === 'member' ? 'member' : 'helper', actorName: a.kind === 'member' ? 'Member' : 'Helper', action: `passkey_${what}` }));
    const to = a.kind === 'member' && a.member_id ? { memberId: a.member_id } : a.grant_contact ? { helperId: a.grant_contact } : null;
    if (!to) continue;
    const subject = what === 'added' ? { en: 'New way to sign in', es: 'Nueva forma de iniciar sesión' } : { en: 'A way to sign in was removed', es: 'Se quitó una forma de iniciar sesión' };
    await inAgency(a.agency_id, () => sendToPerson({ agencyId: a.agency_id, userId: null, to, channel: 'either', use: 'security_notice',
      subject, words: what === 'added' ? { en: 'A new way to sign in was added to your account. If this was not you, please call us.', es: 'Se agregó una nueva forma de iniciar sesión en su cuenta. Si no fue usted, llámenos.' }
        : { en: 'A way to sign in was removed from your account. If this was not you, please call us.', es: 'Se quitó una forma de iniciar sesión de su cuenta. Si no fue usted, llámenos.' },
      mail: securityMail(subject, what === 'added' ? { en: 'Sign-in with face, fingerprint or a passkey was added to your account.', es: 'Se agregó a su cuenta el inicio de sesión con rostro, huella o llave de acceso.' }
        : { en: 'Sign-in with face, fingerprint or a passkey was removed from your account.', es: 'Se quitó de su cuenta el inicio de sesión con rostro, huella o llave de acceso.' }) }))
      .catch(logFailure('Passkey notice'));
    break;
  }
}
