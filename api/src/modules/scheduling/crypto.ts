// The access and refresh tokens of connected outside calendars, stored encrypted with the key of the agency (db/keyring.ts).
// Until 2026-12-24 one key of the server (CALENDAR_TOKEN_KEY) sealed them for all agencies; those still open with it, and take the new form when they are renewed.
import { createDecipheriv, createHash } from 'node:crypto';
import { sealValue, tagKeyReady } from '../../db/tags.js';
import { badRequest } from '../../lib/errors.js';

function key(): Buffer {
  const raw = process.env.CALENDAR_TOKEN_KEY;
  if (!raw || raw.length < 32) throw badRequest('Calendar connections are not set up on this server yet (the token encryption key is missing).');
  // A 32-byte base64 or hex key is used as is; any other long secret is hashed down to 32 bytes.
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  const b64 = Buffer.from(raw, 'base64');
  return b64.length === 32 ? b64 : createHash('sha256').update(raw).digest();
}

export const tokenKeyConfigured = tagKeyReady;
export const encryptSecret = (agencyId: string, plain: string): string => sealValue(agencyId, plain);

/** What the database answers is open already; only an older token is still closed. */
export function decryptSecret(stored: string): string {
  if (!stored.startsWith('v1.')) return stored;
  const [version, iv, tag, data] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || data === undefined) throw new Error('Stored calendar token is not readable');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
