// Automation rules: when something happens to a record (or a date arrives, or nothing has happened
// for a while), check conditions and run actions in order. Every run is logged with what each action
// did. Rules cannot set each other off endlessly: see loopCheck in conditions.ts.
import { moduleOn } from '../platform-console/holdings.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { forget, query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, ifMissing, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord, listRecords, relativeRange, visibleNames } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { Filter } from '../../platform/types.js';
import { executeActions, type ActionEnv, type ActionResult } from './actions.js';
import { addBusinessDays, addCalendarDays, dateInZone, timeInZone } from './calendar.js';
import { evaluate, explain, loopCheck, matchesTrigger, type ChainLink, type EvalOptions, type Scope, type TriggerEvent } from './conditions.js';
import { recordScope } from './scope.js';
import { conditionWords, fieldName, lengthWords, signableForms, typeName, valueName } from './words.js';
import { an, count } from '../../lib/words.js';
import { actionWords, type Said } from './describe.js';
import { recordSetupChange, sameState, type SetupSource } from '../../platform/setup-history.js';
import { agencySetup, isSystem, loadAgency, systemCtxFor, SYSTEM_USER_ID } from './store.js';
import { templateProblems } from './messages.js';
import { eventFits, freshComments, freshMessages, ruleEvent } from './rule-events.js';
import { accessesOf, checkRunAs } from './rule-access.js';
import { actionRefusals, byPerson, ruleRefusal, triggerRefusal } from './rule-safety.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { messageProblems, RULE_DEFAULTS, ruleBodySchema, type Action, type Condition, type ConditionGroup, type RuleBody, type Trigger } from './types.js';

export interface RuleRow {
  id: string; agency_id: string; name: string; description: string | null; object: string; category: string; enabled: boolean; version: number; body: RuleBody; seed_key: string | null;
  run_count: number; last_run_at: Date | null; last_status: string | null; created_at: Date; updated_at: Date;
  /** A newer version that waits for its time (`activate_at`) or for somebody who may turn it on. */
  /** Set on a run of the other branch, and kept in the log, so that a wait or a second try goes on there. */
  branch?: 'otherwise' | null;
  next_version?: number | null; activate_at?: Date | null; call_key_hash?: string | null; alerted_at?: Date | null; created_by?: string | null; updated_by?: string | null;
}

/** Starts that can stand beside each other in one rule. */
const CHANGES: Array<Trigger['type']> = ['record_created', 'record_updated', 'field_changed', 'stage_changed'];
const TIMED: Array<Trigger['type']> = ['date_reached', 'schedule', 'inactivity', 'comment_added'];
/** Looked up every minute instead of heard with a save. */
const isTimed = (rule: RuleRow) => TIMED.includes(rule.body.trigger.type) || (rule.body.trigger.type === 'platform_event' && !ruleEvent(rule.body.trigger.event)?.when);
const TIMED_SQL = `(body->'trigger'->>'type' = any($1::text[]) or body->'trigger'->>'event' = 'message_received')`;

// ---------- Rules as data ----------

const ruleCache = new Map<string, { rules: RuleRow[]; at: number }>();
export const forgetRules = (agencyId: string) => forget(() => ruleCache.delete(agencyId));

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
  const all = [...body.actions, ...(body.otherwise ?? [])];
  const missing = messageProblems([...all, ...all.flatMap((a) => (a as { onFail?: { actions?: Action[] } }).onFail?.actions ?? [])])[0]; if (missing) throw badRequest(missing);
  const start = triggerRefusal(object, trigger, Boolean(body.conditions?.conditions.length)); if (start) throw badRequest(start);
  // Several starts are all changes of one record: a date, a schedule, a button or a call is a rule of its own.
  if (body.more?.length && [trigger, ...body.more].some((t) => !CHANGES.includes(t.type))) throw badRequest('Only a new or changed record can be one of several starts. Make a rule of its own for the other start.');
  for (const t of body.more ?? []) {
    if (t.type === 'field_changed' && !fields.has(t.field)) throw badRequest(`The field this rule waits for no longer exists on ${def.plural.toLowerCase()}. Choose it again.`);
    if (t.type === 'stage_changed' && !def.stageField) throw badRequest(`${def.plural} do not have stages.`);
  }
  if (body.otherwise?.length && !body.conditions?.conditions.length) throw badRequest('“Otherwise” needs conditions: without them it never runs.');
  if (body.otherwise?.length && trigger.type === 'conditions_met') throw badRequest('A rule that starts when conditions become true has no “Otherwise”.');
  const no = actionRefusals(object, trigger, all)[0]; if (no) throw ruleRefusal(no);
  if (body.settings?.runAs?.type === 'person' && !byPerson(trigger)) throw badRequest('Nobody sets this rule off, so it cannot run with that person’s access. Choose another access.');
  if ([body.actions, body.otherwise ?? []].some((list) => list.filter((a) => a.type === 'wait').length > 5)) throw badRequest('A rule can wait at most five times.');
  return body;
}

