// What a person needs in hand to do a task: whom to call and the number, the visit, the stay, the question to ask, and the page where the work is done.
// It is read from the records the task is about, with the access of whoever asks, and nothing is kept on the task. A record they may not open adds no line.
// Precedent: Epic In Basket, where a message shows the part of the chart it is about beside it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { labeller } from '../health-exchange/collect.js';

interface Fact { label: string; value: string; /** A number to press. */ phone?: string; to?: string }
export interface Needs { facts: Fact[]; /** The page where the work is done, named by what happens there. */ open: { label: string; to: string } | null; /** Medications were listed: the screen says that restricted ones are left out. */ medications: boolean }

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const day = (v: unknown): string | null => { const s = v instanceof Date ? v.toISOString().slice(0, 10) : text(v)?.slice(0, 10); return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? usDay(s) : null; };
const fact = (label: string, value: string | null, more: Partial<Fact> = {}): Fact[] => (value ? [{ label, value, ...Object.fromEntries(Object.entries(more).filter(([, v]) => v)) }] : []);
/** A task about medicine, whoever wrote it: the words a person uses for it. */
const MEDICINE = /\b(pharmac|refill|prescription|medication|medicine)/i;

async function taskNeeds(ctx: Ctx, input: { task_id: string }): Promise<Needs> {
  assertCan(ctx, 'task.view');
  const task = await getRecord(ctx, 'task', input.task_id);
  const see = async (object: string, id: unknown): Promise<RecordRow | null> => (typeof id === 'string' && id && ctx.can(`${object}.view`) ? getRecord(ctx, object, id).catch(ifMissing(null)) : null);
  const name = (r: RecordRow, key: string) => text((r._labels as Record<string, string | null> | undefined)?.[key]);
  const label = await labeller(ctx.agency.id); const member = text(task.member_id);
  const [kind, id, step] = String(task.source_key ?? '').split(':');
  const facts: Fact[] = []; let open: Needs['open'] = null; let medications = false;

  if (kind === 'calendar_event') {
    const visit = await see('calendar_event', id);
    if (visit) {
      facts.push(...fact('Reason missed', visit.no_show_reason ? label('appointment_no_show_reason', visit.no_show_reason) : null));
      // Somebody may have booked it again already.
      const later = member ? (await listRecords(ctx, 'calendar_event', { filters: [{ field: 'member_id', op: 'eq', value: member }, { field: 'kind', op: 'eq', value: 'appointment' }, { field: 'status', op: 'in', value: ['scheduled', 'confirmed'] }, { field: 'start_at', op: 'gt', value: now().toISOString() }], sort: [{ field: 'start_at', dir: 'asc' }], pageSize: 1 })).records[0] : null;
      if (later) facts.push(...fact('Next visit', new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(String(later.start_at))), { to: `/calendar?event=${String(later.id)}` }));
      open = { label: 'Open visit', to: `/calendar?event=${String(visit.id)}` };
    }
  } else if (kind === 'transition') {
    const stay = await see('transition_event', id);
    if (stay) {
      const place = await see('organization', stay.facility_organization_id);
      facts.push(...fact('Facility', text(stay.facility) ?? name(stay, 'facility_organization_id')), ...fact('Facility phone', text(place?.phone), { phone: text(place?.phone) ?? undefined }),
        ...(stay.discharge_date ? fact('Discharged', day(stay.discharge_date)) : fact('Admitted', day(stay.admit_date))), ...fact('Reason', text(stay.reason)), ...(step === 'visit' ? fact('Provider', text(stay.visit_provider)) : []));
      open = { label: step === 'screen' ? 'Screen for risk' : 'Open transition', to: `/clinical/hospital-follow-ups/${String(stay.id)}` };
    }
  } else if (kind === 'outside_record') {
    const record = await see('outside_record', id);
    if (record) {
      facts.push(...fact('From', text(record.author) ?? text(record.sender)), ...fact('Received', day(record.received_at)), ...(Number(record.to_review) > 0 ? fact('To review', count(Number(record.to_review), 'entry', 'entries')) : []));
      open = { label: 'Review record', to: `/clinical/outside-records/${String(record.id)}` };
    }
  } else if (kind === 'referral_out') {
    const sent = await see('referral_out', id);
    if (sent) {
      const org = await see('organization', sent.organization_id); const person = await see('contact', sent.contact_id); const phone = text(sent.contact_phone) ?? text(person?.phone) ?? text(org?.phone);
      facts.push(...fact('Service', sent.service ? label('referral_out_service', sent.service) : null), ...fact('Sent to', text(sent.organization_name) ?? text(org?.name)), ...fact('Contact', text(sent.contact_name) ?? name(sent, 'contact_id')), ...fact('Phone', phone, { phone: phone ?? undefined }), ...fact('Sent', day(sent.sent_on)));
      open = { label: 'Open referral', to: `/referrals-out/${String(sent.id)}` };
    }
  } else if (kind === 'authorization') {
    const auth = id === 'episode' ? null : await see('authorization', id); const payerId = auth?.payer_id;
    if (auth) {
      const payer = await see('payer', payerId); const total = Number(auth.units_authorized ?? 0);
      facts.push(...fact('Health plan', text(payer?.name) ?? name(auth, 'payer_id')), ...fact('Plan phone', text(payer?.phone), { phone: text(payer?.phone) ?? undefined }), ...fact('Authorization ends', day(auth.end_date)), ...(total > 0 ? fact('Units used', `${Number(auth.units_used ?? 0)} of ${total}`) : []));
      open = { label: 'Open authorization', to: `/o/authorization/${String(auth.id)}` };
    } else if (id === 'episode' && member && await see('episode', step)) open = { label: 'Open case', to: `/o/member/${member}?tab=case` };
  } else if (kind === 'todo' && step === 'ask' && member && await see('member', member)) {
    const [todo] = await query<{ question: string | null; detail: string | null; episode_id: string | null }>(`select question, detail, episode_id from portal_todo where agency_id = $1 and id = $2 and member_id = $3`, [ctx.agency.id, id, member]);
    if (todo && (!todo.episode_id || await see('episode', todo.episode_id))) facts.push(...fact('To ask', String(task.subject ?? '').includes((text(todo.question) ?? '').slice(0, 60).replace(/\.$/, '')) ? null : text(todo.question)), ...fact('Details', text(todo.detail)));
  }

  if (member && MEDICINE.test(String(task.subject ?? '')) && await see('member', member)) {
    const [chosen] = ctx.can('rx_member_pharmacy.view') ? (await listRecords(ctx, 'rx_member_pharmacy', { filters: [{ field: 'member_id', op: 'eq', value: member }], sort: [{ field: 'is_primary', dir: 'desc' }], pageSize: 1 })).records : [];
    const taken = ctx.can('medication.view') ? (await listRecords(ctx, 'medication', { filters: [{ field: 'member_id', op: 'eq', value: member }, { field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 25 })).records : null;
    const pharmacy = await see('rx_pharmacy', chosen?.pharmacy_id); const phone = text(pharmacy?.phone);
    const said = [...new Set((taken ?? []).map((m) => text(m.pharmacy)).filter((x): x is string => Boolean(x)))];
    if (/pharmac|refill|prescription/i.test(String(task.subject))) facts.push(...fact('Pharmacy', text(pharmacy?.name) ?? (said.join(', ') || (taken ? 'None on file' : null)), { to: pharmacy || said.length ? undefined : `/o/member/${member}?tab=chart-health` }), ...fact('Pharmacy phone', phone, { phone: phone ?? undefined }));
    if (taken) { medications = true; facts.push(...fact('Medications', taken.map((m) => [text(m.name), text(m.dose)].filter(Boolean).join(' ')).join(', ') || 'None on file', { to: `/o/member/${member}?tab=chart-health` })); }
  }

  // A task that somebody wrote and tied to an organization or a contact: the number stands on it.
  if (!facts.some((f) => f.phone)) for (const [object, key, word] of [['contact', 'contact_id', 'Contact'], ['organization', 'organization_id', 'Organization']] as const) {
    const who = await see(object, task[key]); const phone = text(who?.phone) ?? text(who?.mobile);
    if (who && phone) { facts.push(...fact(word, name(task, key)), ...fact(`${word} phone`, phone, { phone })); break; }
  }
  return { facts, open, medications };
}

defineAction({
  name: 'get_task_needs', title: 'See what a task needs', effect: 'read', permission: ['task.view'],
  description: 'What a person needs to do a task, read from the records it is about: whom to call and the number, the visit, the hospital stay, the question to ask or the authorization, and the page where the work is done.',
  input: z.object({ task_id: z.uuid().describe('The task.') }),
  run: taskNeeds,
});
