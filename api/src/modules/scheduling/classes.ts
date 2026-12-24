// Class series: a repeating group session with a plan. Each session has a topic, objectives and follow-ups; the plan is
// approved by a second person; the session view shows what earlier sessions covered, the roster with who is authorized,
// and the facilitator. Each person invited has an invitation status. A class holds a set number of people: registering
// past it is refused and a review task is made. Before reminders go out, a preview shows exactly who gets what, by which
// channel, in their language; every message is addressed to one person and names nobody else.
import { button, hello, type Mail, mailIn, mailText } from '../messaging/mail.js';
import { discreetFor, NO_NAME } from '../messaging/discreet.js';
import { tellInstead } from '../messaging/call-instead.js';
import { isOff } from '../messaging/notices.js';
import { cameToSession } from './visit-rules.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { createRecord, mayPutMembers, updateRecord, visibleIds } from '../../platform/engine.js';
import { logChosen } from '../../platform/lookup-purposes.js';
import { canManageOthers, isScheduler, publicBaseUrl, schedulingSettings } from './access.js';
import { readRow, sessionRow } from './actions.js';
import type { InviteStatus, RosterEntry } from './event-rules.js';
import { TABLE, type EventRow } from './events.js';
import { formatWhen, messageLanguage } from './message-language.js';
import { callUsWords, loadMemberContact, mostSensitive, quietUntil } from './notify.js';
import { queueOutbox } from './tables.js';
import { sendingStop } from './notify.js';
import { titleOutside } from './access.js';
import { authorizedFor, groupLimit, safeContactProblem, safeContacts } from '../programs/groups.js';
import { isDvService, planService } from '../programs/services-list.js';

const where = (row: EventRow, lang: 'en' | 'es', site: string | null): string => (row.location_type === 'telehealth' ? (lang === 'es' ? 'por video' : 'by video') : row.location_type === 'phone' ? (lang === 'es' ? 'por teléfono' : 'by phone') : site ?? (row.address as string | null) ?? '');
const capacityOf = async (ctx: Ctx, row: EventRow) => (await groupLimit(ctx, row, schedulingSettings(ctx.agency).class_capacity))!;
const mask = (to: string) => (to.includes('@') ? to.replace(/^(.).*(@.*)$/, '$1…$2') : `…${to.replace(/\D/g, '').slice(-4)}`);

/** What an invitation has come to, read from the roster line, the message's own delivery state and the time since. */
function inviteState(ctx: Ctx, entry: RosterEntry, delivery: Map<string, { status: string }>): InviteStatus | null {
  if (!entry.invite) return null;
  if (entry.invite === 'accepted' || entry.invite === 'declined') return entry.invite;
  const sent = entry.invite_message_id ? delivery.get(entry.invite_message_id) : undefined;
  if (sent?.status === 'failed') return 'undeliverable';
  const hours = schedulingSettings(ctx.agency).class_no_reply_hours;
  if (entry.invited_at && now().getTime() - new Date(entry.invited_at).getTime() > hours * 3_600_000) return 'no_reply';
  return sent?.status === 'delivered' ? 'delivered' : 'invited';
}