export interface RuleInput { name: string; description?: string | null; object: string; category?: string; enabled?: boolean; body: unknown; seedKey?: string; /** What changed, in the person's words. */ note?: string | null; /** Turn this version on at a moment; the one in use stays until then. */ activateAt?: Date | null }
/** What only the rules of an agency can answer: that a rule it runs, an access and its templates exist. */
async function checkReferences(ctx: Ctx, id: string | null, object: string, body: RuleBody): Promise<void> {
  await checkRunAs(ctx.agency.id, body);
  for (const a of [...body.actions, ...(body.otherwise ?? [])]) if (a.type === 'run_rule') {
    if (a.ruleId === id) throw badRequest('A rule cannot run itself.');
    const [other] = await query<{ object: string; name: string }>(`select object, name from auto_rule where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, a.ruleId]);
    if (!other) throw badRequest('The rule this one runs no longer exists. Choose it again.'); if (other.object !== object) throw badRequest(`“${other.name}” is about another record type, so this rule cannot run it.`);
  }
}

export async function saveRule(ctx: Ctx, id: string | null, input: RuleInput, source: SetupSource = 'change'): Promise<RuleRow> {
  const body = checkRule(input.object, input.body); const wording = (await templateProblems(ctx.agency.id, input.object, [...body.actions, ...(body.otherwise ?? [])]))[0]; if (wording) throw badRequest(wording); await checkReferences(ctx, id, input.object, body);
  // A consent form that this way can never send is said now, not in the log of every run.
  for (const a of [...body.actions, ...(body.otherwise ?? [])]) if (a.type === 'request_signature') { const never = await (await import('../consents/send.js')).neverByRule(ctx.agency.id, a.templateId); if (never) throw badRequest(never); }
  const at = now(); const note = input.note?.trim() || null; const mayTurnOn = ctx.can('automation.activate');
  if (input.activateAt && input.activateAt <= at) throw badRequest('Choose a time in the future.');
  if ((input.activateAt || input.enabled) && !mayTurnOn) throw forbidden('Your role can build rules but not turn them on.');
  let rule: RuleRow; let before: Said | null = null;
  if (id) {
    const current = await getRule(ctx.agency.id, id);
    if (current.object !== input.object) throw badRequest('A rule stays on its record type. Create a new rule for another one.');
    before = await ruleStates(current);
    const changed = !sameState(current.body, body) || current.name !== input.name;
    const [last] = await query<{ version: number }>(`select max(version)::int as version from auto_rule_version where rule_id = $1`, [id]); const version = changed ? Math.max(last?.version ?? 0, current.version) + 1 : current.version;
    // A rule that is on keeps running as it is while the new version waits for its time, or for somebody who may turn it on.
    if (changed && (input.activateAt || (current.enabled && !mayTurnOn))) {
      await query(`insert into auto_rule_version (agency_id, rule_id, version, name, body, note, created_at, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.agency.id, id, version, input.name, JSON.stringify(body), note, at, ctx.user.id]);
      [rule] = await query<RuleRow>(`update auto_rule set next_version = $3, activate_at = $4, description = $5, updated_at = $6 where agency_id = $1 and id = $2 returning *`, [ctx.agency.id, id, version, input.activateAt ?? null, input.description ?? null, at]) as [RuleRow];
      await recordSetupChange(ctx, { kind: 'automation', item: id, label: current.name, before, after: { ...(await ruleStates({ ...rule, name: input.name, body })), On: `Version ${version} waits` }, note, source }); return rule;
    }
    [rule] = await query<RuleRow>(`update auto_rule set name = $3, description = $4, category = $5, enabled = $6, body = $7, version = $8, updated_at = $9, updated_by = $10, next_version = null, activate_at = $11 where agency_id = $1 and id = $2 returning *`, [ctx.agency.id, id, input.name, input.description ?? null, input.category ?? current.category, input.enabled ?? current.enabled, JSON.stringify(body), version, at, ctx.user.id, input.activateAt ?? null]) as [RuleRow];
    if (changed) await query(`insert into auto_rule_version (agency_id, rule_id, version, name, body, created_at, created_by, note) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`, [ctx.agency.id, id, version, input.name, JSON.stringify(body), at, ctx.user.id, note]);
  } else {
    [rule] = await query<RuleRow>(`insert into auto_rule (agency_id, name, description, object, category, enabled, body, seed_key, created_at, created_by, updated_at, updated_by, activate_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$9,$10,$11) returning *`, [ctx.agency.id, input.name, input.description ?? null, input.object, input.category ?? 'automation', input.activateAt ? false : input.enabled ?? false, JSON.stringify(body), input.seedKey ?? null, at, ctx.user.id, input.activateAt ?? null]) as [RuleRow];
    await query(`insert into auto_rule_version (agency_id, rule_id, version, name, body, created_at, created_by) values ($1,$2,1,$3,$4,$5,$6)`, [ctx.agency.id, rule.id, input.name, JSON.stringify(body), at, ctx.user.id]);
  }
  forgetRules(ctx.agency.id);
  await recordSetupChange(ctx, { kind: 'automation', item: rule.id, label: rule.name, before, after: await ruleStates(rule), note, source });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: rule.id, recordLabel: rule.name, summary: `${id ? 'Changed' : 'Created'} the automation rule ${rule.name}`, ip: ctx.ip });
  return rule;
}

/** A rule as its screen says it, for the setup history (PROG-029). */
async function ruleStates(rule: RuleRow): Promise<Said> {
  const told = { agencyId: rule.agency_id, object: rule.object };
  const steps = Object.fromEntries(await Promise.all(rule.body.actions.map(async (a, i) => [`Step ${i + 1}`, await actionWords(told, a)] as const)));
  for (const [i, a] of (rule.body.otherwise ?? []).entries()) steps[`Otherwise, step ${i + 1}`] = await actionWords(told, a);
  for (const [i, t] of (rule.body.more ?? []).entries()) steps[`Also starts ${i + 1}`] = await describeTrigger(rule.agency_id, t, rule.object);
  return { Name: rule.name, Description: rule.description ?? '', 'Record type': await typeName(rule.agency_id, rule.object), Starts: await describeTrigger(rule.agency_id, rule.body.trigger, rule.object), 'Only if': (await conditionWords(rule.agency_id, rule.object, rule.body.conditions)) || 'Always', ...steps, ...(await settingStates(rule)), On: rule.enabled ? 'Yes' : 'No' };
}

async function settingStates(rule: RuleRow): Promise<Said> {
  const s = rule.body.settings ?? {}; const as = s.runAs?.type === 'access' ? (await accessesOf(rule.agency_id)).find((a) => a.id === (s.runAs as { id: string }).id)?.name ?? 'An access that no longer exists' : s.runAs ? 'The person who sets it off' : 'Every record type and field';
  return { 'A record may enter': { every: 'Every time', once: 'Once', not_waiting: 'Again when no run waits' }[s.entry ?? RULE_DEFAULTS.entry], 'Runs with the access of': as, 'Tries of an outside call': String(s.tries ?? RULE_DEFAULTS.tries), 'Runs per hour': String(s.runsPerHour ?? RULE_DEFAULTS.runsPerHour), 'Messages per day': String(s.messagesPerDay ?? RULE_DEFAULTS.messagesPerDay) };
}

/** Runs of a rule that wait: for a time, for another try, or until the rule is on again. */
export const waitingRuns = async (ruleId: string): Promise<number> => (await query<{ n: number }>(`select count(*)::int as n from auto_run where rule_id = $1 and status in ('waiting', 'paused')`, [ruleId]))[0]!.n;
export type Waiting = 'finish' | 'cancel' | 'pause';
export async function cancelWaiting(ctx: Ctx, id: string): Promise<number> {
  const rule = await getRule(ctx.agency.id, id); const rows = await query(`update auto_run set status = 'cancelled', finished_at = $3, error = $4, resume_at = null where agency_id = $1 and rule_id = $2 and status in ('waiting', 'paused') returning id`, [ctx.agency.id, id, now(), `Canceled by ${ctx.user.name}.`]);
  if (rows.length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: id, recordLabel: rule.name, summary: `Canceled ${count(rows.length, 'waiting run')} of the automation rule ${rule.name}`, ip: ctx.ip }); return rows.length;
}

