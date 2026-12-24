// Automation rules: when something happens to a record (or a date arrives, or nothing has happened
// for a while), check conditions and run actions in order. Every run is logged with what each action
// did. Rules cannot set each other off endlessly: see loopCheck in conditions.ts.
import { moduleOn } from '../platform-console/holdings.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, ifMissing, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord, listRecords, relativeRange } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { Filter } from '../../platform/types.js';
import { executeActions, type ActionEnv, type ActionResult } from './actions.js';
import { addBusinessDays, addCalendarDays, dateInZone, timeInZone } from './calendar.js';
import { evaluate, explain, loopCheck, matchesTrigger, type ChainLink, type EvalOptions, type Scope, type TriggerEvent } from './conditions.js';
import { recordScope } from './scope.js';
import { conditionWords, fieldName, lengthWords, typeName, valueName } from './words.js';
import { count } from '../../lib/words.js';
import { actionWords, type Said } from './describe.js';
import { recordSetupChange, sameState, type SetupSource } from '../../platform/setup-history.js';
import { agencySetup, isSystem, loadAgency, systemCtxFor, SYSTEM_USER_ID } from './store.js';
import { templateProblems } from './messages.js';
import { messageProblems, ruleBodySchema, type Condition, type ConditionGroup, type RuleBody, type Trigger } from './types.js';

export interface RuleRow {
  id: string; agency_id: string; name: string; description: string | null; object: string; category: string; enabled: boolean; version: number; body: RuleBody; seed_key: string | null;
  run_count: number; last_run_at: Date | null; last_status: string | null; created_at: Date; updated_at: Date;
}

const TIMED: Array<Trigger['type']> = ['date_reached', 'schedule', 'inactivity'];
const isTimed = (rule: RuleRow) => TIMED.includes(rule.body.trigger.type);

// ---------- Rules as data ----------

const ruleCache = new Map<string, { rules: RuleRow[]; at: number }>();
export const forgetRules = (agencyId: string) => ruleCache.delete(agencyId);

async function enabledRules(agencyId: string): Promise<RuleRow[]> {
  const hit = ruleCache.get(agencyId);
  if (hit && Date.now() - hit.at < 10_000) return hit.rules;
  const rules = await query<RuleRow>(`select * from auto_rule where agency_id = $1 and enabled and ${moduleOn('agency_id', 'workflow')} and deleted_at is null order by position, created_at`, [agencyId]);
  ruleCache.set(agencyId, { rules, at: Date.now() });
  return rules;
}

