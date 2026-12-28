// Seals short-lived text that the product keeps beside the records: the answer to a request that may be sent again, what somebody was typing, the secret of an agency's identity provider, and our own key to an official list.
// AES-256-GCM. Each use has its own key, made from the secret of the server, and the text opens only for the use and owner it was sealed for.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '../env.js';

type Use = 'request-answer' | 'form-draft' | 'recent-search' | 'sso-secret' | 'source-key';
const keys = new Map<Use, Buffer>();
const keyFor = (use: Use): Buffer => { let k = keys.get(use); if (!k) keys.set(use, k = Buffer.from(hkdfSync('sha256', env.BETTER_AUTH_SECRET, 'supportsync', `seal:${use}`, 32))); return k; };

export function sealText(use: Use, owner: string, text: string): string {
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', keyFor(use), iv).setAAD(Buffer.from(owner)); const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `s1.${Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url')}`;
}
/** Null when it cannot be opened: another owner, another use, or the secret of the server was changed since. */
export function openText(use: Use, owner: string, sealed: string): string | null {
  const [mark, body] = sealed.split('.'); if (mark !== 's1' || !body) return null; const raw = Buffer.from(body, 'base64url'); if (raw.length < 28) return null;
  try { const d = createDecipheriv('aes-256-gcm', keyFor(use), raw.subarray(0, 12)).setAAD(Buffer.from(owner)); d.setAuthTag(raw.subarray(12, 28)); return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'); } catch { return null; }
}
