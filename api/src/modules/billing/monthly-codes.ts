// Medicare community health integration (CHI) and principal illness navigation (PIN) codes (BILL-302, BILL-303).
// These are billed once a calendar month from the month's recorded time: a base code for the first block of minutes
// and an add-on code for each further block. Staff record time as signed notes that carry the base code; the notes
// make no charge of their own. The month's charge is built from their total.
// The minute thresholds are settings. The defaults (60 and 30) follow CMS's code descriptors for G0019, G0023, G0024,
// G0140 and G0146; an agency confirms them before billing.
import { openFor } from '../platform-console/holdings.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { timesOverlap } from './checks.js';
import { billingSettings, create, find, isoDate, n, rows, staffFacts, update, type Row } from './store.js';

export const FAMILIES = {
  chi: { base: 'G0019', addOn: 'G0022', label: 'Community health integration' },
  pin: { base: 'G0023', addOn: 'G0024', label: 'Principal illness navigation' },
  pin_ps: { base: 'G0140', addOn: 'G0146', label: 'Principal illness navigation, peer support' },
} as const;
export type Family = keyof typeof FAMILIES;
export const familyOf = (code: unknown): Family | null => (Object.keys(FAMILIES) as Family[]).find((f) => FAMILIES[f].base === code || FAMILIES[f].addOn === code) ?? null;
/** Every care-management family: time in one is never counted again in another. */
const ALL_CODES = Object.values(FAMILIES).flatMap((f) => [f.base, f.addOn]);

export const MONTHLY_CODES = [
  ['G0019', 'Community health integration, 60 minutes per calendar month', 'per month'], ['G0022', 'Community health integration, each additional 30 minutes per calendar month', 'per 30 min'],
  ['G0023', 'Principal illness navigation, 60 minutes per calendar month', 'per month'], ['G0024', 'Principal illness navigation, each additional 30 minutes per calendar month', 'per 30 min'],
  ['G0140', 'Principal illness navigation, peer support, 60 minutes per calendar month', 'per month'], ['G0146', 'Principal illness navigation, peer support, each additional 30 minutes per calendar month', 'per 30 min'],
] as const;
export async function ensureMonthlyCodes(ctx: Ctx): Promise<number> {
  const have = await query<{ code: string }>(`select code from o_service_code where agency_id = $1 and deleted_at is null and code = any($2::text[])`, [ctx.agency.id, MONTHLY_CODES.map((c) => c[0])]);
  let added = 0;
  for (const [code, name, unit] of MONTHLY_CODES) if (!have.some((h) => h.code === code)) { await create(ctx, 'service_code', { code, name, description: name, program_type: 'other', unit_basis: unit, status: 'active', source: 'HCPCS Level II (CMS)', standard: true }); added += 1; }
  return added;
}

export interface MonthlySettings { baseMinutes: number; addOnMinutes: number }
export const monthlySettings = (ctx: Ctx): MonthlySettings => ({ baseMinutes: 60, addOnMinutes: 30, ...((billingSettings(ctx) as unknown as { monthlyTime?: Partial<MonthlySettings> }).monthlyTime ?? {}) });

/** Base and add-on units for a month's minutes. Nothing is billable below the base. */
export function unitsFor(minutes: number, s: MonthlySettings): { base: number; addOn: number; short: number } {
  if (minutes < s.baseMinutes) return { base: 0, addOn: 0, short: s.baseMinutes - minutes };
  return { base: 1, addOn: Math.floor((minutes - s.baseMinutes) / s.addOnMinutes), short: 0 };
}

const monthEnd = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10); };

/** The initiation in force for a member and service in a month, if any. */
export async function setupFor(ctx: Ctx, memberId: string, family: Family, month: string): Promise<Row | null> {
  const list = await rows(ctx, 'monthly_service_setup', 't.member_id = $2 and t.family = $3', [memberId, family], 'order by t.initiating_visit_on desc');
  return list.find((s) => String(isoDate(s.initiating_visit_on)) <= monthEnd(month) && (!s.end_date || String(isoDate(s.end_date)) >= `${month}-01`)) ?? null;
}

/** The month's time for one member and service: the signed notes counted, the minutes left out and why. */
export async function monthTime(ctx: Ctx, memberId: string, family: Family, month: string) {
  const f = FAMILIES[family];
  const notes = await rows(ctx, 'note', `t.member_id = $2 and t.service_code = any($3::text[]) and to_char(t.service_date, 'YYYY-MM') = $4 and t.status in ('signed', 'amended') and t.billable = true and coalesce(t.encounter_status, 'completed') = 'completed'`, [memberId, ALL_CODES, month], 'order by t.service_date asc, t.start_time asc nulls last');
  const mine = notes.filter((x) => x.service_code === f.base || x.service_code === f.addOn);
  const others = notes.filter((x) => !mine.includes(x));
  const counted: Array<{ id: string; number: string; date: string; minutes: number; staff_id: string | null }> = []; const leftOut: Array<{ number: string; why: string }> = [];
  for (const note of mine) {
    if (!openFor(ctx.agency, 'billing', String(isoDate(note.service_date)))) { leftOut.push({ number: String(note.number), why: 'After the last day of billing.' }); continue; }
    const minutes = n(note.duration_minutes);
    if (!minutes) { leftOut.push({ number: String(note.number), why: 'No minutes recorded.' }); continue; }
    // Time that overlaps a note already counted for another care-management service is counted there, not here.
    const clash = others.find((o) => String(o.service_date) === String(note.service_date) && timesOverlap((note.start_time as string) ?? null, (note.end_time as string) ?? null, (o.start_time as string) ?? null, (o.end_time as string) ?? null));
    if (clash) { leftOut.push({ number: String(note.number), why: `Overlaps ${clash.number}, counted for ${clash.service_code}.` }); continue; }
    counted.push({ id: note.id, number: String(note.number), date: String(isoDate(note.service_date)), minutes, staff_id: (note.author_id as string) ?? (note.signed_by as string) ?? null });
  }
  const total = counted.reduce((s, c) => s + c.minutes, 0);
  return { family, month, total, counted, leftOut, ...unitsFor(total, monthlySettings(ctx)), settings: monthlySettings(ctx), codes: f };
}

