// What the server says about a member's authorization for the open case (api modules/casework/authorization.ts), and small words for it.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { Tone } from '../../ui/Page';

export interface NeedItem { key: string; label: string; done: boolean; optional?: boolean; detail?: string; fix?: { label: string; path: string }; state?: 'ready' | 'missing' | 'out_of_date' | 'to_confirm'; tickable?: boolean }
export interface Auth {
  id: string; number: string; type: string; status: string; plan_reference: string | null; requested_on: string | null; expedited: boolean; decision_due: string | null; decision_on: string | null; start_date: string | null; end_date: string | null;
  units_authorized: number | null; units_used: number | null; submitted_via: string | null; request_reference: string | null; denial_reason: string | null; info_requested: string | null; info_requested_on: string | null; info_due: string | null;
  info_replied_on: string | null; renewal_due: string | null; decision_late: boolean; info_late: boolean;
}
export interface Renewal {
  due: boolean; ends_on: string | null; alert_days: number[]; unit_percent?: number; draft_id: string | null;
  continue: { decision: string; on: string | null; note: string | null } | null;
  review: { status: string | null; comment: string | null; reviewed_at: string | null; yours: boolean } | null;
  canReview: boolean;
  goals: { total: number; met: number; list: Array<{ id: string; goal: string; status: string; progress_pct: number | null; target_date: string | null }> };
  lapse: { since: string; with_plan: boolean; notes_after: number; charges_held: number } | null;
}
export interface AuthPanel {
  sent_form?: { id: string; number: string; title: string; via: string | null; on: string | null; reference: string | null } | null;
  episode: { id: string; number: string; stage: string } | null; payer: { id: string; name: string; portal: string | null; route?: string | null; portal_people?: string[] } | null; required: boolean | null; kind?: 'initial' | 'reauthorization';
  streamlined?: { id: string; number: string; end_date: string | null } | null;
  current: Auth | null; history: Auth[]; checklist: { items: NeedItem[]; ready: boolean } | null;
  presumptive: { engaged_on: string; ends_on: string; request_by: string; plan_by?: string | null; task_by?: string | null; requested?: boolean; late: boolean; source: string } | null; rules?: { routine: string; urgent: string; renewal: string; expected: string; public_guide: string }; canEdit: boolean; today?: string; renewal?: Renewal | null;
}
export const useAuthPanel = (memberId: string, on: boolean) => useQuery({ queryKey: ['member-authorization', memberId], queryFn: () => api<AuthPanel>(`/api/members/${memberId}/authorization`), enabled: on });
export const ROUTES = [{ value: 'portal', label: 'Plan portal' }, { value: 'x12_278', label: 'Electronic (278)' }, { value: 'fax', label: 'Fax' }, { value: 'secure_email', label: 'Secure email' }, { value: 'phone', label: 'Phone' }, { value: 'mail', label: 'Mail' }, { value: 'in_person', label: 'In person' }];
export const routeWords = (via: string | null | undefined) => (via ? ROUTES.find((r) => r.value === via)?.label ?? via : null);
export const authTone = (status: string): Tone => (['approved', 'partial'].includes(status) ? 'good' : status === 'denied' ? 'bad' : ['pended', 'proposed'].includes(status) ? 'warn' : status === 'submitted' ? 'info' : 'none');
