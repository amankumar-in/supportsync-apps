// Shapes of the workflow, automation and approvals API (docs/api/workflow.md). Shared by every screen in this module.
import type { FilterOp } from '../../lib/types';

export type ConditionOp = FilterOp | 'changed' | 'changed_to' | 'changed_from';
export interface Condition { field: string; op: ConditionOp; value?: unknown }
export interface ConditionGroup { match: 'all' | 'any'; conditions: Array<Condition | ConditionGroup> }
export const isGroup = (c: Condition | ConditionGroup): c is ConditionGroup => 'conditions' in c;

export type SourceLabel = 'LAW' | 'PLAN' | 'SS' | 'TV' | 'AGENCY';
export type ClockUnit = 'calendar_days' | 'business_days' | 'working_days' | 'hours' | 'weeks' | 'months' | 'attempts';
export type Anchor = { type: 'workflow_started' | 'step_available' | 'previous_step_done' } | { type: 'step_done'; step: string } | { type: 'named'; name: string } | { type: 'date_field'; path: string } | { type: 'clock'; clock: string };

export interface Pool { teamId?: string; roleKey?: string; userIds?: string[]; queueId?: string; openLimit?: number }
export type AssigneeRule =
  | { type: 'record_owner' } | { type: 'triggering_user' } | { type: 'record_field'; field: string } | { type: 'user'; userId: string } | { type: 'responsibility'; role: string }
  | { type: 'round_robin'; pool: Pool } | { type: 'least_loaded'; pool: Pool }
  | { type: 'match'; pool: Pool; on: 'language' | 'county' | 'territory'; recordField: string; then?: 'round_robin' | 'least_loaded'; fallback?: AssigneeRule }
  | { type: 'supervisor_of'; of: AssigneeRule; fallback?: AssigneeRule };

/** One automatic action. `type` decides which other keys are used (see the contract, section 2). */
export interface Action { type: string; onlyIf?: ConditionGroup; [key: string]: unknown }

export interface Lane { key: string; name: string; description?: string; type: 'agency' | 'system' | 'payer' | 'regulator' | 'member' | 'partner' }
export type Resolver = Record<string, unknown> & { type?: string };
export interface Responsibility { key: string; label: string; description?: string; needsSetup?: boolean; resolve: Resolver[] }
/** What starts a phase by itself: a record that is saved, or a date that comes near. */
export interface PhaseTrigger { type: 'record_event' | 'date_field'; event?: NonNullable<Completion['event']>; path?: string; clock?: string; offsetDays?: number; conditions?: ConditionGroup }
export interface PhaseDef { key: string; n: number; title: string; summary?: string; mode: 'once' | 'ongoing' | 'repeatable'; entry: string[]; startsWith?: string; startTriggers?: PhaseTrigger[]; leadsTo?: string[] }
export interface ClockDef { edition?: string; confirmedOn?: string; warnDays?: number; key: string; name: string; amount: number | null; unit: ClockUnit; direction: 'after' | 'before'; anchor: Anchor | null; label: SourceLabel; text: string; sources?: string[]; confirmed: boolean; confirmationNote?: string; party?: 'agency' | 'plan' | 'state'; leadTimes?: number[]; roll?: string }
export interface Branch { to: string; label?: string; kind: 'flow' | 'loop_back' | 'reference'; when?: ConditionGroup; default?: boolean }
export interface EvidenceDef { key: string; label: string; type: 'text' | 'date' | 'attachment' | 'record' | 'checkbox' | 'yes_no' | 'choices'; required: boolean; saveTo?: string; help?: string; picklist?: string }
export interface DeadlineDef { clock?: string; amount?: number; unit?: ClockUnit; direction?: 'after' | 'before'; anchor?: Anchor; label?: SourceLabel; text?: string; confirmed?: boolean; variants?: Array<{ when: ConditionGroup; clock: string }> }
export interface Completion { mode: 'manual' | 'auto' | 'record_event' | 'field_value' | 'form_signed' | 'timer'; allowManual?: boolean; event?: { object: string; on: 'created' | 'updated' | 'any'; link?: string; conditions?: ConditionGroup }; field?: ConditionGroup; form?: string; approval?: string; /** A later record that could not be there without this work. */ proof?: { when: ConditionGroup; on?: string; skipTo?: string } }
export interface StepSource { labels: SourceLabel[]; confirmed: boolean; citations: Array<{ label: string; by?: string; text: string }>; sources: string[]; bestPractice?: string; humanSignature?: boolean; openItems?: string[] }
export interface StepDef {
  key: string; phase: string; title: string; description: string; kind: 'action' | 'decision' | 'document' | 'timer' | 'milestone'; lane: string; role?: string; alsoInvolves?: string[]; roleLabel?: string;
  informational?: boolean; routine?: boolean; exclusive?: boolean; entryConditions?: ConditionGroup; needed?: { when: ConditionGroup; because: string; again?: boolean }; completion: Completion; evidence?: EvidenceDef[]; deadline?: DeadlineDef;
  reminders?: number[]; escalation?: { afterDays: number; to: string }; source: StepSource; next: Branch[]; onEnter?: Action[]; onComplete?: Action[];
  task?: { create?: boolean; subject?: string; /** Asked once when its date has passed and nothing on file proves it. */ wasSent?: string; noLaterThan?: string; taskType?: string; priority?: string }; ends?: 'instance' | 'phase'; clock?: string; guidance?: string; layout?: { col: number; row: number };
}
export interface WorkflowBody {
  lanes: Lane[]; responsibilities: Responsibility[]; phases: PhaseDef[]; steps: StepDef[]; clocks: ClockDef[]; anchors?: Record<string, string>;
  context?: Array<{ alias: string; object: string; linkField?: string; sort?: unknown; filters?: unknown }>; start?: Array<{ when?: ConditionGroup; step?: string; skip?: boolean; note?: string }>;
  sources?: unknown; labelDefinitions?: unknown; notes?: unknown; meta?: unknown;
}
export interface Problem { level?: 'error' | 'warning'; code?: string; message: string; step?: string; clock?: string; phase?: string; [key: string]: unknown }

