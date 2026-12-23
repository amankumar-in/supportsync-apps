// County-contracted services (parenting classes, county-referred counseling, domestic violence groups). A county referral says who may receive what, how many units and until when.
// A person checks each of those facts against the original before the referral is used; a later authorization is its next version (PROG-207 to PROG-213). Attendance is on the
// session's roster, units and invoice lines are decided on their own (PROG-214), and what goes to the county is a required report that a named person sends (PROG-222, PROG-223).
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { addDays, agencyDay, agencyToday, dayIn, zoneOf } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { ruleFor, ruleNumber } from './rules.js';
import { DV, planService } from './services-list.js';

registerDdl(
  `create table if not exists county_session (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, county_authorization_id uuid not null, member_id uuid not null, event_id uuid not null, on_date date not null, title text,
     units numeric not null default 0, invoice boolean, outside_dates boolean not null default false, note text, set_by text not null, set_by_name text not null, set_at timestamptz not null, unique (county_authorization_id, event_id))`,
  `create index if not exists county_session_member on county_session (agency_id, member_id)`,
);
type Q = HookContext['query'];
const SYS = { system: true } as const; const iso = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
/** What a person must have checked against the original document. */
export const TO_VERIFY = [{ key: 'service', label: 'Service' }, { key: 'people', label: 'People' }, { key: 'dates', label: 'Dates' }, { key: 'units', label: 'Units' }] as const;
const LOCKED = ['service', 'people', 'start_date', 'end_date', 'units'];

export async function checkCounty(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  const v = { ...(existing ?? {}), ...next } as Record<string, unknown>; const same = (k: string) => next[k] === undefined || String(iso(next[k]) ?? next[k] ?? '') === String(iso(existing?.[k]) ?? existing?.[k] ?? '');
  if (iso(v.end_date)! < iso(v.start_date)!) throw badRequest('End date can’t be before Start date.');
  // A verified authorization is what the county said. A change in it is the county's next version, not an edit.
  if (existing && existing.status !== 'received' && !ctx.system && LOCKED.some((k) => !same(k))) throw badRequest('The authorization is verified. Record the county’s change as a new version.');
  if (existing && existing.status !== 'received' && !ctx.system && next.member_id !== undefined && next.member_id !== existing.member_id) throw badRequest('The member of a verified referral can’t change.');
  for (const [k, label] of [['first_attempt_at', 'First attempt'], ['reached_at', 'Reached'], ['booked_at', 'Booked']] as const) if (next[k] && new Date(String(next[k])).getTime() > now().getTime() + 60_000) throw badRequest(`${label} can’t be in the future.`);
  if (!existing || next.received_at !== undefined || next.program_id !== undefined || next.payer_id !== undefined) {
    const received = dayIn(await zoneOf(ctx.query, ctx.agencyId), new Date(String(v.received_at ?? now().toISOString()))); const at = { program_id: v.program_id, payer_id: v.payer_id }; const days = async (key: string) => ruleNumber(await ruleFor(ctx.query, ctx.agencyId, at, key, received));
    const contact = await days('county_contact_days'); const booking = await days('county_booking_days'); next.contact_due = contact === null ? null : addDays(received, contact); next.booking_due = booking === null ? null : addDays(received, booking);
  }
}

const load = async (ctx: Ctx, id: string): Promise<RecordRow> => getRecord(ctx, 'county_authorization', id);
const id = z.uuid('County referral is required.').describe('The county referral.');

