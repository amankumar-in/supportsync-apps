// The one way to choose an open time, on public pages and for staff. Precedent: Google Calendar's appointment booking page.
// With room: a small month on the left and the next days side by side, each with its times. Narrow: one week of days across
// the top and the day's times in a grid under Morning and Afternoon. It fits the space it is given, not the window.
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton, Typography } from 'antd';
import { useCallback, useMemo, useState } from 'react';
import { ApiError } from '../lib/api';
import { addDays, addMonths, clock, dayOf, daysFrom, daysInMonth, minuteOf, startOfMonth, startOfWeek, today as todayIn, type Day, type TimeFormat } from '../modules/calendar/time';
import '../styles/slot-picker.css';

export interface Slot { start: string; end: string }
type Lang = 'en' | 'es';
const W = {
  en: { month: 'Previous month', nextMonth: 'Next month', days: 'Earlier days', nextDays: 'Later days', none: (m: string) => `No open times in ${m}`, noDays: 'No open times on these days', go: (d: string) => `Go to ${d}`, morning: 'Morning', afternoon: 'Afternoon', error: 'Open times could not be loaded. Please try again.', retry: 'Try again', noTimes: 'No open times' },
  es: { month: 'Mes anterior', nextMonth: 'Mes siguiente', days: 'Días anteriores', nextDays: 'Días siguientes', none: (m: string) => `No hay horarios disponibles en ${m}`, noDays: 'No hay horarios disponibles en estos días', go: (d: string) => `Ir al ${d}`, morning: 'Mañana', afternoon: 'Tarde', error: 'No se pudieron cargar los horarios. Inténtelo de nuevo.', retry: 'Intentar de nuevo', noTimes: 'Sin horarios disponibles' },
};
const later = (a: Day, b: Day) => (a > b ? a : b);

