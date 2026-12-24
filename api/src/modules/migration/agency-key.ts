// What a module seals itself, with the agency's keys (db/keyring.ts): passwords of connections, recordings, plan files, and files waiting in a migration's staging area.
// Until 2026-12-24 these had one key per agency of their own, wrapped with the secret of the sign-in; what was sealed then still opens.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { isSealedFile, openFile, sealFile } from '../../db/tags.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists agency_key (agency_id uuid primary key references agency(id) on delete cascade, wrapped bytea not null, created_at timestamptz not null)`);
const master = () => Buffer.from(hkdfSync('sha256', env.BETTER_AUTH_SECRET, 'supportsync', 'agency data keys', 32));
export function seal(key: Buffer, data: Buffer): Buffer { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); const body = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); }
export function unseal(key: Buffer, sealed: Buffer): Buffer { const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)); d.setAuthTag(sealed.subarray(12, 28)); return Buffer.concat([d.update(sealed.subarray(28)), d.final()]); }

/** The agency's own key of before 2026-12-24. New things are sealed with `sealFor`; this one opens the older ones. It is kept sealed with the keys of db/keyring.ts. */
export async function agencyKey(agencyId: string): Promise<Buffer> {
  await query(`insert into agency_key (agency_id, wrapped, created_at) values ($1, $2, $3) on conflict do nothing`, [agencyId, sealFile(agencyId, 'agency key', randomBytes(32)), now()]);
  const [row] = await query<{ wrapped: Buffer }>(`select wrapped from agency_key where agency_id = $1`, [agencyId]); if (isSealedFile(row!.wrapped)) return openFile(agencyId, 'agency key', row!.wrapped);
  const key = unseal(master(), row!.wrapped); await query(`update agency_key set wrapped = $2 where agency_id = $1`, [agencyId, sealFile(agencyId, 'agency key', key)]); return key;
}
/** At start: the older keys come under the keys of db/keyring.ts, so that the secret of the sign-in opens no record any more. */
export async function rewrapAgencyKeys(): Promise<void> { for (const r of await query<{ id: string }>(`select agency_id as id from agency_key where substring(wrapped from 1 for 8) <> 'SSSEALED'::bytea`)) await inAgency(r.id, () => agencyKey(r.id)); }
/** Seals something under its name: another name, or another agency, does not open it. */
export const sealFor = sealFile;
export const openFor = async (agencyId: string, name: string, data: Buffer): Promise<Buffer> => (isSealedFile(data) ? openFile(agencyId, name, data) : unseal(await agencyKey(agencyId), data));
