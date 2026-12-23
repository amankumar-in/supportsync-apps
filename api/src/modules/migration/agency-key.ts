// Every agency has a data key of its own. It is made with the agency and kept wrapped by the server's key, so that a copy
// of the database, or of the files, opens nothing. Files waiting in a migration's staging area are kept encrypted with it.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists agency_key (agency_id uuid primary key references agency(id) on delete cascade, wrapped bytea not null, created_at timestamptz not null)`);
const master = () => Buffer.from(hkdfSync('sha256', env.BETTER_AUTH_SECRET, 'supportsync', 'agency data keys', 32));
export function seal(key: Buffer, data: Buffer): Buffer { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); const body = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); }
export function unseal(key: Buffer, sealed: Buffer): Buffer { const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)); d.setAuthTag(sealed.subarray(12, 28)); return Buffer.concat([d.update(sealed.subarray(28)), d.final()]); }

/** The agency's key, made the first time it is asked for. */
export async function agencyKey(agencyId: string): Promise<Buffer> {
  await query(`insert into agency_key (agency_id, wrapped, created_at) values ($1, $2, $3) on conflict do nothing`, [agencyId, seal(master(), randomBytes(32)), now()]);
  const [row] = await query<{ wrapped: Buffer }>(`select wrapped from agency_key where agency_id = $1`, [agencyId]); return unseal(master(), row!.wrapped);
}
