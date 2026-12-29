// The arithmetic and the refusals of a prescription. Pure, so each rule is tested without a database.
// Federal rules used here: 21 CFR 1306.12 (no refills for Schedule II; several prescriptions up to a 90-day supply in all) and
// 21 CFR 1306.22 (Schedule III and IV: no more than five refills).
import { licenseProblem } from '../workforce/logic.js';
import { daysBetween } from '../clinical/rules.js';
import { amountText, chartWarnings } from '../meds/rules.js';

export interface TaperStep { dose_amount: number; frequency: string; days: number }
export interface Sig {
  sig_text?: string | null; dose_amount?: number | null; frequency?: string | null; duration_days?: number | null; as_needed?: boolean | null; prn_reason?: string | null; steps_schedule?: TaperStep[] | null;
}
export interface Labels { unit: string; route: string; frequency: (value: string) => string }
/** The directions as one sentence: typed words as they are, else built from the parts. Null when there is not enough to say. */
export function directionsOf(s: Sig, l: Labels): string | null {
  if (s.sig_text?.trim()) return s.sig_text.trim();
  const way = l.route ? `, ${l.route.toLowerCase()}` : '';
  const prn = s.as_needed ? ` as needed${s.prn_reason?.trim() ? ` for ${s.prn_reason.trim()}` : ''}` : '';
  if (s.steps_schedule?.length) {
    if (s.steps_schedule.some((x) => !(x.dose_amount > 0) || !x.frequency || !(x.days >= 1)) || !l.unit) return null;
    return `${s.steps_schedule.map((x, i) => `${i ? 'then ' : ''}${amountText(x.dose_amount, l.unit)} ${l.frequency(x.frequency)} for ${x.days} ${x.days === 1 ? 'day' : 'days'}`).join(', ')}${way}${prn}`;
  }
  if (!(Number(s.dose_amount) > 0) || !l.unit || !s.frequency) return null;
  return `${amountText(Number(s.dose_amount), l.unit)}${way}, ${l.frequency(s.frequency)}${prn}${s.duration_days ? ` for ${s.duration_days} ${Number(s.duration_days) === 1 ? 'day' : 'days'}` : ''}`;
}

const PER_DAY: Record<string, number> = { daily: 1, bid: 2, tid: 3, qid: 4, q4h: 6, q6h: 4, q8h: 3, q12h: 2, bedtime: 1, every_other_day: 1 / 2, weekly: 1 / 7, monthly: 1 / 30 };
/** What the quantity really lasts, when the directions say enough to know and it is not the days' supply written. */
export function supplyProblem(s: Sig & { dose_unit?: string | null; quantity?: number | null; quantity_unit?: string | null; days_supply?: number | null }, l: Pick<Labels, 'unit' | 'frequency'>): string | null {
  const [dose, quantity, days, perDay] = [Number(s.dose_amount), Number(s.quantity), Number(s.days_supply), PER_DAY[String(s.frequency)] ?? 0];
  // As needed, tapered and typed directions have no fixed use a day, and a quantity in another unit says nothing about the doses.
  if (s.as_needed || s.sig_text?.trim() || s.steps_schedule?.length || !s.dose_unit || s.dose_unit !== s.quantity_unit || !(dose > 0 && quantity > 0 && days > 0 && perDay)) return null;
  const lasts = Math.floor(quantity / (dose * perDay) + 1e-9);
  return lasts === days ? null : `At ${amountText(dose, l.unit)} ${l.frequency(String(s.frequency))}, ${amountText(quantity, l.unit)} ${quantity === 1 ? 'lasts' : 'last'} ${lasts} ${lasts === 1 ? 'day' : 'days'}, not ${days}.`;
}

/** Why this number of refills cannot be written, or null. */
export function refillProblem(refills: number, schedule: string | null | undefined): string | null {
  if (!Number.isInteger(refills) || refills < 0 || refills > 12) return 'Refills must be a whole number from 0 to 12.';
  if (schedule === '2' && refills > 0) return 'A Schedule II prescription cannot have refills (21 CFR 1306.12). Write another prescription with a later earliest fill date.';
  if ((schedule === '3' || schedule === '4') && refills > 5) return 'A Schedule III or IV prescription cannot have more than 5 refills (21 CFR 1306.22).';
  return null;
}
/** Several Schedule II prescriptions written together: each later one says when it may first be filled, and together they cover at most 90 days. */
export function seriesProblem(fills: Array<{ days_supply: number; earliest_fill_on: string | null }>, writtenOn: string): string | null {
  if (fills.length < 2) return null;
  if (fills.some((f, i) => i > 0 && !f.earliest_fill_on)) return 'Each later prescription needs an earliest fill date.';
  if (fills.some((f) => f.earliest_fill_on && f.earliest_fill_on < writtenOn)) return 'An earliest fill date cannot be before today.';
  if (fills.some((f, i) => i > 0 && f.earliest_fill_on! <= (fills[i - 1]!.earliest_fill_on ?? writtenOn))) return 'Each earliest fill date must be after the previous one.';
  if (fills.reduce((n, f) => n + f.days_supply, 0) > 90) return 'Schedule II prescriptions written together cannot cover more than 90 days (21 CFR 1306.12).';
  return null;
}

