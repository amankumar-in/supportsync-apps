// Care plan shapes (docs/api/clinical.md, "Care plans") and the calls the care plan screens share.
import type { JSONContent } from '@tiptap/core';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import type { RecordRow } from '../../../lib/types';
import type { Tone } from '../../../ui/Page';
import { useClinical } from '../api';

export interface Rating { at: string; by_name?: string | null; status: string; value?: string | null; note?: string | null }
export interface Finding { label: string; quote?: string | null; path?: string | null; domain?: string }
export type Levels = Record<'need' | 'goal' | 'objective' | 'action', { label: string; shown: boolean }>;
export interface FundRow { id: string; number: string; category: string; amount: number; vendor: string; purpose: string | null; status: string; requested_on: string | null; requested_by: string | null; approver_name: string | null; approved_at: string | null; decision_note: string | null; paid_on: string | null; receipt_id: string | null; goal_id: string | null }
export interface Objective { /** Given by the server; an action names the step it gets done by it. */ id?: string; ratings?: Rating[] | null; text: string; baseline?: string | null; target?: string | null; measure?: string | null; target_date?: string | null; status?: string | null }
export interface ProgressEntry { at: string; by?: string; by_name?: string; progress_pct?: number | null; status?: string | null; progress_note?: string | null; note_id?: string | null }
export interface ActionRow extends RecordRow {
  care_plan_id: string; goal_id: string; step_id?: string | null; description: string; responsible_type: string; responsible_user_id: string | null; responsible_user_name?: string | null; responsible_name: string | null;
  care_team_member_id: string | null; service_type: string | null; duration: string | null; frequency: string | null; start_date: string | null; due_date: string | null; status: string; completed_on: string | null; task_id: string | null; notes: string | null; position: number | null;
}
export interface GoalRow extends RecordRow {
  /** Reworded, and its steps are still those of `steps_for`. */ steps_to_review?: boolean; steps_for?: string | null;
  owner_id: string | null; need_status: string | null; barrier_plans: Array<{ barrier: string; plan?: string | null }> | null; found_in: Finding[] | null; withheld: boolean | null;
  tasks?: Array<{ id: string; subject: string; status: string; due_date: string | null }>; referrals?: Array<{ id: string; number: string; service: string; status: string | null; loop_status: string | null; sent_on: string | null; follow_up_date: string | null; organization: string | null }>;
  notes?: Array<{ id: string; number: string; service_date: string; type: string; status: string; progress_note: string | null; progress_pct: number | null }>;
  care_plan_id: string; domain: string; topic?: string | null; problem: string | null; goal: string; member_words: string | null; specific: string | null; measurable: string | null; achievable: string | null; relevant: string | null; time_bound: string | null;
  start_date: string | null; target_date: string | null; status: string; progress_pct: number | null; priority: string | null; strengths: string | null; barriers: string | null; objectives: Objective[] | null;
  core_services: string[] | null; diagnosis_id: string | null; met_on: string | null; progress_log: ProgressEntry[] | null; position: number | null; interventions: ActionRow[];
}
export interface TeamRow extends RecordRow {
  kind: 'internal' | 'outside'; user_id: string | null; name: string; role: string; organization_id: string | null; organization_name: string | null; phone: string | null; fax: string | null; email: string | null; npi: string | null;
  sharing_basis: string; consent_id: string | null; consent_status?: string | null; consent_expires_on?: string | null; sharing_note: string | null; is_primary: boolean | null; start_date: string | null; end_date: string | null; active: boolean | null; notes: string | null;
}
export interface PlanRow extends RecordRow {
  number: string; member_id: string; episode_id: string; version: number; status: 'draft' | 'in_review' | 'returned' | 'active' | 'superseded' | 'closed'; prior_version_id: string | null; change_reason: string | null; assessment_id: string | null;
  start_date: string | null; review_cycle_months: number | null; review_due: string | null; last_reviewed_on: string | null; summary: string | null; strengths: string | null; barriers: string | null; member_words: string | null; preferences: string | null; culture: string | null; graduation: string | null; member_decline_reason: string | null;
  domains: Record<string, string> | null; member_participated: boolean | null; participation_method: string | null; participation_date: string | null; participants: string | null;
  member_signed_at: string | null; member_signed_on: string | null; member_signature_file_id: string | null; member_signer_name: string | null; member_signer_relationship: string | null; member_signature_method: string | null; member_signature_note: string | null; member_declined_signature: boolean | null;
  summary_shared_at: string | null; summary_shared_how: string | null; author_id: string | null; submitted_at: string | null; submitted_by: string | null; reviewer_id: string | null;
  approved_at: string | null; approved_by: string | null; approver_name: string | null; approver_credentials: string | null; approval_comment: string | null; returned_by: string | null; return_comment: string | null; returned_at: string | null; superseded_on: string | null;
}
export interface PlanVersion { id: string; number: string; version: number; status: string; approved_at: string | null; superseded_on: string | null; change_reason: string | null }
export interface PlanView {
  read_at: string; copy_id: string | null; funds: FundRow[]; levels: Levels;
  /** The plan of an ECM case: core services and the state's areas apply. */ ecm: boolean;
  plan: PlanRow; goals: GoalRow[]; team: TeamRow[]; lead: { name: string; phone: string | null } | null; versions: PlanVersion[]; domainCoverage: Array<{ key: string; label: string; state: 'goal' | 'no_need' | 'later' | 'missing'; /** Answers that show a need in this area. */ findings: Array<{ label: string; quote: string | null; path: string | null }>; ruled_out: boolean; reason: { reason: string; by_name: string; on: string } | null }>; problems: string[];
  words: { parts: Record<string, JSONContent[]>; suggestions: Array<{ id: string; by: string; mine: boolean; why: string | null; at: string }>; comments: Array<{ id: string; by: string; at: string; words: string; quote: string | null; mayResolve: boolean; replies: Array<{ id: string; by: string; at: string; words: string }> }> };
  head: { /** The first plan of the case is due on this day. */ due: string | null; enrolled: string | null; /** Who gets the plan when no reviewer is chosen. */ reviewer: string | null; agency: string; program: string | null; member: string | null; born: string | null; cin: string | null; payer: string | null; language: string | null; interpreter: boolean; lead: string | null; allergies: string | null };
  review: { due: string | null; overdue: boolean }; locked: boolean; can: { edit: boolean; approve: boolean }; tasksCreated?: number;
}
export interface EpisodePlans { plans: Array<PlanVersion & { start_date: string | null; review_due: string | null; author_id: string | null; member_signed_at: string | null; member_declined_signature: boolean | null }>; current: { id: string } | null; draft: { id: string } | null }
export interface DiffChange { field: string; from: unknown; to: unknown }
export interface DiffItem { lineage_id: string; [key: string]: unknown }
export interface DiffGroup { added: DiffItem[]; removed: DiffItem[]; changed: Array<{ lineage_id: string; title: string; changes: DiffChange[] }> }
export interface PlanCompare { from: { id: string; version: number; status?: string } | null; to: { id: string; version: number; status?: string }; diff: { plan: DiffChange[]; goals: DiffGroup; interventions: DiffGroup; unchanged: boolean } | null; message?: string }
export interface TemplateRow extends RecordRow {
  kind: 'goal' | 'intervention'; title: string; domain: string | null; problem: string | null; text: string; measurable: string | null; target_days: number | null; frequency: string | null; responsible_type: string | null;
  objectives: Objective[] | null; interventions: Array<{ description: string; frequency?: string | null; responsible_type?: string | null }> | null; core_services: string[] | null; status: string;
}