/** The session view: plan, approval, facilitator, roster with invitation and authorization, and earlier sessions. */
export async function classView(ctx: Ctx, id: string, occurrence?: string | null) {
  if (!ctx.can('calendar_event.view')) throw forbidden('Your role does not include the calendar.');
  const { row, master, start, end, own } = await readRow(ctx, id, occurrence);
  if (!row.is_group) throw badRequest('This is not a group session.');
  const seriesId = master?.id ?? (row.series_id as string | null) ?? null;
  const roster = (row.roster ?? []).filter((e) => e.status !== 'removed');
  const ids = roster.map((e) => e.member_id);
  // Whoever holds the session, and whoever books for others, needs every name on the list. Others see the members they may open.
  const open = row.staff_id === ctx.user.id || row.organizer_id === ctx.user.id || row.created_by === ctx.user.id || isScheduler(ctx) || canManageOthers(ctx) ? null : await visibleIds(ctx, 'member', ids);
  const seeName = (id: string) => ctx.can('member.view') && (!open || open.has(id));
  const members = ids.length ? await query<{ id: string; first_name: string | null; last_name: string | null }>(`select id, first_name, last_name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids]) : [];
  const day = dayIn(ctx.agency.timezone, start);
  // "Authorized" means that an authorization or county referral for the session's program covers the day. No program on the class: not judged.
  const authorized = await authorizedFor(ctx, row, ids, day);
  const messageIds = roster.map((e) => e.invite_message_id).filter(Boolean) as string[];
  const delivery = new Map((messageIds.length ? await query<{ id: string; status: string }>(`select id, status from outbox_message where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, messageIds]) : []).map((m) => [m.id, m]));
  const people = await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1)`, [[row.staff_id, row.class_plan_by, row.class_approved_by].filter(Boolean)]);
  const nameOf = (userId: unknown) => people.find((p) => p.id === userId)?.name ?? null;
  // Earlier sessions of the same series that were given a plan or held.
  const earlier = seriesId ? await query<{ id: string; start_at: Date; class_topic: string | null; class_followups: string | null; status: string; roster: RosterEntry[] | null }>(
    `select id, start_at, class_topic, class_followups, status, roster from ${TABLE} where agency_id = $1 and deleted_at is null and (series_id = $2 or id = $2) and rrule is null and start_at < $3
        and (class_topic is not null or status = 'completed') order by start_at desc limit 12`, [ctx.agency.id, seriesId, start]) : [];
  const holds = await capacityOf(ctx, row); const dv = isDvService(row.group_service); const safe = dv ? await safeContacts(ctx, ids) : null;
  const mayEdit = ctx.can('calendar_event.edit');
  return {
    event_id: row.id, own_row: own, title: row.title, start_at: start.toISOString(), end_at: end.toISOString(), is_class: row.is_class === true, repeating: Boolean(master?.rrule ?? row.rrule ?? row.series_id),
    plan: { topic: own ? row.class_topic ?? null : null, objectives: own ? row.class_objectives ?? null : null, followups: own ? row.class_followups ?? null : null,
      written_by: own ? nameOf(row.class_plan_by) : null, approved_by: own ? nameOf(row.class_approved_by) : null, approved_at: own ? row.class_approved_at ?? null : null },
    facilitator: nameOf(row.staff_id), capacity: holds.limit, capacity_from: holds.from, capacity_confirmed: holds.confirmed, service: planService(row.group_service)?.label ?? null, dv,
    roster: roster.map((e) => {
      const m = members.find((x) => x.id === e.member_id);
      return { member_id: e.member_id, name: seeName(e.member_id) && m ? `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim() : 'Member', status: e.status, attendance: e.attendance,
        invite: inviteState(ctx, e, delivery), invited_at: e.invited_at ?? null, answered_at: e.answered_at ?? null, answered_how: e.answered_how ?? null,
        authorized: authorized.get(e.member_id) ?? null,
        // The last check of how to reach this person; a message needs one from the last 30 days.
        safe_contact: safe ? safe.get(e.member_id) ?? null : null };
    }),
    earlier: earlier.map((s) => ({ id: s.id, start_at: s.start_at.toISOString(), topic: s.class_topic, followups: s.class_followups, held: s.status === 'completed', attended: (s.roster ?? []).filter(cameToSession).length })),
    can_edit: mayEdit, can_approve: mayEdit && (ctx.can('scheduling.manage_others') || ctx.can('setup.agency')) && row.class_plan_by !== ctx.user.id && Boolean(own && row.class_topic) && !row.class_approved_at,
  };
}

