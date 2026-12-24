// What was typed while there was no connection, kept on this device until it reaches the server: locked with a key that cannot leave the browser, for one person at one agency, and for a
// day at most. Signing out empties it. Nothing that tells where somebody lives or how to reach them is kept here, and nothing of a restricted record (form-draft.ts decides).
// Precedent: offline drafts of Gmail and Notion.
const KEEP_MS = 24 * 3600_000;
interface Kept { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer; at: number }
export interface DeviceDraft { values: Record<string, unknown>; at: string }

const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error ?? new Error('The browser’s store failed.')); });
let opened: Promise<{ db: IDBDatabase; key: CryptoKey }> | null = null;
const store = () => (opened ??= (async () => {
  const ask = indexedDB.open('form-drafts', 1); ask.onupgradeneeded = () => { ask.result.createObjectStore('key'); ask.result.createObjectStore('drafts'); };
  const db = await wait(ask); const got = await wait(db.transaction('key').objectStore('key').get('key')) as CryptoKey | undefined; if (got) return { db, key: got };
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await wait(db.transaction('key', 'readwrite').objectStore('key').put(key, 'key')); return { db, key };
})().catch((e: unknown) => { opened = null; throw e; }));

/** A browser that keeps nothing (a private window) has no draft: every step here may come to nothing, and the form goes on. */
const quietly = async <T,>(run: () => Promise<T>): Promise<T | null> => { try { return await run(); } catch { return null; } };

export const keepHere = (place: string, values: Record<string, unknown>) => quietly(async () => {
  const { db, key } = await store(); const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(values)));
  await wait(db.transaction('drafts', 'readwrite').objectStore('drafts').put({ iv, data, at: Date.now() } satisfies Kept, place)); return true;
});
export const dropHere = (place: string) => quietly(async () => { const { db } = await store(); await wait(db.transaction('drafts', 'readwrite').objectStore('drafts').delete(place)); });
export const readHere = (place: string): Promise<DeviceDraft | null> => quietly(async () => {
  const { db, key } = await store(); const d = await wait(db.transaction('drafts').objectStore('drafts').get(place)) as Kept | undefined; if (!d) return null;
  if (Date.now() - d.at > KEEP_MS) { await dropHere(place); return null; }
  return { values: JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.iv }, key, d.data))) as Record<string, unknown>, at: new Date(d.at).toISOString() };
});
export const emptyHere = () => quietly(async () => { const { db } = await store(); await wait(db.transaction('drafts', 'readwrite').objectStore('drafts').clear()); });
/** What is past its day goes, also when its form is never opened again. */
export const clearOld = () => quietly(async () => {
  const { db } = await store(); const s = db.transaction('drafts').objectStore('drafts'); const [keys, all] = await Promise.all([wait(s.getAllKeys()), wait(s.getAll() as IDBRequest<Kept[]>)]);
  await Promise.all(keys.map((k, i) => (Date.now() - all[i]!.at > KEEP_MS ? dropHere(String(k)) : null)));
});
