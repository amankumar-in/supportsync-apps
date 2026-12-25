// The keys that protect records and files: every agency has its own, and each is kept in the database only in wrapped form. What unwraps them is the server's own key
// (SENSITIVE_RECORDS_KEY), which is never in the database: a copy of the database, of the files or of a backup opens nothing by itself, and one agency's key opens nothing of another.
//  - Each year an agency gets a new key by itself. What was sealed with an earlier one stays readable, because every sealed value names the version it was sealed with.
//  - The server's own key can be changed: the new one goes into SENSITIVE_RECORDS_KEY, the former one into SENSITIVE_RECORDS_KEY_OLD for one start, and only the wrapping is renewed.
//  - A key that may have been seen by somebody is replaced at once with src/scripts/replace-keys.ts, which seals everything again (docs/setup/encryption-keys.md).
// Precedent: envelope encryption with automatic yearly rotation, as in AWS KMS and Google Cloud KMS.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export const KEYS_DDL = `create table if not exists data_key (agency_id uuid not null references agency(id) on delete cascade, version integer not null, wrapped bytea not null, wrapped_with text not null, active_from timestamptz not null, created_at timestamptz not null, reason text not null, primary key (agency_id, version))`;
/** Files that belong to no agency (a health plan's blank form, the certificate that an agency's data was deleted) are sealed too, with a key that is kept the same way. */
export const NOBODY = '00000000-0000-0000-0000-000000000000';
export const SHARED_KEY_DDL = `create table if not exists shared_key (version integer primary key, wrapped bytea not null, wrapped_with text not null, active_from timestamptz not null, created_at timestamptz not null, reason text not null)`;
const ALL_KEYS = `(select agency_id, version, wrapped, wrapped_with, active_from, created_at, reason from data_key union all select '${NOBODY}'::uuid, version, wrapped, wrapped_with, active_from, created_at, reason from shared_key)`;
const insertKey = (ask: Ask, agencyId: string, version: number, wrapped: Buffer, by: string, from: Date, at: Date, reason: string): Promise<unknown[]> => {
  const rest = [version, wrapped, by, from, at, reason];
  return agencyId === NOBODY ? ask(`insert into shared_key (version, wrapped, wrapped_with, active_from, created_at, reason) values ($1, $2, $3, $4, $5, $6) on conflict do nothing returning version`, rest)
    : ask(`insert into data_key (version, wrapped, wrapped_with, active_from, created_at, reason, agency_id) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning version`, [...rest, agencyId]);
};
interface DataKey { version: number; key: Buffer; from: number }
type Ask = <T>(text: string, params?: unknown[]) => Promise<T[]>;

const LEAST = 32;
const serverKey = (): string | null => process.env.SENSITIVE_RECORDS_KEY || (process.env.NODE_ENV === 'production' ? null : 'only for development and tests, never for real records');
export const keyReady = (): boolean => (serverKey()?.length ?? 0) >= LEAST;
/** Stops the start. The message says what to do, and nothing is changed. */
export class NoKey extends Error {}
const MAKE = 'Make one with: openssl rand -base64 48. Keep a copy apart from the server and its backups.';
/** The server's own key, or the reason why there is none. */
export function checkServerKey(): void {
  const key = process.env.SENSITIVE_RECORDS_KEY; if (process.env.NODE_ENV !== 'production') return;
  if (!key) throw new NoKey(`SENSITIVE_RECORDS_KEY is not set, so the encrypted records cannot be opened and the server does not start. Nothing is lost. If this server had one before, put the same one back. Only a server that never had one gets a new one. ${MAKE}`);
  if (key.length < LEAST) throw new NoKey(`SENSITIVE_RECORDS_KEY is shorter than ${LEAST} characters, so the server does not start. ${MAKE}`);
}

