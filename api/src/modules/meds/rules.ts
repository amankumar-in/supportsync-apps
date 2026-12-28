// The arithmetic of medication orders: which doses are due, when a dose counts as late, and when an as-needed dose may be given.
// Pure, so every rule is tested without a database.
import { addDays, addMonths, daysBetween, zonedTime } from '../clinical/rules.js';
import { dayIn } from '../../lib/agency-date.js';
import { meetsAllergy, sameMedication } from './drug-families.js';

export interface MedSettings {
  on: boolean; programs: string[]; manager_id: string | null;
  /** The agency's own policy: how long before and after the due time a dose is on time, and when to ask about an as-needed dose. */
  before_minutes: number | null; after_minutes: number | null; follow_up_minutes: number | null;
  second_check: boolean; community_care: boolean; phone_sign_days: number | null; refill_days: number;
  /** How many days before a long-acting injection is due the reminder is made. */ injection_reminder_days: number;
  results_reviewer_id: string | null; result_release: 'after_review' | 'immediate'; result_release_by_type: Partial<Record<'lab' | 'imaging' | 'point_of_care', 'after_review' | 'immediate' | null>>; overdue_days: number;
}
export const DEFAULTS: MedSettings = { on: false, programs: [], manager_id: null, before_minutes: null, after_minutes: null, follow_up_minutes: null, second_check: true, community_care: false, phone_sign_days: null, refill_days: 7, injection_reminder_days: 7, results_reviewer_id: null, result_release: 'after_review', result_release_by_type: {}, overdue_days: 14 };

/** The kinds of order that bring a result. Each may have its own rule for when the member sees it; one without follows the agency's. */
export const RESULT_TYPES = ['lab', 'imaging', 'point_of_care'] as const;
export type Release = 'after_review' | 'immediate';
export const releaseFor = (s: Pick<MedSettings, 'result_release' | 'result_release_by_type'>, type: unknown): Release => s.result_release_by_type?.[type as (typeof RESULT_TYPES)[number]] ?? s.result_release;

export interface Hold { from: string; until: string | null; reason?: string | null }
export interface Plan {
  schedule: string; times: string[] | null; repeat: string | null; weekdays: number[] | null; every_days: number | null; month_day: number | null;
  start_at: string; end_at: string | null; stopped_at?: string | null; holds?: Hold[] | null; prn_min_hours?: number | null; prn_max_doses?: number | null;
}
export const TAKEN = ['given', 'assisted', 'caregiver', 'away_taken'];
export const isTaken = (outcome: unknown) => TAKEN.includes(String(outcome));
export const NEEDS_REASON = ['refused', 'held', 'unavailable', 'missed', 'other'];
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The reason a schedule cannot be saved, or null. */
export function planProblem(p: Plan): string | null {
  if (p.end_at && p.end_at <= p.start_at) return 'End must be after Start.';
  if (p.schedule === 'prn') {
    // The first dose of 24 hours is at its start and each next one the hours later, so no more than this many fit.
    const fit = Number(p.prn_min_hours) > 0 ? Math.ceil(24 / Number(p.prn_min_hours)) : null;
    return fit !== null && Number(p.prn_max_doses) > fit ? `At least ${Number(p.prn_min_hours)} hours between doses allows no more than ${fit} in 24 hours.` : null;
  }
  const times = p.times ?? [];
  if (p.schedule === 'once') return null;
  if (!times.length) return 'Add at least one time.';
  if (times.some((t) => !TIME.test(t)) || new Set(times).size !== times.length) return 'Each time must be unique.';
  if (p.repeat === 'weekdays' && !(p.weekdays?.length && p.weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))) return 'Choose at least one day of the week.';
  if (p.repeat === 'interval' && !((p.every_days ?? 0) >= 1)) return 'Enter how many days are between doses.';
  if (p.repeat === 'monthly' && !((p.month_day ?? 0) >= 1 && p.month_day! <= 31)) return 'Choose the day of the month.';
  return null;
}

const dayMatches = (p: Plan, day: string, firstDay: string): boolean => {
  if (p.repeat === 'weekdays') return (p.weekdays ?? []).includes(new Date(`${day}T12:00:00Z`).getUTCDay());
  if (p.repeat === 'interval') return daysBetween(firstDay, day) % (p.every_days ?? 1) === 0;
  if (p.repeat === 'monthly') { const last = Number(addDays(`${addMonths(`${day.slice(0, 7)}-01`, 1)}`, -1).slice(8)); return Number(day.slice(8)) === Math.min(p.month_day!, last); }
  return true;
};

