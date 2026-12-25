// Reminder run: staff pick a day, see who would be reminded and how, send, and follow each answer. Precedent: the
// appointment reminder list in SimplePractice and athenaOne. Every message goes through messageMember, so permission, quiet
// hours, the safety hold and the "Please call us" wording for the most sensitive members apply here too.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { updateRecord } from '../../platform/engine.js';
import { sessionRow } from './actions.js';
import { expandRows, instanceId, loadRows, parseInstanceId, presentAll, type Instance } from './events.js';
import { composeMemberMessage, sendingStop, messageMember, type MemberMessageOptions } from './notify.js';
import { localDate, startOfDay } from './tz.js';

const criteria = {
  date: z.iso.date('Date is required.').describe('The day of the appointments, as YYYY-MM-DD.'),
  staff_ids: z.array(z.string().max(80)).max(200).default([]).describe('Only these staff. Empty means everyone.'),
  site_id: z.uuid().nullish().describe('Only appointments at this site.'),
  appointment_type_ids: z.array(z.uuid()).max(100).default([]).describe('Only these appointment types. Empty means all.'),
  statuses: z.array(z.enum(['requested', 'scheduled', 'confirmed'])).min(1, 'Status is required.').default(['scheduled']).describe('Which appointment statuses to include.'),
  channels: z.array(z.enum(['sms', 'email'])).min(1, 'Channel is required.').default(['sms', 'email']).describe('Channels allowed in this run. Each member’s preferred one is used when it is in the list.'),
  template_id: z.uuid().nullish().describe('An approved message template to use instead of the standard reminder.'),
  include_reminded: z.boolean().default(false).describe('Also remind members who already got a reminder for this appointment.'),
};
const Criteria = z.object(criteria);
type Criteria = z.output<typeof Criteria>;

export type ReminderAnswer = 'confirmed' | 'cancelled' | 'cannot_come' | 'waiting' | null;
export interface ReminderLine {
  instance_id: string; member_id: string; member_name: string | null; start_at: string; status: string; agency_status: string | null; staff_id: string | null; staff_name: string | null; appointment_type: string | null;
  /** Ready to send, or why not. */
  state: 'ready' | 'already_reminded' | 'started' | 'no_permission' | 'no_contact_details' | 'safety_hold' | 'quiet_hours' | 'exempt' | 'member_not_found' | 'template_incomplete' | 'text_details' | 'read_only' | /** Chosen like the others: the care manager gets a task to tell the member. */ 'staff_assisted' | 'own_choice' | 'safe_contact' | 'call_only' | 'sending_rules'; /** The sentence of the sending rule that stops it. */ why?: string;
  channel: 'sms' | 'email' | null; to: string | null; language: 'en' | 'es' | null; text: string | null; send_after: string | null;
  last_reminded_at: string | null; last_channel: string | null; delivery: string | null; answer: ReminderAnswer; answered_at: string | null;
}

const mask = (to: string) => (to.includes('@') ? to.replace(/^(.).*(@.*)$/, '$1…$2') : `…${to.replace(/\D/g, '').slice(-4)}`);

interface Reminded { at: Date; channel: string; status: string | null }
/** The last reminder each appointment got, from the automatic job or from a person. */
async function remindedBefore(ctx: Ctx, list: Instance[]): Promise<Map<string, Reminded>> {
  const out = new Map<string, Reminded>();
  const ids = [...new Set(list.flatMap((i) => [i.row.id]))];
  if (!ids.length) return out;
  const sent = await query<{ related_event_id: string; created_at: Date; channel: string; status: string }>(
    `select distinct on (related_event_id) related_event_id, created_at, channel, status from outbox_message where agency_id = $1 and related_event_id = any($2::uuid[]) and kind in ('member_reminder', 'member_confirm') order by related_event_id, created_at desc`, [ctx.agency.id, ids]);
  // One date of a repeating appointment has no row of its own yet: the reminder log knows which date was handled.
  const log = await query<{ event_id: string; occurrence: string; reminder: string; created_at: Date }>(
    `select event_id, occurrence, reminder, max(created_at) as created_at from calendar_reminder_log where agency_id = $1 and event_id = any($2::uuid[]) and recipient like 'member:%' and outcome = 'handled' and occurrence <> 'single' group by 1, 2, 3`, [ctx.agency.id, ids]);
  for (const i of list) {
    if (i.key && !i.exception) {
      const hit = log.filter((l) => l.event_id === i.row.id && l.occurrence === i.key).sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
      if (hit) out.set(instanceId(i), { at: hit.created_at, channel: hit.reminder.split(':')[1] ?? 'sms', status: null });
    } else { const hit = sent.find((s) => s.related_event_id === i.row.id); if (hit) out.set(instanceId(i), { at: hit.created_at, channel: hit.channel, status: hit.status }); }
  }
  return out;
}

