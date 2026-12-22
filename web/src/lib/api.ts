import { API_URL } from '../config';
import { activityHeader, signInUrl } from './activity';
import { announceChange } from './refresh';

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
  ) {
    super(message);
  }
}

function headers(json: boolean, extra?: HeadersInit): HeadersInit {
  const agencyId = activeAgency.get();
  return { ...(json ? { 'Content-Type': 'application/json' } : {}), ...(agencyId ? { 'x-agency-id': agencyId } : {}), ...activityHeader(), ...extra };
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers: extra, ...rest } = init;
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: 'include',
      ...rest,
      headers: headers(json !== undefined, extra),
      ...(json !== undefined ? { body: JSON.stringify(json), method: rest.method ?? 'POST' } : {}),
    });
  } catch {
    throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
  }
  if (response.ok) announceChange(path, (rest.method ?? (json !== undefined ? 'POST' : 'GET')).toUpperCase());
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/api/auth') && !location.pathname.startsWith('/sign-in')) {
      location.assign(signInUrl(body?.code === 'session_idle' || body?.code === 'session_expired' ? body.code : undefined));
    }
    // The agency requires two-step verification and this person has not set it up: send them to set it up.
    if (response.status === 403 && body?.code === 'two_step_required' && location.pathname !== '/settings/security') location.assign('/settings/security?required=1');
    if (response.status === 403 && body?.code === 'password_expired' && location.pathname !== '/settings/security') location.assign('/settings/security?expired=1');
    if (response.status === 403 && body?.code === 'outside_hours' && location.pathname !== '/access-hours') location.assign('/access-hours');
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'Something went wrong. Please try again.', body?.fields ?? []);
  }
  return body as T;
}

/** Downloads a file produced by the server (exports) and saves it under the name the server gives. */
export async function download(path: string, json?: unknown): Promise<void> {
  const response = await fetch(`${API_URL}${path}`, { credentials: 'include', method: json === undefined ? 'GET' : 'POST', headers: headers(json !== undefined), ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'The download failed. Please try again.');
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'download';
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
