// Types and calls shared by the document screens.
import { restrictedHeader } from '../../lib/restricted';
import { API_URL } from '../../config';
import { activeAgency, api, ApiError } from '../../lib/api';
import { confirmIdentity } from '../../lib/identity';
import { nobody, serverBack } from '../../lib/connection';

export interface DocumentRow {
  id: string; number: string; name: string; folder_id: string | null; folder_path?: string | null; category: string | null; description: string | null; tags: string[] | null; sensitive: boolean | null;
  sensitive_tags?: string[] | null; document_date: string | null; expires_on: string | null; member_id: string | null; member_name?: string | null; starred: boolean | null; kind: string; mime: string; extension: string | null; size: number; sha256: string;
  version: number; /** The plan's edition, on the final copy of a plan form. */ edition?: string | null; /** On the copy of an outgoing referral: what help it asks for and who gets it. */ referral?: { service: string | null; to: string | null } | null; /** On the copy of a note: its kind and when it began. */ note?: { type: string | null; at: string | null } | null; pages: number | null; signers?: string | null; locked_by?: string | null; mismatch?: boolean | null; locked: boolean | null; lock_reason: string | null; source: string | null; signature_status: string | null; superseded_by_id: string | null; owner_id: string | null;
  created_at: string; created_by: string | null; updated_at: string; deleted_at: string | null; error_at?: string | null; error_object?: string | null; error_record_id?: string | null; snippet?: string | null; link_count?: number; custom?: Record<string, unknown>;
}
export type Level = 'uploader' | 'previewer' | 'viewer' | 'commenter' | 'viewer_uploader' | 'editor' | 'manager';
export interface Folder { id: string; name: string; parent_id: string | null; description: string | null; color: string | null; restricted: boolean | null; starred: boolean | null; shared: boolean; level: Level | null; /** May add files, also without seeing what is in it. */ adds: boolean; count: number }
export interface DocumentSettings { signing_expiry_days: number; reminder_days: number; expiry_notice_days: number[]; storage_limit_gb: number }
export interface Overview {
  folders: Folder[]; roles: Array<{ id: string; name: string }>; teams: Array<{ id: string; name: string }>; tag_colors: Array<{ tag: string; color: string }>; unfiled: number | null;
  library: { public_links: boolean; upload_links: boolean; guest_links: boolean; share_domains: string[]; trash_days: number; blocked_types: string[]; storage_warn_percent: number }; tags: Array<{ tag: string; count: number }>;
  usage: { bytes: number; files: number; documents: number; trashed: number; versions: number; limitBytes: number | null; byCategory: Array<{ category: string | null; bytes: number; documents: number }> };
  limits: { maxBytes: number; maxFiles: number; types: string[]; scanner: { connected: boolean; label: string }; pdfText: boolean };
  settings: DocumentSettings; fax: { connected: boolean; label: string; detail: string };
}
export interface ListResult { documents: DocumentRow[]; total: number; totalSize: number; page: number; pageSize: number }
export interface ChecklistItem { id: string; label: string; category: string; program: string | null; service?: string | null; state: 'present' | 'missing' | 'expired' | 'expiring'; help: string | null; document: { id: string; name: string; expires_on: string | null } | null }
export interface VersionRow { id: string; version: number; sha256: string; size: number; mime: string; name: string; note: string | null; restored_from: number | null; created_by: string | null; created_by_name: string | null; created_at: string }
export interface EarlierCopy { id: string; number: string; name: string; created_at: string }
export interface DocumentDetail {
  document: DocumentRow; versions: VersionRow[]; /** Copies this one took the place of, such as the unsigned original, and the copy that took its place. */ earlier: EarlierCopy[]; newer: EarlierCopy | null; links: Array<{ object: string; record_id: string; label: string; name: string }>;
  requests: Array<{ id: string; number: string; title: string; status: string; progress: string | null; sent_at: string | null; completed_at: string | null; signed_document_id: string | null }>;
  sends: Array<{ id: string; number: string; destination: string; route: string; status: string; sent_at: string; sent_by: string | null; ack_reference: string | null; proof_document_id: string | null; document_version: number }>;
  drafts: Array<{ id: string; version: number; status: string; template_id: string }>;
  /** Set on the final copy of a plan form. */
  planForm?: { id: string; edition: string | null; version: number; status: string; by_hand: boolean } | null;
  lock: { kind: 'lock' | 'checkout'; user_id: string; until: string | null; note: string | null; name: string | null } | null; level: Level;
}
export interface UploadResult { name: string; status: 'uploaded' | 'new_version' | 'duplicate' | 'skipped' | 'failed'; message?: string; document?: DocumentRow; existing?: { id: string; name: string; version: number } }
export interface ActivityRow { id: number; at: string; user_name: string | null; action: string; summary: string | null; reason: string | null; ip: string | null }