export async function getRule(agencyId: string, id: string): Promise<RuleRow> {
  const [rule] = await query<RuleRow>(`select * from auto_rule where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, id]);
  if (!rule) throw notFound('Rule');
  return rule;
}

/** Checks a rule makes sense for its record type before it is saved. */
export function checkRule(object: string, raw: unknown): RuleBody {
  const def = getObject(object);
  if (!def) throw badRequest('Choose the record type this rule is about.');
  const body = ruleBodySchema.parse(raw) as RuleBody;
  const fields = new Set([...def.fields.map((f) => f.key), 'owner_id', 'created_at', 'updated_at', 'created_by', 'updated_by']);
  const trigger = body.trigger;
  if (trigger.type === 'field_changed' && !fields.has(trigger.field)) throw badRequest(`The field this rule waits for no longer exists on ${def.plural.toLowerCase()}. Choose it again.`);
  if (trigger.type === 'stage_changed' && !def.stageField) throw badRequest(`${def.plural} do not have stages.`);
  if (trigger.type === 'date_reached') {
    const field = def.fields.find((f) => f.key === trigger.field) ?? (['created_at', 'updated_at'].includes(trigger.field) ? { type: 'datetime' } : null);
    if (!field || !['date', 'datetime'].includes(field.type)) throw badRequest('Choose a date field for the trigger.');
  }
  // Several triggers are all things that happen to a record: a date or a schedule is a rule of its own.
  if (body.more?.length && [trigger, ...body.more].some((t) => TIMED.includes(t.type))) throw badRequest('A rule that waits for a date, a schedule or no activity has that one trigger.');
  for (const t of body.more ?? []) {
    if (t.type === 'field_changed' && !fields.has(t.field)) throw badRequest(`The field this rule waits for no longer exists on ${def.plural.toLowerCase()}. Choose it again.`);
    if (t.type === 'stage_changed' && !def.stageField) throw badRequest(`${def.plural} do not have stages.`);
  }
  const missing = messageProblems([...body.actions, ...(body.otherwise ?? [])])[0]; if (missing) throw badRequest(missing);
  // A waiting run is picked up again in the main list of actions.
  if (body.otherwise?.some((a) => a.type === 'wait')) throw badRequest('The Otherwise actions cannot wait. Put the wait under Then.');
  if (body.actions.filter((a) => a.type === 'wait').length > 5) throw badRequest('A rule can wait at most five times.');
  return body;
}

export async function saveRule(ctx: Ctx, id: string | null, input: { name: string; description?: string | null; object: string; category?: string; enabled?: boolean; body: unknown; seedKey?: string }, source: SetupSource = 'change'): Promise<RuleRow> {
  const body = checkRule(input.object, input.body); const wording = (await templateProblems(ctx.agency.id, input.object, [...body.actions, ...(body.otherwise ?? [])]))[0]; if (wording) throw badRequest(wording);
  const at = now();
  let rule: RuleRow; let before: Said | null = null;
  if (id) {
    const current = await getRule(ctx.agency.id, id);
    if (current.object !== input.object) throw badRequest('A rule stays on its record type. Create a new rule for another one.');
    before = await ruleStates(current);
    const changed = !sameState(current.body, body) || current.name !== input.name;
    const version = changed ? current.version + 1 : current.version;
    [rule] = await query<RuleRow>(`update auto_rule set name = $3, description = $4, category = $5, enabled = $6, body = $7, version = $8, updated_at = $9, updated_by = $10 where agency_id = $1 and id = $2 returning *`, [ctx.agency.id, id, input.name, input.description ?? null, input.category ?? current.category, input.enabled ?? current.enabled, JSON.stringify(body), version, at, ctx.user.id]) as [RuleRow];
    if (changed) await query(`insert into auto_rule_version (agency_id, rule_id, version, name, body, created_at, created_by) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`, [ctx.agency.id, id, version, input.name, JSON.stringify(body), at, ctx.user.id]);
  } else {
    [rule] = await query<RuleRow>(`insert into auto_rule (agency_id, name, description, object, category, enabled, body, seed_key, created_at, created_by, updated_at, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$9,$10) returning *`, [ctx.agency.id, input.name, input.description ?? null, input.object, input.category ?? 'automation', input.enabled ?? false, JSON.stringify(body), input.seedKey ?? null, at, ctx.user.id]) as [RuleRow];
    await query(`insert into auto_rule_version (agency_id, rule_id, version, name, body, created_at, created_by) values ($1,$2,1,$3,$4,$5,$6)`, [ctx.agency.id, rule.id, input.name, JSON.stringify(body), at, ctx.user.id]);
  }
  forgetRules(ctx.agency.id);
  await recordSetupChange(ctx, { kind: 'automation', item: rule.id, label: rule.name, before, after: await ruleStates(rule), source });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: rule.id, recordLabel: rule.name, summary: `${id ? 'Changed' : 'Created'} the automation rule ${rule.name}`, ip: ctx.ip });
  return rule;
}

/** A rule as its screen says it, for the setup history (PROG-029). */
async function ruleStates(rule: RuleRow): Promise<Said> {
  const told = { agencyId: rule.agency_id, object: rule.object };
  const steps = Object.fromEntries(await Promise.all(rule.body.actions.map(async (a, i) => [`Step ${i + 1}`, await actionWords(told, a)] as const)));
  for (const [i, a] of (rule.body.otherwise ?? []).entries()) steps[`Otherwise, step ${i + 1}`] = await actionWords(told, a);
  for (const [i, t] of (rule.body.more ?? []).entries()) steps[`Also starts ${i + 1}`] = await describeTrigger(rule.agency_id, t, rule.object);
  return { Name: rule.name, Description: rule.description ?? '', 'Record type': await typeName(rule.agency_id, rule.object), Starts: await describeTrigger(rule.agency_id, rule.body.trigger, rule.object), 'Only if': (await conditionWords(rule.agency_id, rule.object, rule.body.conditions)) || 'Always', ...steps, On: rule.enabled ? 'Yes' : 'No' };
}

export async function switchRule(ctx: Ctx, id: string, enabled: boolean): Promise<RuleRow> {
  const rule = await getRule(ctx.agency.id, id); if (rule.enabled === enabled) return rule;
  await query(`update auto_rule set enabled = $3, updated_at = $4, updated_by = $5 where agency_id = $1 and id = $2`, [ctx.agency.id, id, enabled, now(), ctx.user.id]);
  forgetRules(ctx.agency.id);
  await recordSetupChange(ctx, { kind: 'automation', item: id, label: rule.name, before: { On: rule.enabled ? 'Yes' : 'No' }, after: { On: enabled ? 'Yes' : 'No' } });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: id, recordLabel: rule.name, summary: `Turned ${enabled ? 'on' : 'off'} the automation rule ${rule.name}`, ip: ctx.ip });
  return { ...rule, enabled };
}

export async function deleteRule(ctx: Ctx, id: string): Promise<void> {
  const rule = await getRule(ctx.agency.id, id);
  await query(`update auto_rule set deleted_at = $3, enabled = false where agency_id = $1 and id = $2`, [ctx.agency.id, id, now()]);
  forgetRules(ctx.agency.id);
  await recordSetupChange(ctx, { kind: 'automation', item: id, label: rule.name, before: await ruleStates(rule), after: null });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: id, recordLabel: rule.name, summary: `Deleted the automation rule ${rule.name}`, ip: ctx.ip });
}

// ---------- The record a rule works on ----------

const evalOptions = (ctx: Ctx, me?: string | null): EvalOptions => ({ today: dateInZone(now(), ctx.agency.timezone), relativeRange: (token) => relativeRange(token, ctx.agency.timezone), me: me ?? undefined });

// ---------- Running ----------

const chains = new AsyncLocalStorage<{ chain: ChainLink[] }>();
const recent = new Map<string, number[]>();
const RATE_LIMIT = 20;

/** A second line of defence: one rule on one record at most RATE_LIMIT times a minute, whatever set it off. */
function tooFast(ruleId: string, recordId: string): boolean {
  const key = `${ruleId}:${recordId}`;
  const cutoff = Date.now() - 60_000;
  const times = (recent.get(key) ?? []).filter((t) => t > cutoff);
  times.push(Date.now());
  recent.set(key, times);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => t > cutoff)) recent.delete(k);
  return times.length > RATE_LIMIT;
}

export interface RunOutcome { runId: string | null; status: string; conditionsMet: boolean; conditions: ReturnType<typeof explain>; results: ActionResult[]; error?: string }

interface RunInput { triggerType: string; event?: TriggerEvent; dryRun?: boolean; dedupeKey?: string | null; triggeredBy?: string | null; skipConditions?: boolean }

async function logRun(rule: RuleRow, recordId: string | null, input: RunInput, status: string, results: ActionResult[], extra: { error?: string; resumeAt?: Date | null; nextIndex?: number; chain?: ChainLink[] } = {}): Promise<string | null> {
  const at = now();
  const rows = await query<{ id: string }>(
    `insert into auto_run (agency_id, rule_id, rule_version, object, record_id, trigger_type, status, dry_run, started_at, finished_at, steps, error, resume_at, next_index, chain, dedupe_key, triggered_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) on conflict (rule_id, dedupe_key) where dedupe_key is not null do nothing returning id`,
    [rule.agency_id, rule.id, rule.version, rule.object, recordId, input.triggerType, status, Boolean(input.dryRun), at, status === 'waiting' || status === 'running' ? null : at, JSON.stringify(results), extra.error ?? null,
      extra.resumeAt ?? null, extra.nextIndex ?? 0, JSON.stringify(extra.chain ?? []), input.dedupeKey ?? null, input.triggeredBy ?? null],
  );
  if (!input.dryRun && rows[0]) await query(`update auto_rule set run_count = run_count + 1, last_run_at = $2, last_status = $3 where id = $1`, [rule.id, at, status]);
  return rows[0]?.id ?? null;
}

const statusOf = (results: ActionResult[]) => (results.some((r) => r.status === 'failed') ? (results.some((r) => r.status === 'done') ? 'partial' : 'failed') : results.length > 0 && results.every((r) => r.status === 'skipped') ? 'no_action' : 'success');

/** Runs one rule on one record: conditions, then actions in order. Returns what happened; also written to the run log. */
export async function runRule(rule: RuleRow, record: Record<string, unknown>, input: RunInput): Promise<RunOutcome> {
  const agency = await loadAgency(rule.agency_id);
  if (!agency) throw notFound('Agency');
  const ctx = systemCtxFor(agency);
  const recordId = String(record.id);
  const options = evalOptions(ctx, input.triggeredBy);
  const { scope, relatedObjects } = await recordScope(ctx, rule.object, record, rule.body, input.event);
  const conditions = explain(rule.body.conditions, scope, options);
  const conditionsMet = input.skipConditions || evaluate(rule.body.conditions, scope, options);
  if (!conditionsMet && rule.body.otherwise?.length) {
    // The other branch is a run like any other: the same loop checks, log and history.
    return runRule({ ...rule, body: { ...rule.body, conditions: undefined, actions: rule.body.otherwise, otherwise: undefined } }, record, input);
  }
  if (!conditionsMet) {
    // A record that does not match is not logged for ordinary saves (it would bury the log); test runs show why.
    return { runId: null, status: 'conditions_not_met', conditionsMet: false, conditions, results: [] };
  }
  const chain = chains.getStore()?.chain ?? [];
  if (!input.dryRun) {
    const check = loopCheck(chain, rule.id, recordId);
    const reason = !check.allowed ? check.reason : tooFast(rule.id, recordId) ? `This rule ran more than ${RATE_LIMIT} times in a minute on the same record, so it was stopped.` : null;
    if (reason) {
      const runId = await logRun(rule, recordId, input, 'stopped_loop', [], { error: reason, chain });
      return { runId, status: 'stopped_loop', conditionsMet: true, conditions, results: [], error: reason };
    }
    if (input.dedupeKey) {
      // Claiming the key first means two schedulers, or two ticks, never run the same thing twice.
      const claimed = await logRun(rule, recordId, input, 'running', [], { chain });
      if (!claimed) return { runId: null, status: 'already_ran', conditionsMet: true, conditions, results: [] };
      return finishRun(rule, claimed, record, ctx, scope, relatedObjects, options, input, [...chain, { ruleId: rule.id, recordId }], 0, []);
    }
  }
  return finishRun(rule, null, record, ctx, scope, relatedObjects, options, input, [...chain, { ruleId: rule.id, recordId }], 0, []);
}

async function finishRun(rule: RuleRow, runId: string | null, record: Record<string, unknown>, ctx: Ctx, scope: Scope, relatedObjects: ActionEnv['relatedObjects'], options: EvalOptions, input: RunInput, chain: ChainLink[], startIndex: number, earlier: ActionResult[]): Promise<RunOutcome> {
  const setup = await agencySetup(rule.agency_id);
  const env: ActionEnv = {
    ctx, object: rule.object, record: { ...record }, scope, options, calendar: setup.calendar, timezone: ctx.agency.timezone, dryRun: input.dryRun, triggeringUserId: input.triggeredBy ?? null, relatedObjects,
    source: { kind: 'automation', key: `rule:${rule.id}`, label: `Automation rule “${rule.name}”` },
  };
  scope.record = env.record;
  let results = earlier;
  let status: string;
  let error: string | undefined;
  let waiting: { resumeAt: Date; nextIndex: number } | undefined;
  try {
    const outcome = await chains.run({ chain }, () => executeActions(rule.body.actions, env, startIndex));
    results = [...earlier, ...outcome.results];
    waiting = outcome.waiting;
    status = input.dryRun ? 'dry_run' : waiting ? 'waiting' : statusOf(results);
  } catch (caught) {
    status = 'failed';
    error = caught instanceof Error ? caught.message : String(caught);
  }
  const conditions = explain(rule.body.conditions, scope, options);
  if (runId) {
    await query(`update auto_run set status = $2, finished_at = $3, steps = $4, error = $5, resume_at = $6, next_index = $7, chain = $8 where id = $1`, [runId, status, waiting ? null : now(), JSON.stringify(results), error ?? null, waiting?.resumeAt ?? null, waiting?.nextIndex ?? 0, JSON.stringify(chain)]);
    await query(`update auto_rule set last_run_at = $2, last_status = $3 where id = $1`, [rule.id, now(), status]);
  } else runId = await logRun(rule, String(record.id), input, status, results, { error, resumeAt: waiting?.resumeAt, nextIndex: waiting?.nextIndex, chain });
  return { runId, status, conditionsMet: true, conditions, results, error };
}

/** Called for every saved record: runs the enabled rules whose trigger matches. */
export async function handleAutomationEvent(event: { type: 'created' | 'updated' | 'deleted' | 'restored'; ctx: Ctx; object: string; record: Record<string, unknown>; previous: Record<string, unknown> | null; changes: Record<string, { from: unknown; to: unknown }> }): Promise<void> {
  if (event.type !== 'created' && event.type !== 'updated') return;
  const rules = (await enabledRules(event.ctx.agency.id)).filter((r) => r.object === event.object && !isTimed(r));
  if (!rules.length) return;
  const stageField = getObject(event.object)?.stageField;
  const trigger: TriggerEvent = { type: event.type, record: event.record, previous: event.previous, changes: event.changes };
  // Assignment rules run in their order, and the first one that assigns a new record ends it (precedent: Salesforce lead assignment rules).
  let assigned = false;
  for (const rule of rules) {
    if (![rule.body.trigger, ...(rule.body.more ?? [])].some((t) => matchesTrigger(t, trigger, stageField))) continue;
    const assigns = event.type === 'created' && rule.category === 'assignment' && rule.body.actions.some((a) => a.type === 'assign_owner' || a.type === 'assign_queue');
    if (assigns && assigned) continue;
    try {
      const outcome = await runRule(rule, event.record, { triggerType: rule.body.trigger.type, event: trigger, triggeredBy: isSystem(event.ctx) ? null : event.ctx.user.id });
      if (assigns && outcome.results.some((r) => r.status === 'done' && (r.type === 'assign_owner' || r.type === 'assign_queue'))) {
        assigned = true;
        // A new lead says which rule gave it to whom (SCRM-019).
        if (event.object === 'lead') await query(`insert into activity (agency_id, object, record_id, type, subject, meta, occurred_at, user_id, created_at, updated_at) values ($1,'lead',$2,'note',$3,$4,$5,null,$5,$5)`,
          [event.ctx.agency.id, String(event.record.id), `Assigned by the rule “${rule.name}”`, JSON.stringify({ rule_id: rule.id }), now()]);
      }
    } catch (error) {
      console.error('Automation rule failed', rule.id, error);
      await logRun(rule, String(event.record.id), { triggerType: rule.body.trigger.type }, 'failed', [], { error: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
    }
  }
}

/** Tries a rule on a chosen record without changing anything, and says what would happen. */
export async function testRule(ctx: Ctx, object: string, body: RuleBody, recordId: string, rule?: RuleRow): Promise<RunOutcome & { triggerNote: string }> {
  const system = systemCtxFor(ctx.agency);
  // The person testing must be allowed to see the record themselves.
  await getRecord(ctx, object, recordId);
  const record = await getRecord(system, object, recordId, { system: true });
  const stand: RuleRow = rule ? { ...rule, body } : { id: '00000000-0000-0000-0000-000000000000', agency_id: ctx.agency.id, name: 'Unsaved rule', description: null, object, category: 'automation', enabled: false, version: 0, body, seed_key: null, run_count: 0, last_run_at: null, last_status: null, created_at: now(), updated_at: now() };
  const options = evalOptions(system, ctx.user.id);
  const { scope, relatedObjects } = await recordScope(system, object, record, body);
  const conditions = explain(body.conditions, scope, options);
  const conditionsMet = evaluate(body.conditions, scope, options);
  const triggerNote = (await Promise.all([body.trigger, ...(body.more ?? [])].map((t) => describeTrigger(ctx.agency.id, t, object)))).join(', or ');
  if (!conditionsMet && !body.otherwise?.length) return { runId: null, status: 'conditions_not_met', conditionsMet, conditions, results: [], triggerNote };
  const setup = await agencySetup(ctx.agency.id);
  const env: ActionEnv = { ctx: system, object, record: { ...record }, scope, options, calendar: setup.calendar, timezone: ctx.agency.timezone, dryRun: true, triggeringUserId: ctx.user.id, relatedObjects, source: { kind: 'automation', key: `rule:${stand.id}`, label: `Automation rule “${stand.name}”` } };
  const outcome = await executeActions(conditionsMet ? body.actions : body.otherwise!, env);
  const runId = rule ? await logRun(stand, recordId, { triggerType: 'test', dryRun: true, triggeredBy: ctx.user.id }, 'dry_run', outcome.results) : null;
  return { runId, status: 'dry_run', conditionsMet, conditions, results: outcome.results, triggerNote };
}

export async function describeTrigger(agencyId: string, trigger: Trigger, object: string): Promise<string> {
  const def = getObject(object); const one = (await typeName(agencyId, object)).toLowerCase();
  const field = (key: string) => fieldName(agencyId, object, key); const value = (key: string, v: unknown) => valueName(agencyId, object, key, v);
  switch (trigger.type) {
    case 'record_created': return `When a ${one} is created`;
    case 'record_updated': return `When a ${one} is changed`;
    case 'field_changed': return `When “${await field(trigger.field)}” changes${trigger.from !== undefined ? ` from ${await value(trigger.field, trigger.from)}` : ''}${trigger.to !== undefined ? ` to ${await value(trigger.field, trigger.to)}` : ''}`;
    case 'stage_changed': { const key = def?.stageField; if (!key) return 'When the stage changes'; return `When “${await field(key)}” changes${trigger.from ? ` from ${await value(key, trigger.from)}` : ''}${trigger.to ? ` to ${await value(key, trigger.to)}` : ''}`; }
    case 'date_reached': return trigger.offset && trigger.offset.amount ? `${lengthWords(trigger.offset.amount, trigger.offset.unit)} ${trigger.offset.direction} “${await field(trigger.field)}”` : `On the date in “${await field(trigger.field)}”`;
    case 'schedule': return trigger.frequency === 'daily' ? `Every day at ${clockWords(trigger.time)}` : `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][trigger.weekday ?? 1]} at ${clockWords(trigger.time)}`;
    case 'inactivity': return `When a ${one} has not changed for ${count(trigger.days, 'day')}`;
  }
}
/** "17:30" as people say it: 5:30 PM. */
const clockWords = (time: string) => { const [h, m] = time.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

// ---------- Time-based triggers ----------

const FILTER_OPS = new Set(['eq', 'ne', 'contains', 'not_contains', 'starts_with', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_empty', 'is_not_empty', 'relative']);

/**
 * The part of a rule's conditions the database can check, so it narrows the records before the rule looks at each one.
 * With "all", conditions it cannot translate are simply left out (the rule checks every condition again itself);
 * with "any", one untranslatable condition means no narrowing at all.
 */
function asFilters(group: ConditionGroup | undefined, object: string): { filters: Filter[]; match: 'and' | 'or' } | null {
  if (!group?.conditions.length) return { filters: [], match: 'and' };
  const def = getObject(object);
  const types = new Map<string, string>([...(def?.fields.map((f) => [f.key, f.type] as const) ?? []), ['owner_id', 'user'], ['created_at', 'datetime'], ['updated_at', 'datetime']]);
  const filters: Filter[] = [];
  for (const c of group.conditions) {
    const condition = c as Condition;
    const type = 'conditions' in c ? undefined : types.get(condition.field);
    const usable = Boolean(type) && FILTER_OPS.has(condition.op) && !(typeof condition.value === 'string' && /^(\{\{|\$)/.test(condition.value))
      // Empty checks on date-and-time fields are left to the rule itself.
      && !(type === 'datetime' && (condition.op === 'is_empty' || condition.op === 'is_not_empty'));
    if (!usable) { if (group.match === 'any') return null; continue; }
    filters.push({ field: condition.field, op: condition.op as Filter['op'], value: condition.value });
  }
  return { filters, match: group.match === 'any' ? 'or' : 'and' };
}

const lastTimedCheck = new Map<string, number>();
export const resetTimedChecks = () => lastTimedCheck.clear();

const LOOKBACK_DAYS = 7;
const PER_TICK = 200;

/** The instant a date trigger is due for a record, or null if the field is empty. */
export function triggerInstant(value: unknown, offset: Extract<Trigger, { type: 'date_reached' }>['offset'], calendar: Parameters<typeof addBusinessDays>[2], timezone: string): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const isDateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const instant = value instanceof Date ? value : isDateOnly ? null : new Date(String(value));
  if (instant && Number.isNaN(instant.getTime())) return null;
  const sign = offset?.direction === 'before' ? -1 : 1;
  const amount = offset?.amount ?? 0;
  if (offset?.unit === 'hours' && instant) return new Date(instant.getTime() + sign * amount * 3600_000);
  const day = instant ? dateInZone(instant, timezone) : (value as string);
  const target = offset?.unit === 'business_days' ? addBusinessDays(day, sign * amount, calendar) : addCalendarDays(day, sign * (offset?.unit === 'hours' ? Math.ceil(amount / 24) : amount));
  // A date with no time of day is due at the start of that day in UTC terms of the date itself: compared by date below.
  if (!instant) return new Date(`${target}T00:00:00Z`);
  // Keep the time of day: "2 business days after it was received at 3 pm" is 3 pm two business days later.
  const shift = Math.round((new Date(`${target}T00:00:00Z`).getTime() - new Date(`${day}T00:00:00Z`).getTime()) / 86400_000);
  return new Date(instant.getTime() + shift * 86400_000);
}

/**
 * Records a timed rule has not handled yet: narrowed by the rule's own conditions where the database can do it,
 * read a page at a time, and stopped after PER_TICK so one rule cannot hold up the rest.
 */
async function freshCandidates(ctx: Ctx, rule: RuleRow, extra: Filter[], sortField: string, keyOf: (record: Record<string, unknown>) => string): Promise<Array<Record<string, unknown>>> {
  const narrowed = asFilters(rule.body.conditions, rule.object);
  const filters = [...(narrowed?.match === 'and' ? narrowed.filters : []), ...extra];
  const out: Array<Record<string, unknown>> = [];
  for (let page = 1; page <= 10 && out.length < PER_TICK; page++) {
    const list = await listRecords(ctx, rule.object, { filters, sort: [{ field: sortField, dir: 'asc' }], page, pageSize: 500, system: true });
    if (!list.records.length) break;
    const keys = list.records.map(keyOf);
    const handled = new Set((await query<{ dedupe_key: string }>(`select dedupe_key from auto_run where rule_id = $1 and dedupe_key = any($2::text[])`, [rule.id, keys])).map((r) => r.dedupe_key));
    for (const record of list.records) if (!handled.has(keyOf(record)) && out.length < PER_TICK) out.push(record);
    if (list.records.length < 500) break;
  }
  return out;
}

export async function tickAutomation(agencyId?: string): Promise<{ dateRuns: number; scheduleRuns: number; inactivityRuns: number; resumed: number }> {
  const result = { dateRuns: 0, scheduleRuns: 0, inactivityRuns: 0, resumed: 0 };
  result.resumed = await resumeWaiting(agencyId);
  const rules = await query<RuleRow>(`select * from auto_rule where enabled and deleted_at is null and ${moduleOn('agency_id', 'workflow')} and body->'trigger'->>'type' = any($1::text[]) ${agencyId ? 'and agency_id = $2' : ''} order by agency_id, position, created_at`, agencyId ? [TIMED, agencyId] : [TIMED]);
  for (const rule of rules) await inAgency(rule.agency_id, async () => {
    const trigger = rule.body.trigger;
    const def = getObject(rule.object);
    const agency = await loadAgency(rule.agency_id);
    if (!def || !agency || agency.status === 'suspended') return;
    // Date and inactivity rules are looked at every five minutes; schedules every minute (their own check is cheap).
    if (trigger.type !== 'schedule') {
      const last = lastTimedCheck.get(rule.id) ?? 0;
      if (Date.now() - last < 5 * 60_000) return;
      lastTimedCheck.set(rule.id, Date.now());
    }
    const ctx = systemCtxFor(agency);
    const setup = await agencySetup(rule.agency_id);
    const today = dateInZone(now(), agency.timezone);
    try {
      if (trigger.type === 'date_reached') {
        if (!def.fields.some((f) => f.key === trigger.field) && !['created_at', 'updated_at'].includes(trigger.field)) return;
        const amount = trigger.offset?.amount ?? 0;
        const days = trigger.offset?.unit === 'hours' ? Math.floor(amount / 24) : amount;
        // A generous window in calendar days (business days stretch over weekends and holidays); the exact moment is checked per record.
        const stretch = trigger.offset?.unit === 'business_days' ? amount * 2 + 6 : trigger.offset?.unit === 'hours' ? Math.ceil(amount / 24) + 1 : amount;
        const before = trigger.offset?.direction === 'before';
        const from = before ? addCalendarDays(today, days - LOOKBACK_DAYS - 1) : addCalendarDays(today, -stretch - LOOKBACK_DAYS - 1);
        const to = before ? addCalendarDays(today, stretch + 1) : addCalendarDays(today, 1);
        const keyOf = (record: Record<string, unknown>) => { const v = record[trigger.field]; return `${String(record.id)}:${v instanceof Date ? v.toISOString().slice(0, 16) : String(v).slice(0, 16)}`; };
        for (const record of await freshCandidates(ctx, rule, [{ field: trigger.field, op: 'between', value: [from, to] }], trigger.field, keyOf)) {
          const value = record[trigger.field];
          const due = triggerInstant(value, trigger.offset, setup.calendar, agency.timezone);
          if (!due) continue;
          const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
          const reached = dateOnly ? due.toISOString().slice(0, 10) <= today : due.getTime() <= now().getTime();
          const stale = dateOnly ? due.toISOString().slice(0, 10) < addCalendarDays(today, -LOOKBACK_DAYS) : due.getTime() < now().getTime() - LOOKBACK_DAYS * 86400_000;
          if (!reached || stale) continue;
          // A record that does not meet the conditions today may meet them tomorrow, so only a real run marks it as handled.
          const outcome = await runRule(rule, record, { triggerType: 'date_reached', dedupeKey: keyOf(record) });
          if (outcome.runId) result.dateRuns += 1;
        }
      } else if (trigger.type === 'inactivity') {
        const cutoff = addCalendarDays(today, -trigger.days);
        const keyOf = (record: Record<string, unknown>) => `${String(record.id)}:${record.updated_at instanceof Date ? record.updated_at.toISOString().slice(0, 19) : String(record.updated_at)}`;
        for (const record of await freshCandidates(ctx, rule, [{ field: 'updated_at', op: 'lte', value: cutoff }], 'updated_at', keyOf)) {
          const outcome = await runRule(rule, record, { triggerType: 'inactivity', dedupeKey: keyOf(record) });
          if (outcome.runId) result.inactivityRuns += 1;
          // Records that do not match are remembered too, so the same stale record is not read again every five minutes.
          else if (outcome.status === 'conditions_not_met') await logRun(rule, String(record.id), { triggerType: 'inactivity', dedupeKey: keyOf(record) }, 'skipped', []);
        }
      } else if (trigger.type === 'schedule') {
        if (timeInZone(now(), agency.timezone) < trigger.time) return;
        if (trigger.frequency === 'weekly' && new Date(`${today}T00:00:00Z`).getUTCDay() !== (trigger.weekday ?? 1)) return;
        // One marker per rule per day: whoever writes it first does the day's run.
        const marker = await logRun(rule, null, { triggerType: 'schedule', dedupeKey: `day:${today}` }, 'running', []);
        if (!marker) return;
        const narrowed = asFilters(rule.body.conditions, rule.object);
        const list = await listRecords(ctx, rule.object, { filters: narrowed?.filters ?? [], match: narrowed?.match, pageSize: 1000, system: true });
        let ran = 0;
        for (const record of list.records) {
          const outcome = await runRule(rule, record, { triggerType: 'schedule', dedupeKey: `${record.id}:${today}` });
          if (outcome.runId) ran += 1;
        }
        await query(`update auto_run set status = 'success', finished_at = $2, steps = $3 where id = $1`, [marker, now(), JSON.stringify([{ index: 0, type: 'schedule', status: 'done', detail: `Looked at ${list.records.length} of ${list.total} records and ran on ${ran}.${list.total > list.records.length ? ' Only the first 1,000 were looked at; narrow the conditions.' : ''}` }])]);
        result.scheduleRuns += ran;
      }
    } catch (error) {
      console.error('Timed automation rule failed', rule.id, error);
    }
  });
  return result;
}

/** Continues runs whose wait is over. Each is claimed first, so it continues once. */
async function resumeWaiting(agencyId?: string): Promise<number> {
  const due = await query<{ id: string }>(`select id from auto_run where status = 'waiting' and resume_at <= $1 ${agencyId ? 'and agency_id = $2' : ''} order by resume_at limit 100`, agencyId ? [now(), agencyId] : [now()]);
  let resumed = 0;
  for (const { id } of due) {
    const [run] = await query<{ id: string; rule_id: string; rule_version: number; record_id: string | null; next_index: number; steps: ActionResult[]; chain: ChainLink[]; triggered_by: string | null; agency_id: string }>(`update auto_run set status = 'running', resume_at = null where id = $1 and status = 'waiting' returning *`, [id]);
    if (!run || !run.record_id) continue;
    try {
      const [rule] = await query<RuleRow>(`select * from auto_rule where id = $1 and deleted_at is null`, [run.rule_id]);
      const [version] = await query<{ body: RuleBody; name: string }>(`select body, name from auto_rule_version where rule_id = $1 and version = $2`, [run.rule_id, run.rule_version]);
      const agency = await loadAgency(run.agency_id);
      if (!rule || !agency || !rule.enabled) { await query(`update auto_run set status = 'cancelled', finished_at = $2, error = $3 where id = $1`, [id, now(), 'The rule was turned off or removed while this run was waiting.']); continue; }
      // The run continues on the version of the rule it started with.
      const pinned: RuleRow = { ...rule, body: version?.body ?? rule.body, version: run.rule_version };
      const ctx = systemCtxFor(agency);
      const record = await getRecord(ctx, rule.object, run.record_id, { system: true }).catch(ifMissing(null));
      if (!record) { await query(`update auto_run set status = 'cancelled', finished_at = $2, error = $3 where id = $1`, [id, now(), 'The record no longer exists.']); continue; }
      const { scope, relatedObjects } = await recordScope(ctx, rule.object, record, pinned.body);
      await finishRun(pinned, id, record, ctx, scope, relatedObjects, evalOptions(ctx, run.triggered_by), { triggerType: 'resume', triggeredBy: run.triggered_by }, run.chain ?? [], run.next_index, run.steps ?? []);
      resumed += 1;
    } catch (error) {
      await query(`update auto_run set status = 'failed', finished_at = $2, error = $3 where id = $1`, [id, now(), error instanceof Error ? error.message : String(error)]);
    }
  }
  return resumed;
}

// ---------- Starter rules ----------

interface SeedRule { seedKey: string; name: string; description: string; object: string; category: string; enabled: boolean; body: RuleBody }

export const starterRules: SeedRule[] = [
  {
    seedKey: 'lead_website_round_robin', name: 'New website lead: share out to intake and call within 1 business day', object: 'lead', category: 'assignment', enabled: true,
    description: 'Each new lead from the website goes to the next intake coordinator in turn, with a task to call within one business day.',
    body: {
      trigger: { type: 'record_created' }, conditions: { match: 'all', conditions: [{ field: 'source', op: 'eq', value: 'website_form' }] },
      actions: [
        { type: 'assign_owner', rule: { type: 'round_robin', pool: { roleKey: 'intake_coordinator' } } },
        { type: 'create_task', subject: 'Call lead {{number}}', description: 'New request from the website. Call within 1 business day.', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, taskType: 'call', priority: 'high' },
      ],
    },
  },
  {
    seedKey: 'referral_not_acknowledged', name: 'Referral not acknowledged in 2 business days: tell the supervisor', object: 'referral', category: 'escalation', enabled: true,
    description: 'Two business days after a referral arrives, if nobody has acknowledged it, the owner’s supervisor is told. The number of days is this agency’s own setting, not a plan rule.',
    body: {
      trigger: { type: 'date_reached', field: 'received_at', offset: { amount: 2, unit: 'business_days', direction: 'after' } },
      conditions: { match: 'all', conditions: [{ field: 'acknowledged_at', op: 'is_empty' }, { field: 'status', op: 'in', value: ['new', 'in_review'] }, { field: 'direction', op: 'ne', value: 'out' }] },
      actions: [{ type: 'notify', to: { type: 'supervisor_of', of: { type: 'record_owner' }, fallback: { type: 'least_loaded', pool: { roleKey: 'supervisor' } } }, title: 'Referral {{number}} has not been acknowledged', body: 'It arrived two business days ago. Open it to acknowledge it or give it to someone else.' }],
    },
  },
  {
    seedKey: 'referral_new_review', name: 'New referral: give to the least busy intake coordinator with a review task', object: 'referral', category: 'assignment', enabled: false,
    description: 'Turned off to begin with. When on, each new incoming referral goes to the intake coordinator with the fewest open tasks.',
    body: {
      trigger: { type: 'record_created' }, conditions: { match: 'all', conditions: [{ field: 'direction', op: 'ne', value: 'out' }] },
      actions: [
        { type: 'assign_owner', rule: { type: 'least_loaded', pool: { roleKey: 'intake_coordinator' } } },
        { type: 'create_task', subject: 'Review new referral {{number}}', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, taskType: 'review' },
      ],
    },
  },
];

export async function installStarterRules(agencyId: string): Promise<{ created: string[] }> {
  const created: string[] = [];
  for (const seed of starterRules) {
    if (!getObject(seed.object)) continue;
    const body = checkRule(seed.object, seed.body);
    const rows = await query<{ id: string }>(
      `insert into auto_rule (agency_id, name, description, object, category, enabled, body, seed_key, created_at, created_by, updated_at, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$9,$10)
       on conflict (agency_id, seed_key) where seed_key is not null do nothing returning id`,
      [agencyId, seed.name, seed.description, seed.object, seed.category, seed.enabled, JSON.stringify(body), seed.seedKey, now(), SYSTEM_USER_ID],
    );
    if (rows[0]) {
      await query(`insert into auto_rule_version (agency_id, rule_id, version, name, body, created_at, created_by) values ($1,$2,1,$3,$4,$5,$6)`, [agencyId, rows[0].id, seed.name, JSON.stringify(body), now(), SYSTEM_USER_ID]);
      created.push(seed.seedKey);
    }
  }
  forgetRules(agencyId);
  return { created };
}