defineAction({
  name: 'accept_county_referral', title: 'Verify county referral', effect: 'change', permission: ['county_authorization.edit'], description: 'A person confirms that the service, the people, the dates and the units match the county’s original document. Then the referral can be used: the case opens and units can be counted.',
  input: z.object({ id, member_id: z.uuid().nullish().describe('The member the referral is for, when it is not on the referral yet.'), confirmed: z.array(z.enum(['service', 'people', 'dates', 'units'])).describe('Each part a person compared with the original. All four are needed.') }),
  run: async (ctx, i) => {
    const r = await load(ctx, i.id); if (r.status !== 'received') throw conflict('This referral is already verified.'); const left = TO_VERIFY.filter((x) => !i.confirmed.includes(x.key)); if (left.length) throw fieldError('confirmed', `Compare with the original: ${left.map((x) => x.label.toLowerCase()).join(', ')}.`);
    if (!r.document_id) throw badRequest('Attach the county’s original document first.'); const member = (r.member_id as string | null) ?? i.member_id ?? null; if (!member) throw fieldError('member_id', 'Member is required.'); await getRecord(ctx, 'member', member);
    const by = { by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString() };
    return atOnce(async () => {
      let episode = (r.episode_id as string | null) ?? null; const earlier = r.previous_id ? await getRecord(ctx, 'county_authorization', String(r.previous_id), SYS) : null; episode ??= (earlier?.episode_id as string | null) ?? null;
      if (!episode) { const [open] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and program_id = $3 and deleted_at is null and coalesce(stage, '') <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, member, r.program_id]); episode = open?.id ?? (await createRecord(ctx, 'episode', { member_id: member, program_id: r.program_id, payer_id: r.payer_id, service_key: r.service, stage: 'referral', engagement_status: 'pending' }, { ...SYS, reason: `County referral ${String(r.number)}` })).id; }
      await updateRecord(ctx, 'county_authorization', r.id, { member_id: member, episode_id: episode, status: 'active', verified: Object.fromEntries(TO_VERIFY.map((x) => [x.key, by])) }, { ...SYS, reason: 'Compared with the county’s document' });
      if (earlier) await updateRecord(ctx, 'county_authorization', earlier.id, { status: 'superseded' }, { ...SYS, reason: `Replaced by version ${Number(r.version)}` }); if (earlier) await recount(ctx, r.id);
      if (r.contact_due || !r.first_attempt_at) await createTask(ctx, { subject: `Contact the participant of county referral ${String(r.number)}`, member_id: member, episode_id: episode, assignee_id: (r.owner_id as string | null) ?? ctx.user.id, due_date: iso(r.contact_due), source: 'County referral', source_key: `county:${r.id}:contact` });
      return { id: r.id, episode_id: episode };
    });
  },
});

defineAction({
  name: 'revise_county_referral', title: 'Add county referral version', effect: 'change', permission: ['county_authorization.create'], description: 'Records a later authorization or extension from the county as the next version. The version in use stays in use until a person has verified the new one.',
  input: z.object({ id, units: z.number().min(0).describe('Authorized units in the new version.'), start_date: z.iso.date('Start date is required.').describe('Start date.'), end_date: z.iso.date('End date is required.').describe('End date.'), people: z.string().trim().min(1).max(300).optional().describe('Authorized people, when they changed.'), document_id: z.uuid('Original document is required.').describe('The county’s document.'), referral_number: z.string().trim().max(60).optional().describe('The county’s number, when it changed.') }),
  run: async (ctx, i) => {
    const r = await load(ctx, i.id); if (r.status !== 'active') throw conflict('Only the version in use can be followed by a new one.'); const [open] = await query(`select 1 from o_county_authorization where agency_id = $1 and previous_id = $2 and status = 'received' and deleted_at is null`, [ctx.agency.id, r.id]); if (open) throw conflict('A newer version is waiting to be verified.');
    const keep = Object.fromEntries(['member_id', 'episode_id', 'program_id', 'payer_id', 'service', 'source', 'client_number', 'worker_name', 'worker_phone', 'worker_email', 'reporting', 'owner_id', 'first_attempt_at', 'reached_at', 'booked_at', 'safe_contact_confirmed', 'safe_contact_on'].map((k) => [k, r[k] ?? null]));
    const made = await createRecord(ctx, 'county_authorization', { ...keep, people: i.people ?? r.people, units: i.units, start_date: i.start_date, end_date: i.end_date, document_id: i.document_id, referral_number: i.referral_number ?? r.referral_number, received_at: now().toISOString(), version: Number(r.version ?? 1) + 1, previous_id: r.id, status: 'received' }, SYS); return { id: made.id };
  },
});

