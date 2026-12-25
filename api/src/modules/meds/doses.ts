// The medication pass: what is due, recording a dose as taken or not taken, as-needed doses with their follow-up, and
// correcting an entry. Precedents: PointClickCare eMAR (yes, or no with a reason; as-needed follow-up) and Epic MAR.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now, isAhead } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { getRecord, listRecords, listWords, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { ageOn } from '../clinical/rules.js';
import { closeTask, createTask, sysCreate, sysUpdate } from '../clinical/common.js';
import { day, iso, MED_ORDER, planOf } from './med-orders.js';
import { amountText, chartWarnings, doseState, dueTimes, isTaken, NEEDS_REASON, nextPrn, outsideWindow, prnProblem } from './rules.js';
import { assertMedsOn, medManager } from './settings.js';
import { acknowledgeAllergies, byHand } from './safety.js';
import { askSecond, checkSecond, closeIfEmpty, gives, moveStock, SUPPLY } from './supply.js';

export const DOSE = 'med_dose';
const PUT_ON_RECORD = ['active', 'held', 'completed', 'stopped', 'replaced'];
const clock = (at: Date, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at);
const takenTimes = async (ctx: Ctx, orderId: string, since: Date) => (await query<{ at: Date }>(`select at from o_med_dose where agency_id = $1 and order_id = $2 and deleted_at is null and corrected is not true and outcome = any($3) and at > $4`, [ctx.agency.id, orderId, ['given', 'assisted', 'caregiver', 'away_taken'], since])).map((r) => new Date(r.at));
const prnRule = (o: Record<string, unknown>) => ({ min_hours: Number(o.prn_min_hours), max_doses: Number(o.prn_max_doses) });

/** Containers a dose of this order can come from: the member's own, then the agency's stock of the same medication. */
export const containersFor = (ctx: Ctx, o: Record<string, unknown>) => query<{ id: string; number: string; name: string; strength: string | null; on_hand: string; unit: string; expires_on: string | null; storage: string | null; member_id: string | null }>(
  `select id, number, name, strength, on_hand, unit, expires_on::text as expires_on, storage, member_id from o_med_supply where agency_id = $1 and program_id = $2 and deleted_at is null and status = 'stored' and on_hand > 0 and unit = $3
     and ((member_id = $4 and (order_id = $5 or order_id = $6 or lower(name) = lower($7))) or (member_id is null and lower(name) = lower($7))) order by member_id nulls last, expires_on nulls last`, [ctx.agency.id, o.program_id, o.stock_unit ?? o.dose_unit, o.member_id, o.id, o.replaces_id ?? null, o.name]);

