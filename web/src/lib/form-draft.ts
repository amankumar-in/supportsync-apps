// Keeps what a person is typing in a form: 3 seconds after they stop, when the screen locks and when the page closes. Without a connection it waits and goes as soon as there is one.
// Until then it stands locked on this device (device-drafts.ts), so that it outlives a crash. The next time the same form opens, it is offered back (api/src/platform/form-drafts.ts). Precedent: drafts of Gmail.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { onReturn } from './connection';
import { clearOld, dropHere, keepHere, readHere } from './device-drafts';
import { beforeLock } from './lock';

export interface FormDraft { values: Record<string, unknown>; at: string }
const PAUSE = 3000;
/** Never kept: a number that names a person for life. It is typed again. */
const NEVER = /ssn|social_security/;
/** Nor on a device: how to reach a person or where they are. */
const NEVER_HERE = /address|street|city|zip|postal|phone|mobile|fax|email|location|link|url/;

/** `here`: this person at this agency, when the form may wait on the device; null when its record is closed to others. */
export function useFormDraft(place: string | null, open: boolean, here: string | null) {
  const client = useQueryClient(); const path = `/api/form-drafts/${encodeURIComponent(place ?? '')}`; const key = ['form-draft', place];
  const found = useQuery({ queryKey: key, enabled: open && Boolean(place), staleTime: 0, gcTime: 0, retry: false, queryFn: async () => {
    const [there, mine] = await Promise.all([api<{ draft: FormDraft | null }>(path).then((r) => r.draft).catch((e: unknown) => { if (e instanceof ApiError && e.status >= 400 && e.status < 500) return null; throw e; }), here ? readHere(`${here}:${place}`) : null]);
    return mine && (!there || mine.at > there.at) ? { ...mine, values: { ...there?.values, ...mine.values } } : there;
  } });
  const waiting = useRef<string | null>(null); const timer = useRef<number | undefined>(undefined); const [kept, setKept] = useState(false);
  const onDevice = useCallback(async (text: string) => { if (here) await keepHere(`${here}:${place}`, Object.fromEntries(Object.entries(JSON.parse(text) as Record<string, unknown>).filter(([k]) => !NEVER_HERE.test(k)))); }, [here, place]);
  const flush = useCallback(async (leaving = false) => {
    window.clearTimeout(timer.current); const text = waiting.current; if (!place || text === null) return; waiting.current = null; if (!navigator.onLine) await onDevice(text);
    try { await api(path, { method: 'PUT', hold: !here, json: { values: JSON.parse(text) as Record<string, unknown> }, ...(leaving && text.length < 60_000 ? { keepalive: true } : {}) }); setKept(true); if (here) void dropHere(`${here}:${place}`); }
    // Typed again since then: that is newer. Otherwise this one waits for the connection.
    catch (e) { if (waiting.current !== null || !(e instanceof ApiError) || e.status !== 0) return; waiting.current = text;
      await onDevice(text);
    }
  }, [path, place, here, onDevice]);
  useEffect(() => { void clearOld(); }, []);
  useEffect(() => {
    if (!open || !place) return undefined; const go = () => void flush(); const leave = () => void flush(true);
    const back = onReturn(go); window.addEventListener('pagehide', leave); const unlock = beforeLock(() => flush());
    return () => { back(); window.removeEventListener('pagehide', leave); unlock(); void flush(); };
  }, [open, place, flush]);
  const keep = (values: Record<string, unknown>) => {
    if (!place) return; waiting.current = JSON.stringify(Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== undefined && !NEVER.test(k)))); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), PAUSE);
  };
  const drop = () => { window.clearTimeout(timer.current); waiting.current = null; client.setQueryData(key, null); if (here && place) void dropHere(`${here}:${place}`); if (place && (kept || found.data)) { setKept(false); void api(path, { method: 'DELETE' }).catch(() => undefined); } };
  return { found: found.data ?? null, keep, drop, flush, kept };
}
