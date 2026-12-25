// The shape of a workflow definition, an automation rule and an approval process. Everything here is
// data an agency can change in the visual builder; nothing about a particular plan or program is
// written into the engine.
import { z } from 'zod';

// ---------- Conditions (shared by workflows, automation and approvals) ----------

export const conditionOps = ['eq', 'ne', 'contains', 'not_contains', 'starts_with', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_empty', 'is_not_empty', 'relative', 'changed', 'changed_to', 'changed_from'] as const;
export type ConditionOp = (typeof conditionOps)[number];

export interface Condition { field: string; op: ConditionOp; value?: unknown }
export interface ConditionGroup { match: 'all' | 'any'; conditions: Array<Condition | ConditionGroup> }

const conditionSchema: z.ZodType<Condition> = z.object({ field: z.string().min(1).max(120), op: z.enum(conditionOps), value: z.unknown().optional() });
export const conditionGroupSchema: z.ZodType<ConditionGroup> = z.lazy(() =>
  z.object({ match: z.enum(['all', 'any']), conditions: z.array(z.union([conditionSchema, conditionGroupSchema])).max(50) }),
);

// ---------- Sources and clocks ----------

/** LAW, PLAN, SS and TV come from the research dataset; AGENCY marks a value the agency set itself. */
export const sourceLabels = ['LAW', 'PLAN', 'SS', 'TV', 'AGENCY'] as const;
export type SourceLabel = (typeof sourceLabels)[number];

export const labelDefinitions: Record<SourceLabel, string> = {
  LAW: 'A statute, regulation, All Plan Letter or DHCS policy document is the source. Counsel should review.',
  PLAN: 'A health plan public document is the source. To be confirmed against the agency’s executed contract.',
  SS: 'SupportSync default.',
  TV: 'Not confirmed. SupportSync doesn’t treat it as a rule.',
  AGENCY: 'Set by the agency.',
};

export const clockUnits = ['calendar_days', 'business_days', 'working_days', 'hours', 'weeks', 'months', 'attempts'] as const;
export type ClockUnit = (typeof clockUnits)[number];

export type Anchor =
  | { type: 'workflow_started' }
  | { type: 'step_available' }
  | { type: 'previous_step_done' }
  | { type: 'step_done'; step: string }
  /** A named moment the definition maps to a date field: referral_received, assignment, enrollment, authorization_decision. */
  | { type: 'named'; name: string }
  /** A date or date-time field, e.g. "authorization.end_date" or "subject.enrolled_on". */
  | { type: 'date_field'; path: string }
  | { type: 'clock'; clock: string };

const anchorSchema: z.ZodType<Anchor> = z.union([
  z.object({ type: z.literal('workflow_started') }), z.object({ type: z.literal('step_available') }), z.object({ type: z.literal('previous_step_done') }),
  z.object({ type: z.literal('step_done'), step: z.string() }), z.object({ type: z.literal('named'), name: z.string() }),
  z.object({ type: z.literal('date_field'), path: z.string() }), z.object({ type: z.literal('clock'), clock: z.string() }),
]);

/** A named deadline. Lengths that are not confirmed are kept as data and shown as "not confirmed"; they never drive an overdue flag. */
export interface ClockDef {
  key: string;
  name: string;
  /** Null when the source gives no usable length (the text is still shown). */
  amount: number | null;
  unit: ClockUnit;
  direction: 'after' | 'before';
  anchor: Anchor | null;
  label: SourceLabel;
  /** The source's own words. */
  text: string;
  sources?: string[];
  confirmed: boolean;
  /** Where the agency recorded the confirmation (contract clause, email reference). */
  confirmationNote?: string;
  /** The edition of the source that was read, and the day somebody confirmed it. */
  edition?: string;
  confirmedOn?: string;
  /** Days before the date from which the deadline is at risk. */
  warnDays?: number;
  /** Who the deadline binds: the agency, the plan or the state. */
  party?: 'agency' | 'plan' | 'state';
  /** Step this clock was read from. */
  step?: string;
  /** Extra reminder lead times in days that belong to this clock (for example 30, 14 and 7). */
  leadTimes?: number[];
  roll?: 'none' | 'next_business_day' | 'previous_business_day';
}

export const clockSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/), name: z.string().min(1).max(160), amount: z.number().min(0).max(10000).nullable(), unit: z.enum(clockUnits),
  direction: z.enum(['after', 'before']), anchor: anchorSchema.nullable(), label: z.enum(sourceLabels), text: z.string().max(2000), sources: z.array(z.string()).optional(),
  confirmed: z.boolean(), confirmationNote: z.string().max(500).optional(), edition: z.string().max(200).optional(), confirmedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), warnDays: z.number().int().min(0).max(365).optional(), party: z.enum(['agency', 'plan', 'state']).optional(), step: z.string().optional(),
  leadTimes: z.array(z.number().int().min(0).max(365)).max(10).optional(), roll: z.enum(['none', 'next_business_day', 'previous_business_day']).optional(),
});

