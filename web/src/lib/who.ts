// Whose tab this is. One browser holds one sign-in for all its tabs, so a tab opened by one person must stop the moment somebody else signs in, or
// the person signs out, in another tab: what it shows is cleared and it goes where the present account belongs, or to the sign-in.
// This file is the one door for it, for the agency app, the member website and the console alike:
//  - every request to our server says whom the tab was opened for, and the server refuses it for anybody else before a route runs (api/src/lib/tab-person.ts),
//    so an old tab never saves under the next person's name;
//  - every answer says for whom it is, and one for somebody else is not handed to the page;
//  - a sign-in or sign-out in one tab tells the others, and a tab that slept or missed it asks again when it is looked at.
// Precedent: Google and Microsoft accounts, where the tab of an earlier account stops instead of going on.
import { API_URL } from '../config';
import { keepTyped } from './typed';

const SIGNAL = 'supportsync.person';
/** The mark of the person this tab was opened for, from the server's first answer. Kept in memory only: a page that is loaded again is the present person's. */
let mine: string | null = null;
let leaving = false;
const ours = (url: string) => url.startsWith(`${API_URL}/api/`) || (API_URL === '' && url.startsWith('/api/'));
/** Signing in, the second step of it, and signing out: the person of the browser may be another one afterwards. */
const CHANGES = /\/api\/auth\/(sign-in|sign-out|two-factor\/verify|passkey\/verify-authentication|sso\/)/;
const told = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(SIGNAL);

/** This tab shows somebody who is no longer the signed-in person: nothing of them stays on screen, what they typed is put away for them alone, and the tab starts again for whoever is here now. */
function leave(): void {
  if (leaving) return; leaving = true;
  document.body.hidden = true;
  // The same as the end of a session: open forms seal their words with the earlier person's key, and work kept for offline is locked.
  window.dispatchEvent(new Event('supportsync:ended'));
  const side = /^\/my([/?]|$)/.test(location.pathname) ? '/my' : /^\/console([/?]|$)/.test(location.pathname) ? '/console' : '/';
  // The first page of this side, loaded afresh: it opens for the present person, sends them to their own side, or asks them to sign in. Never the page that was open, which may be a record of the earlier person.
  void keepTyped().catch(() => undefined).finally(() => location.replace(side));
}

/** Asks the server who is signed in now. The answer is compared like every other one. */
let asked = 0;
function look(told = false): void {
  // Being looked at again asks at most every few seconds; a tab that was told asks at once.
  if (!mine || leaving || (!told && Date.now() - asked < 3000)) return; asked = Date.now();
  void fetch(`${API_URL}/api/session/places`, { credentials: 'include' }).then((r) => { if (r.status === 401) leave(); }).catch(() => undefined);
}

const plain = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!ours(url)) return plain(input, init);
  const changes = CHANGES.test(url);
  const asks = mine && !changes && typeof input === 'string' ? { ...init, headers: { ...(init?.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : (init?.headers as Record<string, string> | undefined)), 'x-tab-person': mine } } : init;
  const response = await plain(input, asks);
  if (changes && response.ok && (init?.method ?? 'GET').toUpperCase() !== 'GET') { mine = null; told?.postMessage('changed'); try { localStorage.setItem(SIGNAL, String(Date.now())); } catch { /* a browser without storage still hears the channel */ } return response; }
  const person = response.headers.get('x-person');
  const other = (person && mine && person !== mine) || (response.status === 409 && (await response.clone().json().catch(() => null) as { code?: string } | null)?.code === 'other_person');
  if (other) { leave(); return new Promise<Response>(() => undefined); }
  if (person && !mine) mine = person;
  return response;
};

// A file that is sent with its progress shown does not go through `fetch`: it names the tab's person the same way, and the server refuses it for anybody else.
const open = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
  (open as (...all: unknown[]) => void).call(this, method, url, ...rest);
  if (mine && ours(String(url))) this.setRequestHeader('x-tab-person', mine);
  this.addEventListener('load', () => { const person = ours(String(url)) ? this.getResponseHeader('x-person') : null; if ((person && mine && person !== mine) || (this.status === 409 && /"other_person"/.test(this.responseType === '' || this.responseType === 'text' ? this.responseText : ''))) leave(); });
} as typeof XMLHttpRequest.prototype.open;

told?.addEventListener('message', () => look(true));
window.addEventListener('storage', (e) => { if (e.key === SIGNAL) look(true); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') look(); });
window.addEventListener('focus', () => look());
window.addEventListener('pageshow', (e) => { if (e.persisted) look(); });
