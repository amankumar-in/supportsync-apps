// What the server knows about a member's case, read once for the head, the Case tab and its parts.
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMemberHistory } from '../eligibility/data';
import { coverageIsCurrent } from '../eligibility/shared';

export interface Overview {
  /** Every case of the member, newest first. */
  cases: Array<{ id: string; number: string; program: string | null; stage: string }>;
  member: { id: string; name: string; status: string; care_manager_id: string | null };
  alerts?: Array<{ text: string; path: string; on?: string; kind?: 'authorization' }>;
  episode: null | { id: string; number: string; stage: string; engagement_status: string | null; program_type?: string | null; ecm?: boolean; assessment_done?: string | null; care_plan_done?: string | null; assessment_state?: string; care_plan_state?: string; care_manager_id: string | null; backup_care_manager_id: string | null; supervisor_id: string | null; enrolled_on: string | null; benefit_start_suggested?: string | null; billable_status?: 'yes' | 'no' | 'unknown' | null; clock_sources?: Partial<Record<'assessment_due' | 'care_plan_due' | 'next_contact_due', { label: string; text: string }>>; key_dates?: Array<{ label: string; on: string }>; documents?: Array<{ key: string; label: string; state: 'present' | 'declined' | 'expired' | 'missing'; on: string | null }>; outreach_period?: { days: number; ends: string; confirmed: boolean } | null; outreach_attempts: number; outreach_attempts_required: number | null; last_contact_on: string | null; next_contact_due: string | null; assessment_due: string | null; care_plan_due: string | null; populations: string[] };
  stages: Array<{ key: string; label: string; state: 'done' | 'current' | 'todo' }>;
  next: { stage: string; needs: string[] } | null;
  /** The one next step, worked out by the server from the records (casework/next-step.ts). */
  lead: { key: string; tone: 'bad' | 'warn' | 'good' | 'here'; title: string; detail: string | null; link: string | null; action: string | null; also?: { link: string; action: string } | null; rule?: string; /** The day it is due, the same one the Members list shows. */ due?: string | null } | null;
  /** Before enrollment, in a program that asks for an assessment and a care plan: the step toward it. */
  toward?: Overview['lead']; asks_assessment?: boolean;
  steps: Array<{ title: string; owner_id: string | null; due_date: string | null }>;
  tasks: { rows: Array<{ id: string; subject: string; due_date: string | null; assignee_id: string | null; priority: string | null; /** Somebody may be in danger: first, red, "Now". */ now?: boolean; source?: string | null }>; total: number };
  consent: { ascmi: { id: string; status: string; signed_on: string | null; expires_on: string | null; type: string } | null; releases: number };
  authorizations: { service: null | { id: string; number: string; status: string; start_date: string | null; end_date: string | null; units_authorized: number | null; units_used: number | null; plan_reference: string | null }; outreach: null | { id: string; number: string; status: string; start_date: string | null; end_date: string | null; plan_reference: string | null } };
  coverage: { active: boolean | null; run_at: string; payer: string | null } | null;
  /** Calls from the member, or from who speaks for them, that were answered; what was said is in the conversation. */
  answered_calls?: Array<{ id: string; attempted_at: string; outcome: string; outcome_own: string; duration_minutes: number | null; staff_id: string | null; episode_id: string; thread_id: string | null }>;
  contacts: Array<{ kind: 'attempt' | 'note' | 'call'; id: string; date: string; method: string | null; outcome: string | null; by: string | null; number?: string }>;
  team: Array<{ id: string; name: string | null; user_id: string | null; role: string | null; organization: string | null; phone: string | null }>;
  holds: Array<{ kind: string; reason: string; link: string | null; owner?: string | null; /** The listed task that asks for the same thing. */ task_id?: string | null; /** That task's day. */ due?: string | null }>;
  today: string;
}

/** The holds of a member as the screen shows them: the head counts what the Case tab lists. A coverage that the notice over the page already reports is not repeated. */
export function useHolds(member: { id: string; status?: unknown }): Overview['holds'] {
  const d = useCase(member.id).data; const history = useMemberHistory(member.id).data;
  const banner = (history?.coverage ?? []).some((c) => coverageIsCurrent(c, d?.today ?? '')) || (history !== undefined && member.status === 'active');
  return (d?.holds ?? []).filter((h) => !(banner && !d?.coverage && h.kind === 'Coverage'));
}

/** The case that the address names (`?case=`), else the newest open one: the head, the Case tab and the holds all follow the same one. */
export const useCase = (memberId: string, on = true) => { const chosen = useSearchParams()[0].get('case'); const one = chosen && /^[0-9a-f-]{36}$/.test(chosen) ? chosen : null; return useQuery({ queryKey: ['case', memberId, one], enabled: on && Boolean(memberId), queryFn: () => api<Overview>(`/api/members/${memberId}/case${one ? `?episode=${one}` : ''}`) }); };