export interface DoseInput {
  order_id: string; due_at?: string | null; outcome: string; at?: string | null; amount?: number | null; site?: string | null; reason?: string | null; notified?: string | null; observed?: string | null; symptoms?: string | null; prescriber_called_at?: string | null; prescriber_directions?: string | null;
  readings?: Record<string, number | null> | null; supply_id?: string | null; second_id?: string | null; wasted?: number | null; paper?: boolean; given_by_name?: string | null;
}
export async function recordDose(ctx: Ctx, input: DoseInput): Promise<RecordRow> {
  gives(ctx); const o = await getRecord(ctx, MED_ORDER, input.order_id); const s = await assertMedsOn(ctx, o.program_id); const tz = ctx.agency.timezone; const at = input.at ? new Date(input.at) : now(); const today = agencyToday(ctx);
  if (!PUT_ON_RECORD.includes(String(o.status))) throw badRequest('This order has not been confirmed yet.');
  if (isAhead(at)) throw badRequest('Time cannot be in the future.');
  const taken = isTaken(input.outcome); const plan = planOf(o); const prn = o.schedule === 'prn'; const family = o.method === 'family'; const paper = input.paper === true;
  if (taken && paper !== (input.outcome === 'caregiver')) throw badRequest(paper ? 'A dose from a paper log must have been given by a caregiver.' : 'Record a caregiver’s doses from the paper log.');
  if (family && taken && !['caregiver', 'away_taken'].includes(input.outcome)) throw badRequest('This medication is given at home. Record it from the paper log.');
  if (paper && !input.given_by_name?.trim()) throw badRequest('Given by is required.');
  if (NEEDS_REASON.includes(input.outcome) && !input.reason?.trim()) throw badRequest('Reason is required.');
  if (input.outcome === 'given' && ['injection', 'into_a_vein'].includes(String(o.route)) && !ctx.can('meds.inject')) throw forbidden('Only licensed staff can give injections. Staff can help members who inject themselves.');

  let due: Date | null = null;
  if (prn) {
    if (input.due_at) throw badRequest('An as-needed dose has no due time.');
    if (at < new Date(plan.start_at) || (plan.end_at && at > new Date(plan.end_at)) || (plan.stopped_at && at >= new Date(plan.stopped_at))) throw badRequest('This order was not active at that time.');
    if ((plan.holds ?? []).some((h) => at >= new Date(h.from) && (!h.until || at < new Date(h.until)))) throw badRequest('This order was on hold at that time.');
    if (taken) {
      if (!input.symptoms?.trim()) throw badRequest('Symptoms is required.');
      const near = await takenTimes(ctx, o.id, new Date(at.getTime() - 48 * 3_600_000)); const stop = prnProblem(prnRule(o), near, at);
      if (stop) throw badRequest(stop.reason === 'too_soon' ? `Too soon. The order allows the next dose from ${clock(stop.next, tz)}.` : `The order allows no more than ${o.prn_max_doses} in 24 hours. The next dose can be given from ${clock(stop.next, tz)}.`);
      if (s.community_care && o.prn_ability === 'neither' && !paper) { if (!input.prescriber_called_at || !input.prescriber_directions?.trim()) throw badRequest('Contact the prescriber before this dose, and record when and what they directed.'); if (new Date(input.prescriber_called_at) > at) throw badRequest('Prescriber contacted must be before the dose.'); }
    }
  } else {
    if (!input.due_at) throw badRequest('Choose the dose.');
    due = new Date(input.due_at); const on = dayIn(tz, due); const slot = dueTimes(plan, on, on, tz).find((d) => d.at.getTime() === due!.getTime());
    if (!slot) throw badRequest('This order has no dose at that time.');
    if (slot.held) throw badRequest('This dose is on hold. Resume the order first.');
    if (on > today) throw badRequest('This dose is not due yet.');
    if (taken && !paper && outsideWindow(due, at, s) && !input.reason?.trim()) throw badRequest('Reason for the early or late dose is required.');
  }
  const amount = input.amount ?? Number(o.dose_amount); if (taken && amount !== Number(o.dose_amount) && !input.reason?.trim()) throw badRequest('Reason for the different amount is required.');
  if (taken && !(amount > 0)) throw badRequest('Amount: enter a number above 0.');
  if (taken && !paper && o.route === 'injection' && !input.site) throw badRequest('Body site is required.');
  if (input.outcome === 'refused' && o.med_class === 'psychotropic' && !input.notified?.trim()) { const m = await getRecord(ctx, 'member', String(o.member_id), { system: true }); const age = m.date_of_birth ? ageOn(day(m.date_of_birth)!, today) : null; if (age !== null && age < 18) throw badRequest('Who was told is required when a minor refuses a psychotropic medication.'); }

  // Readings the order asks for are saved as vital signs, where every other reading is.
  const needs = taken && !paper ? ((o.check_before as string[] | null) ?? []) : []; let readings: Record<string, number> | null = null;
  if (needs.length) {
    const got = input.readings ?? {}; const keys = needs.flatMap((k) => (k === 'blood_pressure' ? ['systolic', 'diastolic'] : [k]));
    if (keys.some((k) => got[k] === null || got[k] === undefined || !Number.isFinite(Number(got[k])))) throw badRequest('Enter the readings this order asks for before the dose.');
    readings = Object.fromEntries(keys.map((k) => [k, Number(got[k])]));
  }

  // An allergy is answered for before the dose is on record; each person says it once for an order.
  const past = taken ? await acknowledgeAllergies(ctx, o, 'dose') : null;

  const controlled = Boolean(o.controlled_schedule); const wasted = Number(input.wasted ?? 0); let supply: RecordRow | null = null;
  if (input.supply_id && (taken || wasted > 0) && !paper) {
    if (!(await containersFor(ctx, o)).some((x) => x.id === input.supply_id)) throw badRequest('Choose a container of this medication.');
    supply = await getRecord(ctx, SUPPLY, input.supply_id); if (supply.expires_on && day(supply.expires_on)! < today && taken) throw badRequest(`${supply.number} has expired.`);
  }
  if (controlled && taken && !paper && input.outcome !== 'away_taken' && !supply) throw badRequest('Choose the container this controlled substance came from.');
  if (wasted > 0 && !supply) throw badRequest('Choose the container the wasted amount came from.');
  const second = (o.two_person === true && taken && !paper) || (wasted > 0 && controlled) ? await checkSecond(ctx, input.second_id) : null;
  const units = supply && taken && input.outcome !== 'away_taken' ? Math.round((Number(o.units_per_dose ?? o.dose_amount) * amount / Number(o.dose_amount)) * 1000) / 1000 : 0;
  if (supply && units + wasted > Number(supply.on_hand)) throw badRequest(`Only ${Number(supply.on_hand)} left in ${supply.number}.`);

  const vital = readings ? await sysCreate(ctx, 'vital_sign', { member_id: o.member_id, taken_at: at.toISOString(), taken_by: ctx.user.id, ...readings, notes: `Before ${o.name}, ${o.number}` }) : null;
  const unit = (await listWords(ctx.agency.id))('med_unit', o.dose_unit);
  let dose: RecordRow;
  try {
    dose = await sysCreate(ctx, DOSE, {
      member_id: o.member_id, order_id: o.id, program_id: o.program_id, medication: [o.name, o.strength].filter(Boolean).join(' '), dose: amountText(amount, unit), due_at: due?.toISOString() ?? null, at: at.toISOString(), outcome: input.outcome, given_by: ctx.user.id, given_by_name: paper ? input.given_by_name!.trim() : ctx.user.name,
      amount: taken ? amount : null, unit: o.dose_unit, site: taken ? input.site ?? null : null, reason: input.reason?.trim() || null, notified: input.notified?.trim() || null, observed: input.observed?.trim() || null, symptoms: prn ? input.symptoms?.trim() || null : null, prescriber_called_at: input.prescriber_called_at ?? null, prescriber_directions: input.prescriber_directions?.trim() || null,
      follow_up_at: prn && taken && !paper && s.follow_up_minutes !== null ? new Date(at.getTime() + s.follow_up_minutes * 60_000).toISOString() : null, vital_sign_id: vital?.id ?? null, supply_id: supply?.id ?? null, units, late_entry: now().getTime() - at.getTime() > Math.max(s.after_minutes ?? 0, 15) * 60_000, paper,
      warnings: past?.warnings ?? null, override_reason: past?.reason ?? null,
      witness_id: o.two_person === true && taken && !paper ? second : null, witness_status: o.two_person === true && taken && !paper ? 'waiting' : null, sensitive: o.sensitive === true,
    });
  } catch (e) {
    if ((e as { code?: string }).code === '23505' || (e as { cause?: { code?: string } }).cause?.code === '23505') { const [who] = await query<{ given_by_name: string }>(`select given_by_name from o_med_dose where agency_id = $1 and order_id = $2 and due_at = $3 and corrected is not true and deleted_at is null`, [ctx.agency.id, o.id, due]); throw conflict(`${who?.given_by_name ?? 'Someone'} already recorded this dose. Refresh to see it.`); }
    throw e;
  }
  try {
    if (supply && units > 0) await moveStock(ctx, supply, 'dose', -units, { dose_id: dose.id });
    if (supply && wasted > 0) { const e = await moveStock(ctx, supply, 'wasted', -wasted, { dose_id: dose.id, reason: input.reason?.trim() || 'Wasted with this dose', ...(controlled ? { witness_id: second, witness_status: 'waiting' } : {}) }); if (controlled) await askSecond(ctx, 'med_movement', e.id, second!); }
  } catch (e) { await sysUpdate(ctx, DOSE, dose.id, { corrected: true, correct_reason: 'Not enough in the container', corrected_by: ctx.user.id, corrected_at: now().toISOString() }); throw e; }
  if (past) await sysUpdate(ctx, MED_ORDER, o.id, { acknowledged: past.acknowledged }, past.reason);
  if (supply) await closeIfEmpty(ctx, supply.id, 'dose');
  if (dose.witness_id) await askSecond(ctx, DOSE, dose.id, String(dose.witness_id));
  if (input.outcome === 'missed' || input.outcome === 'unavailable') { const who = await medManager(ctx.agency.id, ctx.user.id); if (who) await createTask(ctx, { subject: input.outcome === 'missed' ? 'Review the missed dose' : 'Get more of the medication', short: input.outcome === 'missed' ? 'Review the missed dose' : 'Get more of the medication', lines: [['Medication order', String(o.number)]], member_id: String(o.member_id), assignee_id: who, due_date: today, priority: 'high', source: 'Medications', source_key: `${MED_ORDER}:${o.id}:${input.outcome}` }); }
  if (o.schedule === 'once' && (taken || input.outcome === 'refused')) await sysUpdate(ctx, MED_ORDER, o.id, { status: 'completed' }, 'One-time dose recorded');
  return dose;
}