export interface DefinitionRow {
  id: string; key: string; name: string; description: string | null; subject_object: string; program_id: string | null; program_name: string | null; payer_id: string | null; payer_name: string | null;
  template_key: string | null; template_version?: string | null; status: 'active' | 'archived'; auto_start: boolean; published_version: number | null; draft_version: number | null; running: number; running_on_older_version: number; updated_at?: string;
}
export interface DefinitionDetail {
  definition: DefinitionRow;
  versions: Array<{ version: number; status: 'draft' | 'published' | 'retired'; notes: string | null; published_at?: string | null; publishedAt?: string | null; created_at?: string; updated_at?: string; [key: string]: unknown }>;
  published: { version: number; publishedAt: string; body: WorkflowBody } | null;
  /** Deadlines of the template or the published version that the agency may only make stricter. */
  lockedClocks: string[];
  draft: { version: number; updatedAt: string; notes: string | null; body: WorkflowBody; problems: Problem[] } | null;
}
export interface TemplateSummary { key: string; name: string; description: string; subject: string; programType: string | null; payerName: string | null; version: string; status: 'full' | 'skeleton'; phases: number; steps: number; clocks: number; unconfirmedSteps: number; unconfirmedClocks: number; installed: Array<{ definitionId: string; name: string; publishedVersion: number | null }> }