defineAction({
  name: 'request_county_extension', title: 'Request extension', effect: 'change', permission: ['county_authorization.edit'], description: 'Records that the agency asked the county for more units or time. The authorized units do not change until the county approves.',
  input: z.object({ id, units: z.number().positive('Units requested is required.').describe('Units asked for on top of the present ones.'), end_date: z.iso.date().nullish().describe('The new end date asked for.') }),
  run: async (ctx, i) => { const r = await load(ctx, i.id); if (r.status !== 'active') throw conflict('This referral is not active.'); if (r.extension_status === 'requested') throw conflict('An extension is already with the county.'); await updateRecord(ctx, 'county_authorization', r.id, { extension_status: 'requested', extension_units: i.units, extension_end: i.end_date ?? null, extension_requested_on: agencyToday(ctx), extension_reference: null }, SYS); await createTask(ctx, { subject: `Record the county’s answer on the extension of ${String(r.number)}`, member_id: r.member_id as string, episode_id: r.episode_id as string | null, assignee_id: ctx.user.id, source: 'County referral', source_key: `county:${r.id}:extension` }); return { ok: true }; },
});
defineAction({
  name: 'record_county_extension_answer', title: 'Record county’s answer', effect: 'change', permission: ['county_authorization.edit'], description: 'Records the county’s answer on an extension. An approval becomes the next version of the referral, to be verified against the county’s document.',
  input: z.object({ id, approved: z.boolean().describe('Whether the county approved.'), reference: z.string().trim().min(1, 'County’s answer is required.').max(250).describe('Letter, email or call with its date.'), document_id: z.uuid().nullish().describe('The county’s approval document.') }),
  run: async (ctx, i) => {
    const r = await load(ctx, i.id); if (r.extension_status !== 'requested') throw conflict('No extension is waiting for an answer.'); if (i.approved && !i.document_id) throw fieldError('document_id', 'Original document is required.'); await closeTask(ctx, `county:${r.id}:extension`);
    await updateRecord(ctx, 'county_authorization', r.id, { extension_status: i.approved ? 'approved' : 'denied', extension_reference: i.reference }, SYS); if (!i.approved) return { version_id: null };
    const { runAction } = await import('../../platform/actions.js'); const made = (await runAction(ctx, 'revise_county_referral', { id: r.id, units: Number(r.units) + Number(r.extension_units), start_date: iso(r.start_date), end_date: iso(r.extension_end) ?? iso(r.end_date), document_id: i.document_id })) as { id: string }; return { version_id: made.id };
  },
});

// ---------- Units, session by session ----------

