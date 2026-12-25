// Packets of forms and consents, and what each member was asked to complete: by hand, when an appointment is booked or a case opens, every so many
// days, or at set months. One assignment lists its items; whether each is done is read from the completed form or the consent, never ticked.
// Precedent: Phreesia and IntakeQ packets, REDCap's scheduled instruments.
import { button, mailIn } from '../messaging/mail.js';
import { assertOffered } from '../setup/offered.js';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { langFor } from '../clinical/forms-eval.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, ifRefused, logFailure } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, deleteRecord, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, sys } from '../clinical/common.js';
import { consentInForce } from '../clinical/consents.js';
import { addMonths } from '../clinical/rules.js';
import { startResponse } from '../clinical/forms.js';
import { allForms, getForm as consentForm } from '../consents/forms.js';
import { notSent, sendToPerson, type SendAnswer } from '../messaging/send.js';
import { visitNeeds } from '../scheduling/visit-rules.js';
import type { EventRow } from '../scheduling/events.js';
import { settingsNow } from './governance.js';
import { sendConsents } from '../consents/send.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { isSystem, systemCtx } from '../workflow/store.js';
import { holding } from '../platform-console/holdings.js';
import { openLink } from './access.js';

export const itemInput = z.object({ kind: z.enum(['form', 'consent']), form_id: z.uuid().optional(), consent_key: z.string().max(80).optional(), required: z.boolean().default(true) });
export const packetInput = z.object({
  id: z.uuid().optional().describe('The packet to change. Leave out for a new one.'), name: z.string().trim().min(2, 'Packet name is required.').max(200).describe('Packet name.'),
  description: z.string().max(2000).nullish().describe('What the packet is for.'), items: z.array(itemInput).min(1, 'Add at least one form or consent.').max(40).describe('Forms and consents in the order the member sees them.'),
  program_id: z.uuid().nullish().describe('Only for members of this program.'),
  triggers: z.object({ case_opened: z.boolean().optional(), every_days: z.number().int().min(7).max(730).nullable().optional() }).optional().describe('When the packet is assigned by itself.'),
  due_days: z.number().int().min(0).max(365).nullish().describe('Days after assigning that it is due.'), reminder_days: z.number().int().min(1).max(90).nullish().describe('Days between reminders.'),
  schedule: z.object({ points: z.array(z.object({ label: z.string().min(1).max(60), months: z.number().int().min(0).max(120) })).max(24) }).nullish().describe('Months from case start at which it is due again.'),
  status: z.enum(['active', 'retired']).default('active').describe('Active packets can be assigned.'),
});
export type PacketItem = z.infer<typeof itemInput>;
export interface AssignmentItem { kind: 'form' | 'consent'; name: string; required: boolean; form_id?: string; consent_key?: string; consent_type?: string; response_id?: string }
export type SendHow = 'none' | 'portal' | 'link' | 'email' | 'text' | 'kiosk' | 'visit';

export async function savePacket(ctx: Ctx, input: z.infer<typeof packetInput>): Promise<RecordRow> {
  assertCan(ctx, 'forms.build');
  for (const item of input.items) {
    if (item.kind === 'form') {
      const [f] = await query<{ status: string }>(`select status from o_form_definition where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, item.form_id ?? null]);
      if (f?.status !== 'published') throw fieldError('items', 'Choose published forms only.');
    } else await consentForm(ctx.agency.id, String(item.consent_key));
  }
  const { id, ...values } = input;
  return id ? updateRecord(ctx, 'form_packet', id, values) : createRecord(ctx, 'form_packet', values);
}

/** Each item of a packet with its name, for screens and for a new assignment. */
export async function namedItems(ctx: Ctx, items: PacketItem[]): Promise<AssignmentItem[]> {
  const out: AssignmentItem[] = [];
  for (const item of items) {
    if (item.kind === 'form') {
      const [f] = await query<{ name: string }>(`select name from o_form_definition where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, item.form_id ?? null]);
      if (!f) throw badRequest('A form in this packet no longer exists. Change the packet.');
      out.push({ kind: 'form', name: f.name, required: item.required, form_id: item.form_id });
    } else {
      const c = await consentForm(ctx.agency.id, String(item.consent_key));
      out.push({ kind: 'consent', name: c.name, required: item.required, consent_key: c.key, consent_type: c.consent_type });
    }
  }
  return out;
}

