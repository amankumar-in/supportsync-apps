// After a visit: the note's first text from what the staff member did there, and the message to rebook a visit that did not take place.
// Precedents: Epic's note that opens with the visit's own orders and forms in it, and athenaOne's missed-appointment outreach.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords } from '../../platform/engine.js';
import type { Filter } from '../../platform/types.js';
import { langOf, roomInText } from '../messaging/rules.js';
import { messagingSettings } from '../messaging/settings.js';
import { draftKind, type Found } from './drafts.js';
import { named, type Fact, type Known } from './facts.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { memberFor, newNumbers, planOf, straight, tooLong } from './write.js';

type Row = Record<string, any>; const lower = (v: unknown) => String(v ?? '').toLowerCase();
const numbers = (t: string, data: unknown) => { const bad = newNumbers(t, data); return bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []; };

// ---------- What was done at a visit ----------

interface Done extends Fact { id: string; more?: Record<string, unknown> }
/** What the author of this note did for the member on the day of the visit, from the records themselves. What stands on the note already is not repeated. */
export async function doneOn(ctx: Ctx, note: Row): Promise<Done[]> {
  const zone = ctx.agency.timezone; const on = String(note.service_date ?? '').slice(0, 10); const by = String(note.author_id ?? ''); if (!note.member_id || !on || !by) return [];
  const here = (v: unknown) => Boolean(v) && dayIn(zone, new Date(v as string)) === on; const L = (r: Row, k: string) => String((r._labels as Row | undefined)?.[k] ?? '').trim(); const out: Done[] = [];
  const list = async (key: string, filters: Filter[]): Promise<Row[]> => (ctx.can(`${key}.view`) ? named(ctx, key, (await listRecords(ctx, key, { filters: [{ field: 'member_id', op: 'eq', value: note.member_id }, ...filters], sort: [{ field: 'updated_at', dir: 'desc' }], pageSize: 25 })).records as Row[]) : []);
  const since = (field: string): Filter => ({ field, op: 'gt', value: `${addDays(on, -1)}T00:00:00Z` }); const add = (r: Row, label: string, path: string | null, known: Known = 'staff_entered', more?: Record<string, unknown>) => out.push({ id: String(r.id), label, path, known, more });
  const [forms, consents, tasks, referrals, visits, meds, allergies, files, steps] = await Promise.all([
    list('form_response', [since('updated_at')]), list('consent', [{ field: 'signed_on', op: 'eq', value: on }]), list('task', [{ field: 'status', op: 'eq', value: 'done' }, since('updated_at')]), list('referral_out', [since('created_at')]), list('calendar_event', [since('created_at')]),
    list('medication', [since('updated_at')]), list('allergy', [since('created_at')]), list('document', [since('created_at'), { field: 'source', op: 'eq', value: 'upload' }]), list('care_plan_intervention', [{ field: 'completed_on', op: 'eq', value: on }]),
  ]);
  for (const f of forms) if (here(f.completed_at) && f.completed_by === by) add(f, `${f.form_name || 'Form'} completed${f.total_score !== null && f.total_score !== undefined ? `, score ${f.total_score}${f.score_band ? ` (${f.score_band})` : ''}` : ''}`, `/forms/responses/${f.id}`, f.fill_source === 'member' ? 'member_reported' : 'staff_entered');
  for (const c of consents) if (c.created_by === by) add(c, `${L(c, 'type') || 'Consent'} signed`, `/o/consent/${c.id}`, 'verified');
  for (const t of tasks) if (here(t.completed_at) && t.completed_by === by && t.id !== note.from_task_id) add(t, `Task done: ${t.subject}`, `/tasks?task=${t.id}`, 'staff_entered', { details: t.description ? String(t.description).slice(0, 300) : undefined });
  for (const s of steps) if (s.updated_by === by) add(s, `Care plan action done: ${s.description}`, s.care_plan_id ? `/care-plans/${s.care_plan_id}` : null);
  for (const r of referrals) if (here(r.created_at) && r.created_by === by) add(r, `Referral to ${r.organization_name || L(r, 'organization_id') || 'an organization'} for ${lower(L(r, 'service') || r.service)}`, `/referrals-out/${r.id}`, 'staff_entered', { reason: r.reason ? String(r.reason).slice(0, 400) : undefined, status: lower(L(r, 'loop_status') || L(r, 'status')) });
  for (const v of visits) if (here(v.created_at) && v.created_by === by && v.id !== note.appointment_id && dayIn(zone, new Date(v.start_at)) > on) add(v, `${L(v, 'appointment_type_id') || v.title || 'Appointment'} booked for ${usDay(dayIn(zone, new Date(v.start_at)))}`, `/appointments/${v.id}`);
  for (const m of meds) { const stopped = String(m.status) !== 'active'; if (m.updated_by === by && here(m.updated_at) && (stopped || here(m.created_at))) add(m, `${stopped ? 'Medicine stopped' : 'Medicine added'}: ${[m.name, m.dose, m.frequency].filter(Boolean).join(' ')}`, `/o/member/${note.member_id}?tab=medications`, ['member', 'family'].includes(String(m.source)) ? 'member_reported' : 'staff_entered', { reason: m.stop_reason || undefined }); }
  for (const a of allergies) if (here(a.created_at) && a.created_by === by) add(a, `Allergy added: ${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`, `/o/member/${note.member_id}?tab=allergies`);
  for (const d of files) if (here(d.created_at) && d.created_by === by) add(d, `File added: ${d.name}`, `/documents?doc=${d.id}`);
  return out.slice(0, 15);
}
const NOTE = z.object({ note_id: z.uuid().describe('The draft note.') }); const about = (id: string) => ({ object: 'note' as const, id });
defineAction({
  name: 'done_at_visit', title: 'See what was done at a visit', effect: 'read', permission: ['note.view'], description: 'What the author of a draft note did for the member on the day of the visit: forms, consents, tasks, referrals, medicines and appointments made.',
  input: NOTE, run: async (ctx, i) => { const n = await getRecord(ctx, 'note', i.note_id, { audit: false }); return { done: n.status === 'draft' ? (await doneOn(ctx, n)).map(({ more: _m, id: _i, ...d }) => d) : [] }; },
});
defineAction({
  name: 'draft_note_from_visit', title: 'Draft a note from the visit', effect: 'read', permission: ['note.edit'], description: 'Writes the narrative of a draft note from what the staff member did at the visit. Nothing is saved, and it never says what the member said.',
  input: NOTE.extend({ goals: z.array(z.string().max(500)).max(30).nullish().describe('Care plan goals ticked on the note.') }),
  run: async (ctx, i) => closedToAi(async () => {
    const reader = readerOf(ctx); const n = await getRecord(reader, 'note', i.note_id); if (n.status !== 'draft') throw badRequest('This note is signed. Correct it instead.'); const done = await doneOn(reader, n); if (!done.length) throw badRequest('Nothing was recorded at this visit yet. Write a few words first.');
    const { member, pronouns } = await memberFor(reader, n.member_id); const L = ((await named(reader, 'note', [n]))[0]!._labels ?? {}) as Row; const goals = (await planOf(reader, n.member_id)).map((g) => ({ goal: g.goal, area: g.area }));
    const data = { member: { first_name: member?.first_name, pronouns: member?.pronouns }, visit: { date: n.service_date, type: L.type ?? n.type, how: L.contact_method ?? n.contact_method, minutes: n.duration_minutes, participants: n.participants }, goals_ticked_on_this_note: i.goals ?? [], care_plan_goals: goals, done_by_the_author: done.map(({ label, more, known }) => ({ what: label, how_known: known, ...more })) };
    const r = await generate(reader, {
      kind: 'write_visit_note', about: about(i.note_id), material: { data, pronouns }, schema: z.object({ text: z.string().trim().min(10).max(3000) }), form: '{"text": "the narrative"}',
      task: 'Write the start of the narrative of a service note: what the staff member did at this visit, from done_by_the_author only, in the past tense, in two to six plain sentences. Begin with how the visit took place. Join what belongs together, and name a care plan goal only where what was done clearly serves it. Never write what the member said, felt, understood or agreed to, how they looked, or that something was discussed or explained: the staff member adds that. Do not say that a referral was accepted or a visit kept unless the data says so.',
      check: (v) => [...numbers(v.text, data), ...(/\b(said|says|stated|reported|agreed|expressed|understood|discussed|explained|appeared|seemed)\b/i.test(v.text) ? ['It says what somebody said, felt or talked about. Only the staff member knows that. Leave it out.'] : [])],
    });
    return { text: r.text };
  }, about(i.note_id)),
});

