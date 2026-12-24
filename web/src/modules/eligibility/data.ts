// Calls to the eligibility API, shared by every eligibility screen.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords } from '../../lib/records';
import type { BatchDetail, CheckResult, MemberHistory, Options, Overview } from './types';

/** A new key for every click, so a double click or a retry after a lost connection never runs two checks. */
export const newKey = (): string => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);

export function useEligibilityOptions() {
  return useQuery({ queryKey: ['eligibility', 'options'], queryFn: () => api<Options>('/api/eligibility/options'), staleTime: 60_000 });
}

export function useOverview() {
  const { can } = useMeta();
  return useQuery({ queryKey: ['eligibility', 'overview'], queryFn: () => api<Overview>('/api/eligibility/overview'), enabled: can('eligibility_check.view') });
}

export function useCheck(id: string | null | undefined) {
  return useQuery({
    queryKey: ['eligibility', 'check', id], enabled: Boolean(id),
    queryFn: () => api<CheckResult>(`/api/eligibility/checks/${id}`),
    // A check that is still waiting for the payer is asked about again every two seconds.
    refetchInterval: (query) => (query.state.data?.check.status === 'pending' ? 2000 : false),
  });
}

export function useMemberHistory(memberId: string | null | undefined, enabled = true) {
  const { can } = useMeta();
  return useQuery({
    queryKey: ['eligibility', 'member', memberId], enabled: Boolean(memberId) && enabled && can('eligibility_check.view'),
    queryFn: () => api<MemberHistory>(`/api/eligibility/members/${memberId}/history?limit=100`),
  });
}

export function useBatch(id: string | null | undefined) {
  return useQuery({
    queryKey: ['eligibility', 'batch', id], enabled: Boolean(id),
    queryFn: () => api<BatchDetail>(`/api/eligibility/batches/${id}`),
    refetchInterval: (query) => (query.state.data && !query.state.data.progress.finished ? (['queued', 'running'].includes(query.state.data.batch.status) ? 2000 : 15000) : false),
  });
}

/** After a check or batch, every eligibility list and the records it touched (coverage, tasks) reload. */
export function useEligibilityRefresh() {
  const client = useQueryClient();
  const invalidateRecords = useInvalidateRecords();
  return () => {
    void client.invalidateQueries({ queryKey: ['eligibility'] });
    invalidateRecords();
  };
}

export interface RunInput { memberId: string; coverageId?: string | null; payerId?: string | null; serviceDate?: string | null; serviceDateTo?: string | null; serviceTypes?: string[]; force?: boolean }
export const runCheck = (input: RunInput) => api<CheckResult>('/api/eligibility/checks', { json: { ...input, idempotencyKey: newKey() } });
export const recheck = (checkId: string) => api<CheckResult>(`/api/eligibility/checks/${checkId}/recheck`, { json: { idempotencyKey: newKey() } });