export interface DeadlineRule {
  /** Use a named clock from the definition… */
  clock?: string;
  /** …or give the rule here. */
  amount?: number;
  unit?: ClockUnit;
  direction?: 'after' | 'before';
  anchor?: Anchor;
  label?: SourceLabel;
  text?: string;
  confirmed?: boolean;
  /** A different clock when a condition holds, e.g. expedited requests. First match wins. */
  variants?: Array<{ when: ConditionGroup; clock: string }>;
}

const deadlineSchema = z.object({
  clock: z.string().optional(), amount: z.number().min(0).max(10000).optional(), unit: z.enum(clockUnits).optional(), direction: z.enum(['after', 'before']).optional(),
  anchor: anchorSchema.optional(), label: z.enum(sourceLabels).optional(), text: z.string().max(1000).optional(), confirmed: z.boolean().optional(),
  variants: z.array(z.object({ when: conditionGroupSchema, clock: z.string() })).max(10).optional(),
});

// ---------- Who does the work ----------

/** How a responsibility on a step ("Lead Care Manager") becomes a person. Tried in order until one gives a person. */
export type Resolver =
  | { type: 'field'; path: string }
  | { type: 'agency_role'; roleKey: string; pick?: 'least_loaded' | 'round_robin' | 'first' }
  | { type: 'team'; teamId: string; pick?: 'least_loaded' | 'round_robin' | 'first' }
  | { type: 'users'; userIds: string[]; pick?: 'least_loaded' | 'round_robin' | 'first' }
  | { type: 'supervisor_of'; role: string }
  | { type: 'responsibility'; role: string }
  | { type: 'team_lead_of'; role: string };

const pickSchema = z.enum(['least_loaded', 'round_robin', 'first']).optional();
const resolverSchema: z.ZodType<Resolver> = z.union([
  z.object({ type: z.literal('field'), path: z.string() }), z.object({ type: z.literal('agency_role'), roleKey: z.string(), pick: pickSchema }),
  z.object({ type: z.literal('team'), teamId: z.string(), pick: pickSchema }), z.object({ type: z.literal('users'), userIds: z.array(z.string()).max(200), pick: pickSchema }),
  z.object({ type: z.literal('supervisor_of'), role: z.string() }), z.object({ type: z.literal('responsibility'), role: z.string() }), z.object({ type: z.literal('team_lead_of'), role: z.string() }),
]);

export interface ResponsibilityDef {
  key: string;
  label: string;
  description?: string;
  resolve: Resolver[];
  /** True while the agency has not yet said who holds this responsibility (work falls to the fallback and says so). */
  needsSetup?: boolean;
}

export interface LaneDef { key: string; name: string; description?: string; type: 'agency' | 'system' | 'payer' | 'regulator' | 'member' | 'partner' }

// ---------- Actions (shared with automation rules) ----------

export type AssigneeRule =
  | { type: 'user'; userId: string }
  | { type: 'record_owner' }
  | { type: 'record_field'; field: string }
  | { type: 'responsibility'; role: string }
  | { type: 'triggering_user' }
  | { type: 'supervisor_of'; of: AssigneeRule; fallback?: AssigneeRule }
  | { type: 'round_robin'; pool: Pool }
  | { type: 'least_loaded'; pool: Pool }
  /** Picks the person in the pool whose languages or territory match the record; falls back when nobody matches. */
  | { type: 'match'; pool: Pool; on: 'language' | 'county' | 'territory'; recordField: string; then?: 'round_robin' | 'least_loaded'; fallback?: AssigneeRule };

/** People who are off are always left out. `openLimit`: nobody with this many open records of the type gets another. */
export interface Pool { teamId?: string; roleKey?: string; userIds?: string[]; queueId?: string; openLimit?: number }

const poolSchema = z.object({ teamId: z.string().optional(), roleKey: z.string().optional(), userIds: z.array(z.string()).max(200).optional(), queueId: z.string().uuid().optional(), openLimit: z.number().int().min(1).max(10000).optional() });
export const assigneeRuleSchema: z.ZodType<AssigneeRule> = z.lazy(() => z.union([
  z.object({ type: z.literal('user'), userId: z.string() }), z.object({ type: z.literal('record_owner') }), z.object({ type: z.literal('record_field'), field: z.string() }),
  z.object({ type: z.literal('responsibility'), role: z.string() }), z.object({ type: z.literal('triggering_user') }), z.object({ type: z.literal('supervisor_of'), of: assigneeRuleSchema, fallback: assigneeRuleSchema.optional() }),
  z.object({ type: z.literal('round_robin'), pool: poolSchema }), z.object({ type: z.literal('least_loaded'), pool: poolSchema }),
  z.object({ type: z.literal('match'), pool: poolSchema, on: z.enum(['language', 'county', 'territory']), recordField: z.string(), then: z.enum(['round_robin', 'least_loaded']).optional(), fallback: assigneeRuleSchema.optional() }),
]));

