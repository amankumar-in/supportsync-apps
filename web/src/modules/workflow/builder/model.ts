// Data access and small helpers for the workflow builder. The server contract is docs/api/workflow.md, sections 2 and 3.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { api } from '../../../lib/api';
import type { Anchor, BuilderOptions, ClockDef, ClockUnit, DefinitionDetail, DefinitionRow, Lane, PhaseDef, Responsibility, SourceLabel, StepDef, TemplateSummary, WorkflowBody } from '../types';

/** The live API sends problems as plain sentences (types.ts describes objects), a record of label definitions and guidance as an object. */
export type ProblemText = string;
export interface DraftView { version: number; updatedAt: string; notes: string | null; body: WorkflowBody; problems: ProblemText[] }
export interface VersionRow { id?: string; version: number; status: 'draft' | 'published' | 'retired'; notes: string | null; created_at?: string; updated_at?: string; published_at?: string | null; steps?: number; phases?: number; running?: number }
export interface Detail extends Omit<DefinitionDetail, 'draft' | 'versions'> { draft: DraftView | null; versions: VersionRow[] }
export type Part = 'steps' | 'clocks' | 'responsibilities' | 'phases' | 'lanes';
export type PartItem = StepDef | ClockDef | Responsibility | PhaseDef | Lane;

export interface DiffResult { from: number; to: number; addedSteps: Array<{ key: string; title: string }>; removedSteps: Array<{ key: string; title: string }>; changedSteps: Array<{ key: string; title: string }>; changedClocks: Array<{ key: string; name: string }>; removedClocks: Array<{ key: string; name: string }> }
export interface ApplyResult { toVersion: number; dryRun: boolean; instances: Array<{ instanceId: string; subjectId: string; fromVersion: number; toVersion: number; openStepsClosed: string[]; stepsAdded: number; stepsRenamed: number }> }
export interface InstanceRow { id: string; subject_id: string; subject_object?: string; subject_label: string | null; status: string; version: number; started_at: string; completed_at?: string | null; open_steps: number; overdue_steps: number }
export interface CalendarSettings {
  workweek: number[]; holidays: Array<{ date: string; name: string }>; ownHolidays: Array<{ date: string; name: string }>; holidayListSetUp: boolean; sharedList?: boolean;
  settings: { overrideRoles?: string[]; defaultReminderDays?: number[]; escalateAfterDays?: number; formObjects?: unknown[] };
}

export const useDefinitions = () => useQuery({ queryKey: ['workflow', 'definitions'], queryFn: () => api<{ definitions: DefinitionRow[] }>('/api/workflow/definitions') });
export const useTemplates = () => useQuery({ queryKey: ['workflow', 'templates'], queryFn: () => api<{ templates: TemplateSummary[] }>('/api/workflow/templates') });
export const useDefinition = (id: string) => useQuery({ queryKey: ['workflow', 'definition', id], queryFn: () => api<Detail>(`/api/workflow/definitions/${id}`) });
export function useRefreshWorkflows() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['workflow'] });
}

export const errorText = (error: unknown, fallback = 'Something went wrong. Please try again.') => (error instanceof Error && error.message ? error.message : fallback);

/** A short key made from a title, unique among the keys already used. Keys are lowercase letters, numbers and underscores. */
export function makeKey(title: string, taken: Iterable<string>, prefix = 's'): string {
  const used = new Set(taken);
  let base = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if (!base || !/^[a-z]/.test(base)) base = `${prefix}_${base}`.replace(/_+$/, '');
  let key = base;
  for (let n = 2; used.has(key); n += 1) key = `${base}_${n}`;
  return key;
}

export function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export const UNIT_WORDS: Record<ClockUnit, [string, string]> = {
  calendar_days: ['calendar day', 'calendar days'], business_days: ['business day', 'business days'], working_days: ['working day', 'working days'], hours: ['hour', 'hours'],
  weeks: ['week', 'weeks'], months: ['month', 'months'], attempts: ['attempt', 'attempts'],
};
export const KIND_WORDS: Record<StepDef['kind'], string> = { action: 'Action', decision: 'Decision', document: 'Document', timer: 'Wait', milestone: 'Milestone' };
export const MODE_WORDS: Record<PhaseDef['mode'], string> = { once: 'Runs once', ongoing: 'Ongoing routine', repeatable: 'Can repeat' };
export const LANE_TYPE_WORDS: Record<Lane['type'], string> = { agency: 'Agency staff', system: 'SupportSync', payer: 'Health plan', regulator: 'Regulator', member: 'Member', partner: 'Partner' };
export const LABELS: SourceLabel[] = ['LAW', 'PLAN', 'AGENCY', 'SS', 'TV'];