export interface Due { at: Date; held: boolean }
/** Every scheduled time of an order from one day to another, in the agency's time zone. A held dose is listed and marked. */
export function dueTimes(p: Plan, from: string, to: string, tz: string): Due[] {
  if (p.schedule === 'prn') return [];
  const start = new Date(p.start_at); const end = p.end_at ? new Date(p.end_at) : null; const stop = p.stopped_at ? new Date(p.stopped_at) : null;
  const held = (at: Date) => (p.holds ?? []).some((h) => at >= new Date(h.from) && (!h.until || at < new Date(h.until)));
  const live = (at: Date) => at >= start && (!end || at <= end) && (!stop || at < stop);
  if (p.schedule === 'once') { const day = dayIn(tz, start); return day >= from && day <= to && (!stop || start < stop) ? [{ at: start, held: held(start) }] : []; }
  const firstDay = dayIn(tz, start); const out: Due[] = [];
  for (let day = from < firstDay ? firstDay : from; day <= to; day = addDays(day, 1)) {
    if (end && day > dayIn(tz, end)) break;
    if (!dayMatches(p, day, firstDay)) continue;
    for (const t of [...(p.times ?? [])].sort()) { const at = zonedTime(day, t, tz); if (live(at)) out.push({ at, held: held(at) }); }
  }
  return out;
}

export type DoseState = 'later' | 'due' | 'overdue';
/** Where an unrecorded dose stands against the agency's own window. */
export function doseState(due: Date, at: Date, s: Pick<MedSettings, 'before_minutes' | 'after_minutes'>): DoseState {
  const ms = 60_000;
  if (at.getTime() < due.getTime() - (s.before_minutes ?? 0) * ms) return 'later';
  return at.getTime() <= due.getTime() + (s.after_minutes ?? 0) * ms ? 'due' : 'overdue';
}
export const outsideWindow = (due: Date, at: Date, s: Pick<MedSettings, 'before_minutes' | 'after_minutes'>) => doseState(due, at, s) !== 'due';