export interface Duration { amount: number; unit: 'minutes' | 'hours' | 'calendar_days' | 'business_days' | 'weeks' }
const durationSchema = z.object({ amount: z.number().min(0).max(100000), unit: z.enum(['minutes', 'hours', 'calendar_days', 'business_days', 'weeks']) });

export type Action =
  | { type: 'create_task'; subject: string; description?: string; assignTo?: AssigneeRule; dueIn?: Duration; priority?: string; taskType?: string; onlyIf?: ConditionGroup }
  | { type: 'update_fields'; target?: string; values: Record<string, unknown>; onlyIf?: ConditionGroup }
  | { type: 'change_stage'; stage: string; target?: string; onlyIf?: ConditionGroup }
  | { type: 'assign_owner'; field?: string; rule: AssigneeRule; onlyIf?: ConditionGroup }
  /** The record waits in a team queue, with no owner, until someone accepts it. */
  | { type: 'assign_queue'; queueId: string; onlyIf?: ConditionGroup }
  | { type: 'notify'; to: AssigneeRule; title: string; body?: string; onlyIf?: ConditionGroup }
  | { type: 'queue_message'; channel: 'email' | 'sms'; to: string; templateId?: string; templateName?: string; onlyIf?: ConditionGroup }
  | { type: 'create_record'; object: string; values: Record<string, unknown>; onlyIf?: ConditionGroup }
  | { type: 'start_workflow'; definitionKey: string; onlyIf?: ConditionGroup }
  /** `templateKey` is how older rules named the letter; new ones keep the template itself. */
  | { type: 'generate_document'; templateId?: string; templateKey?: string; title?: string; onlyIf?: ConditionGroup }
  /** `destinationId` names a registered destination (destinations.ts). `url` alone is how older rules named it. */
  | { type: 'webhook'; destinationId?: string; url?: string; event?: string; onlyIf?: ConditionGroup }
  | { type: 'delete_record'; onlyIf?: ConditionGroup }
  | { type: 'start_approval'; processKey: string; comment?: string; onlyIf?: ConditionGroup }
  | { type: 'request_signature'; templateId: string; onlyIf?: ConditionGroup }
  | { type: 'run_rule'; ruleId: string; onlyIf?: ConditionGroup }
  // On a task only.
  | { type: 'add_subtasks'; subjects: string[]; assignTo?: AssigneeRule; onlyIf?: ConditionGroup }
  | { type: 'add_comment'; body: string; onlyIf?: ConditionGroup }
  | { type: 'add_follower'; who: AssigneeRule; onlyIf?: ConditionGroup }
  | { type: 'set_due_date'; dueIn: Duration; from?: 'now' | 'due_date'; onlyIf?: ConditionGroup }
  | { type: 'move_section'; section: 'recent' | 'today' | 'upcoming' | 'later'; onlyIf?: ConditionGroup }
  | { type: 'wait'; duration: Duration };
export type ActionType = Action['type'];
/** What happens when an action of a rule fails for good: the next action (as always before), nothing more, or other actions first and then nothing more. */
export interface OnFail { do: 'continue' | 'stop' | 'actions'; actions?: Action[] }
export const onFailOf = (action: Action): OnFail => (action as { onFail?: OnFail }).onFail ?? { do: 'continue' };

