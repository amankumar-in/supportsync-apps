// One contact log for leads, contacts, organizations and opportunities (precedent: Salesforce "Log a Call", HubSpot activities).
// A call says how it went and when to try again, one entry can belong to several records, and the date of the next step becomes the
// follow-up of the record, which is a task. On a lead the entries are contact attempts, and become the member's when it is converted.
import { hasRole } from '../../platform/by-role.js';
import { heldAbout, sayHeld } from '../../platform/holds.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayOfValue } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, badRequest, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, getRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { memberDetailsIn } from './partner-notes.js';

registerDdl(
  `create table if not exists activity_link (activity_id uuid not null references activity(id) on delete cascade, agency_id uuid not null, object text not null, record_id uuid not null, primary key (activity_id, object, record_id))`,
  `create index if not exists activity_link_record_idx on activity_link (agency_id, object, record_id)`,
);

export const CRM_OBJECTS = ['lead', 'contact', 'organization', 'opportunity'];
const CONTACTS = ['call', 'email', 'sms', 'meeting', 'visit', 'presentation', 'letter'];
/** What a person may say about an entry. Marks such as "sent automatically" are the software's own. */
const META = ['direction', 'outcome', 'minutes', 'next_on'] as const;
export interface LogInput { type: string; subject?: string | null; body?: string | null; occurredAt?: string; meta?: Record<string, unknown>; also?: Array<{ object: string; id: string }>; next_on?: string | null; hold?: boolean }

/** Partner records, and leads that are organizations, are read by people without care access. */
const isPartner = (object: string, record: RecordRow) => object !== 'lead' ? CRM_OBJECTS.includes(object) : record.type === 'partner';
export const mayClear = async (ctx: Ctx) => ctx.can('compliance.manage') && (hasRole(ctx, 'privacy_officer') || (await officerFor(ctx.agency.id)) === ctx.user.id);
const noteKey = (id: string) => `crm_note:${id}`;

/** Before an entry is saved: what it may say, and which records it belongs to. Returns the marks to keep. */
export async function checkEntry(ctx: Ctx, object: string, record: RecordRow, input: LogInput): Promise<Record<string, unknown>> {
  if (!CRM_OBJECTS.includes(object)) return input.meta ?? {};
  const meta: Record<string, unknown> = Object.fromEntries(META.filter((k) => input.meta?.[k] !== undefined && input.meta[k] !== null && input.meta[k] !== '').map((k) => [k, input.meta![k]]));
  if (meta.outcome && !(await picklistOptions(ctx.agency.id, 'outreach_outcome')).some((o) => o.value === meta.outcome && o.active !== false)) throw fieldError('outcome', 'Choose an outcome from the list.');
  if (meta.direction && !['out', 'in'].includes(String(meta.direction))) throw fieldError('direction', 'Choose incoming or outgoing.');
  if (meta.minutes !== undefined && !(Number(meta.minutes) >= 0 && Number(meta.minutes) <= 600)) throw fieldError('minutes', 'Enter 0 to 600 minutes.');
  if (input.next_on && input.next_on < agencyToday(ctx)) throw fieldError('next_on', 'Choose today or a later date.');
  if (input.next_on) meta.next_on = input.next_on;
  if (isPartner(object, record)) {
    const found = await memberDetailsIn(ctx.agency.id, input.subject, input.body);
    if (found.length && !input.hold) throw fieldError('body', `This may contain ${found.join(' and ')}. Remove it, or ask the privacy officer.`);
    if (found.length) meta.held = found;
  }
  for (const other of input.also ?? []) { if (!CRM_OBJECTS.includes(other.object)) throw badRequest('An entry must belong to a lead, contact, organization, or opportunity.'); await getRecord(ctx, other.object, other.id); }
  return meta;
}

const FOLLOW: Record<string, string> = { lead: 'next_follow_up', contact: 'next_follow_up', organization: 'next_follow_up', opportunity: 'next_step_date' };

/** After an entry is saved: its other records, the review of a held note, and the next step. */
export async function afterEntry(ctx: Ctx, object: string, record: RecordRow, id: string, input: LogInput, meta: Record<string, unknown>): Promise<void> {
  if (!CRM_OBJECTS.includes(object)) return;
  for (const other of input.also ?? []) if (other.id !== record.id) await query(`insert into activity_link (activity_id, agency_id, object, record_id) values ($1,$2,$3,$4) on conflict do nothing`, [id, ctx.agency.id, other.object, other.id]);
  if (meta.held) await createTask(ctx, { subject: 'Check a partner note that may hold member details', short: 'Check a partner note', assignee_id: await officerFor(ctx.agency.id), due_date: agencyToday(ctx), source: 'crm', source_key: noteKey(id), links: { [`${object}_id`]: record.id } });
  const contact = CONTACTS.includes(input.type); let next = input.next_on ?? null;
  // A partner with a visit rhythm gets the next visit planned from this one.
  if (contact && !next && object === 'organization' && ['visit', 'meeting', 'presentation'].includes(input.type) && Number(record.visit_every_days) > 0) {
    const due = addDays(dayOfValue(ctx.agency.timezone, input.occurredAt ?? now())!, Number(record.visit_every_days)); const planned = record.next_follow_up ? dayOfValue(ctx.agency.timezone, record.next_follow_up) : null;
    if (due >= agencyToday(ctx) && (!planned || planned <= agencyToday(ctx))) next = due;
  }
  if (next) await updateRecord(ctx, object, record.id, { [FOLLOW[object]!]: next }, { system: true });
}

