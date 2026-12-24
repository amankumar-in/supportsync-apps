import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { Filter, FilterSet, ListResult, RecordRow, Sort } from './types';

export interface ListParams { q?: string; filters?: Filter[]; match?: 'and' | 'or'; within?: FilterSet[]; sort?: Sort[]; page?: number; pageSize?: number; deleted?: boolean; current?: boolean }

export const listRecords = (object: string, params: ListParams) => api<ListResult>(`/api/o/${object}/query`, { json: params });

export function useRecords(object: string, params: ListParams, enabled = true) {
  return useQuery({ queryKey: ['records', object, params], queryFn: () => listRecords(object, params), placeholderData: keepPreviousData, enabled });
}

export function useRecord(object: string, id: string | undefined) {
  return useQuery({ queryKey: ['record', object, id], queryFn: () => api<RecordRow>(`/api/o/${object}/${id}`), enabled: Boolean(id) });
}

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