export async function switchRule(ctx: Ctx, id: string, enabled: boolean, waiting?: Waiting): Promise<RuleRow> {
  const rule = await getRule(ctx.agency.id, id); if (rule.enabled === enabled && !(enabled && rule.next_version)) return rule;
  if (!ctx.can('automation.activate')) throw forbidden('Your role can build rules but not turn them on or off.');
  if (enabled && rule.next_version) return activateNext(ctx, rule);
  if (enabled) { checkRule(rule.object, rule.body); await checkReferences(ctx, id, rule.object, rule.body); await query(`update auto_run set status = 'waiting' where rule_id = $1 and status = 'paused'`, [id]); }
  else {
    const n = await waitingRuns(id); if (n && !waiting) throw conflict(`${count(n, 'run')} of this rule ${n === 1 ? 'is' : 'are'} waiting. Choose what happens to ${n === 1 ? 'it' : 'them'}.`);
    if (waiting === 'cancel') await cancelWaiting(ctx, id); if (waiting === 'pause') await query(`update auto_run set status = 'paused' where rule_id = $1 and status = 'waiting'`, [id]);
  }
  await query(`update auto_rule set enabled = $3, activate_at = null, updated_at = $4, updated_by = $5 where agency_id = $1 and id = $2`, [ctx.agency.id, id, enabled, now(), ctx.user.id]);
  forgetRules(ctx.agency.id);
  await recordSetupChange(ctx, { kind: 'automation', item: id, label: rule.name, before: { On: rule.enabled ? 'Yes' : 'No' }, after: { On: enabled ? 'Yes' : 'No' } });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: id, recordLabel: rule.name, summary: `Turned ${enabled ? 'on' : 'off'} the automation rule ${rule.name}`, ip: ctx.ip });
  return { ...rule, enabled };
}

