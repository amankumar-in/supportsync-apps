import { API_URL } from '../config';
import { confirmIdentity } from './identity';
import { activityHeader, signInUrl } from './activity';
import { whenUnlocked } from './lock';
import { lost, reached } from './connection';
import { announceChange, fillsPanel } from './refresh';
import { restrictedHeader } from './restricted';

const AGENCY_KEY = 'supportsync.agencyId';
export const activeAgency = {
  get: () => localStorage.getItem(AGENCY_KEY),
  set: (id: string) => localStorage.setItem(AGENCY_KEY, id),
  clear: () => localStorage.removeItem(AGENCY_KEY),
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields: Array<{ path: string; message: string }> = [],
    /** What the server adds to a refusal, such as who to call. */
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError'; // A refusal by the server is an answer, not a broken screen (lib/crash.ts).
  }
}

function headers(json: boolean, extra?: HeadersInit): HeadersInit {
  const agencyId = activeAgency.get();
  return { ...(json ? { 'Content-Type': 'application/json' } : {}), ...(agencyId ? { 'x-agency-id': agencyId } : {}), ...activityHeader(), ...restrictedHeader(), ...extra };
}

const OWN_401 = ['wrong_password', 'password_needed', 'identity_required'];

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers: extra, ...rest } = init; const asks = fillsPanel();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: 'include',
      ...rest,
      headers: headers(json !== undefined, extra),
      ...(json !== undefined ? { body: JSON.stringify(json), method: rest.method ?? 'POST' } : {}),
    });
  } catch (e) {
    lost(e); throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
  }
  reached();
  if (response.ok && !asks && !response.headers.get('x-unchanged')) announceChange(path, (rest.method ?? (json !== undefined ? 'POST' : 'GET')).toUpperCase());
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    // A page that asks for its own password or proof of identity (a secure email, a shared file, a document to sign) answers 401 too. That is not a lost staff sign-in.
    if (response.status === 401 && !OWN_401.includes(body?.code) && !path.startsWith('/api/auth') && !location.pathname.startsWith('/sign-in')) {
      window.dispatchEvent(new Event('supportsync:ended')); location.assign(signInUrl(body?.code === 'session_idle' || body?.code === 'session_expired' ? body.code : undefined));
    }
    // The agency requires two-step verification and this person has not set it up: send them to set it up.
    if (response.status === 403 && body?.code === 'two_step_required' && location.pathname !== '/settings/security') location.assign('/settings/security?required=1');
    if (response.status === 403 && body?.code === 'password_expired' && location.pathname !== '/settings/security') location.assign('/settings/security?expired=1');
    if (response.status === 403 && body?.code === 'outside_hours' && location.pathname !== '/access-hours') location.assign('/access-hours');
    // The screen locked: the request waits for the person and then goes again.
    if (response.status === 423 && body?.code === 'session_locked') { await whenUnlocked(); return api<T>(path, init); }
    if (response.status === 403 && body?.code === 'passkey_needed') { void fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).finally(() => location.assign(signInUrl('passkey'))); }
    // This sign-in was handed to someone who signs: nothing opens until the staff member unlocks it.
    if (response.status === 423 && body?.code === 'handed_over' && location.pathname !== '/sign/unlock') location.assign('/sign/unlock');
    // Something is being signed: the person confirms who they are, and the same request goes again.
    if (response.status === 403 && body?.code === 'identity_needed') { if (await confirmIdentity()) return api<T>(path, init); throw new ApiError(403, 'not_signed', 'Not signed.'); }
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'Something went wrong. Please try again.', body?.fields ?? [], body?.details ?? {});
  }
  return body as T;
}

/** Sends JSON and reads an answer that arrives as a stream of events. A refusal before the first event is an ordinary error. */
export async function apiStream<T>(path: string, json: unknown, onEvent: (event: T) => void, onOpen?: (headers: Headers) => void): Promise<void> {
  let response: Response;
  try { response = await fetch(`${API_URL}${path}`, { method: 'POST', credentials: 'include', headers: headers(true), body: JSON.stringify(json) }); } catch { throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.'); }
  if (!response.ok) { const body = await response.json().catch(() => null) as { code?: string; message?: string } | null; throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'Something went wrong. Please try again.'); }
  onOpen?.(response.headers);
  const reader = response.body?.getReader(); if (!reader) return;
  const decoder = new TextDecoder(); let rest = '';
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new ApiError(0, 'offline', 'The connection was lost. The assistant may still be working. Open the conversation again to see.'); });
    if (done) break;
    rest += decoder.decode(value, { stream: true }); const parts = rest.split('\n\n'); rest = parts.pop() ?? '';
    for (const part of parts) for (const line of part.split('\n')) if (line.startsWith('data:')) { try { onEvent(JSON.parse(line.slice(5)) as T); } catch { /* a line that is not an event */ } }
  }
}

/** Downloads a file produced by the server (exports) and saves it under the name the server gives. */
/** A file from the server, with its name. */
async function fetchFile(path: string, json?: unknown): Promise<Response> {
  const response = await fetch(`${API_URL}${path}`, { credentials: 'include', method: json === undefined ? 'GET' : 'POST', headers: headers(json !== undefined), ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (response.status === 423 && body?.code === 'session_locked') { await whenUnlocked(); return fetchFile(path, json); }
    // A file that names people is handed out after the person confirmed who they are, like a signature.
    if (response.status === 403 && body?.code === 'identity_needed') { if (await confirmIdentity()) return fetchFile(path, json); throw new ApiError(403, 'not_signed', 'Not downloaded.'); }
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'The download failed. Please try again.');
  }
  return response;
}
/** The bytes of a file, to show it on the page. */
export const fileBytes = async (path: string, json?: unknown): Promise<ArrayBuffer> => (await fetchFile(path, json)).arrayBuffer();

export async function download(path: string, json?: unknown): Promise<void> {
  const response = await fetchFile(path, json);
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'download';
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
