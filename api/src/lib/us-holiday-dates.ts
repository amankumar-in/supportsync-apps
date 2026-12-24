// Dates of United States federal holidays (5 U.S.C. 6103). No imports, so it can be tested on its own.

const pad = (n: number) => String(n).padStart(2, '0');
export const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** The nth weekday (0 = Sunday) of a month; n = -1 is the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return iso(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
  return iso(year, month, lastDay - ((last - weekday + 7) % 7));
}

/** Holidays whose date moves each year. */
export function movingFederalHolidays(year: number): Array<{ name: string; date: string }> {
  return [
    { name: 'Martin Luther King Jr. Day', date: nthWeekday(year, 1, 1, 3) },
    { name: "Washington's Birthday (Presidents' Day)", date: nthWeekday(year, 2, 1, 3) },
    { name: 'Memorial Day', date: nthWeekday(year, 5, 1, -1) },
    { name: 'Labor Day', date: nthWeekday(year, 9, 1, 1) },
    { name: 'Columbus Day / Indigenous Peoples’ Day', date: nthWeekday(year, 10, 1, 2) },
    { name: 'Thanksgiving Day', date: nthWeekday(year, 11, 4, 4) },
  ];
}
/** Holidays on the same date every year. */
export const FIXED_FEDERAL_HOLIDAYS = [
  { name: "New Year's Day", month: 1, day: 1 }, { name: 'Juneteenth', month: 6, day: 19 }, { name: 'Independence Day', month: 7, day: 4 },
  { name: 'Veterans Day', month: 11, day: 11 }, { name: 'Christmas Day', month: 12, day: 25 },
];


/** The public holiday lists an agency can start from. */
export const HOLIDAY_LISTS = ['us_federal', 'california_state'] as const;
export type HolidayList = (typeof HOLIDAY_LISTS)[number];
/** California state holidays, as the California Department of Human Resources lists them for state employees. */
const CALIFORNIA_FIXED = [
  { name: "New Year's Day", month: 1, day: 1 }, { name: 'Farmworkers Day', month: 3, day: 31 }, { name: 'Independence Day', month: 7, day: 4 },
  { name: 'Veterans Day', month: 11, day: 11 }, { name: 'Christmas Day', month: 12, day: 25 },
];
export function holidaysOf(list: HolidayList, fromYear: number, years = 5): Array<{ name: string; date: string; yearly: boolean }> {
  const fixed = list === 'us_federal' ? FIXED_FEDERAL_HOLIDAYS : CALIFORNIA_FIXED;
  const rows = fixed.map((h) => ({ name: h.name, date: iso(fromYear, h.month, h.day), yearly: true }));
  for (let y = fromYear; y < fromYear + years; y++) {
    const moving = movingFederalHolidays(y);
    const kept = list === 'us_federal' ? moving : moving.filter((h) => !h.name.startsWith('Columbus'));
    if (list === 'california_state') {
      const thanks = moving.find((h) => h.name === 'Thanksgiving Day')!.date;
      kept.push({ name: 'Day after Thanksgiving', date: iso(y, 11, Number(thanks.slice(8)) + 1) });
    }
    rows.push(...kept.map((h) => ({ ...h, yearly: false })));
  }
  return rows;
}