export const KG_PER_LB = 0.45359237;
export const weightDose = (perKg: number, weightLb: number) => Math.round(perKg * weightLb * KG_PER_LB * 100) / 100;

export interface Warning { kind: 'allergy' | 'duplicate' | 'restricted' | 'weight' | 'interaction' | 'condition' | 'dose' | 'supply' | 'unchecked'; severity: string | null; text: string; /** What on the chart it speaks of. */ about?: { object: string; id: string }; /** About something restricted, so it is not kept on the prescription. */ match_id?: string; restricted?: true }
export interface Chart {
  allergies: Array<{ allergen: string; reaction: string | null; severity: string | null; severityLabel?: string | null }>;
  /** What the member already takes, or has a prescription waiting for. */ taking: Array<{ name: string; number: string; object?: string; id?: string; sensitive?: boolean }>;
  weight?: { on: string; today: string; limit: number } | null;
}
/**
 * What the member's own chart can tell: an allergy to it or its family, the same medication twice, an old weight.
 * Families are those of meds/drug-families.ts. Interaction, condition and dose range checks need the vendor's drug database and are not made here.
 */
export function chartChecks(name: string, chart: Chart): Warning[] {
  const out: Warning[] = [];
  for (const a of chart.allergies) for (const w of chartWarnings(name, [a], [])) out.push({ kind: 'allergy', severity: a.severityLabel ?? a.severity, text: w.text });
  for (const t of chart.taking) if (chartWarnings(name, [], [t]).length) out.push({ kind: 'duplicate', severity: null, text: `Already on the chart: ${t.name}${t.number ? `, ${t.number}` : ''}`, ...(t.object && t.id ? { about: { object: t.object, id: t.id } } : {}), ...(t.sensitive ? { restricted: true as const } : {}) });
  if (chart.weight && daysBetween(chart.weight.on, chart.weight.today) > chart.weight.limit) out.push({ kind: 'weight', severity: null, text: `The weight used was taken more than ${chart.weight.limit} days ago` });
  return out;
}

export interface Credential { id: string; type: string; identifier: string | null; state: string | null; site_id: string | null; expiry_date: string | null; name?: string | null; issue_date?: string | null; verification_status?: string | null }
/** The DEA registration and state license that match the prescribing location, or why a controlled prescription is refused (21 CFR 1306.05). */
export function credentialsFor(rows: Credential[], site: { id: string; name: string; state: string | null }, today: string): { dea: Credential; license: Credential } | { problem: string } {
  const good = (r: Credential) => Boolean(r.identifier?.trim() && r.expiry_date && r.expiry_date >= today);
  const state = site.state || 'CA';
  const deas = rows.filter((r) => r.type === 'dea' && r.site_id === site.id);
  const licenses = rows.filter((r) => r.type === 'professional_license' && (!r.site_id || r.site_id === site.id) && (r.state ?? state) === state);
  const why = (list: Credential[], what: string) => (!list.length ? `No ${what} is recorded for ${site.name}.` : list.some((r) => !r.identifier?.trim()) ? `The ${what} for ${site.name} has no number.` : list.some((r) => !r.expiry_date) ? `The ${what} for ${site.name} has no expiration date.` : `The ${what} for ${site.name} has expired.`);
  const invalid = (r: Credential, what = 'The state license') => licenseProblem({ name: r.name || what, issued_on: r.issue_date ?? null, expires_on: r.expiry_date, verified: r.verification_status === 'verified' }, today);
  // The registration counts like the license: on file with its number, checked by somebody, and in force on the day.
  const registered = deas.filter(good); if (!registered.length) return { problem: why(deas, 'DEA registration') };
  const dea = registered.find((r) => !invalid(r, 'The DEA registration')); if (!dea) return { problem: invalid(registered[0]!, 'The DEA registration')! };
  const numbered = licenses.filter(good); if (!numbered.length) return { problem: why(licenses, 'state license') };
  const license = numbered.find((r) => !invalid(r)); if (!license) return { problem: invalid(numbered[0]!)! };
  return { dea, license };
}

/** When the next long-acting injection is due, from the last one and the interval. */
export const injectionDue = (lastOn: string | null, everyDays: number | null, addDays: (day: string, n: number) => string): string | null => (lastOn && everyDays && everyDays >= 1 ? addDays(lastOn, everyDays) : null);