/** For the calendar's reminder filter: where each member appointment stands with its reminder. */
export async function reminderStates(ctx: Ctx, list: Instance[]): Promise<Map<string, 'not_sent' | 'waiting' | 'confirmed' | 'declined' | 'failed'>> {
  const visits = list.filter((i) => i.row.kind === 'appointment' && i.row.member_id);
  const before = await remindedBefore(ctx, visits);
  return new Map(visits.map((i) => {
    const id = instanceId(i); const sent = before.get(id); const { answer } = answerOf(i.row, Boolean(sent));
    return [id, answer === 'confirmed' ? 'confirmed' : answer === 'cancelled' || answer === 'cannot_come' ? 'declined' : ['failed', 'undelivered', 'bounced'].includes(String(sent?.status)) ? 'failed' : sent ? 'waiting' : 'not_sent'];
  }));
}

function answerOf(row: Instance['row'], reminded: boolean): { answer: ReminderAnswer; at: Date | null } {
  if (row.status === 'cancelled_by_member') return { answer: 'cancelled', at: (row.cancelled_at as Date | null) ?? null };
  if (row.confirmation_status === 'declined') return { answer: 'cannot_come', at: null };
  if (row.status === 'confirmed' || row.confirmation_status === 'confirmed') return { answer: 'confirmed', at: (row.confirmed_at as Date | null) ?? null };
  return { answer: reminded ? 'waiting' : null, at: null };
}

async function build(ctx: Ctx, input: Criteria): Promise<Array<{ line: ReminderLine; instance: Instance; options: MemberMessageOptions }>> {
  const tz = ctx.agency.timezone; const at = now();
  if (input.template_id) await assertTemplate(ctx, input.template_id);
  const from = startOfDay(input.date, tz); const to = new Date(from.getTime() + 26 * 3_600_000);
  const params: unknown[] = []; const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const where = [`t.kind = 'appointment'`, `t.member_id is not null`, `coalesce(t.is_group, false) = false`];
  if (input.site_id) where.push(`t.site_id = ${p(input.site_id)}::uuid`);
  if (input.appointment_type_ids.length) where.push(`t.appointment_type_id = any(${p(input.appointment_type_ids)}::uuid[])`);
  const rows = await loadRows(ctx.agency.id, from, to, { staffIds: input.staff_ids.length ? input.staff_ids : undefined, where: where.join(' and '), params });
  // A member's cancellation of a reminded appointment is an answer, so it stays on the list.
  const day = (await expandRows(ctx.agency.id, rows, from, to, tz)).instances
    .filter((i) => localDate(i.start, tz) === input.date && ((input.statuses as string[]).includes(i.row.status) || i.row.status === 'cancelled_by_member' || (i.row.status === 'confirmed' && i.row.confirmation_requested_at)))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const reminded = await remindedBefore(ctx, day);
  const shown = new Map((await presentAll(ctx, day)).filter((e) => e.access === 'details').map((e) => [String(e.instance_id), e]));
  const out = [];
  for (const instance of day) {
    const key = instanceId(instance); const e = shown.get(key); const row = instance.row; const before = reminded.get(key) ?? null;
    if (!e || (!before && !(input.statuses as string[]).includes(row.status))) continue;
    const labels = (e._labels ?? {}) as Record<string, string | null>;
    const answer = answerOf(row, Boolean(before));
    const line: ReminderLine = {
      instance_id: key, member_id: row.member_id!, member_name: labels.member_id ?? null, start_at: instance.start.toISOString(), status: row.status, agency_status: (row.agency_status as string | null | undefined) ?? null, staff_id: row.staff_id, staff_name: labels.staff_id ?? null, appointment_type: labels.appointment_type_id ?? null,
      state: 'ready', channel: null, to: null, language: null, text: null, send_after: null,
      last_reminded_at: before?.at.toISOString() ?? null, last_channel: before?.channel ?? null, delivery: before?.status ?? null, answer: answer.answer, answered_at: answer.at?.toISOString() ?? null,
    };
    const options: MemberMessageOptions = { channels: input.channels, start: instance.start, notAfter: instance.start, templateId: input.template_id ?? undefined, staffName: labels.staff_id ?? null };
    if (!(input.statuses as string[]).includes(row.status) || (before && !input.include_reminded)) line.state = 'already_reminded';
    else if (instance.start <= at) line.state = 'started';
    else if (!e.can_edit) line.state = 'read_only';
    else {
      let made = await composeMemberMessage(ctx.agency, row, row.member_id!, 'reminder', options);
      // A text the rules stop goes by email where the member allows that and this run may use it.
      if (made.ok && made.channel === 'sms' && (!input.channels?.length || input.channels.includes('email')) && await sendingStop(ctx.agency, row.member_id!, 'sms', 'reminder', made.body, made.subject, Boolean(made.call_us), made.send_after ?? at)) {
        const byMail = await composeMemberMessage(ctx.agency, row, row.member_id!, 'reminder', { ...options, channel: 'email', channels: ['email'] }); if (byMail.ok) { made = byMail; options.channel = 'email'; options.channels = ['email']; }
      }
      // One check for every text and email: what Messages would refuse is not offered here either, and the line says why.
      const stop = made.ok ? await sendingStop(ctx.agency, row.member_id!, made.channel, 'reminder', made.body, made.subject, Boolean(made.call_us), made.send_after ?? at) : null;
      if (stop) { line.state = 'sending_rules'; line.why = stop; }
      else if (made.ok) Object.assign(line, { channel: made.channel, to: mask(made.to), language: made.language, text: made.body, send_after: made.send_after?.toISOString() ?? null });
      else { line.state = made.reason as ReminderLine['state']; if (made.why) line.why = made.why; }
    }
    out.push({ line, instance, options });
  }
  return out;
}

