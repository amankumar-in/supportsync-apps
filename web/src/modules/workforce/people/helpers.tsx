// Small pieces the Staff screens in this folder share: error text, labels from dropdown lists, CSV downloads, and a
// way for a list of records to refresh the figures built from them.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useEffect } from 'react';
import { ApiError, download } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { Nothing } from '../../../ui/Page';

export const words = (value: string | null | undefined) => (value ? value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');
export const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong.');
export const isForbidden = (e: unknown) => e instanceof ApiError && e.status === 403;

/** The label of a dropdown value as the agency named it. */
export function usePick() {
  const { option } = useMeta();
  return (list: string, value: unknown) => (value === null || value === undefined || value === '' ? '' : option(list, value)?.label ?? words(String(value)));
}

/** Shows an action's failure through the app's message, with the server's own sentence. */
export function useActions() {
  const { message } = App.useApp();
  return {
    message,
    fail: (e: unknown) => void message.error(errorText(e)),
    save: async (work: () => Promise<unknown>, done: string | ((result: never) => string)) => {
      try { const result = await work(); void message.success(typeof done === 'function' ? done(result as never) : done); return true; } catch (e) { void message.error(errorText(e)); return false; }
    },
    download: async (path: string) => { try { await download(path); } catch (e) { void message.error(errorText(e)); } },
  };
}

/** When a record of this type is saved from a list on the screen, the figures built from it load again (only the workforce figures, never the lists, so it cannot loop). */
export function useRefreshOnSave(object: string) {
  const client = useQueryClient();
  useEffect(() => client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success' && event.query.queryKey[0] === 'records' && event.query.queryKey[1] === object && event.query.state.dataUpdateCount > 1) void client.invalidateQueries({ queryKey: ['workforce'] });
  }), [client, object]);
}

/** What a screen shows while it loads, when the server refuses, and when something fails. A refusal reads as a plain statement, not as a fault. */
export function Loading<T>({ query, rows = 6, children }: { query: { data?: T; error: unknown; isLoading?: boolean; refetch?: () => unknown }; rows?: number; children: (data: T) => React.ReactNode }) {
  if (query.error) return <Nothing title={isForbidden(query.error) ? 'Your role cannot see this' : 'This could not be loaded'} action={!isForbidden(query.error) && query.refetch ? <Button onClick={() => void query.refetch!()}>Try again</Button> : undefined}>{errorText(query.error)}</Nothing>;
  if (!query.data) return <Skeleton active paragraph={{ rows }} />;
  return <>{children(query.data)}</>;
}

/** Monday of the week a day falls in (the server counts weeks the same way). */
export function weekStart(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}
export function addDays(day: string, days: number): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
