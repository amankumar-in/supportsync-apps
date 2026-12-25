// On a phone a list loads the rest while it scrolls (the lists of Gmail), and there are no page buttons. How far it got is kept for
// this entry of the history, so that the way back finds the same rows. The shared table shows the count, the end and a failed load (DataTable).
import { useState } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { useSize } from '../ui/size';

/** The most one question to the server answers. */
const MOST = 500;
const far = new Map<string, { asked: string; n: number }>();

export function useFar(name: string, base: number, asked: unknown) {
  const how = useNavigationType(); const { pathname } = useLocation(); const now = JSON.stringify(asked) ?? '';
  const place = `${(window.history.state as { idx?: number } | null)?.idx ?? 0} ${pathname} ${name}`;
  const [grown, setGrown] = useState(() => (how === 'POP' ? far.get(place) : undefined) ?? { asked: now, n: base });
  // Another search, filter, sort or view begins at the top again.
  const n = grown.asked === now ? grown.n : base;
  return { n, next: () => { const to = { asked: now, n: n + base }; far.set(place, to); setGrown(to); } };
}

/** For a list whose rows come from the server: ask for `page` and `size`, and hand what came back to `hold`. */
export function useMore(name: string, page: number, pageSize: number, asked: unknown) {
  const phone = useSize() === 'phone'; const { n, next } = useFar(name, pageSize, asked);
  const [kept, setKept] = useState<{ records: unknown[]; total: number } | null>(null);
  const size = phone ? Math.min(n, MOST) : pageSize;
  return {
    phone, page: phone ? 1 : page, size,
    /** What stands in the list: when loading the rest failed, what was already there stays. */
    hold<T>(data: { records: T[]; total: number } | undefined, error: unknown) {
      if (data && data.records !== kept?.records) setKept(data);
      const failed = phone && Boolean(error) && size > pageSize && Boolean(kept);
      const shown = (data ?? (failed ? kept : null)) as { records: T[]; total: number } | null;
      return { records: shown?.records ?? [], total: shown?.total ?? 0, failed };
    },
    pager: (failed: boolean, retry: () => void) => (phone ? { next: size < MOST ? next : undefined, failed, retry } : undefined),
  };
}