/** Saves the session's plan. Changing the topic or objectives after approval takes the approval off. */
export async function saveClassPlan(ctx: Ctx, id: string, occurrence: string | null | undefined, input: { topic?: string | null; objectives?: string | null; followups?: string | null }) {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const row = await sessionRow(ctx, id, occurrence);
  if (!row.is_group) throw badRequest('This is not a group session.');
  const patch: Record<string, unknown> = { is_class: true };
  const planChanged = (input.topic !== undefined && (input.topic ?? '') !== (row.class_topic ?? '')) || (input.objectives !== undefined && (input.objectives ?? '') !== (row.class_objectives ?? ''));
  if (input.topic !== undefined) patch.class_topic = input.topic?.trim().slice(0, 200) || null;
  if (input.objectives !== undefined) patch.class_objectives = input.objectives?.trim().slice(0, 4000) || null;
  if (input.followups !== undefined) patch.class_followups = input.followups?.trim().slice(0, 4000) || null;
  if (planChanged) Object.assign(patch, { class_plan_by: ctx.user.id, class_approved_by: null, class_approved_at: null });
  await updateRecord(ctx, 'calendar_event', row.id, patch, { system: true, reason: planChanged && row.class_approved_at ? 'Class plan changed after approval: approval removed' : 'Class plan saved' });
  return classView(ctx, row.id);
}

/** A second person approves the topic and objectives. */
export async function approveClassPlan(ctx: Ctx, id: string, occurrence?: string | null) {
  if (!ctx.can('calendar_event.edit') || !(ctx.can('scheduling.manage_others') || ctx.can('setup.agency'))) throw forbidden('Approving a class plan needs a supervisor or scheduler role.');
  const row = await sessionRow(ctx, id, occurrence);
  if (!row.class_topic) throw badRequest('Write the topic first. There is nothing to approve yet.');
  if (row.class_approved_at) throw conflict('This plan is already approved.');
  if (row.class_plan_by === ctx.user.id) throw forbidden('You wrote this plan, so someone else approves it.');
  await updateRecord(ctx, 'calendar_event', row.id, { class_approved_by: ctx.user.id, class_approved_at: now().toISOString() }, { system: true, reason: 'Class plan approved' });
  return classView(ctx, row.id);
}

/** A full group: one task for its facilitator, who decides whether there is another session, more places or a later date. */
export async function reviewFullGroup(ctx: Ctx, row: EventRow, n: number, capacity: number): Promise<string> {
  const key = `class_full:${row.id}`;
  const [open] = await query<{ id: string }>(`select id from o_task where agency_id = $1 and deleted_at is null and source_key = $2 and status not in ('done', 'cancelled') limit 1`, [ctx.agency.id, key]);
  const when = formatWhen(row.start_at, ctx.agency.timezone).text;
  return open?.id ?? (await createRecord(ctx, 'task', {
    subject: `Class is full: review ${n === 1 ? 'a registration' : `${n} registrations`} for "${titleOutside(row)}"`.slice(0, 250), type: 'to_do', priority: 'normal', assignee_id: row.staff_id ?? ctx.user.id,
    description: `"${titleOutside(row)}" on ${when} holds ${capacity} and is full. ${n === 1 ? 'One more person was' : `${n} more people were`} not registered. Decide whether to open another session, raise the limit (if the contract allows it) or offer a later date.`,
    due_date: addDays(agencyToday(ctx), 1), source: 'Calendar', source_key: key,
  }, { system: true })).id;
}