const onFailSchema: z.ZodType<OnFail> = z.lazy(() => z.object({ do: z.enum(['continue', 'stop', 'actions']), actions: z.array(actionSchema).max(10).optional() }));
const onlyIf = { onlyIf: conditionGroupSchema.optional(), onFail: onFailSchema.optional() };
const text = (max: number) => z.string().min(1).max(max);
/** What is still missing in the messages among these actions. A saved draft may have gaps; a rule or a published workflow may not. */
export function messageProblems(actions: Action[] | undefined): string[] {
  return (actions ?? []).flatMap((a) => (a.type === 'generate_document' ? (a.templateId || a.templateKey ? [] : ['Choose a document template for each document.']) : a.type !== 'queue_message' ? [] : a.to === 'owner' ? ['Use “Send notification” to notify a colleague. Messages are only for people outside your staff.'] : a.templateId || a.templateName ? [] : ['Choose a message template for each message.']));
}
export const actionSchema: z.ZodType<Action> = z.union([
  z.object({ type: z.literal('create_task'), subject: text(255), description: z.string().max(5000).optional(), assignTo: assigneeRuleSchema.optional(), dueIn: durationSchema.optional(), priority: z.string().max(40).optional(), taskType: z.string().max(40).optional(), ...onlyIf }),
  z.object({ type: z.literal('update_fields'), target: z.string().max(60).optional(), values: z.record(z.string(), z.unknown()), ...onlyIf }),
  z.object({ type: z.literal('change_stage'), stage: text(80), target: z.string().max(60).optional(), ...onlyIf }),
  z.object({ type: z.literal('assign_owner'), field: z.string().max(60).optional(), rule: assigneeRuleSchema, ...onlyIf }),
  z.object({ type: z.literal('assign_queue'), queueId: z.string().uuid(), ...onlyIf }),
  z.object({ type: z.literal('notify'), to: assigneeRuleSchema, title: text(200), body: z.string().max(2000).optional(), ...onlyIf }),
  z.object({ type: z.literal('queue_message'), channel: z.enum(['email', 'sms']), to: text(200), templateId: z.uuid().optional(), templateName: z.string().max(120).optional(), ...onlyIf }),
  z.object({ type: z.literal('create_record'), object: text(60), values: z.record(z.string(), z.unknown()), ...onlyIf }),
  z.object({ type: z.literal('start_workflow'), definitionKey: text(120), ...onlyIf }),
  z.object({ type: z.literal('generate_document'), templateId: z.uuid().optional(), templateKey: z.string().max(120).optional(), title: z.string().max(200).optional(), ...onlyIf }),
  z.object({ type: z.literal('webhook'), destinationId: z.uuid().optional(), url: z.string().url().max(500).optional(), event: z.string().max(80).optional(), ...onlyIf }),
  z.object({ type: z.literal('delete_record'), ...onlyIf }),
  z.object({ type: z.literal('start_approval'), processKey: text(120), comment: z.string().max(1000).optional(), ...onlyIf }),
  z.object({ type: z.literal('request_signature'), templateId: z.uuid(), ...onlyIf }),
  z.object({ type: z.literal('run_rule'), ruleId: z.uuid(), ...onlyIf }),
  z.object({ type: z.literal('add_subtasks'), subjects: z.array(text(255)).min(1).max(30), assignTo: assigneeRuleSchema.optional(), ...onlyIf }),
  z.object({ type: z.literal('add_comment'), body: text(2000), ...onlyIf }),
  z.object({ type: z.literal('add_follower'), who: assigneeRuleSchema, ...onlyIf }),
  z.object({ type: z.literal('set_due_date'), dueIn: durationSchema, from: z.enum(['now', 'due_date']).optional(), ...onlyIf }),
  z.object({ type: z.literal('move_section'), section: z.enum(['recent', 'today', 'upcoming', 'later']), ...onlyIf }),
  z.object({ type: z.literal('wait'), duration: durationSchema }),
]);

// ---------- Workflow definition ----------

export const stepKinds = ['action', 'decision', 'document', 'timer', 'milestone'] as const;
export type StepKind = (typeof stepKinds)[number];
export const stepStatuses = ['not_started', 'available', 'in_progress', 'done', 'skipped', 'blocked'] as const;
export type StepStatus = (typeof stepStatuses)[number];

export interface EventMatch {
  object: string;
  on: 'created' | 'updated' | 'any';
  /** How the record is tied to the workflow's subject: a lookup field on it (default "<subject>_id"), or "member" for the same member. */
  link?: string;
  conditions?: ConditionGroup;
}
const eventMatchSchema = z.object({ object: text(60), on: z.enum(['created', 'updated', 'any']), link: z.string().max(60).optional(), conditions: conditionGroupSchema.optional() });

/** `on`: the date of the proof, for the day on which the step counts as done. `skipTo`: the step is no longer needed and the case goes on there; without it the step counts as done. */
export interface Proof { when: ConditionGroup; on?: string; skipTo?: string }
export interface Completion {
  mode: 'manual' | 'auto' | 'record_event' | 'field_value' | 'form_signed' | 'timer';
  /** A person may also check the step off by hand (default true for manual, false for auto). */
  allowManual?: boolean;
  /** In plain words, what completes the step (shown as what it is waiting for). */
  note?: string;
  event?: EventMatch;
  field?: ConditionGroup;
  /** In a later round this stands in place of `field`: the denial that sent a request back does not finish the next request. */
  fieldAgain?: ConditionGroup;
  /** What proves that this work is behind the case although its own record is missing: the plan's decision proves that the referral was sent. Used only for a fact that cannot be true otherwise. */
  proof?: Proof;
  /** Its record finishes the step, and a person may say that it is done too, because the work can be sent another way. */
  orByPerson?: boolean;
  /** Key of the form that must be signed. */
  form?: string;
  /** Key of an approval process: when a request for the record is decided, the step is answered with it. */
  approval?: string;
}

/** Something a person gives to finish a step. A yes_no is a question answered Yes or No (No is an answer, not a blank).
 *  saveTo names a field on the workflow's record that the answer is written to, so later steps and screens use it. */
export interface EvidenceDef { key: string; label: string; type: 'text' | 'date' | 'attachment' | 'record' | 'checkbox' | 'yes_no' | 'choices'; required: boolean; saveTo?: string; help?: string; picklist?: string }

export interface Branch {
  to: string;
  label?: string;
  /** flow: normal path. loop_back: returns to an earlier step and runs it again. reference: shown in the chart, never followed. */
  kind: 'flow' | 'loop_back' | 'reference';
  when?: ConditionGroup;
  default?: boolean;
  /** The record must have changed since the step was last answered, or since its phase started: a request returned in the last round does not answer this one. */
  fresh?: boolean;
}

