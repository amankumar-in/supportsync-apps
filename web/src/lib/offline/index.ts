// Working without a connection, in the browser: which device this is, the visits kept on it and everything not sent yet. One place for the whole app (server: api/src/modules/offline): a screen asks
// `keep` to put something in the outbox and never stores anything itself. Whatever is here is sent in the order it was made, each item exactly once, and one that the phone interrupted is sent again under its own number.
// Precedents: Notion offline pages (the person chooses, a quiet status), Salesforce Field Service (the outbox), Epic Rover (one visit on the phone).
import { useSyncExternalStore } from 'react';
import { API_URL } from '../../config';
import { act } from '../act';
import { ApiError, activeAgency } from '../api';
import { isOnline, lost, onReturn, reached } from '../connection';
import { activityHeader } from '../activity';
import { announceChanged } from '../refresh';
import { restrictedOpening } from '../restricted';
import * as vault from './vault';

export type Kind = 'outreach' | 'note' | 'form' | 'photo' | 'lead' | 'contact' | 'activity';
export interface Waiting { id: string; kind: Kind; madeAt: string; sending: boolean; about: string | null; member: string | null; data: Record<string, unknown>; /** The draft on the server, once it was sent. */ record_id?: string | null }
export interface Visit { id: string; expiresAt: string; content: Record<string, unknown> }
/** off: this person or browser keeps nothing. locked: there is a store, and it opens with a sign-in while there is a connection. open: ready. */
export interface OfflineState { store: 'off' | 'locked' | 'open'; mayKeep: boolean; syncing: boolean; waiting: Waiting[]; visits: Visit[]; /** Sent, but somebody must look at them. */ toCheck: number; /** This device has its own password for work without a connection. */ password: boolean; /** Notes and forms that were sent: more words go to the same draft. Kept with their visit, so that they are still known after the page was closed. */ sent: Waiting[]; problem: string | null }
interface Sent { id: string; state: 'saved' | 'conflict' | 'refused' | 'held' | 'dropped'; reason: string | null; object: string | null; record_id: string | null }

let state: OfflineState = { store: 'off', mayKeep: false, syncing: false, waiting: [], visits: [], toCheck: 0, password: false, sent: [], problem: null };
const listeners = new Set<() => void>(); const change = (next: Partial<OfflineState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
export const offlineState = () => state;
export const useOffline = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, offlineState);

let me: { agency: string; user: string; person: string; owner: string } | null = null; let device: vault.DeviceRow | null = null; let key: CryptoKey | null = null; let timer: number | undefined;
const token = () => ({ device_id: device!.id, device_token: device!.token });
const ITEM = (id: string) => `supportsync-offline:${id}`; const SENDER = 'supportsync-offline-sender';
const told = new BroadcastChannel('supportsync-offline'); told.onmessage = (e) => { if (e.data === 'left') { forget(); return; } void reload(); };
const forget = () => { key = null; window.clearTimeout(timer); change({ store: device ? 'locked' : 'off', waiting: [], visits: [], sent: [] }); };