export function SlotPicker({ queryKey, load, tz, onPick, picked, lang = 'en', format = '12h', initialDay, windowDays = 365, disabled }: {
  queryKey: unknown[]; /** Open times between two days. Times outside them are fine. */ load: (from: Day, to: Day) => Promise<Slot[]>;
  tz: string; onPick: (slot: Slot) => void; picked?: string | null; lang?: Lang; format?: TimeFormat; initialDay?: Day | null; windowDays?: number; disabled?: boolean;
}) {
  const t = W[lang]; const now = todayIn(tz); const last = addDays(now, windowDays);
  // `seek`: show the first day with open times from here, because the person asked for a month and not for a day.
  const [at, setAt] = useState<{ day: Day; seek: boolean }>({ day: initialDay ?? now, seek: !initialDay });
  const [width, setWidth] = useState(0);
  const box = useCallback((el: HTMLDivElement | null) => { if (!el) return; const o = new ResizeObserver(([e]) => setWidth(e!.contentRect.width)); o.observe(el); return () => o.disconnect(); }, []);
  const wide = width >= 620; const columns = Math.max(3, Math.min(7, Math.floor((width - 272) / 104)));
  const say = (day: Day, parts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: 'UTC', ...parts }).format(new Date(`${day}T12:00:00Z`));

  const month = startOfMonth(at.day); const from = later(month, now); const monthEnd = addDays(month, daysInMonth(month) - 1);
  // A day either side, because the visitor's day can start before or end after the agency's.
  const q = useQuery({ queryKey: [...queryKey, month], queryFn: () => load(addDays(from, -1), addDays(monthEnd, 8)), retry: false });
  const byDay = useMemo(() => { const m = new Map<Day, Slot[]>(); for (const s of q.data ?? []) { const d = dayOf(s.start, tz); m.set(d, [...(m.get(d) ?? []), s]); } return m; }, [q.data, tz]);
  const open = useMemo(() => [...byDay.keys()].sort(), [byDay]);
  const inMonth = open.filter((d) => d >= from && d <= monthEnd);
  const first = at.seek ? inMonth.find((d) => d >= at.day) ?? later(at.day, now) : at.day;
  const goMonth = (n: number) => setAt({ day: later(startOfMonth(addMonths(month, n)), now), seek: true });
  const goDay = (day: Day) => setAt({ day, seek: false });
  const step = wide ? columns : 7;
  const shift = (n: number) => { const base = wide ? first : startOfWeek(first, 0); const to = later(addDays(base, n * step), now); if (wide) return goDay(to); const week = daysFrom(startOfWeek(to, 0), 7).find((d) => d >= now && byDay.has(d)); goDay(week ?? to); };
  const time = (s: Slot) => clock(minuteOf(s.start, tz), format);
  const button = (s: Slot) => <Button key={s.start} className="sp-time" type={picked === s.start ? 'primary' : 'default'} aria-pressed={picked === undefined ? undefined : picked === s.start} aria-label={`${say(dayOf(s.start, tz), { weekday: 'long', month: 'long', day: 'numeric' })}, ${time(s)}`} disabled={disabled} onClick={() => onPick(s)}>{time(s)}</Button>;

  const monthTitle = say(month, { month: 'long', year: 'numeric' });
  const head = <div className="sp-head"><Button type="text" icon={<LeftOutlined />} aria-label={t.month} disabled={month <= startOfMonth(now)} onClick={() => goMonth(-1)} /><strong aria-live="polite">{monthTitle}</strong><Button type="text" icon={<RightOutlined />} aria-label={t.nextMonth} disabled={monthEnd >= last} onClick={() => goMonth(1)} /></div>;
  const shown = daysFrom(first, columns); const next = open.find((d) => d > (wide ? shown[shown.length - 1]! : first));
  const empty = at.seek && inMonth.length === 0
    ? <div className="sp-none"><Typography.Text type="secondary">{t.none(say(month, { month: 'long' }))}</Typography.Text>{monthEnd < last && <Button onClick={() => goMonth(1)}>{t.nextMonth}</Button>}</div>
    : null;
  const earlier = <Button type="text" className="sp-arrow" icon={<LeftOutlined />} aria-label={t.days} disabled={(wide ? first : startOfWeek(first, 0)) <= now} onClick={() => shift(-1)} />;
  const after = <Button type="text" className="sp-arrow" icon={<RightOutlined />} aria-label={t.nextDays} disabled={(wide ? shown[shown.length - 1]! : addDays(startOfWeek(first, 0), 6)) >= last} onClick={() => shift(1)} />;
  const failed = q.error ? <Alert type="error" showIcon title={q.error instanceof ApiError ? q.error.message : t.error} action={<Button size="small" onClick={() => void q.refetch()}>{t.retry}</Button>} /> : null;

  let body;
  if (!width) body = null;
  else if (wide) {
    const cells = daysFrom(startOfWeek(month, 0), Math.ceil((daysInMonth(month) + new Date(`${month}T12:00:00Z`).getUTCDay()) / 7) * 7);
    body = (
      <div className="sp-wide">
        <div className="sp-month">
          {head}
          <div className="sp-grid">
            {daysFrom('2023-01-01', 7).map((d) => <span key={d} className="sp-week" aria-hidden>{say(d, { weekday: 'narrow' })}</span>)}
            {cells.map((d) => (d.slice(0, 7) !== month.slice(0, 7) ? <span key={d} /> : (
              <button key={d} type="button" className={`sp-day${byDay.has(d) && d >= now ? ' has-times' : ''}${d === first ? ' is-first' : ''}${d === now ? ' is-today' : ''}`} disabled={d < now || d > last || !byDay.has(d)} aria-current={d === now ? 'date' : undefined} aria-label={`${say(d, { weekday: 'long', month: 'long', day: 'numeric' })}${byDay.has(d) ? '' : `, ${t.noTimes}`}`} onClick={() => goDay(d)}>{Number(d.slice(8))}</button>
            )))}
          </div>
        </div>
        <div className="sp-main">
          {q.isPending ? <Skeleton active /> : failed ?? empty ?? (
            <div className="sp-days">
              {earlier}
              <div className="sp-scroll">
                {shown.map((d) => <section key={d} className="sp-col" aria-label={say(d, { weekday: 'long', month: 'long', day: 'numeric' })}><header className={byDay.has(d) ? '' : 'is-empty'}><span>{say(d, { weekday: 'short' })}</span><strong>{Number(d.slice(8))}</strong></header>{(byDay.get(d) ?? []).map(button)}{!byDay.has(d) && <span className="sp-dash" title={t.noTimes}>–</span>}</section>)}
              </div>
              {after}
            </div>
          )}
          {!q.isPending && !failed && !empty && !shown.some((d) => byDay.has(d)) && <div className="sp-none"><Typography.Text type="secondary">{t.noDays}</Typography.Text>{next ? <Button onClick={() => goDay(next)}>{t.go(say(next, { month: 'long', day: 'numeric' }))}</Button> : monthEnd < last && <Button onClick={() => goMonth(1)}>{t.nextMonth}</Button>}</div>}
        </div>
      </div>
    );
  } else {
    const times = byDay.get(first) ?? []; const parts = [{ label: t.morning, times: times.filter((s) => minuteOf(s.start, tz) < 720) }, { label: t.afternoon, times: times.filter((s) => minuteOf(s.start, tz) >= 720) }].filter((x) => x.times.length);
    body = (
      <div className="sp-narrow">
        {head}
        <div className="sp-strip">
          {earlier}
          <div className="sp-strip-days">{daysFrom(startOfWeek(first, 0), 7).map((d) => <button key={d} type="button" className={`sp-chip${byDay.has(d) && d >= now ? ' has-times' : ''}`} aria-pressed={d === first} disabled={d < now || d > last || !byDay.has(d)} aria-label={say(d, { weekday: 'long', month: 'long', day: 'numeric' })} onClick={() => goDay(d)}><span>{say(d, { weekday: 'narrow' })}</span><strong>{Number(d.slice(8))}</strong></button>)}</div>
          {after}
        </div>
        {q.isPending ? <Skeleton active /> : failed ?? empty ?? (
          <div aria-live="polite">
            <Typography.Text strong>{say(first, { weekday: 'long', month: 'long', day: 'numeric' })}</Typography.Text>
            {parts.map((x) => <section key={x.label} className="sp-part"><Typography.Text type="secondary">{x.label}</Typography.Text><div className="sp-times">{x.times.map(button)}</div></section>)}
            {!times.length && <div className="sp-none"><Typography.Text type="secondary">{t.noTimes}</Typography.Text>{next ? <Button onClick={() => goDay(next)}>{t.go(say(next, { month: 'long', day: 'numeric' }))}</Button> : monthEnd < last && <Button onClick={() => goMonth(1)}>{t.nextMonth}</Button>}</div>}
          </div>
        )}
      </div>
    );
  }
  return <div ref={box} className="sp">{body}</div>;
}
