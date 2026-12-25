// One sign-in for everybody. After the password (and the second step) the server says which sides of SupportSync the account opens
// (api/src/auth/places.ts) and the person goes there. Precedent: the one sign-in of Google and Slack, which goes on to what the account has.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { screenUnlocked } from './lock';
import { startOver } from './trail';

export type Place = 'staff' | 'member' | 'console';
export const HOME: Record<Place, string> = { staff: '/', member: '/my', console: '/console' };
const CHOICE = 'supportsync.place';
export const sideOf = (path: string): Place => (/^\/my([/?]|$)/.test(path) ? 'member' : /^\/console([/?]|$)/.test(path) ? 'console' : 'staff');
export const choosePlace = (place: Place) => localStorage.setItem(CHOICE, place);
export const places = async (): Promise<Place[]> => (await api<{ places: Place[] }>('/api/session/places')).places;

/** The sides this account opens, for the account menus. */
export const usePlaces = (): Place[] => useQuery({ queryKey: ['places'], queryFn: places, retry: false, staleTime: Infinity }).data ?? [];

/** Where a signed-in person goes: the page asked for when the account may open it, else their one side, else the side they chose before, else the choice. */
export async function landing(next?: string | null): Promise<string> {
  // The learning site is on the public website, and sends people here only to sign in.
  if (next === 'learning') { window.location.assign(`${import.meta.env.VITE_SITE_URL ?? window.location.origin.replace('//app.', '//')}/learning/`); return new Promise<string>(() => undefined); }
  const mine = await places();
  const asked = next && /^\/(?![/\\])/.test(next) && !/^\/(sign-in|choose|my\/sign-in)/.test(next) ? next : null;
  if (asked && mine.includes(sideOf(asked))) return asked;
  if (mine.length === 1) return HOME[mine[0]!];
  const chosen = localStorage.getItem(CHOICE) as Place | null;
  return chosen && mine.includes(chosen) ? HOME[chosen] : '/choose';
}

/** Whether the second step under way is a member's texted code. The server says so only after a right password. Gives the days a device may be remembered. */
export const textedCode = (): number | null => { const found = /(?:^|; )ss_remember_days=(\d+)/.exec(document.cookie); return found ? Number(found[1]) : null; };

/** Signs in and says where to go: to the code of the second step where one is set, else to where this account belongs. */
export async function signIn(client: QueryClient, email: string, password: string, next?: string | null): Promise<string> {
  const result = await api<{ twoFactorRedirect?: boolean }>('/api/auth/sign-in/email', { json: { email: email.trim().toLowerCase(), password } });
  startOver();
  if (result && typeof result === 'object' && result.twoFactorRedirect) {
    if (textedCode() !== null) await api('/api/auth/two-factor/send-otp', { json: {} });
    return `/sign-in/verify${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  }
  return enter(client, next);
}
/** Where to go once signed in. What an earlier person had open is forgotten. */
export async function enter(client: QueryClient, next?: string | null): Promise<string> { startOver(); screenUnlocked(); client.clear(); return landing(next); }
