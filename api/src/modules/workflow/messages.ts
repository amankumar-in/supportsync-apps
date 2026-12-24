// Texts and emails of workflows, automation rules and approvals. The wording is always an approved message template (the one list, Message templates), and every message to a
// person on file goes through sendToPerson, which holds all sending rules. An address without a person on file gets only wording without personal details.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { ifMissing } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { registerDdl } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { loadPerson, peopleOnAddress, PERSON_OBJECTS, normalizeAddress, type PersonObject } from '../messaging/people.js';
import { composeOutside, detectDetails, type MergeData } from '../messaging/rules.js';
import { detailsAllowed } from '../messaging/text-details.js';
import { datesIn, healthFieldProblem, isAboutMember } from '../messaging/wording.js';
import { sendToPerson } from '../messaging/send.js';
import { logBlocked, missingText, publicApiUrl, renderFor, templatesFor, unsubscribeToken, type TemplateRow } from '../messaging/service.js';
import { loadAgency, messagingSettings } from '../messaging/settings.js';
import { queueOutbox } from '../scheduling/tables.js';
import { publicBaseUrl } from '../scheduling/access.js';
import type { EventRow } from '../scheduling/events.js';
import { feedbackUrl } from '../scheduling/feedback.js';
import { videoLink } from '../scheduling/appointment-mail.js';
import { formatWhen, locationText } from '../scheduling/notify.js';
import { isDvService } from '../programs/services-list.js';
import type { ActionEnv, ActionResult } from './actions.js';
import { formatValue, readPath } from './conditions.js';
import type { Action } from './types.js';
import { SYSTEM_USER_ID } from './store.js';

registerDdl(`alter table if exists wf_message_template add column if not exists moved_at timestamptz`);

export type MessageAction = Extract<Action, { type: 'queue_message' }>;
type Answer = Pick<ActionResult, 'status' | 'detail' | 'error' | 'data'>;
type Target = { person: { object: PersonObject; id: string } } | { address: string } | { none: string };
const isAddress = (v: string) => v.includes('@') || /^\+?\d[\d\s().-]{6,}$/.test(v);
const textOf = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** The template by its ID; by its name when the rule came from another agency in a setup pack, where IDs mean nothing. */
export const templateOf = (all: TemplateRow[], a: Pick<MessageAction, 'templateId' | 'templateName'>): TemplateRow | null =>
  all.find((t) => t.id === a.templateId) ?? (a.templateName ? all.find((t) => !t.variant_of_id && t.name.trim().toLowerCase() === a.templateName!.trim().toLowerCase()) ?? null : null);

/** The record behind a name such as "member" or "referral": already loaded with the rule, or read through the lookup of that name. */
async function related(env: ActionEnv, alias: string): Promise<{ object: string; record: Record<string, unknown> } | null> {
  if (alias === 'record' || alias === 'subject' || alias === env.object) return { object: env.object, record: env.record };
  const field = getObject(env.object)?.fields.find((f) => f.key === `${alias}_id` && f.type === 'lookup' && f.ref); const object = env.relatedObjects?.[alias]?.object ?? field?.ref; const had = env.scope.related?.[alias];
  if (had) return object ? { object, record: had } : null;
  const id = env.relatedObjects?.[alias]?.id ?? textOf(field && env.record[field.key]); if (!object || !id) return null;
  const record = await getRecord(env.ctx, object, id, { system: true }).catch(ifMissing(null)); return record ? { object, record } : null;
}

async function targetOf(a: MessageAction, env: ActionEnv): Promise<Target> {
  let address = isAddress(a.to) ? a.to : null;
  if (!address) {
    const found = await related(env, a.to);
    if (found && PERSON_OBJECTS.includes(found.object as PersonObject)) return { person: { object: found.object as PersonObject, id: String(found.record.id) } };
    address = found ? textOf(found.record[a.channel === 'email' ? 'email' : 'phone']) : textOf(readPath(env.scope, a.to));
    if (!address) return { none: found ? `No ${a.channel === 'email' ? 'email address' : 'phone number'} on file.` : a.to === 'member' ? 'There is no member on the record.' : 'There is no one to send it to.' };
    if (!isAddress(address)) return { none: `The chosen field holds no ${a.channel === 'email' ? 'email address' : 'phone number'}.` };
  }
  // An address that belongs to somebody on file follows that person's own rules, whichever way the rule reached it.
  const plain = normalizeAddress(a.channel, address); if (!plain) return { none: `This is not ${a.channel === 'email' ? 'an email address' : 'a phone number'}.` };
  const people = await peopleOnAddress(env.ctx.agency.id, a.channel, plain); if (people.length > 1) return { none: 'Several people use this address. Choose the person instead of the address.' };
  return people[0] ? { person: { object: people[0].object, id: people[0].id } } : { address: plain };
}