export async function recordEffect(ctx: Ctx, id: string, v: { effect: string; note: string }): Promise<void> {
  gives(ctx); const d = await getRecord(ctx, DOSE, id); if (!d.follow_up_at || d.corrected) throw badRequest('This dose needs no follow-up.');
  if (d.effect) throw conflict('The effect was already recorded.');
  await sysUpdate(ctx, DOSE, id, { effect: v.effect, effect_note: v.note, effect_at: now().toISOString(), effect_by: ctx.user.id }); await closeTask(ctx, `${DOSE}:${id}:effect`);
}
/** What was seen after a refusal or a held dose, added once. */
export async function recordObserved(ctx: Ctx, id: string, observed: string): Promise<void> {
  gives(ctx); const d = await getRecord(ctx, DOSE, id); if (d.corrected) throw badRequest('This entry was corrected.'); if (d.observed) throw conflict('This was already recorded.');
  await sysUpdate(ctx, DOSE, id, { observed });
}
/** An entry is never edited. It is marked as an error with a reason, the container gets its units back, and the dose is recorded again. */
export async function correctDose(ctx: Ctx, id: string, reason: string): Promise<void> {
  gives(ctx); const d = await getRecord(ctx, DOSE, id); if (d.corrected) throw conflict('This entry was already corrected.');
  const own = d.given_by === ctx.user.id && dayIn(ctx.agency.timezone, new Date(iso(d.created_at))) === agencyToday(ctx);
  if (!own && !ctx.can('meds.manage')) throw forbidden('A medication manager corrects entries from other people or earlier days.');
  await sysUpdate(ctx, DOSE, id, { corrected: true, correct_reason: reason, corrected_by: ctx.user.id, corrected_at: now().toISOString(), ...(d.witness_status === 'waiting' ? { witness_status: null } : {}) }, reason);
  for (const step of ['witness', 'effect']) await closeTask(ctx, `${DOSE}:${id}:${step}`);
  if (d.supply_id && Number(d.units) > 0) await moveStock(ctx, await getRecord(ctx, SUPPLY, String(d.supply_id), { system: true }), 'returned_dose', Number(d.units), { dose_id: id, reason });
  const o = await getRecord(ctx, MED_ORDER, String(d.order_id), { system: true }); if (o.schedule === 'once' && o.status === 'completed') await sysUpdate(ctx, MED_ORDER, o.id, { status: 'active' }, 'One-time dose corrected');
}

