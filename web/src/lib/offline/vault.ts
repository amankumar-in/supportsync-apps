// The one store on a staff device (NFR-163, 165, 170, PLAT-190): IndexedDB, everything in it encrypted. The key of the data is made here and kept only locked: by a key that cannot leave this browser, together with
// a half that the server gives to the signed-in person. Without the server's half nothing here can be read, so a lost phone holds nothing. While the page is open the key is in memory; a page that the phone closed
// starts locked. A phone closes pages often, also where there is no signal, so there is a second way: a password for this device alone. It is stretched, joined with the key that cannot leave this browser, counts for
// 24 hours after the store was last opened with a sign-in, sleeps from sign-out until the next sign-in, and is deleted after ten wrong tries. What was not sent is never lost with it: a sign-in still opens the store.
interface Locked { iv: Uint8Array<ArrayBuffer>; locked: ArrayBuffer }
export type SignInWay = Locked & { kind: 'sign-in' };
export type PasswordWay = Locked & { kind: 'password'; salt: Uint8Array<ArrayBuffer>; /** Until when it counts. */ until: number; tries: number };
export interface DeviceRow { owner: string; agency: string; user: string; /** Whose store this is, for a browser that several staff use. */ person: string; id: string; token: string; half: CryptoKey; ways: Array<SignInWay | PasswordWay> }
interface Sealed { iv: Uint8Array<ArrayBuffer>; body: ArrayBuffer }
export interface PackRow extends Sealed { id: string; owner: string; expiresAt: string }
/** `sending`: the server may have it already, so its words never change again; more words make a new item. */
export interface OutboxRow extends Sealed { id: string; owner: string; at: number; madeAt: string; kind: string; size: number; sending: boolean }
type Table = 'devices' | 'packs' | 'outbox';

const NAME = 'supportsync-offline';
let opened: Promise<IDBDatabase> | null = null;
const base = () => (opened ??= new Promise<IDBDatabase>((done, fail) => {
  const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('devices', { keyPath: 'owner' }); for (const t of ['packs', 'outbox']) r.result.createObjectStore(t, { keyPath: 'id' }).createIndex('owner', 'owner'); };
  r.onsuccess = () => { const db = r.result; db.onversionchange = () => { db.close(); opened = null; }; db.onclose = () => { opened = null; }; done(db); }; r.onerror = () => { opened = null; fail(r.error); };
}));
/** One transaction. It ends only when the browser has written it down, so what was answered with "saved" is on the device. */
async function run<T>(tables: Table[], mode: IDBTransactionMode, work: (at: (t: Table) => IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await base();
  return new Promise<T>((done, fail) => {
    const tx = db.transaction(tables, mode, { durability: 'strict' }); const r = work((t) => tx.objectStore(t));
    tx.oncomplete = () => done(r ? r.result : (undefined as T)); tx.onabort = () => fail(tx.error ?? new Error('Not saved on this device')); tx.onerror = () => fail(tx.error);
  });
}
export const canStore = () => typeof indexedDB !== 'undefined' && Boolean(globalThis.crypto?.subtle);
export const ownerOf = (agency: string, user: string) => `${agency}:${user}`;

// ----- Keys -----
const text = new TextEncoder(); const words = new TextDecoder();
const joined = async (device: CryptoKey, other: BufferSource) => crypto.subtle.importKey('raw', await crypto.subtle.sign('HMAC', device, other), 'AES-GCM', false, ['encrypt', 'decrypt']);
const lockWith = (device: CryptoKey, serverHalf: string) => joined(device, Uint8Array.from(atob(serverHalf), (c) => c.charCodeAt(0)));
const ROUNDS = 600_000; const HOURS = 24; export const TRIES = 10;
const stretched = async (device: CryptoKey, password: string, salt: Uint8Array<ArrayBuffer>) => joined(device, await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, await crypto.subtle.importKey('raw', text.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']), 256));
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const wrap = async (owner: string, way: string, lock: CryptoKey, raw: BufferSource): Promise<Locked> => { const iv = bytes(12); return { iv, locked: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(`${owner}:${way}`) }, lock, raw) }; };
const unwrap = async (owner: string, way: string, lock: CryptoKey, l: Locked) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: l.iv, additionalData: text.encode(`${owner}:${way}`) }, lock, l.locked));
const dataKey = (raw: BufferSource) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
/** What a sealed row is about is bound into it: a row cannot be put in the place of another. */
const seal = async (key: CryptoKey, about: string, data: unknown): Promise<Sealed> => { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv, body: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(about) }, key, text.encode(JSON.stringify(data))) }; };
export const unseal = async <T>(key: CryptoKey, about: string, s: Sealed): Promise<T> => JSON.parse(words.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: text.encode(about) }, key, s.body))) as T;

