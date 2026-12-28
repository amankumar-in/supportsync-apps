// Schedule view: a list of entries grouped by date, starting at the chosen date. More days load as
// the list scrolls (and earlier days on request). Days with nothing scheduled are left out.
import { BorderOutlined, CheckSquareOutlined, LockOutlined, RetweetOutlined } from '@ant-design/icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Skeleton, Typography } from 'antd';
import { useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { errorText, fetchEvents, type EventsParams } from '../api';
import { cx } from '../dyncss';
import { addDays, dayName, dayNumber, dayOf, instantAt, monthName, timeRange, today as todayIn, yearOf, type Day } from '../time';
import type { CalEvent, Holiday } from '../types';
import { chipDetail, eventClasses, eventLabel, eventTitle, type LookContext, entryProps } from './appearance';

const PAGE_DAYS = 31;

interface Props {
  start: Day;
  params: Omit<EventsParams, 'from' | 'to'>;
  look: LookContext;
  showTasks: boolean;
  hideDeclined: boolean;
  onOpen: (event: CalEvent) => void;
  onDayClick: (day: Day) => void;
  onCreateDay: (day: Day) => void;
  filter: (events: CalEvent[]) => CalEvent[];
}

export function ScheduleView({ start, params, look, onOpen, onDayClick, onCreateDay, filter }: Props) {
  const { tz, format } = look;
  const today = todayIn(tz);
  const query = useInfiniteQuery({
    queryKey: ['cal', 'events', 'schedule', start, params, tz],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const from = addDays(start, pageParam * PAGE_DAYS);
      const result = await fetchEvents({ ...params, from: instantAt(from, 0, tz).toISOString(), to: instantAt(addDays(from, PAGE_DAYS), 0, tz).toISOString() }, signal);
      return { ...result, page: pageParam, first: from };
    },
    getNextPageParam: (last) => (last.page < 0 ? undefined : last.page + 1 > 24 ? undefined : last.page + 1),
    getPreviousPageParam: (first) => (first.page > -12 ? first.page - 1 : undefined),
    staleTime: 20_000,
  });

  const groups = useMemo(() => {
    const map = new Map<Day, { events: CalEvent[]; holidays: Holiday[] }>();
    const add = (day: Day) => { let g = map.get(day); if (!g) { g = { events: [], holidays: [] }; map.set(day, g); } return g; };
    for (const page of query.data?.pages ?? []) {
      const pageEnd = addDays(page.first, PAGE_DAYS - 1);
      const seen = new Set<string>();
      for (const e of filter([...page.events, ...(page.tasks ?? [])])) {
        if (seen.has(e.instance_id)) continue;
        seen.add(e.instance_id);
        const a = e.all_day ? (e.start_date ?? dayOf(e.start_at, tz)) : dayOf(e.start_at, tz);
        const b = e.all_day ? (e.end_date ?? a) : dayOf(new Date(Math.max(new Date(e.end_at).getTime() - 1, new Date(e.start_at).getTime())), tz);
        // A multi-day entry is listed on each of its days within this page.
        for (let d = a < page.first ? page.first : a, guard = 0; d <= b && d <= pageEnd && guard < 62; d = addDays(d, 1), guard++) add(d).events.push(e);
      }
      for (const h of page.holidays ?? []) for (let d = h.start_date, guard = 0; d <= h.end_date && guard < 31; d = addDays(d, 1), guard++) if (d >= page.first && d <= pageEnd) add(d).holidays.push(h);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, g]) => ({ day, ...g, events: g.events.sort((x, y) => Number(y.all_day) - Number(x.all_day) || x.start_at.localeCompare(y.start_at)) }));
  }, [query.data, filter, tz]);

  // Load more as the end of the list comes into view.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((x) => x.isIntersecting) && query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage(); }, { rootMargin: '400px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [query]);

  if (query.isPending) return <div className="cal-sv"><Skeleton active paragraph={{ rows: 8 }} /></div>;
  if (query.isError) return <div className="cal-sv"><Alert type="error" showIcon title="Could not load the schedule" description={errorText(query.error)} action={<Button onClick={() => void query.refetch()}>Retry</Button>} /></div>;

  // The toolbar already names the month the list starts in.
  let lastMonth = start.slice(0, 7);
  return (
    <div className="cal-sv" role="list" aria-label="Schedule">
      {query.hasPreviousPage && (
        <div className="cal-sv-earlier"><Button onClick={() => void query.fetchPreviousPage()} loading={query.isFetchingPreviousPage}>Show earlier</Button></div>
      )}
      {groups.length === 0 && !query.hasNextPage && (
        <Empty description="No entries" image={Empty.PRESENTED_IMAGE_SIMPLE}><Button type="primary" onClick={() => onCreateDay(start)}>Add entry</Button></Empty>
      )}
      {groups.map(({ day, events, holidays }) => {
        const month = day.slice(0, 7);
        const monthHead = month !== lastMonth ? <div className="cal-sv-month" key={`m-${month}`}>{monthName(day)} {yearOf(day)}</div> : null;
        lastMonth = month;
        return (
          <div key={day} role="listitem">
            {monthHead}
            <div className={cx('cal-sv-day', day === today && 'is-today', day < today && 'is-past')}>
              <button type="button" className="cal-sv-date" onClick={() => onDayClick(day)} aria-label={`Open ${dayName(day)} ${day} in Day view`}>
                <span className="cal-sv-num">{dayNumber(day)}</span>
                <span className="cal-sv-wd">{monthName(day, true).toUpperCase()}, {dayName(day, true).toUpperCase()}</span>
              </button>
              <div className="cal-sv-rows">
                {holidays.map((h) => (
                  <div key={h.id} className="cal-sv-row cal-sv-holiday"><span aria-hidden /><span className="cal-sv-time">All day</span><span className="cal-sv-title">{h.title}{h.closed ? ' (closed)' : ''}</span></div>
                ))}
                {/* A day's tasks are one line, as in the week: they are worked in Tasks. */}
                {events.filter((e) => e.kind === 'task').length > 1 && (
                  <Link to="/tasks" className="cal-sv-row"><span aria-hidden /><span className="cal-sv-time">All day</span><span className="cal-sv-title"><BorderOutlined /> {events.filter((e) => e.kind === 'task').length} tasks</span></Link>
                )}
                {events.filter((e) => e.kind !== 'task' || events.filter((x) => x.kind === 'task').length === 1).map((e) => (
                  <button type="button" key={`${day}-${e.instance_id}`} className={cx('cal-sv-row', eventClasses(e, look))} onClick={() => onOpen(e)} aria-label={eventLabel(e, look)} {...entryProps(e, look)}>
                    <span className="cal-mv-dot" aria-hidden />
                    <span className="cal-sv-time">{e.all_day || (dayOf(e.start_at, tz) !== day && dayOf(new Date(new Date(e.end_at).getTime() - 1), tz) !== day) ? 'All day' : timeRange(e.start_at, e.end_at, tz, format)}</span>
                    <span className="cal-sv-title">
                      {e.kind === 'task' && (e.done ? <CheckSquareOutlined /> : <BorderOutlined />)} {e.visibility === 'private' && e.access === 'details' && <LockOutlined />} {eventTitle(e)}
                      {(e.is_recurring || e.occurrence) && <RetweetOutlined className="cal-ev-repeat" aria-hidden />}
                      {chipDetail(e) && <Typography.Text type="secondary" className="cal-sv-detail"> · {chipDetail(e)}</Typography.Text>}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })}
      <div ref={sentinel} className="cal-sv-sentinel">{query.isFetchingNextPage && <Skeleton active paragraph={{ rows: 2 }} title={false} />}{!query.hasNextPage && groups.length > 0 && <Typography.Text type="secondary">End of schedule</Typography.Text>}</div>
    </div>
  );
}
