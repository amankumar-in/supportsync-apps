// Keeps what a person is typing in a form: 3 seconds after they stop, when the screen locks and when the page closes. Without a connection it waits and goes as soon as there is one.
// The next time the same form opens, it is offered back (api/src/platform/form-drafts.ts). Precedent: drafts of Gmail.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { beforeLock } from './lock';

export interface FormDraft { values: Record<string, unknown>; at: string }
const PAUSE = 3000;
/** Never kept: a number that names a person for life. It is typed again. */
const NEVER = /ssn|social_security/;

export function useFormDraft(place: string | null, open: boolean) {
  const client = useQueryClient(); const path = `/api/form-drafts/${encodeURIComponent(place ?? '')}`; const key = ['form-draft', place];
  const found = useQuery({ queryKey: key, enabled: open && Boolean(place), staleTime: 0, gcTime: 0, retry: false, queryFn: () => api<{ draft: FormDraft | null }>(path).then((r) => r.draft).catch((e: unknown) => { if (e instanceof ApiError && e.status >= 400 && e.status < 500) return null; throw e; }) });
  const waiting = useRef<string | null>(null); const timer = useRef<number | undefined>(undefined); const [kept, setKept] = useState(false);
  const flush = useCallback(async (leaving = false) => {
    window.clearTimeout(timer.current); const text = waiting.current; if (!place || text === null) return; waiting.current = null;
    try { await api(path, { method: 'PUT', json: { values: JSON.parse(text) as Record<string, unknown> }, ...(leaving && text.length < 60_000 ? { keepalive: true } : {}) }); setKept(true); }
    // Typed again since then: that is newer. Otherwise this one waits for the connection.
    catch (e) { if (waiting.current === null && e instanceof ApiError && e.status === 0) waiting.current = text; }
  }, [path, place]);
  useEffect(() => {
    if (!open || !place) return undefined; const go = () => void flush(); const leave = () => void flush(true);
    window.addEventListener('online', go); window.addEventListener('pagehide', leave); const unlock = beforeLock(() => flush());
    return () => { window.removeEventListener('online', go); window.removeEventListener('pagehide', leave); unlock(); void flush(); };
  }, [open, place, flush]);
  const keep = (values: Record<string, unknown>) => {
    if (!place) return; waiting.current = JSON.stringify(Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== undefined && !NEVER.test(k)))); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), PAUSE);
  };
  const drop = () => { window.clearTimeout(timer.current); waiting.current = null; client.setQueryData(key, null); if (place && (kept || found.data)) { setKept(false); void api(path, { method: 'DELETE' }).catch(() => undefined); } };
  return { found: found.data ?? null, keep, drop, flush, kept };
}
