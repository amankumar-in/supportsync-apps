// Running workflows: one instance per record (usually an episode), a row per step, and the rules
// that move work forward: a step becomes available, gets an owner, a due date and a task, is
// completed by a person, a record or the clock, and hands on to the next steps.
import { caseNeeds } from './case-needs.js';
import { hasRole } from '../../platform/by-role.js';
import { clockLabelWords, clockState, countedFrom } from './clock-rules.js';
import { createTask, quietCase } from '../clinical/common.js';
import { earlier, REFERRAL_STEP, taskToAdopt, workOfStep } from '../tasks/same-work.js';
import { UNVERIFIED } from '../tasks/defaults.js';
import { lateTaskSql } from '../tasks/standing.js';
import { audit } from '../../platform/audit.js';
import { moduleOn } from '../platform-console/holdings.js';
import { An, count, usDay } from '../../lib/words.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { query, rehearsing } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { sameState } from '../../platform/setup-history.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, forbidden, needs, notFound, ifMissing, logFailure } from '../../lib/errors.js';
import { tableOf } from '../../platform/ddl.js';
import { createRecord, getRecord, listRecords, nameExpr, registerSaveCheck, relativeRange, updateRecord } from '../../platform/engine.js';
import { opensRecord } from '../../platform/opens.js';
import { getObject } from '../../platform/registry.js';
import type { Filter, RecordRow } from '../../platform/types.js';
import { executeActions, pickFrom, supervisorOf, taskLinks, type ActionEnv } from './actions.js';
import { getTemplate } from './templates/index.js';
import { askingLine, asksForTeam, backupLeft, caseNames, NAME_BACKUP, nobodyYet, oldSubjects, planInWords, renamedNobody, taskSubject } from './task-names.js';
import { fieldName, valueName } from './words.js';
import { rulesOn } from '../programs/rules.js';
import { addCalendarDays, calendarDaysBetween, dateInZone, WEEKENDS_ONLY } from './calendar.js';
import { chooseBranches, evaluate, explain, readPath, render, type EvalOptions, type Scope } from './conditions.js';
import { computeDeadline, resolveClock, startOfDayInZone } from './deadlines.js';
import { CLOCK_KEYS } from '../casework/due-dates.js';
import { agencyPeople, agencySetup, isSystem, notify, SYSTEM_USER_ID, SYSTEM_USER_NAME, systemCtx, type AgencySetup, type Person } from './store.js';
import type { Action, Anchor, Branch, ConditionGroup, EventMatch, PhaseDef, StepDef, StepStatus, WorkflowBody } from './types.js';
import { worksOnClosing } from './types.js';

// ---------- Rows ----------

export interface Actor { id: string; name: string; ctx?: Ctx }
export const systemActor: Actor = { id: SYSTEM_USER_ID, name: SYSTEM_USER_NAME };
export const actorOf = (ctx: Ctx): Actor => (isSystem(ctx) ? systemActor : { id: ctx.user.id, name: ctx.user.name, ctx });

interface PhaseState { status: 'not_started' | 'active' | 'done'; run: number; startedAt?: string; completedAt?: string }
interface InstanceData { phases?: Record<string, PhaseState>; triggers?: Record<string, string>; startedAtStep?: string; startNote?: string }

export interface InstanceRow {
  id: string; agency_id: string; definition_id: string; version_id: string; version: number; subject_object: string; subject_id: string; member_id: string | null;
  status: 'active' | 'completed' | 'cancelled'; data: InstanceData; started_at: Date; started_by: string | null; completed_at: Date | null; cancelled_reason: string | null;
}

/** The step only leads back into its round (a reply to the plan, after which its answer is awaited again). What is on file for it belongs to the round it was asked in and answers no other. */
const comesBack = (def: StepDef): boolean => def.next.length > 0 && def.next.every((b) => b.kind !== 'flow') && def.next.some((b) => b.kind === 'loop_back');

export interface StoredDeadline {
  clock: string | null; name: string | null; label: string; text: string; confirmed: boolean; amount: number | null; unit: string; direction: string; party: string;
  /** The date the rule gives. For an unconfirmed deadline this is a suggestion only. */
  date: string | null; at: string | null; from?: string | null; edition?: string; warnDays?: number; atRiskTold?: boolean; reminders: number[]; escalateAfterDays: number; escalateTo: string | null; weekendsOnly?: boolean;
  overridden?: { by: string; byName: string; at: string; reason: string; previous: string | null };
  /** The workflow version whose rule gave this date, and what it was counted from (PROG-006, PROG-033). */
  /** Business days: whether the holidays counted are the plan's own, with their source on file. */
  planHolidays?: boolean;
  version?: string; anchor?: { what: string; on: string | null };
  /** Dates this one replaced, newest last. A date that had passed stays on record as passed. */
  was?: Array<{ date: string; replaced: string; passed: boolean; from: string | null }>;
}

export interface StepRow {
  id: string; agency_id: string; instance_id: string; step_key: string; phase_key: string; title: string; kind: string; role_key: string | null; wait_mode: string; routine: boolean;
  status: StepStatus; iteration: number; outcome: string | null; owner_id: string | null; owner_note: string | null; due_date: string | null; due_at: Date | null; deadline: StoredDeadline | null;
  task_id: string | null; available_at: Date | null; started_at: Date | null; completed_at: Date | null; completed_by: string | null; completed_via: string | null; skip_reason: string | null;
  blocked_reason: string | null; evidence: Record<string, unknown> | null; note: string | null; reminders_sent: number[]; escalated_at: Date | null; task_name?: string | null; work?: string | null;
}

/** The health plan of the case, referral or authorization a workflow runs on. */
async function payerOfSubject(inst: InstanceRow): Promise<string | null> {
  if (!['episode', 'referral', 'authorization', 'referral_out'].includes(inst.subject_object)) return null;
  const [r] = await openTags('follow-up', () => query<{ payer_id: string | null }>(`select payer_id from o_${inst.subject_object} where id = $1 and agency_id = $2`, [inst.subject_id, inst.agency_id])); return r?.payer_id ?? null;
}

const OPEN: StepStatus[] = ['available', 'in_progress', 'blocked'];
const isOpen = (row: StepRow) => OPEN.includes(row.status);

// ---------- Definition versions (published versions never change, so they are cached) ----------

interface LoadedVersion { id: string; name: string; /** The health plan its texts were written for. */ writtenFor: string | null; version: number; status: string; body: WorkflowBody; steps: Map<string, StepDef>; phases: Map<string, PhaseDef>; aliases: Set<string>; dateTriggers: boolean }
const versionCache = new Map<string, LoadedVersion>();

/** The bodies on file were changed at the start of the server. */
export const forgetVersions = (): void => versionCache.clear();

