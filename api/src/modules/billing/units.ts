import { count } from '../../lib/words.js';
// How minutes become billable units. The rule comes from the payer contract (never from a guess);
// the rule that was applied is stored on the charge so anyone can see how the number was reached.

export type UnitRule = 'encounter' | 'per_15_any' | 'per_15_rule_of_8' | 'per_hour' | 'per_day' | 'per_month';

export const unitRules: UnitRule[] = ['encounter', 'per_15_any', 'per_15_rule_of_8', 'per_hour', 'per_day', 'per_month'];
export const isUnitRule = (value: unknown): value is UnitRule => typeof value === 'string' && (unitRules as string[]).includes(value);

export interface UnitResult {
  units: number;
  rule: UnitRule;
  /** Plain-language account of the calculation, stored on the charge. */
  explanation: string;
  /** The rule needs minutes and none were recorded. */
  needsMinutes: boolean;
  /** The time is too short to report under this rule (for example 7 minutes under the 8-minute rule). */
  notReportable: boolean;
}

const timeBased: UnitRule[] = ['per_15_any', 'per_15_rule_of_8', 'per_hour'];
export const ruleNeedsMinutes = (rule: UnitRule) => timeBased.includes(rule);

export function computeUnits(rule: UnitRule, minutes: number | null | undefined): UnitResult {
  const base = { rule, needsMinutes: false, notReportable: false };
  if (!ruleNeedsMinutes(rule)) {
    const label = rule === 'encounter' ? 'One unit per encounter or attempt' : rule === 'per_day' ? 'One unit per day' : 'One unit per month';
    return { ...base, units: 1, explanation: `${label}.` };
  }
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes < 0) {
    return { ...base, units: 0, needsMinutes: true, explanation: 'This contract counts units from minutes, and the note has no minutes.' };
  }
  const whole = Math.floor(minutes);
  switch (rule) {
    case 'per_15_any': {
      // Any started 15 minutes counts: 1 to 15 minutes = 1 unit, 16 to 30 = 2.
      const units = Math.ceil(whole / 15);
      return { ...base, units, notReportable: units === 0, explanation: `${count(whole, 'minute')} at 15 minutes per unit, any part counts: ${units} ${units === 1 ? 'unit' : 'units'}.` };
    }
    case 'per_15_rule_of_8': {
      // Rule of Eights: under 8 minutes is not reportable; 8 to 22 = 1; 23 to 37 = 2; 38 to 52 = 3.
      const units = Math.floor((whole + 7) / 15);
      return {
        ...base, units, notReportable: units === 0,
        explanation: units === 0 ? `${count(whole, 'minute')} is under 8 minutes, which is not reportable under the 8-minute rule.` : `${count(whole, 'minute')} at 15 minutes per unit, 8-minute rule: ${units} ${units === 1 ? 'unit' : 'units'}.`,
      };
    }
    default: {
      // Hourly: whole hours, and a remainder of 30 minutes or more counts as one more hour.
      const units = Math.floor((whole + 30) / 60);
      return { ...base, units, notReportable: units === 0, explanation: `${count(whole, 'minute')} at one unit per hour (30 minutes or more rounds up): ${units} ${units === 1 ? 'unit' : 'units'}.` };
    }
  }
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export type PaymentBasis = 'per_unit' | 'per_encounter' | 'per_diem' | 'case_rate_month' | 'case_rate_authorization' | 'flat' | 'capitation' | 'encounter_only';
/** Bases under which the plan pays nothing for a claim line: the service is reported, and the money (if any) comes another way. */
export const REPORTED_ONLY: readonly string[] = ['capitation', 'encounter_only'];

/**
 * Charge and expected payment for a line. Returns null amounts when the rate is missing or zero:
 * the software never fills in a rate on its own.
 */
export function priceLine(input: { rate: number | null | undefined; chargeRate?: number | null; basis: PaymentBasis; units: number; caseRateAlreadyCounted?: boolean }): { charge: number | null; expected: number | null; rateSet: boolean; encounterOnly: boolean } {
  if (REPORTED_ONLY.includes(input.basis)) {
    // Reported, never paid by the line. The billed charge is the contract's charge amount when it has one, else zero; the capitation amount never stands on a line.
    const own = typeof input.chargeRate === 'number' && input.chargeRate > 0 ? round2(input.chargeRate * input.units) : 0;
    return { charge: own, expected: 0, rateSet: true, encounterOnly: true };
  }
  const rate = typeof input.rate === 'number' && Number.isFinite(input.rate) ? input.rate : null;
  if (rate === null || rate <= 0) return { charge: null, expected: null, rateSet: false, encounterOnly: false };
  const chargeRate = typeof input.chargeRate === 'number' && input.chargeRate > 0 ? input.chargeRate : rate;
  if (input.basis === 'case_rate_month' || input.basis === 'case_rate_authorization') {
    // The plan pays one amount per member per month, or once per authorization (an outreach case rate). Every service is
    // still reported; only the first carries the money.
    const first = !input.caseRateAlreadyCounted;
    const charge = typeof input.chargeRate === 'number' && input.chargeRate > 0 ? round2(input.chargeRate * input.units) : first ? rate : 0;
    return { charge, expected: first ? rate : 0, rateSet: true, encounterOnly: !first };
  }
  const multiplier = input.basis === 'flat' ? 1 : input.units;
  return { charge: round2(chargeRate * multiplier), expected: round2(rate * multiplier), rateSet: true, encounterOnly: false };
}

export { round2 };

/** Units a person typed on a charge. Units the product set itself (a month's recorded time, lines combined on a claim) are not a change by hand. */
export const typedUnits = (line: Record<string, unknown>): boolean => !line.monthly_key
  && (Array.isArray(line.overrides) ? line.overrides as Array<{ code?: string; reason?: string }> : []).some((o) => o?.code === 'manual_units' && !String(o.reason ?? '').startsWith('Combined with'));
/** What to say when typed units differ from what the contract's rule gives, or cannot be compared with it. Null when they agree. */
export function unitsDiffer(rule: UnitRule, minutes: number | null, units: number, days = 1): string | null {
  const one = computeUnits(rule, minutes); const given = rule === 'per_day' && days > 1 ? { ...one, units: days, explanation: `One unit per day, ${count(days, 'day')}.` } : one;
  if (given.needsMinutes) return `The units were entered manually, and the charge has no minutes to check them against the contract’s rule.`;
  return given.units === units ? null : `The units were manually changed to ${units}. The contract’s rule gives ${given.units}${minutes !== null && ruleNeedsMinutes(rule) ? ` for ${count(minutes, 'minute')}` : ''}.`;
}
