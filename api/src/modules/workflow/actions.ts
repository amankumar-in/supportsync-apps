// The actions a workflow step, an automation rule or an approval can take, and how "assign to" rules
// become a person. One implementation so a task created by a rule and one created by a workflow
// behave the same way.
import { reachesOutside } from '../platform-console/outside.js';
import { createHmac, randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, updateRecord } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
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

const poolKey = (pool: Pool) => `pool:${pool.teamId ?? ''}:${pool.roleKey ?? ''}:${[...(pool.userIds ?? [])].sort().join(',')}`;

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

export async function resolveAssignee(rule: AssigneeRule | undefined, env: Pick<ActionEnv, 'ctx' | 'record' | 'scope' | 'dryRun' | 'triggeringUserId' | 'resolveResponsibility'>, rotationKey = 'default'): Promise<Assignment> {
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
      const members = poolMembers(await agencyPeople(agencyId), rule.pool).map((p) => p.user_id);
      if (!members.length) return { userId: null, note: 'Nobody is in the group this rule assigns to.' };
      return { userId: await pickFrom(agencyId, members, rule.type, `${rotationKey}:${poolKey(rule.pool)}`, env.dryRun) };
    }
    case 'match': {
      const people = poolMembers(await agencyPeople(agencyId), rule.pool);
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

async function messageAddress(to: string, channel: 'email' | 'sms', actionEnv: ActionEnv): Promise<{ address: string | null; memberId: string | null; userId: string | null; hold: string | null }> {
  const { scope, object, record } = actionEnv;
  const field = channel === 'email' ? 'email' : 'phone';
  if (to.includes('@') || /^\+?\d[\d\s().-]{6,}$/.test(to)) return { address: to, memberId: null, userId: null, hold: null };
  if (to === 'owner') {
    const owner = stringOrNull(record.owner_id);
    if (!owner) return { address: null, memberId: null, userId: null, hold: 'The record has no owner.' };
    const [row] = await query<{ email: string; phone: string | null }>(`select u.email, m.phone from "user" u join staff_account m on m.user_id = u.id where u.id = $1 and m.agency_id = $2`, [owner, actionEnv.ctx.agency.id]);
    return { address: (channel === 'email' ? row?.email : row?.phone) ?? null, memberId: null, userId: owner, hold: null };
  }
  // "member", "record" or an alias: a person on file. Their own contact permissions decide whether the message may go.
  const target = to === 'record' ? record : to === 'member' ? (object === 'member' ? record : scope.related?.member) : scope.related?.[to];
  if (!target) {
    const direct = stringOrNull(readPath(scope, to));
    return direct ? { address: direct, memberId: null, userId: null, hold: null } : { address: null, memberId: null, userId: null, hold: `There is no "${to}" to send to.` };
  }
  const address = stringOrNull(target[field]);
  const memberId = to === 'member' || (to === 'record' && object === 'member') ? stringOrNull(target.id) : null;
  let hold: string | null = null;
  if (!address) hold = channel === 'email' ? 'No email address on file.' : 'No phone number on file.';
  else if (channel === 'email' && (target.ok_email === false || target.email_opt_out === true)) hold = 'This person has not agreed to email.';
  else if (channel === 'sms' && (target.ok_text === false || target.sms_ok === false)) hold = 'This person has not agreed to text messages.';
  else if (target.safety_hold === true) hold = 'A safety hold limits contact with this member.';
  return { address, memberId, userId: null, hold };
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
      await updateRecord(ctx, object, String(record.id), { [field]: who.userId }, { system: true, reason: actionEnv.source.label });
      // Later actions in the same run ("create a task for the owner") see the new owner.
      record[field] = who.userId;
      return done('Assigned.', { [field]: who.userId, note: who.note });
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
      const target = await messageAddress(action.to, action.channel, actionEnv);
      const rendered = { subject: subject ? render(subject, scope, options) : null, body: render(body, scope, options) };
      if (dryRun) return done(target.hold ? `Would hold the message: ${target.hold}` : `Would queue ${action.channel === 'email' ? 'an email' : 'a text message'}.`, { ...rendered, held: Boolean(target.hold) });
      await query(
        `insert into wf_message_queue (agency_id, channel, to_address, to_user_id, to_member_id, subject, body, template_key, object, record_id, status, hold_reason, source, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [agencyId, action.channel, target.address, target.userId, target.memberId, rendered.subject, rendered.body, action.templateKey ?? null, object, record.id, target.hold ? 'held' : 'queued', target.hold, JSON.stringify(actionEnv.source), now()],
      );
      return done(target.hold ? `Held the message: ${target.hold}` : `Queued ${action.channel === 'email' ? 'an email' : 'a text message'}.`, { held: Boolean(target.hold) });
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
