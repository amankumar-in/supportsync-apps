// How dates, times and numbers are written for a person: their own choice, else the agency's, else the US way (CUST-018). The web writes with it (web/src/lib/format.ts); letters, files and messages keep the US way.
import type { AgencyRow } from '../lib/context.js';

export const DATE_WAYS = ['month', 'numeric', 'day', 'iso'] as const; export const NUMBER_WAYS = ['comma', 'dot', 'space'] as const;
export interface Region { date_format: (typeof DATE_WAYS)[number]; number_format: (typeof NUMBER_WAYS)[number]; time_format: '12h' | '24h'; week_start: 0 | 1 | 6 }
const one = <T>(allowed: readonly T[], ...given: unknown[]): T => (given.find((g) => allowed.includes(g as T)) as T | undefined) ?? allowed[0]!;
/** What the agency chose for everybody who did not choose. */
export function agencyRegion(agency: Pick<AgencyRow, 'settings'>): Region {
  const r = (agency.settings?.region ?? {}) as Partial<Region>; const week = (agency.settings?.scheduling as { week_start?: unknown } | undefined)?.week_start;
  return { date_format: one(DATE_WAYS, r.date_format), number_format: one(NUMBER_WAYS, r.number_format), time_format: one(['12h', '24h'] as const, r.time_format), week_start: one([0, 1, 6] as const, week) };
}
export function regionOf(agency: Pick<AgencyRow, 'settings'>, preferences: Record<string, unknown>): Region {
  const base = agencyRegion(agency); const own = (preferences.region ?? {}) as Partial<Region>; const calendar = (preferences.calendar ?? {}) as Partial<Region>;
  return { date_format: one(DATE_WAYS, own.date_format, base.date_format), number_format: one(NUMBER_WAYS, own.number_format, base.number_format), time_format: one(['12h', '24h'] as const, calendar.time_format, base.time_format), week_start: one([0, 1, 6] as const, calendar.week_start, base.week_start) };
}