/** Puts the waiting version in use. Runs that wait finish on the version they started with. */
async function activateNext(ctx: Ctx, rule: RuleRow): Promise<RuleRow> {
  const [next] = await query<{ version: number; name: string; body: RuleBody; created_by: string | null }>(`select version, name, body, created_by from auto_rule_version where rule_id = $1 and version = $2`, [rule.id, rule.next_version]); if (!next) throw notFound('Version');
  const body = checkRule(rule.object, next.body); await checkReferences(ctx, rule.id, rule.object, body); const before = await ruleStates(rule);
  const [now_] = await query<RuleRow>(`update auto_rule set name = $3, body = $4, version = $5, enabled = true, next_version = null, activate_at = null, updated_at = $6, updated_by = $7 where agency_id = $1 and id = $2 and next_version = $5 returning *`, [rule.agency_id, rule.id, next.name, JSON.stringify(body), next.version, now(), isSystem(ctx) ? next.created_by : ctx.user.id]);
  if (!now_) return getRule(rule.agency_id, rule.id); await query(`update auto_run set status = 'waiting' where rule_id = $1 and status = 'paused'`, [rule.id]); forgetRules(rule.agency_id);
  await recordSetupChange(ctx, { kind: 'automation', item: rule.id, label: now_.name, before, after: await ruleStates(now_) });
  await audit({ agencyId: rule.agency_id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: rule.id, recordLabel: now_.name, summary: `Version ${next.version} of the automation rule ${now_.name} is in use`, ip: ctx.ip }); return now_;
}
/** Takes the waiting version back; the rule stays as it is. The version stays in the list. */
export async function dropNext(ctx: Ctx, id: string): Promise<RuleRow> { await getRule(ctx.agency.id, id); await query(`update auto_rule set next_version = null, activate_at = null where agency_id = $1 and id = $2`, [ctx.agency.id, id]); return getRule(ctx.agency.id, id); }
/** Turns a rule on at a moment, with the version that waits or the one it has. */
export async function activateAt(ctx: Ctx, id: string, at: Date): Promise<RuleRow> {
  const rule = await getRule(ctx.agency.id, id); if (rule.enabled && !rule.next_version) throw conflict('This rule is on already.'); if (at <= now()) throw badRequest('Choose a time in the future.');
  await query(`update auto_rule set activate_at = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, id, at]); return getRule(ctx.agency.id, id);
}
async function activateDue(agencyId?: string): Promise<void> {
  for (const rule of await query<RuleRow>(`select * from auto_rule where activate_at <= $1 and deleted_at is null ${agencyId ? 'and agency_id = $2' : ''} order by activate_at limit 100`, agencyId ? [now(), agencyId] : [now()])) await inAgency(rule.agency_id, async () => {
    const agency = await loadAgency(rule.agency_id); if (!agency) return;
    try { await switchRule(systemCtxFor(agency), rule.id, true); } catch (error) { await query(`update auto_rule set activate_at = null where id = $1`, [rule.id]); await alertOwner(rule, `It could not be turned on at the time you chose. ${error instanceof Error ? error.message : ''}`, true); }
  });
}

/** Tells whoever answers for the rule that something needs them, in the app and the way they chose. Once a day, unless it is about a step they planned. */
/** Who looks after a rule: the person it names, else who changed or made it, else the people who may turn rules on. */
async function ownersOf(rule: RuleRow): Promise<string[]> {
  const active = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [rule.agency_id])).map((m) => m.user_id));
  const owner = [rule.body.settings?.alertUserId, rule.updated_by, rule.created_by].find((u) => u && active.has(u));
  return owner ? [owner] : (await query<{ user_id: string }>(`select m.user_id from staff_account m where m.agency_id = $1 and m.status = 'active' and 'automation.activate' = any(held_permissions(m.agency_id, m.user_id)) limit 5`, [rule.agency_id])).map((m) => m.user_id);
}
/** One task for the rule, not one for each record it ran on: while it is open, a further run adds nothing. No member is named in it. */
async function askOwner(rule: RuleRow, why: string): Promise<void> {
  const [owner] = await ownersOf(rule); if (!owner) return; const agency = await loadAgency(rule.agency_id); if (!agency) return; const ctx = systemCtxFor(agency);
  // The reason of one run can name a member; the task names none and leads to the runs, where each reason stands for who may read it.
  const cut = why.indexOf(' was not sent:'); const said = `${cut > 0 ? `${why.slice(0, cut)} was not sent` : 'A step was skipped'} for at least one record. The reason stands with each run of the rule.`;
  const { createTask } = await import('../clinical/common.js'); const { agencyToday } = await import('../../lib/agency-date.js');
  await createTask(ctx, { subject: `Repair the automation rule “${rule.name}”`.slice(0, 250), assignee_id: owner, due_date: agencyToday(ctx), source: 'Automation', source_key: `auto_rule:${rule.id}:skipped`, lines: [['Skipped', said], { open: 'Open the rule', to: `/setup/automation/${rule.id}?tab=runs` }] });
}

export async function alertOwner(rule: RuleRow, why: string, always = false): Promise<void> {
  const [mine] = await query<{ id: string }>(`update auto_rule set alerted_at = $2 where id = $1 and ($3 or alerted_at is null or alerted_at < $2::timestamptz - interval '1 day') returning id`, [rule.id, now(), always]); if (!mine) return;
  const to = await ownersOf(rule);
  for (const user of to) await notify(rule.agency_id, user, { event: 'automation.failed', kind: 'automation', title: `The automation rule “${rule.name}” needs you`, body: why, link: `/setup/automation/${rule.id}?tab=runs` });
}

export async function deleteRule(ctx: Ctx, id: string): Promise<void> {
  const rule = await getRule(ctx.agency.id, id); const n = await waitingRuns(id);
  if (rule.enabled && !ctx.can('automation.activate')) throw forbidden('This rule is on. Your role can delete only rules that are off.');
  if (n) throw conflict(`${count(n, 'run')} of this rule ${n === 1 ? 'waits' : 'wait'}. Let ${n === 1 ? 'it' : 'them'} finish or cancel ${n === 1 ? 'it' : 'them'} first.`);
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

interface RunInput { triggerType: string; event?: TriggerEvent; dryRun?: boolean; dedupeKey?: string | null; triggeredBy?: string | null; skipConditions?: boolean; attempt?: number; rerunOf?: string; startIndex?: number; skip?: number[]; earlier?: ActionResult[]; /** The time comes again: a limit then leaves nothing in the log. */ comesBack?: boolean }

/** The log keeps which fields a rule set, never what it wrote or sent (CUST-128). A test shows them on the screen only. */
const forLog = (results: ActionResult[]): ActionResult[] => results.map((r) => { if (!r.data) return r; const { values, payload: _payload, note: _note, ...data } = r.data; return { ...r, data: { ...data, ...(values && typeof values === 'object' ? { fields: Object.keys(values) } : {}) } }; });

async function logRun(rule: RuleRow, recordId: string | null, input: RunInput, status: string, results: ActionResult[], extra: { error?: string; resumeAt?: Date | null; nextIndex?: number; chain?: ChainLink[]; attempt?: number } = {}): Promise<string | null> {
  const at = now();
  const rows = await query<{ id: string }>(
    `insert into auto_run (agency_id, rule_id, rule_version, object, record_id, trigger_type, status, dry_run, started_at, finished_at, steps, error, resume_at, next_index, chain, dedupe_key, triggered_by, attempt, rerun_of, skip_done, branch)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) on conflict (rule_id, dedupe_key) where dedupe_key is not null do nothing returning id`,
    [rule.agency_id, rule.id, rule.version, rule.object, recordId, input.triggerType, status, Boolean(input.dryRun), at, status === 'waiting' || status === 'running' ? null : at, JSON.stringify(forLog(results)), extra.error ?? null,
      extra.resumeAt ?? null, extra.nextIndex ?? 0, JSON.stringify(extra.chain ?? []), input.dedupeKey ?? null, input.triggeredBy ?? null, extra.attempt ?? 1, input.rerunOf ?? null, input.skip ?? [], rule.branch ?? null],
  );
  if (!input.dryRun && rows[0]) await query(`update auto_rule set run_count = run_count + 1, last_run_at = $2, last_status = $3 where id = $1`, [rule.id, at, status]);
  return rows[0]?.id ?? null;
}

const statusOf = (results: ActionResult[]) => (results.some((r) => r.status === 'failed') ? (results.some((r) => r.status === 'done') ? 'partial' : 'failed') : results.length > 0 && results.every((r) => r.status === 'skipped') ? 'no_action' : 'success');

/** The rule as its other branch: the actions for a record that does not meet the conditions. */
const asOtherwise = (rule: RuleRow): RuleRow => ({ ...rule, branch: 'otherwise', body: { ...rule.body, conditions: undefined, actions: rule.body.otherwise ?? [], otherwise: undefined } });

/** Runs one rule on one record: conditions, then actions in order. Returns what happened; also written to the run log. */
export async function runRule(rule: RuleRow, record: Record<string, unknown>, input: RunInput): Promise<RunOutcome> {
  const agency = await loadAgency(rule.agency_id);
  if (!agency) throw notFound('Agency');
  const ctx = systemCtxFor(agency); if (!input.dedupeKey && rule.body.settings?.entry === 'once' && !input.dryRun && !input.rerunOf) input = { ...input, dedupeKey: `once:${String(record.id)}` };
  const recordId = String(record.id);
  const options = evalOptions(ctx, input.triggeredBy);
  const { scope, relatedObjects } = await recordScope(ctx, rule.object, record, rule.body, input.event);
  const conditions = explain(rule.body.conditions, scope, options);
  const conditionsMet = input.skipConditions || evaluate(rule.body.conditions, scope, options);
  if (!conditionsMet && rule.body.otherwise?.length) {
    // The other branch is a run like any other: the same loop checks, log and history.
    return runRule(asOtherwise(rule), record, input);
  }
  if (!conditionsMet) {
    // A record that does not match is not logged for ordinary saves (it would bury the log); test runs show why.
    return { runId: null, status: 'conditions_not_met', conditionsMet: false, conditions, results: [] };
  }
  const chain = chains.getStore()?.chain ?? [];
  if (!input.dryRun && !input.rerunOf) {
    const entry = rule.body.settings?.entry;
    if (entry === 'once' || entry === 'not_waiting') {
      const [had] = await query(`select 1 from auto_run where rule_id = $1 and record_id = $2 and not dry_run and ${entry === 'once' ? `status not in ('skipped', 'stopped_loop', 'stopped_limit')` : `status in ('waiting', 'paused', 'running')`} limit 1`, [rule.id, recordId]);
      if (had) return { runId: null, status: 'already_entered', conditionsMet: true, conditions, results: [] };
    }
  }
  if (!input.dryRun) {
    const most = rule.body.settings?.runsPerHour ?? RULE_DEFAULTS.runsPerHour; const [hour] = await query<{ n: number }>(`select count(*)::int as n from auto_run where rule_id = $1 and not dry_run and record_id is not null and status not in ('skipped', 'stopped_loop', 'stopped_limit') and started_at > $2::timestamptz - interval '1 hour'`, [rule.id, now()]);
    if (hour!.n >= most) {
      const error = `This rule ran ${count(most, 'time')} in an hour, which is its limit, so it was stopped.`; await alertOwner(rule, error);
      const runId = input.comesBack ? null : await logRun(rule, recordId, { ...input, dedupeKey: null }, 'stopped_limit', [], { error, chain }); return { runId, status: 'stopped_limit', conditionsMet: true, conditions, results: [], error };
    }
    const check = loopCheck(chain, rule.id, recordId);
    const reason = !check.allowed ? check.reason : tooFast(rule.id, recordId) ? `This rule ran more than ${RATE_LIMIT} times in a minute on the same record, so it was stopped.` : null;
    if (reason) {
      const runId = await logRun(rule, recordId, { ...input, dedupeKey: null }, 'stopped_loop', [], { error: reason, chain }); if (!check.allowed ? chain.length >= 2 : true) await alertOwner(rule, reason);
      return { runId, status: 'stopped_loop', conditionsMet: true, conditions, results: [], error: reason };
    }
    if (input.dedupeKey) {
      // Claiming the key first means two schedulers, or two ticks, never run the same thing twice.
      const claimed = await logRun(rule, recordId, input, 'running', [], { chain });
      if (!claimed) return { runId: null, status: 'already_ran', conditionsMet: true, conditions, results: [] };
      return finishRun(rule, claimed, record, ctx, scope, relatedObjects, options, input, [...chain, { ruleId: rule.id, recordId }], 0, []);
    }
  }
  return finishRun(rule, null, record, ctx, scope, relatedObjects, options, input, [...chain, { ruleId: rule.id, recordId }], input.startIndex ?? 0, input.earlier ?? []);
}

async function finishRun(rule: RuleRow, runId: string | null, record: Record<string, unknown>, ctx: Ctx, scope: Scope, relatedObjects: ActionEnv['relatedObjects'], options: EvalOptions, input: RunInput, chain: ChainLink[], startIndex: number, earlier: ActionResult[]): Promise<RunOutcome> {
  const setup = await agencySetup(rule.agency_id); const own = await envOf(rule, ctx, input);
  const env: ActionEnv = {
    ...own, object: rule.object, record: { ...record }, scope, options, calendar: setup.calendar, timezone: ctx.agency.timezone, dryRun: input.dryRun, triggeringUserId: input.triggeredBy ?? null, relatedObjects,
    source: { kind: 'automation', key: `rule:${rule.id}`, label: `Automation rule “${rule.name}”` },
  };
  scope.record = env.record;
  let results = earlier;
  let status: string;
  let error: string | undefined;
  let waiting: { resumeAt: Date; nextIndex: number; attempt?: number } | undefined;
  try {
    if (own.problem) throw new Error(own.problem);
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
    await query(`update auto_run set status = $2, finished_at = $3, steps = $4, error = $5, resume_at = $6, next_index = $7, chain = $8, attempt = $9 where id = $1`, [runId, status, waiting ? null : now(), JSON.stringify(forLog(results)), error ?? null, waiting?.resumeAt ?? null, waiting?.nextIndex ?? 0, JSON.stringify(chain), waiting?.attempt ?? 1]);
    await query(`update auto_rule set last_run_at = $2, last_status = $3 where id = $1`, [rule.id, now(), status]);
  } else runId = await logRun(rule, String(record.id), input, status, results, { error, resumeAt: waiting?.resumeAt, nextIndex: waiting?.nextIndex, chain, attempt: waiting?.attempt });
  // What was skipped because it could not be done (a consent form that was not sent) is one piece of work for whoever looks after the rule, however many members it ran for.
  if (!input.dryRun) { const told = results.find((r) => r.status === 'skipped' && r.tell); if (told) await askOwner(rule, told.detail).catch((e: unknown) => console.error('The task for the owner of a rule could not be made', e)); }
  if (!input.dryRun && (status === 'failed' || status === 'partial')) { const bad = results.find((r) => r.status === 'failed'); await alertOwner(rule, bad ? `Action ${bad.index + 1}: ${bad.detail}` : error ?? 'A run failed.'); }
  return { runId, status, conditionsMet: true, conditions, results, error };
}

/** Whose access the actions use, how often an outside call is tried and how many messages are left today. */
async function envOf(rule: RuleRow, system: Ctx, input: RunInput): Promise<Pick<ActionEnv, 'ctx' | 'access' | 'tries' | 'attempt' | 'messagesLeft' | 'skip' | 'gone'> & { problem?: string }> {
  const s = rule.body.settings ?? {}; const messages = JSON.stringify(rule.body.actions).includes('"queue_message"');
  const [sent] = messages ? await query<{ n: number }>(`select count(*)::int as n from auto_run r, jsonb_array_elements(r.steps) s where r.rule_id = $1 and not r.dry_run and r.started_at > $2::timestamptz - interval '1 day' and s->>'type' = 'queue_message' and s->'data'->>'sent' = 'true'`, [rule.id, now()]) : [];
  const base = { ctx: system, tries: s.tries ?? RULE_DEFAULTS.tries, attempt: input.attempt, skip: input.skip?.length ? new Set(input.skip) : undefined, gone: input.event?.type === 'deleted', ...(messages ? { messagesLeft: (s.messagesPerDay ?? RULE_DEFAULTS.messagesPerDay) - (sent?.n ?? 0) } : {}) };
  if (!s.runAs) return base;
  if (s.runAs.type === 'access') { const id = s.runAs.id; const access = (await accessesOf(rule.agency_id)).find((a) => a.id === id); return access ? { ...base, access } : { ...base, problem: 'The access this rule runs with no longer exists. Choose it again.' }; }
  const { ctxForUser } = await import('../reports/store.js'); const person = input.triggeredBy ? await ctxForUser(rule.agency_id, input.triggeredBy) : null;
  return person ? { ...base, ctx: person, access: 'person' } : { ...base, problem: 'This rule runs with the access of the person who sets it off, and nobody did.' };
}

/** One rule runs another on the same record (CUST-109). */
export async function runRuleOn(agencyId: string, ruleId: string, object: string, recordId: string, by: string | null, dryRun: boolean): Promise<{ ok: boolean; failed?: boolean; detail: string }> {
  const [rule] = await query<RuleRow>(`select * from auto_rule where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, ruleId]); if (!rule || rule.object !== object) return { ok: false, failed: true, detail: 'The rule this runs no longer exists. Choose it again.' };
  if (!rule.enabled) return { ok: false, detail: `The rule “${rule.name}” is off.` }; if (dryRun) return { ok: true, detail: `Would run the rule “${rule.name}”.` };
  const agency = await loadAgency(agencyId); const record = agency && (await getRecord(systemCtxFor(agency), object, recordId, { system: true }).catch(ifMissing(null))); if (!record) return { ok: false, detail: 'The record no longer exists.' };
  const out = await runRule(rule, record, { triggerType: 'rule', triggeredBy: by });
  const why: Record<string, string> = { conditions_not_met: 'its conditions were not met', already_entered: 'the record went through it before', stopped_limit: 'it reached its limit', stopped_loop: 'it already ran on this record' };
  return why[out.status] ? { ok: false, detail: `The rule “${rule.name}” did not run: ${why[out.status]}.` } : out.status === 'failed' ? { ok: false, failed: true, detail: `The rule “${rule.name}” failed.` } : { ok: true, detail: `Ran the rule “${rule.name}”.` };
}