export function anchorWords(anchor: Anchor | null | undefined, body: WorkflowBody, options?: BuilderOptions): string {
  if (!anchor) return 'a date that is not set';
  switch (anchor.type) {
    case 'named': return (options?.anchors.find((a) => a.type === 'named' && a.name === anchor.name)?.label ?? anchor.name.replace(/_/g, ' ')).toLowerCase();
    case 'step_done': return `“${body.steps.find((s) => s.key === anchor.step)?.title ?? anchor.step}” is done`;
    case 'date_field': return `the date in ${anchor.path}`;
    case 'clock': return `the deadline “${body.clocks.find((c) => c.key === anchor.clock)?.name ?? anchor.clock}”`;
    case 'previous_step_done': return 'the step before is done';
    case 'step_available': return 'the step becomes ready';
    default: return 'the workflow starts';
  }
}

/** "30 calendar days after authorization decision" */
export function ruleWords(rule: { amount?: number | null; unit?: ClockUnit; direction?: 'after' | 'before'; anchor?: Anchor | null }, body: WorkflowBody, options?: BuilderOptions): string {
  if (rule.amount === null || rule.amount === undefined || !rule.unit) return 'No length set';
  const words = UNIT_WORDS[rule.unit] ?? [rule.unit, rule.unit];
  return `${rule.amount} ${rule.amount === 1 ? words[0] : words[1]} ${rule.direction ?? 'after'} ${anchorWords(rule.anchor, body, options)}`;
}

/** Checks the server does not make. They never block publishing; they point at things worth a look. */
export function softChecks(body: WorkflowBody): Array<{ message: string; step?: string; tab?: string }> {
  const out: Array<{ message: string; step?: string; tab?: string }> = [];
  const incoming = new Set<string>();
  for (const step of body.steps) for (const branch of step.next) if (branch.kind !== 'reference') incoming.add(branch.to);
  for (const phase of body.phases) for (const key of phase.entry) incoming.add(key);
  for (const rule of body.start ?? []) if (rule.step) incoming.add(rule.step);
  const resolvers = new Map(body.responsibilities.map((r) => [r.key, r]));
  for (const step of body.steps) {
    if (!incoming.has(step.key) && !step.informational && !step.routine) out.push({ step: step.key, message: `“${step.title}” cannot be reached: no arrow, phase start or starting point leads to it.` });
    const needsPerson = !step.informational && !['auto', 'timer'].includes(step.completion.mode) && (step.completion.mode === 'manual' || step.completion.allowManual);
    if (needsPerson && !step.role) out.push({ step: step.key, message: `“${step.title}” has nobody responsible, so no one gets a task for it.` });
    if ((step.kind === 'decision' || step.exclusive) && step.next.some((b) => b.kind !== 'reference' && !b.label)) out.push({ step: step.key, message: `“${step.title}” is a decision with an unnamed outcome. Give every arrow a label.` });
    if (!step.next.some((b) => b.kind !== 'reference') && !step.ends && !step.informational && !step.routine && body.phases.find((p) => p.key === step.phase)?.mode === 'once' && step.kind !== 'milestone') {
      out.push({ step: step.key, message: `“${step.title}” leads nowhere. Add an arrow, or mark it as ending the phase or the workflow.` });
    }
  }
  for (const role of body.responsibilities) {
    if (!role.resolve.length) out.push({ tab: 'people', message: `“${role.label}” has no rule for choosing a person.` });
    else if (role.needsSetup) out.push({ tab: 'people', message: `“${role.label}” is marked as still needing set-up.` });
  }
  const used = new Set(body.steps.map((s) => s.role).filter(Boolean));
  for (const key of used) if (key && !resolvers.has(key)) out.push({ tab: 'people', message: `A step names the responsibility “${key}”, which does not exist.` });
  for (const phase of body.phases) if (!body.steps.some((s) => s.phase === phase.key)) out.push({ tab: 'phases', message: `Phase “${phase.title}” has no steps.` });
  return out;
}

export interface Editor {
  definition: DefinitionRow;
  body: WorkflowBody;
  /** Draft version being edited, or null while looking at a published version. */
  readOnly: boolean;
  saving: boolean;
  options: BuilderOptions | undefined;
  subject: string;
  /** Adds or replaces one item. Sends only that item when it can. */
  savePart: (part: Part, item: PartItem, previousKey?: string) => Promise<boolean>;
  removePart: (part: Part, key: string) => Promise<boolean>;
  /** Replaces the whole draft (reordering, bulk changes). */
  saveBody: (body: WorkflowBody) => Promise<boolean>;
  openStep: (key: string) => void;
  newStep: (preset?: Partial<StepDef>) => void;
}
export const EditorContext = createContext<Editor | null>(null);
export function useEditor(): Editor {
  const value = useContext(EditorContext);
  if (!value) throw new Error('useEditor outside the definition editor');
  return value;
}

export const blankStep = (body: WorkflowBody, preset: Partial<StepDef> = {}): StepDef => ({
  key: '', phase: body.phases[0]?.key ?? '', title: '', description: '', kind: 'action', lane: body.lanes.find((l) => l.type === 'agency')?.key ?? body.lanes[0]?.key ?? '',
  completion: { mode: 'manual' }, source: { labels: ['AGENCY'], confirmed: true, citations: [], sources: [] }, next: [], ...preset,
});
