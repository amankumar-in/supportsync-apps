import { handedBack, handedKind, whenLocked } from './handed';
import { API_URL } from '../config';
import { waitFor } from './waiting';
import { confirmIdentity } from './identity';
import { giveOpeningReason } from './opening-reason';
import { askToGoOn, type MedicationWarning } from './medication-warning';
import { hearSupport } from './support';
import { askWhatWasDone } from './what-was-done';
import { askToWait } from './paused';
import { askApproval } from './template-approval';
import { activityHeader, signInUrl } from './activity';
import { whenUnlocked } from './lock';
import { lost, nobody, reached } from './connection';
import { announceChange, changeSent, fillsPanel, REFUSED } from './refresh';
import { address, inSales, pageHere, SALES, SALES_PAGE, salesCompany } from './sales-home';
import { showAtOnce } from './at-once';
import { once, onlyAsks } from './once';
import { noteClosed } from './closed';
import { restrictedHeader } from './restricted';
import { keepTyped } from './typed';
import { hearSpanish } from './spanish';

/** Where to put in what a refused step still needs (api `needs`); shell/FixFirst offers it. */
export const FIX_EVENT = 'ss-fix';
export interface Fix { to: string; label: string; may?: string }

const AGENCY_KEY = 'supportsync.agencyId';
/** The agency a person works at, kept in this browser. In Sales it is our own workspace, kept in the tab: neither ever takes the place of the other. */
export const activeAgency = inSales ? salesCompany : {
  get: () => localStorage.getItem(AGENCY_KEY),
  set: (id: string) => { localStorage.setItem(AGENCY_KEY, id); },
  clear: () => { localStorage.removeItem(AGENCY_KEY); },
};

/** The record or page is not there. A stored file that is gone answers 404 too (`file_missing`), and that is no missing record: its page shows the server's sentence. */
export const isMissing = (error: unknown): boolean => error instanceof ApiError && error.status === 404 && error.code !== 'file_missing';
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields: Array<{ path: string; message: string }> = [],
    /** What the server adds to a refusal, such as who to call. */
    public readonly details: Record<string, unknown> = {},
    /** The number of a failure of the server, which support can look up. */
    public readonly reference?: string,
  ) {
    super(message);
    this.name = 'ApiError'; // A refusal by the server is an answer, not a broken screen (lib/crash.ts).
  }
}

function headers(json: boolean, extra?: HeadersInit): HeadersInit {
  const agencyId = activeAgency.get();
  return { ...(json ? { 'Content-Type': 'application/json' } : {}), ...(agencyId ? { 'x-agency-id': agencyId } : {}), ...activityHeader(), ...restrictedHeader(), ...(json ? { 'x-device-time': new Date().toISOString() } : {}), ...extra };
}

const OWN_401 = ['wrong_password', 'password_needed', 'identity_required'];

type Init = RequestInit & { json?: unknown };
export function api<T>(path: string, init: Init = {}): Promise<T> {
  const method = (init.method ?? (init.json !== undefined ? 'POST' : 'GET')).toUpperCase();
  if (method === 'GET' || init.keepalive || onlyAsks(path)) return send<T>(path, init);
  // A file, or work that can be canceled: a key of its own, so that it waits for a new version like every save. It is not shared with a second press.
  if (init.body !== undefined || init.signal) return send<T>(path, init, crypto.randomUUID());
  return once(`${method} ${path} ${activeAgency.get() ?? ''} ${JSON.stringify(init.headers ?? null)} ${JSON.stringify(init.json ?? null)}`, (key) => send<T>(path, init, key));
}