export interface Citation { label: SourceLabel; by?: string; text: string }

export interface StepSource {
  labels: SourceLabel[];
  /** False when the method on this step is still to be verified. The step is then guidance, not a rule. */
  confirmed: boolean;
  citations: Citation[];
  /** Codes of the official sources in the definition's source list. */
  sources: string[];
  /** A best-practice default shown as the main path until the plan confirms the method. */
  bestPractice?: string;
  humanSignature?: boolean;
  openItems?: string[];
}

export interface StepDef {
  key: string;
  phase: string;
  title: string;
  description: string;
  kind: StepKind;
  lane: string;
  /** Responsibility that owns the step (key in the definition's responsibilities). */
  role?: string;
  alsoInvolves?: string[];
  /** The role as the source wrote it. */
  roleLabel?: string;
  /** Shown in the chart for context; never becomes work (standards, side inputs). */
  informational?: boolean;
  /** Part of a standing routine in an ongoing phase: listed, not ticked off. */
  routine?: boolean;
  entryConditions?: ConditionGroup;
  /** Only some cases have this step. While it is not needed it is left out of the list, and a case that reaches it goes on by itself. `because` says why. `again`: a record that makes it needed later brings the step back. */
  needed?: { when: ConditionGroup; because: string; again?: boolean };
  completion: Completion;
  evidence?: EvidenceDef[];
  deadline?: DeadlineRule;
  /** Days before the due date to remind the owner. */
  reminders?: number[];
  escalation?: { afterDays: number; to: string };
  source: StepSource;
  next: Branch[];
  onEnter?: Action[];
  onComplete?: Action[];
  /** `unsent`: an approval that nobody asked for yet is no work for its reviewer. Its lead is asked for this instead ("Send the renewal packet for approval"). */
  /** `wasSent`: nothing on file proves this sending and its date has passed. The person is then asked this, once ("Was the assessment sent to CenCal?"), instead of being told to send it again. */
  task?: { create: boolean; subject?: string; unsent?: string; wasSent?: string; /** The date of the case that is the task's due date, such as `subject.care_plan_due`: the agency's own target counts only while the case has none. */ noLaterThan?: string; taskType?: string; priority?: string };
  /** Outcomes exclude each other even though the step is not drawn as a decision (a hold that is resolved or not). */
  exclusive?: boolean;
  /** Moot once later work is recorded (planning a first contact, asking whether more documents are needed). Without this,
   *  an open step waits for its own record or a person, whatever has been done after it. */
  passable?: boolean;
  /** A question the records cannot always answer: a person's answer counts unless a record says otherwise. */
  asks?: boolean;
  /** Completing this step ends the whole workflow or just its phase. */
  ends?: 'instance' | 'phase';
  /** Clock this step shows (timer steps). */
  clock?: string;
  /** Everything else the source says about the step, kept word for word. */
  guidance?: Record<string, unknown>;
  layout?: { col?: number; row?: number };
}

export interface PhaseStartTrigger {
  type: 'record_event' | 'date_field';
  event?: EventMatch;
  /** date_field: start the phase when this date is within the clock's lead time. */
  path?: string;
  clock?: string;
  offsetDays?: number;
  conditions?: ConditionGroup;
}

export interface PhaseDef {
  key: string;
  n: number;
  title: string;
  summary?: string;
  /** once: runs through one time. ongoing: a standing routine with no end. repeatable: can be started again (reauthorization, transitions). */
  mode: 'once' | 'ongoing' | 'repeatable';
  entry: string[];
  /** Ongoing phases that start together with this one. */
  startsWith?: string;
  startTriggers?: PhaseStartTrigger[];
  lifecycleItems?: string[];
  leadsTo?: string[];
}

export interface ContextAlias {
  alias: string;
  object: string;
  /** Lookup on that record type pointing at the subject (default "<subject>_id"). */
  linkField?: string;
  sort?: { field: string; dir: 'asc' | 'desc' };
  filters?: Condition[];
}

export interface StartRule { when?: ConditionGroup; step?: string; skip?: boolean; note?: string }

export interface WorkflowBody {
  lanes: LaneDef[];
  responsibilities: ResponsibilityDef[];
  phases: PhaseDef[];
  steps: StepDef[];
  clocks: ClockDef[];
  /** Named anchors → date field paths. */
  anchors: Record<string, string>;
  /** Related records conditions and merge fields can read ("authorization.status"). */
  context: ContextAlias[];
  /** Where to begin, checked in order (lets a workflow start in the middle for a case that is already under way). */
  start: StartRule[];
  sources?: Record<string, { publisher: string; title: string; url: string; checked?: string }>;
  labelDefinitions?: Record<string, string>;
  notes?: string[];
  meta?: Record<string, unknown>;
}