const sentOf = (v: Visit): Waiting[] => (Array.isArray(v.content.sent) ? (v.content.sent as Waiting[]) : []);
const isAbout = (w: Waiting, v: Visit) => v.content.event_id === w.data.event_id && (v.content.occurrence ?? null) === (w.data.occurrence ?? null);
async function reload() {
  if (!key || !me) return; const [items, kept] = await Promise.all([vault.outbox(me.owner), vault.packs(me.owner)]); const k = key; const live = kept.filter((p) => Date.parse(p.expiresAt) > Date.now()); if (live.length < kept.length) await vault.dropPacks(kept.filter((p) => !live.includes(p)).map((p) => p.id));
  const waiting = await Promise.all(items.map(async (i) => { const box = await vault.readItem<{ about?: string | null; data: Record<string, unknown> }>(k, i); return { id: i.id, kind: i.kind as Kind, madeAt: i.madeAt, sending: i.sending, about: box.about ?? null, member: typeof box.data.member_id === 'string' ? box.data.member_id : null, data: box.data }; }));
  const visits = await Promise.all(live.map(async (p) => ({ id: p.id, expiresAt: p.expiresAt, content: await vault.readPack<Record<string, unknown>>(k, p) }))); const before = visits.flatMap((v) => sentOf(v)); if (key === k) change({ waiting, visits, sent: [...state.sent.filter((x) => !before.some((y) => y.id === x.id || y.data.after_item === x.id)), ...before] });
  // A visit goes when its time is over, also while the page stays open.
  const next = Math.min(...live.map((p) => Date.parse(p.expiresAt) - Date.now())); window.clearTimeout(timer); if (Number.isFinite(next)) timer = window.setTimeout(() => void reload(), Math.min(next + 500, 3_600_000));
}
const changed = async () => { await reload(); told.postMessage('changed'); };