export const usePlan = (id: string | undefined) => useClinical<PlanView>(['care-plan', id], id ? `/care-plans/${id}` : null);
export const useEpisodePlans = (episodeId: string | undefined) => useClinical<EpisodePlans>(['episode-plans', episodeId], episodeId ? `/episodes/${episodeId}/care-plans` : null);

/** Saves one record through the generic record routes. */
export const saveRow = <T extends RecordRow>(object: string, id: string | undefined, values: Record<string, unknown>) =>
  id ? api<T>(`/api/o/${object}/${id}`, { method: 'PATCH', json: values }) : api<T>(`/api/o/${object}`, { json: values });
/** The id of the goal’s step at this place (from 0). A step of an older plan has none yet: saving the goal gives it one. */
export async function stepId(goal: Pick<GoalRow, 'id' | 'objectives'>, n: number): Promise<string | null> {
  const step = goal.objectives?.[n]; if (!step) return null; if (step.id) return step.id;
  return (await saveRow<GoalRow>('care_plan_goal', goal.id, { objectives: goal.objectives })).objectives?.[n]?.id ?? null;
}
/** The actions that stand under each step, and those that name none of the steps shown: none is left out. */
export function underSteps<A extends { step_id?: string | null }>(steps: Objective[], actions: A[]): { under: A[][]; other: A[] } {
  const under = steps.map((o) => actions.filter((a) => o.id && a.step_id === o.id));
  return { under, other: actions.filter((a) => !under.some((list) => list.includes(a))) };
}
export const removeRow = (object: string, id: string) => api<void>(`/api/o/${object}/${id}`, { method: 'DELETE' });
export const queryRows = <T extends RecordRow>(object: string, body: Record<string, unknown>) => api<{ records: T[]; total: number }>(`/api/o/${object}/query`, { json: body }).then((r) => r.records);

