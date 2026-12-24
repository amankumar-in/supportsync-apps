// A file handed to a payer's web address over HTTPS, for a payer that takes uploads from another system instead of offering a folder. The payer's guide says which of the two
// usual ways it takes: the file itself (PUT) or a form with a file field (POST). The sign-in is the user name and password, or a token when there is no user name.
import type { RecordRow } from '../../platform/types.js';
import { beforeLeaving, type Door } from '../platform-console/outside.js';
import { secretOf } from '../exchange/connections.js';

export interface Uploaded { ok: boolean; reference: string | null; message: string; response?: unknown; /** Nobody can tell whether the payer has it. */ unsure?: boolean }
/** The payer's own number for the upload, wherever its answer has it. */
function referenceIn(headers: Headers, body: string): string | null {
  for (const name of ['x-correlation-id', 'x-request-id', 'x-tracking-id']) { const v = headers.get(name); if (v) return v.slice(0, 200); }
  const found = /"?(?:confirmation(?:_?number|_?id)?|tracking_?(?:number|id)|transaction_?id|reference(?:_?number)?|id)"?\s*[:=>]\s*"?([A-Za-z0-9._-]{4,80})/i.exec(body); return found?.[1] ?? null;
}
export async function uploadFile(c: RecordRow, file: { name: string; text?: string; data?: Buffer }, door: Door, fetchImpl: typeof fetch = fetch): Promise<Uploaded> {
  const secret = await secretOf(c); if (!secret) return { ok: false, reference: null, message: 'No password or token is saved for this connection. Nothing was sent.' };
  let url: URL; try { url = new URL(String(c.endpoint_url)); } catch { return { ok: false, reference: null, message: 'The web address of this connection is not valid. Nothing was sent.' }; }
  if (url.protocol !== 'https:') return { ok: false, reference: null, message: 'The web address must start with https://. Nothing was sent.' };
  const name = file.name.replace(/[^\w.-]+/g, '_'); const user = String(c.username ?? '').trim(); const headers: Record<string, string> = { Authorization: user ? `Basic ${Buffer.from(`${user}:${secret}`, 'utf8').toString('base64')}` : `Bearer ${secret}` };
  let method = 'POST'; let body: Uint8Array<ArrayBuffer> | FormData;
  if (c.upload_way === 'form') { const form = new FormData(); form.set(String(c.upload_field ?? '').trim() || 'file', new Blob([new Uint8Array(file.data ?? Buffer.from(file.text ?? '', 'utf8'))], { type: 'application/octet-stream' }), name); body = form; } else { method = 'PUT'; url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(name)}`; headers['Content-Type'] = 'application/octet-stream'; body = new Uint8Array(file.data ?? Buffer.from(file.text ?? '', 'utf8')); }
  await beforeLeaving(String(c.agency_id), door);
  let response: Response;
  // A redirect could carry the password to another server.
  try { response = await fetchImpl(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(60_000) }); } catch (error) {
    const late = (error as Error).name === 'TimeoutError'; return { ok: false, unsure: late, reference: null, message: late ? 'The payer did not answer in time. Ask the payer whether the file arrived before you send it again.' : 'The payer’s web address could not be reached. Nothing was sent.' };
  }
  const words = (await response.text().catch(() => '')).slice(0, 4000);
  if (!response.ok) return { ok: false, reference: null, message: [401, 403].includes(response.status) ? 'The payer refused the user name and password. Nothing was sent.' : response.status >= 300 && response.status < 400 ? 'The payer’s web address sends uploads to another address. Ask the payer for the right one. Nothing was sent.' : `The payer did not take the file (${response.status}).`, response: { status: response.status, body: words } };
  const reference = referenceIn(response.headers, words); return { ok: true, reference, message: `Uploaded to the payer as ${name}.`, response: { status: response.status, body: words } };
}