/** An entry as this person may read it: a note that waits for the privacy officer is read by its writer and by them. */
export const readable = <T extends { body?: unknown; subject?: unknown; user_id?: unknown; meta?: unknown }>(ctx: Ctx, may: boolean, entry: T): T => {
  const held = (entry.meta as { held?: string[] } | null)?.held; if (!held) return entry;
  return may || entry.user_id === ctx.user.id ? { ...entry, meta: { ...(entry.meta as object), may_clear: may } } : { ...entry, subject: null, body: null, meta: { held } };
};

defineAction({
  name: 'review_partner_note', title: 'Review partner note', effect: 'change', permission: ['compliance.manage'],
  description: 'Decides on a note on a partner record that seems to hold member details: keep it as it is, or remove it.',
  input: z.object({ entry_id: z.uuid().describe('The entry on the timeline'), decision: z.enum(['keep', 'remove']).describe('Keep the note as it is, or remove it') }),
  run: async (ctx, i) => {
    if (!(await mayClear(ctx))) throw forbidden('The privacy officer decides on this note.');
    const [entry] = await query<{ id: string; object: string; record_id: string; meta: Record<string, unknown> }>(`select id, object, record_id, meta from activity where id = $1 and agency_id = $2 and deleted_at is null`, [i.entry_id, ctx.agency.id]);
    if (!entry?.meta?.held) throw notFound('Note');
    // Removing takes the words away for good, so a hold on the whole agency stops it.
    const holds = i.decision === 'remove' ? await heldAbout(ctx.agency.id, { memberId: null }) : []; if (holds.length) throw conflict(sayHeld(ctx, holds));
    if (i.decision === 'keep') await query(`update activity set meta = meta - 'held', updated_at = $2 where id = $1`, [entry.id, now()]);
    else await query(`update activity set deleted_at = $2, body = null, subject = null, meta = meta - 'rich' where id = $1`, [entry.id, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'activity', object: entry.object, recordId: entry.record_id, summary: i.decision === 'keep' ? 'Released a note held for review' : 'Removed a note that contained member details', ip: ctx.ip });
    await closeTask(ctx, noteKey(entry.id));
    return { ok: true };
  },
});

const METHOD: Record<string, string> = { call: 'phone', sms: 'text', email: 'email', meeting: 'in_person', visit: 'in_person', letter: 'mail' };
/** The attempts made before conversion, as outreach attempts of the member, so they count toward what the program asks for. Returns the entries used. */
export async function carryAttempts(ctx: Ctx, leadId: string, memberId: string, referralId: string): Promise<string[]> {
  const rows = await query<{ id: string; type: string; body: string | null; subject: string | null; meta: Record<string, unknown> | null; occurred_at: Date; user_id: string | null }>(
    `select id, type, body, subject, meta, occurred_at, user_id from activity where agency_id = $1 and object = 'lead' and record_id = $2 and deleted_at is null and type = any($3) and meta->>'outcome' is not null and coalesce(meta->>'direction', 'out') = 'out' order by occurred_at`, [ctx.agency.id, leadId, Object.keys(METHOD)]);
  for (const r of rows) {
    const comment = [r.subject, r.body].filter(Boolean).join('\n') || (r.meta!.outcome === 'declined' ? 'Declined while a lead.' : null);
    await createRecord(ctx, 'outreach_attempt', {
      member_id: memberId, referral_id: referralId, attempted_at: r.occurred_at.toISOString(), method: METHOD[r.type], outcome: r.meta!.outcome, duration_minutes: r.meta!.minutes ?? null, staff_id: r.user_id, comment,
      // Made before the person was a member, so nobody is charged for it until someone decides otherwise.
      billable: false, not_billable_reason: 'member_not_eligible_on_the_date', source: 'lead',
    }, { system: true });
  }
  return rows.map((r) => r.id);
}

defineAction({
  name: 'lead_outreach_progress', title: 'Attempts to reach a lead', effect: 'read', permission: ['lead.view'],
  description: 'How many tries to reach a lead are logged, how many its program asks for, and the earliest day for the next one.',
  input: z.object({ lead_id: z.uuid().describe('The lead.') }),
  run: async (ctx, i) => {
    const lead = await getRecord(ctx, 'lead', i.lead_id);
    if (!lead.program_id) return { done: 0, required: null, next_after: null };
    const today = agencyToday(ctx);
    const [needed, apart] = await Promise.all([ruleFor(query, ctx.agency.id, lead, 'outreach_attempts', today), ruleFor(query, ctx.agency.id, lead, 'outreach_spacing_days', today)]);
    const [tries] = await query<{ n: number; last: Date | null }>(`select count(*)::int as n, max(occurred_at) as last from activity where agency_id = $1 and object = 'lead' and record_id = $2 and deleted_at is null and type = any($3) and meta->>'outcome' is not null and coalesce(meta->>'direction', 'out') = 'out'`, [ctx.agency.id, lead.id, Object.keys(METHOD)]);
    const required = ruleNumber(needed); const days = ruleNumber(apart);
    const next = days && tries!.last && required && tries!.n < required ? addDays(dayOfValue(ctx.agency.timezone, tries!.last)!, days) : null;
    return { done: tries!.n, required, next_after: next && next > today ? next : null };
  },
});