export const OBJECTIVE_STATUS = [{ value: 'not_started', label: 'Not started' }, { value: 'in_progress', label: 'In progress' }, { value: 'met', label: 'Met' }, { value: 'not_met', label: 'Not met' }];
export const PLAN_TONE: Record<string, Tone> = { active: 'good', in_review: 'info', returned: 'warn', draft: 'none', superseded: 'none', closed: 'none' };
/** The same thing missing on several goals is one line, and it leads to the first of them. */
export const gathered = (list: string[]): Array<{ words: string; first: string }> => {
  const by = new Map<string, string[]>(); for (const b of list) { const tail = /^“.*”: (.+)$/s.exec(b)?.[1] ?? b; by.set(tail, [...(by.get(tail) ?? []), b]); }
  return [...by].map(([tail, all]) => ({ first: all[0]!, words: all.length > 1 ? `${all.length} goals: ${tail}` : all[0]! }));
};
/** The lines a person sees for what is missing: one for each kind of thing, and one for the assessment, whatever it still needs. */
export const missingLines = (list: string[]): number => { const own = list.filter((w) => !/assessment/i.test(w)); return gathered(own).length + (own.length < list.length ? 1 : 0); };
/** How a plan can be given to the member without the website. */
export const SHARED_WAYS = ['Reviewed in person', 'Reviewed by phone', 'Reviewed by video', 'Printed copy given', 'Printed copy mailed'];
/** The place after all others. Older rows have no number and stand in the order they were made, after the numbered ones: a new one then has none either. */
export const lastPlace = (rows: Array<{ position: number | null }>): number | null => (rows.some((r) => r.position === null || r.position === undefined) ? null : Math.max(-1, ...rows.map((r) => Number(r.position))) + 1);
export const isOpenGoal = (goal: { status: string }) => !['met', 'discontinued'].includes(goal.status);
export const overdue = (day: string | null | undefined, today: string) => Boolean(day) && String(day).slice(0, 10) < today;
export const dayText = (value: unknown) => (value ? formatDate(value) : '');
/** Who does an action, in words. */
export function responsibleText(action: ActionRow, personName: (id: unknown) => string, typeLabel: (value: unknown) => string): string {
  if (action.responsible_type === 'staff') return action.responsible_user_name ?? (action.responsible_user_id ? personName(action.responsible_user_id) : 'Staff (unassigned)');
  return action.responsible_name ? `${action.responsible_name} (${typeLabel(action.responsible_type).toLowerCase()})` : typeLabel(action.responsible_type);
}