/** At the start of the app, signed in or not: visits past their time go, and a device that was removed erases what it keeps. */
export async function sweep(): Promise<void> {
  if (!vault.canStore()) return; if (localStorage.getItem(ENDED)) await vault.endSession(); await vault.dropExpired();
  for (const d of await vault.devices()) try {
    const r = await fetch(`${API_URL}/api/public/offline/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_id: d.id, device_token: d.token }) }); if (r.ok && ((await r.json()) as { erase: boolean }).erase) await vault.erase(d.owner);
  } catch { return; /* without a connection it is asked the next time */ }
}
/** Somebody signed in. Their store opens with the server's half of the key, and what waits is sent. */
export async function enter(agency: string, user: string, person: string, mayKeep: boolean): Promise<void> {
  const owner = vault.ownerOf(agency, user); if (me?.owner === owner && key) { change({ mayKeep }); return; } me = { agency, user, person, owner }; if (!vault.canStore()) { change({ store: 'off', mayKeep: false }); return; }
  if (localStorage.getItem(ENDED)) { await vault.endSession(); if (await act('end_offline_visits', {}).then(() => true, () => false)) localStorage.removeItem(ENDED); } await vault.dropExpired(); device = (await vault.deviceOf(owner)) ?? null; change({ store: device ? 'locked' : 'off', mayKeep, password: vault.hasPassword(device) }); if (device) await open(); void check();
}
async function open(): Promise<boolean> {
  if (key) return true; if (!device || !me) return false;
  try {
    const r = await act<{ erase: true } | { erase: false; server_half: string; may_keep: boolean; visits: string[] }>('unlock_offline_device', token());
    if (r.erase) { await vault.erase(me.owner); device = null; forget(); return false; }
    key = await vault.unlock(device, r.server_half); const gone = (await vault.packs(me.owner)).filter((p) => !r.visits.includes(p.id)); if (gone.length) await vault.dropPacks(gone.map((p) => p.id));
    await vault.renewPassword(me.owner, r.may_keep); device = (await vault.deviceOf(me.owner)) ?? device; change({ store: 'open', mayKeep: r.may_keep, password: vault.hasPassword(device) }); await reload(); void send(); void keepApp(); return true;
  } catch (e) { if (!(e instanceof ApiError && e.status === 0)) change({ problem: 'The work kept on this device could not be opened.' }); return false; }
}
/** How many entries need a decision of this person. */
export async function check(): Promise<void> { try { change({ toCheck: (await act<{ items: unknown[] }>('list_offline_items', {})).items.length }); } catch { /* the page itself says why */ } }

/** The person chose to work offline here. Asked once for each browser, with the password that opens the store where there is no connection. */
export async function allowHere(name: string, password: string): Promise<void> {
  if (!me) throw new Error('Sign in first.'); if (!vault.canStore()) throw new Error('This browser cannot keep work offline.'); if (device && (await open())) { if (!state.password) await choosePassword(password); return; }
  await act('check_offline_password', { password }); const given = await act<{ device_id: string; device_token: string; server_half: string }>('register_offline_device', { name });
  key = await vault.makeDevice({ agency: me.agency, user: me.user, person: me.person }, given, password); device = (await vault.deviceOf(me.owner))!; await navigator.storage?.persist?.().catch(() => false); await keepApp(); change({ store: 'open', mayKeep: true, password: true }); await changed();
}
/** A new password for this device, also in the place of a forgotten one. */
export async function choosePassword(password: string): Promise<void> {
  if (!device || !me) throw new Error('This device keeps no work offline.'); await act('check_offline_password', { password }); const r = await act<{ erase: boolean; server_half?: string }>('unlock_offline_device', token()); if (!r.server_half) throw new Error('This device was removed from offline work.');
  await vault.setPassword(device, r.server_half, password); device = (await vault.deviceOf(me.owner)) ?? device; change({ password: true });
}
/** Without a connection: whose stores on this browser open with their password now. */
export const people = async (): Promise<Array<{ owner: string; person: string }>> => (vault.canStore() ? (await vault.devices()).filter(vault.passwordCounts).map((d) => ({ owner: d.owner, person: d.person })) : []);
/** Opens a store without a connection. Answers with the tries that are left when the password is wrong. */
export async function enterWithPassword(owner: string, password: string): Promise<{ ok: true } | { ok: false; left: number }> {
  const r = await vault.unlockWithPassword(owner, password); if (!r.key) return { ok: false, left: r.left }; const d = (await vault.deviceOf(owner))!; me = { agency: d.agency, user: d.user, person: d.person, owner }; device = d; key = r.key;
  await vault.dropExpired(); change({ store: 'open', mayKeep: true, password: true }); await reload(); if (isOnline()) void send(); return { ok: true };
}
/** The person ends offline work on this device: the server's half of the key goes, and everything here with it, also what was not sent. */
export async function stopHere(): Promise<void> { if (!device || !me) return; await act('remove_offline_device', { id: device.id }); await vault.erase(me.owner); device = null; forget(); change({ password: false }); told.postMessage('left'); }
/** Puts the store away until somebody opens it again: nobody used the page for a while. */
export const lockStore = () => forget();
/** The page for work without a connection stands alone in this window. The lock of the screen belongs to the rest of the app, which is not there. */
let alone = false; const seen = new Set<() => void>(); export const setAlone = (on: boolean) => { if (alone === on) return; alone = on; seen.forEach((l) => l()); };
export const useAlone = () => useSyncExternalStore((l) => { seen.add(l); return () => { seen.delete(l); }; }, () => alone);

/** The files of the app itself, never an answer of the server, so that the app opens without a connection (public/messaging-sw.js). */
export async function keepApp(): Promise<void> {
  if (!('serviceWorker' in navigator) || !('caches' in window)) return; await import('../../modules/offline/OfflinePage'); const box = await caches.open('supportsync-app'); await navigator.serviceWorker.register('/messaging-sw.js');
  // A new release: the files of the one before go.
  const had = await (await box.match('/index.html'))?.text(); const now = await fetch('/index.html', { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : null), () => null); if (had && now && had !== now) for (const r of await box.keys()) await box.delete(r);
  const loaded = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(`${location.origin}/assets/`) || u.startsWith(`${location.origin}/brand/`)); const here = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src],link[href]')].map((x) => ('src' in x ? x.src : x.href)).filter((u) => u.startsWith(`${location.origin}/assets/`));
  await Promise.all([...new Set(['/index.html', ...loaded, ...here])].map(async (u) => { if (u === '/index.html' || !(await box.match(u, { ignoreVary: true }))) await box.add(u); })).catch(() => undefined);
}
export async function keepVisit(eventId: string, occurrence: string | null, formIds: string[] = []): Promise<void> {
  const r = await act<{ id: string; expires_at: string; content: Record<string, unknown> }>('make_visit_available_offline', { ...token(), event_id: eventId, occurrence, form_ids: formIds }); const same = state.visits.filter((v) => v.content.event_id === eventId && (v.content.occurrence ?? null) === occurrence); const sent = same.flatMap(sentOf); if (same.length) await vault.dropPacks(same.map((v) => v.id));
  await vault.putPack(key!, me!.owner, { id: r.id, expiresAt: r.expires_at }, sent.length ? { ...r.content, sent } : r.content); await keepApp(); await changed();
}
export async function dropVisit(id: string): Promise<void> { await vault.dropPacks([id]); await changed(); await act('end_offline_visits', { id }).catch(() => undefined); }

/** Whether something typed may be kept here now. Never while restricted records are open: words about them do not go on a device (NFR-170). */
export const canKeep = () => Boolean(key) && state.mayKeep && !restrictedOpening();
/** Puts something in the outbox, or new words in the place of its earlier ones. Answers with its number: another one when the earlier item is on its way already. `about` is what the person sees in the list. */
export async function keep(kind: Kind, data: Record<string, unknown>, about: string | null, id?: string | null): Promise<string> {
  if (!canKeep() || !me) throw new Error('This device keeps no work offline.'); const madeAt = new Date().toISOString(); let use = id ?? crypto.randomUUID();
  if (!(await vault.putItem(key!, me.owner, { id: use, kind, madeAt }, { about, data }))) { const first = use; use = crypto.randomUUID(); await vault.putItem(key!, me.owner, { id: use, kind, madeAt }, { about, data: kind === 'note' || kind === 'form' ? { ...data, after_item: first } : data }); }
  await changed(); if (isOnline()) void send(); return use;
}
/** Takes something out that was never sent. False when it is on its way. */
export async function takeBack(id: string): Promise<boolean> { const i = state.waiting.find((w) => w.id === id); if (!i || i.sending) return false; await vault.dropItems([id]); await changed(); return true; }
/** The page that wrote these words is still open and saves them itself. Nobody else sends the item until the page lets go, and a page that is closed lets go by itself. */
export function holdItem(id: string): () => void { let free = () => {}; const until = new Promise<void>((done) => { free = done; }); void navigator.locks.request(ITEM(id), () => until); return free; }

let again = false; let later: number | undefined;
const ENDED = 'supportsync.offline-ended';
/** The session ended by itself. The page is about to go, so this only leaves a mark: the visits are gone before the next one can be read. */
export const markEnded = () => { if (device) localStorage.setItem(ENDED, '1'); forget(); };
/** Sends what waits, in its order. One window sends at a time. A photo goes alone, the rest in small groups. */
export async function send(): Promise<void> {
  if (!key || !me || !device) return; if (state.syncing) { again = true; return; } const owner = me.owner; let sent = 0;
  await navigator.locks.request(SENDER, { ifAvailable: true }, async (mineToSend) => {
    if (!mineToSend) return; change({ syncing: true, problem: null }); window.clearTimeout(later); let retry = false; let alone = false; const skip = new Set<string>();
    try {
      for (;;) {
        const rows = await vault.outbox(owner); if (!rows.length || !key || me?.owner !== owner) break; const free: vault.OutboxRow[] = []; const held = new Set((await navigator.locks.query()).held?.map((l) => l.name)); let size = 0;
        for (const r of rows) { if (held.has(ITEM(r.id)) || skip.has(r.id)) continue; if (free.length && (alone || size + r.size > 1_500_000 || free.length >= 20)) break; free.push(r); size += r.size; } if (!free.length) break;
        const k = key; const from = (await vault.readItem<{ data: { after_item?: string } }>(k, free[0]!)).data.after_item; if (from && (skip.has(from) || held.has(ITEM(from)))) { skip.add(free[0]!.id); continue; }
        await vault.markSending(free.map((r) => r.id)); const items = await Promise.all((await vault.outbox(owner)).filter((r) => free.some((f) => f.id === r.id)).map(async (r) => ({ id: r.id, kind: r.kind, made_at: r.madeAt, data: (await vault.readItem<{ data: unknown }>(k, r)).data })));
        let answers: Sent[]; try { answers = (await post(items)).items; } catch (e) {
          // A fault of the server on one item must not hold up the others: they go one by one, and only the faulty one waits.
          if (!(e instanceof ApiError) || e.status < 500) throw e; retry = true; if (!alone && items.length > 1) { alone = true; continue; } skip.add(items[0]!.id); alone = true; continue;
        }
        await vault.dropItems(answers.map((a) => a.id)); sent += answers.length;
        const drafts = state.waiting.filter((w) => (w.kind === 'note' || w.kind === 'form') && answers.some((a) => a.id === w.id && a.state === 'saved')).map((w) => ({ ...w, sending: false, record_id: answers.find((a) => a.id === w.id)?.record_id ?? null }));
        const added = (had: Waiting[], more: Waiting[]) => [...had.filter((x) => !more.some((w) => w.data.after_item === x.id)), ...more];
        if (drafts.length) { for (const v of state.visits) { const own = drafts.filter((w) => isAbout(w, v)); if (own.length) await vault.putPack(k, owner, { id: v.id, expiresAt: v.expiresAt }, { ...v.content, sent: added(sentOf(v), own) }); } change({ sent: added(state.sent, drafts) }); } for (const a of answers) window.dispatchEvent(new CustomEvent<Sent>('supportsync:offline-sent', { detail: a })); await changed(); if (answers.length < items.length) break;
      }
      if (retry) change({ problem: 'Some work could not be sent yet. It stays on this device and is tried again.' });
    } catch (e) { if (e instanceof ApiError && e.status === 404) { await sweep(); device = (await vault.deviceOf(owner)) ?? null; if (!device) forget(); } else if (!(e instanceof ApiError && (e.status === 0 || e.status === 401))) { retry = true; change({ problem: 'Some work could not be sent yet. It stays on this device and is tried again.' }); } }
    finally { if (retry) later = window.setTimeout(() => { if (isOnline() && key) void send(); }, 30_000); change({ syncing: false }); }
  });
  if (sent) { announceChanged(); void check(); } if (again) { again = false; void send(); }
}
/** Its own request: it goes on when the page is put away, and a lost session does not take the page from under somebody who types. */
async function post(items: unknown[]): Promise<{ items: Sent[] }> {
  let r: Response; try { r = await fetch(`${API_URL}/api/actions/send_offline_items`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-agency-id': me!.agency, ...activityHeader() }, body: JSON.stringify({ ...token(), items }) }); } catch (e) { lost(e); throw new ApiError(0, 'offline', 'Could not reach the server.'); }
  reached(); const body = (await r.json().catch(() => null)) as { result?: { items: Sent[] }; items?: Sent[]; code?: string; message?: string } | null; if (!r.ok) throw new ApiError(r.status, body?.code ?? 'error', body?.message ?? 'Not sent.'); return (body?.result ?? body) as { items: Sent[] };
}

/** The session ends, by the person or by itself: every kept visit goes and the store is locked. What was not sent stays for the next sign-in. */
export async function leave(tellServer: boolean): Promise<void> {
  if (!vault.canStore()) return; if (tellServer && device && activeAgency.get()) await act('end_offline_visits', {}).catch(() => undefined); await vault.endSession().catch(() => undefined); forget(); me = null; device = null; told.postMessage('left');
}
/** How much waits on this browser, of anybody, for the pages before a sign-in. No name and no content. */
export const waitingHere = async (): Promise<number> => (vault.canStore() ? (await vault.allOutbox()).length : 0);

window.addEventListener('supportsync:ended', markEnded);
onReturn(() => { void (async () => { if (device && !key) await open(); else await send(); })(); });