export interface ItemState extends AssignmentItem { state: 'done' | 'waiting_signature' | 'started' | 'open' | 'declined' }
export async function itemStates(agencyId: string, memberId: string, items: AssignmentItem[], today: string): Promise<ItemState[]> {
  const ids = items.map((i) => i.response_id).filter(Boolean);
  const rows = ids.length ? await query<{ id: string; status: string; signature_status: string | null; answers: Record<string, unknown> | null; updated_at: Date; created_at: Date }>(`select id, status, signature_status, answers, updated_at, created_at from o_form_response where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [agencyId, ids]) : [];
  const out: ItemState[] = [];
  for (const item of items) {
    if (item.kind === 'consent') { out.push({ ...item, state: (await consentInForce(agencyId, memberId, String(item.consent_type), today)) ? 'done' : 'open' }); continue; }
    const r = rows.find((x) => x.id === item.response_id);
    out.push({ ...item, state: !r ? 'open' : r.status === 'draft' ? (r.updated_at > r.created_at ? 'started' : 'open') : r.signature_status === 'waiting' ? 'waiting_signature' : r.signature_status === 'declined' ? 'declined' : 'done' });
  }
  return out;
}
const complete = (items: ItemState[]) => items.every((i) => i.state === 'done' || !i.required);

/** Closes what is now complete. Runs after a form or consent of the member changes; safe to run twice. */
export async function refreshAssignments(ctx: Ctx, memberId: string): Promise<void> {
  const open = await query<{ id: string; items: AssignmentItem[] }>(`select id, items from o_form_assignment where agency_id = $1 and member_id = $2 and status = 'open' and deleted_at is null`, [ctx.agency.id, memberId]);
  for (const a of open) {
    if (!complete(await itemStates(ctx.agency.id, memberId, a.items ?? [], agencyToday(ctx)))) continue;
    await updateRecord(ctx, 'form_assignment', a.id, sys({ status: 'done', done_at: now().toISOString() }), { system: true });
    await closeTask(ctx, `form_assignment:${a.id}:overdue`);
  }
}

export interface AssignInput { /** What a booked visit still needs, already named; used in place of a packet or form. */ needs?: AssignmentItem[]; name?: string; memberId: string; packetId?: string | null; formId?: string | null; episodeId?: string | null; dueDate?: string | null; reminderDays?: number | null; language?: string | null; send: SendHow; sourceKey?: string | null }
export interface Assigned { assignment: RecordRow; link: { path: string; code: string | null } | null; problems: string[] }
export async function assign(ctx: Ctx, input: AssignInput): Promise<Assigned> {
  assertCan(ctx, 'forms.assign');
  const member = await getRecord(ctx, 'member', input.memberId);
  if (input.sourceKey) {
    const [had] = await query<{ id: string }>(`select id from o_form_assignment where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, input.sourceKey]);
    if (had) return { assignment: await getRecord(ctx, 'form_assignment', had.id), link: null, problems: [] };
  }
  const packet = input.packetId ? await getRecord(ctx, 'form_packet', input.packetId) : null;
  if (packet && packet.status !== 'active') throw fieldError('packetId', 'This packet is retired.');
  if (packet?.program_id && !input.sourceKey) await assertOffered(ctx, { program_ids: [packet.program_id] }, { memberId: input.memberId, episodeId: input.episodeId });
  const wanted = (packet ? (packet.items as PacketItem[]) : input.formId ? [{ kind: 'form' as const, form_id: input.formId, required: true }] : []);
  if (!input.needs?.length && !wanted.length) throw fieldError('packetId', 'Choose a form or a packet.');
  const items = input.needs ?? (await namedItems(ctx, wanted));
  const language = input.language ?? langFor(member.written_language);
  const today = agencyToday(ctx);
  const dueDays = packet?.due_days as number | null | undefined;
  const due = input.dueDate ?? (dueDays === null || dueDays === undefined ? null : addDays(today, dueDays));
  const problems: string[] = [];
  for (const item of items) {
    if (item.kind !== 'form') continue;
    const [form] = await query<{ languages: string[]; who_may_fill: string[] }>(`select languages, who_may_fill from o_form_definition where agency_id = $1 and id = $2`, [ctx.agency.id, item.form_id]);
    const forMember = form!.who_may_fill?.includes('member');
    if (!forMember && input.send !== 'none') throw fieldError('send', `${item.name} is filled in by staff. Choose Don’t send.`);
    const started = await startResponse(ctx, { formId: item.form_id, memberId: input.memberId, episodeId: input.episodeId ?? null, language: form!.languages?.includes(language) ? language : 'en', fillSource: forMember && input.send !== 'none' ? 'member' : 'staff', dueDate: due });
    item.response_id = started.response.id;
  }
  const consents = items.filter((i) => i.kind === 'consent');
  if (consents.length && input.send !== 'none') {
    for (const item of consents) {
      if (!item.consent_key || (await consentInForce(ctx.agency.id, input.memberId, String(item.consent_type), today))) continue;
      // Consents go through the one consent path; a refusal there (no approved wording, already waiting) is told, not hidden.
      await sendConsents(ctx, { member_id: input.memberId, forms: [String(item.consent_key)], delivery: input.send === 'kiosk' || input.send === 'visit' ? 'in_person' : 'send' }).catch((e) => { ifRefused(null)(e); problems.push(`${item.name}: ${(e as Error).message}`); });
    }
  }
  const name = input.name ?? (packet ? String(packet.name) : items[0]!.name);
  let assignment = await createRecord(ctx, 'form_assignment', sys({ name, member_id: input.memberId, episode_id: input.episodeId ?? null, packet_id: packet?.id ?? null, status: 'open', due_date: due, reminder_days: input.reminderDays ?? packet?.reminder_days ?? null, items, language, sent_how: SENT_WORDS[input.send], source_key: input.sourceKey ?? null }), { system: true });
  const link = input.send === 'none' || input.send === 'portal' || input.send === 'visit' ? null : await assignmentLink(ctx, assignment.id, input.send === 'kiosk' ? 0 : 14);
  if (input.send === 'email' || input.send === 'text' || input.send === 'portal') {
    const answer = await tellMember(ctx, member.id, assignment.id, input.send === 'text' ? 'sms' : input.send === 'email' ? 'email' : 'either', link?.path ?? null);
    // On the member website the forms are there with or without a notice.
    if (!answer.sent && input.send !== 'portal') problems.push(notSent(answer));
  }
  await refreshAssignments(ctx, input.memberId);
  assignment = await getRecord(ctx, 'form_assignment', assignment.id);
  return { assignment, link: link && (input.send === 'link' || input.send === 'kiosk') ? link : link ? { path: '', code: link.code } : null, problems };
}
const SENT_WORDS: Record<SendHow, string> = { none: 'Not sent', portal: 'Member website', link: 'Link', email: 'Email', text: 'Text message', kiosk: 'This device', visit: 'Video visit' };

