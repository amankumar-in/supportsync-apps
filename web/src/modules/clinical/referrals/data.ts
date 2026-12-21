// Shapes and reads for referrals out and the closed loop (docs/api/clinical.md, "Referrals out").
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { RecordRow } from '../../../lib/types';
import { useClinical } from '../api';

export const LOOP_STATUSES = ['pending', 'accepted', 'declined', 'outreach_initiated', 'loop_closed'] as const;
export type LoopStatus = (typeof LOOP_STATUSES)[number];
export interface Aging { ageDays: number; bucket: 'under_30' | '30_to_59' | '60_to_89' | '90_plus'; stale: boolean; daysSinceUpdate: number }
export interface LoopEntry { status: LoopStatus; on: string; by: string; by_name: string; closure_reason?: string | null; note?: string | null; recorded_at: string }

/** One referral as the lists and the board show it, whether it came from the work list or the record list. */
export interface RefRow {
  id: string; number: string | null; service: string; service_detail: string | null; organization_name: string | null; sent_on: string | null; loop_status: LoopStatus; last_status_on: string | null;
  plan_tracked: boolean; follow_up_date: string | null; follow_up_owner_id: string | null; follow_up_owner_name: string | null; follow_up_count: number; priority: string | null;
  member_id: string; member_name: string; aging: Aging | null; follow_up_overdue: boolean; waiting_for_plan_decision: boolean; open: boolean;
  outcome: string | null; closed_on: string | null; closure_reason: string | null;
}
interface WorkRow {
  id: string; number: string | null; service: string; service_detail: string | null; organization_name: string | null; sent_on: string | null; loop_status: LoopStatus; last_status_on: string | null;
  plan_tracked: boolean | null; follow_up_date: string | null; follow_up_owner_id: string | null; follow_up_owner_name: string | null; follow_up_count: number | null; priority: string | null;
  member_id: string; first_name: string | null; last_name: string | null; aging: Aging; follow_up_overdue: boolean; waiting_for_plan_decision: boolean;
}
export interface Worklist { staleDays: number; referrals: WorkRow[]; counts: { open: number; stale: number; followUpOverdue: number; under30: number; from30: number; from60: number; from90: number } }

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
export const fromWork = (r: WorkRow): RefRow => ({
  ...r, sent_on: day(r.sent_on), last_status_on: day(r.last_status_on), follow_up_date: day(r.follow_up_date), plan_tracked: r.plan_tracked === true, follow_up_count: Number(r.follow_up_count ?? 0),
  member_name: [r.last_name, r.first_name].filter(Boolean).join(', '), open: true, outcome: null, closed_on: null, closure_reason: null,
});
export const fromRecord = (r: RecordRow, work?: RefRow): RefRow => {
  const open = r.loop_status !== 'loop_closed' && !r.outcome;
  return {
    id: r.id, number: (r.number as string) ?? null, service: String(r.service ?? ''), service_detail: (r.service_detail as string) ?? null, organization_name: (r.organization_name as string) ?? null,
    sent_on: day(r.sent_on), loop_status: (r.loop_status as LoopStatus) ?? 'pending', last_status_on: day(r.last_status_on), plan_tracked: r.plan_tracked === true, follow_up_date: day(r.follow_up_date),
    follow_up_owner_id: (r.follow_up_owner_id as string) ?? null, follow_up_owner_name: r._labels?.follow_up_owner_id ?? null, follow_up_count: Number(r.follow_up_count ?? 0), priority: (r.priority as string) ?? null,
    member_id: String(r.member_id), member_name: r._labels?.member_id ?? '', aging: work?.aging ?? null, follow_up_overdue: work?.follow_up_overdue ?? false,
    waiting_for_plan_decision: work?.waiting_for_plan_decision ?? (r.plan_tracked === true && !r.authorization_decision_on), open,
    outcome: (r.outcome as string) ?? null, closed_on: day(r.closed_on), closure_reason: (r.closure_reason as string) ?? null,
  };
};

export function useWorklist(options: { mine?: boolean; memberId?: string }) {
  const query = [options.mine ? 'mine=true' : '', options.memberId ? `memberId=${options.memberId}` : ''].filter(Boolean).join('&');
  return useClinical<Worklist>(['referrals-out', 'worklist', options.mine ?? false, options.memberId ?? null], `/referrals-out/worklist${query ? `?${query}` : ''}`, { keep: true });
}
/** Referrals that are finished: the loop is closed, or the agency recorded its own outcome. */
export function useClosedReferrals(enabled: boolean) {
  return useQuery({
    queryKey: ['clinical', 'referrals-out', 'closed'], enabled, retry: false,
    queryFn: () => api<{ records: RecordRow[] }>('/api/o/referral_out/query', { json: { filters: [{ field: 'loop_status', op: 'eq', value: 'loop_closed' }, { field: 'outcome', op: 'is_not_empty' }], match: 'or', sort: [{ field: 'closed_on', dir: 'desc' }], pageSize: 100 } }).then((r) => r.records),
  });
}
export function useMemberReferrals(memberId: string | undefined) {
  return useQuery({
    queryKey: ['clinical', 'referrals-out', 'member', memberId], enabled: Boolean(memberId), retry: false,
    queryFn: () => api<{ records: RecordRow[] }>('/api/o/referral_out/query', { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'sent_on', dir: 'desc' }], pageSize: 100 } }).then((r) => r.records),
  });
}
export function useReferral(id: string | null) {
  return useQuery({ queryKey: ['clinical', 'referrals-out', 'one', id], enabled: Boolean(id), retry: false, queryFn: () => api<RecordRow>(`/api/o/referral_out/${id}`) });
}
export const AGE_LABEL: Record<Aging['bucket'], string> = { under_30: 'Under 30 days', '30_to_59': '30 to 59 days', '60_to_89': '60 to 89 days', '90_plus': '90 days or more' };

/** What to expect from the plan, the status the recorded work points to, and what nobody has recorded yet. */
export interface ReferralGuide {
  planDuties: Array<{ key: string; label: string; due: string | null; state: 'done' | 'waiting' | 'late' | 'later'; note: string }>;
  suggestion: { status: string; closureReason?: string | null; why: string } | null;
  unknown: string[];
}
