// The member's own sign-ins (PORT-032) and asking to stop a service (PORT-043). Precedent: MyChart's Security settings:
// where you are signed in, and one button that signs out everywhere.
import { endAllSessions, liveSessions } from '../../auth/sessions.js';
import { conflict } from '../../lib/errors.js';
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
  const task = await followUp(view, 'Contact the member: they ask to stop a service', 'The member chose "I want to stop this service" on the member website. Call them, confirm what they want, and record it. Do not close the case from this request alone.', 'call', `stop_service:${view.member.id}`);
  if (!task) throw conflict(view.lang === 'es' ? 'No pudimos enviarlo. Llame a su equipo de cuidado.' : 'We could not send this. Please call your care team.');
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'stop_service_requested' });
  return { ok: true };
}
