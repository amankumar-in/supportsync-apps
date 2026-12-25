// Data access and small helpers for the workflow builder. The server contract is docs/api/workflow.md, sections 2 and 3.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { api } from '../../../lib/api';
import type { Alias, Words } from '../shared/words';
import type { Anchor, BuilderOptions, ClockDef, ClockUnit, DefinitionDetail, DefinitionRow, Lane, PhaseDef, Responsibility, SourceLabel, StepDef, TemplateSummary, WorkflowBody } from '../types';

/** The live API sends problems as plain sentences (types.ts describes objects), a record of label definitions and guidance as an object. */
export type ProblemText = string;
export interface DraftView { version: number; updatedAt: string; notes: string | null; body: WorkflowBody; problems: ProblemText[] }
export interface VersionRow { id?: string; version: number; status: 'draft' | 'published' | 'retired'; notes: string | null; created_at?: string; updated_at?: string; published_at?: string | null; steps?: number; phases?: number; running?: number }
export interface Detail extends Omit<DefinitionDetail, 'draft' | 'versions'> { draft: DraftView | null; versions: VersionRow[] }
export type Part = 'steps' | 'clocks' | 'responsibilities' | 'phases' | 'lanes';
export type PartItem = StepDef | ClockDef | Responsibility | PhaseDef | Lane;

export interface PartChange { part: string; key: string; name: string; kind: 'added' | 'removed' | 'changed'; fields: Array<{ label: string; before: string | null; after: string | null }> }
export interface DiffResult { from: number; to: number; changes: PartChange[] }
export interface ApplyResult { toVersion: number; dryRun: boolean; instances: Array<{ instanceId: string; subjectId: string; fromVersion: number; toVersion: number; openStepsClosed: string[]; stepsAdded: number; stepsRenamed: number }> }
export interface InstanceRow { id: string; subject_id: string; subject_object?: string; subject_label: string | null; status: string; version: number; started_at: string; completed_at?: string | null; open_steps: number; overdue_steps: number }
export interface CalendarSettings {
  workweek: number[]; holidays: Array<{ date: string; name: string }>; ownHolidays: Array<{ date: string; name: string }>; holidayListSetUp: boolean; sharedList?: boolean;
  settings: { overrideRoles?: string[]; defaultReminderDays?: number[]; escalateAfterDays?: number; formObjects?: unknown[] };
}

/** Workflows that start by themselves for the same records as this one: a new record gets all of them (the server starts every one that fits equally well). */
export function sameStart(rows: DefinitionRow[], d: Pick<DefinitionRow, 'id' | 'subject_object' | 'program_id' | 'payer_id'>): string | null {
  const names = rows.filter((r) => r.id !== d.id && r.status === 'active' && r.auto_start && r.published_version && r.subject_object === d.subject_object && r.program_id === d.program_id && r.payer_id === d.payer_id).map((r) => `“${r.name}”`);
  return names.length ? `${new Intl.ListFormat('en').format(names)} also ${names.length === 1 ? 'starts' : 'start'} by ${names.length === 1 ? 'itself' : 'themselves'} for the same records, so each new record gets ${names.length === 1 ? 'both' : 'all of them'}.` : null;
}
export const useDefinitions = () => useQuery({ queryKey: ['workflow', 'definitions'], queryFn: () => api<{ definitions: DefinitionRow[] }>('/api/workflow/definitions') });
export const useTemplates = () => useQuery({ queryKey: ['workflow', 'templates'], queryFn: () => api<{ templates: TemplateSummary[] }>('/api/workflow/templates') });
export const useDefinition = (id: string) => useQuery({ queryKey: ['workflow', 'definition', id], queryFn: () => api<Detail>(`/api/workflow/definitions/${id}`) });
export function useRefreshWorkflows() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['workflow'] });
}

export const errorText = (error: unknown, fallback = 'Something went wrong. Try again.') => (error instanceof Error && error.message ? error.message : fallback);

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
export const KIND_WORDS: Record<StepDef['kind'], string> = { action: 'Action', decision: 'Decision', document: 'Document', timer: 'Timer', milestone: 'Milestone' };
export const MODE_WORDS: Record<PhaseDef['mode'], string> = { once: 'Once', ongoing: 'Ongoing', repeatable: 'Repeatable' };
export const LANE_TYPE_WORDS: Record<Lane['type'], string> = { agency: 'Agency staff', system: 'System', payer: 'Health plan', regulator: 'Regulator', member: 'Member', partner: 'Partner' };
export const LABELS: SourceLabel[] = ['LAW', 'PLAN', 'AGENCY', 'SS', 'TV'];

type Say = Pick<Editor, 'body' | 'options' | 'words' | 'subject'>;
/** What a length counts from: "the record is created", "“Welcome call” is done". */
export function anchorWords(anchor: Anchor | null | undefined, { body, options, words, subject }: Say): string {
  if (!anchor) return 'a date that is not chosen';
  switch (anchor.type) {
    case 'named': return low(options?.anchors.find((a) => a.type === 'named' && a.name === anchor.name)?.label ?? 'a date that no longer exists');
    case 'step_done': return `“${body.steps.find((s) => s.key === anchor.step)?.title ?? 'a step that no longer exists'}” is done`;
    case 'date_field': return anchor.path ? `“${words.place(subject, anchor.path).label}”` : 'a field that is not chosen';
    case 'clock': return `the deadline “${body.clocks.find((c) => c.key === anchor.clock)?.name ?? 'that no longer exists'}”`;
    case 'previous_step_done': return 'the previous step is done';
    case 'step_available': return 'the step is ready';
    default: return 'the workflow starts';
  }
}
const low = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export interface Length { amount?: number | null; unit?: ClockUnit; direction?: 'after' | 'before'; anchor?: Anchor | null }
/** "30 calendar days after “Authorization: Decided on”" */
export function ruleWords(rule: Length, say: Say): string {
  if (rule.amount === null || rule.amount === undefined || !rule.unit) return 'Length not known';
  const words = UNIT_WORDS[rule.unit];
  if (!rule.anchor) return `${rule.amount} ${rule.amount === 1 ? words[0] : words[1]}${rule.unit === 'attempts' ? '' : ', start not chosen'}`;
  return `${rule.amount} ${rule.amount === 1 ? words[0] : words[1]} ${rule.direction ?? 'after'} ${anchorWords(rule.anchor, say)}`;
}

