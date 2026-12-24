// The actions a workflow step, an automation rule or an approval can take, and how "assign to" rules
// become a person. One implementation so a task created by a rule and one created by a workflow
// behave the same way.
import { supervisorFor } from '../workforce/supervisor.js';
import { reachesOutside } from '../platform-console/outside.js';
import { createHmac, randomBytes } from 'node:crypto';
import { query, rehearsing } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, picklistOptions, resolveObject, updateRecord } from '../../platform/engine.js';
import { tableOf } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { agencyToday } from '../../lib/agency-date.js';
import { isAway, type OutOfOffice } from '../messaging/rules.js';
import type { BusinessCalendar } from './calendar.js';
import { evaluate, leastLoaded, nextInRotation, readPath, render, renderValues, type EvalOptions, type Scope } from './conditions.js';
import { addDuration } from './deadlines.js';
import { agencyPeople, agencySetup, notify, openTaskLoad, rotate, saveAgencySetup, type Person } from './store.js';
import type { Action, AssigneeRule, Pool } from './types.js';
import { fieldName, lengthWords, valueName, workflowName } from './words.js';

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
}

export interface ActionResult { index: number; type: string; status: 'done' | 'skipped' | 'failed' | 'waiting' | 'would_do'; detail: string; error?: string; data?: Record<string, unknown> }
export interface ActionsOutcome { results: ActionResult[]; waiting?: { resumeAt: Date; nextIndex: number }; failed: boolean }

// ---------- What no rule may do ----------

/** A rule never signs, verifies, releases a claim or anything to a plan, or moves a date that law or a plan sets (TASK-092). A person does those. */
export async function lockedForRules(agencyId: string, object: string, id: string, values: Record<string, unknown>): Promise<string | null> {
  const keys = Object.keys(values);
  if (keys.some((k) => /^(signed|cosigned|co_signed|attested|verified)(_|$)|_(signed|attested|verified)_(at|by|on)$/.test(k))) return 'A rule cannot sign, attest or mark something as verified. A person does that.';
  // What the product fills in is read-only for everybody, a rule included (SCRM-165).
  const def = await resolveObject(agencyId, object); const filled = keys.find((k) => def.fieldMap.get(k)?.readOnly);
  if (filled) return `A rule cannot change ${def.fieldMap.get(filled)!.label}. The product fills it in.`;
  if (['claim', 'remittance'].includes(object) && keys.includes('status')) return 'A rule cannot release or send a claim. A person does that.';
  if (object === 'task' && keys.includes('due_date')) {
    const [step] = await query<{ label: string | null; confirmed: boolean | null }>(`select deadline->>'label' as label, (deadline->>'confirmed')::boolean as confirmed from wf_step where agency_id = $1 and task_id = $2`, [agencyId, id]);
    if (step?.confirmed && (step.label === 'LAW' || step.label === 'PLAN')) return 'A rule cannot change a date that law or a health plan sets.';
  }
  return null;
}

// ---------- Assignment ----------

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');

export function poolMembers(people: Person[], pool: Pool): Person[] {
  return people.filter((p) => (!pool.teamId || p.team_id === pool.teamId) && (!pool.roleKey || p.role_key === pool.roleKey) && (!pool.userIds?.length || pool.userIds.includes(p.user_id)));
}

const poolKey = (pool: Pool) => `pool:${pool.teamId ?? ''}:${pool.roleKey ?? ''}:${[...(pool.userIds ?? [])].sort().join(',')}${pool.queueId ? `:${pool.queueId}` : ''}`;

