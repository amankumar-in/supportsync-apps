// The actions a workflow step, an automation rule or an approval can take, and how "assign to" rules
// become a person. One implementation so a task created by a rule and one created by a workflow
// behave the same way.
import { reachesOutside } from '../platform-console/outside.js';
import { createHmac, randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import { tableOf } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { agencyToday } from '../../lib/agency-date.js';
import { sendAutomatic } from '../messaging/automatic.js';
import { PERSON_OBJECTS } from '../messaging/people.js';
import { isAway, type OutOfOffice } from '../messaging/rules.js';
import type { BusinessCalendar } from './calendar.js';
import { evaluate, leastLoaded, nextInRotation, readPath, render, renderValues, type EvalOptions, type Scope } from './conditions.js';
import { addDuration } from './deadlines.js';
import { agencyPeople, agencySetup, notify, openTaskLoad, rotate, saveAgencySetup, type Person } from './store.js';
import type { Action, AssigneeRule, Pool } from './types.js';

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
  if (dryRun) {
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
    case 'responsibility': return env.resolveResponsibility ? env.resolveResponsibility(rule.role) : { userId: null, note: `"${rule.role}" only means something inside a workflow.` };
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
      const wanted = norm(readPath(env.scope, rule.recordField));
      const matches = wanted ? people.filter((p) => matchValues(p, rule.on).includes(wanted)) : [];
      if (matches.length) return { userId: await pickFrom(agencyId, matches.map((p) => p.user_id), rule.then ?? 'round_robin', `${rotationKey}:${rule.on}:${wanted}:${poolKey(rule.pool)}`, env.dryRun) };
      if (rule.fallback) return resolveAssignee(rule.fallback, env, rotationKey);
      const all = people.map((p) => p.user_id);
      return { userId: await pickFrom(agencyId, all, rule.then ?? 'round_robin', `${rotationKey}:${poolKey(rule.pool)}`, env.dryRun), note: wanted ? `Nobody in the group matches ${rule.on} "${wanted}", so the next person in turn was chosen.` : undefined };
    }
  }
}

function matchValues(person: Person, on: 'language' | 'county' | 'territory'): string[] {
  if (on === 'language') return (person.languages ?? []).map(norm);
  const raw = person.preferences?.[on === 'county' ? 'counties' : 'territories'];
  return Array.isArray(raw) ? raw.map(norm) : [];
}

const stringOrNull = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** A person's supervisor: the one named on their profile, else the lead of their team. */
export async function supervisorOf(agencyId: string, userId: string): Promise<string | null> {
  const [row] = await query<{ supervisor_user_id: string | null; lead_user_id: string | null }>(
    `select m.supervisor_user_id, t.lead_user_id from staff_account m left join team t on t.id = m.team_id where m.agency_id = $1 and m.user_id = $2`,
    [agencyId, userId],
  );
  const supervisor = row?.supervisor_user_id ?? (row?.lead_user_id && row.lead_user_id !== userId ? row.lead_user_id : null);
  return supervisor ?? null;
}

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

