export type Call = <T>(path: string, init?: RequestInit & { json?: unknown }) => Promise<T>;
export type Side = 'client' | 'supportsync';
export type TaskStatus = 'not_started' | 'in_progress' | 'done' | 'not_needed';
export interface Task { id: string; stage: string; title: string; description: string | null; side: Side; link: string | null; auto_key: string | null; required: boolean; assignee_name: string | null; assignee_email: string | null; due_on: string | null; status: TaskStatus; completed_at: string | null; completed_by: string | null; automatic: boolean }
export interface Project { id: string; agency_id: string; agency_name: string; status: 'active' | 'on_hold' | 'complete'; started_on: string; target_on: string | null; owner_id: string | null; owner_name: string | null; contact_name: string | null; contact_email: string | null; hold_reason: string | null; health: 'on_track' | 'at_risk' | 'late' | 'complete'; done: number; total: number; late: number; late_client: number; stage: string | null; next: Task | null; today: string }
export interface Note { id: string; task_id: string | null; at: string; by_name: string; side: Side; internal: boolean; body: string }
export interface ProjectView { project: Project; tasks: Task[]; notes: Note[]; link: string | null; questionnaire?: QuestionnaireView; handover?: { organization: string | null; items: Array<[string, string]> } | null }

export interface Option { value: string; label: string }
export interface Question { id: string; section: string; text: string; why: string; type: 'text' | 'list' | 'yes_no' | 'yes_no_unsure' | 'per_plan' | 'file' | 'number' | 'table'; required: boolean; blocksGoLive: boolean; options?: Option[]; columns?: Array<{ key: string; label: string }>; standard: boolean }
export interface Answer { questionId: string; value: unknown; byName: string; via: string; at: string }
export interface QuestionnaireView {
  compliance: Array<{ key: string; label: string; questionId: string; answer: unknown; on: boolean; note: string }>;
  questions: Question[]; sections: string[]; selectedPlans: string[]; answers: Record<string, Answer>; assignments: Record<string, { name: string; email?: string | null } | null>;
  scorecard: { sections: Array<{ section: string; required: number; answered: number; percent: number }>; blockers: Array<{ questionId: string; question: string; reason: 'not_answered' | 'answered_no' | 'open_for_plans'; text: string }>; readyForGoLiveReview: boolean };
  plans: Option[]; programs: Option[];
}

export type FactKey = 'contract' | 'route' | 'users';
export interface Fact { status: 'unknown' | 'confirmed'; documentRef: string | null; by?: string | null; at?: string | null; note?: string | null }
export interface Cell {
  id: string; agencyId: string; agencyName: string; planName: string; program: string; programName: string; level: 0 | 1 | 2 | 3; levelName: string; steps: Array<{ level: number; name: string; met: boolean; missing: string[] }>; capped: string | null; facts: Record<FactKey, Fact>;
  goLive: { status: 'in_progress' | 'approved' | 'reopened'; statusLabel: string; production: 'hold' | 'on'; live: boolean; checked: number; total: number; approvals: { agency: { name: string; at: string } | null; supportsync: { name: string; at: string } | null } };
}
export interface PlanTerm { key: string; label: string; value: string | null; confirmed: boolean; documentRef: string | null; locks: string; path: string | null }
export interface PlanRoute { transaction: string; label: string; way: string | null; stage: string; active: boolean; path: string | null }
/** A plan and program on the agency's setup list: what is open, what is locked by it and what to do next. */
export interface SetupCell extends Cell { researchLabel: string; open: string[]; locked: string[]; openRules: number; next: { text: string; who: 'agency' | 'supportsync'; path: string | null } | null }
export interface CellDetail { terms: PlanTerm[]; routes: PlanRoute[]; openRules: number; rulesPath: string | null; cell: Cell; approver: string | null; intact: boolean; /** The parts of the member texts without approved Spanish. */ spanish_missing?: string[]; formsReview?: string | null; items: Array<{ id: string; area: string; item: string; owner: 'agency' | 'supportsync' | 'both'; evidence: string; check: { by: string; at: string; evidenceRef: string } | null }>; levels: Array<{ at: string; from_level: number; to_level: number; reason: string; by_name: string }> }
export interface CellRequest { id: string; agency_id: string; agency_name?: string; plan_id: string; program: string; note: string | null; requested_by_name: string | null; requested_at: string; status: string }

export const STATUS_LABEL: Record<TaskStatus, string> = { not_started: 'Not started', in_progress: 'In progress', done: 'Done', not_needed: 'Not needed' };
export const HEALTH: Record<Project['health'], { label: string; color: string }> = { on_track: { label: 'On track', color: 'green' }, at_risk: { label: 'At risk', color: 'gold' }, late: { label: 'Late', color: 'red' }, complete: { label: 'Complete', color: 'default' } };
export interface LegalTemplate { key: string; title: string; version: string; body: string; problems: string[]; approval: { approvedOn: string; lawyerName: string | null; reference: string | null; recordedByName?: string | null } | null; usableWithMembers: boolean }