/** Somebody pressed the rule's button on a record. They need the right to change that record; what the rule then does follows its own access. */
export async function pressRule(ctx: Ctx, ruleId: string, recordId: string): Promise<RunOutcome> {
  const rule = await getRule(ctx.agency.id, ruleId); if (!rule.enabled || rule.body.trigger.type !== 'button') throw notFound('Button'); if (!ctx.can(`${rule.object}.edit`)) throw forbidden(); await getRecord(ctx, rule.object, recordId);
  const record = await getRecord(systemCtxFor(ctx.agency), rule.object, recordId, { system: true }); const out = await runRule(rule, record, { triggerType: 'button', triggeredBy: ctx.user.id });
  if (out.status === 'conditions_not_met') throw badRequest('This record does not meet the conditions of the rule.'); if (out.status === 'already_entered') throw badRequest('This record went through the rule before.');
  if (['stopped_limit', 'stopped_loop'].includes(out.status)) throw badRequest(out.error ?? 'The rule was stopped.'); return out;
}

/** An outside system asks for the rule: the address names it, the key proves it, the call names the record by its ID or number. */
export async function callRule(rule: RuleRow, named: string): Promise<void> {
  const agency = await loadAgency(rule.agency_id); if (!agency || agency.status !== 'active') return; const ctx = systemCtxFor(agency); let id = /^[0-9a-f-]{36}$/i.test(named) ? named : null;
  if (!id && named && getObject(rule.object)?.fields.some((f) => f.key === 'number')) { const found = await listRecords(ctx, rule.object, { filters: [{ field: 'number', op: 'eq', value: named }], pageSize: 1, system: true }); id = found.records[0] ? String(found.records[0].id) : null; }
  const record = id ? await getRecord(ctx, rule.object, id, { system: true }).catch(ifMissing(null)) : null;
  if (!record) { await logRun(rule, null, { triggerType: 'incoming_call' }, 'failed', [], { error: 'The call named no record of this type.' }); await alertOwner(rule, 'A call from outside named no record of this type.'); return; }
  await runRule(rule, record, { triggerType: 'incoming_call' });
}