async function assertTemplate(ctx: Ctx, id: string): Promise<void> {
  const [t] = await query<{ approved: boolean; active: boolean | null; purpose: string; channel: string }>(`select approved, active, purpose, channel from o_message_template where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!t || t.active === false) throw fieldError('template_id', 'Choose a message template from the list.');
  if (!t.approved) throw fieldError('template_id', 'This template is not approved for sending outside the agency.');
  if (t.purpose !== 'operational' || !['any', 'sms', 'email'].includes(t.channel)) throw fieldError('template_id', 'Choose an operational template for text or email.');
}

export async function reminderRunPreview(ctx: Ctx, input: Criteria) {
  const list = (await build(ctx, input)).map((r) => r.line);
  return { date: input.date, ready: list.filter((l) => l.state === 'ready').length, lines: list };
}

export async function sendReminderRun(ctx: Ctx, input: Criteria & { instance_ids: string[] }) {
  if (input.date < localDate(now(), ctx.agency.timezone)) throw fieldError('date', 'Reminders can be sent for today or a later day.');
  const wanted = new Set(input.instance_ids);
  const list = (await build(ctx, input)).filter((r) => wanted.has(r.line.instance_id));
  if (!list.length) throw badRequest('None of the chosen appointments are on this day’s list anymore. Reload the list.');
  const results: Array<{ instance_id: string; sent: boolean; reason: string | null }> = [];
  for (const { line, options } of list) {
    if (line.state !== 'ready' && line.state !== 'staff_assisted') { results.push({ instance_id: line.instance_id, sent: false, reason: line.state }); continue; }
    try {
      // One date of a series gets its own row, so its link confirms that date and no other.
      const ref = parseInstanceId(line.instance_id);
      const row = await sessionRow(ctx, ref.id, ref.occurrence);
      const sent = await messageMember(ctx.agency, row, row.member_id!, 'reminder', options);
      if (!sent.queued) { results.push({ instance_id: line.instance_id, sent: false, reason: sent.reason }); continue; }
      if (row.confirmation_status !== 'confirmed' && row.status !== 'confirmed') await updateRecord(ctx, 'calendar_event', row.id, { confirmation_status: 'requested', confirmation_requested_at: now().toISOString() }, { system: true, reason: 'Reminder sent from a reminder run' });
      results.push({ instance_id: line.instance_id, sent: true, reason: null });
    } catch (error) { console.error('A reminder in a run failed', error); results.push({ instance_id: line.instance_id, sent: false, reason: 'failed' }); }
  }
  const sent = results.filter((r) => r.sent).length;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'send', object: 'calendar_event', recordId: null, summary: `Reminder run for ${input.date}: ${sent} sent, ${results.length - sent} not sent${results.some((r) => r.reason === 'staff_assisted') ? ', with tasks to tell the staff-assisted members' : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
  const tasks = results.filter((r) => r.reason === 'staff_assisted').length;
  return { sent, not_sent: results.length - sent - tasks, /** Staff-assisted members: a task to tell each of them. */ tasks, results };
}

defineAction({
  name: 'list_reminder_run', title: 'List appointments to remind', effect: 'read', permission: ['calendar_event.edit'],
  description: 'Lists the appointments of one day with the reminder each member would get, why someone would get none, when they were last reminded and what they answered. Nothing is sent.',
  input: Criteria, run: (ctx, i) => reminderRunPreview(ctx, i),
});
defineAction({
  name: 'send_reminder_run', title: 'Send reminders', effect: 'final', permission: ['calendar_event.edit'],
  description: 'Texts or emails a reminder to the members of the chosen appointments on one day. Run list_reminder_run first with the same choices.',
  input: z.object({ ...criteria, instance_ids: z.array(z.string().max(80)).min(1, 'Choose at least one appointment.').max(500).describe('The appointments to remind, by instance_id from list_reminder_run.') }),
  run: (ctx, i) => sendReminderRun(ctx, i),
});