const passwordWay = async (owner: string, half: CryptoKey, password: string, raw: BufferSource): Promise<PasswordWay> => { const salt = bytes(16); return { kind: 'password', salt, until: Date.now() + HOURS * 3_600_000, tries: 0, ...(await wrap(owner, 'password', await stretched(half, password, salt), raw)) }; };

export async function makeDevice(who: { agency: string; user: string; person: string }, given: { device_id: string; device_token: string; server_half: string }, password: string): Promise<CryptoKey> {
  const owner = ownerOf(who.agency, who.user); const half = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); const raw = bytes(32);
  const ways: DeviceRow['ways'] = [{ kind: 'sign-in', ...(await wrap(owner, 'sign-in', await lockWith(half, given.server_half), raw)) }, await passwordWay(owner, half, password, raw)]; const key = await dataKey(raw); raw.fill(0);
  await run(['devices'], 'readwrite', (t) => { t('devices').put({ ...who, owner, id: given.device_id, token: given.device_token, half, ways } satisfies DeviceRow); }); return key;
}
async function withSignIn(d: DeviceRow, serverHalf: string) {
  const way = d.ways.find((w) => w.kind === 'sign-in'); if (!way) throw new Error('This device has no way to unlock with a sign-in'); return unwrap(d.owner, 'sign-in', await lockWith(d.half, serverHalf), way);
}
export async function unlock(d: DeviceRow, serverHalf: string): Promise<CryptoKey> { const raw = await withSignIn(d, serverHalf); const key = await dataKey(raw); raw.fill(0); return key; }
/** Changes the ways of a device in one step, so that a try in another tab is counted too. */
const changeWays = async (owner: string, change: (d: DeviceRow) => DeviceRow['ways']) => run(['devices'], 'readwrite', (t) => { const r = t('devices').get(owner) as IDBRequest<DeviceRow | undefined>; r.onsuccess = () => { if (r.result) t('devices').put({ ...r.result, ways: change(r.result) }); }; });
const passwordOf = (d: DeviceRow | undefined) => d?.ways.find((w) => w.kind === 'password');
export const hasPassword = (d: DeviceRow | undefined | null) => Boolean(passwordOf(d ?? undefined));
/** Whether the password of this device counts now, without a connection. */
export const passwordCounts = (d: DeviceRow) => (passwordOf(d)?.until ?? 0) > Date.now();
/** A new password for this device. Only with a connection: the sign-in opens the store first. */
export async function setPassword(d: DeviceRow, serverHalf: string, password: string): Promise<void> { const raw = await withSignIn(d, serverHalf); const way = await passwordWay(d.owner, d.half, password, raw); raw.fill(0); await changeWays(d.owner, (x) => [...x.ways.filter((w) => w.kind !== 'password'), way]); }
/** The store was opened with a sign-in: the password counts for another day. `false` takes it away. */
export const renewPassword = (owner: string, on: boolean) => changeWays(owner, (d) => d.ways.flatMap<SignInWay | PasswordWay>((w) => (w.kind !== 'password' ? [w] : on ? [{ ...w, until: Date.now() + HOURS * 3_600_000, tries: 0 }] : [])));
/** The password of this device. A try is written down before it is made, so closing the page does not take it back. Null when it is wrong, with the tries that are left. */
export async function unlockWithPassword(owner: string, password: string): Promise<{ key: CryptoKey } | { key: null; left: number }> {
  let way: PasswordWay | undefined; let half: CryptoKey | undefined;
  await changeWays(owner, (d) => { const p = passwordOf(d); half = d.half; if (!p || p.until <= Date.now()) return d.ways; way = p; return d.ways.flatMap<SignInWay | PasswordWay>((w) => (w !== p ? [w] : p.tries + 1 >= TRIES ? [] : [{ ...p, tries: p.tries + 1 }])); });
  if (!way || !half) return { key: null, left: 0 }; const used = way;
  try { const raw = await unwrap(owner, 'password', await stretched(half, password, used.salt), used); const key = await dataKey(raw); raw.fill(0); await changeWays(owner, (d) => [...d.ways.filter((w) => w.kind !== 'password'), { ...used, tries: 0 }]); return { key }; }
  catch { return { key: null, left: TRIES - used.tries - 1 }; }
}

