// The agency's clock for pickers: every screen shows times in the agency's time zone, so a date-time picker must show
// and save the same wall-clock time, not the browser's (a laptop in another zone would otherwise save an attempt a day off).
import dayjs, { type Dayjs } from 'dayjs';

function parts(at: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(at).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute), s: Number(p.second) };
}

/** An instant shown as the agency's wall-clock time, as a plain dayjs for the picker. */
export function toAgencyWall(iso: string | Date, tz: string): Dayjs {
  const w = parts(new Date(iso), tz);
  return dayjs(new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s));
}

/** The instant whose agency wall-clock time is what the picker shows. */
export function fromAgencyWall(wall: Dayjs, tz: string): string {
  const target = Date.UTC(wall.year(), wall.month(), wall.date(), wall.hour(), wall.minute(), wall.second());
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const w = parts(new Date(guess), tz);
    const shown = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
    guess += target - shown;
  }
  return new Date(guess).toISOString();
}

/** Now, in the agency's wall-clock time. */
export const agencyNow = (tz: string): Dayjs => toAgencyWall(new Date(), tz);