/** Runs a failed run again from the action that failed (CUST-117). Uses the rule as it is now when it still has the same actions, so that a corrected rule helps. */
export async function rerun(ctx: Ctx, runId: string): Promise<RunOutcome> {
  const [run] = await query<{ id: string; rule_id: string; rule_version: number; record_id: string | null; status: string; steps: ActionResult[]; triggered_by: string | null; dry_run: boolean; skip_done: number[]; branch: string | null }>(`select * from auto_run where agency_id = $1 and id = $2`, [ctx.agency.id, runId]); if (!run) throw notFound('Run');
  if (run.dry_run || !run.record_id || !['failed', 'partial', 'stopped_limit', 'stopped_loop'].includes(run.status)) throw badRequest('Only a run that failed or was stopped can be run again.');
  if ((await query(`select 1 from auto_run where rerun_of = $1`, [runId])).length) throw conflict('This run was already run again.');
  const rule = await getRule(ctx.agency.id, run.rule_id); if (!rule.enabled) throw badRequest('Turn the rule on first.');
  const [old] = await query<{ body: RuleBody }>(`select body from auto_rule_version where rule_id = $1 and version = $2`, [rule.id, run.rule_version]); const other = run.branch === 'otherwise'; const kinds = (b?: RuleBody) => (other ? b?.otherwise : b?.actions)?.map((a) => a.type).join();
  const use = !old || kinds(old.body) === kinds(rule.body) ? rule : { ...rule, body: old.body, version: run.rule_version };
  const record = await getRecord(systemCtxFor(ctx.agency), rule.object, run.record_id, { system: true }).catch(ifMissing(null)); if (!record) throw badRequest('The record no longer exists.');
  const done = [...new Set([...(run.skip_done ?? []), ...run.steps.filter((s) => !s.after && ['done', 'skipped'].includes(s.status)).map((s) => s.index)])];
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: rule.id, recordLabel: rule.name, summary: `Ran a failed run of the automation rule ${rule.name} again`, ip: ctx.ip });
  // A run that stopped before its first action decides the branch anew.
  return runRule(other && run.steps.length ? asOtherwise(use) : use, record, { triggerType: 'rerun', triggeredBy: run.triggered_by, rerunOf: run.id, skipConditions: run.steps.length > 0, skip: done });
}

/** The records that would enter the rule now (CUST-113): those that meet its conditions, and for a rule that waits for a date or for silence only those whose time has come. */
export async function wouldEnter(ctx: Ctx, object: string, raw: unknown, ruleId?: string): Promise<{ total: number; more: boolean; records: Array<{ id: string; name: string }>; hidden: number; moment: 'next_check' | 'event' }> {
  const body = checkRule(object, raw); const system = systemCtxFor(ctx.agency); const options = evalOptions(system, null); const narrowed = asFilters(body.conditions, object); const trigger = body.trigger; const setup = await agencySetup(ctx.agency.id); const today = dateInZone(now(), ctx.agency.timezone);
  const extra: Filter[] = trigger.type === 'inactivity' ? [{ field: 'updated_at', op: 'lte', value: addCalendarDays(today, -trigger.days) }] : trigger.type === 'date_reached' ? [{ field: trigger.field, op: 'is_not_empty' }] : [];
  const and = narrowed?.match === 'and' || !narrowed; const list = await listRecords(system, object, { filters: and ? [...(narrowed?.filters ?? []), ...extra] : narrowed.filters, match: and ? 'and' : 'or', pageSize: 1000, system: true }); const ids: string[] = [];
  const entered = new Set(ruleId && body.settings?.entry === 'once' ? (await query<{ record_id: string }>(`select distinct record_id from auto_run where agency_id = $1 and rule_id = $2 and record_id is not null and not dry_run`, [ctx.agency.id, ruleId])).map((r) => r.record_id) : []);
  for (const record of list.records) {
    if (entered.has(String(record.id))) continue;
    if (trigger.type === 'date_reached') { const v = record[trigger.field]; const due = triggerInstant(v, trigger.offset, setup.calendar, ctx.agency.timezone); if (!due) continue; const day = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v); const old = addCalendarDays(today, -LOOKBACK_DAYS); if (day ? due.toISOString().slice(0, 10) > today || due.toISOString().slice(0, 10) < old : due > now() || due.getTime() < now().getTime() - LOOKBACK_DAYS * 86400_000) continue; }
    if (trigger.type === 'inactivity' && new Date(String(record.updated_at)).getTime() > now().getTime() - trigger.days * 86400_000) continue;
    const { scope } = await recordScope(system, object, record, body.conditions); if (evaluate(body.conditions, scope, options)) ids.push(String(record.id));
  }
  // Names only of records this person may open; the others are counted.
  const names = await visibleNames(ctx, object, ids.slice(0, 200)); const records = ids.slice(0, 200).filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! }));
  return { total: ids.length, more: list.total > list.records.length, records: records.slice(0, 50), hidden: Math.min(ids.length, 200) - records.length, moment: ['date_reached', 'schedule', 'inactivity'].includes(trigger.type) ? 'next_check' : 'event' };
}