/** What a text or email may say about a record that can hold health information: who it is for, its number, and who writes. */
const OPEN_FIELDS = /^(first_name|last_name|preferred_name|name|company|number|owner\.\w+|agency\.\w+|vars\.\w+(\.\w+)?|today)$/;
export function privateMergeFields(object: string, text: string): string[] {
  const def = getObject(object); const used = [...new Set([...text.matchAll(/\{\{\s*([a-z0-9_.]+)/gi)].map((m) => m[1]!))];
  const label = (key: string) => def?.fields.find((f) => f.key === key.split('.').at(-1))?.label ?? key;
  return used.filter((key) => { const related = def?.fields.find((f) => f.type === 'lookup' && f.key === `${key.split('.')[0]}_id`); const at = related?.ref ? getObject(related.ref) : def; const own = related ? key.split('.').slice(1).join('.') : key;
    return (at?.phi === true && !OPEN_FIELDS.test(own)) || at?.fields.find((f) => f.key === own)?.sensitive === true; }).map(label);
}

interface Target { address: string | null; memberId: string | null; userId: string | null; person: { object: string; id: string } | null; hold: string | null }
async function messageAddress(to: string, channel: 'email' | 'sms', actionEnv: ActionEnv): Promise<Target> {
  const { scope, object, record } = actionEnv;
  const field = channel === 'email' ? 'email' : 'phone';
  if (to.includes('@') || /^\+?\d[\d\s().-]{6,}$/.test(to)) return { address: to, memberId: null, userId: null, person: null, hold: null };
  if (to === 'owner') {
    const owner = stringOrNull(record.owner_id);
    if (!owner) return { address: null, memberId: null, userId: null, person: null, hold: 'The record has no owner.' };
    const [row] = await query<{ email: string; phone: string | null }>(`select u.email, m.phone from "user" u join staff_account m on m.user_id = u.id where u.id = $1 and m.agency_id = $2`, [owner, actionEnv.ctx.agency.id]);
    const address = (channel === 'email' ? row?.email : row?.phone) ?? null;
    return { address, memberId: null, userId: owner, person: null, hold: address ? null : `The owner has no ${channel === 'email' ? 'email address' : 'phone number'} on file.` };
  }
  // "member", "record" or an alias: a person on file. Their own contact permissions decide whether the message may go.
  const target = to === 'record' ? record : to === 'member' ? (object === 'member' ? record : scope.related?.member) : scope.related?.[to];
  if (!target) {
    const direct = stringOrNull(readPath(scope, to));
    return direct ? { address: direct, memberId: null, userId: null, person: null, hold: null } : { address: null, memberId: null, userId: null, person: null, hold: `There is no "${to}" to send to.` };
  }
  const address = stringOrNull(target[field]);
  const kind = to === 'record' ? object : to === 'member' ? 'member' : getObject(object)?.fields.find((f) => f.key === `${to}_id`)?.ref ?? null;
  const memberId = kind === 'member' ? stringOrNull(target.id) : null;
  // Someone on file: what they agreed to decides whether the message may go (`decide` in the messaging module).
  if (kind && (PERSON_OBJECTS as string[]).includes(kind) && typeof target.id === 'string') return { address, memberId, userId: null, person: { object: kind, id: target.id }, hold: null };
  // An organization has a general address and no person who can agree.
  return { address, memberId, userId: null, person: null, hold: address ? null : channel === 'email' ? 'No email address on file.' : 'No phone number on file.' };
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
        if (!related) return { ...base, status: 'skipped', detail: `There is no "${alias}" record to change.` };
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
      if (dryRun) return done(`Would set ${Object.keys(values).join(', ')}.`, { values });
      await updateRecord(ctx, targetObject, targetId, values, { system: true, reason: actionEnv.source.label });
      return done(`Set ${Object.keys(values).join(', ')}.`, { values });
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
      let subject = action.subject ?? null;
      let body = action.body ?? null;
      if (action.templateKey) {
        const [template] = await query<{ subject: string | null; body: string; channel: string }>(`select subject, body, channel from wf_message_template where agency_id = $1 and key = $2 and active`, [agencyId, action.templateKey]);
        if (!template) return { ...base, status: 'failed', detail: `The message template "${action.templateKey}" does not exist or is turned off.`, error: 'template_missing' };
        subject = template.subject; body = template.body;
      }
      if (!body) return { ...base, status: 'failed', detail: 'The message has no text.', error: 'empty_message' };
      const private_ = privateMergeFields(object, `${subject ?? ''} ${body}`);
      if (private_.length) return { ...base, status: 'failed', detail: `Take these fields out of the message: ${private_.join(', ')}. Health and identity details do not leave in a text or email.`, error: 'private_fields' };
      const target = await messageAddress(action.to, action.channel, actionEnv);
      const rendered = { subject: subject ? render(subject, scope, options) : null, body: render(body, scope, options) };
      const what = action.channel === 'email' ? 'an email' : 'a text message';
      let hold = target.hold; let outboxId: string | null = null;
      if (!hold && target.userId && dryRun !== true) {
        // To a colleague: no consent is needed, and nothing in it is private (checked above).
        const [row] = await query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, related_object, related_id, user_id, kind, meta, created_at) values ($1,$2,$3,$3,$4,$5,'queued',$6,$7,$8,'automation','{"staff": true}'::jsonb,$9) returning id`,
          [agencyId, action.channel, target.address, rendered.subject ?? 'Notification', rendered.body, object, record.id, target.userId, now()]);
        outboxId = row!.id;
      } else if (!hold && !target.userId) {
        // Texts need wording that was approved: a message template here is written by the people who may change the setup.
        const sent = await sendAutomatic(agencyId, { person: target.person, address: target.address, channel: action.channel, subject: rendered.subject, body: rendered.body, approved: Boolean(action.templateKey), kind: 'automation', related: { object, id: String(record.id) }, dryRun });
        hold = sent.reason; outboxId = sent.outboxId;
      }
      if (dryRun) return done(hold ? `Would hold the message: ${hold}` : `Would send ${what}.`, { ...rendered, held: Boolean(hold) });
      await query(
        `insert into wf_message_queue (agency_id, channel, to_address, to_user_id, to_member_id, subject, body, template_key, object, record_id, status, hold_reason, source, created_at, outbox_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [agencyId, action.channel, target.address, target.userId, target.memberId, rendered.subject, rendered.body, action.templateKey ?? null, object, record.id, hold ? 'held' : 'queued', hold, JSON.stringify(actionEnv.source), now(), outboxId],
      );
      return done(hold ? `Held the message: ${hold}` : `Queued ${what}.`, { held: Boolean(hold) });
    }
    case 'create_record': {
      if (!getObject(action.object)) return { ...base, status: 'failed', detail: `There is no record type "${action.object}".`, error: 'unknown_object' };
      const values = renderValues(action.values, scope, options);
      if (dryRun) return done(`Would create a ${getObject(action.object)!.label.toLowerCase()}.`, { values });
      const created = await createRecord(ctx, action.object, values, { system: true });
      return done(`Created a ${getObject(action.object)!.label.toLowerCase()}.`, { id: created.id });
    }
    case 'start_workflow': {
      if (dryRun) return done(`Would start the workflow "${action.definitionKey}".`);
      const { startByKey } = await import('./runtime.js');
      const started = await startByKey(agencyId, action.definitionKey, object, String(record.id), { actorId: ctx.user.id, actorName: ctx.user.name });
      return started.started ? done(`Started the workflow "${action.definitionKey}".`, { instance_id: started.instanceId }) : { ...base, status: 'skipped', detail: started.reason ?? 'The workflow was not started.' };
    }
    case 'generate_document': {
      if (dryRun) return done(`Would ask for the document "${action.templateKey}".`);
      await query(`insert into wf_document_request (agency_id, template_key, title, object, record_id, source, created_at) values ($1,$2,$3,$4,$5,$6,$7)`, [agencyId, action.templateKey, action.title ? render(action.title, scope, options) : null, object, record.id, JSON.stringify(actionEnv.source), now()]);
      return done(`Asked for the document "${action.templateKey}".`);
    }
    case 'webhook': {
      let url: URL;
      try { url = new URL(action.url); } catch { return { ...base, status: 'failed', detail: 'The web address is not valid.', error: 'bad_url' }; }
      if (env.NODE_ENV === 'production' && (url.protocol !== 'https:' || !safeHost(url))) return { ...base, status: 'failed', detail: 'Webhooks must go to a public https address.', error: 'unsafe_url' };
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
      return { ...base, status: 'waiting', detail: `Wait ${action.duration.amount} ${action.duration.unit.replace('_', ' ')}.` };
  }
}

/** Runs actions in order from an index. Stops at a wait (to be resumed later) and carries on past a failed action so one bad step does not hide the rest. */
export async function executeActions(actions: Action[], actionEnv: ActionEnv, startIndex = 0): Promise<ActionsOutcome> {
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
      if (actionEnv.dryRun) { result.status = 'would_do'; result.detail = `Would wait ${action.duration.amount} ${action.duration.unit.replace('_', ' ')}, then continue.`; continue; }
      return { results, failed, waiting: { resumeAt: addDuration(now(), action.duration, actionEnv.calendar, actionEnv.timezone).at, nextIndex: index + 1 } };
    }
  }
  return { results, failed };
}