// ----- The pass -----
export const DOSE_COLUMNS = `d.id, d.order_id, d.due_at, d.at, d.outcome, d.given_by_name, d.dose, d.amount, d.site, d.reason, d.notified, d.observed, d.symptoms, d.follow_up_at, d.effect, d.effect_note, d.effect_at, d.late_entry, d.paper, d.witness_status, d.created_at, d.given_by, (select name from "user" u where u.id = d.witness_id) as witness`;
export async function ordersFor(ctx: Ctx, filters: Array<{ field: string; op: 'eq' | 'in'; value: unknown }>): Promise<RecordRow[]> {
  const rows: RecordRow[] = [];
  for (let page = 1; ; page++) { const got = await listRecords(ctx, MED_ORDER, { filters, page, pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] }); rows.push(...got.records); if (got.records.length < 200) return rows; }
}
/** Doses still to be given on this day by staff that this person may not open. Told as a number, so that no dose is missed because it was hidden. */
async function hiddenDue(ctx: Ctx, on: string, programs: string[], shown: string[]): Promise<{ doses: number; ask: string | null } | null> {
  const tz = ctx.agency.timezone;
  const rows = await openTags('medication check', () => query<Record<string, unknown> & { id: string; member_id: string }>(`select * from o_med_order where agency_id = $1 and program_id = any($2::uuid[]) and deleted_at is null and sensitive and status in ('active','held') and schedule <> 'prn' and method <> 'family' and id <> all($3::uuid[])`, [ctx.agency.id, programs, shown]));
  if (!rows.length) return null; const mine = await visibleIds(ctx, 'member', rows.map((r) => r.member_id)); const hidden = rows.filter((r) => mine.has(r.member_id)); if (!hidden.length) return null;
  const given = new Set((await openTags('medication check', () => query<{ order_id: string; due_at: Date }>(`select order_id, due_at from o_med_dose where agency_id = $1 and order_id = any($2::uuid[]) and deleted_at is null and corrected is not true and due_at is not null`, [ctx.agency.id, hidden.map((r) => r.id)]))).map((d) => `${d.order_id}:${new Date(d.due_at).getTime()}`));
  const doses = hidden.reduce((sum, o) => sum + dueTimes(planOf(o), on, on, tz).filter((d) => !d.held && !given.has(`${o.id}:${d.at.getTime()}`)).length, 0); if (!doses) return null;
  const boss = await medManager(ctx.agency.id); const [who] = boss ? await query<{ name: string }>(`select name from "user" where id = $1`, [boss]) : []; return { doses, ask: who?.name ?? null };
}
export async function pass(ctx: Ctx, input: { day: string; program_id: string | null }) {
  const s = await assertMedsOn(ctx); if (!ctx.can('med_order.view')) throw forbidden(); const tz = ctx.agency.timezone; const at = now(); const until = addDays(input.day, 1);
  const orders = (await ordersFor(ctx, [{ field: 'status', op: 'in', value: PUT_ON_RECORD }, { field: 'program_id', op: 'in', value: input.program_id ? [input.program_id] : s.programs }])).filter((o) => (!o.stopped_at || dayIn(tz, new Date(iso(o.stopped_at))) >= input.day) && dayIn(tz, new Date(iso(o.start_at))) <= input.day);
  const restricted = await hiddenDue(ctx, input.day, input.program_id ? [input.program_id] : s.programs, orders.map((o) => o.id));
  if (!orders.length) return { settings: s, members: [], restricted };
  const ids = orders.map((o) => o.id); const people = [...new Set(orders.map((o) => String(o.member_id)))];
  const doses = await query<Record<string, unknown> & { order_id: string; due_at: Date | null; at: Date; outcome: string; follow_up_at: Date | null; effect: string | null }>(`select ${DOSE_COLUMNS} from o_med_dose d where d.agency_id = $1 and d.order_id = any($2::uuid[]) and d.deleted_at is null and d.corrected is not true and (agency_day($1, coalesce(d.due_at, d.at)) between ($3::date - 2) and $4::date)`, [ctx.agency.id, ids, input.day, until]);
  const members = await query<{ id: string; name: string; number: string; date_of_birth: string | null }>(`select id, trim(concat_ws(' ', coalesce(nullif(preferred_name, ''), first_name), last_name)) as name, number, date_of_birth::text as date_of_birth from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, people]);
  const allergies = await query<{ member_id: string; allergen: string; reaction: string | null; type: string | null; no_known_allergies: boolean | null }>(`select member_id, allergen, reaction, type, no_known_allergies from o_allergy where agency_id = $1 and member_id = any($2::uuid[]) and deleted_at is null and status = 'active' order by allergen`, [ctx.agency.id, people]);
  const isToday = input.day === agencyToday(ctx);
  const out = members.map((m) => {
    const mine = orders.filter((o) => o.member_id === m.id); const scheduled = []; const prn = [];
    for (const o of mine) {
      const own = doses.filter((d) => d.order_id === o.id);
      if (o.schedule === 'prn') {
        if (o.status !== 'active' && !own.some((d) => dayIn(tz, d.at) === input.day)) continue;
        const next = nextPrn(prnRule(o), own.filter((d) => isTaken(d.outcome)).map((d) => new Date(d.at)), at);
        prn.push({ order: o, open: isToday && o.status === 'active', next: next?.toISOString() ?? null, doses: own.filter((d) => dayIn(tz, d.at) === input.day).sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()), last: own.filter((d) => isTaken(d.outcome)).map((d) => new Date(d.at).toISOString()).sort().at(-1) ?? null }); continue;
      }
      for (const d of dueTimes(planOf(o), input.day, input.day, tz)) { const done = own.find((x) => x.due_at && new Date(x.due_at).getTime() === d.at.getTime()); scheduled.push({ order: o, due_at: d.at.toISOString(), held: d.held, state: done ? 'recorded' : d.held ? 'held' : /* Someone at home gives it: never late or due for staff, who copy the paper log. */ o.method === 'family' ? 'home' : doseState(d.at, at, s), dose: done ?? null }); }
    }
    for (const x of [...scheduled, ...prn] as Array<{ order: RecordRow; warnings?: string[] }>) x.warnings = chartWarnings(String(x.order.name), allergies.filter((a) => a.member_id === m.id && !a.no_known_allergies), []).map((w) => w.text);
    scheduled.sort((a, b) => a.due_at.localeCompare(b.due_at) || String(a.order.name).localeCompare(String(b.order.name)));
    const follow = doses.filter((d) => d.follow_up_at && !d.effect && mine.some((o) => o.id === d.order_id)).map((d) => ({ dose: d, order: mine.find((o) => o.id === d.order_id)!, state: new Date(d.follow_up_at!) <= at ? 'due' : 'later' }));
    const known = allergies.filter((a) => a.member_id === m.id);
    return { ...m, allergies_by_hand: byHand(known, [...scheduled, ...prn].map((x) => String((x as { order: RecordRow }).order.name))), allergies: known.filter((a) => !a.no_known_allergies).map((a) => (a.reaction ? `${a.allergen} (${a.reaction})` : String(a.allergen))), no_known_allergies: known.some((a) => a.no_known_allergies), scheduled, prn, follow_ups: follow, overdue: scheduled.filter((x) => x.state === 'overdue').length, due: scheduled.filter((x) => x.state === 'due').length, later: scheduled.filter((x) => x.state === 'later').length, checks: follow.filter((f) => f.state === 'due').length };
  }).filter((m) => m.scheduled.length || m.prn.length || m.follow_ups.length);
  out.sort((a, b) => Number(b.overdue > 0) - Number(a.overdue > 0) || Number(b.due > 0) - Number(a.due > 0) || a.name.localeCompare(b.name));
  return { settings: s, members: out, restricted };
}

/** Everything waiting for this person to confirm as the second person. */
export async function waitingForMe(ctx: Ctx) {
  const A = ctx.agency.id; const me = ctx.user.id; const name = `(select name from "user" u where u.id = x.by) as by_name`;
  const doses = await query(`select x.*, ${name} from (select d.id, 'dose' as kind, d.medication as what, d.dose as detail, d.at, d.given_by as by, o.number from o_med_dose d join o_med_order o on o.id = d.order_id where d.agency_id = $1 and d.witness_id = $2 and d.witness_status = 'waiting' and d.deleted_at is null and d.corrected is not true) x order by x.at`, [A, me]);
  const entries = await query(`select x.*, ${name} from (select m.id, 'movement' as kind, s.name as what, m.type as detail, abs(m.quantity) as quantity, s.unit, m.reason, m.at, m.by_id as by, s.number from o_med_movement m join o_med_supply s on s.id = m.supply_id where m.agency_id = $1 and m.witness_id = $2 and m.witness_status = 'waiting' and m.deleted_at is null) x order by x.at`, [A, me]);
  const counts = await query(`select x.*, ${name} from (select c.id, 'count' as kind, 'Medication count' as what, c.at, c.counted_by as by, c.number, c.lines from o_med_count c where c.agency_id = $1 and c.second_id = $2 and c.status = 'waiting' and c.deleted_at is null) x order by x.at`, [A, me]);
  return [...doses, ...entries, ...counts];
}