/** Tells two server keys apart without giving either away. */
const markOf = (server: string) => createHmac('sha256', server).update('which server key').digest('hex').slice(0, 16);
/** The first key of an agency. Until 2026-12 it was worked out each time and stood nowhere, so what was sealed before opens with it. */
const firstOf = (server: string, agencyId: string) => Buffer.from(hkdfSync('sha256', server, agencyId, 'sensitive records', 64));
const wrapper = (server: string) => Buffer.from(hkdfSync('sha256', server, 'supportsync', 'wrapping of data keys', 32));
const bound = (agencyId: string, version: number) => Buffer.from(`${agencyId.toLowerCase()}:${version}`);
function wrap(server: string, agencyId: string, version: number, key: Buffer): Buffer { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', wrapper(server), iv).setAAD(bound(agencyId, version)); const body = Buffer.concat([c.update(key), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); }
function unwrap(server: string, agencyId: string, version: number, wrapped: Buffer): Buffer { const d = createDecipheriv('aes-256-gcm', wrapper(server), wrapped.subarray(0, 12), { authTagLength: 16 }).setAAD(bound(agencyId, version)).setAuthTag(wrapped.subarray(12, 28)); return Buffer.concat([d.update(wrapped.subarray(28)), d.final()]); }

const ring = new Map<string, DataKey[]>();
const put = (agencyId: string, k: DataKey) => { const at = agencyId.toLowerCase(); ring.set(at, [...(ring.get(at) ?? []).filter((x) => x.version !== k.version), k].sort((a, b) => a.version - b.version)); };
function keysOf(agencyId: string): DataKey[] {
  const have = ring.get(agencyId.toLowerCase()); if (have) return have; const server = serverKey(); if (!server || server.length < LEAST) return [];
  // An agency that another server made a moment ago: its first key follows from the server's own.
  return [{ version: 0, key: firstOf(server, agencyId.toLowerCase()), from: 0 }];
}
/** For going back to a version from before the keys (platform/go-back.ts): what seals is again what follows from the server's own key, for the rest of this process. */
let likeBefore = false; export const sealLikeBefore = (): void => { likeBefore = true; };
/** What seals now. A key becomes the one to use some time after it was made, so that every running server knows it by then. */
export function sealingKeyOf(agencyId: string): { version: number; key: Buffer } | null { if (likeBefore) return { version: 0, key: firstOf(serverKey()!, agencyId.toLowerCase()) }; const at = Date.now(); return keysOf(agencyId).filter((k) => k.from <= at).at(-1) ?? null; }
export const keyOfVersion = (agencyId: string, version: number): Buffer | null => keysOf(agencyId).find((k) => k.version === version)?.key ?? null;
/** What finds equal values (`matchKey`): the oldest one that is left, so that a yearly change leaves every stored match as it is. */
export const matchingKeyOf = (agencyId: string): Buffer | null => keysOf(agencyId)[0]?.key ?? null;

interface Row { agency_id: string; version: number; wrapped: Buffer; wrapped_with: string; active_from: Date }
/** Reads every key into memory, renews the wrapping after a change of the server's key, and gives every agency its first key. Stops with a reason when a key cannot be opened. */
export async function loadKeys(ask: Ask): Promise<{ agencies: number; rewrapped: number; first: string[] }> {
  checkServerKey(); const server = serverKey()!; const old = process.env.SENSITIVE_RECORDS_KEY_OLD || null; const is = markOf(server); let rewrapped = 0; const closed = new Set<string>(); const first: string[] = [];
  const rows = await ask<Row>(`select agency_id, version, wrapped, wrapped_with, active_from from ${ALL_KEYS} k`); const made: Array<[string, DataKey]> = [];
  for (const r of rows) {
    const by = r.wrapped_with === is ? server : old && r.wrapped_with === markOf(old) ? old : null; if (!by) { closed.add(r.agency_id); continue; }
    const key = unwrap(by, r.agency_id, r.version, r.wrapped); made.push([r.agency_id, { version: r.version, key, from: new Date(r.active_from).getTime() }]);
    if (by !== server) {
      const next = [r.version, wrap(server, r.agency_id, r.version, key), is]; rewrapped += 1;
      if (r.agency_id === NOBODY) await ask(`update shared_key set wrapped = $2, wrapped_with = $3 where version = $1`, next); else await ask(`update data_key set wrapped = $2, wrapped_with = $3 where version = $1 and agency_id = $4`, [...next, r.agency_id]);
    }
  }
  if (closed.size) throw new NoKey(`SENSITIVE_RECORDS_KEY is not the one that protects the records of ${closed.size === 1 ? 'one agency' : `${closed.size} agencies`}, so the server does not start. Nothing is lost. Put the former key back, or, to change it, set the new key as SENSITIVE_RECORDS_KEY and the former one as SENSITIVE_RECORDS_KEY_OLD.`);
  ring.clear(); for (const [id, k] of made) put(id, k);
  for (const a of await ask<{ id: string }>(`select id from agency a where not exists (select 1 from data_key k where k.agency_id = a.id)`)) { await storeFirst(ask, a.id, old ?? server); first.push(a.id); }
  if (!ring.has(NOBODY)) { await storeFirst(ask, NOBODY, old ?? server); first.push(NOBODY); }
  return { agencies: ring.size - 1, rewrapped, first };
}
async function storeFirst(ask: Ask, agencyId: string, from: string): Promise<void> {
  const server = serverKey()!; const key = firstOf(from, agencyId.toLowerCase()); const at = new Date();
  await insertKey(ask, agencyId, 0, wrap(server, agencyId, 0, key), markOf(server), at, at, 'first'); put(agencyId, { version: 0, key, from: 0 });
}
/** The first key of an agency that is being made. */
export const giveKey = (ask: Ask, agencyId: string): Promise<void> => (keyReady() ? storeFirst(ask, agencyId, serverKey()!) : Promise.resolve());

const DAY = 86_400_000;
/** How long a key seals before its successor takes over, and how long the successor waits so that every server knows it. */
export const KEY_YEARS = 1; const WAITS = 3_600_000;
export async function nextKey(ask: Ask, agencyId: string, reason: 'yearly' | 'replaced', waits = WAITS): Promise<number> {
  const server = serverKey()!; const version = (keysOf(agencyId).at(-1)?.version ?? -1) + 1; const key = randomBytes(64); const at = new Date(); const from = new Date(at.getTime() + waits);
  const made = await insertKey(ask, agencyId, version, wrap(server, agencyId, version, key), markOf(server), from, at, reason);
  if (made.length) put(agencyId, { version, key, from: from.getTime() }); return version;
}
/** Each night: the keys that are a year old get a successor. Dates of keys are real ones, whatever day the product shows. */
export async function renewKeys(ask: Ask): Promise<number> {
  const due = await ask<{ id: string }>(`select agency_id as id from ${ALL_KEYS} k group by 1 having max(created_at) < $1`, [new Date(Date.now() - 365 * KEY_YEARS * DAY)]);
  for (const d of due) await nextKey(ask, d.id, 'yearly'); return due.length;
}
/** After everything was sealed again: the earlier keys are deleted for good. */
export async function dropEarlierKeys(ask: Ask, agencyId: string): Promise<void> { const last = keysOf(agencyId).at(-1)!; if (agencyId === NOBODY) await ask(`delete from shared_key where version < $1`, [last.version]); else await ask(`delete from data_key where agency_id = $1 and version < $2`, [agencyId, last.version]); ring.set(agencyId.toLowerCase(), [last]); }
/** For the console: how old the keys are, never a key. */
export const keyAges = (ask: Ask) => ask<{ agencies: number; keys: number; oldest: Date | null; waiting: number }>(`with last as (select agency_id, max(created_at) as at from data_key group by 1) select (select count(*) from last)::int as agencies, (select count(*) from data_key)::int as keys, (select min(at) from last) as oldest, (select count(*) from agency a where not exists (select 1 from data_key k where k.agency_id = a.id))::int as waiting`);
