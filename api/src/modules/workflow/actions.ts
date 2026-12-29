// The actions a workflow step, an automation rule or an approval can take, and how "assign to" rules
// become a person. One implementation so a task created by a rule and one created by a workflow
// behave the same way.
import { hold, registerHeldSender } from '../integrations/held.js';
import { switchedOff } from '../platform-console/switches.js';
import { publicHttps, resolvesPublicly } from '../../lib/public-address.js';
import { an } from '../../lib/words.js';
import { supervisorFor } from '../workforce/supervisor.js';
import { reachesOutside } from '../platform-console/outside.js';
import { createHmac, randomBytes } from 'node:crypto';
import { query, rehearsing } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, deleteRecord, getRecord, picklistOptions, resolveObject, updateRecord } from '../../platform/engine.js';
import { tableOf } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { agencyToday } from '../../lib/agency-date.js';
import { isAway, type OutOfOffice } from '../messaging/rules.js';
import type { BusinessCalendar } from './calendar.js';
import { evaluate, leastLoaded, nextInRotation, readPath, render, renderValues, type EvalOptions, type Scope } from './conditions.js';
import { addDuration } from './deadlines.js';
import { agencyPeople, agencySetup, openTaskLoad, rotate, saveAgencySetup, SYSTEM_USER_ID, type Person } from './store.js';
import { onFailOf, type Action, type AssigneeRule, type Pool } from './types.js';
import { destinationFor } from './destinations.js';
import { accessRefusal, type NamedAccess } from './rule-access.js';
import { forbiddenIn, keepsRecords, noticeFields } from './rule-safety.js';
import { notify as notifyPerson, registerNotificationEvent } from '../messaging/notify.js';
import { badRequest, ifMissing, HttpError } from '../../lib/errors.js';
import { fieldName, lengthWords, valueName, workflowName } from './words.js';

registerNotificationEvent({ key: 'automation.notice', group: 'Automation', label: 'Automation or workflow alert', defaults: { push: true } });

export interface ActionEnv {
  ctx: Ctx;
  object: string;
  record: Record<string, unknown>;
  scope: Scope;
  options: EvalOptions;
  calendar: BusinessCalendar;
  timezone: string;
  /** What is acting, for the task's "created by" and for logs. */
  source: { kind: 'workflow' | 'automation' | 'approval'; key: string; label: string };
  dryRun?: boolean;
  triggeringUserId?: string | null;
  /** Aliases of related records that update_fields may write to. */
  relatedObjects?: Record<string, { object: string; id: string } | undefined>;
  resolveResponsibility?: (role: string) => Promise<{ userId: string | null; note?: string }>;
  /** Of a rule: `person` means `ctx` is somebody whose own access decides; a named access lists what may be written. Left out, every record type and field. */
  access?: 'person' | NamedAccess;
  /** How often an outside call is tried, and which try this is. */
  tries?: number; attempt?: number;
  /** Texts and emails the rule may still send today. */
  messagesLeft?: number;
  /** Actions that were done before, when a failed run is run again. */
  skip?: Set<number>;
  /** The record is deleted: nothing new links to it. */
  gone?: boolean;
}

export interface ActionResult { index: number; type: string; status: 'done' | 'skipped' | 'failed' | 'waiting' | 'would_do'; detail: string; error?: string; data?: Record<string, unknown>; /** An outside system did not answer: it is worth another try. */ retry?: true; /** Skipped because it could not be done: whoever looks after the rule is asked to repair it. */ tell?: true; /** One of the actions that run after a failure. */ after?: true }
export interface ActionsOutcome { results: ActionResult[]; waiting?: { resumeAt: Date; nextIndex: number; attempt?: number }; failed: boolean }
/** How long to wait before the next try of an outside call, in minutes. */
export const TRY_AGAIN = [5, 30, 120, 360, 720];

// ---------- What no rule may do ----------

/** A rule never signs, verifies, releases a claim or anything to a plan, or moves a date that law or a plan sets (TASK-092). A person does those. */
export async function lockedForRules(agencyId: string, object: string, id: string, values: Record<string, unknown>): Promise<string | null> {
  const keys = Object.keys(values);
  if (keys.some((k) => /^(signed|cosigned|co_signed|attested|verified)(_|$)|_(signed|attested|verified)_(at|by|on)$/.test(k))) return 'Rules can’t sign, attest or verify. A staff member does that.';
  // What the product fills in is read-only for everybody, a rule included (SCRM-165).
  const def = await resolveObject(agencyId, object); const filled = keys.find((k) => def.fieldMap.get(k)?.readOnly);
  if (filled) return `A rule cannot change ${def.fieldMap.get(filled)!.label}. The product fills it in.`;
  if (['claim', 'remittance'].includes(object) && keys.includes('status')) return 'Rules can’t release or send claims. A staff member does that.';
  if (object === 'task' && keys.includes('due_date')) {
    const [step] = await query<{ label: string | null; confirmed: boolean | null }>(`select deadline->>'label' as label, (deadline->>'confirmed')::boolean as confirmed from wf_step where agency_id = $1 and task_id = $2`, [agencyId, id]);
    if (step?.confirmed && (step.label === 'LAW' || step.label === 'PLAN')) return 'A rule cannot change a date that law or a health plan sets.';
  }
  return null;
}
/** Everything a rule may not write, whichever action writes it: a change, a new record or a stage. */
async function refused(env: ActionEnv, op: 'create' | 'change' | 'delete', object: string, id: string | null, values: Record<string, unknown>): Promise<string | null> {
  const agencyId = env.ctx.agency.id; const automation = env.source.kind === 'automation';
  // An approval sets the status that its approvers decided, and a workflow step the one that its person did.
  const no = (automation ? forbiddenIn(object, values) : null) ?? (id ? await lockedForRules(agencyId, object, id, values) : null) ?? (op === 'delete' ? keepsRecords(object) : null); if (no) return no;
  if (!env.access) return null; if (env.access !== 'person') return accessRefusal(agencyId, env.access, op, object, Object.keys(values));
  if (!env.ctx.can(`${object}.${op === 'change' ? 'edit' : op}`)) return `The person who set this off may not ${op} ${getObject(object)?.plural.toLowerCase() ?? 'these records'}.`;
  return id && !(await getRecord(env.ctx, object, id).catch(ifMissing(null))) ? 'The person who set this off may not open this record.' : null;
}
/** Writes of a person's own access go past the engine's checks for that person. */
const how = (env: ActionEnv) => (env.access === 'person' ? {} : { system: true });

