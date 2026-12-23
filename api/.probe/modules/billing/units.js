import { count } from '../../lib/words.js';
export const unitRules = ['encounter', 'per_15_any', 'per_15_rule_of_8', 'per_hour', 'per_day', 'per_month'];
export const isUnitRule = (value) => typeof value === 'string' && unitRules.includes(value);
const timeBased = ['per_15_any', 'per_15_rule_of_8', 'per_hour'];
export const ruleNeedsMinutes = (rule) => timeBased.includes(rule);
export function computeUnits(rule, minutes) {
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
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
/**
 * Charge and expected payment for a line. Returns null amounts when the rate is missing or zero:
 * the software never fills in a rate on its own.
 */
export function priceLine(input) {
    const rate = typeof input.rate === 'number' && Number.isFinite(input.rate) ? input.rate : null;
    if (rate === null || rate <= 0)
        return { charge: null, expected: null, rateSet: false, encounterOnly: false };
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