async function send<T>(path: string, init: Init, key?: string): Promise<T> {
  const { json, headers: extra, ...rest } = init; const asks = fillsPanel(); const takeBack = showAtOnce(path, (rest.method ?? '').toUpperCase(), json);
  let response: Response; const change = !asks && (rest.method ?? (json !== undefined ? 'POST' : 'GET')).toUpperCase() !== 'GET' && !onlyAsks(path); if (change) changeSent(1);
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: 'include',
      ...rest,
      headers: headers(json !== undefined, key ? { ...(extra as Record<string, string> | undefined), 'x-request-key': key } : extra),
      ...(json !== undefined ? { body: JSON.stringify(json), method: rest.method ?? 'POST' } : {}),
    });
  } catch (e) {
    takeBack(); lost(e); if (change) window.dispatchEvent(new Event(REFUSED)); throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
  } finally { if (change) changeSent(-1); }
  if (change && !response.ok) window.dispatchEvent(new Event(REFUSED));
  if (!nobody(response)) reached(); hearSpanish(response); hearSupport(response);
  if (response.ok && !asks && !response.headers.get('x-unchanged')) announceChange(path, (rest.method ?? (json !== undefined ? 'POST' : 'GET')).toUpperCase());
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    takeBack(); noteClosed(response.status, body);
    // A page that asks for its own password or proof of identity (a secure email, a shared file, a document to sign) answers 401 too. That is not a lost staff sign-in.
    // The accessibility statement is public: its question for a staff member's own reports must not send a visitor to the sign-in.
    if (response.status === 401 && !OWN_401.includes(body?.code) && !path.startsWith('/api/auth') && !location.pathname.startsWith('/sign-in') && !(path === '/api/accessibility' && location.pathname.startsWith('/accessibility'))) {
      window.dispatchEvent(new Event('supportsync:ended')); const to = signInUrl(body?.code === 'session_idle' || body?.code === 'session_expired' ? body.code : undefined); void keepTyped().finally(() => location.assign(to));
    }
    if (response.status === 403 && body?.code === 'password_expired' && pageHere() !== '/settings/security') location.assign(address('/settings/security?expired=1'));
    if (response.status === 403 && body?.code === 'outside_hours' && location.pathname !== '/access-hours') location.assign('/access-hours');
    // The screen locked: the request waits for the person and then goes again.
    if (response.status === 423 && body?.code === 'session_locked') { await whenUnlocked(); return send<T>(path, init, key); }
    // This browser still had our own sales open from before it stood in the console, and the console asks for more than this sign-in. The agency app forgets it; asking here would lead back to this page without end.
    if (response.status === 403 && body?.code === 'console_step' && !inSales) { activeAgency.clear(); const to = location.pathname + location.search; if (SALES_PAGE.test(location.pathname)) location.assign(`/sign-in/confirm?next=${encodeURIComponent(SALES + to)}`); else location.reload(); }
    // This place asks for more than the sign-in so far, such as the person's passkey: asked on a page of its own, which then comes back here (pages/SignInConfirmPage.tsx).
    if (response.status === 403 && ['passkey_needed', 'two_step_required', 'sso_confirm', ...(inSales ? ['console_step'] : [])].includes(body?.code) && !location.pathname.startsWith('/sign-in') && pageHere() !== '/settings/security') location.assign(`/sign-in/confirm?next=${encodeURIComponent(location.pathname + location.search)}`);
    const wrongWay = response.status === 403 ? { sso_needed: 'sso', sso_elsewhere: 'agency' }[String(body?.code)] : undefined;
    if (wrongWay) { void fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).finally(() => location.assign(signInUrl(wrongWay))); }
    // This sign-in was handed to someone who signs: nothing opens until the staff member unlocks it.
    // A member who goes back in the browser comes to their form again, never to a page of staff (lib/handed.ts).
    if (response.status === 423 && body?.code === 'handed_over') { const to = whenLocked(location.pathname); if (to) location.replace(to); }
    // The handed page is gone (its link ended): staff are no longer led back to it.
    if ((response.status === 404 || response.status === 410) && path.startsWith('/api/public/') && handedKind(location.pathname)) handedBack();
    // Something is being signed: the person confirms who they are, and the same request goes again.
    if (response.status === 403 && body?.code === 'identity_needed') { if (await confirmIdentity((body.fields as Array<{ path: string }> | undefined)?.some((f) => f.path === 'meaning'))) return send<T>(path, init, key); throw new ApiError(403, 'not_signed', 'Not signed.'); }
    // A restricted record says why it is opened first.
    if (response.status === 428 && body?.code === 'opening_reason' && await giveOpeningReason(body.details)) return send<T>(path, init, key);
    // The chart speaks against a medication: the person says why they go on, and the same request goes again with that reason.
    if (response.status === 409 && (body?.code === 'medication_warning' || body?.code === 'already_on_file')) {
      const reason = await askToGoOn(body.details.warnings as MedicationWarning[]);
      if (reason) return send<T>(path, { ...init, headers: { ...(extra as Record<string, string> | undefined), 'x-medication-reason': encodeURIComponent(reason) } }, key);
      throw new ApiError(409, 'not_saved', 'Not saved.');
    }
    // The task of a possible crisis closes with a word on what was done.
    if (response.status === 428 && body?.code === 'what_was_done') { const words = await askWhatWasDone(); if (words) return send<T>(path, { ...init, json: { ...(json as object), outcome: words } }, key && `${key}:done`); throw new ApiError(428, 'not_closed', 'Still open. Write down what was done to close it.'); }
    // The template is not approved for real members: it can be approved here, and the same request goes again.
    if (response.status === 409 && body?.code === 'template_not_approved' && body.details?.template_id && await askApproval(body.details)) return send<T>(path, init, key);
    // SupportSync has the service off: the send may wait until it is back.
    if (response.status === 503 && body?.code === 'switched_off' && body.details?.waits && await askToWait(body.message)) {
      const held = await send<{ service: string }>('/api/actions/wait_to_send', { json: { action: body.details.waits, input: json } }); throw new ApiError(503, 'waiting', `Waiting. It will be sent when ${held.service} is back on.`);
    }
    if (body === null && [502, 503, 504].includes(response.status)) throw new ApiError(response.status, 'unavailable', 'SupportSync is not available right now. Try again in a few minutes.');
    if (body?.details?.fix) window.dispatchEvent(new CustomEvent(FIX_EVENT, { detail: { fix: body.details.fix } }));
    throw new ApiError(response.status, body?.code ?? 'error', `${body?.message ?? 'Something went wrong. Please try again.'}${body?.reference ? ` Error number: ${body.reference}.` : ''}`, body?.fields ?? [], body?.details ?? {}, body?.reference);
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
    const { done, value } = await reader.read().catch(() => { throw new ApiError(0, 'offline', 'Connection lost. The assistant may still be working. Reopen the conversation to check.'); });
    if (done) break;
    rest += decoder.decode(value, { stream: true }); const parts = rest.split('\n\n'); rest = parts.pop() ?? '';
    for (const part of parts) for (const line of part.split('\n')) if (line.startsWith('data:')) { try { onEvent(JSON.parse(line.slice(5)) as T); } catch { /* a line that is not an event */ } }
  }
}

