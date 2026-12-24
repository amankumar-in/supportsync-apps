// Signing in with the agency's own identity provider. The provider answers our server, which sends this browser to /sign-in/sso with a ticket; the page takes it there.
// To unlock a screen, to prove who is there and to test a connection the same way runs in a small window, so that the page behind it stays as it is.
import { api } from './api';

export type SsoPurpose = 'sign_in' | 'unlock' | 'again' | 'test';
export interface SsoProvider { id: string; name: string; agency?: string }
export interface SsoAnswer { purpose: SsoPurpose; ok: boolean; message: string | null; agency_id?: string }
const LAST = 'supportsync.signInWith'; const WAY = 'supportsync.ssoWay'; const CHANNEL = 'supportsync-sso';

/** The provider this browser signed in with last, for a button of its own on the sign-in page. A name only. */
export const lastSso = (): SsoProvider | null => { try { const v = JSON.parse(localStorage.getItem(LAST) ?? 'null') as SsoProvider | null; return v?.id && v.name ? v : null; } catch { return null; } };
export const forgetSso = () => localStorage.removeItem(LAST);
export const findSso = async (email: string) => (await api<{ providers: SsoProvider[] }>('/api/auth/sso/find', { json: { email } })).providers;

/** Leaves this page for the provider. */
export async function goToSso(p: { id: string; name?: string }, purpose: SsoPurpose, more: { next?: string | null; email?: string } = {}): Promise<void> {
  const { url } = await api<{ url: string }>('/api/auth/sso/start', { json: { provider_id: p.id, purpose, ...(more.email ? { email: more.email } : {}) } });
  sessionStorage.setItem(WAY, JSON.stringify({ purpose, next: more.next ?? null, provider: p })); location.assign(url);
}
export const ssoWay = (): { purpose: SsoPurpose; next: string | null; provider: SsoProvider | null } => { try { return JSON.parse(sessionStorage.getItem(WAY) ?? '') as ReturnType<typeof ssoWay>; } catch { return { purpose: 'sign_in', next: null, provider: null }; } };
export async function finishSso(ticket: string): Promise<SsoAnswer> {
  const a = await api<SsoAnswer>('/api/auth/sso/finish', { json: { ticket } }); const p = ssoWay().provider;
  if (a.purpose === 'sign_in' && p?.name) localStorage.setItem(LAST, JSON.stringify({ id: p.id, name: p.name }));
  return a;
}
export const tellOpener = (a: SsoAnswer) => { const c = new BroadcastChannel(CHANNEL); c.postMessage(a); c.close(); };

/** Asks in a small window. Call it straight from a click, or the browser holds the window back. Null: the person closed it. */
export function askSso(p: { id: string }, purpose: Exclude<SsoPurpose, 'sign_in'>): Promise<SsoAnswer | null> {
  const w = window.open(`/sign-in/sso?provider=${p.id}&purpose=${purpose}`, 'supportsync-sso', 'popup,width=520,height=720');
  if (!w) return Promise.reject(new Error('Your browser stopped the sign-in window. Allow pop-ups for this site and try again.'));
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(CHANNEL); const end = (a: SsoAnswer | null) => { channel.close(); window.clearInterval(timer); resolve(a); };
    channel.onmessage = (e: MessageEvent<SsoAnswer>) => { if (e.data.purpose === purpose) end(e.data); };
    // The answer is sent before the window closes, so a closed window without one was closed by the person.
    const timer = window.setInterval(() => { if (w.closed) { window.clearInterval(timer); window.setTimeout(() => end(null), 500); } }, 500);
  });
}
