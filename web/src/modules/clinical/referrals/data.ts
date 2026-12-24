// Shapes and reads for outgoing referrals. A referral a health plan tracks takes the state's statuses; any other takes the agency's own list (api/src/modules/clinical/referrals.ts).
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { RecordRow } from '../../../lib/types';
import { act } from '../../cards/data';
import { useClinical } from '../api';
import '../../../styles/referrals.css';
import '../../../styles/billing.css';

export interface Aging { ageDays: number; bucket: 'under_30' | '30_to_59' | '60_to_89' | '90_plus'; stale: boolean; daysSinceUpdate: number }
export interface OwnEntry { status: string; on: string; by_name: string; source?: 'staff' | 'receiver' | 'plan'; closure_reason?: string | null; outcome?: string | null; note?: string | null; recorded_at: string }

/** One referral as the lists and the board show it, whether it came from the work list or the record list. */
export interface RefRow {
  id: string; number: string | null; service: string; service_detail: string | null; organization_name: string | null; sent_on: string | null; status: string | null; loop_status: string | null;
  plan_tracked: boolean; follow_up_date: string | null; follow_up_owner_id: string | null; follow_up_owner_name: string | null; priority: string | null; member_id: string; member_name: string;
  aging: Aging | null; follow_up_overdue: boolean; waiting_for_plan_decision: boolean; draft: boolean; closed_on: string | null; closure_reason: string | null; outcome: string | null;
}
type WorkRow = Omit<RefRow, 'member_name' | 'closed_on' | 'closure_reason' | 'outcome'> & { first_name: string | null; last_name: string | null };
export interface Worklist { staleDays: number; referrals: WorkRow[]; counts: { open: number; drafts: number; stale: number; followUpOverdue: number; under30: number; from30: number; from60: number; from90: number } }

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null); const word = (v: unknown) => (v ? String(v) : null);
export const fromWork = (r: WorkRow): RefRow => ({ ...r, sent_on: day(r.sent_on), follow_up_date: day(r.follow_up_date), plan_tracked: r.plan_tracked === true, member_name: [r.first_name, r.last_name].filter(Boolean).join(' '), closed_on: null, closure_reason: null, outcome: null });
export const fromRecord = (r: RecordRow, work?: RefRow): RefRow => work ?? {
  id: r.id, number: word(r.number), service: String(r.service ?? ''), service_detail: word(r.service_detail), organization_name: word(r.organization_name), sent_on: day(r.sent_on), status: word(r.status), loop_status: word(r.loop_status), plan_tracked: r.plan_tracked === true,
  follow_up_date: day(r.follow_up_date), follow_up_owner_id: word(r.follow_up_owner_id), follow_up_owner_name: r._labels?.follow_up_owner_id ?? null, priority: word(r.priority), member_id: String(r.member_id), member_name: r._labels?.member_id ?? '', aging: null, follow_up_overdue: false,
  waiting_for_plan_decision: false, draft: !r.sent_on, closed_on: day(r.closed_on), closure_reason: word(r.closure_reason), outcome: word(r.outcome),
};

export function useWorklist(options: { mine?: boolean; memberId?: string }) {
  const query = [options.mine ? 'mine=true' : '', options.memberId ? `memberId=${options.memberId}` : ''].filter(Boolean).join('&');
  return useClinical<Worklist>(['referrals-out', 'worklist', options.mine ?? false, options.memberId ?? null], `/referrals-out/worklist${query ? `?${query}` : ''}`, { keep: true });
}
const ask = (json: object) => api<{ records: RecordRow[]; total: number }>('/api/o/referral_out/query', { json: { pageSize: 100, ...json } });
export const useClosedReferrals = (enabled: boolean) => useQuery({ queryKey: ['clinical', 'referrals-out', 'closed'], enabled, retry: false, queryFn: () => ask({ filters: [{ field: 'closed_on', op: 'is_not_empty' }], sort: [{ field: 'closed_on', dir: 'desc' }] }) });
export const useMemberReferrals = (memberId: string | undefined) => useQuery({ queryKey: ['clinical', 'referrals-out', 'member', memberId], enabled: Boolean(memberId), retry: false, queryFn: () => ask({ filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'sent_on', dir: 'desc' }] }).then((r) => r.records) });
export const useReferral = (id: string | null) => useQuery({ queryKey: ['clinical', 'referrals-out', 'one', id], enabled: Boolean(id), retry: false, queryFn: () => api<RecordRow>(`/api/o/referral_out/${id}`) });
export const AGE_LABEL: Record<Aging['bucket'], string> = { under_30: 'Under 30 days', '30_to_59': '30 to 59 days', '60_to_89': '60 to 89 days', '90_plus': '90 days and more' };

export interface PlanDuty { key: 'decision' | 'referrer_told' | 'member_told' | 'closure' | 'inquiry'; label: string; due: string | null; state: 'done' | 'waiting' | 'overdue' | 'later'; note: string; source: string }
export interface PlanLine { id: string; kind: 'authorization' | 'inquiry' | 'notice'; status: string | null; notice_kind: string | null; closure_reason: string | null; on_date: string; received_on: string | null; method: string | null; source: string | null; note: string | null; document_id: string | null; answer: string | null; answered_on: string | null; answered_by: string | null; by_name: string }
/** What to expect from the plan, what it said, the status the recorded work points to, and what nobody has recorded yet. */
export interface ReferralGuide {
  planDuties: PlanDuty[]; planLines: PlanLine[]; planCalendar: { confirmed: boolean; source: string | null }; closureNotice: { how: string | null; confirmed: boolean } | null;
  suggestion: { status: string; closureReason?: string | null; why: string } | null; unknown: string[];
}
export interface Routes { agreement: { state: 'current' | 'expired' | 'none'; type: string | null; expires_on: string | null }; problem: string | null; link_problem: string | null; electronic: string[]; kinds: Record<string, string[]>; routes: Array<{ id: string; kind: string; value: string; confirmed_on: string; confirmed_with: string }> }
export const useRoutesOf = (organizationId: string | null | undefined) => useQuery({ queryKey: ['partners', 'routes', organizationId], enabled: Boolean(organizationId), retry: false, queryFn: () => act<Routes>('get_referral_routes', { organization_id: organizationId }) });
/** Where a referral came from: the record the need was found on. The referral keeps the link. */
export interface From { goalId?: string | null; noteId?: string | null; episodeId?: string | null; reason?: string | null; referralId?: string | null; service?: string | null; needId?: string | null; resourceId?: string | null; organizationId?: string | null; organizationName?: string | null; screeningId?: string | null; screeningSummary?: string | null }
