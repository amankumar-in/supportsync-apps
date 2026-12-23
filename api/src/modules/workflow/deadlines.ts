// Turning a deadline rule ("30 days after the authorization decision") into a date. Pure functions.
import { addBusinessDays, addCalendarDays, addMonths, dateInZone, isDateString, rollToBusinessDay, type BusinessCalendar } from './calendar.js';
import { evaluate, type EvalOptions, type Scope } from './conditions.js';
import type { Anchor, ClockDef, ClockUnit, DeadlineRule, SourceLabel } from './types.js';

export interface EffectiveClock {
  clockKey: string | null;
  name: string | null;
  amount: number | null;
  unit: ClockUnit;
  direction: 'after' | 'before';
  anchor: Anchor | null;
  label: SourceLabel;
  text: string;
  confirmed: boolean;
  roll: 'none' | 'next_business_day' | 'previous_business_day';
  leadTimes: number[];
  edition?: string;
  warnDays?: number;
  party: 'agency' | 'plan' | 'state';
}

/** The clock a step's deadline rule points at, after variants ("expedited") are applied. Null when the rule names a clock that is gone. */
export function resolveClock(rule: DeadlineRule, clocks: ClockDef[], scope?: Scope, options?: EvalOptions): EffectiveClock | null {
  let key = rule.clock;
  if (scope) for (const variant of rule.variants ?? []) if (evaluate(variant.when, scope, options)) { key = variant.clock; break; }
  if (key) {
    const clock = clocks.find((c) => c.key === key);
    if (!clock) return null;
    return { clockKey: clock.key, name: clock.name, amount: clock.amount, unit: clock.unit, direction: clock.direction, anchor: clock.anchor, label: clock.label, text: clock.text, confirmed: clock.confirmed, roll: clock.roll ?? 'none', leadTimes: clock.leadTimes ?? [], edition: clock.edition, warnDays: clock.warnDays, party: clock.party ?? 'agency' };
  }
  if (rule.amount === undefined || !rule.unit) return null;
  const label = rule.label ?? 'AGENCY';
  return {
    clockKey: null, name: null, amount: rule.amount, unit: rule.unit, direction: rule.direction ?? 'after', anchor: rule.anchor ?? { type: 'step_available' }, label, text: rule.text ?? '',
    // A deadline typed straight onto a step counts as confirmed unless it is marked "to verify".
    confirmed: rule.confirmed ?? label !== 'TV', roll: 'none', leadTimes: [], party: 'agency',
  };
}

/** The instant a calendar date begins in a time zone. */
export function startOfDayInZone(date: string, timezone: string): Date {
  const guess = new Date(`${date}T00:00:00Z`);
  // Shift by the zone's offset at that moment; a second pass settles days when the clocks change.
  let at = guess;
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
    at = new Date(guess.getTime() - (asUtc - at.getTime()));
  }
  return at;
}

export interface Deadline { date: string; at: Date | null }

/**
 * The due date for a length of time before or after an anchor.
 * Business days never count the anchor day itself. Hours give an exact instant as well as a date.
 * Returns null when there is no anchor yet, no length, or the unit is not a length of time.
 */
export function computeDeadline(clock: Pick<EffectiveClock, 'amount' | 'unit' | 'direction' | 'roll'>, anchor: string | Date | null | undefined, calendar: BusinessCalendar, timezone: string): Deadline | null {
  if (anchor === null || anchor === undefined || anchor === '' || clock.amount === null || clock.unit === 'attempts') return null;
  const sign = clock.direction === 'before' ? -1 : 1;
  const anchorInstant = anchor instanceof Date ? anchor : isDateString(anchor) ? null : new Date(anchor);
  if (anchorInstant && Number.isNaN(anchorInstant.getTime())) return null;
  const anchorDate = anchorInstant ? dateInZone(anchorInstant, timezone) : (anchor as string);

  if (clock.unit === 'hours') {
    const from = anchorInstant ?? startOfDayInZone(anchorDate, timezone);
    const at = new Date(from.getTime() + sign * clock.amount * 3600_000);
    return { date: dateInZone(at, timezone), at };
  }
  let date: string;
  switch (clock.unit) {
    case 'business_days':
    case 'working_days': date = addBusinessDays(anchorDate, sign * clock.amount, calendar); break;
    case 'weeks': date = addCalendarDays(anchorDate, sign * clock.amount * 7); break;
    case 'months': date = addMonths(anchorDate, sign * clock.amount); break;
    default: date = addCalendarDays(anchorDate, sign * clock.amount);
  }
  if (clock.roll === 'next_business_day') date = rollToBusinessDay(date, calendar, 'next');
  if (clock.roll === 'previous_business_day') date = rollToBusinessDay(date, calendar, 'previous');
  return { date, at: null };
}

/** Adds a duration ("1 business day", "2 hours") to an instant; used for task due dates and waits in automation. */
export function addDuration(from: Date, duration: { amount: number; unit: 'minutes' | 'hours' | 'calendar_days' | 'business_days' | 'weeks' }, calendar: BusinessCalendar, timezone: string): { date: string; at: Date } {
  if (duration.unit === 'minutes' || duration.unit === 'hours') {
    const at = new Date(from.getTime() + duration.amount * (duration.unit === 'minutes' ? 60_000 : 3600_000));
    return { date: dateInZone(at, timezone), at };
  }
  const start = dateInZone(from, timezone);
  const date = duration.unit === 'business_days' ? addBusinessDays(start, duration.amount, calendar) : addCalendarDays(start, duration.amount * (duration.unit === 'weeks' ? 7 : 1));
  // Keep the time of day, so "wait 2 days" resumes at the same hour.
  const at = new Date(startOfDayInZone(date, timezone).getTime() + (from.getTime() - startOfDayInZone(start, timezone).getTime()));
  return { date, at };
}

export const describeClock = (clock: Pick<EffectiveClock, 'amount' | 'unit' | 'direction'>): string => {
  if (clock.amount === null) return 'No length on record';
  const unit = clock.unit.replace('_', ' ');
  return `${clock.amount} ${clock.amount === 1 ? unit.replace(/s$/, '') : unit} ${clock.direction}`;
};
