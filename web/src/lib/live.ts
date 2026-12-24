// The page stays true by itself: every few seconds it asks whether the open record or a list on it changed, and how many notifications wait.
// Who else has the record open comes with the answer. Nothing is asked while the page is out of sight or locked, and none of it counts as using the app.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { api } from './api';
import { isLocked } from './lock';
import { useMeta } from './meta';
import { announceChanged } from './refresh';
import type { ServiceNotice } from '../shell/Service';
import { recordPath } from '../platform/FieldValue';

const EVERY = 10_000;
interface Answer { service: ServiceNotice; unread: number; record: string | null; viewers: Viewer[]; lists: Record<string, string | null> }
export interface Viewer { id: string; name: string; editing: boolean }
const store = <T,>(first: T) => { let now = first; const told = new Set<() => void>(); return { get: () => now, set: (next: T) => { if (JSON.stringify(next) === JSON.stringify(now)) return; now = next; told.forEach((f) => f()); }, on: (f: () => void) => { told.add(f); return () => { told.delete(f); }; } }; };
const viewers = store<Viewer[]>([]); const unread = store<number | null>(null); const service = store<ServiceNotice | undefined>(undefined);
export const useViewers = () => useSyncExternalStore(viewers.on, viewers.get); export const useServiceNotice = () => useSyncExternalStore(service.on, service.get); export const useUnread = () => useSyncExternalStore(unread.on, unread.get);

const ID = '[0-9a-f]{8}-[0-9a-f-]{27}';
/** Asks for the whole app; mounted once in the shell. */
export function useLive(): void {
  const { pathname } = useLocation(); const { meta } = useMeta(); const client = useQueryClient(); const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const open = useMemo(() => {
    const m = new RegExp(`^(.*)/(${ID})$`).exec(pathname); if (!m) return null;
    const object = /^\/o\/([a-z_]+)$/.exec(m[1]!)?.[1] ?? meta.objects.find((o) => o.route === m[1] && recordPath(o.key, m[2]!) === pathname)?.key; return object ? `${object}:${m[2]}` : null;
  }, [pathname, meta.objects]);
  useEffect(() => { const seen = () => setVisible(document.visibilityState === 'visible'); document.addEventListener('visibilitychange', seen); return () => document.removeEventListener('visibilitychange', seen); }, []);
  useEffect(() => {
    if (!visible) return undefined; let over = false; let record: string | null | undefined; const lists = new Map<string, string | null>(); viewers.set([]);
    const ask = async () => {
      if (isLocked()) return;
      // The lists on screen are the ones somebody looks at now, not every list this tab has loaded before.
      const shown = [...new Set(client.getQueryCache().getAll().filter((q) => q.isActive() && q.queryKey[0] === 'records').map((q) => String(q.queryKey[1])))].slice(0, 5); const editing = Boolean(document.querySelector('.ss-form-drawer.ant-drawer-open, .at-note'));
      const at = new URLSearchParams({ ...(open ? { record: open } : {}), ...(editing ? { editing: '1' } : {}), ...(shown.length ? { lists: shown.join(',') } : {}) });
      const said = await api<Answer>(`/api/live?${at}`).catch(() => null); if (!said || over) return;
      viewers.set(said.viewers); service.set(said.service); if (unread.get() !== null && said.unread !== unread.get()) void client.invalidateQueries({ queryKey: ['notifications'] }); unread.set(said.unread);
      let changed = record !== undefined && said.record !== record; record = said.record;
      for (const [key, time] of Object.entries(said.lists)) { if (lists.has(key) && lists.get(key) !== time) changed = true; lists.set(key, time); }
      if (changed) announceChanged();
    };
    void ask(); const timer = window.setInterval(() => void ask(), EVERY); return () => { over = true; window.clearInterval(timer); };
  }, [visible, open, client]);
}