/** A new private link for an assignment. 0 days is a hand-over on this device, good for two hours. */
export async function assignmentLink(ctx: Ctx, id: string, days = 14): Promise<{ path: string; code: string | null }> {
  assertCan(ctx, 'forms.assign');
  const a = await getRecord(ctx, 'form_assignment', id);
  if (a.status !== 'open') throw badRequest('This assignment is closed.');
  const checks = await query<{ check: string }>(`select f.rules->>'linkCheck' as check from o_form_response r join o_form_definition f on f.id = r.form_id where r.agency_id = $1 and r.id = any($2::uuid[])`, [ctx.agency.id, (a.items as AssignmentItem[]).map((i) => i.response_id).filter(Boolean)]);
  // The strictest check any of its forms asks for. On a handed-over device staff already see who holds it.
  const check = days === 0 ? 'none' : checks.some((c) => c.check === 'code') ? 'code' : checks.some((c) => c.check === 'dob') ? 'dob' : 'none';
  const token = randomBytes(32).toString('base64url');
  const code = await openLink(ctx, { token, kind: 'assignment', targetId: id, check, memberId: String(a.member_id), kiosk: days === 0, expires: new Date(now().getTime() + (days ? days * 86_400_000 : 2 * 3_600_000)) });
  return { path: `/form/${token}`, code };
}

