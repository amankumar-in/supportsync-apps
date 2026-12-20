// Year view: twelve small months. Days with entries are marked (darker for busier days); clicking a
// day shows that day's entries in place, with a link to open the day.
import { Button, Popover, Typography } from 'antd';
import { useMemo } from 'react';
import { cx } from '../dyncss';
import { addDays, dayNumber, dayOf, daysInMonth, longDate, minuteOf, monthName, clock, today as todayIn, weekday, weekdayName, type Day } from '../time';
import type { CalEvent, Holiday } from '../types';
import { eventClasses, type LookContext } from './appearance';

interface Props {
  year: number;
  weekStart: number;
  events: CalEvent[];
  holidays: Holiday[];
  look: LookContext;
  onOpen: (event: CalEvent) => void;
  onDayClick: (day: Day) => void;
  onCreateDay: (day: Day) => void;
}

export function YearView({ year, weekStart, events, holidays, look, onOpen, onDayClick, onCreateDay }: Props) {
  const { tz, format } = look;
  const today = todayIn(tz);
  const byDay = useMemo(() => {
    const map = new Map<Day, CalEvent[]>();
    for (const e of events) {
      const a = e.all_day ? (e.start_date ?? dayOf(e.start_at, tz)) : dayOf(e.start_at, tz);
      const b = e.all_day ? (e.end_date ?? a) : dayOf(new Date(Math.max(new Date(e.end_at).getTime() - 1, new Date(e.start_at).getTime())), tz);
      for (let d = a, guard = 0; d <= b && guard < 400; d = addDays(d, 1), guard++) { const list = map.get(d) ?? []; list.push(e); map.set(d, list); }
    }
    return map;
  }, [events, tz]);
  const holidayOn = useMemo(() => {
    const map = new Map<Day, Holiday>();
    for (const h of holidays) for (let d = h.start_date, guard = 0; d <= h.end_date && guard < 40; d = addDays(d, 1), guard++) map.set(d, h);
    return map;
  }, [holidays]);

  const dayPopover = (day: Day) => {
    const list = (byDay.get(day) ?? []).slice().sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start_at.localeCompare(b.start_at));
    const holiday = holidayOn.get(day);
    return (
      <div className="cal-yv-pop">
        <Typography.Text strong>{longDate(day)}</Typography.Text>
        {holiday && <div className="cal-yv-holiday">{holiday.title}{holiday.closed ? ' (closed)' : ''}</div>}
        {list.length ? (
          <ul className="cal-yv-list">
            {list.slice(0, 12).map((e) => (
              <li key={e.instance_id}>
                <button type="button" className={cx('cal-yv-item', eventClasses(e, look))} onClick={() => onOpen(e)}>
                  <span className="cal-mv-dot" aria-hidden />
                  <span className="cal-yv-time">{e.all_day ? 'All day' : clock(minuteOf(e.start_at, tz), format, true)}</span>
                  <span className="cal-yv-title">{e.title || '(No title)'}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <Typography.Paragraph type="secondary" className="ss-tight">Nothing scheduled.</Typography.Paragraph>}
        <div className="cal-yv-pop-actions">
          {list.length > 12 && <Typography.Text type="secondary">{list.length - 12} more</Typography.Text>}
          <Button size="small" onClick={() => onCreateDay(day)}>Add</Button>
          <Button size="small" type="primary" onClick={() => onDayClick(day)}>Open day</Button>
        </div>
      </div>
    );
  };

  return (
    <div className="cal-yv" role="region" aria-label={`Year ${year}`}>
      {Array.from({ length: 12 }, (_, m) => {
        const first = `${year}-${String(m + 1).padStart(2, '0')}-01`;
        const lead = (weekday(first) - weekStart + 7) % 7;
        const count = daysInMonth(first);
        return (
          <section key={m} className="cal-yv-month" aria-label={`${monthName(first)} ${year}`}>
            <Typography.Title level={5} className="cal-yv-title-month">{monthName(first)}</Typography.Title>
            <div className="cal-yv-grid">
              {Array.from({ length: 7 }, (_, i) => <span key={`h${i}`} className="cal-yv-wd" aria-hidden>{weekdayName((i + weekStart) % 7, true).slice(0, 1)}</span>)}
              {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
              {Array.from({ length: count }, (_, i) => {
                const day = addDays(first, i);
                const n = byDay.get(day)?.length ?? 0;
                const level = n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : 3;
                return (
                  <Popover key={day} trigger="click" content={dayPopover(day)} placement="bottom" destroyOnHidden>
                    <button type="button" className={cx('cal-yv-day', `lvl-${level}`, day === today && 'is-today', holidayOn.has(day) && 'is-holiday')} aria-label={`${longDate(day)}${n ? `, ${n} ${n === 1 ? 'entry' : 'entries'}` : ''}`}>
                      {dayNumber(day)}
                    </button>
                  </Popover>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