/** Registers members for a class. Past the capacity nobody is added: the registration is refused and a review task is made. */
export async function registerForClass(ctx: Ctx, id: string, occurrence: string | null | undefined, memberIds: string[]) {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const row = await sessionRow(ctx, id, occurrence);
  if (!row.is_group) throw badRequest('This is not a group session.');
  const { limit: capacity } = await capacityOf(ctx, row);
  const roster: RosterEntry[] = (row.roster ?? []).map((e) => ({ ...e }));
  const added: string[] = []; const refused: string[] = []; const chosen = await mayPutMembers(ctx, 'calendar_event', memberIds.filter((m) => !roster.some((e) => e.member_id === m)), 'member_ids');
  for (const memberId of [...new Set(memberIds)]) {
    const [member] = await query<{ first_name: string | null; last_name: string | null }>(`select first_name, last_name from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, memberId]);
    if (!member) throw badRequest('Choose a member from the list.');
    const existing = roster.find((e) => e.member_id === memberId);
    if (existing && existing.status === 'enrolled') continue;
    if (roster.filter((e) => e.status === 'enrolled').length >= capacity) { refused.push(memberId); continue; }
    if (existing) existing.status = 'enrolled'; else roster.push({ member_id: memberId, status: 'enrolled', attendance: null, added_at: now().toISOString() });
    added.push(memberId);
  }
  if (added.length) await updateRecord(ctx, 'calendar_event', row.id, { roster, is_class: true }, { system: true, reason: `Registered ${added.length} for the class` });
  for (const m of chosen) if (added.includes(m)) await logChosen(ctx, m, 'calendar_event', row.id);
  let taskId: string | null = null;
  if (refused.length) {
    taskId = await reviewFullGroup(ctx, row, refused.length, capacity);
  }
  return { added, refused, capacity, task_id: taskId, view: await classView(ctx, row.id) };
}

interface Recipient { member_id: string; name: string; channel: 'sms' | 'email' | null; to: string | null; language: 'en' | 'es'; subject: string | null; text: string | null; send_after: string | null; reason: string | null; invite: InviteStatus | null; /** Only “Please call us”. */ call_us?: boolean }

async function recipients(ctx: Ctx, row: EventRow, tokens: Map<string, string>): Promise<Array<Recipient & { rawTo: string | null; sendAfter: Date | null; /** The email as a page. Its words are `text`. */ mail?: Mail }>> {
  const [site] = row.site_id ? await query<{ name: string }>(`select name from o_site where id = $1 and agency_id = $2`, [row.site_id, ctx.agency.id]) : [];
  const tz = ctx.agency.timezone || 'America/Los_Angeles';
  const out: Array<Recipient & { rawTo: string | null; sendAfter: Date | null; mail?: Mail }> = []; const dv = isDvService(row.group_service);
  for (const entry of (row.roster ?? []).filter((e) => e.status === 'enrolled')) {
    const member = await loadMemberContact(ctx.agency.id, entry.member_id);
    const name = member ? member.preferred_name || member.first_name : 'Member';
    const base = { member_id: entry.member_id, name: member ? [name, member.last_name].filter(Boolean).join(' ') : name, language: messageLanguage(member?.written_language), invite: entry.invite ?? null };
    const none = (reason: string) => ({ ...base, channel: null, to: null, rawTo: null, subject: null, text: null, send_after: null, sendAfter: null, reason });
    if (!member) { out.push(none('The member record could not be found.')); continue; }
    if (member.staff_assisted) { out.push(none('The member doesn’t use the app and doesn’t get texts or emails. When you send the reminders, their care manager gets a task to call them.')); continue; }
    if (member.safety_hold) { out.push(none('Messages to this member are on hold for their safety.')); continue; }
    const unsafe = await safeContactProblem(ctx.agency.id, entry.member_id, agencyToday(ctx));
    if (unsafe) { out.push(none(unsafe)); continue; }
    if (member.reminders_exempt === true) { out.push(none('The member asked for no reminders.')); continue; }
    const noText = isOff(member.notices_off, 'appointment', 'sms'); const noEmail = isOff(member.notices_off, 'appointment', 'email'); const canText = member.ok_text === true && member.unsafe_to_text !== true && Boolean(member.phone) && !noText; const canEmail = member.ok_email === true && Boolean(member.email) && !noEmail;
    const preferred = member.reminder_channel === 'text_message' ? 'sms' : member.reminder_channel === 'email' ? 'email' : null;
    const channel: 'sms' | 'email' | null = preferred && (preferred === 'sms' ? canText : canEmail) ? preferred : canText ? 'sms' : canEmail ? 'email' : null;
    if (!channel && ((noText && member.ok_text === true) || (noEmail && member.ok_email === true))) { out.push(none('The member turned off notices about appointments.')); continue; }
    if (!channel) { out.push(none(member.unsafe_to_text === true && !member.ok_email ? 'It isn’t safe to text this member, and they haven’t agreed to email. Tell them in person or by phone.' : member.ok_text === true || member.ok_email === true ? 'The member agreed to be contacted, but no phone number or email address is on file.' : 'The member has not agreed to texts or email. Tell them in person or by phone.')); continue; }
    const notThis = await safeContactProblem(ctx.agency.id, entry.member_id, agencyToday(ctx), channel === 'sms' ? member.phone : member.email); if (notThis) { out.push(none(notThis)); continue; }
    const lang = base.language; const when = formatWhen(row.start_at, tz, row.all_day === true, lang); const place = where(row, lang, site?.name ?? null);
    const link = `${publicBaseUrl()}/class/${tokens.get(entry.member_id) ?? 'LINK'}`;
    const es = lang === 'es'; const day = { kind: 'day' as const, start: row.start_at.toISOString(), end: row.end_at?.toISOString() ?? null, zone: tz, allDay: row.all_day === true }; const answer = button(es ? 'Avisar si asistirá' : 'Let us know if you can come', link, true);
    if (dv) {
      // Neutral words only: anybody may read over the person's shoulder. No class, no topic, no place.
      const line = lang === 'es' ? `recordatorio de su cita el ${when.date} a las ${when.time}. Para decir si asistirá: ${link}` : `a reminder of your appointment on ${when.date} at ${when.time}. To say whether you will come: ${link}`;
      const sendAfter = quietUntil(member, now(), tz); const rawTo = channel === 'sms' ? member.phone! : member.email!; const call = mostSensitive(member) ? callUsWords(ctx.agency.name, lang, channel) : null;
      const mail = channel === 'email' && !call ? mailIn(lang, es ? 'Recordatorio de su cita' : 'Reminder of your appointment', es ? 'Le recordamos su próxima cita.' : 'This is a reminder of your upcoming appointment.', day, answer) : undefined;
      out.push({ ...base, channel, to: mask(rawTo), rawTo, subject: call ? call.subject : channel === 'email' ? (lang === 'es' ? 'Recordatorio de su cita' : 'Reminder of your appointment') : null, text: call ? call.body : mail ? mailText(mail) : `${ctx.agency.name}: ${line}`, ...(mail ? { mail } : {}), call_us: Boolean(call), send_after: sendAfter ? sendAfter.toISOString() : null, sendAfter, reason: sendAfter ? 'Held until the member’s quiet hours end.' : null });
      continue;
    }
    // One person, one message: no other member, family or roster detail is in it, and not the name or topic of the class, which can tell what it treats.
    const mail = channel === 'email' ? mailIn(lang, es ? 'Recordatorio de su clase' : 'Reminder of your class', hello(name, lang), es ? `Le recordamos su clase con ${ctx.agency.name}.` : `This is a reminder of your class with ${ctx.agency.name}.`, { ...day, facts: place ? [{ label: es ? 'Lugar' : 'Where', value: place }] : [] }, answer, es ? 'Será un gusto verle.' : 'We look forward to seeing you.') : undefined;
    const text = mail ? mailText(mail) : es ? `${ctx.agency.name}: recordatorio de su clase el ${when.date} a las ${when.time}${place ? `, ${place}` : ''}. Para decir si asistirá: ${link}` : `${ctx.agency.name}: a reminder of your class on ${when.date} at ${when.time}${place ? `, ${place}` : ''}. To say whether you will come: ${link}`;
    const sendAfter = quietUntil(member, now(), tz);
    const rawTo = channel === 'sms' ? member.phone! : member.email!;
    const held = { send_after: sendAfter ? sendAfter.toISOString() : null, sendAfter, reason: sendAfter ? 'Held until the member’s quiet hours end.' : null };
    if (mostSensitive(member)) { const w = callUsWords(ctx.agency.name, lang, channel); out.push({ ...base, channel, to: mask(rawTo), rawTo, subject: w.subject, text: w.body, call_us: true, ...held }); continue; }
    out.push({ ...base, channel, to: mask(rawTo), rawTo, subject: channel === 'email' ? (lang === 'es' ? 'Recordatorio de su clase' : 'Reminder of your class') : null, text, ...(mail ? { mail } : {}), ...held });
  }
  // The same sending rules as every other text and email, asked before the list is shown and not only as the message leaves.
  for (const r of out) if (r.channel && r.text) { const stop = await sendingStop(ctx.agency, r.member_id, r.channel, 'reminder', r.text, r.subject, Boolean('call_us' in r && r.call_us), r.sendAfter ?? now()); if (stop) Object.assign(r, { channel: null, to: null, rawTo: null, subject: null, text: null, send_after: null, sendAfter: null, reason: stop, mail: undefined, call_us: undefined }); }
  // A member with discreet notifications gets the link and nothing else.
  for (const r of out) if (r.channel && r.text && !('call_us' in r && r.call_us)) { const quiet = await discreetFor(ctx.agency, r.member_id, r.channel, r.text, r.language); if (quiet !== undefined) delete r.mail; if (quiet) { r.text = quiet.body; r.subject = quiet.subject; } else if (quiet === null) Object.assign(r, { channel: null, to: null, rawTo: null, subject: null, text: null, send_after: null, sendAfter: null, reason: r.channel === 'sms' ? NO_NAME : 'The member has discreet notifications. Tell them in person or by phone.' }); }
  return out;
}

/** Exactly who would be sent what, by which channel. Nothing is sent and nothing is saved. */
export async function classReminderPreview(ctx: Ctx, id: string, occurrence?: string | null) {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to send reminders.');
  const { row, start, own } = await readRow(ctx, id, occurrence);
  if (!row.is_group) throw badRequest('This is not a group session.');
  const session = own ? row : ({ ...row, start_at: start } as EventRow);
  const list = await recipients(ctx, session, new Map());
  return { title: row.title, when: formatWhen(start, ctx.agency.timezone).text, will_send: list.filter((r) => r.channel).length, will_not: list.filter((r) => !r.channel).length,
    recipients: list.map(({ rawTo: _raw, sendAfter: _after, ...r }) => r) };
}

/** Sends the reminders shown in the preview, each to one person, and marks them invited. */
export async function sendClassReminders(ctx: Ctx, id: string, occurrence: string | null | undefined, input: { member_ids?: string[] } = {}) {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to send reminders.');
  const row = await sessionRow(ctx, id, occurrence);
  if (!row.is_group) throw badRequest('This is not a group session.');
  if (row.start_at.getTime() < now().getTime()) throw badRequest('This session has already started. Reminders are for sessions still to come.');
  const roster: RosterEntry[] = (row.roster ?? []).map((e) => ({ ...e }));
  const tokens = new Map<string, string>();
  for (const e of roster) if (e.status === 'enrolled') { e.invite_token = e.invite_token ?? randomBytes(24).toString('base64url'); tokens.set(e.member_id, e.invite_token); }
  const list = (await recipients(ctx, row, tokens)).filter((r) => !input.member_ids || input.member_ids.includes(r.member_id));
  let sent = 0;
  for (const r of list) {
    if (!r.channel && (await loadMemberContact(ctx.agency.id, r.member_id))?.staff_assisted) await tellInstead(ctx.agency.id, r.member_id, { what: 'an upcoming class', key: `${row.id}:class`, detail: `Class: ${formatWhen(row.start_at, ctx.agency.timezone).text}`, fallback: ctx.user.id, before: dayIn(ctx.agency.timezone, row.start_at) });
    if (!r.channel || !r.rawTo || !r.text) continue;
    const entry = roster.find((e) => e.member_id === r.member_id)!;
    const messageId = await queueOutbox({ agencyId: ctx.agency.id, channel: r.channel, to: r.rawTo, subject: r.subject, body: r.mail ?? r.text, eventId: row.id, memberId: r.member_id, userId: ctx.user.id, kind: 'class_reminder', sendAfter: r.sendAfter, at: now(),
      // Every sending rule of messaging is checked when it leaves; what may not go becomes a task to call.
      meta: { recheck: true, use: 'appointment', person_object: 'member', person_id: r.member_id, purpose: 'call_us' in r && r.call_us ? 'sensitive' : 'operational', staff_body: r.text, staff_subject: r.subject, from_template: true } });
    // An answer already given stays; otherwise the line reads "Invited" from now.
    if (entry.invite !== 'accepted' && entry.invite !== 'declined') entry.invite = 'invited';
    entry.invited_at = now().toISOString(); entry.invite_message_id = messageId;
    sent += 1;
  }
  await updateRecord(ctx, 'calendar_event', row.id, { roster }, { system: true, reason: `Class reminders sent to ${sent} of ${list.length}` });
  return { sent, not_sent: list.filter((r) => !r.channel).map((r) => ({ member_id: r.member_id, name: r.name, reason: r.reason })), view: await classView(ctx, row.id) };
}

/** Staff record an answer given by phone or in person. */
export async function setInviteAnswer(ctx: Ctx, id: string, occurrence: string | null | undefined, memberId: string, answer: 'accepted' | 'declined') {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const row = await sessionRow(ctx, id, occurrence);
  const roster: RosterEntry[] = (row.roster ?? []).map((e) => ({ ...e }));
  const entry = roster.find((e) => e.member_id === memberId && e.status !== 'removed');
  if (!entry) throw notFound('That person on the roster');
  Object.assign(entry, { invite: answer, answered_at: now().toISOString(), answered_how: 'staff' });
  await updateRecord(ctx, 'calendar_event', row.id, { roster }, { system: true, reason: `Class invitation: ${answer} (recorded by staff)` });
  return classView(ctx, row.id);
}

// ----- The member's own link: one person, their own class, nobody else's name -----

async function byToken(token: string): Promise<{ row: EventRow; entry: RosterEntry; agency: { id: string; name: string; timezone: string } } | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  enterTagsBy('own link');
  const [row] = await query<EventRow>(`select * from ${TABLE} where deleted_at is null and is_group = true and roster @> $1::jsonb limit 1`, [JSON.stringify([{ invite_token: token }])]);
  const entry = row?.roster?.find((e) => e.invite_token === token && e.status !== 'removed');
  if (!row || !entry) return null;
  enterAgency(row.agency_id);
  const [agency] = await query<{ id: string; name: string; timezone: string }>(`select id, name, timezone from agency where id = $1`, [row.agency_id]);
  return agency ? { row, entry, agency } : null;
}

export async function publicClassInvite(token: string) {
  const found = await byToken(token);
  if (!found) throw notFound('This link');
  const { row, entry, agency } = found;
  const member = await loadMemberContact(agency.id, entry.member_id);
  const lang = messageLanguage(member?.written_language);
  const [site] = row.site_id ? await query<{ name: string }>(`select name from o_site where id = $1 and agency_id = $2`, [row.site_id, agency.id]) : [];
  const cancelled = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(row.status); const dv = isDvService(row.group_service);
  return { agency: agency.name, language: lang, first_name: member ? member.preferred_name || member.first_name : null, title: dv ? (lang === 'es' ? 'Cita' : 'Appointment') : row.title, topic: dv ? null : row.class_topic ?? null, neutral: dv,
    when: formatWhen(row.start_at, agency.timezone || 'America/Los_Angeles', row.all_day === true, lang, true).text, where: dv ? null : where(row, lang, site?.name ?? null) || null,
    answer: entry.invite === 'accepted' || entry.invite === 'declined' ? entry.invite : null, over: row.start_at.getTime() < now().getTime(), cancelled };
}

export async function publicClassAnswer(token: string, answer: 'accepted' | 'declined') {
  const found = await byToken(token);
  if (!found) throw notFound('This link');
  const { row } = found;
  if (['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(row.status)) throw conflict('This session was canceled.');
  if (row.start_at.getTime() < now().getTime()) throw conflict('This session has already started.');
  const roster = (row.roster ?? []).map((e) => (e.invite_token === token ? { ...e, invite: answer, answered_at: now().toISOString(), answered_how: 'link' as const } : e));
  // Saved directly with the time: the answer comes from the member's own link, with no staff session behind it.
  await query(`update ${TABLE} set roster = $2::jsonb, updated_at = $3 where id = $1`, [row.id, JSON.stringify(roster), now()]);
  return publicClassInvite(token);
}