export type StepStatus = 'not_started' | 'available' | 'in_progress' | 'done' | 'skipped' | 'blocked';
export interface DeadlineView { planHolidays?: boolean | null; state?: 'running' | 'at_risk' | 'met' | 'missed' | 'stopped' | null; sourceWords?: string; edition?: string | null; version?: string | null; anchor?: { what: string; on: string | null } | null; was?: Array<{ date: string; replaced: string; passed: boolean; from: string | null }>; clock: string | null; name: string | null; date: string | null; confirmed: boolean; label: SourceLabel; text: string; party?: string | null; weekendsOnly?: boolean; overridden?: boolean; display: 'due' | 'not_confirmed' }
export interface StepView {
  id: string; key: string; phase: string; title: string; kind: StepDef['kind']; lane: string; laneName: string; laneType: Lane['type']; role: string | null; roleLabel: string | null; status: StepStatus; iteration: number;
  outcome: string | null; outcomes: string[]; owner: { id: string; name: string } | null; ownerNote: string | null; dueDate: string | null; target?: { date: string; basis: string | null; daysLeft: number; overdue: boolean } | null; dueAt: string | null; overdue: boolean; daysLeft: number | null; deadline: DeadlineView | null;
  /** Its answers are read from the records: nobody chooses one here. */
  byRecord?: boolean;
  /** “Was the assessment sent to CenCal?”: its date has passed and nothing on file proves it. Asked once. */
  asksSent?: string | null;
  ruleVersion?: string | null; taskId: string | null; routine: boolean; informational: boolean; labels: SourceLabel[]; confirmed: boolean; humanSignature: boolean; bestPractice: string | null; evidence: EvidenceDef[]; evidenceGiven: Record<string, unknown> | null;
  allowManual: boolean; open?: { label: string; path: string } | null; completionMode: Completion['mode']; waitingFor: string | null; availableAt: string | null; startedAt: string | null; completedAt: string | null; completedBy: { id: string; name: string } | null; completedVia: string | null;
  skipReason: string | null; blockedReason: string | null; note: string | null; next: Array<{ to: string; title: string | null; label?: string | null; kind: Branch['kind'] }>; phaseTitle: string | null; memberId: string | null; layout?: { col: number; row: number };
}
export interface PhaseView { key: string; n: number; title: string; summary: string | null; mode: PhaseDef['mode']; status: 'not_started' | 'active' | 'done'; run: number; counts: { total: number; done: number; skipped: number; open: number; overdue: number }; canStart: boolean; leadsTo: string[]; steps: StepView[] }
export interface DatedItem { stepId: string; stepKey: string; title: string; date: string | null; confirmed: boolean; label: SourceLabel; text: string; party: string | null; overdue: boolean; daysLeft: number | null; owner: { id: string; name: string } | null }
export interface ClockView { state?: 'running' | 'at_risk' | 'met' | 'missed' | 'stopped' | null; from?: string; sourceWords?: string; key: string; name: string; label: SourceLabel; text: string; confirmed: boolean; amount: number | null; unit: ClockUnit; direction: 'after' | 'before'; party: string | null; step: string | null; date: string | null; at?: string | null; display: 'rule' | 'not_confirmed' }
export interface Timeline {
  instance: { id: string; status: 'active' | 'completed' | 'cancelled'; definitionId: string; definitionName: string; version: number; latestVersion: number; newerVersionAvailable: boolean; subject: { object: string; id: string }; memberId: string | null; startedAt: string; completedAt: string | null; cancelledReason: string | null; startedAtStep: string | null };
  phases: PhaseView[]; current: StepView[]; overdue: StepView[]; upcoming: DatedItem[]; notConfirmed: DatedItem[]; clocks: ClockView[];
  lanes: Lane[]; responsibilities: Array<{ key: string; label: string; needsSetup?: boolean }>; labelDefinitions: Array<{ key: string; description: string; label?: string }> | Record<string, string>; notes: string[]; holidayListSetUp: boolean; canOverride: boolean;
}
export interface WorkflowEvent { id: string; step_key: string | null; type: string; actor_id: string | null; actor_name: string | null; at: string; detail: Record<string, unknown> | null }
export interface WorkItem { stepId: string; instanceId: string; stepKey: string; phase: string; title: string; kind: string; status: StepStatus; workflow: string; definitionId?: string; owner: { id: string; name: string } | null; dueDate: string | null; overdue: boolean; deadline: DeadlineView | null; taskId: string | null; availableAt?: string | null; blockedReason?: string | null; escalatedAt?: string | null; subject: { object: string; id: string; label: string }; memberId: string | null }

export type Trigger =
  | { type: 'record_created' } | { type: 'record_updated' } | { type: 'field_changed'; field: string; to?: unknown; from?: unknown } | { type: 'stage_changed'; to?: string; from?: string }
  | { type: 'date_reached'; field: string; offset?: { amount: number; unit: 'calendar_days' | 'business_days' | 'hours'; direction: 'before' | 'after' } }
  | { type: 'schedule'; frequency: 'daily' | 'weekly'; time: string; weekday?: number } | { type: 'inactivity'; days: number }
  | { type: 'record_deleted' } | { type: 'conditions_met' } | { type: 'platform_event'; event: string; form?: string } | { type: 'comment_added' } | { type: 'button'; label: string } | { type: 'incoming_call' };
export interface RuleSettings { entry?: 'every' | 'once' | 'not_waiting'; runAs?: { type: 'person' } | { type: 'access'; id: string }; tries?: number; runsPerHour?: number; messagesPerDay?: number; alertUserId?: string }
export interface OnFail { do: 'continue' | 'stop' | 'actions'; actions?: Action[] }
export interface RuleBody { trigger: Trigger; more?: Trigger[]; conditions?: ConditionGroup; actions: Action[]; otherwise?: Action[]; settings?: RuleSettings }
export interface Rule { id: string; name: string; description: string | null; object: string; category: 'automation' | 'assignment' | 'escalation'; enabled: boolean; version: number; body: RuleBody; run_count: number; last_run_at: string | null; last_status: string | null; triggerSummary: string; objectLabel: string; seed_key?: string | null; updated_at?: string; /** Runs that wait. */ waiting: number; next_version: number | null; activate_at: string | null; hasCallKey: boolean; callAddress: string | null }
export interface ActionResult { index: number; type: string; status: 'would_do' | 'done' | 'skipped' | 'failed' | string; detail: string; data?: unknown; /** Ran after a failure. */ after?: boolean }
export interface TestResult { /** Fields the tester may not read, so the real result can differ. */ unseen?: string[]; status: 'dry_run' | 'conditions_not_met'; conditionsMet: boolean; conditions: Array<{ field: string; op: string; expected: unknown; actual: unknown; passed: boolean }>; results: ActionResult[]; triggerNote: string | null }
export interface RuleRun { id: string; rule_id: string; rule_name: string; rule_version: number; object: string; record_id: string | null; trigger_type: string; status: string; dry_run: boolean; started_at: string; finished_at: string | null; steps: ActionResult[]; error: string | null; resume_at: string | null; record_name: string | null; triggered_by_name: string | null; rerun_of: string | null; ran_again: boolean }
export interface MessageTemplate { id: string; name: string; channel: 'email' | 'sms' | 'any'; subject?: string | null; body: string; approved: boolean | null }