/** Values for the merge fields a template asks for: labels instead of stored codes, and never a field marked sensitive. */
async function dataFor(texts: string[], env: ActionEnv): Promise<MergeData> {
  const out: Record<string, Record<string, unknown>> = {};
  if (env.object === 'calendar_event' && /\{\{\s*(appointment|link)\./.test(texts.join('\n'))) await visitWords(env, out);
  for (const [, group, key] of texts.join('\n').matchAll(/\{\{\s*([a-z_]+)\.([a-z0-9_]+)\s*(?:\|[^}]*)?\}\}/gi)) {
    const g = group!.toLowerCase(); const k = key!.toLowerCase(); if (out[g] && k in out[g]) continue;
    if (g === 'date' && k === 'today') { (out.date ??= {}).today = formatValue(env.options.today); continue; }
    const found = await related(env, g); if (!found) continue; const field = getObject(found.object)?.fields.find((f) => f.key === k); if (field?.sensitive) continue;
    const label = (found.record._labels as Record<string, unknown> | undefined)?.[k]; const custom = isAboutMember(found.object) ? undefined : found.record.custom as Record<string, unknown> | undefined;
    (out[g] ??= {})[k] = formatValue(label ?? found.record[k] ?? custom?.[k]);
  }
  return out;
}

/** The words about an appointment that a rule on the calendar may use: day, time, person, place and the member's links, among them the question after the visit (SCHD-249). */
async function visitWords(env: ActionEnv, out: Record<string, Record<string, unknown>>): Promise<void> {
  const [row] = await query<EventRow>(`select * from o_calendar_event where agency_id = $1 and id = $2 and deleted_at is null and kind = 'appointment'`, [env.ctx.agency.id, String(env.record.id)]);
  if (!row?.confirm_token) return;
  const when = formatWhen(row.start_at, row.time_zone || env.ctx.agency.timezone, row.all_day === true);
  const [staff] = row.staff_id ? await query<{ name: string }>(`select name from "user" where id = $1`, [row.staff_id]) : [];
  out.appointment = { date: when.date, time: when.time, staff: staff?.name ?? '', location: isDvService(row.group_service) ? '' : locationText(row) ?? '' };
  out.link = { appointment: `${publicBaseUrl()}/appointment/${row.confirm_token}`, video: videoLink(row) ?? '', feedback: feedbackUrl(row) };
}

/** What is wrong with the templates among these actions for this type of record: a message that a rule sends never holds health information. Asked when a rule, an approval or a workflow is saved. */
export async function templateProblems(agencyId: string, object: string, actions: Action[] | undefined): Promise<string[]> {
  const messages = (actions ?? []).filter((a): a is MessageAction => a.type === 'queue_message' && Boolean(a.templateId || a.templateName)); if (!messages.length) return [];
  const all = await templatesFor(agencyId, null);
  return messages.flatMap((a) => { const t = templateOf(all, a); if (!t) return []; const why = healthFieldProblem(all.filter((x) => x.id === t.id || x.variant_of_id === t.id).flatMap((x) => [x.body, x.subject]), object); return why ? [`“${t.name}”: ${why}`] : []; });
}

/** Sends one message, or says in words why it does not go. With `dryRun` nothing is queued. */
export async function sendWorkflowMessage(a: MessageAction, env: ActionEnv): Promise<Answer> {
  const agencyId = env.ctx.agency.id; const kind = a.channel === 'email' ? 'an email' : 'a text'; const all = await templatesFor(agencyId, null); const template = templateOf(all, a);
  if (!template) return { status: 'failed', detail: 'Choose a message template. The one it used no longer exists.', error: 'template_missing' };
  if (template.channel !== 'any' && template.channel !== a.channel) return { status: 'failed', detail: `The template “${template.name}” is not for ${a.channel === 'email' ? 'email' : 'texts'}.`, error: 'template_channel' };
  const about = { object: env.object, id: String(env.record.id) }; const by = env.ctx.user.id === SYSTEM_USER_ID ? null : env.ctx.user.id;
  /** Every refusal is on the list of messages, once: sendToPerson notes the ones its rules made. */
  const refuse = async (why: string, noted = false, person?: { object: string; id: string }): Promise<Answer> => {
    if (!noted && !env.dryRun) await logBlocked({ agencyId, channel: a.channel, address: null, person: person ? await loadPerson(agencyId, person.object, person.id) : null, purpose: 'workflow_notice', outcome: 'blocked', reasons: [why], checks: [], userId: by, about, templateId: template.id });
    return { status: 'skipped', detail: `Not sent. ${why}`, data: { sent: false, template_id: template.id } };
  };
  const target = await targetOf(a, env); if ('none' in target) return await refuse(target.none);
  const versions = all.filter((t) => t.id === template.id || t.variant_of_id === template.id); const data = await dataFor(versions.flatMap((t) => [t.body, t.subject ?? '']), env);
  const health = healthFieldProblem(versions.flatMap((t) => [t.body, t.subject]), env.object); if (health) return await refuse(health);
  const episodeId = env.object === 'episode' ? about.id : textOf(env.record.episode_id);
  if ('person' in target) {
    // The day of something, such as a visit, goes by text only to a member who agreed to details by text.
    if (a.channel === 'sms' && target.person.object === 'member' && datesIn(versions.map((t) => t.body), env.object).length && !(await detailsAllowed({ ...env.ctx.agency }, target.person.id))) return await refuse('This text includes a date, and the member hasn’t agreed to details by text.', false, target.person);
    const r = await sendToPerson({ agencyId, userId: by, to: { person: target.person }, channel: a.channel, use: 'workflow_notice', templateId: template.id, data, about, episodeId, ask: env.dryRun === true });
    if (!r.sent) return await refuse(r.reasons.join(' '), r.checks.length > 0, target.person);
    return { status: 'done', detail: `${env.dryRun ? `Would send ${kind}` : `${a.channel === 'email' ? 'Email' : 'Text'} queued`} with the template “${template.name}”.${r.waits ? ` ${r.waits}` : ''}`, data: { sent: true, message_id: r.messageId, template_id: template.id } };
  }
  const agency = await loadAgency(agencyId); if (!agency) return await refuse('The agency couldn’t be loaded.');
  const made = await renderFor(agency, all, template.id, null, null, data); if (made.template.active === false) return await refuse(`The template “${template.name}” is retired.`);
  if (made.template.approved !== true) return await refuse(`The template “${template.name}” is not approved yet.`); if (made.missing.length) return await refuse(missingText(made.missing));
  const details = detectDetails(`${made.subject ?? ''}\n${made.body}`); if (details.length) return await refuse(`It looks like it includes ${details.join(' and ')}, and no one on file has this address.`);
  if ((await query(`select 1 from msg_optout where agency_id = $1 and channel = $2 and address = $3`, [agencyId, a.channel, target.address.toLowerCase()])).length) return await refuse('This address opted out.');
  if (env.dryRun) return { status: 'done', detail: `Would send ${kind} with the template “${template.name}”.` };
  const out = composeOutside(a.channel, 'operational', made.body, { agencyName: messagingSettings(agency).displayName, subject: made.subject, unsubscribeUrl: a.channel === 'email' ? `${publicApiUrl()}/api/messaging/unsubscribe/${unsubscribeToken(agencyId, target.address)}` : null });
  const id = await queueOutbox({ agencyId, channel: a.channel, to: target.address, subject: out.subject, body: out.body, userId: by, kind: 'workflow_notice', meta: { use: 'workflow_notice', template_id: template.id, about }, at: now() });
  return { status: 'done', detail: `${a.channel === 'email' ? 'Email' : 'Text'} queued with the template “${template.name}”.`, data: { sent: true, message_id: id, template_id: template.id } };
}

/** What rules and workflows sent or could not send: from the messages themselves and the log of refusals, never a list of its own. The wording is not shown, because it can name a member. */
export async function workflowMessages(agencyId: string, status: string | null): Promise<Array<Record<string, unknown>>> {
  return query(
    `select * from (
       select m.id, m.channel, m.status, m.error as reason, t.name as template, coalesce(m.related_object, m.meta #>> '{about,object}') as object, coalesce(m.related_id::text, m.meta #>> '{about,id}') as record_id, m.member_id, m.created_at, m.sent_at, m.scheduled_at
         from outbox_message m left join o_message_template t on t.agency_id = m.agency_id and t.id::text = m.meta ->> 'template_id' where m.agency_id = $1 and m.kind = 'workflow_notice'
       union all
       select b.id, b.channel, 'refused', (select string_agg(x, ' ') from jsonb_array_elements_text(b.reasons) x), t.name, b.related_object, b.related_id::text, b.member_id, b.created_at, null, null
         from msg_block_log b left join o_message_template t on t.agency_id = b.agency_id and t.id = b.template_id where b.agency_id = $1 and b.purpose = 'workflow_notice' and b.outcome = 'blocked' and b.message_id is null) x
      where $2::text is null or (case when status in ('sent', 'delivered') then 'sent' when status = 'queued' then 'queued' else 'not_sent' end) = $2 order by created_at desc limit 500`, [agencyId, status]);
}

/**
 * Once, for agencies from before: the templates that rules kept for themselves, and wording typed into a rule, become ordinary message templates, waiting for approval, and the rules point to them.
 * What the old queue still held was never sent and is not sent now: its rows are closed.
 */
export async function moveRuleTemplates(): Promise<number> {
  const has = async (t: string) => ((await query<{ t: string | null }>(`select to_regclass($1)::text as t`, [t]))[0]?.t ?? null) !== null;
  const old = (await has('wf_message_template')) ? await query<{ agency_id: string; key: string; name: string; channel: string; subject: string | null; body: string; active: boolean }>(`select agency_id, key, name, channel, subject, body, active from wf_message_template where moved_at is null`) : [];
  if (await has('wf_message_queue')) await query(`update wf_message_queue set status = 'cancelled', hold_reason = 'Not sent: it waited in a list that no longer sends.' where status in ('queued', 'held')`);
  // {{field}} meant the record itself; message templates always name whose field it is.
  const words = (s: string | null | undefined) => (s ?? '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, f: string) => (f === 'today' ? '{{date.today}}' : `{{record.${f}}}`)); let moved = 0;
  const make = async (agencyId: string, t: { name: string; channel: string; subject?: string | null; body: string; active?: boolean }): Promise<{ id: string; name: string }> => {
    const body = words(t.body); const [same] = await query<{ id: string; name: string }>(`select id, name from o_message_template where agency_id = $1 and deleted_at is null and channel = $2 and body = $3 and coalesce(subject, '') = $4 limit 1`, [agencyId, t.channel, body, words(t.subject)]); if (same) return same;
    const [made] = await query<{ id: string; name: string }>(`insert into o_message_template (agency_id, name, channel, purpose, language, scope, subject, body, approved, active, use_count, created_at, updated_at) values ($1,$2,$3,'operational','english','team',$4,$5,false,$6,0,$7,$7) returning id, name`, [agencyId, t.name.slice(0, 120), t.channel, words(t.subject) || null, body, t.active !== false, now()]); moved += 1; return made!;
  };
  for (const [table, label] of [['auto_rule', 'name'], ['auto_rule_version', 'name'], ['wf_definition_version', `'Workflow message'`], ['approval_process', 'name']] as const) {
    for (const row of await query<{ id: string; agency_id: string; label: string; body: unknown }>(`select id, agency_id, ${label} as label, body from ${table} where body::text like '%"queue_message"%'`)) await inAgency(row.agency_id, async () => {
      let changed = false;
      const walk = async (v: unknown): Promise<void> => {
        if (Array.isArray(v)) { for (const x of v) await walk(x); return; } if (!v || typeof v !== 'object') return; const o = v as Record<string, unknown>;
        if (o.type !== 'queue_message') { for (const x of Object.values(o)) await walk(x); return; } if (o.templateId || (!o.templateKey && !o.body)) return;
        const t = o.templateKey ? old.find((x) => x.agency_id === row.agency_id && x.key === o.templateKey) : { name: row.label, channel: String(o.channel), subject: o.subject as string | null, body: String(o.body) }; if (!t) return;
        // A message to the owner of the record was meant for a colleague: that is a notification.
        if (o.to === 'owner') { const title = (t.subject || t.body).split('\n')[0]!.slice(0, 200); for (const k of Object.keys(o)) if (k !== 'onlyIf') delete o[k]; Object.assign(o, { type: 'notify', to: { type: 'record_owner' }, title, ...(t.subject ? { body: t.body.slice(0, 2000) } : {}) }); changed = true; return; }
        const made = await make(row.agency_id, t); o.templateId = made.id; o.templateName = made.name; delete o.templateKey; delete o.subject; delete o.body; changed = true;
      };
      await walk(row.body); if (changed) await query(`update ${table} set body = $2 where id = $1`, [row.id, JSON.stringify(row.body)]);
    });
  }
  // Templates that no rule used move too, once: the old list is emptied into the new one.
  for (const t of old) await inAgency(t.agency_id, async () => { await make(t.agency_id, t); });
  if (old.length) await query(`update wf_message_template set moved_at = $1 where moved_at is null`, [now()]);
  return moved;
}
