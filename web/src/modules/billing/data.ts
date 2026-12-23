// Calls to the billing API, shared by every billing screen. The contract is docs/api/billing.md.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { API_URL } from '../../config';
import { activeAgency } from '../../lib/api';
import { listRecords, useInvalidateRecords, type ListParams } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import type { BillingSettings, ClaimDetail, Dashboard, EdiImportResult, FilingInfo, PeriodClose, Queue, RemittanceDetail, SettingsResponse } from './types';

const BASE = '/api/billing';

/** GET a billing view. Every key starts with "billing" so one refresh reloads them all. */
export function useBilling<T>(key: unknown[], path: string | null, options: { enabled?: boolean; keep?: boolean; staleTime?: number } = {}) {
  return useQuery({
    queryKey: ['billing', ...key], queryFn: () => api<T>(`${BASE}${path}`), enabled: Boolean(path) && options.enabled !== false,
    placeholderData: options.keep ? keepPreviousData : undefined, staleTime: options.staleTime,
  });
}

/** POST, PATCH or GET an action route. Errors carry the server's plain-language message. */
export const billingPost = <T = unknown>(path: string, body: unknown = {}) => api<T>(`${BASE}${path}`, { json: body });
export const billingPatch = <T = unknown>(path: string, body: unknown) => api<T>(`${BASE}${path}`, { method: 'PATCH', json: body });
export const billingGet = <T = unknown>(path: string) => api<T>(`${BASE}${path}`);

/** After any billing action: every billing view, and every list or record that shows billing records, reloads. */
export function useBillingRefresh() {
  const client = useQueryClient();
  const invalidateRecords = useInvalidateRecords();
  return () => {
    void client.invalidateQueries({ queryKey: ['billing'] });
    invalidateRecords();
  };
}

export const useSettings = (enabled = true) => useBilling<SettingsResponse>(['settings'], '/settings', { enabled, staleTime: 30_000 });
/** One person may ask and approve: the single-person exception of Claim settings is on. */
export const useAlone = () => useSettings().data?.settings.singlePersonException?.status === 'on';
export const saveSettings = (changes: Partial<Omit<BillingSettings, 'edi'>> & { edi?: Partial<BillingSettings['edi']> }) => billingPatch<{ settings: BillingSettings }>('/settings', changes);
export const useQueue = (enabled = true) => useBilling<Queue>(['queue'], '/queue', { enabled });
export const useDashboard = (enabled = true) => useBilling<Dashboard>(['dashboard'], '/reports/dashboard', { enabled });
export const usePeriodClose = (period: string, enabled = true) => useBilling<PeriodClose>(['period-close', period], `/reports/period-close?period=${period}`, { enabled, keep: true });
export const useClaim = (id: string | undefined | null) => useBilling<ClaimDetail>(['claim', id], id ? `/claims/${id}` : null);
export const useClaimFiling = (id: string | undefined | null) => useBilling<FilingInfo>(['claim-filing', id], id ? `/claims/${id}/filing` : null);
export const useRemittance = (id: string | undefined | null) => useBilling<RemittanceDetail>(['remittance', id], id ? `/remittances/${id}` : null);
export const useReport = <T>(name: string, query = '', enabled = true) => useBilling<T>(['report', name, query], `/reports/${name}${query ? `?${query}` : ''}`, { enabled, keep: true });

/** Code meanings from the national lists (carc, rarc, claim-status, place-of-service, adjustment-group, provider-adjustment…). */
export const useReference = (list: string, q = '', enabled = true) =>
  useBilling<{ list: string; count: number; codes: Array<{ code: string; description: string }> }>(['reference', list, q], `/reference/${list}${q ? `?q=${encodeURIComponent(q)}` : ''}`, { enabled, staleTime: 10 * 60_000, keep: true });

export const importEdi = (content: string, fileName?: string, post?: boolean) => billingPost<EdiImportResult>('/edi/import', { content, ...(fileName ? { fileName } : {}), ...(post === undefined ? {} : { post }) });
export const parseEdi = (content: string) => billingPost<{ kind: string; parsed: unknown }>('/edi/parse', { content });

/** Every record of one type that matches (walks the pages; stops at `max`). For pickers and exports. */
export async function listAll<T extends RecordRow = RecordRow>(object: string, params: ListParams = {}, max = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; out.length < max; page += 1) {
    const result = await listRecords(object, { ...params, page, pageSize: 200 });
    out.push(...(result.records as T[]));
    if (out.length >= result.total || !result.records.length) break;
  }
  return out;
}
export function useAll<T extends RecordRow = RecordRow>(object: string, params: ListParams = {}, enabled = true) {
  return useQuery({ queryKey: ['records', object, 'all', params], queryFn: () => listAll<T>(object, params), enabled, staleTime: 30_000 });
}

/** Text of a stored file (the 837P of a batch or submission) for showing on screen. */
export async function fetchText(path: string): Promise<{ text: string; sha256: string | null }> {
  const agencyId = activeAgency.get();
  const response = await fetch(`${API_URL}${BASE}${path}`, { credentials: 'include', headers: agencyId ? { 'x-agency-id': agencyId } : {} });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(body?.message ?? 'Could not load file.');
  }
  return { text: await response.text(), sha256: response.headers.get('x-file-sha256') };
}
