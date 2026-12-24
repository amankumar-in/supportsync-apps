// What waits on a device for a connection, encrypted (PLAT-108). The key never leaves the browser and cannot be read out of it: a copy of the browser's files shows nothing.
// Precedent: the offline store of the leading documentation apps, which keeps drafts encrypted until they are sent.
const DB = 'ss-sealed'; const PREFIX = 'ss-sealed:';
const inDb = <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  const open = indexedDB.open(DB, 1); open.onupgradeneeded = () => open.result.createObjectStore('keys'); open.onerror = () => reject(open.error);
  open.onsuccess = () => { const r = work(open.result.transaction('keys', mode).objectStore('keys')); r.onsuccess = () => { resolve(r.result); open.result.close(); }; r.onerror = () => { reject(r.error); open.result.close(); }; };
});
let key: Promise<CryptoKey> | null = null;
const keyOf = () => (key ??= (async () => {
  const had = await inDb<CryptoKey | undefined>('readonly', (s) => s.get('k')); if (had) return had;
  const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await inDb('readwrite', (s) => s.put(made, 'k')); return made;
})().catch((e: unknown) => { key = null; throw e; }));
const text = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join('')); const bytes = (t: string) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
// Writes go one after the other, so that an older copy never lands on a newer one or on a removal.
let last: Promise<void> = Promise.resolve();
const inTurn = (work: () => Promise<void> | void) => (last = last.then(work).catch(() => undefined /* a browser that cannot keep it only means no offline copy */));

export const keepSealed = (name: string, value: unknown) => inTurn(async () => {
  const iv = crypto.getRandomValues(new Uint8Array(12)); const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(), new TextEncoder().encode(JSON.stringify(value)));
  localStorage.setItem(PREFIX + name, `${text(iv)}.${text(new Uint8Array(sealed))}`);
});
export const dropSealed = (name: string) => inTurn(() => localStorage.removeItem(PREFIX + name));
export async function readSealed<T>(name: string): Promise<T | null> {
  try {
    await last; const [iv, sealed] = (localStorage.getItem(PREFIX + name) ?? '').split('.'); if (!iv || !sealed) return null;
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, await keyOf(), bytes(sealed)))) as T;
  } catch { return null; }
}
/** Everything whose name starts like this, at sign-out. */
export const clearSealed = (start: string) => inTurn(() => { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith(PREFIX + start)) localStorage.removeItem(k); } });
