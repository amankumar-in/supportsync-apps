// Encrypts the access and refresh tokens of connected outside calendars before they are stored.
// The key comes from the environment (CALENDAR_TOKEN_KEY) and is never written to the database.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { badRequest } from '../../lib/errors.js';
function key() {
    const raw = process.env.CALENDAR_TOKEN_KEY;
    if (!raw || raw.length < 32)
        throw badRequest('Calendar connections are not set up on this server yet (the token encryption key is missing).');
    // A 32-byte base64 or hex key is used as is; any other long secret is hashed down to 32 bytes.
    if (/^[0-9a-fA-F]{64}$/.test(raw))
        return Buffer.from(raw, 'hex');
    const b64 = Buffer.from(raw, 'base64');
    return b64.length === 32 ? b64 : createHash('sha256').update(raw).digest();
}
export const tokenKeyConfigured = () => Boolean(process.env.CALENDAR_TOKEN_KEY && process.env.CALENDAR_TOKEN_KEY.length >= 32);
/** AES-256-GCM. Output is "v1.<iv>.<tag>.<ciphertext>", all base64url. */
export function encryptSecret(plain) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(), iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}
export function decryptSecret(stored) {
    const [version, iv, tag, data] = stored.split('.');
    if (version !== 'v1' || !iv || !tag || data === undefined)
        throw new Error('Stored calendar token is not readable');
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