const sourceLabelSchema = z.enum(sourceLabels);
const branchSchema = z.object({ to: z.string(), label: z.string().max(120).optional(), kind: z.enum(['flow', 'loop_back', 'reference']), when: conditionGroupSchema.optional(), default: z.boolean().optional(), fresh: z.boolean().optional() });
const completionSchema = z.object({ mode: z.enum(['manual', 'auto', 'record_event', 'field_value', 'form_signed', 'timer']), allowManual: z.boolean().optional(), note: z.string().max(400).optional(), event: eventMatchSchema.optional(), field: conditionGroupSchema.optional(), fieldAgain: conditionGroupSchema.optional(), proof: z.object({ when: conditionGroupSchema, on: z.string().max(80).optional(), skipTo: z.string().max(80).optional() }).optional(), orByPerson: z.boolean().optional(), form: z.string().max(120).optional(), approval: z.string().max(120).optional() });
const keySchema = z.string().regex(/^[a-z][a-z0-9_]*$/, 'Use lowercase letters, numbers and underscores.').max(80);

export const stepSchema = z.object({
  key: keySchema, phase: z.string(), title: text(300), description: z.string().max(5000).default(''), kind: z.enum(stepKinds), lane: z.string(),
  role: z.string().optional(), alsoInvolves: z.array(z.string()).optional(), roleLabel: z.string().max(200).optional(), informational: z.boolean().optional(), routine: z.boolean().optional(),
  entryConditions: conditionGroupSchema.optional(), needed: z.object({ when: conditionGroupSchema, because: text(200), again: z.boolean().optional() }).optional(), completion: completionSchema,
  evidence: z.array(z.object({ key: keySchema, label: text(200), type: z.enum(['text', 'date', 'attachment', 'record', 'checkbox', 'yes_no', 'choices']), picklist: z.string().max(60).optional(), required: z.boolean(), saveTo: z.string().max(60).regex(/^[a-z][a-z0-9_]*$/).optional(), help: text(500).optional() })).max(20).optional(),
  deadline: deadlineSchema.optional(), reminders: z.array(z.number().int().min(0).max(365)).max(10).optional(), escalation: z.object({ afterDays: z.number().min(0).max(365), to: z.string() }).optional(),
  source: z.object({ labels: z.array(sourceLabelSchema), confirmed: z.boolean(), citations: z.array(z.object({ label: sourceLabelSchema, by: z.string().optional(), text: z.string() })), sources: z.array(z.string()), bestPractice: z.string().optional(), humanSignature: z.boolean().optional(), openItems: z.array(z.string()).optional() }),
  next: z.array(branchSchema).max(20), onEnter: z.array(actionSchema).max(20).optional(), onComplete: z.array(actionSchema).max(20).optional(),
  task: z.object({ create: z.boolean(), subject: z.string().max(255).optional(), unsent: z.string().max(255).optional(), wasSent: z.string().max(255).optional(), noLaterThan: z.string().max(80).optional(), taskType: z.string().max(40).optional(), priority: z.string().max(40).optional() }).optional(),
  exclusive: z.boolean().optional(), passable: z.boolean().optional(), asks: z.boolean().optional(), ends: z.enum(['instance', 'phase']).optional(), clock: z.string().optional(), guidance: z.record(z.string(), z.unknown()).optional(), layout: z.object({ col: z.number().optional(), row: z.number().optional() }).optional(),
});

export const workflowBodySchema = z.object({
  lanes: z.array(z.object({ key: keySchema, name: text(120), description: z.string().max(500).optional(), type: z.enum(['agency', 'system', 'payer', 'regulator', 'member', 'partner']) })).min(1).max(30),
  responsibilities: z.array(z.object({ key: keySchema, label: text(120), description: z.string().max(1000).optional(), resolve: z.array(resolverSchema).max(10), needsSetup: z.boolean().optional() })).max(60),
  phases: z.array(z.object({
    key: keySchema, n: z.number().int().min(1), title: text(200), summary: z.string().max(3000).optional(), mode: z.enum(['once', 'ongoing', 'repeatable']), entry: z.array(z.string()).max(10), startsWith: z.string().optional(),
    startTriggers: z.array(z.object({ type: z.enum(['record_event', 'date_field']), event: eventMatchSchema.optional(), path: z.string().optional(), clock: z.string().optional(), offsetDays: z.number().optional(), conditions: conditionGroupSchema.optional() })).max(10).optional(),
    lifecycleItems: z.array(z.string()).optional(), leadsTo: z.array(z.string()).optional(),
  })).min(1).max(60),
  steps: z.array(stepSchema).min(1).max(1000),
  clocks: z.array(clockSchema).max(300),
  anchors: z.record(z.string(), z.string()),
  context: z.array(z.object({ alias: keySchema, object: z.string(), linkField: z.string().optional(), sort: z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) }).optional(), filters: z.array(conditionSchema).optional() })).max(30),
  start: z.array(z.object({ when: conditionGroupSchema.optional(), step: z.string().optional(), skip: z.boolean().optional(), note: z.string().optional() })).max(30),
  sources: z.record(z.string(), z.object({ publisher: z.string(), title: z.string(), url: z.string(), checked: z.string().optional() })).optional(),
  labelDefinitions: z.record(z.string(), z.string()).optional(), notes: z.array(z.string()).optional(), meta: z.record(z.string(), z.unknown()).optional(),
});

