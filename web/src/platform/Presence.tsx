// The mark on a person's picture while they are out of office or not to be disturbed, as Slack and Asana show it.
// It says only that, never why. One question for the whole page, asked again every minute.
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api } from '../lib/api';
import '../styles/presence.css';

export function usePresence(userId: string | null | undefined): 'Out of office' | 'Do not disturb' | null {
  const { data } = useQuery({ queryKey: ['presence'], queryFn: () => api<{ out: string[]; quiet: string[] }>('/api/messaging/presence'), staleTime: 60_000, refetchInterval: 60_000 });
  if (!userId || !data) return null;
  return data.out.includes(userId) ? 'Out of office' : data.quiet.includes(userId) ? 'Do not disturb' : null;
}

/** Wraps a picture of a person. With nothing to say, the picture stands as it is. */
export function Presence({ userId, children }: { userId: string | null | undefined; children: ReactNode }) {
  const state = usePresence(userId);
  if (!state) return <>{children}</>;
  return <span className={state === 'Out of office' ? 'ss-presence ss-presence-out' : 'ss-presence'} title={state}>{children}<span className="ss-sr-only">{state}</span></span>;
}