/** The first version of a chain. Units belong to the whole chain: a new version adds units, it does not start the count again. */
async function chain(agencyId: string, countyId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(`with recursive up as (select id, previous_id from o_county_authorization where agency_id = $1 and id = $2 union select c.id, c.previous_id from o_county_authorization c join up on c.id = up.previous_id or c.previous_id = up.id where c.agency_id = $1) select id from up`, [agencyId, countyId]); return rows.map((r) => r.id);
}
async function recount(ctx: Ctx, countyId: string): Promise<number> {
  const ids = await chain(ctx.agency.id, countyId); const [sum] = await query<{ n: number }>(`select coalesce(sum(units), 0)::float as n from county_session where agency_id = $1 and county_authorization_id = any($2::uuid[])`, [ctx.agency.id, ids]); const used = sum?.n ?? 0;
  for (const x of ids) { const r = await getRecord(ctx, 'county_authorization', x, SYS); if (Number(r.units_used ?? 0) !== used) await updateRecord(ctx, 'county_authorization', x, { units_used: used }, { ...SYS, reason: 'Units used in sessions' }); } return used;
}
export interface SessionLine { event_id: string; title: string; on: string; attendance: string | null; evidence: string | null; makeup: boolean; units: number | null; invoice: boolean | null; outside_dates: boolean; suggested: number | null; why: string }
/** Every session of the member in this program with its attendance as it stands on the roster, and the units and invoice line decided for it. */
export async function countyLedger(ctx: Ctx, countyId: string) {
  const r = await load(ctx, countyId); const ids = await chain(ctx.agency.id, r.id); const today = agencyToday(ctx);
  const rows = r.member_id ? await query<{ id: string; title: string; start_at: Date; entry: Record<string, any> }>(
    `select t.id, t.title, t.start_at, x as entry from o_calendar_event t cross join lateral jsonb_array_elements(coalesce(t.roster, '[]'::jsonb)) x where t.agency_id = $1 and t.deleted_at is null and t.is_group is true and t.rrule is null and x->>'member_id' = $2 and x->>'status' = 'enrolled' and (t.program_id is null or t.program_id = $3) and t.start_at <= $4 order by t.start_at`, [ctx.agency.id, r.member_id, r.program_id, now()]) : [];
  const kept = await query<{ event_id: string; units: number; invoice: boolean | null }>(`select event_id, units::float as units, invoice from county_session where agency_id = $1 and county_authorization_id = any($2::uuid[])`, [ctx.agency.id, ids]);
  const at = { program_id: r.program_id, payer_id: r.payer_id }; const noShow = await ruleFor(query, ctx.agency.id, at, 'no_show_units', today); const late = await ruleFor(query, ctx.agency.id, at, 'late_cancel_units', today);
  const lines: SessionLine[] = rows.map((x) => {
    const on = agencyDay(ctx, x.start_at) ?? today; const k = kept.find((s) => s.event_id === x.id); const a = (x.entry.attendance as string | null) ?? null; const rule = a === 'absent' ? noShow : a === 'excused' ? late : null;
    // Until the contract says otherwise a missed session uses no unit and makes no invoice line (PROG-224).
    const suggested = !a ? null : rule ? (rule.confirmed ? Number(rule.value ?? 0) : 0) : 1;
    return { event_id: x.id, title: x.title, on, attendance: a, evidence: (x.entry.evidence as string | null) ?? null, makeup: Boolean(x.entry.makeup_for), units: k ? k.units : null, invoice: k ? k.invoice : null, outside_dates: on < iso(r.start_date)! || on > iso(r.end_date)!, suggested, why: !a ? 'Attendance is not marked' : rule && !rule.confirmed ? 'Contract rule not confirmed' : '' };
  });
  const used = lines.reduce((n, l) => n + (l.units ?? 0), 0); return { authorized: Number(r.units ?? 0), used: Number(r.units_used ?? used), remaining: Number(r.units ?? 0) - Number(r.units_used ?? used), sessions: lines };
}
defineAction({ name: 'show_county_ledger', title: 'View units by session', effect: 'read', permission: ['county_authorization.view'], description: 'The units a county authorized, used and left, with the session that used each.', input: z.object({ id }), run: (ctx, i) => countyLedger(ctx, i.id) });
defineAction({
  name: 'set_county_session', title: 'Set units and invoice line', effect: 'change', permission: ['county_authorization.edit'], description: 'Sets how many units one session used, or whether it goes on the invoice. Each is set on its own; the attendance on the roster is not changed.',
  input: z.object({ id, event_id: z.uuid('Session is required.').describe('The group session.'), units: z.number().min(0).max(24).optional().describe('Units used.'), invoice: z.boolean().nullable().optional().describe('Whether the session goes on the invoice. Null: not decided.'), note: z.string().trim().max(300).optional().describe('Note.') }),
  run: async (ctx, i) => {
    const r = await load(ctx, i.id); if (!['active', 'closed'].includes(String(r.status))) throw conflict('Verify the referral first.'); if (r.status === 'closed') throw conflict('This referral is closed.'); const ledger = await countyLedger(ctx, r.id); const line = ledger.sessions.find((x) => x.event_id === i.event_id); if (!line) throw notFound('Session'); if (!line.attendance) throw badRequest('Mark attendance first.');
    if (i.units === undefined && i.invoice === undefined) throw badRequest('Units or invoice is required.'); const more = i.units === undefined ? 0 : i.units - (line.units ?? 0); if (more > 0 && ledger.used + more > ledger.authorized) throw fieldError('units', `${count(ledger.remaining, 'unit')} left. Request an extension from the county.`);
    if (i.invoice === true && line.outside_dates) throw fieldError('invoice', 'The session is outside the authorized dates. Billing reviews it first.');
    const ids = await chain(ctx.agency.id, r.id); const [had] = await query<{ id: string }>(`select id from county_session where agency_id = $1 and event_id = $2 and county_authorization_id = any($3::uuid[])`, [ctx.agency.id, i.event_id, ids]);
    if (had) await query(`update county_session set units = coalesce($3, units), invoice = case when $4 then $5 else invoice end, note = coalesce($6, note), set_by = $7, set_by_name = $8, set_at = $9 where agency_id = $1 and id = $2`, [ctx.agency.id, had.id, i.units ?? null, i.invoice !== undefined, i.invoice ?? null, i.note ?? null, ctx.user.id, ctx.user.name, now()]);
    else await query(`insert into county_session (agency_id, county_authorization_id, member_id, event_id, on_date, title, units, invoice, outside_dates, note, set_by, set_by_name, set_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [ctx.agency.id, r.id, r.member_id, i.event_id, line.on, line.title, i.units ?? 0, i.invoice ?? null, line.outside_dates, i.note ?? null, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'county_authorization', recordId: r.id, recordLabel: String(r.number), summary: `Session on ${usDay(line.on)}: ${[i.units !== undefined ? count(i.units, 'unit') : '', i.invoice !== undefined ? (i.invoice ? 'on the invoice' : i.invoice === false ? 'not on the invoice' : 'invoice not decided') : ''].filter(Boolean).join(', ')}`, ip: ctx.ip, userAgent: ctx.userAgent });
    const used = await recount(ctx, r.id); if (line.outside_dates) await createTask(ctx, { subject: `Review a session outside the dates of ${String(r.number)}`, member_id: r.member_id as string, episode_id: r.episode_id as string | null, source: 'County referral', source_key: `county:${r.id}:outside:${i.event_id}`, assignee_id: (r.owner_id as string | null) ?? ctx.user.id }); return { used, remaining: Number(r.units) - used };
  },
});

// ---------- Domestic violence groups ----------

defineAction({
  name: 'confirm_safe_contact', title: 'Confirm safe contact', effect: 'change', permission: ['dv.roster', 'county_authorization.edit'], description: 'Records that staff checked with the participant how it is safe to reach them. A message to a participant of a domestic violence group goes out only within 30 days of this check.',
  input: z.object({ id, safe: z.boolean().describe('Whether the contact on file is safe to use.') }),
  run: async (ctx, i) => { const r = await load(ctx, i.id); await updateRecord(ctx, 'county_authorization', r.id, { safe_contact_confirmed: i.safe, safe_contact_on: agencyToday(ctx) }, SYS); await closeTask(ctx, `county:${r.id}:safe_contact`); return { ok: true }; },
});
/** Which kind of group a member may be put in: survivor and accountability rosters are never mixed, and one is never used in place of the other (PROG-227). */
export async function dvGroupProblem(q: Q, agencyId: string, memberIds: string[], service: string | null, ask: 'both' | 'mixed' | 'missing' = 'both'): Promise<string | null> {
  if (!service || !DV.includes(service) || !memberIds.length) return null; const other = DV.find((x) => x !== service)!;
  const [bad] = ask === 'missing' ? [] : await q(`select 1 from o_county_authorization where agency_id = $1 and member_id = any($2::uuid[]) and service = $3 and status = 'active' and deleted_at is null limit 1`, [agencyId, memberIds, other]); if (bad) return `A participant is referred for ${planService(other)!.label}. The two groups are never mixed.`; if (ask === 'mixed') return null;
  const have = await q<{ member_id: string }>(`select distinct member_id from o_county_authorization where agency_id = $1 and member_id = any($2::uuid[]) and service = $3 and status = 'active' and deleted_at is null`, [agencyId, memberIds, service]); return have.length < new Set(memberIds).size ? `Every participant needs an active county referral for ${planService(service)!.label}.` : null;
}
/** Why a message about a domestic violence group may not go to a member now. */
export async function dvContactProblem(q: Q, agencyId: string, memberId: string, today: string): Promise<string | null> {
  const [r] = await q<{ ok: boolean | null; on: string | null }>(`select safe_contact_confirmed as ok, to_char(safe_contact_on, 'YYYY-MM-DD') as on from o_county_authorization where agency_id = $1 and member_id = $2 and service = any($3::text[]) and status = 'active' and deleted_at is null order by received_at desc limit 1`, [agencyId, memberId, DV]);
  return r && !(r.ok === true && r.on && r.on >= addDays(today, -30)) ? 'Safe contact is not confirmed for this participant in the last 30 days.' : null;
}

// ---------- Closing ----------

export const DEFAULT_CLOSING = ['Final progress report sent to the county', 'Attendance record complete', 'Certificate given or not earned', 'Last invoice sent'];
export async function closingSteps(agencyId: string, programId: unknown): Promise<string[]> { const [p] = await query<{ closing_steps: string | null }>(`select closing_steps from o_program where id = $1 and agency_id = $2`, [programId, agencyId]); const own = String(p?.closing_steps ?? '').split('\n').map((x) => x.trim()).filter(Boolean); return own.length ? own : DEFAULT_CLOSING; }
defineAction({
  name: 'close_county_referral', title: 'Close county referral', effect: 'change', permission: ['county_authorization.edit'], description: 'Closes a county referral once every step of the agency’s closing checklist is confirmed. Units are kept as they are; a participant who returns needs a new referral.',
  input: z.object({ id, done: z.array(z.string().max(200)).describe('The checklist steps a person confirmed, in their own words from the checklist.') }),
  run: async (ctx, i) => {
    const r = await load(ctx, i.id); if (r.status !== 'active') throw conflict('This referral is not active.'); const steps = await closingSteps(ctx.agency.id, r.program_id); const left = steps.filter((s) => !i.done.includes(s)); if (left.length) throw fieldError('done', `Still open: ${left.join('; ')}.`);
    await updateRecord(ctx, 'county_authorization', r.id, { status: 'closed', closed_on: agencyToday(ctx), closing_done: steps.map((s) => ({ step: s, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString() })) }, SYS); await closeTask(ctx, `county:${r.id}:contact`); return { ok: true };
  },
});
defineAction({
  name: 'show_county_referral', title: 'View county referral', effect: 'read', permission: ['county_authorization.view'], description: 'A county referral with its versions, units by session, contact dates and closing checklist.', input: z.object({ id }),
  run: async (ctx, i) => {
    const r = await load(ctx, i.id); const ids = await chain(ctx.agency.id, r.id); const versions = await query<{ id: string; number: string; version: number; status: string; units: number; start_date: string; end_date: string; received: string }>(`select id, number, version, status, units::float as units, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date, to_char(agency_day(agency_id, received_at), 'YYYY-MM-DD') as received from o_county_authorization where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null order by version desc`, [ctx.agency.id, ids]);
    const at = { program_id: r.program_id, payer_id: r.payer_id }; const today = agencyToday(ctx); const contact = await ruleFor(query, ctx.agency.id, at, 'county_contact_days', today); const booking = await ruleFor(query, ctx.agency.id, at, 'county_booking_days', today);
    return { record: r, versions, ledger: await countyLedger(ctx, r.id), to_verify: TO_VERIFY, clocks: { contact: { due: iso(r.contact_due), confirmed: contact?.confirmed ?? false, source: contact?.source ?? null }, booking: { due: iso(r.booking_due), confirmed: booking?.confirmed ?? false, source: booking?.source ?? null } }, closing: await closingSteps(ctx.agency.id, r.program_id), dv: DV.includes(String(r.service)), can_edit: ctx.can('county_authorization.edit'), today };
  },
});

// ---------- What goes to the county ----------

const REPORTS = [
  { figures: 'county_progress', name: 'Progress report', rule: 'county_report_days', sections: [{ key: 'progress', label: 'Progress', ai: 'words' }, { key: 'next', label: 'Next month' }] },
  { figures: 'county_attendance', name: 'Attendance exhibit', rule: 'county_report_days', sections: [{ key: 'notes', label: 'Notes' }] },
  { figures: 'county_invoice', name: 'Invoice evidence', rule: 'county_invoice_days', sections: [{ key: 'notes', label: 'Notes' }] },
] as const;
defineAction({
  name: 'start_county_reports', title: 'Schedule county reports', effect: 'change', permission: ['reports.build'], description: 'Puts the three monthly outputs for a county on the schedule of required reports: the progress report, the attendance exhibit and the invoice evidence. Their due dates come from the program’s rules and say when the contract has not confirmed them. A named person sends each one.',
  input: z.object({ program_id: z.uuid('Program is required.').describe('The county program.'), payer_id: z.uuid('County is required.').describe('The county.'), owner_user_id: z.string().nullish().describe('Who prepares them.') }),
  run: async (ctx, i) => {
    const payer = await getRecord(ctx, 'payer', i.payer_id); const today = agencyToday(ctx); const { runAction } = await import('../../platform/actions.js'); const made: string[] = [];
    for (const x of REPORTS) {
      const [have] = await query<{ id: string }>(`select id from required_report where agency_id = $1 and payer_id = $2 and figures = $3 and active`, [ctx.agency.id, i.payer_id, x.figures]); if (have) continue; const rule = await ruleFor(query, ctx.agency.id, i, x.rule, today); const days = ruleNumber(rule);
      const out = (await runAction(ctx, 'save_required_report', { name: `${x.name}, ${String(payer.short_name ?? payer.name)}`, goes_to: String(payer.name), payer_id: i.payer_id, figures: x.figures, every: 'month', due: { kind: 'days_after', days: days ?? 15 }, confirmed: Boolean(rule?.confirmed && rule.source), source: rule?.source ?? null, sections: x.sections, owner_id: i.owner_user_id ?? null, starts_on: today, active: true })) as { id: string }; made.push(out.id);
    }
    return { made: made.length };
  },
});
