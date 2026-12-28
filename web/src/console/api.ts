// Data access for the platform console. Same server, but a 401 sends the person to sign in and back again,
// and no agency is ever named in the request (Operators do not belong to an agency).
import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { API_URL } from '../config';
import { ApiError, fileNameOf } from '../lib/api';

export { ApiError };

/** The written request of an agency that a change follows: kept for one agency or one go-live cell until the page is loaded again, asked anew for everything else. */
const references = new Map<string, string>(); const keyOf = (path: string) => /^\/api\/console\/(?:agencies|cells)\/[0-9a-f-]{36}/.exec(path)?.[0] ?? path;
let askFor: (() => Promise<string | null>) | null = null;
export const setReferenceAsker = (asker: typeof askFor): void => { askFor = asker; };
export async function capi<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: 'include', ...rest,
      headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(references.has(keyOf(path)) ? { 'x-request-reference': encodeURIComponent(references.get(keyOf(path))!) } : {}), ...headers },
      ...(json !== undefined ? { body: JSON.stringify(json), method: rest.method ?? 'POST' } : {}),
    });
  } catch {
    throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (body?.code === 'reference_needed' && askFor && !references.has(keyOf(path))) {
      const words = await askFor(); if (!words) throw new ApiError(0, 'cancelled', 'Nothing was changed.'); references.set(keyOf(path), words);
      // Kept while the password is asked for, so that the same change does not ask for it twice.
      let again = false; try { return await capi<T>(path, init); } catch (e) { again = e instanceof ApiError && e.code === 'confirm_identity'; throw e; } finally { if (!again && keyOf(path) === path) references.delete(path); }
    }
    if (response.status === 401 && path.startsWith('/api/console')) location.assign(`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`);
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'Something went wrong. Please try again.', body?.fields ?? []);
  }
  if (rest.method !== 'GET' && json !== undefined && keyOf(path) === path) references.delete(path);
  return body as T;
}

/** Saves a file the server produced (CSV, calendar file, printable page). */
export async function cdownload(path: string, json?: unknown, fallbackName = 'download'): Promise<void> {
  const response = await fetch(`${API_URL}${path}`, { credentials: 'include', method: json === undefined ? 'GET' : 'POST', headers: json !== undefined ? { 'Content-Type': 'application/json' } : {}, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'The download failed. Please try again.');
  }
  const name = fileNameOf(response.headers.get('content-disposition')) ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export const errorText = (error: unknown, fallback = 'Something went wrong. Please try again.') => (error instanceof ApiError ? error.message : fallback);

/** GET with caching. `useConsole<T>(['agencies'], '/api/console/agencies')`. */
export function useConsole<T>(key: unknown[], path: string, options: Partial<UseQueryOptions<T>> = {}) {
  return useQuery<T>({ queryKey: ['console', ...key], queryFn: () => capi<T>(path), ...options });
}

export interface OperatorMe { user: { id: string; name: string; email: string }; role: string; title: string | null; keys: string[]; scopeAgencyId: string | null; twoStep: { /** What this sign-in still lacks, in words. */ missing: string | null; off: boolean; passkeys: boolean }; /** What a real agency needs of this Operator before one is made. */ beforeReal: { papers: string | null; ownPapers: boolean; twoStep: string | null }; company: { id: string; slug: string } | null }

export interface ConsoleOption { value: string; label: string }
export interface Module { key: string; name: string; description: string; neverGated?: boolean; finishable?: boolean; scope: 'tenant' | 'cell' | 'seat' }
export interface Package { key: string; version: number; name: string; description: string | null; modules: string[]; active: boolean; created_at: string | null; created_by_name: string | null; agencies: number }
export interface ConsoleOptions { plans: ConsoleOption[]; programs: ConsoleOption[]; kinds: ConsoleOption[]; packages: Package[]; modules: Module[]; operators: Array<{ id: string; name: string }>; keys: Record<string, string> }
export const useOptions = () => useConsole<ConsoleOptions>(['options'], '/api/console/options', { staleTime: 60_000 });
/** `watch`: a page that waits for this Operator to set up a second step asks again by itself, so its warning goes when that is done (R-188). */
export const useOperator = (watch = false) => useConsole<OperatorMe>(['me'], '/api/console/me', { retry: false, staleTime: 60_000, refetchInterval: watch ? (q) => (q.state.data?.beforeReal.twoStep ? 3000 : false) : false });
