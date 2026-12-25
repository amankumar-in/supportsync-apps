import type { Amendment } from '../case/data';

export interface Closing {
  id: string; status: 'review' | 'continued' | 'in_progress' | 'awaiting_approval' | 'approved' | 'closed' | 'cancelled'; started_from: string | null;
  decision: string | null; decision_reason: string | null; decided_by_name: string | null; decided_at: string | null;
  dhcs_reason: string | null; dhcs_detail: string | null; loop_reason: string | null; reasons_by_name: string | null;
  discussed: boolean | null; discussed_on: string | null; discussion_note: string | null; no_discussion_reason: string | null;
  receiving_service: string | null; level_of_care: string | null; handoff_note: string | null;
  task_outcomes: Record<string, { action: string; reason?: string | null; by: string }>; referral_outcomes: Record<string, { action: string; reason?: string | null; by: string }>;
  end_date: string | null; short_notice_reason: string | null; review_status: string | null; review_requested_by: string | null; reasons_by: string | null; discussion_by: string | null; end_date_by: string | null; reviewed_by_name: string | null; reviewed_at: string | null; review_comment: string | null;
  plan_response: string | null; plan_response_on: string | null; plan_response_source: string | null; plan_response_note: string | null; plan_response_by_name: string | null; no_response_reason: string | null;
  closed_at: string | null; closed_by_name: string | null;
}
export type Part = 'reasons' | 'discussion' | 'handoff' | 'work' | 'checklist' | 'approval' | 'request' | 'response';
export interface Task { id: string; subject: string; due_date: string | null; assignee: string | null }
export interface OutReferral { id: string; number: string; service: string | null; organization: string | null; plan_tracked: boolean }
export interface View {
  episode: { id: string; number: string; stage: string; member_id: string; closed_on: string | null; disposition: string | null; enrolled_on: string | null; closure_reason: string | null; care_manager_id: string | null };
  closing: Closing | null; history: Array<{ id: string; status: string; decision: string | null; decision_reason: string | null; decided_by_name: string | null; decided_at: string | null }>;
  reasons: { dhcs: Array<{ code: string; label: string; loop: string | null; safety?: boolean }>; dhcsSource: string | null; loop: Array<{ code: string; label: string }>; loopSource: string; loopOpen: boolean; formNote: string };
  /** The details of a safety closure are not shown to this person. */ restricted: boolean; /** Facts on file that the chosen reason does not match. */ contradictions: string[]; checklist: Array<{ step: string; done: { by: string; at: string } | null }>;
  handover: null | { care_plan: { number: string; path: string } | null; consent: { signed_on: string | null; path: string } | null; open_referrals: number; last_contact_on: string | null; expected_days: number | null; source: string | null; confirmed: boolean };
  amendments: Amendment[]; plan_notice: { learned_on: string | null; sender: string | null };
  goals: { total: number; met: number; list: Array<{ id: string; goal: string; status: string; progress_pct: number | null }> }; outreach: { attempts: number; required: number | null; last: string | null } | null; /* outreach: only when the case ends because the member could not be reached */
  approval?: { reviewer: string | null; wouldGoTo: string | null };
  work: { tasks: Task[]; referrals: OutReferral[]; loopOpen: boolean; memberTodos: number; /** Services of the case not on a claim yet, and how many of them are on hold. */ unbilled?: number; unbilledHeld?: number; visits?: Array<{ id: string; title: string; start_at: string; repeats: boolean }> };
  form: { required: boolean; /** Why the plan's form does not apply to this case. */ notNeeded: string | null; plan: string | null; form: { id: string; number: string; form_title: string; status: string; answer: string | null; sent_reference: string | null } | null; sentOn: string | null; path: string };
  notice: { days: number; send_by: string | null; lead: number | null; short: boolean; state: 'no_end_date' | 'waiting' | 'late' | 'sent_in_time' | 'sent_short'; /** What has to be on file for this reason. */ fact: { ask: string; known?: string[]; none?: string; rule: string | null } | null };
  gaps: { forApproval: string[]; forClose: string[]; todo: Array<{ part: Part; text: string; before: 'approval' | 'close' }> }; can: { edit: boolean; review: boolean }; today: string;
}
/** What the closing means depends on whether services ever began: before enrollment there is nothing to graduate from. */
export const enrolledIn = (d: View) => Boolean(d.episode.enrolled_on);
export const reasonLabel = (d: View, code: string | null) => (code ? d.reasons.dhcs.find((r) => r.code === code)?.label ?? code : '');
export const loopLabel = (d: View, code: string | null) => (code ? d.reasons.loop.find((r) => r.code === code)?.label ?? code : '');
/** Reason codes of the state's file are numbers; an agency's own programs have none to show. */
export const coded = (r: { code: string; label: string }) => { const n = /^(?:cs)?(\d+)$/.exec(r.code)?.[1]; return n ? `${n} ${r.label}` : r.label; };
export const sent = (d: View) => Boolean(d.form.form && ['sent', 'acknowledged'].includes(d.form.form.status));
export const sentence = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
export const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