/** Assigned forms on the member's own screen in a video visit, where staff confirmed who they are: no second check, good for two hours, and a link sent earlier still works. */
export async function visitFormLink(ctx: Ctx, assignment: { id: string; member_id: string }): Promise<string> {
  assertCan(ctx, 'forms.assign'); const token = randomBytes(32).toString('base64url');
  await openLink(ctx, { token, kind: 'assignment', targetId: assignment.id, check: 'none', memberId: assignment.member_id, beside: true, expires: new Date(now().getTime() + 2 * 3_600_000) });
  return `/form/${token}`;
}

/** A neutral notice: that there are forms, and where. No name of a form and nothing about health. Every rule about whether it may go (agreement to the
 *  channel, STOP, safety hold, quiet hours) is the shared send's. Without a private link it only says that something waits on the member website. */
async function tellMember(ctx: Ctx, memberId: string, assignmentId: string, channel: 'sms' | 'email' | 'either', path: string | null, key?: string): Promise<SendAnswer> {
  const url = path ? `${publicBaseUrl()}${path}` : null;
  return sendToPerson({
    agencyId: ctx.agency.id, userId: isSystem(ctx) ? null : ctx.user.id, to: { memberId }, channel, about: { object: 'form_assignment', id: assignmentId }, key,
    ...(url ? { use: 'form_request' as const, words: { en: `You have forms to complete: ${url}`, es: `Tiene formularios por completar: ${url}` }, subject: { en: 'Forms to complete', es: 'Formularios por completar' },
      mail: { en: mailIn('en', 'You have forms to complete', `${ctx.agency.name} asks you to complete some forms. You can do it on your phone or computer.`, button('Open forms', url, true), 'Need help with them? Please call us.'), es: mailIn('es', 'Tiene formularios por completar', `${ctx.agency.name} le pide completar unos formularios. Puede hacerlo en su teléfono o computadora.`, button('Abrir formularios', url, true), '¿Necesita ayuda? Llámenos.') } } : { use: 'member_notice' as const, count: 1 }),
  });
}

export async function cancelAssignment(ctx: Ctx, id: string): Promise<RecordRow> {
  assertCan(ctx, 'forms.assign');
  const a = await getRecord(ctx, 'form_assignment', id);
  if (a.status !== 'open') throw badRequest('This assignment is closed.');
  return withdraw(ctx, a, 'Canceled');
}
/** Ends an assignment: its link stops working, and the forms of it that nobody sent in are taken away, so that nothing keeps asking. */
async function withdraw(ctx: Ctx, a: { id: string; items?: unknown }, reason: string): Promise<RecordRow> {
  const id = a.id;
  for (const item of (a.items ?? []) as AssignmentItem[]) {
    if (!item.response_id) continue;
    const [draft] = await query(`select 1 from o_form_response where agency_id = $1 and id = $2 and status = 'draft' and deleted_at is null`, [ctx.agency.id, item.response_id]);
    if (draft) await deleteRecord(ctx, 'form_response', item.response_id, { system: true, reason });
  }
  await query(`delete from form_link where agency_id = $1 and kind = 'assignment' and target_id = $2`, [ctx.agency.id, id]);
  await closeTask(ctx, `form_assignment:${id}:overdue`);
  return updateRecord(ctx, 'form_assignment', id, sys({ status: 'cancelled' }), { system: true, reason });
}

/** A closed case or a death ends what was asked of the member. With a case given, forms of another case that is still open are left alone. */
export async function cancelMemberAssignments(ctx: Ctx, memberId: string, reason: string, episodeId?: string): Promise<number> {
  const other = episodeId ? (await query(`select 1 from o_episode where agency_id = $1 and member_id = $2 and id <> $3 and deleted_at is null and coalesce(stage, '') not in ('closed', 'closing') limit 1`, [ctx.agency.id, memberId, episodeId])).length > 0 : false;
  const open = await query<{ id: string; items: AssignmentItem[] }>(`select id, items from o_form_assignment where agency_id = $1 and member_id = $2 and status = 'open' and deleted_at is null and ($3::uuid is null or episode_id = $3 or (episode_id is null and not $4))`, [ctx.agency.id, memberId, episodeId ?? null, other]);
  for (const a of open) await withdraw(ctx, a, reason);
  return open.length;
}