/** Called for every saved record: runs the enabled rules whose trigger matches. */
export async function handleAutomationEvent(event: { type: 'created' | 'updated' | 'deleted' | 'restored'; ctx: Ctx; object: string; record: Record<string, unknown>; previous: Record<string, unknown> | null; changes: Record<string, { from: unknown; to: unknown }> }): Promise<void> {
  if (event.type === 'restored') return;
  const rules = (await enabledRules(event.ctx.agency.id)).filter((r) => r.object === event.object && !isTimed(r));
  if (!rules.length) return;
  const stageField = getObject(event.object)?.stageField;
  const trigger: TriggerEvent = { type: event.type, record: event.record, previous: event.previous, changes: event.changes };
  // Assignment rules run in their order, and the first one that assigns a new record ends it (precedent: Salesforce lead assignment rules).
  let assigned = false;
  for (const rule of rules) {
    const start = rule.body.trigger; if (start.type === 'platform_event' ? !eventFits(start.event, event.object, start.form, trigger) : ![start, ...(rule.body.more ?? [])].some((t) => matchesTrigger(t, trigger, stageField))) continue;
    // "When conditions become true": a record that met them before this save does not enter again.
    if (start.type === 'conditions_met' && event.type === 'updated' && event.previous) { const { scope } = await recordScope(systemCtxFor(event.ctx.agency), event.object, event.previous, rule.body.conditions); if (evaluate(rule.body.conditions, scope, evalOptions(event.ctx))) continue; }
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
export async function testRule(ctx: Ctx, object: string, body: RuleBody, recordId: string, rule?: RuleRow): Promise<RunOutcome & { triggerNote: string; unseen: string[] }> {
  const system = systemCtxFor(ctx.agency);
  // The person testing must be allowed to see the record themselves, and the test reads what they may read: a hidden field or a closed record tells nothing here either (CUST-005).
  const record = await getRecord(ctx, object, recordId); const whole = await getRecord(system, object, recordId, { system: true }); const used = JSON.stringify(body); const def = getObject(object);
  const unseen = (def?.fields ?? []).filter((f) => new RegExp(`[".]${f.key}\\b`).test(used) && JSON.stringify(whole[f.key] ?? null) !== JSON.stringify(record[f.key] ?? null)).map((f) => f.label);
  const stand: RuleRow = rule ? { ...rule, body } : { id: '00000000-0000-0000-0000-000000000000', agency_id: ctx.agency.id, name: 'Unsaved rule', description: null, object, category: 'automation', enabled: false, version: 0, body, seed_key: null, run_count: 0, last_run_at: null, last_status: null, created_at: now(), updated_at: now() };
  const options = evalOptions(system, ctx.user.id);
  const { scope, relatedObjects } = await recordScope(system, object, record, body, undefined, ctx);
  for (const f of def?.fields ?? []) if (f.type === 'lookup' && f.key.endsWith('_id') && whole[f.key] && f.key.slice(0, -3) in scope.related! && !scope.related![f.key.slice(0, -3)]) unseen.push(f.label);
  const conditions = explain(body.conditions, scope, options);
  const conditionsMet = evaluate(body.conditions, scope, options);
  const triggerNote = (await Promise.all([body.trigger, ...(body.more ?? [])].map((t) => describeTrigger(ctx.agency.id, t, object)))).join(', or ');
  if (!conditionsMet && !body.otherwise?.length) return { runId: null, status: 'conditions_not_met', conditionsMet, conditions, results: [], triggerNote, unseen: [...new Set(unseen)] };
  const setup = await agencySetup(ctx.agency.id);
  const use = conditionsMet ? stand : asOtherwise(stand); const own = await envOf(use, system, { triggerType: 'test', triggeredBy: ctx.user.id });
  const env: ActionEnv = { ...own, object, record: { ...record }, scope, options, calendar: setup.calendar, timezone: ctx.agency.timezone, dryRun: true, triggeringUserId: ctx.user.id, relatedObjects, source: { kind: 'automation', key: `rule:${stand.id}`, label: `Automation rule “${stand.name}”` } };
  const outcome = await executeActions(use.body.actions, env);
  const runId = rule ? await logRun(stand, recordId, { triggerType: 'test', dryRun: true, triggeredBy: ctx.user.id }, 'dry_run', outcome.results) : null;
  return { runId, status: 'dry_run', conditionsMet, conditions, results: outcome.results, triggerNote, unseen: [...new Set(unseen)] };
}

export async function describeTrigger(agencyId: string, trigger: Trigger, object: string): Promise<string> {
  const def = getObject(object); const one = (await typeName(agencyId, object)).toLowerCase();
  const field = (key: string) => fieldName(agencyId, object, key); const value = (key: string, v: unknown) => valueName(agencyId, object, key, v);
  switch (trigger.type) {
    case 'record_created': return `When ${an(one)} is created`;
    case 'record_updated': return `When ${an(one)} is changed`;
    case 'field_changed': return `When “${await field(trigger.field)}” changes${trigger.from !== undefined ? ` from ${await value(trigger.field, trigger.from)}` : ''}${trigger.to !== undefined ? ` to ${await value(trigger.field, trigger.to)}` : ''}`;
    case 'stage_changed': { const key = def?.stageField; if (!key) return 'When the stage changes'; return `When “${await field(key)}” changes${trigger.from ? ` from ${await value(key, trigger.from)}` : ''}${trigger.to ? ` to ${await value(key, trigger.to)}` : ''}`; }
    case 'date_reached': return trigger.offset && trigger.offset.amount ? `${lengthWords(trigger.offset.amount, trigger.offset.unit)} ${trigger.offset.direction} “${await field(trigger.field)}”` : `On the date in “${await field(trigger.field)}”`;
    case 'schedule': return trigger.frequency === 'daily' ? `Every day at ${clockWords(trigger.time)}` : `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][trigger.weekday ?? 1]} at ${clockWords(trigger.time)}`;
    case 'inactivity': return `When ${an(one)} has not changed for ${count(trigger.days, 'day')}`;
    case 'record_deleted': return `When ${an(one)} is deleted`;
    case 'conditions_met': return `When ${an(one)} starts to meet the conditions`;
    case 'platform_event': { const form = trigger.form ? (await signableForms(agencyId)).find((f) => f.key === trigger.form)?.name ?? 'a form that no longer exists' : null; return `${ruleEvent(trigger.event)?.label ?? 'Something that no longer exists'}${form ? `: “${form}”` : ''}`; }
    case 'comment_added': return 'When somebody comments on a task';
    case 'button': return `When somebody presses “${trigger.label}”`;
    case 'incoming_call': return `When another system calls about ${an(one)}`;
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
  await activateDue(agencyId); result.resumed = await resumeWaiting(agencyId);
  const rules = await query<RuleRow>(`select * from auto_rule where enabled and deleted_at is null and ${moduleOn('agency_id', 'workflow')} and ${TIMED_SQL} ${agencyId ? 'and agency_id = $2' : ''} order by agency_id, position, created_at`, agencyId ? [TIMED, agencyId] : [TIMED]);
  for (const rule of rules) await inAgency(rule.agency_id, async () => {
    const trigger = rule.body.trigger;
    const def = getObject(rule.object);
    const agency = await loadAgency(rule.agency_id);
    if (!def || !agency || agency.status === 'suspended') return;
    // Date and inactivity rules are looked at every five minutes; schedules every minute (their own check is cheap).
    if (trigger.type === 'date_reached' || trigger.type === 'inactivity') {
      const last = lastTimedCheck.get(rule.id) ?? 0;
      if (Date.now() - last < 5 * 60_000) return;
      lastTimedCheck.set(rule.id, Date.now());
    }
    const ctx = systemCtxFor(agency);
    const setup = await agencySetup(rule.agency_id);
    const today = dateInZone(now(), agency.timezone);
    try {
      if (trigger.type === 'comment_added' || trigger.type === 'platform_event') {
        // Since the rule was last changed at most, so that a new rule does not go through everything that was ever written.
        const since = new Date(Math.max(now().getTime() - 86400_000, new Date(rule.updated_at).getTime())); const found = trigger.type === 'comment_added' ? await freshComments(rule.agency_id, since, SYSTEM_USER_ID) : await freshMessages(rule.agency_id, since);
        const known = new Set((await query<{ dedupe_key: string }>(`select dedupe_key from auto_run where rule_id = $1 and dedupe_key = any($2::text[])`, [rule.id, found.map((f) => f.key)])).map((r) => r.dedupe_key));
        for (const f of found) {
          if (known.has(f.key)) continue; const record = await getRecord(ctx, rule.object, f.id, { system: true }).catch(ifMissing(null)); if (!record) continue;
          const outcome = await runRule(rule, record, { triggerType: trigger.type, dedupeKey: f.key, triggeredBy: f.by, comesBack: true }); if (outcome.status === 'conditions_not_met') await logRun(rule, f.id, { triggerType: trigger.type, dedupeKey: f.key }, 'skipped', []);
        }
      } else if (trigger.type === 'date_reached') {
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
          const outcome = await runRule(rule, record, { triggerType: 'date_reached', dedupeKey: keyOf(record), comesBack: true });
          if (outcome.runId) result.dateRuns += 1;
        }
      } else if (trigger.type === 'inactivity') {
        const cutoff = addCalendarDays(today, -trigger.days);
        const keyOf = (record: Record<string, unknown>) => `${String(record.id)}:${record.updated_at instanceof Date ? record.updated_at.toISOString().slice(0, 19) : String(record.updated_at)}`;
        for (const record of await freshCandidates(ctx, rule, [{ field: 'updated_at', op: 'lte', value: cutoff }], 'updated_at', keyOf)) {
          const outcome = await runRule(rule, record, { triggerType: 'inactivity', dedupeKey: keyOf(record), comesBack: true });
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
        await query(`update auto_run set status = 'success', finished_at = $2, steps = $3 where id = $1`, [marker, now(), JSON.stringify([{ index: 0, type: 'schedule', status: 'done', detail: `Checked ${list.records.length} of ${list.total} records and ran on ${ran}.${list.total > list.records.length ? ' Only the first 1,000 were looked at; narrow the conditions.' : ''}` }])]);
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
    const [run] = await query<{ id: string; rule_id: string; rule_version: number; record_id: string | null; next_index: number; steps: ActionResult[]; chain: ChainLink[]; triggered_by: string | null; agency_id: string; attempt: number; skip_done: number[]; branch: string | null }>(`update auto_run set status = 'running', resume_at = null where id = $1 and status = 'waiting' returning *`, [id]);
    if (!run || !run.record_id) continue;
    try {
      const [rule] = await query<RuleRow>(`select * from auto_rule where id = $1 and deleted_at is null`, [run.rule_id]);
      const [version] = await query<{ body: RuleBody; name: string }>(`select body, name from auto_rule_version where rule_id = $1 and version = $2`, [run.rule_id, run.rule_version]);
      const agency = await loadAgency(run.agency_id);
      // Turning a rule off asks what happens to its waiting runs, so one that is still waiting finishes.
      if (!rule || !agency) { await query(`update auto_run set status = 'cancelled', finished_at = $2, error = $3 where id = $1`, [id, now(), 'The rule was removed while this run was waiting.']); continue; }
      // The run continues on the version of the rule it started with.
      const whole: RuleRow = { ...rule, body: version?.body ?? rule.body, version: run.rule_version }; const pinned = run.branch === 'otherwise' ? asOtherwise(whole) : whole;
      const ctx = systemCtxFor(agency);
      const record = await getRecord(ctx, rule.object, run.record_id, { system: true }).catch(ifMissing(null));
      if (!record) { await query(`update auto_run set status = 'cancelled', finished_at = $2, error = $3 where id = $1`, [id, now(), 'The record no longer exists.']); continue; }
      const { scope, relatedObjects } = await recordScope(ctx, rule.object, record, pinned.body);
      await finishRun(pinned, id, record, ctx, scope, relatedObjects, evalOptions(ctx, run.triggered_by), { triggerType: 'resume', triggeredBy: run.triggered_by, attempt: run.attempt, skip: run.skip_done }, run.chain ?? [], run.next_index, run.steps ?? []);
      resumed += 1;
    } catch (error) {
      await query(`update auto_run set status = 'failed', finished_at = $2, error = $3 where id = $1`, [id, now(), error instanceof Error ? error.message : String(error)]);
    }
  }
  return resumed;
}

// ---------- Starter rules ----------

export interface SeedRule { seedKey: string; name: string; description: string; object: string; category: string; enabled: boolean; body: RuleBody }

registerNotificationEvent({ key: 'automation.failed', group: 'Automation', label: 'An automation rule I answer for fails or is stopped', defaults: { push: true, email: 'daily' } });

export const starterRules: SeedRule[] = [
  {
    seedKey: 'lead_website_round_robin', name: 'New website lead: assign to intake and call within 1 business day', object: 'lead', category: 'assignment', enabled: true,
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
    description: 'Two business days after a referral arrives, if no one has acknowledged it, the owner’s supervisor is told. The number of days is this agency’s own setting, not a plan rule.',
    body: {
      trigger: { type: 'date_reached', field: 'received_at', offset: { amount: 2, unit: 'business_days', direction: 'after' } },
      conditions: { match: 'all', conditions: [{ field: 'acknowledged_at', op: 'is_empty' }, { field: 'status', op: 'in', value: ['new', 'in_review'] }, { field: 'direction', op: 'ne', value: 'out' }] },
      actions: [{ type: 'notify', to: { type: 'supervisor_of', of: { type: 'record_owner' }, fallback: { type: 'least_loaded', pool: { roleKey: 'supervisor' } } }, title: 'Referral {{number}} has not been acknowledged', body: 'It arrived two business days ago. Open it to acknowledge it or give it to someone else.' }],
    },
  },
  {
    seedKey: 'referral_new_review', name: 'New referral: give to the least busy intake coordinator with a review task', object: 'referral', category: 'assignment', enabled: false,
    description: 'Off by default. When on, assigns each new referral to the intake coordinator with the fewest open tasks.',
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