/** What finishes a step, in words, and which later record proves it when its own is missing. */
export function completionWords(step: StepDef, say: Say): string {
  const later = step.completion.proof ? say.words.conditions(say.subject, step.completion.proof.when) : '';
  return `${ownRecord(step, say)}${later ? `, or a later record proves it: ${later}` : ''}`;
}
function ownRecord(step: StepDef, { options, words, subject }: Say): string {
  const c = step.completion;
  switch (c.mode) {
    case 'manual': return 'Marked done by staff';
    case 'auto': return 'Completes automatically';
    case 'record_event': { const e = c.event; if (!e?.object) return 'A record that is not chosen'; const when = words.conditions(e.object, e.conditions); return `${words.typeName(e.object)} ${e.on === 'created' ? 'added' : e.on === 'updated' ? 'changed' : 'added or changed'}${when ? `, if ${when}` : ''}`; }
    case 'field_value': return words.conditions(subject, c.field) || 'A field that is not chosen';
    case 'form_signed': return `“${options?.forms.find((f) => f.key === c.form)?.name ?? 'A form that is not chosen'}” is signed`;
    default: return 'Its date arrives';
  }
}

/** The kinds of days as people choose them: the record types a workflow reads by the name it gives them. */
export const aliasesOf = (body: WorkflowBody | null) => (body?.context ?? []).map((c) => ({ alias: c.alias, object: c.object }));

export interface Check { message: string; step?: string; tab?: string }
/** Checks the server does not make. They never block publishing; they point at things worth a look. */
export function softChecks(body: WorkflowBody): Check[] {
  const out: Check[] = [];
  const incoming = new Set<string>();
  for (const step of body.steps) for (const branch of step.next) if (branch.kind !== 'reference') incoming.add(branch.to);
  for (const phase of body.phases) for (const key of phase.entry) incoming.add(key);
  for (const rule of body.start ?? []) if (rule.step) incoming.add(rule.step);
  const named = new Map<string, number>(); for (const s of body.steps) named.set(`${s.phase}:${s.title.trim().toLowerCase()}`, (named.get(`${s.phase}:${s.title.trim().toLowerCase()}`) ?? 0) + 1);
  for (const s of body.steps) { const at = `${s.phase}:${s.title.trim().toLowerCase()}`; if ((named.get(at) ?? 0) > 1) { out.push({ step: s.key, message: `${named.get(at)} steps in one phase are called “${s.title}”. Give each its own title, so that staff can tell them apart.` }); named.delete(at); } }
  const resolvers = new Map(body.responsibilities.map((r) => [r.key, r]));
  for (const step of body.steps) {
    if (!incoming.has(step.key) && !step.informational && !step.routine) out.push({ step: step.key, message: `“${step.title}” cannot be reached. No step, phase or starting point leads to it.` });
    const needsPerson = !step.informational && !['auto', 'timer'].includes(step.completion.mode) && (step.completion.mode === 'manual' || step.completion.allowManual);
    if (needsPerson && !step.role) out.push({ step: step.key, message: `“${step.title}” has no one responsible, so it makes no task.` });
    if ((step.kind === 'decision' || step.exclusive) && step.next.some((b) => b.kind !== 'reference' && !b.label)) out.push({ step: step.key, message: `“${step.title}” is a decision with an answer that has no name.` });
    if (!step.next.some((b) => b.kind !== 'reference') && !step.ends && !step.informational && !step.routine && body.phases.find((p) => p.key === step.phase)?.mode === 'once' && step.kind !== 'milestone') {
      out.push({ step: step.key, message: `“${step.title}” leads nowhere. Add a next step, or say that it ends the phase or the workflow.` });
    }
  }
  for (const role of body.responsibilities) {
    if (!role.resolve.length) out.push({ tab: 'people', message: `“${role.label}” has no rule for finding the person.` });
    else if (role.needsSetup) out.push({ tab: 'people', message: `“${role.label}” still needs to be set up.` });
  }
  const used = new Set(body.steps.map((s) => s.role).filter(Boolean));
  for (const key of used) if (key && !resolvers.has(key)) for (const step of body.steps.filter((s) => s.role === key)) out.push({ step: step.key, message: `“${step.title}” belongs to a responsibility that no longer exists.` });
  for (const phase of body.phases) if (!body.steps.some((s) => s.phase === phase.key)) out.push({ tab: 'steps', message: `Phase “${phase.title}” has no steps.` });
  return out;
}

export interface Editor {
  definition: DefinitionRow;
  body: WorkflowBody;
  /** Draft version being edited, or null while looking at a published version. */
  readOnly: boolean;
  lockedClocks: string[];
  saving: boolean;
  options: BuilderOptions | undefined;
  subject: string;
  /** Names of fields, choices and people, with the records this workflow reads. */
  words: Words;
  aliases: Alias[];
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