export async function memberAssignments(ctx: Ctx, memberId: string) {
  await getRecord(ctx, 'member', memberId);
  assertCan(ctx, 'form_assignment.view');
  const rows = await query<RecordRow>(`select id, number, name, status, due_date::text as due_date, items, sent_how, language from o_form_assignment where agency_id = $1 and member_id = $2 and deleted_at is null order by status = 'open' desc, due_date nulls last, created_at desc limit 100`, [ctx.agency.id, memberId]);
  const today = agencyToday(ctx);
  return { today, assignments: await Promise.all(rows.map(async (a) => ({ ...a, items: await itemStates(ctx.agency.id, memberId, (a.items ?? []) as AssignmentItem[], today) }))) };
}

// ---------- By itself ----------

interface PacketRow { id: string; agency_id: string; name: string; program_id: string | null; triggers: { case_opened?: boolean; every_days?: number | null } | null; schedule: { points?: Array<{ label: string; months: number }> } | null }
const packets = (agencyId: string) => query<PacketRow>(`select id, agency_id, name, program_id, triggers, schedule from o_form_packet where agency_id = $1 and status = 'active' and deleted_at is null`, [agencyId]);

/** What cannot be assigned by a rule becomes a task for the care manager, never silence. */
async function orTask(ctx: Ctx, what: string, memberId: string, episodeId: string | null, sourceKey: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
    await audit({ agencyId: ctx.agency.id, userName: 'Automatic', action: 'create', object: 'form_assignment', recordLabel: what, summary: 'Forms were assigned by a rule' });
  } catch (e) {
    ifRefused(null)(e);
    const [member] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_member where id = $1 and agency_id = $2`, [memberId, ctx.agency.id]);
    await createTask(ctx, { subject: `Assign by hand: ${what}`, short: 'Assign the form by hand', description: (e as Error).message, assignee_id: member?.care_manager_id ?? null, member_id: memberId, episode_id: episodeId, type: 'follow_up', source: 'Form packet', source_key: `form_packet:${sourceKey}`, words: true });
  }
}
async function auto(ctx: Ctx, packet: PacketRow, memberId: string, episodeId: string | null, sourceKey: string): Promise<void> {
  const [forStaff] = await query(`select 1 from o_form_packet p, jsonb_array_elements(p.items) i join o_form_definition f on f.id = (i->>'form_id')::uuid where p.id = $1 and not ('member' = any(f.who_may_fill))`, [packet.id]);
  await orTask(ctx, packet.name, memberId, episodeId, sourceKey, () => assign(ctx, { memberId, packetId: packet.id, episodeId, send: forStaff ? 'none' : 'portal', sourceKey }));
}

/** A booked visit asks the member for what its type requires and is not on file yet. The appointment type holds the only list. */
async function forVisit(ctx: Ctx, event: RecordRow): Promise<void> {
  // Read fresh: the system's copy of the agency may be a minute old.
  if (!(await settingsNow(ctx.agency.id)).sendOnBooking) return;
  const memberId = String(event.member_id); const today = agencyToday(ctx);
  const needs = (await visitNeeds(ctx, event as unknown as EventRow, memberId)).filter((n) => !n.done);
  const items: AssignmentItem[] = [];
  for (const need of needs) {
    if (need.kind === 'form') {
      const [f] = await query(`select 1 from o_form_definition where agency_id = $1 and id = $2 and status = 'published' and 'member' = any(who_may_fill)`, [ctx.agency.id, need.key]);
      if (f) items.push({ kind: 'form', name: need.label, required: true, form_id: need.key });
    } else if (need.kind === 'consent') {
      const form = (await allForms(ctx.agency.id)).find((c) => c.consent_type === need.key && c.active);
      items.push({ kind: 'consent', name: need.label, required: true, consent_type: need.key, consent_key: form?.key });
    }
  }
  if (!items.length) return;
  const starts = dayIn(ctx.agency.timezone, new Date(event.start_at as string));
  const due = addDays(starts, -1) < today ? today : addDays(starts, -1);
  const sourceKey = `visit:${event.id}`;
  await orTask(ctx, 'Forms for a booked visit', memberId, (event.episode_id as string | null) ?? null, sourceKey, () => assign(ctx, { memberId, needs: items, name: 'Forms for your visit', episodeId: (event.episode_id as string | null) ?? null, dueDate: due, send: 'portal', sourceKey }));
}

onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object === 'consent' && type !== 'deleted' && record.member_id) return void (await refreshAssignments(await systemCtx(ctx.agency.id), String(record.member_id)).catch(logFailure('Form assignments')));
  const visit = object === 'calendar_event' && record.kind === 'appointment';
  if (type !== 'created' || !record.member_id || (object !== 'episode' && !visit)) return;
  const sc = await systemCtx(ctx.agency.id);
  if (holding(sc.agency, 'clinical') !== 'held') return;
  if (visit) return void (await forVisit(sc, record).catch(logFailure('Forms for a booked visit')));
  for (const packet of await packets(ctx.agency.id)) {
    if (packet.triggers?.case_opened && (!packet.program_id || packet.program_id === record.program_id)) await auto(sc, packet, String(record.member_id), record.id, `${packet.id}:episode:${record.id}`).catch(logFailure('Form packet rule'));
  }
});

/** The daily round: repeats, time points, reminders, and one task for what is overdue. */
export async function runFormJobs(agencyId: string): Promise<{ assigned: number; reminded: number; overdue: number }> {
  const out = { assigned: 0, reminded: 0, overdue: 0 };
  const ctx = await systemCtx(agencyId); const today = agencyToday(ctx);
  if (holding(ctx.agency, 'clinical') !== 'held') return out;
  const count = async () => Number((await query<{ n: string }>(`select count(*) as n from o_form_assignment where agency_id = $1`, [agencyId]))[0]!.n);
  const before = await count();
  for (const packet of await packets(agencyId)) {
    const every = packet.triggers?.every_days; const points = packet.schedule?.points ?? [];
    if (!every && !points.length) continue;
    const cases = await query<{ id: string; member_id: string; opened: string }>(`select id, member_id, coalesce(enrolled_on, agency_day($1, created_at))::text as opened from o_episode where agency_id = $1 and deleted_at is null and coalesce(stage, '') not in ('closed', 'closing') and ($2::uuid is null or program_id = $2)`, [agencyId, packet.program_id]);
    for (const c of cases) {
      if (every) {
        const [recent] = await query(`select 1 from o_form_assignment where agency_id = $1 and packet_id = $2 and member_id = $3 and deleted_at is null and agency_day($1, created_at) > $4::date`, [agencyId, packet.id, c.member_id, addDays(today, -every)]);
        if (!recent) await auto(ctx, packet, c.member_id, c.id, `${packet.id}:every:${c.id}:${today}`);
      }
      for (const point of points) {
        const due = addMonths(c.opened, point.months);
        // Asked from the day it is due, for two weeks, so a missed night does not lose a point and old cases are not flooded.
        if (due <= today && today < addDays(due, 14)) await auto(ctx, packet, c.member_id, c.id, `${packet.id}:point:${c.id}:${point.months}`);
      }
    }
  }
  out.assigned = (await count()) - before;
  const open = await query<{ id: string; number: string; member_id: string; episode_id: string | null; due_date: string | null; reminder_days: number | null; last: string; sent_how: string }>(`select id, number, member_id, episode_id, due_date::text as due_date, reminder_days, coalesce(reminded_on, agency_day($1, created_at))::text as last, sent_how from o_form_assignment where agency_id = $1 and status = 'open' and deleted_at is null`, [agencyId]);
  for (const a of open) {
    const member = await getRecord(ctx, 'member', a.member_id, { system: true });
    const how = a.sent_how === SENT_WORDS.text || a.sent_how === SENT_WORDS.email || a.sent_how === SENT_WORDS.portal;
    if (how && a.reminder_days && addDays(a.last, a.reminder_days) <= today) {
      // A reminder points to the member website: the private link itself is not kept, only its hash.
      await tellMember(ctx, a.member_id, a.id, 'either', null, `${a.id}:${today}`).then((r) => { if (r.sent) out.reminded += 1; }, logFailure('Form reminder'));
      await updateRecord(ctx, 'form_assignment', a.id, sys({ reminded_on: today }), { system: true, quiet: true });
    }
    if (a.due_date && a.due_date < today) {
      await createTask(ctx, { subject: 'Remind the member about the overdue forms', short: 'Remind about the forms', lines: [['Form packet', String(a.number)]], assignee_id: (member.care_manager_id as string | null) ?? null, member_id: a.member_id, episode_id: a.episode_id, type: 'follow_up', due_date: today, source: 'Form packet', source_key: `form_assignment:${a.id}:overdue` });
      out.overdue += 1;
    }
  }
  return out;
}