// ---------- Assignment ----------

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');

export function poolMembers(people: Person[], pool: Pool): Person[] {
  return people.filter((p) => (!pool.teamId || p.team_id === pool.teamId) && (!pool.roleKey || p.role_keys.includes(pool.roleKey)) && (!pool.userIds?.length || pool.userIds.includes(p.user_id)));
}

const poolKey = (pool: Pool) => `pool:${pool.teamId ?? ''}:${pool.roleKey ?? ''}:${[...(pool.userIds ?? [])].sort().join(',')}${pool.queueId ? `:${pool.queueId}` : ''}`;

/** The people of a pool who can take a new record now: not on approved time off, not out of office, and below the limit of open records. */
async function readyPool(ctx: Ctx, object: string, pool: Pool): Promise<{ people: Person[]; note?: string }> {
  const agencyId = ctx.agency.id; let people = poolMembers(await agencyPeople(agencyId), pool);
  if (pool.queueId) {
    const [queue] = await query<{ member_ids: string[] | null }>(`select member_ids from o_task_queue where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, pool.queueId]);
    people = people.filter((p) => (queue?.member_ids ?? []).includes(p.user_id));
  }
  if (!people.length) return { people, note: 'No one is in the group this rule assigns to.' };
  const ids = people.map((p) => p.user_id);
  const off = new Set((await query<{ user_id: string }>(`select user_id from o_time_off_request where agency_id = $1 and deleted_at is null and status = 'approved' and start_date <= $2 and end_date >= $2 and user_id = any($3::text[])`, [agencyId, agencyToday(ctx), ids])).map((r) => r.user_id));
  for (const r of await query<{ user_id: string; out_of_office: OutOfOffice | null }>(`select user_id, out_of_office from msg_user_setting where agency_id = $1 and user_id = any($2::text[])`, [agencyId, ids])) if (isAway(r.out_of_office, now())) off.add(r.user_id);
  people = people.filter((p) => !off.has(p.user_id));
  if (!people.length) return { people, note: 'Everyone in this group is off today.' };
  const def = getObject(object);
  if (pool.openLimit && def) {
    const stage = def.fields.find((f) => f.key === def.stageField); const closed = stage?.picklist ? (await picklistOptions(agencyId, stage.picklist)).filter((o) => o.closed).map((o) => o.value) : [];
    const load = await query<{ owner_id: string; n: number }>(`select owner_id, count(*)::int as n from ${tableOf(def)} where agency_id = $1 and deleted_at is null and owner_id = any($2::text[]) ${stage ? `and not (coalesce("${stage.key}", '') = any($3::text[]))` : 'and $3::text[] is not null'} group by 1`, [agencyId, ids, closed]);
    people = people.filter((p) => (load.find((l) => l.owner_id === p.user_id)?.n ?? 0) < pool.openLimit!);
    if (!people.length) return { people, note: `Everyone in this group has ${pool.openLimit} or more open records.` };
  }
  return { people };
}

export async function pickFrom(agencyId: string, candidates: string[], how: 'round_robin' | 'least_loaded' | 'first', rotationKey: string, dryRun?: boolean): Promise<string | null> {
  if (!candidates.length) return null;
  if (how === 'first') return [...candidates].sort()[0]!;
  const load = how === 'least_loaded' ? await openTaskLoad(agencyId, candidates) : {};
  const choose = (last: string | null) => (how === 'least_loaded' ? leastLoaded(candidates, load, last) : nextInRotation(candidates, last));
  // A rehearsal only looks at whose turn it is: holding the line would keep live work waiting.
  if (dryRun || rehearsing()) {
    const [row] = await query<{ last_user_id: string | null }>(`select last_user_id from auto_rotation where agency_id = $1 and key = $2`, [agencyId, rotationKey]);
    return choose(row?.last_user_id ?? null);
  }
  return rotate(agencyId, rotationKey, choose);
}

export interface Assignment { userId: string | null; note?: string }

export async function resolveAssignee(rule: AssigneeRule | undefined, env: Pick<ActionEnv, 'ctx' | 'object' | 'record' | 'scope' | 'dryRun' | 'triggeringUserId' | 'resolveResponsibility'>, rotationKey = 'default'): Promise<Assignment> {
  const agencyId = env.ctx.agency.id;
  if (!rule) return { userId: stringOrNull(env.record.owner_id) };
  switch (rule.type) {
    case 'user': return { userId: rule.userId };
    case 'record_owner': return { userId: stringOrNull(env.record.owner_id) };
    case 'record_field': return { userId: stringOrNull(readPath(env.scope, rule.field)) };
    case 'triggering_user': return { userId: env.triggeringUserId ?? null };
    case 'responsibility': return env.resolveResponsibility ? env.resolveResponsibility(rule.role) : { userId: null, note: 'You can use a responsibility only inside a workflow. Choose a person or group.' };
    case 'supervisor_of': {
      const inner = await resolveAssignee(rule.of, env, rotationKey);
      const supervisor = inner.userId ? await supervisorOf(agencyId, inner.userId) : null;
      if (supervisor) return { userId: supervisor };
      if (rule.fallback) return resolveAssignee(rule.fallback, env, rotationKey);
      return { userId: null, note: inner.userId ? 'That person has no supervisor on their profile.' : 'There’s no person whose supervisor can be found.' };
    }
    case 'round_robin':
    case 'least_loaded': {
      const ready = await readyPool(env.ctx, env.object, rule.pool); const members = ready.people.map((p) => p.user_id);
      if (!members.length) return { userId: null, note: ready.note };
      return { userId: await pickFrom(agencyId, members, rule.type, `${rotationKey}:${poolKey(rule.pool)}`, env.dryRun) };
    }
    case 'match': {
      const { people, note } = await readyPool(env.ctx, env.object, rule.pool);
      if (!people.length && !rule.fallback) return { userId: null, note };
      const raw = readPath(env.scope, rule.recordField); const wanted = norm(raw);
      const matches = wanted ? people.filter((p) => matchValues(p, rule.on).includes(wanted)) : [];
      if (matches.length) return { userId: await pickFrom(agencyId, matches.map((p) => p.user_id), rule.then ?? 'round_robin', `${rotationKey}:${rule.on}:${wanted}:${poolKey(rule.pool)}`, env.dryRun) };
      if (rule.fallback) return resolveAssignee(rule.fallback, env, rotationKey);
      const all = people.map((p) => p.user_id);
      return { userId: await pickFrom(agencyId, all, rule.then ?? 'round_robin', `${rotationKey}:${poolKey(rule.pool)}`, env.dryRun), note: wanted ? `No one in the group has the ${rule.on} ${await valueName(agencyId, env.object, rule.recordField, raw)}, so the next person in turn was chosen.` : undefined };
    }
  }
}

function matchValues(person: Person, on: 'language' | 'county' | 'territory'): string[] {
  if (on === 'language') return (person.languages ?? []).map(norm);
  const raw = person.preferences?.[on === 'county' ? 'counties' : 'territories'];
  return Array.isArray(raw) ? raw.map(norm) : [];
}

const stringOrNull = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** A person's supervisor (workforce/supervisor.ts holds the one rule). */
export const supervisorOf = (agencyId: string, userId: string): Promise<string | null> => supervisorFor(agencyId, userId);

// ---------- Running actions ----------

/** Which lookups on a task tie it to the record the action is about. */
export function taskLinks(object: string, record: Record<string, unknown>): Record<string, unknown> {
  const links: Record<string, unknown> = {};
  const task = getObject('task');
  const field = task?.fields.find((f) => f.type === 'lookup' && f.ref === object && f.key !== 'parent_task_id' && f.key !== 'blocked_by_id' && f.key !== 'team_queue');
  if (field) links[field.key] = record.id;
  for (const key of ['member_id', 'episode_id', 'referral_id', 'organization_id']) {
    if (links[key] === undefined && typeof record[key] === 'string' && task?.fields.some((f) => f.key === key)) links[key] = record[key];
  }
  return links;
}

async function webhookSecret(agencyId: string, userId: string): Promise<string> {
  const setup = await agencySetup(agencyId);
  if (setup.settings.webhookSecret) return setup.settings.webhookSecret;
  const secret = randomBytes(32).toString('base64url');
  await saveAgencySetup(agencyId, userId, { settings: { webhookSecret: secret } });
  return secret;
}

/** A call that waited while webhooks were off. */
registerHeldSender('call_destination', async (agencyId, input) => {
  if (!(await reachesOutside(agencyId, 'webhook'))) throw badRequest('This agency holds fictional records only.'); const payload = String(input.payload);
  const response = await fetch(String(input.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-supportsync-signature': signPayload(await webhookSecret(agencyId, String(input.by)), payload, now()) }, body: payload, signal: AbortSignal.timeout(8000), redirect: 'error' }).catch(() => null);
  if (!response?.ok) throw badRequest(`${String(input.name)} ${response ? 'did not take the call' : 'could not be reached'}.`);
});

/** The signature header: t=<unix seconds>,v1=<HMAC-SHA256 of "t.body" with the agency's webhook secret>. */
export function signPayload(secret: string, body: string, at: Date): string {
  const t = Math.floor(at.getTime() / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** The rule that decided who works on a record is named on it, where the record type keeps that. */
const ruleNamed = (object: string, env: ActionEnv): Record<string, unknown> => (env.source.kind === 'automation' && getObject(object)?.fields.some((f) => f.key === 'assigned_by') ? { assigned_by: (env.source.label.match(/“(.+)”/)?.[1] ?? env.source.label).slice(0, 200) } : {});

/** What an update sets, in words: "Status to In review and Priority to High". A person or a text is not repeated, because it can name somebody. */
async function settingWords(agencyId: string, object: string, values: Record<string, unknown>): Promise<string> {
  const def = getObject(object);
  const said = await Promise.all(Object.entries(values).map(async ([key, value]) => {
    const label = await fieldName(agencyId, object, key); const type = def?.fields.find((f) => f.key === key)?.type;
    if (value === null || value === '') return `${label} to empty`;
    return type && ['picklist', 'multipicklist', 'boolean', 'date', 'datetime', 'number', 'currency'].includes(type) ? `${label} to ${await valueName(agencyId, object, key, value)}` : label;
  }));
  return said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]!}` : said[0]!;
}
/** The record behind an alias such as "referral", as people call it. */
async function aliasName(agencyId: string, object: string, alias: string): Promise<string> {
  const label = getObject(object)?.fields.find((f) => f.key === `${alias}_id`)?.label ?? getObject(alias)?.label;
  return label ? label.toLowerCase() : 'linked record';
}

async function runOne(action: Action, index: number, actionEnv: ActionEnv): Promise<ActionResult> {
  const { ctx, object, record, scope, options, dryRun } = actionEnv;
  const agencyId = ctx.agency.id;
  const base = { index, type: action.type };
  if (action.type !== 'wait' && action.onlyIf && !evaluate(action.onlyIf, scope, options)) return { ...base, status: 'skipped', detail: 'Its condition was not met.' };
  const rotationKey = `${actionEnv.source.key}:${index}`;
  const done = (detail: string, data?: Record<string, unknown>): ActionResult => ({ ...base, status: dryRun ? 'would_do' : 'done', detail, data });
  const fail = (detail: string, error: string): ActionResult => ({ ...base, status: 'failed', detail, error }); const recordId = String(record.id);

  switch (action.type) {
    case 'create_task': {
      const who = await resolveAssignee(action.assignTo, actionEnv, rotationKey);
      const due = action.dueIn ? addDuration(now(), action.dueIn, actionEnv.calendar, actionEnv.timezone) : null;
      const subject = render(action.subject, scope, options).slice(0, 255) || 'Task';
      const values: Record<string, unknown> = {
        subject, description: action.description ? render(action.description, scope, options) : null, assignee_id: who.userId, owner_id: who.userId, due_date: due?.date ?? null,
        priority: action.priority ?? 'normal', type: action.taskType ?? 'to_do', source: actionEnv.source.kind, source_key: actionEnv.source.key, ...taskLinks(object, record),
      };
      if (actionEnv.gone) for (const [key, value] of Object.entries(values)) if (value === record.id) delete values[key];
      const no = await refused(actionEnv, 'create', 'task', null, { subject, assignee_id: who.userId, due_date: due?.date ?? null }); if (no) return fail(no, 'not_allowed');
      if (due && action.dueIn && (action.dueIn.unit === 'hours' || action.dueIn.unit === 'minutes')) values.due_time = new Intl.DateTimeFormat('en-GB', { timeZone: actionEnv.timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(due.at);
      if (dryRun) return done(`Would create the task “${subject}”${who.userId ? '' : ' with no one assigned'}${due ? `, due ${due.date}` : ''}.`, { assignee_id: who.userId, due_date: due?.date ?? null, note: who.note });
      const task = await createRecord(ctx, 'task', values, { system: true });
      // The words of the task can name somebody, so the log keeps only that it was made.
      return done(`Created the task “${action.subject.replace(/\{\{[^}]+\}\}/g, '…')}”.`, { task_id: task.id, assignee_id: who.userId, due_date: due?.date ?? null, note: who.note });
    }
    case 'update_fields':
    case 'change_stage': {
      let targetObject = object;
      let targetId = String(record.id);
      const alias = action.target && action.target !== 'record' && action.target !== 'subject' ? action.target : null;
      if (alias) {
        const related = actionEnv.relatedObjects?.[alias];
        if (!related) return { ...base, status: 'skipped', detail: `There is no ${await aliasName(agencyId, object, alias)} to change.` };
        targetObject = related.object; targetId = related.id;
      }
      let values: Record<string, unknown>;
      if (action.type === 'change_stage') {
        const stageField = getObject(targetObject)?.stageField;
        if (!stageField) return { ...base, status: 'failed', detail: 'This record type has no stage.', error: 'no_stage_field' };
        values = { [stageField]: action.stage };
      } else {
        values = renderValues(action.values, scope, options);
        // A merge field with nothing behind it (an unconfirmed deadline, a missing date) leaves the field alone rather than blanking it.
        for (const [key, value] of Object.entries(action.values)) if (typeof value === 'string' && /^\{\{.*\}\}$/.test(value) && (values[key] === null || values[key] === '')) delete values[key];
        if (!Object.keys(values).length) return { ...base, status: 'skipped', detail: 'No fields needed to be filled.' };
      }
      const locked = await refused(actionEnv, 'change', targetObject, targetId, values); if (locked) return fail(locked, 'locked_field');
      const said = await settingWords(agencyId, targetObject, values);
      if (dryRun) return done(`Would set ${said}.`, { values });
      await updateRecord(ctx, targetObject, targetId, values, { ...how(actionEnv), reason: actionEnv.source.label });
      return done(`Set ${said}.`, { values });
    }
    case 'assign_owner': {
      const who = await resolveAssignee(action.rule, actionEnv, rotationKey);
      if (!who.userId) return { ...base, status: 'skipped', detail: who.note ?? 'No one could be chosen.' };
      const field = action.field ?? 'owner_id'; const no = await refused(actionEnv, 'change', object, recordId, { [field]: who.userId }); if (no) return fail(no, 'not_allowed');
      if (dryRun) return done(`Would assign to the chosen person.`, { [field]: who.userId, note: who.note });
      const saved = { [field]: who.userId, ...ruleNamed(object, actionEnv) };
      await updateRecord(ctx, object, String(record.id), saved, { system: true, reason: actionEnv.source.label });
      // Later actions in the same run ("create a task for the owner") see the new owner.
      record[field] = who.userId;
      return done('Assigned.', { [field]: who.userId, note: who.note });
    }
    case 'assign_queue': {
      const [queue] = await query<{ name: string }>(`select name from o_task_queue where agency_id = $1 and id = $2 and deleted_at is null and coalesce(active, true)`, [agencyId, action.queueId]);
      if (!queue) return { ...base, status: 'failed', detail: 'This queue no longer exists or is off.', error: 'queue_missing' };
      if (!getObject(object)?.fields.some((f) => f.key === 'queue_id')) return { ...base, status: 'failed', detail: 'This record type has no queues.', error: 'no_queue_field' };
      const no = await refused(actionEnv, 'change', object, recordId, { queue_id: action.queueId, owner_id: null }); if (no) return fail(no, 'not_allowed');
      if (dryRun) return done(`Would put it in ${queue.name}.`);
      const values = { queue_id: action.queueId, owner_id: null, ...ruleNamed(object, actionEnv) };
      await updateRecord(ctx, object, String(record.id), values, { system: true, reason: actionEnv.source.label });
      Object.assign(record, values);
      return done(`Put in ${queue.name}.`, { queue_id: action.queueId });
    }
    case 'notify': {
      const who = await resolveAssignee(action.to, actionEnv, rotationKey);
      // Words of an older rule that tell who a member is or something about their health do not leave with the notice: it says which rule asks to look, and the record says the rest.
      const shut = noticeFields([action.title, action.body], object).length > 0; const title = shut ? `${actionEnv.source.label}: look at this ${getObject(object)?.label.toLowerCase() ?? 'record'}` : render(action.title, scope, options);
      if (!who.userId) return { ...base, status: 'skipped', detail: who.note ?? 'There was no one to notify.' };
      if (dryRun) return done(`Would notify one person: "${title}".`, { user_id: who.userId });
      if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agencyId, who.userId])).length) return { ...base, status: 'skipped', detail: 'That person is no longer active in this agency.' };
      // Being told about a record is a way of reading it: whoever has no role that opens this kind of record is not told (CUST-218).
      const type = getObject(object); if (type && !type.everyoneViews && !(await query<{ may: boolean }>(`select $3 = any(held_permissions($1, $2)) as may`, [agencyId, who.userId, `${object}.view`]))[0]?.may) return { ...base, status: 'skipped', detail: `That person’s role does not open ${type.plural.toLowerCase()}.` };
      // Each person chooses whether it also comes by email or as an alert on the phone; those never hold the words.
      await notifyPerson(agencyId, who.userId, { event: 'automation.notice', title, body: action.body && !shut ? render(action.body, scope, options) : null, link: actionEnv.gone ? null : `/o/${object}/${recordId}`, kind: 'automation' });
      return done(`Notified one person: “${action.title.replace(/\{\{[^}]+\}\}/g, '…')}”.`, { user_id: who.userId });
    }
    case 'queue_message': {
      // A message to a colleague is a notification: it reaches them the way they chose, and no address is needed.
      if (action.to === 'owner') return { ...base, status: 'failed', detail: 'Use a notification to tell a colleague.', error: 'use_notify' };
      if (!dryRun && actionEnv.messagesLeft !== undefined && actionEnv.messagesLeft <= 0) return fail('This rule reached the number of messages it may send in a day, so nothing was sent.', 'message_limit');
      const { sendWorkflowMessage } = await import('./messages.js'); const answer = await sendWorkflowMessage(action, actionEnv); if (!dryRun && actionEnv.messagesLeft !== undefined && answer.data?.sent) actionEnv.messagesLeft -= 1;
      return { ...base, ...answer, ...(answer.status === 'done' && dryRun ? { status: 'would_do' as const } : {}) };
    }
    case 'create_record': {
      if (!getObject(action.object)) return { ...base, status: 'failed', detail: 'The record type this makes no longer exists. Choose it again.', error: 'unknown_object' };
      const values = renderValues(action.values, scope, options); const no = await refused(actionEnv, 'create', action.object, null, values); if (no) return fail(no, 'locked_field');
      if (dryRun) return done(`Would create ${an(getObject(action.object)!.label.toLowerCase())}.`, { values });
      const created = await createRecord(ctx, action.object, values, how(actionEnv));
      return done(`Created ${an(getObject(action.object)!.label.toLowerCase())}.`, { id: created.id });
    }
    case 'start_workflow': {
      const name = await workflowName(agencyId, action.definitionKey);
      if (!name) return { ...base, status: 'failed', detail: 'The workflow this step starts no longer exists. Choose it again.', error: 'unknown_workflow' };
      if (dryRun) return done(`Would start the workflow “${name}”.`);
      const { startByKey } = await import('./runtime.js');
      const started = await startByKey(agencyId, action.definitionKey, object, String(record.id), { actorId: ctx.user.id, actorName: ctx.user.name });
      return started.started ? done(`Started the workflow “${name}”.`, { instance_id: started.instanceId }) : { ...base, status: 'skipped', detail: started.reason ?? 'The workflow was not started.' };
    }
    case 'generate_document': {
      // The letter is made from one of the agency's document templates and filed on the member, like one that a person makes.
      const [template] = await query<{ id: string; name: string; status: string | null; kind: string | null }>(`select id, name, status, kind from o_document_template where agency_id = $1 and deleted_at is null and (id::text = $2 or lower(name) = lower($3)) order by (id::text = $2) desc limit 1`, [agencyId, action.templateId ?? '', action.templateKey ?? '']);
      if (!template) return { ...base, status: 'failed', detail: 'Choose a document template. The one this used no longer exists.', error: 'template_missing' };
      if (template.kind === 'pdf_form') return { ...base, status: 'failed', detail: `“${template.name}” is a PDF form that a person completes. Choose a letter.`, error: 'template_kind' };
      if (template.status === 'retired') return { ...base, status: 'failed', detail: `The document template “${template.name}” is retired.`, error: 'template_retired' };
      const memberId = object === 'member' ? String(record.id) : stringOrNull(record.member_id); const episodeId = object === 'episode' ? String(record.id) : stringOrNull(record.episode_id);
      if (dryRun) return done(`Would make the document “${template.name}”.`);
      const { generateLetter } = await import('../documents/templates.js');
      let made: Awaited<ReturnType<typeof generateLetter>>;
      try { made = await generateLetter(ctx, template.id, { memberId, episodeId, object, recordId: String(record.id), ...(action.title ? { name: render(action.title, scope, options) } : {}) }); }
      catch (error) { const parts = gapsIn(error); if (!parts || !memberId) throw error; return { ...base, ...await askForLetter(actionEnv, template, parts, { memberId, episodeId, record }, 'is not made') }; }
      const { document, missing } = made;
      return done(`Made the document “${template.name}”.${missing.length ? ` Not on file yet: ${missing.join(', ')}.` : ''}`, { document_id: document.id });
    }
    case 'webhook': {
      const found = await destinationFor(ctx, action, object); if ('why' in found) return fail(found.why, 'destination');
      const url = new URL(found.to.url);
      if (env.NODE_ENV === 'production' && (!publicHttps(found.to.url) || (!dryRun && !(await resolvesPublicly(url.hostname))))) return { ...base, status: 'failed', detail: 'Webhooks must go to a public https address.', error: 'unsafe_url' };
      // Only identifiers leave the system. The receiver reads the record through the API with its own access, so no member details travel in the call.
      const payload = JSON.stringify({ event: action.event ?? `${object}.${actionEnv.source.kind}`, agency_id: agencyId, object, record_id: record.id, changed_fields: Object.keys(scope.changes ?? {}), source: actionEnv.source, sent_at: now().toISOString() });
      if (dryRun) return done(`Would call ${url.host}.`, { payload: JSON.parse(payload) as Record<string, unknown> });
      if (!(await reachesOutside(agencyId, 'webhook'))) return { ...base, status: 'skipped', detail: `This agency holds fictional records only, so ${url.host} was not called.` };
      const off = await switchedOff('webhooks', agencyId) ?? await switchedOff('read_only', agencyId);
      if (off) { await hold({ agencyId, userId: '', userName: actionEnv.source.label }, { key: 'webhooks', action: 'call_destination', input: { url: found.to.url, name: found.to.name, payload, by: ctx.user.id }, what: `Call to ${found.to.name}` }); return done(`${off.message} The call to ${found.to.name} waits and goes out when webhooks are back on.`, { waiting: true }); }
      const signature = signPayload(await webhookSecret(agencyId, ctx.user.id), payload, now());
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-supportsync-signature': signature }, body: payload, signal: AbortSignal.timeout(8000), redirect: 'error' });
        if (!response.ok) return { ...fail(response.status >= 500 ? `${found.to.name} had a fault of its own and did not take the call.` : response.status === 429 ? `${found.to.name} was too busy to take the call.` : [401, 403].includes(response.status) ? `${found.to.name} refused the call. Its access has to be set up again.` : response.status === 404 ? `${found.to.name} has nothing at this address any more.` : `${found.to.name} refused the call (status ${response.status}).`, `http_${response.status}`), ...(response.status >= 500 || response.status === 429 || response.status === 408 ? { retry: true as const } : {}) };
        return done(`Called ${found.to.name}.`, { status: response.status });
      } catch (error) {
        return { ...fail(`${found.to.name} could not be reached.`, error instanceof Error ? error.name : 'network'), retry: true };
      }
    }
    case 'delete_record': {
      const no = await refused(actionEnv, 'delete', object, recordId, {}); if (no) return fail(no, 'not_allowed');
      const label = getObject(object)!.label.toLowerCase(); if (dryRun) return done(`Would delete the ${label}.`);
      await deleteRecord(ctx, object, recordId, { ...how(actionEnv), reason: actionEnv.source.label }); actionEnv.gone = true; return done(`Deleted the ${label}. It can be restored.`);
    }
    case 'start_approval': {
      const [process] = await query<{ name: string; object: string; enabled: boolean }>(`select name, object, enabled from approval_process where agency_id = $1 and (key = $2 or id::text = $2)`, [agencyId, action.processKey]);
      if (!process || process.object !== object) return fail('The approval this starts no longer exists. Choose it again.', 'approval_missing');
      if (!process.enabled) return fail(`The approval “${process.name}” is off.`, 'approval_off');
      // Somebody asks for it by name, so that they cannot approve it themselves: who set the rule off, or else the record's owner.
      const { ctxForUser } = await import('../reports/store.js'); const asker = actionEnv.triggeringUserId ?? stringOrNull(record.owner_id); const as = asker && asker !== SYSTEM_USER_ID ? await ctxForUser(agencyId, asker) : null;
      if (!as) return fail('An approval is asked for by a person. Nobody set this off and the record has no owner.', 'nobody');
      if (dryRun) return done(`Would ask for the approval “${process.name}”.`);
      const { submitForApproval } = await import('./approvals.js');
      try { const made = await submitForApproval(as, action.processKey, recordId, action.comment ? render(action.comment, scope, options) : null); return done(`Asked for the approval “${process.name}”.`, { request_id: made.id }); }
      catch (error) { if (error instanceof HttpError && error.statusCode === 409) return { ...base, status: 'skipped', detail: 'The record already waits for this approval.' }; throw error; }
    }
    case 'request_signature': {
      const memberId = object === 'member' ? recordId : stringOrNull(record.member_id); if (!memberId) return { ...base, status: 'skipped', detail: 'There is no member on the record to sign.' };
      const [template] = await query<{ name: string; status: string | null; kind: string | null; consent_type: string | null }>(`select name, status, kind, consent_type from o_document_template where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, action.templateId]);
      if (!template || template.status === 'retired' || template.kind !== 'signable') return fail('The template this sends for signature is no longer in use. Choose it again.', 'template_missing');
      const member = await getRecord(ctx, 'member', memberId, how(actionEnv)).catch(ifMissing(null)); if (!member) return { ...base, status: 'skipped', detail: 'The member’s record is not open to this rule.' };
      if (dryRun) return done(`Would send “${template.name}” to the member to sign.`);
      // A consent form goes the consent's own way, with its questions, so that the signed paper becomes the consent on record. What that way refuses (no approved wording, one already waiting, nobody to send it to) is said in the rule's log, and the rule goes on.
      if (template.consent_type) {
        const { sendConsents } = await import('../consents/send.js');
        try { const sent = await sendConsents(ctx, { member_id: memberId, forms: [action.templateId], delivery: 'send', english_if_missing: true }); return done(`Sent the consent form “${template.name}” to the member to sign.`, { request_id: sent.requests[0]?.id }); }
        catch (error) { if (error instanceof HttpError && error.statusCode < 500) return { ...base, status: 'skipped', detail: `“${template.name}” was not sent: ${error.message}`, ...(/already waiting for a signature/.test(error.message) ? {} : { tell: true as const }) }; throw error; }
      }
      const { createRequest, sendRequest } = await import('../documents/esign.js');
      const episodeId = object === 'episode' ? recordId : stringOrNull(record.episode_id);
      let made: Awaited<ReturnType<typeof createRequest>>;
      try { made = await createRequest(ctx, { templateId: action.templateId, memberId, episodeId, object, recordId, signers: [{ kind: 'member', name: [member.first_name, member.last_name].filter(Boolean).join(' '), member_id: memberId, email: stringOrNull(member.email), phone: stringOrNull(member.phone) }] }); }
      catch (error) { const parts = gapsIn(error); if (!parts) throw error; return { ...base, ...await askForLetter(actionEnv, { id: action.templateId, name: template.name }, parts, { memberId, episodeId, record }, 'is not sent') }; }
      await sendRequest(ctx, made.id); return done(`Sent “${template.name}” to the member to sign.`, { request_id: made.id });
    }
    case 'run_rule': {
      const { runRuleOn } = await import('./automation.js'); const ran = await runRuleOn(agencyId, action.ruleId, object, recordId, actionEnv.triggeringUserId ?? null, Boolean(dryRun));
      return ran.ok ? done(ran.detail) : { ...base, status: ran.failed ? 'failed' : 'skipped', detail: ran.detail, ...(ran.failed ? { error: 'rule_failed' } : {}) };
    }
    case 'add_subtasks': {
      const no = object !== 'task' ? 'This action works on tasks only.' : await refused(actionEnv, 'create', 'task', null, { subject: '', parent_task_id: recordId }); if (no) return fail(no, 'not_allowed');
      const who = await resolveAssignee(action.assignTo, actionEnv, rotationKey); const n = action.subjects.length; const words = `${n} ${n === 1 ? 'subtask' : 'subtasks'}`; if (dryRun) return done(`Would add ${words}.`);
      const has = new Set((await query<{ subject: string }>(`select subject from o_task where agency_id = $1 and parent_task_id = $2 and deleted_at is null`, [agencyId, recordId])).map((t) => t.subject)); let made = 0;
      for (const one of action.subjects) { const subject = render(one, scope, options).slice(0, 255); if (!subject || has.has(subject)) continue; await createRecord(ctx, 'task', { subject, parent_task_id: recordId, assignee_id: who.userId, owner_id: who.userId, priority: 'normal', type: 'to_do', source: actionEnv.source.kind, source_key: actionEnv.source.key, ...taskLinks(object, record) }, { system: true }); made += 1; }
      return made ? done(`Added ${made} ${made === 1 ? 'subtask' : 'subtasks'}.`) : { ...base, status: 'skipped', detail: 'The task already has these subtasks.' };
    }
    case 'add_comment': {
      const no = object !== 'task' ? 'This action works on tasks only.' : await refused(actionEnv, 'change', 'task', recordId, {}); if (no) return fail(no, 'not_allowed'); if (dryRun) return done('Would add a comment.');
      const { addComment } = await import('../tasks/service.js'); await addComment(ctx, recordId, render(action.body, scope, options)); return done('Added a comment.');
    }
    case 'add_follower': {
      const who = await resolveAssignee(action.who, actionEnv, rotationKey); if (!who.userId) return { ...base, status: 'skipped', detail: who.note ?? 'Nobody could be chosen.' };
      const now_ = Array.isArray(record.watcher_ids) ? record.watcher_ids.map(String) : []; if (now_.includes(who.userId)) return { ...base, status: 'skipped', detail: 'This person already follows the task.' };
      const no = object !== 'task' ? 'This action works on tasks only.' : await refused(actionEnv, 'change', 'task', recordId, { watcher_ids: [] }); if (no) return fail(no, 'not_allowed'); if (dryRun) return done('Would add a follower.');
      record.watcher_ids = [...now_, who.userId]; await updateRecord(ctx, 'task', recordId, { watcher_ids: record.watcher_ids }, { system: true, reason: actionEnv.source.label }); return done('Added a follower.', { user_id: who.userId });
    }
    case 'set_due_date': {
      const from = action.from === 'due_date' ? stringOrNull(record.due_date) : null; if (action.from === 'due_date' && !from) return { ...base, status: 'skipped', detail: 'The task has no due date to count from.' };
      const due = addDuration(from ? new Date(`${from}T20:00:00Z`) : now(), action.dueIn, actionEnv.calendar, actionEnv.timezone).date;
      const no = object !== 'task' ? 'This action works on tasks only.' : await refused(actionEnv, 'change', 'task', recordId, { due_date: due }); if (no) return fail(no, 'locked_field'); if (dryRun) return done(`Would set the due date to ${await valueName(agencyId, 'task', 'due_date', due)}.`);
      await updateRecord(ctx, 'task', recordId, { due_date: due }, { ...how(actionEnv), reason: actionEnv.source.label }); record.due_date = due; return done(`Set the due date to ${await valueName(agencyId, 'task', 'due_date', due)}.`);
    }
    case 'move_section': {
      const no = object !== 'task' ? 'This action works on tasks only.' : await refused(actionEnv, 'change', 'task', recordId, {}); if (no) return fail(no, 'not_allowed');
      const assignee = stringOrNull(record.assignee_id); if (!assignee) return { ...base, status: 'skipped', detail: 'The task is not assigned, so it is in nobody’s list.' };
      const { BUILTIN, placeTask, sectionsOf } = await import('../tasks/my.js'); const { ctxForUser } = await import('../reports/store.js'); const name = BUILTIN.find((b) => b.key === action.section)!.name; if (dryRun) return done(`Would move it to ${name}.`);
      // Sections are the list of the person who has the task, so it moves there and for nobody else.
      const theirs = await ctxForUser(agencyId, assignee); const section = theirs && (await sectionsOf(theirs)).find((s) => s.builtin === action.section); if (!theirs || !section) return { ...base, status: 'skipped', detail: 'The person who has the task is no longer active.' };
      await placeTask(theirs, { taskId: recordId, sectionId: section.id }); return done(`Moved to ${name}.`);
    }
    case 'wait':
      return { ...base, status: 'waiting', detail: `Waits ${lengthWords(action.duration.amount, action.duration.unit)}, then continues.` };
  }
}

const gapsIn = (error: unknown): string[] | null => (error instanceof HttpError ? (error as HttpError & { details?: { gaps?: string[] } }).details?.gaps ?? null : null);

/** A paper that a step could not make for want of words is not forgotten: somebody who can open the member gets a task that names what is missing, and the steps after it go on. */
async function askForLetter(actionEnv: ActionEnv, template: { id: string; name: string }, parts: string[], about: { memberId: string; episodeId: string | null; record: Record<string, unknown> }, not: 'is not made' | 'is not sent'): Promise<{ status: 'skipped'; detail: string; tell?: true }> {
  const { ctx } = actionEnv; const agencyId = ctx.agency.id;
  const [lead] = await query<{ care_manager_id: string }>(`select care_manager_id from o_episode where agency_id = $1 and deleted_at is null and care_manager_id is not null and (id = $2::uuid or member_id = $3) order by (id = $2::uuid) desc nulls last, created_at desc limit 1`, [agencyId, about.episodeId, about.memberId]);
  const { holdersOf } = await import('../../platform/by-role.js'); const { opensRecord } = await import('../../platform/opens.js');
  const tried = [lead?.care_manager_id, stringOrNull(about.record.owner_id), actionEnv.triggeringUserId, ...(await holdersOf(agencyId, 'supervisor')).map((h) => h.user_id)];
  let who: string | null = null;
  for (const user of tried) if (user && await opensRecord(agencyId, user, 'member', about.memberId)) { who = user; break; }
  const why = `“${template.name}” ${not}: ${parts.map((p) => `“${p}”`).join(' and ')} ${parts.length === 1 ? 'has' : 'have'} nothing written.`;
  if (!who) return { status: 'skipped', detail: `${why} Nobody who can open the member could be asked to write it.`, tell: true };
  const { createTask } = await import('../clinical/common.js');
  await createTask(ctx, { subject: `Write and send “${template.name}”`, assignee_id: who, member_id: about.memberId, episode_id: about.episodeId, due_date: agencyToday(ctx), source: actionEnv.source.label.slice(0, 120), source_key: `letter:${template.id}:${about.record.id}`,
    lines: [['Missing', parts.join(', ')], ['Why', 'It was to be made by itself. Nothing was filed or sent.'], { open: 'Open the member', to: `/o/member/${about.memberId}` }] });
  return { status: 'skipped', detail: `${why} A task asks for it.` };
}

/** Runs actions in order from an index. Stops at a wait (to be resumed later) and carries on past a failed action so one bad step does not hide the rest. */
export async function executeActions(actions: Action[], given: ActionEnv, startIndex = 0): Promise<ActionsOutcome> {
  // In a rehearsal nothing may leave the database, so every action only says what it would do.
  const actionEnv: ActionEnv = rehearsing() ? { ...given, dryRun: true } : given;
  const results: ActionResult[] = [];
  let failed = false; const tries = actionEnv.tries ?? 1;
  for (let index = startIndex; index < actions.length; index++) {
    const action = actions[index]!; if (actionEnv.skip?.has(index)) continue;
    let result: ActionResult; const attempt = index === startIndex ? actionEnv.attempt ?? 1 : 1;
    try {
      result = await runOne(action, index, actionEnv);
    } catch (error) {
      result = { index, type: action.type, status: 'failed', detail: error instanceof Error ? error.message : 'Something went wrong.', error: error instanceof Error ? error.message : String(error) };
    }
    if (result.status === 'failed' && result.retry && attempt < tries && !actionEnv.dryRun) {
      const minutes = TRY_AGAIN[attempt - 1] ?? TRY_AGAIN.at(-1)!; const { retry: _retry, ...said } = result;
      results.push({ ...said, status: 'waiting', detail: `${result.detail} Try ${attempt} of ${tries}. The next one is in ${minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`}.` });
      return { results, failed, waiting: { resumeAt: new Date(now().getTime() + minutes * 60_000), nextIndex: index, attempt: attempt + 1 } };
    }
    if (result.retry) { delete result.retry; if (tries > 1) result.detail = `${result.detail} It was tried ${tries} times.`; }
    results.push(result);
    if (result.status === 'failed') {
      failed = true; const next = onFailOf(action);
      if (next.do === 'actions') for (const one of next.actions ?? []) {
        let said: ActionResult; try { said = await runOne(one, index, actionEnv); } catch (error) { said = { index, type: one.type, status: 'failed', detail: error instanceof Error ? error.message : 'Something went wrong.', error: 'failed' }; }
        delete said.retry; results.push({ ...said, after: true });
      }
      if (next.do !== 'continue') return { results, failed };
    }
    if (result.status === 'waiting' && action.type === 'wait') {
      if (actionEnv.dryRun) { result.status = 'would_do'; result.detail = `Would wait ${lengthWords(action.duration.amount, action.duration.unit)}, then continue.`; continue; }
      return { results, failed, waiting: { resumeAt: addDuration(now(), action.duration, actionEnv.calendar, actionEnv.timezone).at, nextIndex: index + 1 } };
    }
  }
  return { results, failed };
}