/** Opens a PDF of the server in the browser's own print window, without leaving the page. */
export async function printFile(path: string, json: unknown): Promise<void> {
  const url = URL.createObjectURL(await fileOf(path, json).then((f) => f.blob)); const frame = document.createElement('iframe'); frame.className = 'ss-print-frame'; frame.title = 'Print'; frame.src = url;
  frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); window.setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 120_000); }; document.body.append(frame);
}
/** Downloads a file produced by the server (exports) and saves it under the name the server gives. */
export async function download(path: string, json?: unknown): Promise<void> {
  const { blob, name } = await fileOf(path, json); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
}
/** The bytes of a file, to show it on the page. */
export const fileBytes = async (path: string, json?: unknown): Promise<ArrayBuffer> => (await fileOf(path, json)).blob.arrayBuffer();
/** A file from the server, with its name. */
async function fileOf(path: string, json?: unknown): Promise<{ blob: Blob; name: string }> {
  const way = new AbortController(); const over = waitFor(() => way.abort());
  try { return await fetchFile(path, json, way.signal); }
  catch (e) { if (way.signal.aborted) throw new ApiError(0, 'canceled', 'Canceled. No file was downloaded.'); throw e instanceof ApiError ? e : new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.'); } finally { over(); }
}
/** The name a download came with. The full name (`filename*`, any letters) goes before the plain stand-in. */
export function fileNameOf(header: string | null): string | null {
  const full = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '')?.[1];
  if (full) { try { return decodeURIComponent(full); } catch { /* a broken name falls back to the plain one */ } }
  return /filename="([^"]+)"/.exec(header ?? '')?.[1] ?? null;
}
async function fetchFile(path: string, json: unknown, signal: AbortSignal): Promise<{ blob: Blob; name: string }> {
  const response = await fetch(`${API_URL}${path}`, { signal, credentials: 'include', method: json === undefined ? 'GET' : 'POST', headers: headers(json !== undefined), ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (response.status === 423 && body?.code === 'session_locked') { await whenUnlocked(); return fetchFile(path, json, signal); }
    // A file that names people is handed out after the person confirmed who they are, like a signature.
    if (response.status === 403 && body?.code === 'identity_needed') { if (await confirmIdentity()) return fetchFile(path, json, signal); throw new ApiError(403, 'not_signed', 'Not downloaded.'); }
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'The download failed. Please try again.');
  }
  const name = fileNameOf(response.headers.get('content-disposition')) ?? 'download';
  return { blob: await response.blob(), name };
}