export interface MonthlyFacts { family: Family; label: string; month: string; minutes: number; baseMinutes: number; setup: 'ok' | 'missing' | 'other_practitioner'; consent: boolean; practitioner: string | null }

/** Facts for the charge check on a monthly charge. Null for any other charge. */
export async function monthlyFacts(ctx: Ctx, line: Row): Promise<MonthlyFacts | null> {
  const key = String(line.monthly_key ?? '');
  if (!key) return null;
  const [family, month] = key.split(':') as [Family, string];
  const time = await monthTime(ctx, String(line.member_id), family, month);
  const setup = await setupFor(ctx, String(line.member_id), family, month);
  return { family, label: FAMILIES[family].label, month, minutes: time.total, baseMinutes: time.settings.baseMinutes, consent: Boolean(setup?.consent_on && String(isoDate(setup.consent_on)) <= monthEnd(month)),
    setup: !setup ? 'missing' : line.supervising_user_id && setup.practitioner_id !== line.supervising_user_id && setup.practitioner_id !== line.rendering_user_id ? 'other_practitioner' : 'ok', practitioner: (setup?.practitioner_id as string) ?? null };
}

/**
 * Builds or refreshes the month's charges for one member and service from the notes: the base code, and the add-on code
 * when there is enough time. Charges already on a claim are left alone. Returns the base charge.
 */
export async function syncMonth(ctx: Ctx, memberId: string, family: Family, month: string, from: { payerId: string | null; coverageId: string | null; programId: string | null; episodeId: string | null; diagnosis: string | null; placeOfService: string | null }): Promise<Row | null> {
  const time = await monthTime(ctx, memberId, family, month);
  const setup = await setupFor(ctx, memberId, family, month);
  const key = `${family}:${month}`;
  const existing = await rows(ctx, 'service_line', `t.member_id = $2 and t.monthly_key = $3 and t.voided_at is null and t.status <> 'non_billable'`, [memberId, key]);
  if (!time.counted.length && !existing.length) return null;
  // The staff member with the most minutes is the rendering staff; the billing practitioner from the initiation supervises.
  const byStaff = new Map<string, number>();
  for (const c of time.counted) if (c.staff_id) byStaff.set(c.staff_id, (byStaff.get(c.staff_id) ?? 0) + c.minutes);
  const rendering = [...byStaff.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const staff = await staffFacts(ctx, rendering, monthEnd(month));
  const serviceDate = time.counted.length ? time.counted[time.counted.length - 1]!.date : existing[0]?.service_date ? String(isoDate(existing[0].service_date as string)) : monthEnd(month);
  const want: Array<{ code: string; units: number }> = [{ code: time.codes.base, units: time.base || 1 }, ...(time.addOn ? [{ code: time.codes.addOn, units: time.addOn }] : [])];
  let base: Row | null = null;
  const stamp = now().toISOString();
  for (const w of want) {
    const have = existing.find((l) => l.service_code === w.code);
    const data: Row = { service_date: serviceDate, minutes: time.total, units: w.units, rendering_user_id: rendering, staff_classification: staff?.classification ?? null, rendering_npi: staff?.npi ?? null, supervising_user_id: (setup?.practitioner_id as string) ?? null, unit_rule_used: `${count(time.total, 'minute')} in ${month}: ${time.settings.baseMinutes} for ${time.codes.base}, then ${time.settings.addOnMinutes} for each ${time.codes.addOn}.` };
    let line: Row;
    if (have) { if (have.claim_id) { if (w.code === time.codes.base) base = have; continue; } line = await update(ctx, 'service_line', have.id, data, 'Monthly time recounted'); }
    else {
      line = await create(ctx, 'service_line', { ...data, member_id: memberId, episode_id: from.episodeId, payer_id: from.payerId, coverage_id: from.coverageId, program_id: from.programId, service_code: w.code, monthly_key: key, place_of_service: from.placeOfService, diagnosis_1: from.diagnosis,
        status: 'held', hold_detail: 'Being checked.', paid: 0, adjusted: 0, overrides: [{ code: 'manual_units', by: ctx.user.id, at: stamp, reason: 'Units come from the month’s recorded time' }] });
    }
    if (w.code === time.codes.base) base = line;
  }
  // An add-on that the month's time no longer supports is taken back, unless it is already on a claim.
  for (const l of existing) if (!want.some((w) => w.code === l.service_code) && !l.claim_id) await update(ctx, 'service_line', l.id, { status: 'non_billable', non_billable_reason: 'The month’s recorded time no longer supports this add-on.' }, 'Monthly time recounted');
  const { recheckLine } = await import('./lines.js');
  for (const l of await rows(ctx, 'service_line', `t.member_id = $2 and t.monthly_key = $3 and t.claim_id is null and t.status in ('held', 'ready')`, [memberId, key])) await recheckLine(ctx, l.id);
  return base ? find(ctx, 'service_line', base.id) : null;
}
