// Calls to the plan files API, shared by every screen in this area.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useInvalidateRecords } from '../../lib/records';
import { act } from '../cards/data';
import type { FileRow, FileView, Options, Overview, ProfileDetail, ReviewQueue, RowsPage, Schemas, Send, SendApproval, Settings } from './types';

export const useOptions = () => useQuery({ queryKey: ['exchange', 'options'], queryFn: () => api<Options>('/api/exchange/options'), staleTime: 30_000 });
export const useOverview = () => useQuery({ queryKey: ['exchange', 'overview'], queryFn: () => api<Overview>('/api/exchange/overview') });
export const useSchemas = (enabled = true) => useQuery({ queryKey: ['exchange', 'schemas'], queryFn: () => api<Schemas>('/api/exchange/schemas'), staleTime: 600_000, enabled });
export const useFile = (id: string | null | undefined) => useQuery({ queryKey: ['exchange', 'file', id], queryFn: () => api<FileView>(`/api/exchange/files/${id}`), enabled: Boolean(id) });
export const rowsOf = (id: string, show: string, page: number, pageSize: number) => api<RowsPage>(`/api/exchange/files/${id}/rows?show=${show}&page=${page}&pageSize=${pageSize}`);
export const useRows = (id: string | null | undefined, show: string, page: number, pageSize = 25, enabled = true) => useQuery({ queryKey: ['exchange', 'rows', id, show, page, pageSize], enabled: Boolean(id) && enabled, placeholderData: (previous) => previous, queryFn: () => rowsOf(id!, show, page, pageSize) });
export const useReview = (enabled = true) => useQuery({ queryKey: ['exchange', 'review'], queryFn: () => api<ReviewQueue>('/api/exchange/review'), enabled });
export const useSends = (of: { file_id?: string; open?: boolean }) => useQuery({ queryKey: ['exchange', 'sends', of], queryFn: () => act<{ sends: Send[]; approvals: SendApproval[] }>('list_plan_file_sends', of) });
export const useProfile = (id: string | null | undefined) => useQuery({ queryKey: ['exchange', 'profile', id], queryFn: () => api<ProfileDetail>(`/api/exchange/profiles/${id}`), enabled: Boolean(id) });
export const useSettings = () => useQuery({ queryKey: ['exchange', 'settings'], queryFn: () => api<{ settings: Settings; defaults: Settings; canEdit: boolean }>('/api/exchange/settings') });

export interface LogFilter { direction?: string; kind?: string; payerId?: string; status?: string; from?: string; to?: string; q?: string; page: number; pageSize: number }
export const useLog = (filter: LogFilter) => useQuery({
  queryKey: ['exchange', 'log', filter], placeholderData: (previous) => previous,
  queryFn: () => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filter)) if (value !== undefined && value !== '') params.set(key, String(value));
    return api<{ files: FileRow[]; total: number }>(`/api/exchange/files?${params.toString()}`);
  },
});

/** After anything changes, every plan file list reloads, and so do the records a file touched. */
export function useExchangeRefresh() {
  const client = useQueryClient(); const invalidateRecords = useInvalidateRecords();
  return (records = false) => { void client.invalidateQueries({ queryKey: ['exchange'] }); if (records) invalidateRecords(); };
}

export function uploadFile<T>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const body = new FormData();
  // Text fields go first so the server has them when the file arrives.
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  body.append('file', file);
  return api<T>(path, { method: 'POST', body });
}
export const step = (fileId: string, action: string, json: unknown = {}) => api<FileView>(`/api/exchange/files/${fileId}/${action}`, { json });
export const decideRow = (rowId: string, json: unknown) => api(`/api/exchange/rows/${rowId}/resolve`, { json });
