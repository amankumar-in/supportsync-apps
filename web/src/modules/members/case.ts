// What the server knows about a member's case, read once for the head, the Case tab and its parts.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useMemberHistory } from '../eligibility/data';
import { coverageIsCurrent } from '../eligibility/shared';

export interface Overview {
  member: { id: string; name: string; status: string; care_manager_id: string | null };
  alerts?: Array<{ text: string; path: string; on?: string }>;
  episode: null | { id: string; number: string; stage: string; engagement_status: string | null; program_type?: string | null; ecm?: boolean; assessment_done?: string | null; care_plan_done?: string | null; care_manager_id: string | null; backup_care_manager_id: string | null; supervisor_id: string | null; enrolled_on: string | null; benefit_start_suggested?: string | null; billable_status?: 'yes' | 'no' | 'unknown' | null; clock_sources?: Partial<Record<'assessment_due' | 'care_plan_due' | 'next_contact_due', { label: string; text: string }>>; key_dates?: Array<{ label: string; on: string }>; documents?: Array<{ key: string; label: string; state: 'present' | 'declined' | 'expired' | 'missing'; on: string | null }>; outreach_period?: { days: number; ends: string; confirmed: boolean } | null; outreach_attempts: number; outreach_attempts_required: number | null; last_contact_on: string | null; next_contact_due: string | null; assessment_due: string | null; care_plan_due: string | null; populations: string[] };
  stages: Array<{ key: string; label: string; state: 'done' | 'current' | 'todo' }>;
  next: { stage: string; needs: string[] } | null;
  /** The one next step, worked out by the server from the records (casework/next-step.ts). */
  lead: { key: string; tone: 'bad' | 'warn' | 'good' | 'here'; title: string; short: string | null; detail: string | null; link: string | null; action: string | null; rule?: string; /** The one last day of this work, the same as on its task. */ due?: string | null; /** Whose work it is, when it is not the reader's own. */ who?: string | null; /** The open task that is this work. */ task_id?: string | null; /** How many other tasks of the member are late. */ late?: number } | null;
  steps: Array<{ title: string; owner_id: string | null; due_date: string | null }>;
  tasks: { rows: Array<{ id: string; subject: string; short: string | null; due_date: string | null; assignee_id: string | null; priority: string | null }>; total: number };
  consent: { ascmi: { id: string; status: string; signed_on: string | null; expires_on: string | null; type: string } | null; releases: number };
  authorizations: { service: null | { id: string; number: string; status: string; start_date: string | null; end_date: string | null; units_authorized: number | null; units_used: number | null; plan_reference: string | null }; outreach: null | { id: string; number: string; status: string; start_date: string | null; end_date: string | null; plan_reference: string | null } };
  coverage: { active: boolean | null; run_at: string; payer: string | null } | null;
  contacts: Array<{ kind: 'attempt' | 'note'; id: string; date: string; method: string | null; outcome: string | null; by: string | null; number?: string }>;
  team: Array<{ id: string; name: string | null; user_id: string | null; role: string | null; organization: string | null; phone: string | null }>;
  holds: Array<{ kind: string; reason: string; link: string | null; owner?: string | null }>;
  today: string;
}

/** The holds of a member as the screen shows them: the head counts what the Case tab lists. A coverage that the notice over the page already reports is not repeated. */
export function useHolds(member: { id: string; status?: unknown }): Overview['holds'] {
  const d = useCase(member.id).data; const history = useMemberHistory(member.id).data;
  const banner = (history?.coverage ?? []).some((c) => coverageIsCurrent(c, d?.today ?? '')) || (history !== undefined && member.status === 'active');
  return (d?.holds ?? []).filter((h) => !(banner && !d?.coverage && h.kind === 'Coverage'));
}

export const useCase = (memberId: string) => useQuery({ queryKey: ['case', memberId], queryFn: () => api<Overview>(`/api/members/${memberId}/case`), enabled: Boolean(memberId) });
