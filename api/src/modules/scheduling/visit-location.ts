// Where and when a home or community visit began and ended (CLIN-052, MEMB-227). Off everywhere until two things are on file: the rule of the plan that asks for it, confirmed with its document (Rules of the program),
// and a notice to members whose wording a second person approved. Then the staff member may record it, at the moment they choose, and sees it before it is saved: the server never asks a device for its place, and
// nothing is collected in between. It is never taken for a member whose address or contact is protected. Precedent: the visit start and end of electronic visit verification.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { ruleFor } from '../programs/rules.js';
import { safeContactProblem } from '../programs/safe-contact.js';
import { markVisit } from './actions.js';
import type { EventRow } from './events.js';
import { mostSensitive, type MemberContact } from './notify.js';
import { getEvent } from './queries.js';

registerSetupItem({ kind: 'visit_location_notice', label: 'Notice about visit locations', permission: 'setup.customize' });
registerDdl(`create table if not exists visit_location_notice (
    id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, language text not null, words text not null, written_by text not null, written_at timestamptz not null,
    approved_by text, approved_at timestamptz, ended_at timestamptz)`,
  `create unique index if not exists visit_location_notice_current on visit_location_notice (agency_id, language) where ended_at is null and approved_at is not null`,
  `create unique index if not exists visit_location_notice_draft on visit_location_notice (agency_id, language) where ended_at is null and approved_at is null`);

type Language = 'english' | 'spanish';
interface Notice { id: string; language: Language; words: string; written_by: string; written_at: Date; approved_by: string | null; approved_at: Date | null }
export interface Place { at: string; saved_at: string; latitude: number; longitude: number; accuracy_m: number | null; by: string; by_name: string; notice_id: string }
const notices = (agencyId: string) => query<Notice>(`select id, language, words, written_by, written_at, approved_by, approved_at from visit_location_notice where agency_id = $1 and ended_at is null order by language, approved_at nulls last`, [agencyId]);
const FIELD = ['member_home', 'community', 'address'];
const place = (v: unknown): Place | null => (v && typeof v === 'object' ? (v as Place) : null);