export type Approver = { type: 'agency_role'; roleKey: string } | { type: 'user'; userId: string } | { type: 'supervisor_of_submitter' } | { type: 'supervisor_of_owner' } | { type: 'record_field'; field: string } | { type: 'team_lead' };
export interface ProcessBody { entry?: ConditionGroup; steps: Array<{ label: string; approver: Approver; require?: 'any' | 'all' }>; lockFields: string[]; onSubmit?: Action[]; onApprove?: Action[]; onReject?: Action[]; gate?: { field: string; values: string[] } }
export interface ApprovalProcess { id: string; key: string; name: string; description: string | null; object: string; enabled: boolean; body?: ProcessBody; updated_at?: string; /** The fields a request locks, for everybody who may ask. */ locks?: string[]; /** Who decides is a fixed rule of the product. */ fixed?: boolean }
export interface ApprovalRequest {
  id: string; process_id: string; object: string; record_id: string; record_label: string; status: 'pending' | 'approved' | 'rejected' | 'recalled'; current_step: number;
  steps: Array<{ index: number; label: string; approverIds: string[]; require: 'any' | 'all'; status: string; decisions: Array<{ by: string; byName: string; at: string; decision: string; comment: string | null }> }>;
  lock_fields: string[]; submitted_by: string; submitted_by_name: string; submitted_at: string; comment: string | null; completed_at: string | null; process_name?: string;
}

export interface BuilderObject { key: string; label: string; plural: string; stageField: string | null; /** Why a rule may not delete its records. */ noDelete?: string | null; fields: Array<{ key: string; label: string; type: string; picklist: string | null; ref: string | null; ruleRefuses?: boolean; refusedValues?: string[]; notInNotice?: boolean }> }
export interface BuilderOptions {
  stepKinds: string[]; stepStatuses: string[]; sourceLabels: Array<{ key: SourceLabel; description: string; label?: string }>; clockUnits: ClockUnit[]; conditionOps: string[];
  completionModes: Array<{ key: string; label: string }>; anchors: Array<Record<string, string>>; actionTypes: Array<{ key: string; label: string; [key: string]: unknown }>; triggerTypes: Array<{ key: string; label: string; [key: string]: unknown }>;
  assigneeRules: Array<{ key: string; label: string; [key: string]: unknown }>; objects: BuilderObject[]; picklists: Array<{ key: string; label: string; options: Array<{ value: string; label: string }> }>;
  people: Array<{ id: string; name: string; roleKey: string; teamId: string | null }>; teams: Array<{ id: string; name: string }>; roles: Array<{ key: string; name: string }>; messageTemplates: MessageTemplate[]; documentTemplates: Array<{ id: string; name: string }>; workflows: Array<{ key: string; name: string; object: string }>; forms: Array<{ key: string; name: string; group: string }>; queues: Array<{ id: string; name: string }>;
  approvals: Array<{ key: string; name: string; object: string }>; signTemplates: Array<{ id: string; name: string }>; rules: Array<{ id: string; name: string; object: string; enabled: boolean }>; destinations: Array<{ id: string; name: string; active: boolean }>;
  events: Array<{ key: string; label: string; object: string; form: boolean }>;
}

/** Plain words for the source labels. The server sends longer descriptions in `labelDefinitions`. */
export const SOURCE_LABELS: Record<SourceLabel, { text: string; color: string }> = {
  LAW: { text: 'Law or DHCS policy', color: 'purple' }, PLAN: { text: 'Plan document', color: 'blue' }, SS: { text: 'Agency setting', color: 'cyan' }, TV: { text: 'Not confirmed', color: 'orange' }, AGENCY: { text: 'Agency setting', color: 'cyan' },
};
