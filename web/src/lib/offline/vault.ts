// The one store on a staff device (NFR-163, 165, 170, PLAT-190): IndexedDB, everything in it encrypted. The key of the data is made here and kept only locked: by a key that cannot leave this browser, together with
// a half that the server gives to the signed-in person. Without the server's half nothing here can be read, so a lost phone holds nothing. While the page is open the key is in memory; a page that the phone closed
// starts locked, and what was not sent waits for the next sign-in. `ways` is a list, so that a second way to unlock (a passkey on the device) can be added beside the sign-in without a new store.
export interface Way { kind: 'sign-in'; iv: Uint8Array<ArrayBuffer>; locked: ArrayBuffer }
export interface DeviceRow { owner: string; agency: string; user: string; id: string; token: string; half: CryptoKey; ways: Way[] }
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
const lockWith = async (device: CryptoKey, serverHalf: string) => crypto.subtle.importKey('raw', await crypto.subtle.sign('HMAC', device, Uint8Array.from(atob(serverHalf), (c) => c.charCodeAt(0))), 'AES-GCM', false, ['encrypt', 'decrypt']);
const dataKey = (raw: BufferSource) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
/** What a sealed row is about is bound into it: a row cannot be put in the place of another. */
const seal = async (key: CryptoKey, about: string, data: unknown): Promise<Sealed> => { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv, body: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(about) }, key, text.encode(JSON.stringify(data))) }; };
export const unseal = async <T>(key: CryptoKey, about: string, s: Sealed): Promise<T> => JSON.parse(words.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: text.encode(about) }, key, s.body))) as T;

export async function makeDevice(agency: string, user: string, given: { device_id: string; device_token: string; server_half: string }): Promise<CryptoKey> {
  const owner = ownerOf(agency, user); const half = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); const raw = crypto.getRandomValues(new Uint8Array(32)); const iv = crypto.getRandomValues(new Uint8Array(12));
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(owner) }, await lockWith(half, given.server_half), raw); const key = await dataKey(raw); raw.fill(0);
  await run(['devices'], 'readwrite', (t) => { t('devices').put({ owner, agency, user, id: given.device_id, token: given.device_token, half, ways: [{ kind: 'sign-in', iv, locked }] } satisfies DeviceRow); }); return key;
}
export async function unlock(d: DeviceRow, serverHalf: string): Promise<CryptoKey> {
  const way = d.ways.find((w) => w.kind === 'sign-in'); if (!way) throw new Error('This device has no way to unlock with a sign-in');
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: way.iv, additionalData: text.encode(d.owner) }, await lockWith(d.half, serverHalf), way.locked); return dataKey(raw);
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
/** The end of a session: no visit stays readable or on the device. What was not sent stays, locked. */
export async function dropAllPacks(): Promise<void> { await run(['packs'], 'readwrite', (t) => { t('packs').clear(); }); }