/** Whether this visit is one where the place is recorded, and if not, why, in words for the staff member. `null` when there is nothing to say: the usual case, where no plan asks for it. */
async function standing(ctx: Ctx, row: Pick<EventRow, 'program_id' | 'episode_id' | 'location_type' | 'member_id' | 'kind'>, day: string): Promise<{ on: true; source: string | null; notice: Notice } | { on: false; why: string | null }> {
  if (row.kind !== 'appointment' || !row.member_id || !FIELD.includes(row.location_type ?? '')) return { on: false, why: null };
  const [e] = row.episode_id ? await query<{ program_id: string | null; payer_id: string | null }>(`select program_id, payer_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, row.episode_id]) : [];
  const rule = await ruleFor(query, ctx.agency.id, { program_id: row.program_id ?? e?.program_id, payer_id: e?.payer_id }, 'visit_location', day);
  if (rule?.value !== 'yes' || !rule.confirmed) return { on: false, why: null };
  const m = await getRecord(ctx, 'member', row.member_id, { audit: false });
  if (m.safety_hold === true || mostSensitive(m as unknown as MemberContact) || (await safeContactProblem(ctx.agency.id, m.id, agencyToday(ctx)))) return { on: false, why: 'Location is not recorded for this member.' };
  const approved = (await notices(ctx.agency.id)).filter((n) => n.approved_at); const wanted: Language = /^(es|spa)/i.test(String(m.written_language ?? m.spoken_language ?? '')) ? 'spanish' : 'english'; const notice = approved.find((n) => n.language === wanted) ?? approved.find((n) => n.language === 'english');
  return notice ? { on: true, source: rule.source, notice } : { on: false, why: 'The plan requires the location of this visit, but your agency has not approved the notice to members.' };
}
/** The person who makes the visit, and nobody for them. */
const isTheirs = (ctx: Ctx, row: Pick<EventRow, 'staff_id' | 'attendees'>) => row.staff_id === ctx.user.id || (row.attendees ?? []).some((a) => a.user_id === ctx.user.id);
const dayOf = (ctx: Ctx, row: Pick<EventRow, 'start_at' | 'rrule'>, occurrence?: string | null) => (row.rrule && occurrence ? `${occurrence.slice(0, 4)}-${occurrence.slice(4, 6)}-${occurrence.slice(6, 8)}` : dayIn(ctx.agency.timezone, new Date(row.start_at)));
const visit = { event_id: z.uuid('Appointment is required.').describe('The visit’s appointment.'), occurrence: z.string().max(40).nullish().describe('The day of a repeating appointment.') };

defineAction({
  name: 'show_visit_location', title: 'View where a visit took place', effect: 'read', permission: ['calendar_event.view'], description: 'Whether the location of this visit is recorded at its start and end, what is on file, and the notice the member gets.',
  input: z.object(visit),
  run: async (ctx, i) => {
    const { event } = await getEvent(ctx, i.event_id, i.occurrence); if (event.access !== 'details') return { on: false, why: null, start: null, end: null, mine: false, today: false, source: null, notice: null };
    const [row] = await query<EventRow>(`select * from o_calendar_event where agency_id = $1 and id = $2`, [ctx.agency.id, i.event_id]); const full = await getRecord(ctx, 'calendar_event', i.event_id, { audit: false }); const own = !row!.rrule; const day = dayOf(ctx, row!, i.occurrence);
    const s = await standing(ctx, row!, day); const start = own ? place(full.location_start) : null; const end = own ? place(full.location_end) : null; const theirs = isTheirs(ctx, row!);
    return { on: s.on, why: s.on ? null : theirs ? s.why : null, start, end, mine: theirs, today: day === agencyToday(ctx), source: s.on ? s.source : null, notice: s.on ? { id: s.notice.id, words: s.notice.words, language: s.notice.language } : null };
  },
});

const step = z.enum(['start', 'end']).describe('start: the visit begins. end: it is over.');
defineAction({
  name: 'record_visit_location', title: 'Record the location of a visit', effect: 'change', permission: ['calendar_event.edit'], description: 'Records where the staff member is at the start or the end of their own visit. Only the person at the visit can do this, on their device, after seeing the location.',
  input: z.object({
    ...visit, step, latitude: z.number().min(-90).max(90).describe('Latitude, from the person’s own device.'), longitude: z.number().min(-180).max(180).describe('Longitude, from the person’s own device.'), accuracy_m: z.number().min(0).max(100_000).nullish().describe('How exact the device says it is, in meters.'),
    taken_at: z.iso.datetime({ offset: true }).describe('When the device took it.'), notice_id: z.uuid().describe('The notice that was shown to the member.'), notice_given: z.literal(true, 'Give the member the notice first.').describe('The member was given the notice.'),
  }),
  run: async (ctx, i) => {
    const at = now(); const taken = new Date(i.taken_at); if (Math.abs(at.getTime() - taken.getTime()) > 10 * 60_000) throw badRequest('This location is more than 10 minutes old. Get it again.');
    const field = i.step === 'start' ? 'location_start' : 'location_end';
    const row = await markVisit(ctx, i.event_id, i.occurrence, i.step === 'start' ? 'Location recorded at the start' : 'Location recorded at the end', async (e) => {
      if (!isTheirs(ctx, e)) throw forbidden('Only the person who makes the visit can record its location.'); const day = dayOf(ctx, e, i.occurrence); if (day !== agencyToday(ctx)) throw badRequest('The location is recorded on the day of the visit.');
      const s = await standing(ctx, e, day); if (!s.on) throw badRequest(s.why ?? 'Location is not recorded for visits of this program.'); if (s.notice.id !== i.notice_id) throw conflict('The notice to members changed. Open the visit again.');
      if (!e.rrule && place(e[field])) throw conflict('This location is on file already. Remove it first if it is wrong.'); const began = e.rrule ? null : place(e.location_start); if (i.step === 'end' && began && taken.getTime() < Date.parse(began.at)) throw badRequest('The end cannot be before the start.');
      // Five decimals are about a meter. More would only look exact.
      const round = (n: number) => Math.round(n * 100_000) / 100_000;
      return { [field]: { at: taken.toISOString(), saved_at: at.toISOString(), latitude: round(i.latitude), longitude: round(i.longitude), accuracy_m: i.accuracy_m === null || i.accuracy_m === undefined ? null : Math.round(i.accuracy_m), by: ctx.user.id, by_name: ctx.user.name, notice_id: i.notice_id } satisfies Place };
    });
    return { event_id: row.id };
  },
});
defineAction({
  name: 'remove_visit_location', title: 'Remove the location of a visit', effect: 'change', permission: ['calendar_event.edit'], description: 'Takes out a location that is wrong, with the reason. The audit trail keeps that it was there.',
  input: z.object({ ...visit, step, reason: z.string().trim().min(1, 'Reason is required.').max(500).describe('Why it is removed.') }),
  run: async (ctx, i) => {
    const field = i.step === 'start' ? 'location_start' : 'location_end';
    const row = await markVisit(ctx, i.event_id, i.occurrence, `Location removed: ${i.reason}`, async (e) => { if (!isTheirs(ctx, e) && !ctx.can('compliance.manage')) throw forbidden('Only the person who made the visit can remove its location.'); if (e.rrule || !place(e[field])) throw conflict('No location is on file.'); return { [field]: null }; });
    return { event_id: row.id };
  },
});

// ----- The notice to members -----
const LANGUAGE = z.enum(['english', 'spanish']).describe('The language of the wording.');
defineAction({
  name: 'show_visit_location_notice', title: 'View the notice about visit locations', effect: 'read', permission: ['program_rule.view'], description: 'The wording members get before the location of a visit is recorded: what is in use, what waits for approval, and who wrote and approved it.', input: z.object({}),
  run: async (ctx) => {
    const rows = await notices(ctx.agency.id); const people = new Map((await query<{ id: string; name: string }>(`select u.id, u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.id = any($2::text[])`, [ctx.agency.id, rows.flatMap((r) => [r.written_by, r.approved_by ?? ''])])).map((u) => [u.id, u.name]));
    return { can_edit: ctx.can('program_rule.edit'), can_approve: ctx.can('compliance.manage'), items: rows.map((r) => ({ id: r.id, language: r.language, words: r.words, written_by: people.get(r.written_by) ?? 'Former staff', written_at: r.written_at, approved_by: r.approved_by ? people.get(r.approved_by) ?? 'Former staff' : null, approved_at: r.approved_at, mine: r.written_by === ctx.user.id })) };
  },
});
defineAction({
  name: 'write_visit_location_notice', title: 'Write the notice about visit locations', effect: 'change', permission: ['program_rule.edit'], description: 'Saves new wording. It is used only after another person approved it; until then the wording in use stays.',
  input: z.object({ language: LANGUAGE, words: z.string().trim().min(1, 'Wording is required.').max(4000).describe('What the member is told: what is recorded, when, why and who sees it.') }),
  run: async (ctx, i) => {
    if (/\*\*\*|\[[^\]]+\]/.test(i.words)) throw fieldError('words', 'Fill in the blanks first.'); const at = now();
    await query(`update visit_location_notice set ended_at = $3 where agency_id = $1 and language = $2 and ended_at is null and approved_at is null`, [ctx.agency.id, i.language, at]);
    const [r] = await query<{ id: string }>(`insert into visit_location_notice (agency_id, language, words, written_by, written_at) values ($1,$2,$3,$4,$5) returning id`, [ctx.agency.id, i.language, i.words, ctx.user.id, at]); return { id: r!.id };
  },
});
defineAction({
  name: 'approve_visit_location_notice', title: 'Approve the notice about visit locations', effect: 'change', permission: ['compliance.manage'], description: 'Puts wording into use for members. The person who wrote it cannot approve it.', input: z.object({ id: z.uuid().describe('The wording, from show_visit_location_notice.') }),
  run: async (ctx, i) => {
    const all = await notices(ctx.agency.id); const n = all.find((x) => x.id === i.id && !x.approved_at); if (!n) throw conflict('This wording was changed or approved meanwhile.'); if (n.written_by === ctx.user.id) throw forbidden('Somebody else approves the wording you wrote.');
    const was = all.find((x) => x.language === n.language && x.approved_at); const at = now(); if (was) await query(`update visit_location_notice set ended_at = $2 where id = $1 and agency_id = $3`, [was.id, at, ctx.agency.id]);
    await query(`update visit_location_notice set approved_by = $2, approved_at = $3 where id = $1 and agency_id = $4`, [n.id, ctx.user.id, at, ctx.agency.id]);
    await recordSetupChange(ctx, { kind: 'visit_location_notice', item: n.language, label: `Notice about visit locations (${n.language === 'english' ? 'English' : 'Spanish'})`, before: was ? { Wording: was.words } : null, after: { Wording: n.words } } as never);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'visit_location_notice', recordId: n.id, recordLabel: null, summary: 'Approved the notice to members about visit locations', ip: ctx.ip }); return { ok: true };
  },
});
