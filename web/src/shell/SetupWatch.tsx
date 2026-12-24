// Keeps every open window on the setup of now: twice a minute, and when somebody comes back to the window, it asks for the short mark of the setup and loads the setup again when it changed.
// So a feature that is turned off, a new field or a changed role reaches everybody within a minute, without a reload and without losing what is typed.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';

const EVERY = 30_000;
export function SetupWatch() {
  const { refresh } = useMeta(); const seen = useRef<string | null>(null);
  const { data } = useQuery({ queryKey: ['setup-mark'], queryFn: () => api<{ mark: string }>('/api/setup-mark'), refetchInterval: EVERY, refetchOnWindowFocus: 'always', staleTime: 0, retry: false });
  useEffect(() => { if (!data) return; if (seen.current && seen.current !== data.mark) void refresh(); seen.current = data.mark; }, [data, refresh]);
  return null;
}