export const errorText = (error: unknown, fallback = 'Something went wrong. Try again.') => (error instanceof ApiError || error instanceof Error ? error.message : fallback);

export function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes ?? 0);
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} ${units[unit]}`;
}

const authHeaders = (): Record<string, string> => { const id = activeAgency.get(); return { ...(id ? { 'x-agency-id': id } : {}), ...restrictedHeader() }; };

/** Fetches file bytes through the signed-in session (every open is recorded by the server). */
export async function fetchBytes(path: string, init: RequestInit = {}): Promise<{ data: ArrayBuffer; type: string; name: string; /** To be read on the screen only. */ previewOnly: boolean }> {
  let response: Response;
  try { response = await fetch(`${API_URL}${path}`, { credentials: 'include', ...init, headers: { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) } }); }
  catch { throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.'); }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    // A sensitive document asks who is there when nobody proved it in the last 15 minutes.
    if (response.status === 403 && body?.code === 'identity_needed') { if (await confirmIdentity()) return fetchBytes(path, init); throw new ApiError(403, 'not_signed', 'Not opened.'); }
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'Document could not be opened.');
  }
  const header = response.headers.get('content-disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(header)?.[1];
  const name = encoded ? decodeURIComponent(encoded) : /filename="([^"]+)"/.exec(header)?.[1] ?? 'download';
  return { data: await response.arrayBuffer(), type: response.headers.get('content-type') ?? 'application/octet-stream', name, previewOnly: response.headers.get('x-document-access') === 'preview' };
}

export function saveBytes(data: ArrayBuffer, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Opens the browser's print dialog for a PDF on file. The server records it as a print. */
export async function printDocument(id: string, reason = 'Printing a document for signature'): Promise<void> {
  const file = await fetchBytes(contentPath(id, { print: true, reason }));
  printBytes(file.data, file.type);
}
/** Opens the print dialog of the browser for a file that is already here. */
export function printBytes(data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const frame = document.createElement('iframe');
  frame.className = 'dx-print-frame'; frame.src = url;
  frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60_000); };
  document.body.appendChild(frame);
}

export const contentPath = (id: string, options: { version?: number; download?: boolean; neutral?: boolean; reason?: string; print?: boolean } = {}) => {
  const params = new URLSearchParams();
  if (options.version) params.set('version', String(options.version));
  if (options.download) params.set('download', '1');
  if (options.neutral) params.set('neutral', '1');
  if (options.print) params.set('print', '1');
  if (options.reason) params.set('reason', options.reason);
  const query = params.toString();
  return `/api/documents/${id}/content${query ? `?${query}` : ''}`;
};

export async function downloadDocument(id: string, options: { version?: number; neutral?: boolean; reason?: string } = {}): Promise<void> {
  const file = await fetchBytes(contentPath(id, { ...options, download: true }));
  saveBytes(file.data, file.type, file.name);
}

export async function downloadZip(ids: string[], reason?: string): Promise<void> {
  const file = await fetchBytes('/api/documents/zip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, reason }) });
  saveBytes(file.data, file.type, file.name);
}

export interface UploadFields { folder_id?: string | null; object?: string; record_id?: string; category?: string | null; description?: string; tags?: string[]; sensitive?: boolean; expires_on?: string | null; on_duplicate?: 'ask' | 'keep_both' | 'new_version' | 'skip'; note?: string; /** What the file is: proof that something was sent or decided. */ kind?: 'evidence' }

/** Uploads of this window that did not finish, so that choosing the same file again goes on where it stopped. */
const unfinished = new Map<string, string>();
const interrupted = () => new ApiError(0, 'offline', 'The upload was interrupted. Check your connection and try again.');

/** Sends a file in parts. A dropped network or a pause loses at most one part: the server says how far it got. */
export async function sendInParts(item: { file: File; upload?: string }, fields: Record<string, string>, signal: AbortSignal, started: (id: string) => void, progress: (percent: number) => void): Promise<string> {
  const key = JSON.stringify([item.file.name, item.file.size, item.file.lastModified, fields]);
  const before = item.upload ?? unfinished.get(key);
  // Taken out while in use: the same file chosen twice at once is sent twice, not into one upload.
  unfinished.delete(key);
  let state: { id: string; received: number; part: number } | null = null;
  // An upload of an earlier try may be gone by now: the server keeps one for a day.
  if (before) state = await api<{ id: string; received: number; part: number }>(`/api/documents/uploads/${before}`, { signal }).catch((error: unknown) => { if (error instanceof ApiError && error.status === 404) return null; throw error; });
  state ??= await api<{ id: string; received: number; part: number }>('/api/documents/uploads', { json: { name: item.file.name, size: item.file.size, fields }, signal });
  started(state.id);
  let at = state.received; let tries = 0;
  while (at < item.file.size) {
    try {
      const response = await fetch(`${API_URL}/api/documents/uploads/${state.id}?offset=${at}`, { method: 'PUT', credentials: 'include', signal, headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream' }, body: item.file.slice(at, at + state.part) });
      if (nobody(response)) throw new Error('No server answered'); // It is being replaced: the same part goes again.
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'The upload failed. Please try again.');
      at = body.received; tries = 0;
      progress(Math.round((at / item.file.size) * 100));
    } catch (error) {
      if (signal.aborted || error instanceof ApiError) throw error;
      if (++tries > 5) { unfinished.set(key, state.id); throw interrupted(); }
      await new Promise((r) => setTimeout(r, tries * 2000));
    }
  }
  return state.id;
}

/** Sends a file in parts for another part of the app (chat, data import, migration), which then takes it by its number. */
export const handOver = (file: File, signal: AbortSignal = new AbortController().signal, onProgress: (percent: number) => void = () => undefined): Promise<string> =>
  sendInParts({ file }, { purpose: 'transfer', mime: file.type }, signal, () => undefined, onProgress);

/** Uploads one file with progress. Returns a handle that can cancel it. */
export function uploadFile(path: string, file: File, fields: UploadFields | Record<string, string>, onProgress: (percent: number) => void): { done: Promise<{ results?: UploadResult[] } & Record<string, unknown>>; cancel: () => void } {
  // A file for the documents goes in parts, so that a lost connection does not mean sending it again from the start.
  if (path === '/api/documents/upload') return inParts(file, fields, onProgress);
  if (/^\/api\/migrations\/[^/]+\/files(\?|$)/.test(path)) return taken(path, file, onProgress);
  let xhr = new XMLHttpRequest(); let stopped = false; const key = crypto.randomUUID();
  const form = new FormData();
  // Text fields go first so the server knows where the file belongs before it arrives.
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') continue;
    form.append(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  form.append('file', file, file.name);
  type Done = { results?: UploadResult[] } & Record<string, unknown>;
  // Nobody answered because a new version starts: the same file, with its key, goes again when it runs.
  const again = async (tries: number, error: ApiError): Promise<Done> => { if (tries < 5 && !stopped && await serverBack() && !stopped) { xhr = new XMLHttpRequest(); return send(tries + 1); } throw error; };
  const send = (tries: number): Promise<Done> => new Promise((resolve, reject) => {
    xhr.open('POST', `${API_URL}${path}`);
    xhr.withCredentials = true;
    for (const [name, value] of Object.entries({ ...authHeaders(), 'x-request-key': key })) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100)); };
    xhr.onerror = () => { again(tries, interrupted()).then(resolve, reject); };
    xhr.onabort = () => reject(new ApiError(0, 'cancelled', 'Upload canceled.'));
    xhr.onload = () => {
      let body: Record<string, unknown> | null = null;
      try { body = JSON.parse(xhr.responseText) as Record<string, unknown>; } catch { body = null; }
      if (xhr.status >= 200 && xhr.status < 300 && body) resolve(body);
      else if ([502, 503, 504].includes(xhr.status) && !body) again(tries, interrupted()).then(resolve, reject);
      else reject(new ApiError(xhr.status, String(body?.code ?? 'error'), String(body?.message ?? (xhr.status === 413 ? 'This file is too large.' : 'The upload failed. Please try again.'))));
    };
    xhr.send(form);
  });
  return { done: send(0), cancel: () => { stopped = true; xhr.abort(); } };
}

function taken(path: string, file: File, onProgress: (percent: number) => void) {
  const stop = new AbortController();
  const done = handOver(file, stop.signal, onProgress)
    .then((upload_id) => api<{ results?: UploadResult[] } & Record<string, unknown>>(path, { json: { upload_id }, signal: stop.signal }))
    .catch((error: unknown) => { throw stop.signal.aborted ? new ApiError(0, 'cancelled', 'Upload canceled.') : error; });
  return { done, cancel: () => stop.abort() };
}

function inParts(file: File, fields: UploadFields | Record<string, string>, onProgress: (percent: number) => void) {
  const stop = new AbortController();
  const sent = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]));
  const done = sendInParts({ file }, sent, stop.signal, () => undefined, onProgress)
    .then((id) => api<{ results: UploadResult[] } & Record<string, unknown>>(`/api/documents/uploads/${id}/finish`, { json: { on_duplicate: sent.on_duplicate, ...(sent.unfiled === 'true' ? { unfiled: true } : {}) }, signal: stop.signal }))
    .catch((error: unknown) => { throw stop.signal.aborted ? new ApiError(0, 'cancelled', 'Upload canceled.') : error; });
  return { done, cancel: () => stop.abort() };
}

export const getOverview = () => api<Overview>('/api/documents/overview');
export const getDetail = (id: string) => api<DocumentDetail>(`/api/documents/${id}`);
export const patchDocument = (id: string, values: Record<string, unknown>) => api<DocumentRow>(`/api/documents/${id}`, { method: 'PATCH', json: values });
export const bulkDocuments = (body: Record<string, unknown>) => api<{ results: Array<{ id: string; ok: boolean; message?: string }> }>('/api/documents/bulk', { json: body });

/** What kind of preview a file gets. */
export function previewKind(doc: Pick<DocumentRow, 'mime'>): 'pdf' | 'image' | 'text' | 'audio' | 'video' | 'none' {
  if (!doc.mime) return 'none'; // A record of a document whose file was never added.
  if (doc.mime === 'application/pdf') return 'pdf';
  if (['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'].includes(doc.mime)) return 'image';
  if (doc.mime.startsWith('text/')) return 'text';
  if (doc.mime.startsWith('audio/')) return 'audio';
  if (doc.mime.startsWith('video/')) return 'video';
  return 'none';
}

/** A named server action (platform/actions.ts). */
export const act = <T = unknown>(name: string, input: Record<string, unknown> = {}) => api<T>(`/api/actions/${name}`, { json: input });
/** Files the server turns into readable text and tables for the preview. */
export const isOffice = (doc: Pick<DocumentRow, 'mime'>) => Boolean(doc.mime) && (doc.mime.includes('wordprocessingml') || doc.mime.includes('spreadsheetml') || doc.mime === 'text/csv');
