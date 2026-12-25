// Short-lived signed addresses for the private Cloudflare R2 bucket that holds the learning videos and covers (AWS Signature Version 4 in the
// query string). The browser plays and uploads with these directly, so no video passes through this server.
import { createHash, createHmac } from 'node:crypto';
import { env } from '../../env.js';
import { HttpError } from '../../lib/errors.js';

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest();

export const storageReady = (): boolean => Boolean(env.LEARNING_R2_ACCOUNT_ID && env.LEARNING_R2_BUCKET && env.LEARNING_R2_ACCESS_KEY_ID && env.LEARNING_R2_SECRET_ACCESS_KEY);

/** An address that works for `seconds`. The time it is signed at is rounded down to ten minutes, so the browser can keep a cover it already has. */
export function presign(method: 'GET' | 'PUT', key: string, seconds = 7200): string {
  if (!storageReady()) throw new HttpError(503, 'no_storage', 'Video storage is not set up on this server.');
  const host = `${env.LEARNING_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const at = method === 'GET' ? Math.floor(Date.now() / 600_000) * 600_000 : Date.now();
  const stamp = new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, ''); const day = stamp.slice(0, 8); const scope = `${day}/auto/s3/aws4_request`;
  const path = `/${env.LEARNING_R2_BUCKET}/${key.split('/').map(enc).join('/')}`;
  const query = [['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'], ['X-Amz-Credential', `${env.LEARNING_R2_ACCESS_KEY_ID}/${scope}`], ['X-Amz-Date', stamp], ['X-Amz-Expires', String(seconds)], ['X-Amz-SignedHeaders', 'host']]
    .map(([k, v]) => `${enc(k!)}=${enc(v!)}`).join('&');
  const request = [method, path, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, createHash('sha256').update(request).digest('hex')].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${env.LEARNING_R2_SECRET_ACCESS_KEY}`, day), 'auto'), 's3'), 'aws4_request');
  return `https://${host}${path}?${query}&X-Amz-Signature=${createHmac('sha256', signingKey).update(toSign).digest('hex')}`;
}