/** The people of a pool who can take a new record now: not on approved time off, not out of office, and below the limit of open records. */
async function readyPool(ctx: Ctx, object: string, pool: Pool): Promise<{ people: Person[]; note?: string }> {
  const agencyId = ctx.agency.id; let people = poolMembers(await agencyPeople(agencyId), pool);
  if (pool.queueId) {
    const [queue] = await query<{ member_ids: string[] | null }>(`select member_ids from o_task_queue where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, pool.queueId]);
    people = people.filter((p) => (queue?.member_ids ?? []).includes(p.user_id));
  }
  if (!people.length) return { people, note: 'Nobody is in the group this rule assigns to.' };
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
    case 'responsibility': return env.resolveResponsibility ? env.resolveResponsibility(rule.role) : { userId: null, note: 'A responsibility names a person only inside a workflow. Choose the person or group here.' };
    case 'supervisor_of': {
      const inner = await resolveAssignee(rule.of, env, rotationKey);
      const supervisor = inner.userId ? await supervisorOf(agencyId, inner.userId) : null;
      if (supervisor) return { userId: supervisor };
      if (rule.fallback) return resolveAssignee(rule.fallback, env, rotationKey);
      return { userId: null, note: inner.userId ? 'That person has no supervisor on their profile.' : 'There is no person to find the supervisor of.' };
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
      return { userId: await pickFrom(agencyId, all, rule.then ?? 'round_robin', `${rotationKey}:${poolKey(rule.pool)}`, env.dryRun), note: wanted ? `Nobody in the group has the ${rule.on} ${await valueName(agencyId, env.object, rule.recordField, raw)}, so the next person in turn was chosen.` : undefined };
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

const safeHost = (url: URL) => {
  const host = url.hostname.toLowerCase();
  return !(host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host === '[::1]');
};

async function webhookSecret(agencyId: string, userId: string): Promise<string> {
  const setup = await agencySetup(agencyId);
  if (setup.settings.webhookSecret) return setup.settings.webhookSecret;
  const secret = randomBytes(32).toString('base64url');
  await saveAgencySetup(agencyId, userId, { settings: { webhookSecret: secret } });
  return secret;
}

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

  switch (action.type) {
    case 'create_task': {
      const who = await resolveAssignee(action.assignTo, actionEnv, rotationKey);
      const due = action.dueIn ? addDuration(now(), action.dueIn, actionEnv.calendar, actionEnv.timezone) : null;
      const subject = render(action.subject, scope, options).slice(0, 255) || 'Task';
      const values: Record<string, unknown> = {
        subject, description: action.description ? render(action.description, scope, options) : null, assignee_id: who.userId, owner_id: who.userId, due_date: due?.date ?? null,
        priority: action.priority ?? 'normal', type: action.taskType ?? 'to_do', source: actionEnv.source.kind, source_key: actionEnv.source.key, ...taskLinks(object, record),
      };
      if (due && action.dueIn && (action.dueIn.unit === 'hours' || action.dueIn.unit === 'minutes')) values.due_time = new Intl.DateTimeFormat('en-GB', { timeZone: actionEnv.timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(due.at);
      if (dryRun) return done(`Would create the task "${subject}"${who.userId ? '' : ' with nobody assigned'}${due ? `, due ${due.date}` : ''}.`, { assignee_id: who.userId, due_date: due?.date ?? null, note: who.note });
      const task = await createRecord(ctx, 'task', values, { system: true });
      return done(`Created the task "${subject}".`, { task_id: task.id, assignee_id: who.userId, due_date: due?.date ?? null, note: who.note });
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
        if (!Object.keys(values).length) return { ...base, status: 'skipped', detail: 'There was nothing to fill in.' };
      }
      const locked = await lockedForRules(agencyId, targetObject, targetId, values);
      if (locked) return { ...base, status: 'failed', detail: locked, error: 'locked_field' };
      const said = await settingWords(agencyId, targetObject, values);
      if (dryRun) return done(`Would set ${said}.`, { values });
      await updateRecord(ctx, targetObject, targetId, values, { system: true, reason: actionEnv.source.label });
      return done(`Set ${said}.`, { values });
    }
    case 'assign_owner': {
      const who = await resolveAssignee(action.rule, actionEnv, rotationKey);
      if (!who.userId) return { ...base, status: 'skipped', detail: who.note ?? 'Nobody could be chosen.' };
      const field = action.field ?? 'owner_id';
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
      if (dryRun) return done(`Would put it in ${queue.name}.`);
      const values = { queue_id: action.queueId, owner_id: null, ...ruleNamed(object, actionEnv) };
      await updateRecord(ctx, object, String(record.id), values, { system: true, reason: actionEnv.source.label });
      Object.assign(record, values);
      return done(`Put in ${queue.name}.`, { queue_id: action.queueId });
    }
    case 'notify': {
      const who = await resolveAssignee(action.to, actionEnv, rotationKey);
      const title = render(action.title, scope, options);
      if (!who.userId) return { ...base, status: 'skipped', detail: who.note ?? 'There was nobody to tell.' };
      if (dryRun) return done(`Would notify one person: "${title}".`, { user_id: who.userId });
      const sent = await notify(agencyId, who.userId, { title, body: action.body ? render(action.body, scope, options) : null, link: `/o/${object}/${String(record.id)}`, kind: 'automation' });
      return sent ? done(`Notified one person: "${title}".`, { user_id: who.userId }) : { ...base, status: 'skipped', detail: 'That person is no longer active in this agency.' };
    }
    case 'queue_message': {
      // A message to a colleague is a notification: it reaches them the way they chose, and no address is needed.
      if (action.to === 'owner') return { ...base, status: 'failed', detail: 'Use a notification to tell a colleague.', error: 'use_notify' };
      const { sendWorkflowMessage } = await import('./messages.js'); const answer = await sendWorkflowMessage(action, actionEnv);
      return { ...base, ...answer, ...(answer.status === 'done' && dryRun ? { status: 'would_do' as const } : {}) };
    }
    case 'create_record': {
      if (!getObject(action.object)) return { ...base, status: 'failed', detail: 'The record type this makes no longer exists. Choose it again.', error: 'unknown_object' };
      const values = renderValues(action.values, scope, options);
      if (dryRun) return done(`Would create a ${getObject(action.object)!.label.toLowerCase()}.`, { values });
      const created = await createRecord(ctx, action.object, values, { system: true });
      return done(`Created a ${getObject(action.object)!.label.toLowerCase()}.`, { id: created.id });
    }
    case 'start_workflow': {
      const name = await workflowName(agencyId, action.definitionKey);
      if (!name) return { ...base, status: 'failed', detail: 'The workflow this starts no longer exists. Choose it again.', error: 'unknown_workflow' };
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
      const { document, missing } = await generateLetter(ctx, template.id, { memberId, episodeId, object, recordId: String(record.id), ...(action.title ? { name: render(action.title, scope, options) } : {}) });
      return done(`Made the document “${template.name}”.${missing.length ? ` Not on file yet: ${missing.join(', ')}.` : ''}`, { document_id: document.id });
    }
    case 'webhook': {
      let url: URL;
      try { url = new URL(action.url); } catch { return { ...base, status: 'failed', detail: 'The web address is not valid.', error: 'bad_url' }; }
      if (env.NODE_ENV === 'production' && (url.protocol !== 'https:' || !safeHost(url))) return { ...base, status: 'failed', detail: 'Webhooks must go to a public https address.', error: 'unsafe_url' };
      const approved = (await agencySetup(agencyId)).settings.webhookHosts ?? [];
      if (!approved.includes(url.host.toLowerCase())) return { ...base, status: 'failed', detail: `${url.host} is not on the list of approved web addresses. An administrator adds it in Workflow settings.`, error: 'host_not_approved' };
      // Only identifiers leave the system. The receiver reads the record through the API with its own access, so no member details travel in the call.
      const payload = JSON.stringify({ event: action.event ?? `${object}.${actionEnv.source.kind}`, agency_id: agencyId, object, record_id: record.id, changed_fields: Object.keys(scope.changes ?? {}), source: actionEnv.source, sent_at: now().toISOString() });
      if (dryRun) return done(`Would call ${url.host}.`, { payload: JSON.parse(payload) as Record<string, unknown> });
      if (!(await reachesOutside(agencyId, 'webhook'))) return { ...base, status: 'skipped', detail: `This agency holds fictional records only, so ${url.host} was not called.` };
      const signature = signPayload(await webhookSecret(agencyId, ctx.user.id), payload, now());
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-supportsync-signature': signature }, body: payload, signal: AbortSignal.timeout(8000), redirect: 'error' });
        if (!response.ok) return { ...base, status: 'failed', detail: `${url.host} answered with status ${response.status}.`, error: `http_${response.status}` };
        return done(`Called ${url.host}.`, { status: response.status });
      } catch (error) {
        return { ...base, status: 'failed', detail: `${url.host} could not be reached.`, error: error instanceof Error ? error.message : String(error) };
      }
    }
    case 'wait':
      return { ...base, status: 'waiting', detail: `Waits ${lengthWords(action.duration.amount, action.duration.unit)}, then continues.` };
  }
}

/** Runs actions in order from an index. Stops at a wait (to be resumed later) and carries on past a failed action so one bad step does not hide the rest. */
export async function executeActions(actions: Action[], given: ActionEnv, startIndex = 0): Promise<ActionsOutcome> {
  // In a rehearsal nothing may leave the database, so every action only says what it would do.
  const actionEnv: ActionEnv = rehearsing() ? { ...given, dryRun: true } : given;
  const results: ActionResult[] = [];
  let failed = false;
  for (let index = startIndex; index < actions.length; index++) {
    const action = actions[index]!;
    let result: ActionResult;
    try {
      result = await runOne(action, index, actionEnv);
    } catch (error) {
      result = { index, type: action.type, status: 'failed', detail: error instanceof Error ? error.message : 'Something went wrong.', error: error instanceof Error ? error.message : String(error) };
    }
    results.push(result);
    if (result.status === 'failed') failed = true;
    if (result.status === 'waiting' && action.type === 'wait') {
      if (actionEnv.dryRun) { result.status = 'would_do'; result.detail = `Would wait ${lengthWords(action.duration.amount, action.duration.unit)}, then continue.`; continue; }
      return { results, failed, waiting: { resumeAt: addDuration(now(), action.duration, actionEnv.calendar, actionEnv.timezone).at, nextIndex: index + 1 } };
    }
  }
  return { results, failed };
}