// ----- Rows -----
export const devices = () => run<DeviceRow[]>(['devices'], 'readonly', (t) => t('devices').getAll());
export const deviceOf = (owner: string) => run<DeviceRow | undefined>(['devices'], 'readonly', (t) => t('devices').get(owner));
const mine = <T>(table: 'packs' | 'outbox', owner: string) => run<T[]>([table], 'readonly', (t) => t(table).index('owner').getAll(owner));
export const packs = (owner: string) => mine<PackRow>('packs', owner);
export const outbox = async (owner: string) => (await mine<OutboxRow>('outbox', owner)).sort((a, b) => a.at - b.at);
export const allOutbox = () => run<OutboxRow[]>(['outbox'], 'readonly', (t) => t('outbox').getAll());
export async function putPack(key: CryptoKey, owner: string, p: { id: string; expiresAt: string }, content: unknown) { const s = await seal(key, `${owner}:pack:${p.id}`, content); await run(['packs'], 'readwrite', (t) => { t('packs').put({ ...p, ...s, owner } satisfies PackRow); }); }
export const readPack = <T>(key: CryptoKey, p: PackRow) => unseal<T>(key, `${p.owner}:pack:${p.id}`, p);
export const readItem = <T>(key: CryptoKey, i: OutboxRow) => unseal<T>(key, `${i.owner}:item:${i.id}`, i);
/** Writes an item down, or new words for one that was never sent. False when it is on its way already: the words then belong in a new item. */
export async function putItem(key: CryptoKey, owner: string, item: { id: string; kind: string; madeAt: string }, data: unknown): Promise<boolean> {
  const s = await seal(key, `${owner}:item:${item.id}`, data); const db = await base();
  return new Promise((done, fail) => {
    const tx = db.transaction(['outbox'], 'readwrite', { durability: 'strict' }); const t = tx.objectStore('outbox'); const had = t.get(item.id) as IDBRequest<OutboxRow | undefined>; let ok = true;
    had.onsuccess = () => { if (had.result?.sending) { ok = false; return; } t.put({ ...item, ...s, owner, at: had.result?.at ?? Date.now(), size: s.body.byteLength, sending: false } satisfies OutboxRow); };
    tx.oncomplete = () => done(ok); tx.onabort = () => fail(tx.error ?? new Error('Not saved on this device')); tx.onerror = () => fail(tx.error);
  });
}
/** From here on the words of these items stay as they are. */
export async function markSending(ids: string[]): Promise<void> {
  await run(['outbox'], 'readwrite', (t) => { for (const id of ids) { const r = t('outbox').get(id) as IDBRequest<OutboxRow | undefined>; r.onsuccess = () => { if (r.result) t('outbox').put({ ...r.result, sending: true }); }; } });
}
export const dropItems = (ids: string[]) => run<void>(['outbox'], 'readwrite', (t) => { for (const id of ids) t('outbox').delete(id); });
export const dropPacks = (ids: string[]) => run<void>(['packs'], 'readwrite', (t) => { for (const id of ids) t('packs').delete(id); });
/** A device that was removed: everything of this person goes, also what was not sent. */
export async function erase(owner: string): Promise<void> {
  const [p, o] = await Promise.all([packs(owner), outbox(owner)]); await run(['devices', 'packs', 'outbox'], 'readwrite', (t) => { t('devices').delete(owner); for (const x of p) t('packs').delete(x.id); for (const x of o) t('outbox').delete(x.id); });
}
/** Visits past their time, of anybody who used this browser. Asked at every start, before a sign-in. */
export async function dropExpired(): Promise<void> { const all = await run<PackRow[]>(['packs'], 'readonly', (t) => t('packs').getAll()); const over = all.filter((p) => Date.parse(p.expiresAt) <= Date.now()).map((p) => p.id); if (over.length) await dropPacks(over); }
/** The end of a session: no visit stays on the device, and no password opens it before the next sign-in. What was not sent stays, locked. */
export async function endSession(): Promise<void> {
  await run(['packs', 'devices'], 'readwrite', (t) => { t('packs').clear(); const all = t('devices').getAll() as IDBRequest<DeviceRow[]>; all.onsuccess = () => { for (const d of all.result) t('devices').put({ ...d, ways: d.ways.map((w) => (w.kind === 'password' ? { ...w, until: 0 } : w)) }); }; });
}