export interface WorkflowTemplate {
  key: string;
  name: string;
  description: string;
  /** Record type the workflow runs on. */
  subject: string;
  /** Program type it is meant for (matched against the program's type when installing). */
  programType?: string;
  /** Payer the template was written for, by name, if any. */
  payerName?: string;
  version: string;
  status: 'full' | 'skeleton';
  body: WorkflowBody;
}

/** Checks that every reference inside a definition points at something that exists. Returns plain-language problems. */
export function validateBody(body: WorkflowBody): string[] {
  const problems: string[] = [];
  const phases = new Set(body.phases.map((p) => p.key));
  const steps = new Map(body.steps.map((s) => [s.key, s]));
  const clocks = new Set(body.clocks.map((c) => c.key));
  const roles = new Set(body.responsibilities.map((r) => r.key));
  const lanes = new Set(body.lanes.map((l) => l.key));
  if (steps.size !== body.steps.length) problems.push('Two steps are the same step. Remove one of them.');
  if (phases.size !== body.phases.length) problems.push('Two phases are the same phase. Remove one of them.');
  for (const phase of body.phases) {
    for (const entry of phase.entry) if (steps.get(entry)?.phase !== phase.key) problems.push(`The phase “${phase.title}” starts at a step that is not in it${steps.has(entry) ? `: “${steps.get(entry)!.title}”` : ''}.`);
    if (phase.startsWith && !phases.has(phase.startsWith)) problems.push(`The phase “${phase.title}” starts with a phase that does not exist.`);
  }
  for (const step of body.steps) {
    const name = `“${step.title}”`;
    if (!phases.has(step.phase)) problems.push(`${name} is in a phase that does not exist.`);
    if (!lanes.has(step.lane)) problems.push(`${name} is in a lane that does not exist.`);
    if (step.role && !roles.has(step.role)) problems.push(`${name} names a responsibility that does not exist. Choose who is responsible.`);
    for (const branch of step.next) if (!steps.has(branch.to)) problems.push(`${name} leads to a step that does not exist${branch.label ? ` on the answer “${branch.label}”` : ''}.`);
    const clock = step.deadline?.clock ?? step.clock;
    if (clock && !clocks.has(clock)) problems.push(`${name} uses a deadline that does not exist.`);
    for (const variant of step.deadline?.variants ?? []) if (!clocks.has(variant.clock)) problems.push(`${name} uses a deadline that does not exist.`);
    if ((step.kind === 'decision' || step.exclusive) && !step.informational && step.next.filter((b) => b.kind !== 'reference').length < 2) problems.push(`${name} is a decision with fewer than two answers.`);
    if (step.completion.mode === 'record_event' && !step.completion.event) problems.push(`${name} waits for a record event but none is chosen.`);
    if (step.completion.mode === 'field_value' && !step.completion.field) problems.push(`${name} waits for a field value but none is chosen.`);
    if (step.completion.mode === 'form_signed' && !step.completion.form) problems.push(`${name} waits for a signed form but none is chosen.`);
    if (step.escalation && !roles.has(step.escalation.to)) problems.push(`${name} escalates to a responsibility that does not exist.`);
  }
  for (const rule of body.start) if (rule.step && !steps.has(rule.step)) problems.push(`A starting point names a step that does not exist.`);
  if (!body.start.some((r) => !r.when)) problems.push('Add a default starting point (one with no condition).');
  return problems;
}

// ---------- Automation rules ----------

export type Trigger =
  | { type: 'record_created' }
  | { type: 'record_updated' }
  | { type: 'field_changed'; field: string; to?: unknown; from?: unknown }
  | { type: 'stage_changed'; to?: string; from?: string }
  | { type: 'date_reached'; field: string; offset?: { amount: number; unit: 'calendar_days' | 'business_days' | 'hours'; direction: 'before' | 'after' } }
  | { type: 'schedule'; frequency: 'daily' | 'weekly'; time: string; weekday?: number }
  | { type: 'inactivity'; days: number }
  | { type: 'record_deleted' }
  /** The conditions were not met before the save and are met after it. */
  | { type: 'conditions_met' }
  /** Something the product did, by its name in rule-events.ts. `form`: only this form. */
  | { type: 'platform_event'; event: string; form?: string }
  | { type: 'comment_added' }
  | { type: 'button'; label: string }
  | { type: 'incoming_call' };