export async function loadVersion(versionId: string): Promise<LoadedVersion> {
  const hit = versionCache.get(versionId);
  if (hit) return hit;
  const [row] = await query<{ id: string; name: string; template: string | null; version: number; status: string; body: WorkflowBody }>(`select v.id, d.name, d.template_key as template, v.version, v.status, v.body from wf_definition_version v join wf_definition d on d.id = v.definition_id where v.id = $1`, [versionId]);
  if (!row) throw notFound('Workflow version');
  const text = JSON.stringify(row.body);
  // Which related records the definition actually reads ("authorization.status"), so only those are loaded.
  const aliases = new Set([...text.matchAll(/"(?:\{\{\s*)?([a-z][a-z0-9_]*)\.[a-z0-9_.]+(?:\s*\}\})?"/g)].map((m) => m[1]!));
  for (const m of text.matchAll(/\{\{\s*([a-z][a-z0-9_]*)\./g)) aliases.add(m[1]!);
  const loaded: LoadedVersion = {
    id: row.id, name: row.name, writtenFor: row.template ? getTemplate(row.template)?.payerName ?? null : null, version: row.version, status: row.status, body: row.body, steps: new Map(row.body.steps.map((s) => [s.key, s])), phases: new Map(row.body.phases.map((p) => [p.key, p])), aliases,
    dateTriggers: row.body.phases.some((p) => p.startTriggers?.some((t) => t.type === 'date_field')),
  };
  if (row.status !== 'draft') versionCache.set(versionId, loaded);
  return loaded;
}

// ---------- Serialising work on one instance ----------

const als = new AsyncLocalStorage<{ active: Map<string, { pending: boolean }> }>();
const queues = new Map<string, Promise<unknown>>();
const deferred = new Set<Promise<unknown>>();

/** Waits for work that was put off to avoid two workflows waiting on each other. Tests and the scheduler use it. */
export async function idle(): Promise<void> {
  while (deferred.size || queues.size) await Promise.allSettled([...deferred, ...queues.values()]);
}

function defer(work: () => Promise<unknown>): void {
  als.exit(() => {
    const promise: Promise<unknown> = new Promise<void>((resolve) => setImmediate(resolve)).then(work).catch((error) => console.error('Workflow follow-up failed', error)).finally(() => deferred.delete(promise));
    deferred.add(promise);
  });
}

export async function withInstance<T>(instanceId: string, actor: Actor, fn: (run: Run) => Promise<T>): Promise<T> {
  const outer = als.getStore();
  if (outer?.active.has(instanceId)) throw new Error('This workflow is already processing this change.');
  const previous = queues.get(instanceId) ?? Promise.resolve();
  const work = previous.catch(() => undefined).then(() => {
    const flag = { pending: false };
    const active = new Map(outer?.active ?? []);
    active.set(instanceId, flag);
    return als.run({ active }, async () => {
      const run = await Run.load(instanceId, actor);
      const result = await fn(run);
      let loops = 0;
      while (flag.pending && loops++ < 5 && run.inst.status === 'active') { flag.pending = false; run.invalidate(); await run.reevaluate(null); }
      return result;
    });
  });
  queues.set(instanceId, work);
  void work.catch(() => undefined).finally(() => { if (queues.get(instanceId) === work) queues.delete(instanceId); });
  return work;
}

// ---------- One instance in memory ----------

interface Loaded { scope: Scope; options: EvalOptions; relatedObjects: Record<string, { object: string; id: string } | undefined>; subject: RecordRow | null }

export class Run {
  rows = new Map<string, StepRow>();
  private loaded: Loaded | null = null;
  private peopleCache: Person[] | null = null;
  private activations = 0;

  private constructor(public inst: InstanceRow, public def: LoadedVersion, public ctx: Ctx, public setup: AgencySetup, public actor: Actor) {}

  /** Whether the holidays counted here are the plan's own, with their source on file. */
  planHolidays = false;

  get body() { return this.def.body; }

  static async load(instanceId: string, actor: Actor): Promise<Run> {
    const [inst] = await query<InstanceRow>(`select * from wf_instance where id = $1`, [instanceId]);
    if (!inst) throw notFound('Workflow');
    const [def, ctx, setup] = await Promise.all([loadVersion(inst.version_id), systemCtx(inst.agency_id), agencySetup(inst.agency_id)]);
    // Business days follow the holidays of the case's health plan, as recorded on the plan (PROG-034).
    const { planCalendar } = await import('../clinical/plan-contact.js'); const plan = await planCalendar(inst.agency_id, await payerOfSubject(inst)); const run = new Run(inst, def, ctx, { ...setup, calendar: plan.calendar }, actor); run.planHolidays = plan.confirmed;
    for (const row of await query<StepRow>(`select * from wf_step where instance_id = $1`, [instanceId])) run.rows.set(row.step_key, row);
    return run;
  }

  invalidate() { this.loaded = null; }

  private async people(): Promise<Person[]> { return (this.peopleCache ??= await agencyPeople(this.inst.agency_id)); }

  // ----- Reading the records the workflow is about -----

  /** The subject record, when it has been read in this run. */
  subjectRecord(): Record<string, unknown> | null { return this.loaded?.subject ?? null; }

  /** A related record as last loaded, for views (after `context()`). */
  related(alias: string): Record<string, unknown> | null { return this.loaded?.scope.related?.[alias] ?? null; }
  /** The plan of the case, for views (after `forView()`). */
  planName: string | null = null;
  async forView(): Promise<this> { const { subject } = await this.context(); if (this.def.writtenFor) this.planName = (await caseNames(subject)).plan; return this; }

  async context(): Promise<Loaded> {
    if (this.loaded) return this.loaded;
    const { inst, ctx } = this;
    const timezone = ctx.agency.timezone;
    const options: EvalOptions = { today: dateInZone(now(), timezone), relativeRange: (token) => relativeRange(token, timezone), me: this.actor.id };
    const subject = await getRecord(ctx, inst.subject_object, inst.subject_id, { system: true }).catch(ifMissing(null));
    const related: Record<string, Record<string, unknown> | null> = { subject };
    const relatedObjects: Loaded['relatedObjects'] = { subject: { object: inst.subject_object, id: inst.subject_id } };
    if (subject) {
      const object = getObject(inst.subject_object);
      for (const field of object?.fields ?? []) {
        if (field.type !== 'lookup' || !field.ref || !field.key.endsWith('_id')) continue;
        const alias = field.key.slice(0, -3);
        if (!this.def.aliases.has(alias)) continue;
        const value = subject[field.key];
        related[alias] = isUuid(value) ? await getRecord(ctx, field.ref, value, { system: true }).catch(ifMissing(null)) : null;
        if (related[alias]) relatedObjects[alias] = { object: field.ref, id: value as string };
      }
      for (const alias of this.body.context) {
        if (!getObject(alias.object)) { related[alias.alias] = null; continue; }
        const filters = [{ field: alias.linkField ?? `${inst.subject_object}_id`, op: 'eq' as const, value: subject.id }, ...((alias.filters ?? []) as unknown as Filter[])];
        const found = await listRecords(ctx, alias.object, { filters, sort: alias.sort ? [alias.sort] : undefined, pageSize: 1, system: true }).catch(ifMissing(null));
        related[alias.alias] = found?.records[0] ?? null;
        if (found?.records[0]) relatedObjects[alias.alias] = { object: alias.object, id: found.records[0].id };
      }
    }
    // What the plan and the program of the case ask for (Rules tab of the program), such as whether staff may use a screening tool.
    if (this.def.aliases.has('plan_rules') && subject?.program_id) related.plan_rules = Object.fromEntries((await rulesOn(query, inst.agency_id, String(subject.program_id), subject.payer_id ? String(subject.payer_id) : null, options.today!)).map((r) => [r.key, r.value]));
    if (this.def.aliases.has('case_needs') && subject && inst.subject_object === 'episode') related.case_needs = await caseNeeds(inst.agency_id, { id: String(subject.id), member_id: subject.member_id }, options.today!);
    if (this.def.aliases.has('owner') && subject?.owner_id) related.owner = (await query<{ id: string; name: string; email: string }>(`select id, name, email from "user" where id = $1`, [subject.owner_id]))[0] ?? null;
    const scope: Scope = { record: subject ?? {}, related, vars: { clock: {} } };
    this.loaded = { scope, options, relatedObjects, subject };
    // Dates of confirmed clocks, for merge fields such as {{vars.clock.assessment_due}}. Unconfirmed clocks are left out on purpose.
    const clockDates: Record<string, string> = {};
    for (const clock of this.body.clocks) {
      if (!clock.confirmed || clock.amount === null || !clock.anchor || ['step_available', 'previous_step_done'].includes(clock.anchor.type)) continue;
      const due = computeDeadline({ amount: clock.amount, unit: clock.unit, direction: clock.direction, roll: clock.roll ?? 'none' }, this.anchorValue(clock.anchor, null, scope), this.setup.calendar, timezone);
      if (due) clockDates[clock.key] = due.date;
    }
    scope.vars = { clock: clockDates, ...(this.def.aliases.has('vars') ? await caseNames(subject) : {}) };
    return this.loaded;
  }

  private anchorValue(anchor: Anchor | null, row: StepRow | null, scope: Scope, depth = 0): string | Date | null {
    if (!anchor) return null;
    const asDate = (value: unknown): string | Date | null => (value instanceof Date ? value : typeof value === 'string' && value ? value : null);
    switch (anchor.type) {
      case 'workflow_started': return new Date(this.inst.started_at);
      case 'step_available': return row?.available_at ? new Date(row.available_at) : null;
      case 'previous_step_done': {
        const from = row?.deadline?.from ? this.rows.get(row.deadline.from) : null;
        return from?.completed_at ? new Date(from.completed_at) : row?.available_at ? new Date(row.available_at) : null;
      }
      case 'step_done': { const done = this.rows.get(anchor.step); return done?.status === 'done' && done.completed_at ? new Date(done.completed_at) : null; }
      case 'named': { const path = this.body.anchors[anchor.name]; return path ? asDate(readPath(scope, path)) : null; }
      case 'date_field': return asDate(readPath(scope, anchor.path));
      case 'clock': {
        const clock = this.body.clocks.find((c) => c.key === anchor.clock);
        if (!clock || depth > 3 || clock.amount === null) return null;
        const due = computeDeadline({ amount: clock.amount, unit: clock.unit, direction: clock.direction, roll: clock.roll ?? 'none' }, this.anchorValue(clock.anchor, row, scope, depth + 1), this.setup.calendar, this.ctx.agency.timezone);
        return due ? due.at ?? due.date : null;
      }
    }
  }

  private async applyDeadline(row: StepRow, def: StepDef, fromKey?: string | null): Promise<boolean> {
    if (!def.deadline) return false;
    const { scope, options } = await this.context();
    const clock = resolveClock(def.deadline, this.body.clocks, scope, options);
    if (!clock) return false;
    const previous = row.deadline;
    const from = fromKey ?? previous?.from ?? null;
    const shell = { ...row, deadline: { ...(previous ?? {}), from } as StoredDeadline };
    // The assessment and care plan dates are the case's: worked out once in casework/due-dates.ts. A change on the case moves the step and its task with it.
    const ofCase = this.inst.subject_object === 'episode' && clock.confirmed && (CLOCK_KEYS as readonly string[]).includes(clock.clockKey ?? '') ? readPath(scope, `subject.${clock.clockKey}`) ?? readPath(scope, `record.${clock.clockKey}`) : null;
    const own = computeDeadline(clock, this.anchorValue(clock.anchor, shell, scope), this.setup.calendar, this.ctx.agency.timezone);
    const due = typeof ofCase === 'string' && ofCase ? { ...(own ?? {}), date: ofCase.slice(0, 10), at: null } : own;
    const settings = this.setup.settings;
    const escalateTo = def.escalation?.to ?? (this.body.responsibilities.some((r) => r.key === 'supervisor') ? 'supervisor' : null);
    const next: StoredDeadline = {
      clock: clock.clockKey, name: clock.name, label: clock.label, text: clock.text ?? '', confirmed: clock.confirmed, amount: clock.amount, unit: clock.unit, direction: clock.direction, party: clock.party,
      date: due?.date ?? null, at: due?.at ? due.at.toISOString() : null, from, ...(clock.edition ? { edition: clock.edition } : {}), ...(clock.warnDays !== undefined ? { warnDays: clock.warnDays } : {}), ...(previous?.atRiskTold && previous.date === due?.date ? { atRiskTold: true } : {}), reminders: def.reminders ?? (clock.leadTimes.length ? clock.leadTimes : settings.defaultReminderDays),
      escalateAfterDays: def.escalation?.afterDays ?? settings.escalateAfterDays, escalateTo,
      ...(['business_days', 'working_days'].includes(clock.unit) && !this.setup.hasHolidayList ? { weekendsOnly: true } : {}), ...(['business_days', 'working_days'].includes(clock.unit) ? { planHolidays: this.planHolidays } : {}), ...(previous?.overridden ? { overridden: previous.overridden } : {}),
    };
    // The rule stays the one that made the clock: its version changes only when the rule itself does.
    const same = previous?.version && previous.clock === next.clock && previous.amount === next.amount && previous.unit === next.unit && previous.text === next.text && previous.confirmed === next.confirmed;
    const start = this.anchorValue(clock.anchor, shell, scope); const today = dateInZone(now(), this.ctx.agency.timezone);
    next.version = same ? previous!.version : this.versionName(); next.anchor = { what: countedFrom(clock.anchor, this.body), on: start instanceof Date ? dateInZone(start, this.ctx.agency.timezone) : start ? String(start).slice(0, 10) : null };
    const moved = previous?.date && previous.confirmed && previous.date !== next.date;
    if (moved || previous?.was) next.was = [...(previous?.was ?? []), ...(moved ? [{ date: previous!.date!, replaced: today, passed: previous!.date! < today, from: previous!.anchor?.on ?? null }] : [])].slice(-20);
    if (moved) await this.log('deadline_replaced', row.step_key, { from: previous!.date, to: next.date, ...(previous!.date! < today ? { message: `The earlier date had passed on ${usDay(previous!.date!)}.` } : {}), ...(next.anchor.on && next.anchor.on !== previous!.anchor?.on ? { note: `${next.anchor.what} is now ${usDay(next.anchor.on)}` } : {}) });
    const changed = previous?.date !== next.date || previous?.confirmed !== next.confirmed || previous?.clock !== next.clock;
    row.deadline = next;
    if (!next.overridden) {
      // Only a confirmed deadline becomes a due date. An unconfirmed one stays a suggestion on the step.
      row.due_date = next.confirmed ? next.date : null;
      row.due_at = next.confirmed && due?.at ? due.at : null;
    }
    return changed;
  }

  // ----- People -----

  async resolveRole(roleKey: string, seen = new Set<string>()): Promise<{ userId: string | null; note?: string; via?: string }> {
    const role = this.body.responsibilities.find((r) => r.key === roleKey);
    if (!role || seen.has(roleKey)) return { userId: null, note: role ? `No one could be found for ${role.label}.` : 'The responsibility this step names was removed.' };
    seen.add(roleKey);
    const { scope } = await this.context();
    const people = await this.people();
    const active = new Set(people.map((p) => p.user_id));
    const agencyId = this.inst.agency_id;
    const rotation = `wf:${this.inst.definition_id}:${roleKey}`;
    for (const resolver of role.resolve) {
      switch (resolver.type) {
        case 'field': {
          const value = readPath(scope, resolver.path);
          if (typeof value === 'string' && active.has(value)) return { userId: value, via: 'field' };
          break;
        }
        case 'agency_role':
        case 'team':
        case 'users': {
          const pool = people.filter((p) => (resolver.type === 'agency_role' ? p.role_keys.includes(resolver.roleKey) : resolver.type === 'team' ? p.team_id === resolver.teamId : resolver.userIds.includes(p.user_id))).map((p) => p.user_id);
          // Work on a case goes to nobody who could not open it: the next in line is asked.
          for (let left = pool; left.length;) { const picked = await pickFrom(agencyId, left, resolver.pick ?? 'least_loaded', rotation); if (!picked) break; if (await this.opensSubject(picked)) return { userId: picked, via: resolver.type }; left = left.filter((id) => id !== picked); }
          break;
        }
        case 'supervisor_of':
        case 'team_lead_of': {
          const inner = await this.resolveRole(resolver.role, new Set(seen));
          if (!inner.userId) break;
          const person = people.find((p) => p.user_id === inner.userId);
          let found: string | null = null;
          if (resolver.type === 'supervisor_of') found = await supervisorOf(agencyId, inner.userId);
          else if (person?.team_id) found = (await query<{ lead_user_id: string | null }>(`select lead_user_id from team where id = $1 and agency_id = $2`, [person.team_id, agencyId]))[0]?.lead_user_id ?? null;
          if (found && active.has(found)) return { userId: found, via: resolver.type };
          break;
        }
        case 'responsibility': {
          const inner = await this.resolveRole(resolver.role, seen);
          const other = this.body.responsibilities.find((r) => r.key === resolver.role)?.label ?? 'next in line';
          if (inner.userId) return { userId: inner.userId, via: 'fallback', note: nobodyYet(role.label, other) };
          break;
        }
      }
    }
    return { userId: null, note: `No one could be found for ${role.label}.` };
  }

  private readonly opens = new Map<string, boolean>();
  /** Can this person open the record the workflow runs on, with their own access? Who gets the work of a restricted case is decided with its tags (modules/tasks/sensitive.ts). */
  private async opensSubject(userId: string): Promise<boolean> {
    const known = this.opens.get(userId); if (known !== undefined) return known;
    const may = (this.inst.subject_object === 'episode' && Boolean(await quietCase(this.inst.agency_id, this.inst.subject_id))) || (await opensRecord(this.inst.agency_id, userId, this.inst.subject_object, this.inst.subject_id));
    this.opens.set(userId, may); return may;
  }

  // ----- Persistence -----

  private async save(row: StepRow): Promise<void> {
    await query(
      `update wf_step set status=$2, iteration=$3, outcome=$4, owner_id=$5, owner_note=$6, due_date=$7, due_at=$8, deadline=$9, task_id=$10, available_at=$11, started_at=$12, completed_at=$13, completed_by=$14,
              completed_via=$15, skip_reason=$16, blocked_reason=$17, evidence=$18, note=$19, reminders_sent=$20, escalated_at=$21, updated_at=$22 where id=$1`,
      [row.id, row.status, row.iteration, row.outcome, row.owner_id, row.owner_note, row.due_date, row.due_at, row.deadline ? JSON.stringify(row.deadline) : null, row.task_id, row.available_at, row.started_at, row.completed_at,
        row.completed_by, row.completed_via, row.skip_reason, row.blocked_reason, row.evidence ? JSON.stringify(row.evidence) : null, row.note, JSON.stringify(row.reminders_sent ?? []), row.escalated_at, now()],
    );
  }

  private async saveInstance(): Promise<void> {
    await query(`update wf_instance set status=$2, data=$3, completed_at=$4, cancelled_reason=$5, version_id=$6, version=$7, updated_at=$8 where id=$1`, [this.inst.id, this.inst.status, JSON.stringify(this.inst.data), this.inst.completed_at, this.inst.cancelled_reason, this.inst.version_id, this.inst.version, now()]);
  }

  async log(type: string, stepKey: string | null, detail: Record<string, unknown> = {}, actor: Actor = this.actor): Promise<void> {
    await query(`insert into wf_event (agency_id, instance_id, step_key, type, actor_id, actor_name, at, detail) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [this.inst.agency_id, this.inst.id, stepKey, type, actor.id, actor.name, now(), JSON.stringify(detail)]);
  }

  // ----- Phases -----

  phaseState(key: string): PhaseState {
    const phases = (this.inst.data.phases ??= {});
    return (phases[key] ??= { status: 'not_started', run: 0 });
  }

  private async activatePhase(phase: PhaseDef): Promise<void> {
    const state = this.phaseState(phase.key);
    if (state.status === 'active') return;
    state.status = 'active'; state.run += 1; state.startedAt = now().toISOString(); delete state.completedAt;
    await this.saveInstance();
    await this.log('phase_started', null, { phase: phase.key, title: phase.title, run: state.run });
    if (phase.mode !== 'ongoing') return;
    // A standing routine: its steps are listed as what happens from now on. Nothing is ticked off and no tasks are made.
    for (const def of this.body.steps) {
      if (def.phase !== phase.key || def.informational) continue;
      const row = this.rows.get(def.key);
      if (!row || row.status !== 'not_started') continue;
      row.status = 'available'; row.iteration = 1; row.available_at = now();
      await this.save(row);
    }
    for (const other of this.body.phases) if (other.startsWith === phase.key) await this.activatePhase(other);
  }

  private async closePhaseIfIdle(phaseKey: string, force = false): Promise<void> {
    const phase = this.def.phases.get(phaseKey);
    const state = this.phaseState(phaseKey);
    if (!phase || phase.mode === 'ongoing' || state.status !== 'active') return;
    const rows = [...this.rows.values()].filter((r) => r.phase_key === phaseKey);
    const waiting = rows.filter((r) => isOpen(r) && r.wait_mode !== 'timer');
    if (waiting.length && !force) return;
    if (!rows.some((r) => r.status === 'done')) return;
    for (const row of rows) {
      if (this.def.steps.get(row.step_key)?.informational) continue;
      if (row.status === 'not_started') { row.status = 'skipped'; row.skip_reason = 'Not on the path taken'; await this.save(row); }
      else if (isOpen(row)) { await this.closeTask(row, 'cancelled'); row.status = 'skipped'; row.skip_reason = 'No longer needed'; row.completed_at = now(); await this.save(row); }
    }
    state.status = 'done'; state.completedAt = now().toISOString();
    await this.saveInstance();
    await this.log('phase_completed', null, { phase: phaseKey, title: phase.title, run: state.run });
  }

  /** Starts a phase again from its entry steps (a new reauthorization, another transition). */
  async startPhase(phaseKey: string, reason: string): Promise<void> {
    const phase = this.def.phases.get(phaseKey);
    if (!phase) throw notFound('Phase');
    if (this.inst.status !== 'active') throw badRequest('This workflow has ended.');
    if (phase.mode === 'ongoing') { await this.activatePhase(phase); return; }
    const state = this.phaseState(phaseKey);
    const rows = [...this.rows.values()].filter((r) => r.phase_key === phaseKey);
    if (state.status === 'active' && rows.some(isOpen)) throw badRequest(`"${phase.title}" is already under way.`);
    if (phase.mode === 'once' && state.status === 'done') throw badRequest(`"${phase.title}" is finished and runs once. A supervisor can reopen a step in it.`);
    const iteration = Math.max(0, ...rows.map((r) => r.iteration)) + 1;
    for (const row of rows) {
      if (row.status === 'not_started') continue;
      Object.assign(row, { status: 'not_started', outcome: null, completed_at: null, completed_by: null, completed_via: null, skip_reason: null, blocked_reason: null, evidence: null, task_id: null, due_date: null, due_at: null, deadline: null, reminders_sent: [], escalated_at: null, available_at: null, started_at: null } satisfies Partial<StepRow>);
      await this.save(row);
    }
    await this.log('phase_requested', null, { phase: phaseKey, reason });
    for (const entry of phase.entry) await this.activate(entry, { key: null, iteration, edge: 'start' });
  }

  // ----- Moving through steps -----

  async activate(stepKey: string, from: { key: string | null; iteration: number; edge: Branch['kind'] | 'start' }): Promise<void> {
    const def = this.def.steps.get(stepKey);
    const row = this.rows.get(stepKey);
    if (!def || !row || def.informational || this.inst.status !== 'active') return;
    const phase = this.def.phases.get(def.phase)!;
    if (phase.mode === 'ongoing') { await this.activatePhase(phase); return; }
    if (isOpen(row)) return;
    let iteration = Math.max(1, from.iteration);
    if (row.status === 'skipped' && row.completed_via === 'override' && !row.available_at && from.edge !== 'loop_back') {
      // A supervisor skipped this step before the case reached it: the case goes on to what follows. A decision still needs its answer.
      const { scope, options } = await this.context();
      const choice = chooseBranches(def, scope, null, options);
      if (!choice.waiting) {
        row.iteration = iteration; row.available_at = now();
        await this.save(row);
        for (const branch of choice.followed) await this.activate(branch.to, { key: def.key, iteration, edge: branch.kind });
        await this.closePhaseIfIdle(def.phase, def.ends === 'phase');
        return;
      }
    } else if (row.status === 'done' || row.status === 'skipped') {
      // A loop-back runs the step again. A normal arrow reopens a finished step only when it arrives from a later pass round a loop.
      if (from.edge === 'loop_back') iteration = Math.max(row.iteration, from.iteration) + 1;
      else if (from.edge === 'start') iteration = Math.max(row.iteration + 1, from.iteration);
      else if (row.iteration < from.iteration) iteration = from.iteration;
      else return;
    } else if (from.edge === 'loop_back') iteration = from.iteration + 1; // A case that started further on goes back to a step it never had: what follows runs again all the same.
    if (++this.activations > 600) { await this.log('stopped_runaway', stepKey, { message: 'Too many steps opened at once, so the workflow stopped.' }); return; }
    Object.assign(row, { iteration, outcome: null, completed_at: null, completed_by: null, completed_via: null, skip_reason: null, blocked_reason: null, evidence: null, note: null, task_id: null, due_date: null, due_at: null, reminders_sent: [], escalated_at: null, started_at: null, owner_note: null } satisfies Partial<StepRow>);
    row.deadline = from.key ? ({ from: from.key } as StoredDeadline) : null;
    await this.activatePhase(phase);
    const { scope, options } = await this.context();
    if (def.entryConditions && !evaluate(def.entryConditions, scope, options)) {
      row.status = 'blocked';
      row.blocked_reason = 'Waiting for a condition on the record to be met.';
      await this.save(row);
      await this.log('step_blocked', stepKey, { conditions: explain(def.entryConditions, scope, options).filter((c) => !c.passed) });
      return;
    }
    await this.open(row, def, from.key);
  }

  private async open(row: StepRow, def: StepDef, fromKey: string | null): Promise<void> {
    row.status = 'available'; row.available_at = now(); row.blocked_reason = null; if (this.reviewOf(def)) row.work = null; if (def.task?.wasSent && row.work) { row.work = null; await query(`update wf_step set work = null where id = $1`, [row.id]); }
    await this.save(row);
    if (def.onEnter?.length) await this.runActions(def.onEnter, def, 'enter');
    await this.applyDeadline(row, def, fromKey);
    if (def.role) { const who = await this.resolveRole(def.role); row.owner_id = who.userId; row.owner_note = who.note ?? null; }
    await this.save(row);
    await this.keepName(row, def);
    await this.log('step_available', def.key, { title: def.title, owner: row.owner_id, due: row.due_date, iteration: row.iteration });
    if (await this.passNotNeeded(row, def)) return;
    // A step the records already answer completes straight away and never needs a task.
    if (await this.tryComplete(row, def, null)) return;
    if (await this.settleApproval(row, def)) return;
    if (isOpen(row) && !row.task_id && this.needsTask(def)) await this.createTask(row, def);
  }

  /** The review a question waits for, when every answer is read from one ("Approve or return the care plan"). */
  private reviewOf(def: StepDef): string | null {
    if (def.kind !== 'decision') return null; const reviews = this.body.context.filter((c) => c.object === 'review_item').map((c) => c.alias);
    const fields = (g: ConditionGroup | undefined): string[] => (g?.conditions ?? []).flatMap((c) => ('conditions' in c ? fields(c) : [c.field])); const ways = def.next.filter((b) => b.kind !== 'reference');
    return ways.length ? reviews.find((alias) => ways.every((b) => fields(b.when).some((f) => f.startsWith(`${alias}.`)))) ?? null : null;
  }

  /**
   * An approval is work for its reviewer only while something waits for approval, and it goes to the person it was sent to. Before that, the lead of the case is asked to send it, where the step
   * names that work (`task.unsent`). Precedent: a Salesforce approval step, which has an assigned approver only once a record was submitted. Says whether the step is such an approval.
   */
  private async settleApproval(row: StepRow, def: StepDef, event: WorkflowEvent | null = null): Promise<boolean> {
    const alias = this.reviewOf(def); if (!alias || !isOpen(row) || row.status === 'blocked' || !this.needsTask(def)) return Boolean(alias);
    const { scope } = await this.context(); const review = scope.related?.[alias] as Record<string, unknown> | undefined; const asked = def.completion.approval ? await this.requestFor(def.completion.approval) : null; const sent = review?.status === 'pending' || Boolean(asked); const want = sent ? 'to_decide' : 'to_send';
    const moved = Boolean(event && event.object === 'review_item' && event.record.id === review?.id && ('reviewer_id' in event.changes || 'reviewer_role_id' in event.changes)) || Boolean(asked && row.owner_id && !asked.includes(row.owner_id));
    if (row.work === want && !(sent && moved)) return true;
    const who = sent ? await this.reviewer(review?.status === 'pending' ? review : { reviewer_id: asked?.[0] }, def) : await this.resolveRole(def.task?.unsent && this.body.responsibilities.some((r) => r.key === 'lead_care_manager') ? 'lead_care_manager' : def.role!);
    // A task from before the review was asked for, or one that asked to send it, ends with the reason. The reviewer's own task stays and only changes hands.
    if (row.task_id && (!sent || row.work === 'to_send')) { await this.closeTask(row, sent ? 'done' : 'cancelled', this.actor, sent ? 'It was sent for approval' : 'Nothing is waiting for approval'); row.task_id = null; }
    row.work = want; await query(`update wf_step set work = $2 where id = $1`, [row.id, want]);
    // Somebody who took the task over by hand keeps it, until the review itself goes to another person.
    if (!row.task_id || row.owner_note !== 'manual' || moved) { row.owner_id = who.userId; row.owner_note = who.note ?? null; }
    await this.save(row); await this.keepName(row, def);
    if (row.task_id) await this.syncTask(row, { assignee_id: row.owner_id, owner_id: row.owner_id }); else if (sent || def.task?.unsent) await this.createTask(row, def);
    return true;
  }

  /** Who has to decide the open approval request of this kind for the record, or null when none was asked for. */
  private async requestFor(process: string): Promise<string[] | null> {
    const [r] = await query<{ steps: Array<{ approverIds: string[] }>; current_step: number }>(`select r.steps, r.current_step from approval_request r join approval_process p on p.id = r.process_id where r.agency_id = $1 and r.object = $2 and r.record_id = $3 and r.status = 'pending' and p.key = $4 order by r.submitted_at desc limit 1`, [this.inst.agency_id, this.inst.subject_object, this.inst.subject_id, process]);
    return r ? r.steps[r.current_step]?.approverIds ?? [] : null;
  }

  /** Who decides a review: the person it was sent to, else somebody in the role it was sent to, else whoever the step names. Never its author, and nobody who cannot open the case. */
  private async reviewer(review: Record<string, unknown>, def: StepDef): Promise<{ userId: string | null; note?: string }> {
    const people = await this.people(); const may = async (id: unknown) => typeof id === 'string' && id !== review.requested_by && people.some((p) => p.user_id === id) && (await this.opensSubject(id));
    if (await may(review.reviewer_id)) return { userId: String(review.reviewer_id) };
    if (review.reviewer_role_id && !review.reviewer_id) {
      const pool = (await query<{ id: string }>(`select user_id as id from membership where agency_id = $1 and status = 'active' and role_id = $2`, [this.inst.agency_id, review.reviewer_role_id])).map((p) => p.id); const able: string[] = []; for (const id of pool) if (await may(id)) able.push(id);
      const picked = await pickFrom(this.inst.agency_id, able, 'least_loaded', `wf:${this.inst.definition_id}:${def.key}`); if (picked) return { userId: picked };
    }
    for (const role of [def.role!, ...(this.body.responsibilities.some((r) => r.key === 'supervisor') ? ['supervisor'] : [])]) { const next = await this.resolveRole(role); if (await may(next.userId)) return { userId: next.userId, note: review.reviewer_id ? 'The person it was sent to cannot open this case.' : next.note }; }
    return { userId: null, note: 'Nobody who may approve this can open the case.' };
  }

  /** Which rules made a task: they stay the ones it was made under, whatever is published later (PROG-005, PROG-006). */
  private versionName(): string { return `${this.def.name}, version ${this.def.version}`; }

  /** A step whose task was marked done before its answer or proof was there gets its task back: without one nobody is asked and the case stands still. */
  async keepTask(row: StepRow, def: StepDef): Promise<void> {
    if (!isOpen(row) || row.status === 'blocked' || row.task_id || !this.needsTask(def) || await this.waitsForClosing(def)) return;
    const [last] = await query<{ type: string }>(`select type from wf_event where instance_id = $1 and step_key = $2 order by id desc limit 1`, [this.inst.id, row.step_key]);
    if (last && (last.type === 'waits_for_closing' || (row.status === 'in_progress' && ['awaiting_outcome', 'awaiting_evidence'].includes(last.type)))) await this.createTask(row, def);
  }
  /** While a case is being closed, its workflow asks for nothing but the closing itself: otherwise each finished step would bring the next one and the closing would never be ready. */
  async waitsForClosing(def: StepDef): Promise<boolean> {
    if (this.inst.subject_object !== 'episode' || worksOnClosing(def)) return false;
    return (await this.context()).subject?.stage === 'closing';
  }
  private needsTask(def: StepDef): boolean {
    // The test of a draft walks the steps; it makes no work for anybody.
    return !rehearsing() && !def.informational && !def.routine && Boolean(def.role) && !['auto', 'timer'].includes(def.completion.mode) && def.task?.create !== false;
  }

  /** A text of the workflow with the plan of this case in it: the template was written for one plan, and other plans' cases follow it too. */
  async planWords(): Promise<(text: string) => string> { if (!this.def.writtenFor) return (text) => text; const { subject } = await this.context(); const { plan } = await caseNames(subject); return (text) => planInWords(text, this.def.writtenFor!, plan); }

  /** What a person reads: the subject of the step's task, with the plan and the program of this case. */
  async taskName(def: StepDef, row?: StepRow, asSet = false): Promise<string> { const { scope, options, subject } = await this.context(); if (!asSet && backupLeft(def, subject)) return NAME_BACKUP; return (await this.planWords())(render((row?.work === 'to_send' && def.task?.unsent) || (row?.work === 'was_sent' && def.task?.wasSent) || taskSubject(def), scope, options)).replace(/\s+/g, ' ').trim().slice(0, 255); }

  /** The name is kept beside the title, for lists and notices that are asked without opening the workflow. */
  private async keepName(row: StepRow, def: StepDef): Promise<string> { const named = await this.taskName(def, row); await query(`update wf_step set task_name = $2 where id = $1 and task_name is distinct from $2`, [row.id, named === def.title ? null : named]); return named; }

  /** Open tasks that still have the name an earlier edition gave them, and with `answers` how their question is answered. What somebody wrote stays. */
  async renameTasks(answers = true): Promise<void> {
    const say = await this.planWords();
    for (const row of this.rows.values()) {
      const def = this.def.steps.get(row.step_key); if (!def || !isOpen(row)) continue;
      const nobody = renamedNobody(row.owner_note ?? ''); if (row.owner_note && nobody !== row.owner_note) { row.owner_note = nobody; await query(`update wf_step set owner_note = $2 where id = $1`, [row.id, nobody]); }
      const named = await this.keepName(row, def); if (!row.task_id) continue;
      const task = await getRecord(this.ctx, 'task', row.task_id, { system: true }).catch(ifMissing(null)); if (!task || ['done', 'cancelled'].includes(String(task.status))) continue;
      const was = (text: string) => oldSubjects(def).find((o) => text === o.slice(0, 255) || text.startsWith(`${o}: `) || text.startsWith(`${o}\n`)); const patch: Record<string, unknown> = {};
      const subject = String(task.subject ?? ''); const old = was(subject); if (old && named !== old) patch.subject = `${named}${subject.slice(old.length)}`.slice(0, 255);
      // A task of a restricted case keeps the name of its work in the details.
      const about = String(task.description ?? ''); const inside = subject.startsWith('Complete a task on ') ? was(about) : undefined; let text = inside ? `${named}${about.slice(inside.length)}` : about;
      const ask = answers ? askingLine(def) : null; if (ask) text = text.replace(/^Select an outcome on the workflow: .*$/m, () => say(ask));
      // The template's own texts name the plan it was written for; what a person wrote stays as it is.
      for (const own of [def.description, ask]) if (own && say(own) !== own) text = text.replace(own, () => say(own)); text = renamedNobody(text); if (text !== about) patch.description = text;
      if (Object.keys(patch).length) await updateRecord(this.ctx, 'task', row.task_id, patch, { system: true, quiet: true, reason: 'The task says what to do instead of naming the step' });
    }
  }

  private async createTask(row: StepRow, def: StepDef): Promise<void> {
    const { subject } = await this.context();
    if (!subject) return;
    if (await this.waitsForClosing(def)) { await this.log('waits_for_closing', row.step_key, { message: 'The case is being closed. This step gets its task only if the closing is stopped.' }); return; }
    // A step without a deadline only notes which step led to it: that is no deadline, and nothing about it is unverified.
    const deadline = row.deadline?.label ? row.deadline : null;
    // What a step of a restricted case is called stays inside the case: the details open with it.
    const quiet = this.inst.subject_object === 'episode' ? await quietCase(this.inst.agency_id, this.inst.subject_id) : null; const named = await this.taskName(def, row); const say = await this.planWords();
    if (!row.owner_id && backupLeft(def, subject)) { row.owner_id = await this.staffsCase(subject); if (row.owner_id) row.owner_note = null; }
    const lines = [quiet ? named : null, def.description ? say(def.description) : null];
    if (row.work !== 'to_send') { const ask = askingLine(def); lines.push(ask && say(ask)); }
    if (deadline?.date && deadline.confirmed) lines.push(`Due ${usDay(deadline.date)}. ${clockLabelWords(deadline.label, true)}.${deadline.text ? ` Source: ${deadline.text}` : ''}${deadline.edition ? ` (${deadline.edition})` : ''}${deadline.weekendsOnly ? ' Counted skipping weekends only, because no holiday list is set up.' : ''}`);
    else if (deadline && !deadline.confirmed) lines.push(`Deadline unverified.${deadline.text ? ` ${deadline.text}` : ''}${deadline.date ? ` A reminder is set for ${usDay(deadline.date)}.` : ''}`);
    if (!def.source.confirmed) lines.push('How this step is done is not yet confirmed with the plan.');
    if (row.owner_note) lines.push(row.owner_note);
    if (def.evidence?.some((e) => e.required)) lines.push(`Required to finish: ${def.evidence.filter((e) => e.required).map((e) => e.label).join('; ')}.`);
    const type = def.task?.taskType ?? (def.source.humanSignature ? 'signature_needed' : def.kind === 'decision' ? 'review' : def.kind === 'document' ? 'document_needed' : deadline?.confirmed && deadline.date ? 'deadline' : 'to_do');
    const remindAt = deadline && !deadline.confirmed && deadline.date ? new Date(startOfDayInZone(deadline.date, this.ctx.agency.timezone).getTime() + 9 * 3600_000).toISOString() : null;
    // The case's backup is the task's backup too (TASK-075).
    const [backup] = this.inst.subject_object === 'episode' ? await query<{ id: string | null }>(`select backup_care_manager_id as id from o_episode where id = $1 and agency_id = $2`, [this.inst.subject_id, this.inst.agency_id]) : [];
    try {
      const values: Record<string, unknown> = {
        subject: quiet ? `Complete a task on ${quiet}` : named, description: lines.filter(Boolean).join('\n\n'), type, priority: def.task?.priority ?? 'normal',
        status: 'open', assignee_id: row.owner_id, owner_id: row.owner_id, ...(backup?.id && backup.id !== row.owner_id ? { backup_assignee_id: backup.id } : {}),
        // Task views list, filter and group by what a deadline rests on (TASK-054).
        ...(deadline ? { deadline_label: clockLabelWords(deadline.label, deadline.confirmed), deadline_source: `${deadline.text ?? ''}${deadline.edition ? ` (${deadline.edition})` : ''}`.trim().slice(0, 500) || null } : {}), due_date: row.due_date, ...(deadline && !deadline.confirmed ? { due_date_basis: UNVERIFIED } : deadline?.weekendsOnly ? { due_date_basis: WEEKENDS_ONLY } : {}), remind_at: remindAt, source: 'workflow', source_key: `wf:${this.inst.id}:${def.key}`, rule_version: deadline?.version ?? this.versionName(), ...taskLinks(this.inst.subject_object, subject),
      };
      // A rule may have asked for the same work already. Its task becomes the step's own, with its person and the earlier date.
      const work = workOfStep(def); if (work) await query(`update wf_step set work = $2 where id = $1`, [row.id, work]); const there = this.inst.subject_object === 'episode' ? await taskToAdopt(this.inst.agency_id, work, this.inst.subject_id) : null;
      if (there) { const waits = /: \d[\d,]* charges? on hold$/.exec(there.subject)?.[0] ?? ''; const due = earlier(row.due_date, there.due); delete values.status; Object.assign(values, { due_date: due, subject: `${String(values.subject)}${waits}`.slice(0, 255), assignee_id: there.assignee_id ?? values.assignee_id, description: [values.description, there.about].filter(Boolean).join('\n\n') }); row.due_date = due; }
      if (!row.due_date && !values.due_date && def.task?.noLaterThan) { const { scope } = await this.context(); const last = dayOf(readPath(scope, def.task.noLaterThan)); if (last) Object.assign(values, { due_date: last, due_date_basis: OF_THE_CASE }); }
      const task = there ? await updateRecord(this.ctx, 'task', there.id, values, { system: true, reason: 'The workflow asks for the same work' }) : await createRecord(this.ctx, 'task', values, { system: true });
      row.task_id = task.id;
      await this.save(row);
      // Charges that wait for an authorization are told on this task from now on, not on one of their own.
      if ((work?.startsWith('authorization') || def.key === REFERRAL_STEP) && subject.payer_id) await (await import('../billing/blockers.js')).syncBlockers(this.ctx, [`authorization:${this.inst.subject_id}:${String(subject.payer_id)}`]);
    } catch (error) {
      await this.log('task_failed', def.key, { message: error instanceof Error ? error.message : String(error) });
    }
  }

  private async closeTask(row: StepRow, status: 'done' | 'cancelled', actor: Actor = this.actor, reason?: string): Promise<void> {
    if (!row.task_id) return;
    try {
      const task = await getRecord(this.ctx, 'task', row.task_id, { system: true });
      if (['done', 'cancelled'].includes(String(task.status))) return;
      if (status === 'cancelled') await updateRecord(this.ctx, 'task', row.task_id, { status: 'cancelled', cancel_reason: reason ?? 'The related workflow step was canceled or skipped' }, { system: true, reason });
      else if (actor.ctx) await updateRecord(actor.ctx, 'task', row.task_id, { status: 'done' }, { system: true, reason });
      // The software itself finished the step: the task closes with no person named as having done it.
      else await updateRecord(this.ctx, 'task', row.task_id, { status: 'done', completed_at: now().toISOString() }, { system: true, skipHooks: true, reason });
    } catch (error) {
      await this.log('task_failed', row.step_key, { message: error instanceof Error ? error.message : String(error) });
    }
  }

  private async syncTask(row: StepRow, patch: Record<string, unknown>): Promise<void> {
    if (!row.task_id) return;
    await updateRecord(this.ctx, 'task', row.task_id, patch, { system: true }).catch(async (error: unknown) => this.log('task_failed', row.step_key, { message: error instanceof Error ? error.message : String(error) }));
  }

  private async runActions(actions: Action[], def: StepDef, when: 'enter' | 'complete'): Promise<void> {
    const { scope, options, relatedObjects, subject } = await this.context();
    if (!subject) return;
    const env: ActionEnv = {
      ctx: this.ctx, object: this.inst.subject_object, record: subject, scope, options, calendar: this.setup.calendar, timezone: this.ctx.agency.timezone,
      source: { kind: 'workflow', key: `wf:${this.inst.id}:${def.key}:${when}`, label: `Workflow step “${def.title}”` }, triggeringUserId: this.actor.id === SYSTEM_USER_ID ? null : this.actor.id, relatedObjects,
      resolveResponsibility: (role) => this.resolveRole(role),
    };
    // A wait inside a step's actions is not supported; the rest of the actions run straight away.
    const outcome = await executeActions(actions.filter((a) => a.type !== 'wait'), env);
    this.invalidate();
    await this.log('actions_run', def.key, { when, results: outcome.results.map((r) => ({ type: r.type, status: r.status, detail: r.detail, error: r.error })) });
  }

  /** Completes a step by itself when its definition says a record, a field or the clock completes it. */
  async tryComplete(row: StepRow, def: StepDef, event: WorkflowEvent | null): Promise<boolean> {
    if (!isOpen(row) || row.status === 'blocked' || def.routine || this.inst.status !== 'active') return false;
    const { scope, options } = await this.context();
    const completion = def.completion;
    let met = false;
    if (completion.mode === 'auto') met = true;
    else if (completion.mode === 'field_value') { const field = (row.iteration > 1 && completion.fieldAgain) || completion.field; met = Boolean(field?.conditions.length) && evaluate(field, scope, options); }
    else if (completion.mode === 'record_event') {
      // On a loop back, only a record made after the step opened again counts: the earlier one was used by the last round.
      // (A step keeps one row across rounds, so the last round's completion comes from the workflow's event log.)
      const [last] = row.iteration > 1 ? await query<{ at: Date | null }>(`select max(at) as at from wf_event where instance_id = $1 and step_key = $2 and type = 'step_completed'`, [this.inst.id, row.step_key]) : [];
      const since = last?.at ? new Date(last.at) : null;
      // Work sent for review again counts from the day it was sent again.
      const madeAt = (r: Record<string, unknown>) => { const at = r.requested_at ?? r.created_at; return new Date(String(at instanceof Date ? at.toISOString() : at)).getTime(); };
      if (event && since && event.record.created_at && madeAt(event.record) < since.getTime()) event = null;
      met = Boolean(event && completion.event && this.matchesEvent(completion.event, event));
      // Work done before the case reached this step still counts: an outreach attempt logged while intake was
      // open completes "attempt contact" when the case gets there, credited to the person who logged it.
      if (!met && !event && completion.event) {
        const earlier = await this.earlierRecord(completion.event, since);
        if (earlier) { met = true; event = earlier; }
      }
    }
    else if (completion.mode === 'form_signed') met = Boolean(event && completion.form && this.isSignedForm(completion.form, event));
    else if (completion.mode === 'timer') { const due = row.due_at ?? (row.deadline?.at ? new Date(row.deadline.at) : null); const date = row.due_date ?? row.deadline?.date ?? null; met = due ? due.getTime() <= now().getTime() : Boolean(date && date <= options.today!); }

    const proof = met ? null : await this.proofOf(row, def, scope, options);
    if (proof) { await this.complete(row, def, { via: 'record', actor: completion.proof!.skipTo ? systemActor : this.actorOfField(completion.proof!.when, event), at: proof.at, note: proof.words, ...(completion.proof!.skipTo ? { skip: `Not needed anymore. ${proof.words}`, follow: [{ to: completion.proof!.skipTo, kind: 'flow' }] } : {}) }); return true; }
    const choosing = def.kind === 'decision' || def.exclusive;
    if (choosing) {
      // A decision completes by itself only when its outcome can be read from the records.
      const choice = chooseBranches(def, scope, null, options);
      if (choice.waiting) return false;
      if (completion.mode !== 'auto' && completion.mode !== 'manual' && !met) return false;
      const branch = def.next.find((b) => b.when?.conditions.length && choice.followed.includes(b)); const answer = branch?.when;
      if (branch?.fresh && !(await this.isFresh(row, branch, scope))) return false;
      await this.complete(row, def, { via: 'record', outcome: choice.followed[0]?.label ?? null, note: answer ? await this.answeredBy(answer, scope) : null, actor: this.actorOfField(answer, event) });
      return true;
    }
    if (!met) return false;
    await this.complete(row, def, { via: completion.mode === 'auto' ? 'auto' : completion.mode === 'timer' ? 'timer' : 'record', actor: completion.mode === 'auto' || completion.mode === 'timer' ? systemActor : completion.mode === 'field_value' ? this.actorOfField(completion.field, event) : event?.actor ?? systemActor });
    return true;
  }

  /**
   * A later record that could not be there without this step's work, with the words and the day it stands under. A person who opened the step again knows better than the proof, so it does not close
   * the step a second time. In a later round only a record made since the round began counts; what is true of the case or the member now needs no such check.
   */
  private async proofOf(row: StepRow, def: StepDef, scope: Scope, options: EvalOptions): Promise<{ words: string; at: Date | null } | null> {
    const proof = def.completion.proof; if (!proof?.when.conditions.length || !evaluate(proof.when, scope, options)) return null;
    const [last] = await query<{ type: string; actor_id: string | null; at: Date }>(`select type, actor_id, at from wf_event where instance_id = $1 and step_key = $2 and type in ('step_completed', 'step_skipped', 'step_reopened') order by at desc, id desc limit 1`, [this.inst.id, row.step_key]);
    if (last?.type === 'step_reopened' && last.actor_id && last.actor_id !== SYSTEM_USER_ID) return null;
    if (row.iteration > 1) {
      const fields = (g: ConditionGroup): string[] => g.conditions.flatMap((c) => ('conditions' in c ? fields(c) : [c.field])); const started = this.phaseState(row.phase_key).startedAt; const since = Math.max(last ? new Date(last.at).getTime() : 0, started ? new Date(started).getTime() : 0);
      const others = [...new Set(fields(proof.when).map((f) => f.split('.')[0]!))].filter((h) => !['subject', 'record', 'member', 'plan_rules', 'case_needs'].includes(h));
      if (others.some((h) => { const made = scope.related?.[h]?.created_at; return !made || new Date(made instanceof Date ? made : String(made)).getTime() < since; }) && last) return null;
    }
    const on = proof.on ? dayOf(readPath(scope, proof.on)) : null; const at = on ? new Date(Math.min(startOfDayInZone(on, this.ctx.agency.timezone).getTime() + 12 * 3600_000, now().getTime())) : null;
    return { words: (await this.answeredBy(proof.when, scope)) ?? 'The records of the case.', at };
  }

  /** Nothing on file proves this sending, and its date has passed. The person is asked once whether it was sent; until they answer, nobody is told to send it again. */
  async askIfSent(row: StepRow, def: StepDef): Promise<void> {
    if (!def.task?.wasSent || row.work || !isOpen(row) || row.status === 'blocked') return;
    const today = dateInZone(now(), this.ctx.agency.timezone); const [task] = row.task_id ? await query<{ due: string | null }>(`select to_char(due_date, 'YYYY-MM-DD') as due from o_task where id = $1`, [row.task_id]) : []; const due = row.due_date ?? task?.due; if (!due || due >= today) return;
    await this.renameAs(row, def, 'was_sent');
  }
  /** The task of a step has the date of the case ("Care plan due") and no other: the work has one due date in every list, also after the date of the case moved. The agency's own target counts only while the case has no date. */
  private async keepWithin(row: StepRow, def: StepDef): Promise<void> {
    if (!def.task?.noLaterThan || !row.task_id || row.due_date || !isOpen(row)) return; const { scope } = await this.context(); const last = dayOf(readPath(scope, def.task.noLaterThan)); if (!last) return;
    const [task] = await query<{ due: string | null; basis: string | null }>(`select to_char(due_date, 'YYYY-MM-DD') as due, due_date_basis as basis from o_task where id = $1 and status not in ('done', 'cancelled')`, [row.task_id]);
    // A date that a person set has no basis and stays.
    if (task && task.due !== last && ((task.basis === OF_THE_CASE) || task.basis?.startsWith('Agency target'))) await this.syncTask(row, { due_date: last, due_date_basis: OF_THE_CASE });
  }
  /** The case has a lead now and only the backup is missing: the task says so, and goes from the new lead back to whoever staffs the case. */
  private async askForBackup(row: StepRow, def: StepDef): Promise<void> {
    if (!row.task_id || !isOpen(row) || !asksForTeam(def)) return; const { subject } = await this.context(); if (!backupLeft(def, subject)) return;
    const before = await this.taskName(def, row, true); const task = await getRecord(this.ctx, 'task', row.task_id, { system: true }).catch(ifMissing(null)); if (!task) return;
    const patch: Record<string, unknown> = {}; if (task.subject === before) patch.subject = await this.keepName(row, def); const about = String(task.description ?? ''); if (about.startsWith(before)) patch.description = `${NAME_BACKUP}${about.slice(before.length)}`;
    if (Object.keys(patch).length) await this.syncTask(row, patch);
  }
  /** Who staffs a case that has no supervisor on file: the person who handled its referral. Never the lead, who was just given the case. */
  private async staffsCase(subject: Record<string, unknown>): Promise<string | null> {
    const [r] = subject.referral_id ? await query<{ id: string | null }>(`select r.owner_id as id from o_referral r join membership m on m.agency_id = r.agency_id and m.user_id = r.owner_id and m.status = 'active' where r.agency_id = $1 and r.id = $2`, [this.inst.agency_id, subject.referral_id]) : [];
    return r?.id && r.id !== subject.care_manager_id && (await this.opensSubject(r.id)) ? r.id : null;
  }
  private async renameAs(row: StepRow, def: StepDef, work: 'was_sent' | 'not_sent'): Promise<void> {
    const before = await this.taskName(def, row); row.work = work; await query(`update wf_step set work = $2 where id = $1`, [row.id, work]); const named = await this.keepName(row, def); if (!row.task_id) return;
    const task = await getRecord(this.ctx, 'task', row.task_id, { system: true }).catch(ifMissing(null)); if (!task) return;
    // In a restricted case the subject stays neutral and the name stands in the details.
    const patch: Record<string, unknown> = {}; if (task.subject === before) patch.subject = named; const about = String(task.description ?? ''); if (about.startsWith(before)) patch.description = `${named}${about.slice(before.length)}`;
    if (Object.keys(patch).length) await this.syncTask(row, patch);
  }
  /** The answer to “Was this sent?”. Yes finishes the step under the day it was sent, with the name of who said so. Not yet leaves it open as work, and it is not asked again. */
  async answerSent(ctx: Ctx, stepKey: string, input: { sent: boolean; on?: string | null; confirmation?: string | null }): Promise<void> {
    const { row, def } = this.step(stepKey);
    if (this.inst.status !== 'active') throw badRequest('This workflow has ended.');
    if (!def.task?.wasSent || !isOpen(row) || row.status === 'blocked') throw badRequest('This step does not wait for this answer.');
    if (!input.sent) { await this.renameAs(row, def, 'not_sent'); await this.log('step_answered', stepKey, { title: def.title, outcome: 'Not sent yet' }, actorOf(ctx)); return; }
    const today = dateInZone(now(), this.ctx.agency.timezone); if (!input.on) throw badRequest('Date sent is required.'); if (input.on > today) throw badRequest('The date sent cannot be in the future.');
    const said = `Sent on ${usDay(input.on)}`; const given = input.confirmation?.trim() || null; const first = def.evidence?.find((e) => e.type === 'text')?.key;
    await this.complete(row, def, { via: 'manual', evidence: first ? { [first]: given ?? said } : null, note: `${said}, as answered by ${ctx.user.name}.${given ? '' : ' No confirmation number was given.'}`, actor: actorOf(ctx), at: new Date(Math.min(startOfDayInZone(input.on, this.ctx.agency.timezone).getTime() + 12 * 3600_000, now().getTime())) });
  }

  /** Which records answered a question, so that a person can see it and correct the record: "Authorization: Status, Approved (Dec 22, 2026)". The case and the member are said without their values. */
  private async answeredBy(group: ConditionGroup, scope: Scope): Promise<string | null> {
    const fields = (g: ConditionGroup): string[] => g.conditions.flatMap((c) => ('conditions' in c ? fields(c) : [c.field])); const said: string[] = []; const without: string[] = []; const related = Object.fromEntries(this.body.context.map((c) => [c.alias, c.object]));
    for (const path of new Set(fields(group))) {
      const value = readPath(scope, path); const head = path.split('.')[0]!; const told = await fieldName(this.inst.agency_id, this.inst.subject_object, path, related); const kind = related[head] === 'review_item' ? scope.related?.[head]?.type : null;
      const name = kind ? told.replace(/^[^:]+/, `Review (${(await valueName(this.inst.agency_id, this.inst.subject_object, `${head}.type`, kind, related)).toLowerCase()})`) : told;
      if (value === null || value === undefined || value === '') { without.push(name); continue; }
      const from = scope.related?.[head]; const on = from && /^(subject|record|member|plan_rules)\./.test(path) === false ? DECIDED.map((k) => from[k]).find(Boolean) : null;
      said.push(path.startsWith('member.') ? name : `${name}, ${path.startsWith('plan_rules.') ? (value === 'no' ? 'No' : value === 'yes' ? 'Yes' : String(value)) : await valueName(this.inst.agency_id, this.inst.subject_object, path, value, related)}${on ? ` (${usDay(typeof on === 'string' && on.length === 10 ? on : dateInZone(new Date(on instanceof Date ? on : String(on)), this.ctx.agency.timezone))})` : ''}`);
    }
    return (said.length ? `${said.join('. ')}.` : without.length ? `${without.map((name) => `${name}: nothing on file`).join('. ')}.` : 'The records of the case.').slice(0, 1000);
  }

  /** A record of an earlier round does not answer this one: it must have changed since the step was last answered, or since the phase started. */
  private async isFresh(row: StepRow, branch: Branch, scope: Scope): Promise<boolean> {
    const [last] = row.iteration > 1 ? await query<{ at: Date | null }>(`select max(at) as at from wf_event where instance_id = $1 and step_key = $2 and type = 'step_completed'`, [this.inst.id, row.step_key]) : [];
    const since = last?.at ? new Date(last.at) : this.phaseState(row.phase_key).startedAt ? new Date(this.phaseState(row.phase_key).startedAt!) : null; if (!since) return true;
    const heads = (g: ConditionGroup): string[] => g.conditions.flatMap((c) => ('conditions' in c ? heads(c) : [c.field.split('.')[0]!]));
    return [...new Set(heads(branch.when!))].some((h) => { const r = h === 'subject' || h === 'record' ? scope.record : scope.related?.[h]; const at = r?.updated_at ?? r?.created_at; return Boolean(at) && new Date(at instanceof Date ? at : String(at)).getTime() >= since.getTime(); });
  }

  /** The person credited with a step a field completes: whoever just changed that field. When the change was made at
   *  another time, nobody is named; saving something else never puts a person's name on the step. */
  private actorOfField(group: ConditionGroup | undefined, event: WorkflowEvent | null): Actor {
    if (!event || !group) return systemActor;
    const fields = (g: ConditionGroup): string[] => g.conditions.flatMap((c) => ('conditions' in c ? fields(c) : [c.field]));
    const aliasOf = (alias: string) => (alias === 'subject' || alias === 'record' ? this.inst.subject_object : this.body.context.find((c) => c.alias === alias)?.object ?? alias);
    const touched = fields(group).some((path) => {
      const [alias, field] = path.split('.');
      return aliasOf(alias!) === event.object && (event.type === 'created' || Boolean(field && field in event.changes));
    });
    return touched ? event.actor : systemActor;
  }

  /** Whether the records already show a step's work, for a step the case has not reached. Only facts someone recorded
   *  count (a field with a value, a record that exists). A question is answered when the case reaches it. */
  private async provenBy(def: StepDef, event: WorkflowEvent | null): Promise<{ actor: Actor; at: Date | null } | null> {
    if (def.informational || def.routine || def.kind === 'decision' || def.exclusive || comesBack(def)) return null;
    const { scope, options } = await this.context();
    if (def.entryConditions && !evaluate(def.entryConditions, scope, options)) return null;
    const c = def.completion;
    if (c.mode === 'field_value') return c.field?.conditions.length && evaluate(c.field, scope, options) ? { actor: this.actorOfField(c.field, event), at: null } : null;
    if (c.mode === 'record_event' && c.event) {
      const earlier = await this.earlierRecord(c.event, null);
      const made = earlier?.record.created_at;
      return earlier ? { actor: earlier.actor, at: made ? new Date(made instanceof Date ? made : String(made)) : null } : null;
    }
    return null;
  }

  /** Where the arrows lead from a step without going back, inside phases that run once or are under way. */
  private ahead(def: StepDef): StepDef[] {
    return def.next.filter((b) => b.kind === 'flow').map((b) => this.def.steps.get(b.to)).filter((s): s is StepDef => {
      const phase = s && this.def.phases.get(s.phase);
      return Boolean(phase && (phase.mode === 'once' || (phase.mode === 'repeatable' && this.phaseState(phase.key).status === 'active')));
    });
  }

  /**
   * Lets the workflow follow the records in whatever order the work was done. Two things happen, over and over, until
   * nothing changes:
   *  - a step ahead of the case whose work is already on record is finished from that record;
   *  - an open step marked `passable` (planning a contact, asking whether more documents are needed) is passed when
   *    something after it is already on record, and says so. Nobody is named as having done it.
   * Every other open step stays open until its own record exists or a person answers it, even when later work is done.
   */
  private async followRecords(event: WorkflowEvent | null): Promise<void> {
    for (let turn = 0; turn < 300 && this.inst.status === 'active'; turn += 1) {
      if (await this.finishRecordedStep(event)) continue;
      if (await this.passOvertakenStep()) continue;
      return;
    }
  }

  private async finishRecordedStep(event: WorkflowEvent | null): Promise<boolean> {
    const queue: Array<{ def: StepDef; iteration: number }> = [];
    const seen = new Set<string>();
    for (const row of this.rows.values()) { const def = isOpen(row) ? this.def.steps.get(row.step_key) : undefined; if (def && !def.routine) queue.push({ def, iteration: row.iteration }); }
    while (queue.length) {
      const from = queue.shift()!;
      for (const def of this.ahead(from.def)) {
        if (seen.has(def.key)) continue;
        seen.add(def.key);
        const row = this.rows.get(def.key);
        const proof = row?.status === 'not_started' ? await this.provenBy(def, event) : null;
        if (row && proof) {
          row.iteration = Math.max(1, from.iteration); row.available_at = now();
          await this.activatePhase(this.def.phases.get(def.phase)!);
          await this.complete(row, def, { via: 'record', actor: proof.actor, at: proof.at });
          return true;
        }
        queue.push({ def, iteration: from.iteration });
      }
    }
    return false;
  }

  /** Whether this case has no use for the step (`needed`). Work already done on it stays. */
  async notNeeded(def: StepDef): Promise<boolean> { if (!def.needed) return false; const { scope, options } = await this.context(); return !evaluate(def.needed.when, scope, options); }
  private async passNotNeeded(row: StepRow, def: StepDef): Promise<boolean> {
    if (!isOpen(row) || !(await this.notNeeded(def))) return false;
    await this.complete(row, def, { via: 'record', actor: systemActor, skip: def.needed!.because }); return true;
  }

  /** A step that was passed because this case had no use for it comes back when a record says that it has (`needed.again`): a conservator is entered after the consent step. */
  private async bringBackNeeded(): Promise<void> {
    if (['closing', 'closed'].includes(String((await this.context()).subject?.stage))) return;
    for (const row of [...this.rows.values()]) {
      const def = this.def.steps.get(row.step_key); if (!def?.needed?.again || row.status !== 'skipped' || row.skip_reason !== def.needed.because || await this.notNeeded(def)) continue;
      await this.log('step_reopened', def.key, { reason: 'The records of the case now ask for this step.', title: def.title, was: row.status });
      await this.activate(def.key, { key: null, iteration: row.iteration, edge: 'loop_back' });
    }
  }

  private async passOvertakenStep(): Promise<boolean> {
    for (const row of this.rows.values()) {
      const def = this.def.steps.get(row.step_key);
      if (def && await this.passNotNeeded(row, def)) return true;
      if (!def?.passable || !isOpen(row) || row.status === 'blocked') continue;
      const toward = await this.recordedAfter(row, def);
      if (!toward) continue;
      await this.complete(row, def, { via: 'record', actor: systemActor, skip: 'Passed: later work is already recorded', follow: [toward] });
      return true;
    }
    return false;
  }

  /** The branch out of an open step that leads to work already done in this round, crossing nothing that still has to be done. */
  private async recordedAfter(row: StepRow, def: StepDef): Promise<Branch | null> {
    const { scope, options } = await this.context();
    for (const first of def.next) {
      if (first.kind !== 'flow') continue;
      const queue = [first.to];
      const seen = new Set<string>([def.key]);
      while (queue.length) {
        const key = queue.shift()!;
        if (seen.has(key)) continue;
        seen.add(key);
        const step = this.def.steps.get(key);
        const at = this.rows.get(key);
        if (!step || !at || step.routine || step.informational) continue;
        const itself = ['auto', 'timer'].includes(step.completion.mode);
        // Work of an earlier round does not answer this one, except a fact that still holds (the member has agreed).
        const holds = step.completion.mode === 'field_value' && !comesBack(step) && Boolean(step.completion.field?.conditions.length) && evaluate(step.completion.field, scope, options);
        if (at.status === 'done' && !itself && (at.iteration >= row.iteration || holds)) return first;
        const choice = step.kind === 'decision' || step.exclusive ? chooseBranches(step, scope, null, options) : null;
        const answered = Boolean(choice && !choice.waiting);
        if (!itself && !step.passable && !answered && at.status !== 'done' && at.status !== 'skipped') continue;
        const onward = answered ? choice!.followed : step.next;
        for (const b of onward) if (b.kind === 'flow') queue.push(b.to);
      }
    }
    return null;
  }

  /** The newest existing record that would have completed a record-event step, as the event it was. */
  private async earlierRecord(match: EventMatch, since: Date | null): Promise<WorkflowEvent | null> {
    const object = getObject(match.object);
    if (!object) return null;
    const link = match.link === 'member' ? 'member_id' : match.link === 'subject' ? null : match.link ?? `${this.inst.subject_object}_id`;
    const id = match.link === 'member' ? this.inst.member_id : this.inst.subject_id;
    if (!id || (link && !object.fields.some((f) => f.key === link))) return null;
    // On a loop back (another outreach attempt, say), only work done after the step opened again counts.
    const rows = await query<Record<string, unknown>>(
      `select * from o_${object.key} where agency_id = $1 and deleted_at is null and ${link ? `${link} = $2` : 'id = $2'} ${since ? `and ${object.key === 'review_item' ? 'coalesce(requested_at, created_at)' : 'created_at'} > $3` : ''} order by created_at desc limit 50`, since ? [this.ctx.agency.id, id, since] : [this.ctx.agency.id, id]);
    for (const record of rows) {
      const candidate: WorkflowEvent = { agencyId: this.ctx.agency.id, type: 'created', object: object.key, record, previous: null, changes: {}, actor: await this.actorFor(record) };
      if (match.on === 'created' || this.matchesEvent({ ...match, on: 'any' }, { ...candidate, type: 'updated' })) {
        if (match.on !== 'created' || this.matchesEvent(match, candidate)) return candidate;
      }
    }
    return null;
  }

  private async actorFor(record: Record<string, unknown>): Promise<Actor> {
    const userId = typeof record.updated_by === 'string' ? record.updated_by : typeof record.created_by === 'string' ? record.created_by : null;
    if (!userId) return systemActor;
    const [u] = await query<{ name: string }>(`select name from "user" where id = $1`, [userId]);
    return u ? { id: userId, name: u.name } : systemActor;
  }

  private matchesEvent(match: EventMatch, event: WorkflowEvent): boolean {
    if (match.object !== event.object) return false;
    if (match.on !== 'any' && match.on !== event.type) return false;
    if (event.type !== 'created' && event.type !== 'updated') return false;
    if (!this.linked(match.link, event)) return false;
    return evaluate(match.conditions, { record: event.record, previous: event.previous, changes: event.changes }, { today: dateInZone(now(), this.ctx.agency.timezone) });
  }

  private linked(link: string | undefined, event: WorkflowEvent): boolean {
    if (link === 'member') return Boolean(this.inst.member_id) && (event.record.member_id === this.inst.member_id || (event.object === 'member' && event.record.id === this.inst.member_id));
    if (link === 'subject') return event.object === this.inst.subject_object && event.record.id === this.inst.subject_id;
    return event.record[link ?? `${this.inst.subject_object}_id`] === this.inst.subject_id;
  }

  private isSignedForm(form: string, event: WorkflowEvent): boolean {
    const norm = (v: unknown) => String(v ?? '').toLowerCase();
    return this.setup.settings.formObjects.some((config) => {
      if (config.object !== event.object) return false;
      if (!this.linked(config.link, event) && !this.linked(undefined, event)) return false;
      const key = norm(event.record[config.formField]);
      return (key === norm(form) || key.startsWith(`${norm(form)}_`)) && config.signedValues.includes(norm(event.record[config.statusField]));
    });
  }

  async complete(row: StepRow, def: StepDef, input: { via: string; outcome?: string | null; evidence?: Record<string, unknown> | null; note?: string | null; actor: Actor; skip?: string; follow?: Branch[]; at?: Date | null }): Promise<void> {
    const { scope, options } = await this.context();
    const choosing = def.kind === 'decision' || def.exclusive;
    let followed: Branch[] | null = input.follow ?? null;
    let outcome: string | null = null;
    if (choosing && !followed) {
      const choice = chooseBranches(def, scope, input.outcome ?? null, options);
      if (choice.waiting) throw badRequest(input.outcome ? choice.reason ?? 'Choose one of the outcomes.' : `Choose an outcome: ${def.next.filter((b) => b.kind !== 'reference' && b.label).map((b) => b.label).join(', ')}.`);
      followed = choice.followed;
      outcome = followed[0]?.label ?? null;
    }
    row.status = input.skip ? 'skipped' : 'done';
    row.skip_reason = input.skip ?? null;
    row.outcome = outcome; row.completed_at = input.at ?? now(); row.completed_by = input.actor.id; row.completed_via = input.via;
    row.evidence = input.evidence ?? null; row.note = input.note ?? null; row.blocked_reason = null;
    if (!row.started_at) row.started_at = row.completed_at;
    await this.save(row);
    await this.closeTask(row, input.skip ? 'cancelled' : 'done', input.actor, input.via === 'record' && !input.skip ? input.note ?? 'The record of this work is on file' : undefined);
    await this.log(input.skip ? 'step_skipped' : 'step_completed', def.key, { title: def.title, via: input.via, outcome, reason: input.skip, note: input.note ?? undefined, evidence: input.evidence ? Object.keys(input.evidence) : undefined, iteration: row.iteration }, input.actor);
    if (!input.skip && def.onComplete?.length) await this.runActions(def.onComplete, def, 'complete');
    if (def.ends === 'instance' && !input.skip) { await this.finish('completed', null); return; }
    if (!followed) { const fresh = await this.context(); followed = chooseBranches(def, fresh.scope, null, fresh.options).followed; }
    for (const branch of followed) await this.activate(branch.to, { key: def.key, iteration: row.iteration, edge: branch.kind });
    await this.closePhaseIfIdle(def.phase, def.ends === 'phase');
  }

  async finish(status: 'completed' | 'cancelled', reason: string | null): Promise<void> {
    if (this.inst.status !== 'active') return;
    for (const row of this.rows.values()) {
      if (isOpen(row)) {
        await this.closeTask(row, 'cancelled');
        const routine = row.routine && status === 'completed';
        row.status = routine ? 'done' : 'skipped'; row.skip_reason = routine ? null : status === 'completed' ? 'The workflow ended' : 'The workflow was canceled'; row.completed_at = now(); row.completed_via = 'end';
        await this.save(row);
      }
    }
    for (const [key, state] of Object.entries(this.inst.data.phases ?? {})) if (state.status === 'active') { state.status = 'done'; state.completedAt = now().toISOString(); void key; }
    this.inst.status = status; this.inst.completed_at = now(); this.inst.cancelled_reason = reason;
    await this.saveInstance();
    await this.log(status === 'completed' ? 'workflow_completed' : 'workflow_cancelled', null, reason ? { reason } : {});
  }

  /** Decides where a new instance begins and opens the first step. Returns a reason when the definition says not to start. */
  async begin(options: { atStep?: string; note?: string } = {}): Promise<{ started: boolean; reason?: string }> {
    const { scope, options: evalOptions, subject } = await this.context();
    if (!subject) return { started: false, reason: 'The record no longer exists.' };
    let entry = options.atStep;
    if (!entry) {
      const rule = this.body.start.find((r) => !r.when || evaluate(r.when, scope, evalOptions));
      if (!rule || rule.skip || !rule.step) return { started: false, reason: rule?.note ?? 'This workflow does not apply to this record.' };
      entry = rule.step;
    }
    const def = this.def.steps.get(entry);
    if (!def) return { started: false, reason: 'The starting step no longer exists.' };
    const entryPhase = this.def.phases.get(def.phase)!;
    // A case that is already under way starts in the middle: earlier one-time phases are marked as passed, standing routines are switched on.
    for (const phase of this.body.phases) {
      if (phase.n >= entryPhase.n) continue;
      if (phase.mode === 'once') {
        for (const row of this.rows.values()) if (row.phase_key === phase.key && row.status === 'not_started' && !this.def.steps.get(row.step_key)?.informational) { row.status = 'skipped'; row.skip_reason = 'Already past this point when the workflow started'; await this.save(row); }
        Object.assign(this.phaseState(phase.key), { status: 'done', run: 1, completedAt: now().toISOString() });
      } else if (phase.mode === 'ongoing') await this.activatePhase(phase);
    }
    this.inst.data.startedAtStep = entry;
    if (options.note) this.inst.data.startNote = options.note;
    await this.saveInstance();
    await this.log('workflow_started', null, { at: entry, version: this.inst.version, note: options.note });
    await this.activate(entry, { key: null, iteration: 1, edge: 'start' });
    await this.followRecords(null);
    return { started: true };
  }

  /** Looks again at everything that is waiting: blocked steps, steps a record completes, owners and due dates, phases a record starts. */
  async reevaluate(event: WorkflowEvent | null): Promise<void> {
    if (this.inst.status !== 'active') return;
    this.invalidate();
    const { scope, options, subject } = await this.context();
    if (!subject) { await this.finish('cancelled', 'The record this workflow was about no longer exists.'); return; }
    // A referral gets its member while its workflow runs: from then on it hears of the member's records.
    if (!this.inst.member_id && typeof subject.member_id === 'string') { this.inst.member_id = subject.member_id; await query(`update wf_instance set member_id = $2 where id = $1`, [this.inst.id, subject.member_id]); }
    if (event) await this.checkPhaseTriggers(event);
    await this.bringBackNeeded();
    const peopleChanged = Boolean(event && event.object === this.inst.subject_object && event.record.id === this.inst.subject_id && Object.keys(event.changes).some((k) => k === 'owner_id' || getObject(event.object)?.fields.find((f) => f.key === k)?.type === 'user'));
    for (const row of [...this.rows.values()]) {
      if (!isOpen(row)) continue;
      const def = this.def.steps.get(row.step_key);
      if (!def || def.routine) continue;
      if (row.status === 'blocked') {
        if (!def.entryConditions || evaluate(def.entryConditions, scope, options)) await this.open(row, def, row.deadline?.from ?? null);
        continue;
      }
      let dirty = false;
      if (def.deadline && (await this.applyDeadline(row, def))) { dirty = true; await this.syncTask(row, { due_date: row.due_date }); }
      const approval = this.reviewOf(def);
      if (def.role && !approval && row.owner_note !== 'manual' && (peopleChanged || !row.owner_id)) {
        const who = await this.resolveRole(def.role);
        if (who.userId && who.userId !== row.owner_id && (who.via === 'field' || !row.owner_id)) {
          row.owner_id = who.userId; row.owner_note = who.note ?? null; dirty = true;
          if (row.task_id) await this.syncTask(row, { assignee_id: who.userId, owner_id: who.userId });
          else if (this.needsTask(def)) await this.createTask(row, def);
        }
      }
      if (dirty) await this.save(row);
      if (await this.tryComplete(row, def, event)) continue;
      if (approval) await this.settleApproval(row, def, event); else await this.keepTask(row, def);
    }
    await this.followRecords(event);
    // A closed case has no open steps, wherever its workflow stood.
    if (this.inst.subject_object === 'episode' && subject.stage === 'closed') { await this.finish('completed', null); return; }
    for (const row of this.rows.values()) { const def = this.def.steps.get(row.step_key); if (!def) continue; await this.askIfSent(row, def); await this.keepWithin(row, def); await this.askForBackup(row, def); }
  }

  private async checkPhaseTriggers(event: WorkflowEvent): Promise<void> {
    for (const phase of this.body.phases) {
      for (const trigger of phase.startTriggers ?? []) {
        if (trigger.type !== 'record_event' || !trigger.event || !this.matchesEvent(trigger.event, event)) continue;
        const state = this.phaseState(phase.key);
        const busy = state.status === 'active' && [...this.rows.values()].some((r) => r.phase_key === phase.key && isOpen(r));
        if (busy || (phase.mode === 'once' && state.status === 'done')) continue;
        await this.startPhase(phase.key, `${An(getObject(event.object)?.label.toLowerCase() ?? 'record')} was added.`).catch(logFailure('Starting a workflow phase'));
      }
    }
  }

  /** Starts phases that depend on a date coming close (the authorization is about to end). Each date starts its phase once. */
  async checkDateTriggers(): Promise<void> {
    if (this.inst.status !== 'active') return;
    const { scope, options } = await this.context();
    const today = options.today!;
    for (const phase of this.body.phases) {
      for (const trigger of phase.startTriggers ?? []) {
        if (trigger.type !== 'date_field' || !trigger.path) continue;
        const raw = readPath(scope, trigger.path);
        const date = raw instanceof Date ? dateInZone(raw, this.ctx.agency.timezone) : typeof raw === 'string' ? raw.slice(0, 10) : null;
        if (!date || !evaluate(trigger.conditions, scope, options)) continue;
        const clock = trigger.clock ? this.body.clocks.find((c) => c.key === trigger.clock) : null;
        const lead = clock?.amount ?? Math.abs(trigger.offsetDays ?? 0);
        // Fires from the lead time before the date until the date itself; a date long past does not start anything.
        if (today < addCalendarDays(date, -lead) || today > date) continue;
        const key = `${phase.key}:${trigger.path}`;
        const triggers = (this.inst.data.triggers ??= {});
        if (triggers[key] === date) continue;
        const state = this.phaseState(phase.key);
        if (state.status === 'active' && [...this.rows.values()].some((r) => r.phase_key === phase.key && isOpen(r))) continue;
        triggers[key] = date;
        await this.saveInstance();
        await this.startPhase(phase.key, `${clock?.name ?? 'A date'}: ${usDay(date)}${clock && !clock.confirmed ? ' (lead time not confirmed; used as a reminder)' : ''}.`).catch(logFailure('Starting a workflow phase'));
      }
    }
  }

  // ----- What people do -----

  step(stepKey: string): { row: StepRow; def: StepDef } {
    const row = this.rows.get(stepKey);
    const def = this.def.steps.get(stepKey);
    if (!row || !def) throw notFound('Step');
    return { row, def };
  }

  async canOverride(ctx: Ctx): Promise<boolean> {
    if (ctx.can('setup.customize') || hasRole(ctx, ...this.setup.settings.overrideRoles)) return true;
    if (!this.body.responsibilities.some((r) => r.key === 'supervisor')) return false;
    return (await this.resolveRole('supervisor')).userId === ctx.user.id;
  }

  async completeByPerson(ctx: Ctx, stepKey: string, input: { outcome?: string; evidence?: Record<string, unknown>; note?: string; override?: boolean; reason?: string }): Promise<void> {
    const { row, def } = this.step(stepKey);
    if (this.inst.status !== 'active') throw badRequest('This workflow has ended.');
    if (def.routine || def.informational) throw badRequest('This step is ongoing and can’t be checked off.');
    const override = Boolean(input.override);
    if (override && !(await this.canOverride(ctx))) throw forbidden('Only a supervisor can override a workflow step.');
    if (override && !input.reason?.trim()) throw badRequest('Give a reason for the override.');
    if (row.status === 'done' || row.status === 'skipped') throw badRequest('This step is already finished.');
    if (row.status === 'not_started' && !override) throw badRequest('This step is not ready yet. Earlier steps come first.');
    if (row.status === 'blocked' && !override) throw badRequest(row.blocked_reason ?? 'This step is blocked.');
    if (!canTick(def) && !override) throw badRequest(def.completion.mode === 'timer' ? 'This step completes by itself when its date arrives.' : `This step ${provedHow(def)} A supervisor can override it with a reason.`);
    // An answer the records can check must agree with them: "Approved? Yes" needs the approved authorization on file.
    if ((def.kind === 'decision' || def.exclusive) && input.outcome && !override) {
      const branch = def.next.find((b) => b.kind !== 'reference' && b.label === input.outcome);
      if (branch?.when?.conditions.length) {
        const { scope, options } = await this.context();
        // Where the records cannot always tell, a person's answer counts, unless they say something else.
        const other = def.asks ? def.next.some((b) => b !== branch && b.when?.conditions.length && evaluate(b.when, scope, options)) : true;
        if (other && !evaluate(branch.when, scope, options)) throw badRequest(`No record shows “${input.outcome}” yet.${typeof def.guidance?.conversionNote === 'string' ? ` ${def.guidance.conversionNote}` : ''} Record it, and this step completes automatically.`);
      }
    }
    const blank = (e: { type: string }, value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length) || (e.type !== 'yes_no' && value === false);
    const missing = (def.evidence ?? []).filter((e) => e.required && blank(e, input.evidence?.[e.key]));
    if (missing.length && !override) throw badRequest(`Add what is needed to finish: ${missing.map((e) => e.label).join('; ')}.`);
    for (const e of def.evidence ?? []) if (e.type === 'yes_no' && !blank(e, input.evidence?.[e.key]) && typeof input.evidence?.[e.key] !== 'boolean') throw badRequest(`Answer Yes or No: ${e.label}`);
    await this.checkFiles(def, input.evidence);
    // Answers that belong on the record are written there first, so the steps that follow (and every screen) see them.
    const saves = Object.fromEntries((def.evidence ?? []).filter((e) => e.saveTo && !blank(e, input.evidence?.[e.key])).map((e) => [e.saveTo!, input.evidence![e.key]]));
    if (Object.keys(saves).length) await updateRecord(ctx, this.inst.subject_object, this.inst.subject_id, saves, { system: true, reason: `Answered in the workflow step “${def.title}”` });
    if (row.status === 'not_started') { row.iteration = Math.max(1, row.iteration); row.available_at = now(); await this.activatePhase(this.def.phases.get(def.phase)!); }
    await this.complete(row, def, { via: override ? 'override' : 'manual', outcome: input.outcome ?? null, evidence: input.evidence ?? null, note: override ? `Override: ${input.reason}${input.note ? `. ${input.note}` : ''}` : input.note ?? null, actor: actorOf(ctx) });
  }

  /** A file named as proof is a document of this agency, and of the member the case is about. */
  private async checkFiles(def: StepDef, evidence: Record<string, unknown> | undefined): Promise<void> {
    for (const e of def.evidence ?? []) {
      const id = evidence?.[e.key]; if (e.type !== 'attachment' || !isUuid(id)) continue;
      const [file] = await query<{ member_id: string | null }>('select member_id from o_document where id = $1 and agency_id = $2 and deleted_at is null', [id, this.inst.agency_id]);
      if (!file || (this.inst.member_id && file.member_id && file.member_id !== this.inst.member_id)) throw badRequest(`Choose a document of this member: ${e.label}`);
    }
  }

  async markInProgress(ctx: Ctx, stepKey: string): Promise<void> {
    const { row } = this.step(stepKey);
    if (row.status !== 'available') throw badRequest('Only a step that is ready can be started.');
    row.status = 'in_progress'; row.started_at = now();
    await this.save(row);
    await this.syncTask(row, { status: 'in_progress' });
    await this.log('step_started', stepKey, {}, actorOf(ctx));
  }

  async skipByPerson(ctx: Ctx, stepKey: string, reason: string, outcome?: string): Promise<void> {
    const { row, def } = this.step(stepKey);
    if (!(await this.canOverride(ctx))) throw forbidden('Only a supervisor can skip a workflow step.');
    if (!reason.trim()) throw badRequest('Give a reason for skipping this step.');
    if (def.routine || def.informational) throw badRequest('Ongoing steps can’t be skipped.');
    if (row.status === 'done' || row.status === 'skipped') throw badRequest('This step is already finished.');
    if (row.status === 'not_started') {
      // Skipping a step that has not been reached yet just marks it; nothing downstream is opened.
      row.status = 'skipped'; row.skip_reason = reason; row.completed_at = now(); row.completed_by = ctx.user.id; row.completed_via = 'override';
      await this.save(row);
      await this.log('step_skipped', stepKey, { reason, title: def.title }, actorOf(ctx));
      return;
    }
    await this.complete(row, def, { via: 'override', outcome: outcome ?? null, actor: actorOf(ctx), skip: reason });
  }

  async reopen(ctx: Ctx, stepKey: string, reason: string): Promise<void> {
    const { row, def } = this.step(stepKey);
    if (!(await this.canOverride(ctx))) throw forbidden('Only a supervisor can reopen a workflow step.');
    if (!reason.trim()) throw badRequest('Give a reason for reopening this step.');
    if (this.inst.status !== 'active') throw badRequest('This workflow has ended.');
    if (isOpen(row)) throw badRequest('This step is already open.');
    if (def.routine || def.informational) throw badRequest('This step is ongoing.');
    await this.log('step_reopened', stepKey, { reason, title: def.title, was: row.status }, actorOf(ctx));
    await this.activate(stepKey, { key: null, iteration: row.iteration, edge: 'loop_back' });
  }

  async reassign(ctx: Ctx, stepKey: string, userId: string, reason?: string): Promise<void> {
    const { row, def } = this.step(stepKey);
    if (!isOpen(row)) throw badRequest('Only an open step can be given to someone else.');
    if (row.owner_id !== ctx.user.id && !(await this.canOverride(ctx))) throw forbidden('Only the owner of the step or a supervisor can give it to someone else.');
    if (!(await agencyPeople(this.inst.agency_id)).some((p) => p.user_id === userId)) throw badRequest('Choose a staff member.');
    const previous = row.owner_id;
    row.owner_id = userId; row.owner_note = 'manual';
    await this.save(row);
    if (row.task_id) await this.syncTask(row, { assignee_id: userId, owner_id: userId });
    else if (this.needsTask(def)) await this.createTask(row, def);
    await this.log('step_reassigned', stepKey, { from: previous, to: userId, reason }, actorOf(ctx));
    if (userId !== ctx.user.id) await notify(this.inst.agency_id, userId, { title: this.inst.subject_object === 'episode' && await quietCase(this.inst.agency_id, this.inst.subject_id) ? 'Workflow step assigned to you' : `Workflow step assigned to you: ${await this.taskName(def)}`, link: `/o/${this.inst.subject_object}/${this.inst.subject_id}`, kind: 'workflow' });
  }

  async changeDueDate(ctx: Ctx, stepKey: string, dueDate: string | null, reason: string): Promise<void> {
    const { row } = this.step(stepKey);
    if (!(await this.canOverride(ctx))) throw forbidden('Only a supervisor can change a workflow due date.');
    if (!reason.trim()) throw badRequest('Give a reason for changing the due date.');
    if (!isOpen(row)) throw badRequest('Only an open step has a due date to change.');
    const previous = row.due_date;
    const base = row.deadline?.label ? row.deadline : ({ ...(row.deadline ?? {}), clock: null, name: null, label: 'AGENCY', text: 'Set by a supervisor.', confirmed: true, amount: null, unit: 'calendar_days', direction: 'after', party: 'agency', date: dueDate, at: null, reminders: this.setup.settings.defaultReminderDays, escalateAfterDays: this.setup.settings.escalateAfterDays, escalateTo: this.body.responsibilities.some((r) => r.key === 'supervisor') ? 'supervisor' : null } satisfies StoredDeadline);
    row.deadline = { ...base, overridden: { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), reason, previous } };
    row.due_date = dueDate; row.due_at = null; row.reminders_sent = []; row.escalated_at = null;
    await this.save(row);
    await this.syncTask(row, { due_date: dueDate });
    await this.log('due_date_changed', stepKey, { from: previous, to: dueDate, reason }, actorOf(ctx));
  }

  /**
   * A new version can ask for a stricter fact than the one a step was finished from ("a reviewer confirmed it" in place
   * of "the plan listed it"). Steps the software finished by itself under the old rule open again when the records do
   * not show what the new rule asks for. What a person completed stays as they left it.
   */
  async reopenUnproven(before: Map<string, StepDef>): Promise<string[]> {
    if (this.inst.status !== 'active') return [];
    const { scope, options } = await this.context();
    const opened: string[] = [];
    for (const row of [...this.rows.values()]) {
      const def = this.def.steps.get(row.step_key); const old = before.get(row.step_key);
      if (!def || !old || row.status !== 'done' || row.completed_via !== 'record' || !['field_value', 'record_event'].includes(def.completion.mode) || def.kind === 'decision') continue;
      if (sameState([old.completion.field, old.completion.event], [def.completion.field, def.completion.event])) continue;
      if (def.completion.field ? evaluate(def.completion.field, scope, options) : !def.completion.event || (await this.earlierRecord(def.completion.event, null))) continue;
      const phase = this.def.phases.get(def.phase)!;
      if (phase.mode === 'ongoing' || (phase.mode === 'repeatable' && this.phaseState(phase.key).status !== 'active')) continue;
      this.phaseState(phase.key).status = 'active'; delete this.phaseState(phase.key).completedAt;
      await this.saveInstance();
      Object.assign(row, { outcome: null, completed_at: null, completed_by: null, completed_via: null, evidence: null, note: null, task_id: null, reminders_sent: [], escalated_at: null } satisfies Partial<StepRow>);
      await this.log('step_reopened', def.key, { title: def.title, reason: 'The records don’t meet this workflow version’s requirements' });
      await this.takeBack(def);
      await this.open(row, def, null);
      opened.push(def.key);
    }
    return opened;
  }

  /** What the case had reached only because of a step that is open again waits for that step again. Work somebody finished stays finished. */
  private async takeBack(from: StepDef, first = from): Promise<void> {
    for (const branch of from.next) {
      const def = this.def.steps.get(branch.to); const row = this.rows.get(branch.to); if (branch.kind !== 'flow' || !def || !row || def.phase !== from.phase || def.routine) continue;
      const passed = row.status === 'done' && def.completion.mode === 'auto'; if (!passed && !isOpen(row)) continue;
      // Another way still leads here.
      if (this.body.steps.some((s) => s.key !== from.key && s.next.some((b) => b.kind === 'flow' && b.to === def.key) && ['done', 'available', 'in_progress'].includes(this.rows.get(s.key)?.status ?? ''))) continue;
      if (isOpen(row)) await this.closeTask(row, 'cancelled', this.actor, this.reviewOf(def) ? 'Nothing was sent for approval yet' : `“${(await this.taskName(first)).slice(0, 200)}” comes first`);
      Object.assign(row, { status: 'not_started', available_at: null, started_at: null, completed_at: null, completed_by: null, completed_via: null, outcome: null, task_id: null, due_date: null, due_at: null, deadline: null, work: null } satisfies Partial<StepRow>);
      await query(`update wf_step set work = null where id = $1`, [row.id]); await this.save(row); await this.log('step_waits', def.key, { title: def.title, for: from.title });
      if (passed) await this.takeBack(def, first);
    }
  }

  /** Moves a running instance onto another version of its definition. Open steps that no longer exist are closed; the rest carry on. */
  async migrate(target: LoadedVersion, actor: Actor, dryRun: boolean): Promise<{ removedOpen: string[]; added: string[]; retitled: string[] }> {
    const removedOpen: string[] = []; const added: string[] = []; const retitled: string[] = [];
    for (const [key, row] of this.rows) {
      const next = target.steps.get(key);
      if (!next) { if (isOpen(row)) removedOpen.push(key); continue; }
      if (next.title !== row.title) retitled.push(key);
    }
    for (const key of target.steps.keys()) if (!this.rows.has(key)) added.push(key);
    if (dryRun) return { removedOpen, added, retitled };
    for (const key of removedOpen) {
      const row = this.rows.get(key)!;
      await this.closeTask(row, 'cancelled');
      row.status = 'skipped'; row.skip_reason = `Removed in version ${target.version}`; row.completed_at = now(); row.completed_via = 'migration';
      await this.save(row);
    }
    // An open task takes the words of the new version; what a rule added behind them (how many charges wait) stays.
    for (const [key, row] of this.rows) {
      const [was, next] = [this.def.steps.get(key), target.steps.get(key)]; if (!row.task_id || !isOpen(row) || !was || !next || taskSubject(was) === taskSubject(next)) continue;
      const [old, name] = [await this.taskName(was, row), await this.taskName(next, row)]; const task = await getRecord(this.ctx, 'task', row.task_id, { system: true }).catch(ifMissing(null)); if (!task || ['done', 'cancelled'].includes(String(task.status))) continue;
      const patch: Record<string, unknown> = {}; for (const field of ['subject', 'description']) { const text = String(task[field] ?? ''); if (text.startsWith(old)) patch[field] = `${name}${text.slice(old.length)}`.slice(0, field === 'subject' ? 255 : undefined); }
      if (Object.keys(patch).length) await updateRecord(this.ctx, 'task', row.task_id, patch, { system: true, quiet: true, reason: `The step has other words in version ${target.version}` });
    }
    const from = this.inst.version;
    this.inst.version_id = target.id; this.inst.version = target.version;
    await this.saveInstance();
    await insertStepRows(this.inst, target.body.steps.filter((s) => added.includes(s.key)));
    for (const def of target.body.steps) {
      await query(`update wf_step set title = $3, kind = $4, role_key = $5, wait_mode = $6, routine = $7, phase_key = $8 where instance_id = $1 and step_key = $2`, [this.inst.id, def.key, def.title, def.kind, def.role ?? null, def.completion.mode, Boolean(def.routine), def.phase]);
    }
    await this.log('version_changed', null, { from, to: target.version, removedOpen, added: added.length, retitled: retitled.length }, actor);
    return { removedOpen, added, retitled };
  }
}

// ---------- Events from the record engine ----------

/** May a person tick this step off? Only a step no record can prove (mode "manual"), or one where the person gives the
 *  required evidence themselves (a confirmation number, where the signed copy is kept, a yes or no answer). A step bound
 *  to a record completes from that record and nothing else. */
export function canTick(def: StepDef): boolean {
  if (def.completion.mode === 'manual') return def.completion.allowManual ?? true;
  if (def.completion.orByPerson) return true;
  if (['auto', 'timer'].includes(def.completion.mode)) return false;
  return Boolean(def.completion.allowManual) && Boolean(def.evidence?.some((e) => e.required));
}

/** How a step that no person ticks is finished, said to somebody who tries. */
const provedHow = (def: StepDef): string => { const note = def.guidance?.conversionNote ?? def.completion.note; return `completes automatically when it’s on record.${typeof note === 'string' ? ` ${note}` : ''}`; };

export interface WorkflowEvent {
  type: 'created' | 'updated' | 'deleted' | 'restored';
  object: string;
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changes: Record<string, { from: unknown; to: unknown }>;
  actor: Actor;
  agencyId: string;
}

const agencyHasWorkflows = new Map<string, { value: boolean; at: number }>();
export const forgetAgencyWorkflows = (agencyId: string) => agencyHasWorkflows.delete(agencyId);

async function hasWorkflows(agencyId: string): Promise<boolean> {
  const hit = agencyHasWorkflows.get(agencyId);
  if (hit && Date.now() - hit.at < 15_000) return hit.value;
  const rows = await query(`select 1 from wf_definition where agency_id = $1 and status = 'active' limit 1`, [agencyId]);
  agencyHasWorkflows.set(agencyId, { value: rows.length > 0, at: Date.now() });
  return rows.length > 0;
}

export async function handleRecordEvent(event: WorkflowEvent): Promise<void> {
  if (!(await hasWorkflows(event.agencyId))) return;
  if (event.object === 'task' && event.record.source === 'workflow' && typeof event.record.source_key === 'string' && event.record.source_key.startsWith('wf:')) await syncFromTask(event);
  if (event.type === 'created') await autoStart(event);
  const lookups = Object.entries(event.record).filter(([key, value]) => key.endsWith('_id') && isUuid(value)).map(([, value]) => value as string);
  const memberId = event.object === 'member' ? event.record.id : event.record.member_id;
  const instances = await query<{ id: string }>(
    `select id from wf_instance where agency_id = $1 and status = 'active' and (subject_id = $2 or subject_id = any($3::uuid[]) or ($4::uuid is not null and member_id = $4::uuid))`,
    [event.agencyId, event.record.id, lookups, isUuid(memberId) ? memberId : null],
  );
  const store = als.getStore();
  for (const { id } of instances) {
    const inside = store?.active.get(id);
    if (inside) { inside.pending = true; continue; }
    // Inside another workflow's work, wait until it is finished, so two workflows never wait on each other.
    if (store) { defer(() => withInstance(id, event.actor, (run) => run.reevaluate(event))); continue; }
    await withInstance(id, event.actor, (run) => run.reevaluate(event));
  }
}

async function syncFromTask(event: WorkflowEvent): Promise<void> {
  const [, instanceId, stepKey] = String(event.record.source_key).split(':');
  if (!instanceId || !stepKey || !isUuid(instanceId)) return;
  const status = event.changes.status;
  const assignee = event.changes.assignee_id;
  const due = event.changes.due_date;
  if (!status && !assignee && !due) return;
  const inside = als.getStore()?.active.has(instanceId);
  // Changes the workflow itself made to its task come back here; they need no further handling.
  if (inside) return;
  const work = () => withInstance(instanceId, event.actor, async (run) => {
    const row = run.rows.get(stepKey);
    const def = run.def.steps.get(stepKey);
    if (!row || !def || row.task_id !== event.record.id) return;
    if (assignee && typeof assignee.to === 'string' && assignee.to !== row.owner_id && isOpen(row)) {
      const previous = row.owner_id;
      row.owner_id = assignee.to; row.owner_note = 'manual';
      await query(`update wf_step set owner_id = $2, owner_note = 'manual', updated_at = $3 where id = $1`, [row.id, assignee.to, now()]);
      await run.log('step_reassigned', stepKey, { from: previous, to: assignee.to, via: 'task' });
    }
    // A new due date on the task is the step's working due date. The rule's deadline stays on record, and moving past it is logged.
    if (due && isOpen(row)) {
      const next = typeof due.to === 'string' && /^\d{4}-\d{2}-\d{2}/.test(due.to) ? due.to.slice(0, 10) : null;
      if (next !== row.due_date) {
        const previous = row.due_date;
        row.due_date = next;
        await query(`update wf_step set due_date = $2, updated_at = $3 where id = $1`, [row.id, next, now()]);
        const late = Boolean(next && row.deadline?.confirmed && row.deadline.date && next > row.deadline.date);
        await run.log('step_due_changed', stepKey, { from: previous, to: next, via: 'task', ...(late ? { message: `Moved past the deadline of ${usDay(row.deadline!.date!)} (${row.deadline!.text}).` } : {}) });
      }
    }
    if (!status || !isOpen(row) || row.status === 'blocked') {
      if (status && status.from === 'done' && row.status === 'done') await run.log('task_reopened', stepKey, { message: 'The task was reopened after the step was finished. The step stays finished; a supervisor can reopen it.' });
      return;
    }
    if (status.to === 'in_progress' && row.status === 'available') {
      row.status = 'in_progress'; row.started_at = now();
      await query(`update wf_step set status = 'in_progress', started_at = $2, updated_at = $2 where id = $1`, [row.id, now()]);
      await run.log('step_started', stepKey, { via: 'task' });
    } else if (status.to === 'done') {
      const choosing = def.kind === 'decision' || def.exclusive;
      const missing = (def.evidence ?? []).filter((e) => e.required);
      const { scope, options } = await run.context();
      if (choosing && chooseBranches(def, scope, null, options).waiting) {
        row.status = 'in_progress';
        await query(`update wf_step set status = 'in_progress', task_id = null, updated_at = $2 where id = $1`, [row.id, now()]);
        row.task_id = null;
        await run.log('awaiting_outcome', stepKey, { message: 'The task was marked done but the decision still needs an answer on the workflow.' }); await run.keepTask(row, def);
      } else if (missing.length) {
        row.status = 'in_progress';
        await query(`update wf_step set status = 'in_progress', task_id = null, updated_at = $2 where id = $1`, [row.id, now()]);
        row.task_id = null;
        await run.log('awaiting_evidence', stepKey, { message: `The task was marked done but the step still needs: ${missing.map((e) => e.label).join('; ')}.` }); await run.keepTask(row, def);
      } else await run.complete(row, def, { via: 'task', actor: event.actor });
    } else if (status.to === 'cancelled') {
      const choosing = def.kind === 'decision' || def.exclusive;
      if (choosing) {
        row.task_id = null;
        await query(`update wf_step set task_id = null, updated_at = $2 where id = $1`, [row.id, now()]);
        await run.log(await run.waitsForClosing(def) ? 'waits_for_closing' : 'task_cancelled', stepKey, { message: 'The task was canceled. The decision still needs an answer.' });
      } else await run.complete(row, def, { via: 'task', actor: event.actor, skip: `Task canceled by ${event.actor.name}` });
    }
  });
  if (als.getStore()) defer(work); else await work();
}

/** What a step needs before the task of it can be marked done: an answer to its question, or its proof. Said to the person who marks it, with the way to the step. */
registerSaveCheck('task', async (ctx, input, id) => {
  if (!id || input.status !== 'done') return undefined;
  const [at] = await query<{ instance_id: string; step_key: string }>(`select s.instance_id, s.step_key from wf_step s join wf_instance i on i.id = s.instance_id and i.status = 'active' where s.agency_id = $1 and s.task_id = $2 and s.status in ('available', 'in_progress') limit 1`, [ctx.agency.id, id]);
  if (!at || als.getStore()?.active.has(at.instance_id)) return undefined;
  const wants = await withInstance(at.instance_id, actorOf(ctx), async (run) => {
    const def = run.def.steps.get(at.step_key); if (!def) return null; const { scope, options } = await run.context();
    if ((def.kind === 'decision' || def.exclusive) && chooseBranches(def, scope, null, options).waiting) return 'Choose the answer on the step. The task is then done by itself.';
    const missing = (def.evidence ?? []).filter((e) => e.required).map((e) => e.label); if (missing.length) return `Add to the step first: ${missing.join('; ')}. The task is then done by itself.`;
    // What a record proves is done by that record: a tick with nothing on file would say that the assessment is there.
    return canTick(def) ? null : `This task ${provedHow(def)} If it will not be done, cancel it with a reason.`;
  });
  if (wants) throw needs(wants, { to: `/tasks?task=${id}`, label: 'Open task' });
  return undefined;
});

// ---------- Starting ----------

export interface DefinitionRow {
  id: string; agency_id: string; key: string; name: string; description: string | null; subject_object: string; program_id: string | null; payer_id: string | null; template_key: string | null;
  template_version: string | null; status: string; auto_start: boolean; published_version: number | null; created_at: Date; updated_at: Date;
}

export async function insertStepRows(inst: Pick<InstanceRow, 'id' | 'agency_id'>, steps: StepDef[]): Promise<void> {
  if (!steps.length) return;
  await query(
    `insert into wf_step (agency_id, instance_id, step_key, phase_key, title, kind, role_key, wait_mode, routine)
     select $1, $2, * from unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::boolean[]) on conflict (instance_id, step_key) do nothing`,
    [inst.agency_id, inst.id, steps.map((s) => s.key), steps.map((s) => s.phase), steps.map((s) => s.title), steps.map((s) => s.kind), steps.map((s) => s.role ?? null), steps.map((s) => s.completion.mode), steps.map((s) => Boolean(s.routine))],
  );
}

export async function startInstance(definition: DefinitionRow, subjectId: string, actor: Actor, options: { atStep?: string; note?: string } = {}): Promise<{ started: boolean; instanceId?: string; reason?: string }> {
  if (!definition.published_version) return { started: false, reason: 'This workflow has no published version yet.' };
  if (definition.status !== 'active') return { started: false, reason: 'This workflow is turned off.' };
  if (!(await query(`select 1 from agency where id = $1 and ${moduleOn('id', 'workflow')}`, [definition.agency_id])).length) return { started: false, reason: 'Workflows are not part of the agency’s package.' };
  const [version] = await query<{ id: string; version: number }>(`select id, version from wf_definition_version where definition_id = $1 and version = $2`, [definition.id, definition.published_version]);
  if (!version) return { started: false, reason: 'The published version is missing.' };
  const ctx = await systemCtx(definition.agency_id);
  const subject = await getRecord(ctx, definition.subject_object, subjectId, { system: true }).catch(ifMissing(null));
  if (!subject) return { started: false, reason: 'The record was not found.' };
  const memberId = definition.subject_object === 'member' ? subject.id : isUuid(subject.member_id) ? subject.member_id : null;
  const inserted = await query<InstanceRow>(
    `insert into wf_instance (agency_id, definition_id, version_id, version, subject_object, subject_id, member_id, started_at, started_by, data) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'{}')
     on conflict (definition_id, subject_id) where status = 'active' do nothing returning *`,
    [definition.agency_id, definition.id, version.id, version.version, definition.subject_object, subjectId, memberId, now(), actor.id],
  );
  const inst = inserted[0];
  if (!inst) return { started: false, reason: 'This workflow is already running for this record.' };
  const loaded = await loadVersion(version.id);
  await insertStepRows(inst, loaded.body.steps);
  forgetAgencyWorkflows(definition.agency_id);
  const result = await withInstance(inst.id, actor, (run) => run.begin(options));
  if (!result.started) { await query(`delete from wf_instance where id = $1`, [inst.id]); return result; }
  return { started: true, instanceId: inst.id };
}

export async function startByKey(agencyId: string, definitionKey: string, object: string, recordId: string, by: { actorId: string; actorName: string }): Promise<{ started: boolean; instanceId?: string; reason?: string }> {
  const [definition] = await query<DefinitionRow>(`select * from wf_definition where agency_id = $1 and key = $2`, [agencyId, definitionKey]);
  if (!definition) return { started: false, reason: `The workflow it starts no longer exists.` };
  if (definition.subject_object !== object) return { started: false, reason: `That workflow runs on ${getObject(definition.subject_object)?.plural.toLowerCase() ?? 'a record type that no longer exists'}.` };
  const start = () => startInstance(definition, recordId, { id: by.actorId, name: by.actorName });
  return start();
}

/** Published, switched-on definitions that apply to a record; the most specific (program and payer) win. */
export async function matchingDefinitions(agencyId: string, object: string, record: Record<string, unknown>): Promise<DefinitionRow[]> {
  const definitions = await query<DefinitionRow>(`select * from wf_definition where agency_id = $1 and subject_object = $2 and status = 'active' and auto_start and published_version is not null`, [agencyId, object]);
  const matches = definitions.filter((d) => (!d.program_id || d.program_id === record.program_id) && (!d.payer_id || d.payer_id === record.payer_id));
  const rank = (d: DefinitionRow) => (d.program_id ? 2 : 0) + (d.payer_id ? 1 : 0);
  const best = Math.max(-1, ...matches.map(rank));
  return matches.filter((d) => rank(d) === best);
}

async function autoStart(event: WorkflowEvent): Promise<void> {
  const definitions = await matchingDefinitions(event.agencyId, event.object, event.record);
  for (const definition of definitions) {
    const start = () => startInstance(definition, String(event.record.id), event.actor).then(() => undefined);
    if (als.getStore()) defer(start); else await start().catch((error) => console.error('Workflow could not start', definition.key, error));
  }
}

// ---------- Views ----------

const article = (noun: string) => (/^[aeiou]/i.test(noun) ? 'an' : 'a');
/** What a step waits for, in words a person can act on: where it is done, and whether it can also be answered here. */
const waitingFor = (def: StepDef, openLabel?: string | null, manual = false): string | null => {
  const c = def.completion;
  // The definition's own words win: they name the record and the fact, not only the kind of trigger.
  if (c.note) return `${c.note.replace(/\.$/, '')}${manual && c.mode !== 'manual' ? '. It can also be answered here' : ''}${openLabel ? ` (“${openLabel}”)` : ''}.`;
  if (c.mode === 'record_event' && c.event) {
    const noun = getObject(c.event.object)?.label.toLowerCase() ?? 'record';
    return `Completes automatically when ${c.event.on === 'created' ? article(noun) : 'the'} ${noun} is ${c.event.on === 'created' ? 'added' : 'saved'}${openLabel ? ` (“${openLabel}”)` : ''}.`;
  }
  if (c.mode === 'field_value') return manual ? `Answer here${openLabel ? `, or record it from “${openLabel}”` : ''}, or it completes automatically when it’s on record.` : `Completes automatically once recorded${openLabel ? ` (“${openLabel}”)` : ''}.`;
  if (c.mode === 'form_signed') return 'Completes automatically when the form is signed.';
  if (c.mode === 'timer') return 'Completes automatically on its date.';
  if (c.mode === 'auto') return null;
  return null;
};

/** The review whose decision answers this step, by the name the workflow gives it (`care_plan_review`). */
function reviewAlias(body: WorkflowBody, def: StepDef): string | null {
  const heads = (g: ConditionGroup | undefined): string[] => (g?.conditions ?? []).flatMap((c) => ('conditions' in c ? heads(c) : [c.field.split('.')[0]!]));
  const reviews = new Set(body.context.filter((c) => c.object === 'review_item').map((c) => c.alias)); return def.next.flatMap((b) => heads(b.when)).find((h) => reviews.has(h)) ?? null;
}
/** The page on which a reviewer approves or returns what was sent. */
function reviewLink(item: Record<string, unknown>): { label: string; path: string } {
  const id = String(item.record_id);
  if (item.object === 'care_plan') return { label: 'Open the care plan', path: `/care-plans/${id}` };
  if (item.object === 'form_response') return { label: 'Open the assessment', path: `/forms/responses/${id}` };
  if (item.object === 'plan_form') return { label: 'Open the form', path: `/plan-forms/${id}` };
  return { label: 'Open the review', path: `/supervision?item=${String(item.id)}` };
}
/** Every answer is read from a record: there is nothing for a person to choose here. */
const byRecord = (def: StepDef): boolean => { const ways = def.next.filter((b) => b.kind !== 'reference' && b.label); return (def.kind === 'decision' || Boolean(def.exclusive)) && ways.length > 0 && ways.every((b) => b.when?.conditions.length) && !def.asks && !def.evidence?.length; };

/** Where the step's work is done, with this case's own member, episode and referral filled in. */
function openLink(run: Run, def: StepDef): { label: string; path: string } | null {
  // An approval opens what waits for it. Before it was sent there is nothing to approve: then it opens where the work is written and sent.
  const review = reviewAlias(run.body, def); const sent = review ? run.related(review) : null;
  if (review && sent?.status === 'pending' && sent.object !== 'case_closing') return reviewLink(sent);
  const back = review && sent?.status !== 'pending' ? def.next.find((b) => b.kind === 'loop_back') : null;
  const open = ((back && run.def.steps.get(back.to)?.guidance?.open) || def.guidance?.open) as { label: string; path: string } | undefined;
  if (!open) return null;
  const subject = run.subjectRecord();
  const ids: Record<string, unknown> = { episode: run.inst.subject_object === 'episode' ? run.inst.subject_id : subject?.episode_id, member: run.inst.member_id ?? subject?.member_id, referral: run.inst.subject_object === 'referral' ? run.inst.subject_id : subject?.referral_id };
  let missing = false;
  const path = open.path.replace(/\{(member|episode|referral)\}/g, (_m, key: string) => { if (!ids[key]) missing = true; return String(ids[key] ?? ''); });
  return missing ? null : { label: open.label, path };
}

/** The help of a step with the plan of the case. What a plan published keeps the name of that plan. */
const inEveryWord = <T,>(value: T, say: (text: string) => string): T => (typeof value === 'string' ? say(value) : Array.isArray(value) ? value.map((v) => inEveryWord(v, say)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'originalTitle').map(([k, v]) => [k, k === 'open' ? v : inEveryWord(v, say)])) : value) as T;
/** Fields that hold when something was decided. */
const DECIDED = ['decided_at', 'decision_on', 'decided_on'];

const OF_THE_CASE = 'Due date of the case';
/** The day of a date or a moment kept with a record. */
const dayOf = (v: unknown): string | null => (v ? /^\d{4}-\d{2}-\d{2}/.exec(v instanceof Date ? v.toISOString() : String(v))?.[0] ?? null : null);

interface TaskTarget { date: string; basis: string | null }
/** The due date on each step's open task: an agency target where the step itself has no deadline. */
export async function taskTargets(rows: StepRow[]): Promise<Map<string, TaskTarget>> {
  const ids = rows.filter((r) => isOpen(r) && !r.due_date && r.task_id).map((r) => r.task_id);
  if (!ids.length) return new Map();
  const tasks = await query<{ id: string; due_date: string; due_date_basis: string | null }>(`select id, due_date::text as due_date, due_date_basis from o_task where id = any($1::uuid[]) and due_date is not null and deleted_at is null`, [ids]);
  return new Map(tasks.map((t) => [t.id, { date: t.due_date, basis: t.due_date_basis }]));
}

/** What a step ahead is called where somebody reads what comes next: what a person will do, where its task says so without a value of the case. */
const stepWords = (def?: StepDef): string | undefined => { const own = def?.task?.subject?.trim(); return own && !own.includes('{{') ? own : def?.title; };
export function stepView(run: Run, row: StepRow, def: StepDef, names: Map<string, string>, today: string, full = false, targets?: Map<string, TaskTarget>) {
  const lane = run.body.lanes.find((l) => l.key === def.lane);
  const role = run.body.responsibilities.find((r) => r.key === def.role);
  const deadline = row.deadline && (row.deadline.date || row.deadline.clock) ? row.deadline : null;
  const person = (id: string | null) => (id ? { id, name: names.get(id) ?? (id === SYSTEM_USER_ID ? SYSTEM_USER_NAME : 'Someone') } : null);
  const target = !row.due_date && row.task_id ? targets?.get(row.task_id) ?? null : null; const say = (text: string) => (run.def.writtenFor && run.planName ? planInWords(text, run.def.writtenFor, run.planName) : text); const running = `${run.def.name}, version ${run.def.version}`;
  return {
    target: target && { ...target, daysLeft: calendarDaysBetween(today, target.date), overdue: target.date < today },
    id: row.id, key: def.key, phase: def.phase,
    // While a step is open it has one name everywhere, the one of its task. Finished or ahead it reads as on the chart.
    title: isOpen(row) && row.task_name ? row.task_name : say(def.title), kind: def.kind, lane: def.lane, laneName: say(lane?.name ?? def.lane), laneType: lane?.type ?? 'agency',
    role: def.role ?? null, roleLabel: def.roleLabel ?? role?.label ?? null, status: row.status, iteration: row.iteration, outcome: row.outcome,
    outcomes: def.kind === 'decision' || def.exclusive ? def.next.filter((b) => b.kind !== 'reference' && b.label).map((b) => b.label!) : [],
    owner: person(row.owner_id), ownerNote: row.owner_note === 'manual' ? null : row.owner_note, dueDate: row.due_date, dueAt: row.due_at,
    // A plan's or the state's own deadline passing is not a staff member running late (TASK-141).
    overdue: Boolean(row.due_date && isOpen(row) && row.due_date < today && (row.deadline?.party ?? 'agency') === 'agency'), daysLeft: row.due_date && isOpen(row) ? calendarDaysBetween(today, row.due_date) : null,
    // The version the case runs. A deadline keeps the one it was set under, and says so when the case has moved on.
    ruleVersion: deadline?.version && deadline.version !== running ? `${running}. The deadline was set under version ${/(\d+)$/.exec(deadline.version)?.[1] ?? deadline.version}` : running,
    deadline: deadline ? { planHolidays: deadline.planHolidays ?? null, version: deadline.version ?? null, anchor: deadline.anchor ?? null, was: deadline.was ?? [], sourceWords: clockLabelWords(deadline.label, deadline.confirmed), edition: deadline.edition ?? null,
      state: clockState({ status: row.status, dueDate: row.due_date ?? deadline.date, confirmed: deadline.confirmed, warnDays: deadline.warnDays, doneOn: row.completed_at ? dateInZone(new Date(row.completed_at), run.ctx.agency.timezone) : null }, today),
      clock: deadline.clock, name: deadline.name, date: deadline.date, confirmed: deadline.confirmed, label: deadline.label, text: deadline.text, party: deadline.party, weekendsOnly: Boolean(deadline.weekendsOnly), overridden: deadline.overridden ?? null, display: deadline.confirmed ? 'due' : 'not_confirmed' } : null,
    taskId: row.task_id, routine: Boolean(def.routine), informational: Boolean(def.informational), labels: def.source.labels, confirmed: def.source.confirmed, humanSignature: Boolean(def.source.humanSignature),
    bestPractice: def.source.bestPractice ? say(def.source.bestPractice) : null, evidence: def.evidence ?? [], evidenceGiven: row.evidence, asksSent: isOpen(row) && row.work === 'was_sent' ? row.task_name ?? null : null, allowManual: canTick(def), byRecord: byRecord(def), open: openLink(run, def), completionMode: def.completion.mode, waitingFor: ((text) => text && say(text))(waitingFor(def, openLink(run, def)?.label ?? null, canTick(def))),
    availableAt: row.available_at, startedAt: row.started_at, completedAt: row.completed_at, completedBy: person(row.completed_by), completedVia: row.completed_via, skipReason: row.skip_reason, blockedReason: row.blocked_reason, note: row.completed_via === 'record' ? row.note?.replace(/^Answered from the records\.\s*/, '') || (row.note ? 'The records of the case.' : null) : row.note,
    next: def.next.map((b) => ({ to: b.to, title: ((text) => (text ? say(text) : null))(stepWords(run.def.steps.get(b.to))), label: b.label ?? null, kind: b.kind })), phaseTitle: ((text) => (text ? say(text) : null))(run.def.phases.get(def.phase)?.title), memberId: run.inst.member_id, layout: def.layout ?? null,
    ...(full ? { description: def.description && say(def.description), source: { ...def.source, bestPractice: def.source.bestPractice ? say(def.source.bestPractice) : def.source.bestPractice, openItems: def.source.openItems?.map(say) }, guidance: inEveryWord(def.guidance ?? null, say), alsoInvolves: def.alsoInvolves ?? [], entryConditions: def.entryConditions ?? null, completion: def.completion, deadlineRule: def.deadline ?? null, onEnter: def.onEnter ?? [], onComplete: def.onComplete ?? [], clock: def.clock ?? null } : {}),
  };
}

export async function userNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map();
  const rows = await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [unique]);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The timeline for a record's page: phases with how far along each is, what is open now, and the dates coming up. */
export async function progress(run: Run, definition: { name: string; published_version: number | null }) {
  await run.forView(); const say = (text: string) => (run.def.writtenFor && run.planName ? planInWords(text, run.def.writtenFor, run.planName) : text);
  const { scope, options } = await run.context();
  const today = options.today!;
  const rows = [...run.rows.values()];
  const names = await userNames(rows.flatMap((r) => [r.owner_id, r.completed_by]));
  const targets = await taskTargets(rows);
  // A step that this case does not need is not on its list, unless somebody did it.
  const unneeded = new Set<string>(); for (const row of rows) { const def = run.def.steps.get(row.step_key); if (def?.needed && ['not_started', 'skipped'].includes(row.status) && await run.notNeeded(def)) unneeded.add(row.step_key); }
  const views = new Map(rows.filter((row) => !unneeded.has(row.step_key)).map((row) => { const def = run.def.steps.get(row.step_key); return [row.step_key, def ? stepView(run, row, def, names, today, false, targets) : null] as const; }));
  const phases = run.body.phases.map((phase) => {
    const steps = run.body.steps.filter((s) => s.phase === phase.key).map((s) => views.get(s.key)).filter((v): v is NonNullable<typeof v> => Boolean(v));
    const counted = steps.filter((s) => !s.informational);
    const state = run.phaseState(phase.key);
    const open = counted.filter((s) => OPEN.includes(s.status));
    return {
      key: phase.key, n: phase.n, title: say(phase.title), summary: phase.summary ? say(phase.summary) : null, mode: phase.mode, status: state.status, run: state.run, startedAt: state.startedAt ?? null, completedAt: state.completedAt ?? null,
      counts: { total: counted.length, done: counted.filter((s) => s.status === 'done').length, skipped: counted.filter((s) => s.status === 'skipped').length, open: open.length, overdue: open.filter((s) => s.overdue).length },
      canStart: run.inst.status === 'active' && phase.mode === 'repeatable' && !(state.status === 'active' && open.length > 0), leadsTo: phase.leadsTo ?? [], steps,
    };
  });
  const all = phases.flatMap((p) => p.steps);
  const current = all.filter((s) => OPEN.includes(s.status) && !s.routine);
  const dated = current.filter((s) => s.deadline?.date).map((s) => ({ stepId: s.id, stepKey: s.key, title: s.title, date: s.deadline!.date!, confirmed: s.deadline!.confirmed, label: s.deadline!.label, text: s.deadline!.text, party: s.deadline!.party, overdue: s.overdue, daysLeft: calendarDaysBetween(today, s.deadline!.date!), owner: s.owner })).sort((a, b) => a.date.localeCompare(b.date));
  const clockDates = (scope.vars?.clock ?? {}) as Record<string, string>;
  return {
    instance: {
      id: run.inst.id, status: run.inst.status, definitionId: run.inst.definition_id, definitionName: definition.name, version: run.inst.version, latestVersion: definition.published_version,
      newerVersionAvailable: Boolean(definition.published_version && definition.published_version > run.inst.version), subject: { object: run.inst.subject_object, id: run.inst.subject_id }, memberId: run.inst.member_id,
      startedAt: run.inst.started_at, completedAt: run.inst.completed_at, cancelledReason: run.inst.cancelled_reason, startedAtStep: run.inst.data.startedAtStep ?? null,
    },
    phases, current, overdue: current.filter((s) => s.overdue), upcoming: dated.filter((d) => d.confirmed), notConfirmed: dated.filter((d) => !d.confirmed),
    // Where each deadline of this case stands now: the step still running on it, else the last one that finished on it.
    clocks: run.body.clocks.map((c) => ({ state: (current.find((s) => s.deadline?.clock === c.key && s.deadline.state) ?? [...all].reverse().find((s) => s.deadline?.clock === c.key && s.deadline.state))?.deadline?.state ?? null, from: countedFrom(c.anchor, run.body), sourceWords: clockLabelWords(c.label, c.confirmed), key: c.key, name: say(c.name), label: c.label, text: c.text, confirmed: c.confirmed, amount: c.amount, unit: c.unit, direction: c.direction, party: c.party ?? 'agency', step: c.step ?? null, date: c.confirmed ? clockDates[c.key] ?? null : null, display: c.confirmed ? 'rule' : 'not_confirmed' })),
    lanes: run.body.lanes, responsibilities: run.body.responsibilities.map((r) => ({ key: r.key, label: r.label, needsSetup: Boolean(r.needsSetup && r.resolve.every((x) => x.type !== 'users' || !x.userIds.length)) })),
    labelDefinitions: run.body.labelDefinitions ?? {}, notes: run.body.notes ?? [], holidayListSetUp: run.setup.hasHolidayList,
  };
}

/** Display names of the records a list of instances is about. */
export async function subjectLabels(agencyId: string, pairs: Array<{ object: string; id: string }>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const byObject = new Map<string, string[]>();
  for (const pair of pairs) byObject.set(pair.object, [...(byObject.get(pair.object) ?? []), pair.id]);
  for (const [object, ids] of byObject) {
    const def = getObject(object);
    if (!def) continue;
    const rows = await query<{ id: string; name: string | null }>(`select t.id, ${nameExpr(def)} as name from ${tableOf(def)} t where t.agency_id = $1 and t.id = any($2::uuid[])`, [agencyId, [...new Set(ids)]]);
    for (const row of rows) out.set(row.id, row.name ?? def.label);
  }
  return out;
}

// ---------- The clock: timers, reminders, escalations, date-based phase starts ----------

const lastDateCheck = new Map<string, number>();

export async function tickWorkflows(agencyId?: string): Promise<{ timers: number; reminders: number; escalations: number; phaseChecks: number }> {
  const result = { timers: 0, reminders: 0, escalations: 0, phaseChecks: 0 };
  const scope = agencyId ? 'and s.agency_id = $1' : '';
  const params = agencyId ? [agencyId] : [];
  const open = await query<StepRow & { timezone: string; subject_object: string; subject_id: string; version_id: string }>(
    `select s.*, a.timezone, i.subject_object, i.subject_id, i.version_id from wf_step s join wf_instance i on i.id = s.instance_id join agency a on a.id = s.agency_id
      where i.status = 'active' and s.status in ('available', 'in_progress') and not s.routine and (s.due_date is not null or s.wait_mode = 'timer' or (s.work is null and exists (select 1 from o_task t where t.id = s.task_id and ${lateTaskSql('t', `agency_day(s.agency_id, $${params.length + 1})`)}))) ${scope}`,
    [...params, now()],
  );
  const labels = await Promise.all([...new Set(open.map((r) => r.agency_id))].map(async (id) => [id, await subjectLabels(id, open.filter((r) => r.agency_id === id).map((r) => ({ object: r.subject_object, id: r.subject_id })))] as const));
  const labelsByAgency = new Map(labels);
  const labelOf = (row: (typeof open)[number]) => labelsByAgency.get(row.agency_id)?.get(row.subject_id) ?? '';
  for (const row of open) await inAgency(row.agency_id, async () => {
    const today = dateInZone(now(), row.timezone);
    try {
      if (row.wait_mode === 'timer') {
        const date = row.due_date ?? row.deadline?.date ?? null;
        const at = row.due_at ?? (row.deadline?.at ? new Date(row.deadline.at) : null);
        if (at ? new Date(at).getTime() <= now().getTime() : Boolean(date && date <= today)) {
          await withInstance(row.instance_id, systemActor, async (run) => { const { row: fresh, def } = run.step(row.step_key); await run.tryComplete(fresh, def, null); });
          result.timers += 1;
        }
        return;
      }
      if (!row.work && (await loadVersion(row.version_id)).steps.get(row.step_key)?.task?.wasSent) await withInstance(row.instance_id, systemActor, async (run) => { const at = run.step(row.step_key); await run.askIfSent(at.row, at.def); if (at.row.work) { const [named] = await query<{ task_name: string | null }>(`select task_name from wf_step where id = $1`, [row.id]); row.task_name = named?.task_name ?? row.task_name; } });
      if (!row.due_date || !row.deadline) return;
      const link = `/o/${row.subject_object}/${row.subject_id}`;
      // Notices name the step and the record number only: no member name and no health detail.
      if (row.subject_object === 'episode' && await quietCase(row.agency_id, row.subject_id)) row.title = 'Step of a restricted case'; else row.title = row.task_name ?? row.title;
      const about = labelOf(row) ? ` (${labelOf(row)})` : '';
      const sent = new Set(row.reminders_sent ?? []);
      const dueLeads = (row.deadline.reminders ?? []).filter((lead) => !sent.has(lead) && today >= addCalendarDays(row.due_date!, -lead) && today <= row.due_date!);
      if (dueLeads.length) {
        const daysLeft = calendarDaysBetween(today, row.due_date);
        // Marking first makes a second run in the same minute a no-op.
        const marked = await query(`update wf_step set reminders_sent = $2, updated_at = $3 where id = $1 and reminders_sent = $4::jsonb returning id`, [row.id, JSON.stringify([...sent, ...dueLeads]), now(), JSON.stringify(row.reminders_sent ?? [])]);
        if (marked.length && row.owner_id) {
          await notify(row.agency_id, row.owner_id, { title: `${daysLeft === 0 ? 'Due today' : daysLeft === 1 ? 'Due tomorrow' : `Due in ${count(daysLeft, 'day')}`}: ${row.title}${about}`, body: row.deadline.text || null, link, kind: 'reminder' });
          await query(`insert into wf_event (agency_id, instance_id, step_key, type, actor_id, actor_name, at, detail) values ($1,$2,$3,'reminder_sent',$4,$5,$6,$7)`, [row.agency_id, row.instance_id, row.step_key, SYSTEM_USER_ID, SYSTEM_USER_NAME, now(), JSON.stringify({ to: row.owner_id, leads: dueLeads, due: row.due_date })]);
          result.reminders += 1;
        }
      }
      const theirs = (row.deadline.party ?? 'agency') !== 'agency';
      // At risk tells the same people as overdue, in the same order, once (TASK-136, 183).
      if (!theirs && row.deadline.confirmed && !row.deadline.atRiskTold && !row.escalated_at && clockState({ status: row.status, dueDate: row.due_date, confirmed: true, warnDays: row.deadline.warnDays }, today) === 'at_risk') {
        const marked = await query(`update wf_step set deadline = deadline || '{"atRiskTold": true}'::jsonb, updated_at = $2 where id = $1 and coalesce(deadline->>'atRiskTold', '') <> 'true' returning id`, [row.id, now()]);
        if (marked.length) await withInstance(row.instance_id, systemActor, async (run) => {
          for (const to of await passedUp(run, row)) await notify(row.agency_id, to, { title: `At risk, due ${usDay(row.due_date!)}: ${row.title}${about}`, body: row.deadline!.text || null, link, kind: 'reminder' });
        });
      }
      if (!row.escalated_at && theirs && today > row.due_date) {
        const marked = await query(`update wf_step set escalated_at = $2, updated_at = $2 where id = $1 and escalated_at is null returning id`, [row.id, now()]);
        if (!marked.length) return;
        const whose = row.deadline.party === 'plan' ? 'health plan' : 'state';
        await createTask(await systemCtx(row.agency_id), { subject: `Follow up with the ${whose}: ${row.title}`.slice(0, 255), description: `The ${whose}’s deadline was ${usDay(row.due_date)} and no answer is recorded.`, assignee_id: row.owner_id, due_date: today, source: 'workflow', source_key: `wfplan:${row.instance_id}:${row.step_key}`, ...(row.subject_object === 'episode' ? { episode_id: row.subject_id } : row.subject_object === 'referral' ? { referral_id: row.subject_id } : {}) });
        return;
      }
      if (!theirs && !row.escalated_at && today > addCalendarDays(row.due_date, row.deadline.escalateAfterDays ?? 0)) {
        const marked = await query(`update wf_step set escalated_at = $2, updated_at = $2 where id = $1 and escalated_at is null returning id`, [row.id, now()]);
        if (!marked.length) return;
        await withInstance(row.instance_id, systemActor, async (run) => {
          const to = row.deadline?.escalateTo ? await run.resolveRole(row.deadline.escalateTo) : { userId: null };
          const daysLate = calendarDaysBetween(row.due_date!, today);
          const told: string[] = [];
          // The backup on the case hears first, together with the supervisor.
          const backup = run.inst.subject_object === 'episode' ? (await query<{ id: string | null }>(`select backup_care_manager_id as id from o_episode where id = $1 and agency_id = $2`, [run.inst.subject_id, row.agency_id]))[0]?.id ?? null : null;
          if (backup && backup !== row.owner_id && backup !== to.userId && (await notify(row.agency_id, backup, { title: `Overdue by ${count(daysLate, 'day')}: ${row.title}${about}`, body: 'You are the backup on this case and can finish the step.', link, kind: 'escalation' }))) told.push(backup);
          if (to.userId && to.userId !== row.owner_id && (await notify(row.agency_id, to.userId, { title: `Overdue by ${count(daysLate, 'day')}: ${row.title}${about}`, body: 'You can reassign it, change the due date with a reason, or complete it.', link, kind: 'escalation' }))) told.push(to.userId);
          if (row.owner_id && (await notify(row.agency_id, row.owner_id, { title: `Overdue: ${row.title}${about}`, body: to.userId && to.userId !== row.owner_id ? 'Your supervisor has been told.' : null, link, kind: 'escalation' }))) told.push(row.owner_id);
          await run.log('step_escalated', row.step_key, { due: row.due_date, daysLate, told });
          // The task keeps its own record of each escalation: when, and who was told (TASK-103, TASK-184).
          if (row.task_id) {
            const names = told.length ? (await query<{ name: string }>(`select name from "user" where id = any($1::text[]) order by name`, [told])).map((u) => u.name) : [];
            await audit({ agencyId: row.agency_id, userId: null, userName: 'System', action: 'activity', object: 'task', recordId: row.task_id, recordLabel: '', summary: names.length ? `Escalated: told ${names.join(' and ')}` : 'Escalated: no one to tell' });
          }
        });
        result.escalations += 1;
      }
    } catch (error) {
      console.error('Workflow clock failed for step', row.id, error);
    }
  });
  // Phases that start when a date comes close. Checked once an hour per instance (and whenever a related record is saved).
  const candidates = await query<{ id: string; version_id: string }>(`select i.id, i.version_id from wf_instance i where i.status = 'active' ${agencyId ? 'and i.agency_id = $1' : ''}`, params);
  for (const candidate of candidates) {
    const last = lastDateCheck.get(candidate.id) ?? 0;
    if (Date.now() - last < 3600_000) continue;
    const version = await loadVersion(candidate.version_id).catch(ifMissing(null));
    if (!version?.dateTriggers) { lastDateCheck.set(candidate.id, Date.now() + 23 * 3600_000); continue; }
    lastDateCheck.set(candidate.id, Date.now());
    try { await withInstance(candidate.id, systemActor, (run) => run.checkDateTriggers()); result.phaseChecks += 1; } catch (error) { console.error('Workflow date check failed', candidate.id, error); }
  }
  await idle();
  return result;
}

/** For tests: forget when instances were last checked for date-based phases. */
export const resetDateChecks = () => lastDateCheck.clear();

/** Who hears about a step that is late or about to be: the backup on the case, then the supervisor. */
async function passedUp(run: Run, row: StepRow): Promise<string[]> {
  const to = row.deadline?.escalateTo ? await run.resolveRole(row.deadline.escalateTo) : { userId: null };
  const backup = run.inst.subject_object === 'episode' ? (await query<{ id: string | null }>(`select backup_care_manager_id as id from o_episode where id = $1 and agency_id = $2`, [run.inst.subject_id, row.agency_id]))[0]?.id ?? null : null;
  return [...new Set([backup, to.userId].filter((id): id is string => Boolean(id) && id !== row.owner_id))];
}

/** After the holiday list or the working week changes, running business-day deadlines are counted again (TASK-177).
 *  Each date that moves is kept on the case's history and on the task, with both dates, and the owner is told. */
export async function recountDeadlines(agencyId: string): Promise<number> {
  const open = () => query<{ id: string; instance_id: string; step_key: string; title: string; owner_id: string | null; task_id: string | null; due: string | null; subject_object: string; subject_id: string }>(
    `select i.subject_object, i.subject_id, s.id, s.instance_id, s.step_key, coalesce(s.task_name, s.title) as title, s.owner_id, s.task_id, to_char(s.due_date, 'YYYY-MM-DD') as due from wf_step s join wf_instance i on i.id = s.instance_id
      where s.agency_id = $1 and i.status = 'active' and s.status in ('available', 'in_progress', 'blocked') and s.deadline->>'unit' in ('business_days', 'working_days')`, [agencyId]);
  const before = await open();
  for (const instanceId of new Set(before.map((s) => s.instance_id))) {
    await withInstance(instanceId, systemActor, (run) => run.reevaluate(null)).catch(logFailure('Counting deadlines again'));
  }
  const after = new Map((await query<{ id: string; due: string | null }>(`select id, to_char(due_date, 'YYYY-MM-DD') as due from wf_step where agency_id = $1 and id = any($2::uuid[]) and status in ('available', 'in_progress', 'blocked')`, [agencyId, before.map((s) => s.id)])).map((s) => [s.id, s.due]));
  let moved = 0;
  for (const step of before) {
    const to = after.get(step.id);
    if (to === undefined || to === step.due) continue;
    moved += 1;
    const words = `Deadline moved from ${step.due ?? 'no date'} to ${to ?? 'no date'} after the holiday calendar changed`;
    await query(`insert into wf_event (agency_id, instance_id, step_key, type, actor_id, actor_name, at, detail) values ($1,$2,$3,'deadline_moved',$4,$5,$6,$7)`, [agencyId, step.instance_id, step.step_key, SYSTEM_USER_ID, SYSTEM_USER_NAME, now(), JSON.stringify({ from: step.due, to })]);
    if (step.task_id) await audit({ agencyId, userId: null, userName: SYSTEM_USER_NAME, action: 'activity', object: 'task', recordId: step.task_id, recordLabel: '', summary: words });
    if (step.owner_id) await notify(agencyId, step.owner_id, { title: step.subject_object === 'episode' && await quietCase(agencyId, step.subject_id) ? 'Deadline moved' : `Deadline moved: ${step.title}`, body: words, link: step.task_id ? `/tasks?task=${step.task_id}` : '/tasks' });
  }
  return moved;
}
