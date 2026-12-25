import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { Filter, FilterSet, ListResult, RecordRow, Sort } from './types';

export interface ListParams { q?: string; filters?: Filter[]; match?: 'and' | 'or'; within?: FilterSet[]; sort?: Sort[]; page?: number; pageSize?: number; deleted?: boolean; current?: boolean }

export const listRecords = (object: string, params: ListParams) => api<ListResult>(`/api/o/${object}/query`, { json: params });

/** A whole list that a screen works on at once (a person's tasks): every page, so that a count on the screen is the real one. Past `most` it stops, and `total` says how many there are. */
export async function listEvery(object: string, params: ListParams, most = 5000): Promise<ListResult> {
  const first = await listRecords(object, { ...params, page: 1, pageSize: 500 }); const records = [...first.records];
  for (let page = 2; records.length < Math.min(first.total, most); page += 1) { const next = await listRecords(object, { ...params, page, pageSize: 500 }); if (!next.records.length) break; records.push(...next.records); }
  return { ...first, records };
}

export function useRecords(object: string, params: ListParams, enabled = true) {
  return useQuery({ queryKey: ['records', object, params], queryFn: () => listRecords(object, params), placeholderData: keepPreviousData, enabled });
}

export function useRecord(object: string, id: string | undefined) {
  return useQuery({ queryKey: ['record', object, id], queryFn: () => api<RecordRow>(`/api/o/${object}/${id}`), enabled: Boolean(id) });
}

/** The changed values of a record with what they held when the form opened. The server keeps what somebody else, or the app, changed meanwhile in other fields, and asks only about the same one. */
export const basedOn = (record: { updated_at?: unknown }, values: Record<string, unknown>): Record<string, unknown> => ({ ...values, _version: record.updated_at, _was: Object.fromEntries(Object.keys(values).filter((k) => !k.startsWith('_')).map((k) => [k, (record as Record<string, unknown>)[k] ?? null])) });

/** After any save, lists, totals and open records of that type (and anything showing them as related) reload. */
export function useInvalidateRecords() {
  const client = useQueryClient();
  return (object?: string) => {
    void client.invalidateQueries({ queryKey: object ? ['records', object] : ['records'] });
    void client.invalidateQueries({ queryKey: ['record'] });
    void client.invalidateQueries({ queryKey: ['aggregate'] });
    void client.invalidateQueries({ queryKey: ['related-counts'] });
    void client.invalidateQueries({ queryKey: ['history'] });
    void client.invalidateQueries({ queryKey: ['activity'] });
  };
}

export function useSaveRecord(object: string) {
  const invalidate = useInvalidateRecords();
  return useMutation({
    mutationFn: ({ id, values }: { id?: string; values: Record<string, unknown> }) =>
      id ? api<RecordRow>(`/api/o/${object}/${id}`, { method: 'PATCH', json: values }) : api<RecordRow>(`/api/o/${object}`, { json: values }),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteRecord(object: string) {
  const invalidate = useInvalidateRecords();
  return useMutation({ mutationFn: (id: string) => api<void>(`/api/o/${object}/${id}`, { method: 'DELETE' }), onSuccess: () => invalidate() });
}

export interface AggregateResult { rows: Array<{ groups: Array<string | null>; value: number; sums?: Record<string, number> }>; labels: Record<string, string> }
export function useAggregate(object: string, params: ListParams & { groupBy?: string[]; metric?: string; sums?: string[]; inOrder?: 'asc' | 'desc'; dateGrain?: string }, enabled = true) {
  return useQuery({ queryKey: ['aggregate', object, params], queryFn: () => api<AggregateResult>(`/api/o/${object}/aggregate`, { json: params }), enabled, placeholderData: keepPreviousData });
}