/** Why an as-needed dose may not be given at this time, or null. `taken` are the times it was taken, in any order. */
export function prnProblem(rule: { min_hours: number; max_doses: number }, taken: Date[], at: Date): { reason: 'too_soon' | 'too_many'; next: Date } | null {
  const hour = 3_600_000; const near = taken.filter((t) => Math.abs(t.getTime() - at.getTime()) < rule.min_hours * hour);
  if (near.length) return { reason: 'too_soon', next: new Date(Math.max(...near.map((t) => t.getTime())) + rule.min_hours * hour) };
  // No 24 hours that contain this dose may hold more than the most allowed.
  const all = [...taken, at].map((t) => t.getTime()).sort((a, b) => a - b);
  for (const from of all.filter((t) => t <= at.getTime() && t > at.getTime() - 24 * hour)) {
    const within = all.filter((t) => t >= from && t < from + 24 * hour);
    if (within.length > rule.max_doses) return { reason: 'too_many', next: new Date(from + 24 * hour) };
  }
  return null;
}
export function nextPrn(rule: { min_hours: number; max_doses: number }, taken: Date[], at: Date): Date | null {
  let when = at;
  for (let i = 0; i <= taken.length + 1; i++) { const p = prnProblem(rule, taken, when); if (!p) return i ? when : null; when = p.next; }
  return when;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const clock = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h! % 12 || 12}:${String(m).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`; };
const joined = (parts: string[]) => (parts.length < 3 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
export const amountText = (amount: number, unit: string) => `${Number(amount)} ${unit}${Number(amount) > 1 && /^(tablet|capsule|unit|puff|drop|application|packet|suppository|spray)$/.test(unit) ? (unit === 'suppository' ? '' : 's') : ''}${Number(amount) > 1 && unit === 'patch' ? 'es' : ''}`.replace(/suppository$/, Number(amount) > 1 ? 'suppositories' : 'suppository');

/** How often, as a member reads it, in both languages. */
const OFTEN = {
  once: { en: 'one time', es: 'una vez' }, daily: { en: 'every day', es: 'todos los días' },
  prn: { en: (what: string, hours: string, doses: string) => `as needed for ${what}. At least ${hours} hours between doses, no more than ${doses} in 24 hours`, es: (what: string, hours: string, doses: string) => `según sea necesario para ${what}. Al menos ${hours} horas entre dosis, no más de ${doses} en 24 horas` },
  days: { en: (n: string) => `every ${n} days`, es: (n: string) => `cada ${n} días` }, monthly: { en: (day: string) => `on day ${day} of each month`, es: (day: string) => `el día ${day} de cada mes` },
};
/** How often, in words. */
export function frequency(o: Plan & { prn_symptoms?: string | null; prn_min_hours?: number | null; prn_max_doses?: number | null }): string {
  if (o.schedule === 'once') return OFTEN.once.en;
  if (o.schedule === 'prn') return OFTEN.prn.en(`${o.prn_symptoms}`, `${o.prn_min_hours}`, `${o.prn_max_doses}`);
  const times = joined([...(o.times ?? [])].sort().map(clock));
  const days = o.repeat === 'weekdays' ? `every ${joined([...(o.weekdays ?? [])].sort().map((d) => WEEKDAYS[d]!))}` : o.repeat === 'interval' ? (o.every_days === 1 ? OFTEN.daily.en : OFTEN.days.en(`${o.every_days}`)) : o.repeat === 'monthly' ? OFTEN.monthly.en(`${o.month_day}`) : OFTEN.daily.en;
  return `${days} at ${times}`;
}
const DIAS: Record<string, string> = { Sunday: 'domingo', Monday: 'lunes', Tuesday: 'martes', Wednesday: 'miércoles', Thursday: 'jueves', Friday: 'viernes', Saturday: 'sábado' };
/** The words of `frequency` in Spanish, for the member website: only what that function writes itself. Words somebody typed stay as typed. */
export function frequencyInSpanish(text: string): string {
  const y = (list: string) => list.replace(/ and /g, ' y ');
  const at = (times: string) => `${/^1:/.test(times) && !/ and |,/.test(times) ? 'a la' : 'a las'} ${y(times)}`;
  if (text === OFTEN.once.en) return OFTEN.once.es;
  const prn = /^as needed for (.*)\. At least (\S+) hours between doses, no more than (\S+) in 24 hours$/.exec(text); if (prn) return OFTEN.prn.es(prn[1]!, prn[2]!, prn[3]!);
  const m = /^(every day|every (\d+) days|every ((?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)(?:(?:, | and )(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday))*)|on day (\d+) of each month) at ((?:\d{1,2}:\d{2} [AP]M)(?:(?:, | and )\d{1,2}:\d{2} [AP]M)*)$/.exec(text); if (!m) return text;
  const days = m[2] ? OFTEN.days.es(m[2]) : m[3] ? `cada ${y(m[3].replace(/[A-Z][a-z]+day/g, (d) => DIAS[d] ?? d))}` : m[4] ? OFTEN.monthly.es(m[4]) : OFTEN.daily.es;
  return `${days} ${at(m[5]!)}`;
}
/** The sentence of directions, built from the parts of the order. */
/** A dose written by weight says nothing about what to take out of the container, so the order also says how many tablets or milliliters it is. */
export const MEASURED = ['mg', 'mcg'];
export const directions = (o: Parameters<typeof frequency>[0] & { dose_amount: number }, unitLabel: string, routeLabel: string, taken?: string): string => `${amountText(o.dose_amount, unitLabel)}${taken ? ` (${taken})` : ''}, ${routeLabel.toLowerCase()}, ${frequency(o)}`;

/** Doses a day, for working out how long a supply lasts. */
export function dosesADay(p: Plan): number {
  if (p.schedule !== 'scheduled') return 0;
  const n = p.times?.length ?? 0;
  return p.repeat === 'weekdays' ? (n * (p.weekdays?.length ?? 0)) / 7 : p.repeat === 'interval' ? n / (p.every_days ?? 1) : p.repeat === 'monthly' ? (n * 12) / 365 : n;
}

/** `restricted`: about something restricted, so it is not kept on the order. */
export interface Warning { kind: 'allergy' | 'duplicate' | 'restricted'; text: string; match_id?: string; restricted?: true }
/** How an allergy on the chart is told beside a medication. */
export const allergyText = (a: { allergen: string; reaction: string | null }, why: string) => `Allergy on the chart: ${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}${why ? `. ${why.replace(/\.$/, '')}.` : ''}`;
/**
 * What the chart itself can tell: an allergy to the medication or to its family, or the same medication already ordered.
 * Interactions, conditions and dose ranges need a drug database, which is not connected.
 */
export function chartWarnings(name: string, allergies: Array<{ allergen: string; reaction: string | null }>, orders: Array<{ name: string; number: string }>): Warning[] {
  return [
    ...allergies.flatMap((a) => { const m = meetsAllergy(name, a.allergen); return m ? [{ kind: 'allergy' as const, text: allergyText(a, m.why) }] : []; }),
    ...orders.filter((o) => sameMedication(name, o.name)).map((o) => ({ kind: 'duplicate' as const, text: `Already ordered: ${o.name}, ${o.number}` })),
  ];
}

export function settingsProblem(s: MedSettings): string | null {
  if (!s.on) return null;
  if (!s.programs.length) return 'Choose at least one program that gives medications.';
  if (s.before_minutes === null || s.after_minutes === null) return 'Dose on-time window (before and after) is required.';
  if (s.follow_up_minutes === null) return 'Enter when to check the effect of an as-needed dose.';
  return null;
}

/** When a check set by a monitoring rule is next due for a medication started on a day. `done` is the last day it was done. */
export function monitoringDue(rule: { first_days: number; repeat_days: number | null }, started: string, done: string | null): string | null {
  if (!done || done < started) return addDays(started, rule.first_days);
  return rule.repeat_days ? addDays(done, rule.repeat_days) : null;
}
export const nextOrderDate = (from: string, every: number, unit: string) => (unit === 'month' ? addMonths(from, every) : addDays(from, every * 7));

/** A result that is a plain number can be drawn on a line; "<0.5", "positive" and dates cannot. */
export const numericResult = (value: unknown): number | null => (/^\s*-?\d+(\.\d+)?\s*$/.test(String(value ?? '')) ? Number(value) : null);