export const triggerSchema: z.ZodType<Trigger> = z.union([
  z.object({ type: z.literal('record_created') }), z.object({ type: z.literal('record_updated') }),
  z.object({ type: z.literal('field_changed'), field: text(80), to: z.unknown().optional(), from: z.unknown().optional() }),
  z.object({ type: z.literal('stage_changed'), to: z.string().optional(), from: z.string().optional() }),
  z.object({ type: z.literal('date_reached'), field: text(80), offset: z.object({ amount: z.number().min(0).max(3650), unit: z.enum(['calendar_days', 'business_days', 'hours']), direction: z.enum(['before', 'after']) }).optional() }),
  z.object({ type: z.literal('schedule'), frequency: z.enum(['daily', 'weekly']), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time such as 08:00.'), weekday: z.number().int().min(0).max(6).optional() }),
  z.object({ type: z.literal('inactivity'), days: z.number().int().min(1).max(3650) }),
  z.object({ type: z.literal('record_deleted') }), z.object({ type: z.literal('conditions_met') }), z.object({ type: z.literal('comment_added') }), z.object({ type: z.literal('incoming_call') }),
  z.object({ type: z.literal('platform_event'), event: text(60), form: z.string().max(120).optional() }), z.object({ type: z.literal('button'), label: text(40) }),
]);

/** How a rule runs. Kept with the version, so a run that waits keeps the settings it started with. */
export interface RuleSettings {
  /** Whether a record may go through the rule again. */
  entry?: 'every' | 'once' | 'not_waiting';
  /** Whose access the actions use: the person who set the rule off, or one of the agency's named accesses (rule-access.ts). Left out: every record type and field. */
  runAs?: { type: 'person' } | { type: 'access'; id: string };
  /** How often an outside call is tried before the action counts as failed. */
  tries?: number;
  runsPerHour?: number; messagesPerDay?: number;
  /** Who hears when the rule fails or is stopped. Left out: whoever changed it last. */
  alertUserId?: string;
}
export const RULE_DEFAULTS = { entry: 'every', tries: 3, runsPerHour: 1000, messagesPerDay: 500, actionsPerRun: 30 } as const;
const ruleSettingsSchema = z.object({
  entry: z.enum(['every', 'once', 'not_waiting']).optional(), runAs: z.union([z.object({ type: z.literal('person') }), z.object({ type: z.literal('access'), id: z.uuid() })]).optional(),
  tries: z.number().int().min(1).max(6).optional(), runsPerHour: z.number().int().min(1).max(10000).optional(), messagesPerDay: z.number().int().min(1).max(10000).optional(), alertUserId: z.string().max(100).optional(),
});
/** `more`: other changes that also start the rule. `otherwise`: what is done when the conditions are not met. */
export interface RuleBody { trigger: Trigger; more?: Trigger[]; conditions?: ConditionGroup; actions: Action[]; otherwise?: Action[]; settings?: RuleSettings }
export const ruleBodySchema = z.object({ trigger: triggerSchema, more: z.array(triggerSchema).max(4).optional(), conditions: conditionGroupSchema.optional(), actions: z.array(actionSchema).min(1).max(RULE_DEFAULTS.actionsPerRun), otherwise: z.array(actionSchema).max(RULE_DEFAULTS.actionsPerRun).optional(), settings: ruleSettingsSchema.optional() });

// ---------- Approval processes ----------

export type ApproverRule =
  | { type: 'agency_role'; roleKey: string }
  | { type: 'user'; userId: string }
  | { type: 'supervisor_of_submitter' }
  | { type: 'supervisor_of_owner' }
  | { type: 'record_field'; field: string }
  | { type: 'team_lead' };

export interface ApprovalStep { label: string; approver: ApproverRule; /** Anyone eligible can decide (default) or everyone must. */ require?: 'any' | 'all' }

export interface ApprovalBody {
  /** Which records can be submitted. */
  entry?: ConditionGroup;
  steps: ApprovalStep[];
  /** Fields nobody can change while a request is pending; ["*"] locks the whole record. */
  lockFields: string[];
  onSubmit?: Action[];
  onApprove?: Action[];
  onReject?: Action[];
}

const approverSchema: z.ZodType<ApproverRule> = z.union([
  z.object({ type: z.literal('agency_role'), roleKey: z.string() }), z.object({ type: z.literal('user'), userId: z.string() }), z.object({ type: z.literal('supervisor_of_submitter') }),
  z.object({ type: z.literal('supervisor_of_owner') }), z.object({ type: z.literal('record_field'), field: z.string() }), z.object({ type: z.literal('team_lead') }),
]);
export const approvalBodySchema = z.object({
  entry: conditionGroupSchema.optional(), steps: z.array(z.object({ label: text(120), approver: approverSchema, require: z.enum(['any', 'all']).optional() })).min(1).max(10),
  lockFields: z.array(z.string().max(80)).max(200), onSubmit: z.array(actionSchema).max(20).optional(), onApprove: z.array(actionSchema).max(20).optional(), onReject: z.array(actionSchema).max(20).optional(),
});

/** Is this step the closing of the case itself: worked on the closing page, finished by the closed case, or the proposal “unable to reach” that leads to it? */
export function worksOnClosing(step: StepDef): boolean {
  const open = (step.guidance?.open as { path?: string } | undefined)?.path ?? '';
  return /^\/closing\/|kind=discontinuation/.test(open) || /unable_to_reach|utr_review/.test(JSON.stringify([step.completion, step.next]));
}
