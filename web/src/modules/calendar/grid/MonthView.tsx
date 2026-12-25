// Month view (and Custom views counted in weeks): weeks as rows, each day a cell with its entries as
// short chips. Entries that cover several days are bars across the week. When a day has more than
// fits, "+N more" opens that day's full list in place. Dragging a chip to another day moves it and
// keeps its time of day.
import { CheckCircleFilled, CheckSquareOutlined } from '@ant-design/icons';
import { Popover, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { canDrag } from '../actions';
import { cv, cx } from '../dyncss';
import { addDays, clock, dayName, dayNumber, dayOf, diffDays, instantAt, longDate, minuteOf, minutesBetween, monthName, today as todayIn, weekNumber, weekdayName, type Day } from '../time';
import type { CalEvent, Holiday } from '../types';
import { eventClasses, eventLabel, eventTitle, memberName, type LookContext, entryProps } from './appearance';
import { packBanners, visibleBanners } from './layout';

type Item = { kind: 'event'; event: CalEvent } | { kind: 'holiday'; holiday: Holiday } | { kind: 'tasks'; day: Day; count: number };

interface Props {
  days: Day[];
  /** The month being shown (for greying out days of other months); null for custom week spans. */
  month: string | null;
  events: CalEvent[];
  holidays: Holiday[];
  tasks: CalEvent[];
  look: LookContext;
  showWeekNumbers: boolean;
  quickDay: Day | null;
  quickContent: ReactNode;
  onQuickClose: () => void;
  onCreateDay: (day: Day) => void;
  onOpen: (event: CalEvent) => void;
  onHolidayOpen?: (holiday: Holiday) => void;
  onDayClick: (day: Day) => void;
  onMove: (event: CalEvent, change: { start_at?: string; end_at?: string; all_day?: boolean; start_date?: Day; end_date?: Day }) => void;
}

const isMultiDay = (e: CalEvent, tz: string) => {
  if (e.all_day) return (e.end_date ?? e.start_date) !== e.start_date;
  return dayOf(e.start_at, tz) !== dayOf(new Date(new Date(e.end_at).getTime() - 1), tz);
};

export function MonthView({ days, month, events, holidays, tasks, look, showWeekNumbers, quickDay, quickContent, onQuickClose, onCreateDay, onOpen, onHolidayOpen, onDayClick, onMove }: Props) {
  const { tz, format } = look;
  const today = todayIn(tz);
  const perWeek = useMemo(() => {
    // Days are already filtered for hidden weekends; rows hold 5 or 7 days.
    const width = days.length >= 7 && new Set(days.slice(0, 7).map((d) => d)).size === 7 && diffDays(days[0]!, days[6]!) === 6 ? 7 : 5;
    const weeks: Day[][] = [];
    for (let i = 0; i < days.length; i += width) weeks.push(days.slice(i, i + width));
    return weeks;
  }, [days]);
  const width = perWeek[0]?.length ?? 7;

  // How many chip rows fit in a cell, from its real height.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [maxRows, setMaxRows] = useState(4);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      const cell = el.querySelector<HTMLElement>('.cal-mv-week');
      if (!cell) return;
      const usable = cell.clientHeight - 28 - 22;
      setMaxRows(Math.max(1, Math.floor(usable / 22)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [perWeek.length]);

  const items: Item[] = useMemo(() => [
    ...holidays.map((holiday) => ({ kind: 'holiday' as const, holiday })),
    ...[...events, ...tasks].map((event) => ({ kind: 'event' as const, event })),
  ], [events, holidays, tasks]);
  // A day's tasks stand as one line with their number, so that they never push its appointments out; the day's list holds them all.
  const drawn: Item[] = useMemo(() => {
    const counts = new Map<Day, number>();
    for (const t of tasks) { const day = t.start_date ?? dayOf(t.start_at, tz); counts.set(day, (counts.get(day) ?? 0) + 1); }
    return [...items.filter((i) => !(i.kind === 'event' && i.event.kind === 'task')), ...[...counts].map(([day, count]) => ({ kind: 'tasks' as const, day, count }))];
  }, [items, tasks, tz]);
  const span = useCallback((item: Item): [Day, Day] => {
    if (item.kind === 'holiday') return [item.holiday.start_date, item.holiday.end_date];
    if (item.kind === 'tasks') return [item.day, item.day];
    const e = item.event;
    if (e.all_day) { const a = e.start_date ?? dayOf(e.start_at, tz); return [a, e.end_date ?? a]; }
    return [dayOf(e.start_at, tz), dayOf(new Date(Math.max(new Date(e.end_at).getTime() - 1, new Date(e.start_at).getTime())), tz)];
  }, [tz]);
  const order = useCallback((a: Item, b: Item) => {
    // Holidays, then all-day entries, then timed entries by time, then tasks: a day's appointments are never pushed behind
    // "more" by its to-do list.
    const rank = (x: Item) => (x.kind === 'holiday' ? 0 : x.kind === 'tasks' || x.event.kind === 'task' ? 3 : x.event.all_day || isMultiDay(x.event, tz) ? 1 : 2);
    const r = rank(a) - rank(b);
    if (r) return r;
    if (a.kind === 'event' && b.kind === 'event') return a.event.start_at.localeCompare(b.event.start_at);
    return 0;
  }, [tz]);

  // Drag a chip to another day.
  const [drag, setDrag] = useState<{ event: CalEvent; from: Day; to: Day; moved: boolean } | null>(null);
  const dragRef = useRef(drag);
  useEffect(() => { dragRef.current = drag; }, [drag]);
  const start = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!drag) return;
    const dayAt = (x: number, y: number): Day | null => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-day]');
      return el?.dataset.day ?? null;
    };
    const move = (ev: PointerEvent) => {
      const s = start.current; const d = dragRef.current;
      if (!s || !d) return;
      if (!d.moved && Math.abs(ev.clientX - s.x) < 5 && Math.abs(ev.clientY - s.y) < 5) return;
      const to = dayAt(ev.clientX, ev.clientY);
      setDrag({ ...d, to: to ?? d.to, moved: true });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (!d.moved) { onOpen(d.event); return; }
      const shift = diffDays(d.from, d.to);
      if (!shift) return;
      const e = d.event;
      if (e.all_day) { const a = e.start_date ?? dayOf(e.start_at, tz); const b = e.end_date ?? a; onMove(e, { all_day: true, start_date: addDays(a, shift), end_date: addDays(b, shift) }); }
      else {
        // Same clock time on the new day, even across a daylight-saving change.
        const startDay = dayOf(e.start_at, tz); const length = minutesBetween(e.start_at, e.end_at);
        const newStart = instantAt(addDays(startDay, shift), minuteOf(e.start_at, tz), tz);
        onMove(e, { start_at: newStart.toISOString(), end_at: new Date(newStart.getTime() + length * 60_000).toISOString() });
      }
    };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setDrag(null); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', key); };
  }, [drag, onMove, onOpen, tz]);

  const chip = (item: Item, multi: boolean, key: string, extraClass?: string) => {
    if (item.kind === 'holiday') {
      return (
        <button type="button" key={key} className={cx('cal-mv-chip cal-mv-bar cal-banner-holiday', cv.token('success'), extraClass)} onClick={(ev) => { ev.stopPropagation(); onHolidayOpen?.(item.holiday); }} aria-label={`Holiday: ${item.holiday.title}`}>
          <span className="cal-mv-title">{item.holiday.title}{item.holiday.closed ? ' (closed)' : ''}</span>
        </button>
      );
    }
    if (item.kind === 'tasks') {
      return <button type="button" key={key} className={cx('cal-mv-chip cal-mv-tasks', extraClass)} onClick={(ev) => { ev.stopPropagation(); onDayClick(item.day); }}>{item.count} {item.count === 1 ? 'task' : 'tasks'}</button>;
    }
    const e = item.event;
    const person = e.access === 'details' ? memberName(e) : null;
    const draggable = canDrag(e);
    const bar = multi || e.all_day;
    return (
      <div
        key={key} role="button" tabIndex={0} aria-label={eventLabel(e, look)} {...entryProps(e, look)}
        className={cx('cal-mv-chip', bar ? 'cal-mv-bar' : 'cal-mv-dotted', eventClasses(e, look), extraClass, draggable && 'is-draggable', drag !== null && drag.event.instance_id === e.instance_id && drag.moved && 'is-moving')}
        onPointerDown={(ev) => { if (!draggable || ev.button !== 0) return; ev.stopPropagation(); start.current = { x: ev.clientX, y: ev.clientY }; const from = span(item)[0]; setDrag({ event: e, from, to: from, moved: false }); }}
        onClick={(ev) => { ev.stopPropagation(); if (!draggable) onOpen(e); }}
        onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(e); } }}
      >
        {!bar && (e.kind === 'task' ? (e.done ? <CheckCircleFilled className="cal-mv-taskicon" /> : <CheckSquareOutlined className="cal-mv-taskicon" />) : <span className="cal-mv-dot" aria-hidden />)}
        <span className="cal-mv-title">{person ? <><b>{person.split(' ')[0]}</b><span className="cal-mv-last"> {person.split(' ').slice(1).join(' ')}</span></> : eventTitle(e)}</span>
        {!bar && !e.all_day && <span className="cal-mv-time">{clock(minuteOf(e.start_at, tz), format)}</span>}
      </div>
    );
  };

  const dayList = (day: Day) => {
    const list = items.filter((item) => { const [a, b] = span(item); return a <= day && b >= day; }).sort(order);
    return (
      <div className="cal-mv-daylist">
        <div className="cal-mv-daylist-head">
          <span className="cal-mv-daylist-name">{dayName(day, true).toUpperCase()}</span>
          <button type="button" className={cx('cal-mv-daylist-num', day === today && 'is-today')} onClick={() => onDayClick(day)} aria-label={`Open ${longDate(day)} in Day view`}>{dayNumber(day)}</button>
        </div>
        {list.length ? list.map((item, i) => chip(item, false, `l-${i}`, 'in-list')) : <Typography.Text type="secondary">No entries</Typography.Text>}
      </div>
    );
  };

  return (
    <div className={cx('cal-mv', cv.cols(width), showWeekNumbers && 'has-weeknums')} role="region" aria-label={month ? `${monthName(`${month}-01`)} ${month.slice(0, 4)}` : 'Calendar'}>
      <div className="cal-mv-head" aria-hidden>
        {showWeekNumbers && <span className="cal-mv-wkhead" aria-hidden />}
        {perWeek[0]?.map((d) => <div key={d} className="cal-mv-headcell">{weekdayName(new Date(`${d}T12:00:00Z`).getUTCDay(), true).toUpperCase()}</div>)}
      </div>
      <div ref={bodyRef} className={cx('cal-mv-body', cv.num('weeks', perWeek.length))}>
        {perWeek.map((week) => {
          const weekItems = drawn.filter((item) => { const [a, b] = span(item); return b >= week[0]! && a <= week[week.length - 1]!; });
          const packed = packBanners(weekItems, (item) => {
            const [a, b] = span(item);
            const first = week.findIndex((d) => d >= a); let last = -1;
            for (let i = week.length - 1; i >= 0; i--) if (week[i]! <= b) { last = i; break; }
            if (first < 0 || last < first) return { first: -1, last: -2 };
            return { first: a < week[0]! ? -1 : first, last: b > week[week.length - 1]! ? week.length : last };
          }, week.length, order);
          const { shown, hidden } = visibleBanners(packed, week.length, maxRows);
          return (
            <div key={week[0]} className="cal-mv-week">
              {showWeekNumbers && <span className="cal-mv-wknum" aria-label={`Week ${weekNumber(week[0]!)}`}>{weekNumber(week[0]!)}</span>}
              {week.map((day, i) => {
                const outside = month !== null && day.slice(0, 7) !== month;
                const isQuick = quickDay === day;
                const cell = (
                  <div
                    key={day} data-day={day}
                    className={cx('cal-mv-cell', cv.col(i + 1), outside && 'is-outside', day === today && 'is-today', drag?.moved && drag.to === day && 'is-drop', isQuick && 'is-quick')}
                    onClick={(ev) => { if (!(ev.currentTarget as HTMLElement).contains(ev.target as Node) || (ev.target as HTMLElement).closest('.cal-mv-chip, .cal-mv-num, .cal-mv-more')) return; onCreateDay(day); }}
                    aria-label={longDate(day)}
                  >
                    <button type="button" className="cal-mv-num" onClick={() => onDayClick(day)} aria-label={`Open ${longDate(day)} in Day view`}>{dayNumber(day) === 1 ? `${monthName(day, true)} 1` : dayNumber(day)}</button>
                    {hidden[i]! > 0 && (
                      <Popover trigger="click" content={dayList(day)} classNames={{ root: 'cal-mv-more-pop' }} placement="bottom">
                        <button type="button" className={cx('cal-mv-more', cv.row(maxRows + 1))}>+{hidden[i]}<span className="cal-mv-last"> more</span></button>
                      </Popover>
                    )}
                  </div>
                );
                return isQuick ? <Popover key={day} open content={quickContent} trigger={[]} destroyOnHidden onOpenChange={(open) => { if (!open) onQuickClose(); }} classNames={{ root: 'cal-quick-pop' }}>{cell}</Popover> : cell;
              })}
              <div className="cal-mv-chips">
                {shown.map((b) => {
                  const multi = b.last > b.first || (b.item.kind === 'event' && isMultiDay(b.item.event, tz)) || b.item.kind === 'holiday';
                  return chip(b.item, multi, `${b.item.kind === 'event' ? b.item.event.instance_id : b.item.kind === 'holiday' ? b.item.holiday.id : b.item.day}-${b.first}`, cx(cv.col(b.first + 1), cv.span(b.last - b.first + 1), cv.row(b.row + 2), b.startsBefore && 'starts-before', b.endsAfter && 'ends-after'));
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
