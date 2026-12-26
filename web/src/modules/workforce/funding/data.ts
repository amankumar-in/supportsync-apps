// Calls to the funding API and the shapes it returns. The server's rules live in api/src/modules/workforce/funding.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { useInvalidateRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';

export interface OverviewGrant {
  id: string; number: string | null; name: string; status: string; funder_id: string | null; funder_name: string | null; period_start: string | null; period_end: string | null; award_amount: number | null;
  next_due: string | null; open_deliverables: number; overdue: number; review_flags: number; watch_flags: number; budgeted: number; actual: number; percent_used: number | null; budget_alert: boolean; days_to_next_due: number | null;
}
export interface Overview {
  today: string; grants: OverviewGrant[]; flag_message: string;
  totals: { active: number; awarded: number; spent: number; budgeted: number; open_deliverables: number; overdue: number; review_flags: number; watch_flags: number; budget_alerts: number; pipeline: number; pipeline_amount: number };
  upcoming: Array<{ id: string; title: string; type: string; due_date: string; grant_id: string; grant_name: string; assignee_id: string | null; assignee_name: string | null; days: number | null }>;
  settings: FundingSettings; can: { manage: boolean; create: boolean; review_flags: boolean };
}
export interface FundingSettings { budgetAlertPercent: number | null; budgetAlertConfirmed: boolean; reminderDays: number[]; reminderDaysConfirmed: boolean }
export interface BudgetLine { id: string; code: string | null; name: string; budgeted: number; actual: number; remaining: number; percent: number | null; over: boolean; alert: boolean; source_clause: string | null }
export interface BudgetFigures { lines: BudgetLine[]; unassigned: number; budgeted: number; actual: number; remaining: number; percent: number | null; alert: boolean }
export interface GrantSummary {
  grant: RecordRow; today: string; budget: BudgetFigures; next_statuses: string[];
  deliverables: { total: number; open: number; overdue: number; to_correct: number; next_due: string | null };
  flags: { review: number; watch: number; message: string };
  services: { counts_toward: number; charged_to: number; charged_amount: number };
  documents: { total: number; outstanding: number };
  period_ended: boolean; close_out_problems: string[];
  can: { manage: boolean; review_flags: boolean }; settings: FundingSettings;
}
export interface GrantService {
  id: string; kind: string; amount: number | null; note: string | null; service_date: string | null; removed_at: string | null; removed_reason: string | null; allocated_by_name: string | null; budget_line_name: string | null;
  service_line_id: string; service_number: string | null; service_code: string | null; units: number | null; charge: number | null; service_status: string | null; payer_name: string | null; claim_number: string | null; flag_level: string | null; flag_id: string | null; /** The service itself is closed to this person; its amounts still count. */ closed?: boolean;
}
export interface FlagRow {
  id: string; number: string | null; level: string; status: string; message: string; detail: string | null; raised_at: string; resolution: string | null; resolution_note: string | null; clause: string | null; resolved_at: string | null;
  history: Array<Record<string, unknown>> | null; grant_id: string; grant_name: string; allows_payer_overlap: boolean | null; overlap_clause: string | null; allocation_id: string | null; allocation_kind: string | null; allocation_amount: number | null;
  service_line_id: string | null; service_number: string | null; service_date: string | null; service_code: string | null; units: number | null; charge: number | null; payer_name: string | null; claim_id: string | null; claim_number: string | null; claim_status: string | null; resolved_by_name: string | null; closed?: boolean; mine: boolean; paid: number | null; paid_on: string | null; report_title: string | null; report_on: string | null; removed_at: string | null;
  proposed_resolution: string | null; proposed_note: string | null; proposed_by_name: string | null; proposed_at: string | null; counsel_reference: string | null; overpayment_id: string | null; overpayment_number: string | null;
}
export interface FlagList { flags: FlagRow[]; counts: { open: number; proposed: number; approved: number }; message: string; can_review: boolean; two_people: boolean; /** How many other people may decide. */ others: number }
export interface OverlapRow { user_id: string; name: string; date: string; grant_minutes: number; day_minutes: number; billed_minutes: number; unknown: number; overlap: number; grants: string[]; services: Array<{ id: string | null; number: string | null; code: string | null; minutes: number | null; claim: string | null; claim_id: string | null }> }

/** GET a funding view. Every key starts with "funding" so one refresh reloads them all. */
export function useFunding<T>(key: unknown[], path: string | null, enabled = true) {
  return useQuery({ queryKey: ['funding', ...key], queryFn: () => api<T>(`/api/funding${path}`), enabled: Boolean(path) && enabled });
}
export const fundingPost = <T = unknown>(path: string, body: unknown = {}) => api<T>(`/api/funding${path}`, { json: body });
export const fundingPut = <T = unknown>(path: string, body: unknown) => api<T>(`/api/funding${path}`, { method: 'PUT', json: body });

/** After any funding action: every funding view, and every list or record that shows funding records, reloads. */
export function useFundingRefresh() {
  const client = useQueryClient();
  const invalidateRecords = useInvalidateRecords();
  return () => {
    void client.invalidateQueries({ queryKey: ['funding'] });
    invalidateRecords();
  };
}

export const fundingPaths = { home: '/funding', flags: '/funding?tab=flags', sources: '/funding/sources', grant: (id: string) => `/funding/grants/${id}`, grantTab: (id: string, tab: string) => `/funding/grants/${id}?tab=${tab}` };
