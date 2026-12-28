// One sign-in for everybody. After the password (and the second step) the server says which sides of SupportSync the account opens
// (api/src/auth/places.ts) and the person goes there. Precedent: the one sign-in of Google and Slack, which goes on to what the account has.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { activeAgency, api } from './api';
import { screenUnlocked } from './lock';
import { startOver } from './trail';

export type Place = 'staff' | 'member' | 'console';
export const HOME: Record<Place, string> = { staff: '/', member: '/my', console: '/console' };
export const sideOf = (path: string): Place => (/^\/my([/?]|$)/.test(path) ? 'member' : /^\/console([/?]|$)/.test(path) ? 'console' : 'staff');
export const places = async (): Promise<Place[]> => (await api<{ places: Place[] }>('/api/session/places')).places;

/** The sides this account opens, for the account menus. */
export const usePlaces = (): Place[] => useQuery({ queryKey: ['places'], queryFn: places, retry: false, staleTime: Infinity }).data ?? [];

/** Every place this account opens, each by its own name, with what it still asks this sign-in for. */
export interface Door { place: Place; agency_id?: string; name?: string; /** What the person is there. */ role?: string; /** SupportSync's own workspace. */ company?: boolean; asks: 'passkey' | 'second' | 'sso' | null }
export const doors = () => api<{ who: { name: string; email: string }; doors: Door[] }>('/api/session/doors');
const LAST = 'supportsync.lastDoor';
/** Only the ID of the place, never whose it was. */
export const lastDoor = (): string | null => localStorage.getItem(LAST);
const keepDoor = (d: Door) => { localStorage.setItem(LAST, d.agency_id ?? d.place); if (d.agency_id) activeAgency.set(d.agency_id); };
/** The page that asks for what a place still needs, and goes on to `next` afterwards. */
const stepFor = (next: string) => `/sign-in/confirm?next=${encodeURIComponent(next)}`;
const through = (d: Door, to: string) => { keepDoor(d); return d.asks === 'passkey' || d.asks === 'second' ? stepFor(to) : to; };
/** Remembers the place, to mark it next time, and says where it starts. */
export const openDoor = (d: Door): string => through(d, HOME[d.place]);
export async function leaveAccount(client: QueryClient): Promise<void> { await api('/api/auth/sign-out', { json: {} }).catch(() => undefined); client.clear(); }

/** A page of this app that somebody was going to, or null: never another site, and never a page of signing in itself. */
export const pageAsked = (next?: string | null): string | null => (next && /^\/(?![/\\])/.test(next) && !/^\/(sign-in|choose|forgot-password|reset-password|my\/sign-in)/.test(next) ? next : null);
/** Where a signed-in person goes: the page asked for when the account may open it, else their one place, else the choice, every time. The start page of the agency app alone is no page that somebody asked for. */
export async function landing(next?: string | null): Promise<string> {
  // The learning site is on the public website, and sends people here only to sign in.
  if (next === 'learning') { window.location.assign(`${import.meta.env.VITE_SITE_URL ?? window.location.origin.replace('//app.', '//')}/learning/`); return new Promise<string>(() => undefined); }
  const mine = (await doors()).doors; const asked = pageAsked(next);
  const there = asked && asked !== '/' ? mine.filter((d) => d.place === sideOf(asked)) : []; const door = there.find((d) => d.agency_id === activeAgency.get()) ?? there[0];
  if (asked && door) return through(door, asked);
  return mine.length === 1 ? openDoor(mine[0]!) : '/choose';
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