// ---------- A visit that did not take place ----------

const GONE = `('no_show', 'cancelled_by_member')`; const NEXT = `exists (select 1 from o_calendar_event n where n.agency_id = v.agency_id and n.member_id = v.member_id and n.deleted_at is null and n.id <> v.id and n.start_at between $2::timestamptz and $2::timestamptz + interval '5 days' and coalesce(n.status, 'scheduled') in ('requested', 'scheduled', 'confirmed') and n.staff_id = v.staff_id)`;
const REACHABLE = `not coalesce(m.safety_hold, false) and m.date_of_death is null`;
/** Open times of this person in the next week, one a day, written the way people say them. */
async function openTimes(ctx: Ctx, staffId: string, minutes: number, typeId: string | null): Promise<string[]> {
  const [{ findTime }, { workingFor }] = await Promise.all([import('../scheduling/queries.js'), import('../scheduling/events.js')]); const zone = ctx.agency.timezone; const from = new Date(now().getTime() + 20 * 3_600_000); const to = new Date(from.getTime() + 9 * 86_400_000);
  // Somebody without working hours on file is never offered on a weekend.
  const weekdays = (await workingFor(ctx.agency.id, [staffId], from, to, zone))[staffId] ? undefined : ['mon', 'tue', 'wed', 'thu', 'fri'];
  const free = async (time_from: string) => (await findTime(ctx, { from, to, weekdays, duration_minutes: minutes, required_staff_ids: [staffId], appointment_type_id: typeId, time_from, time_to: '17:00', spread: true, step_minutes: 30, limit: 12 })).suggestions.map((s) => new Date(s.start_at));
  // One time on each of three days, the second in the afternoon where there is one: three mornings are one offer, not three.
  const [any, later] = await Promise.all([free('09:00'), free('13:00')]); const days = [...new Set(any.map((t) => dayIn(zone, t)))].sort().slice(0, 3); const on = (list: Date[], d: string) => list.find((t) => dayIn(zone, t) === d);
  return days.map((d, i) => (i === 1 ? on(later, d) : undefined) ?? on(any, d)!).map((t) => t.toLocaleString('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
}
draftKind('missed', {
  find: async (agency) => query<Found>(
    `select v.id::text as material, v.staff_id as owner_id, v.member_id, 'calendar_event' as record_type, v.id::text as record_id from o_calendar_event v join o_member m on m.id = v.member_id
      where v.agency_id = $1 and v.deleted_at is null and v.staff_id is not null and coalesce(v.is_group, false) = false and v.status in ${GONE} and v.rescheduled_to_id is null and v.start_at between $2::timestamptz - interval '7 days' and $2::timestamptz + interval '7 days' and ${REACHABLE} and not ${NEXT} order by v.start_at desc limit 15`, [agency.id, now()]),
  still: async (d) => (await query(`select 1 from o_calendar_event v join o_member m on m.id = v.member_id where v.agency_id = $1 and v.id::text = $3 and v.deleted_at is null and v.status in ${GONE} and v.start_at > $2::timestamptz - interval '10 days' and ${REACHABLE} and not ${NEXT}`, [d.agency_id, now(), d.record_id])).length > 0,
  make: async (reader, f) => {
    const v = await getRecord(reader, 'calendar_event', f.record_id); const { composeOptions } = await import('../messaging/service.js'); const ways = await composeOptions(reader, { object: 'member', id: f.member_id! });
    // A message that nothing could carry is not prepared: a call is the way then, and the task for it is made by the rule for missed visits.
    if (!ways.options.some((o) => o.channel !== 'note' && o.available && !o.typed)) return null;
    const { member, pronouns } = await memberFor(reader, f.member_id); const [m] = await query<{ written_language: string | null }>(`select written_language from o_member where agency_id = $1 and id = $2`, [reader.agency.id, f.member_id]); const zone = reader.agency.timezone; const minutes = Math.min(120, Math.max(15, Math.round((new Date(v.end_at as string).getTime() - new Date(v.start_at as string).getTime()) / 60_000) || 30)); const times = await openTimes(reader, f.owner_id, minutes, v.appointment_type_id as string | null);
    const missed = v.status === 'no_show'; const when = new Date(v.start_at as string).toLocaleString('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const settings = messagingSettings(reader.agency); const byText = ways.options.some((o) => o.channel === 'sms' && o.available && !o.typed); const room = byText ? roomInText(settings, langOf(m?.written_language)) ?? 480 : 480;
    // The kind of appointment stays out: a text can be read by whoever holds the phone.
    const data = { member_first_name: member?.first_name, write_in: m?.written_language || 'english', agency: settings.displayName, staff_first_name: reader.user.name.split(' ')[0], today: dayIn(zone, now()), appointment: { was: when, held_as: v.location_type === 'phone' ? 'a phone call' : 'a visit', what_happened: missed ? 'the member was not there' : 'the member canceled it' }, open_times: times };
    const r = await generate(reader, { kind: 'draft_missed', material: { data, pronouns }, schema: z.object({ text: z.string().trim().min(20).max(1000).transform(straight) }), form: '{"text": "the message"}',
      task: `Write a short text message to a member whose appointment did not take place, to find a new time. Write in the language named in write_in. Greet by first name, say who writes and from which agency, name the day of the appointment, offer the open times as they are given, and ask which one suits or what time would be better. At most four short, friendly sentences and at most ${room} characters in all, so leave out what is not needed. No blame, no reason for the appointment, nothing about health or services, and do not ask why. If there are no open times, ask which day and time suit.`, check: (x) => [...numbers(x.text, data), ...tooLong(x.text, room)] });
    return { title: missed ? 'Message after a missed visit' : 'Message after a canceled visit', made_from: `${missed ? 'Missed' : 'Canceled'} visit on ${usDay(dayIn(zone, new Date(v.start_at as string)))}${times.length ? ` and ${count(times.length, 'open time')}` : ''}`, content: { text: r.text, times, facts: [{ label: `${missed ? 'Missed' : 'Canceled'} appointment, ${when}`, path: `/appointments/${v.id}`, known: 'staff_entered' as const }, ...(times.length ? [{ label: `Open in your calendar: ${times.join('; ')}`, path: '/calendar', known: 'verified' as const }] : [])] } };
  },
});
