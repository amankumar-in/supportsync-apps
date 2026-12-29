// The one way to choose an open time, on public pages and for staff. Precedent: the "strips" picture the owner approved
// (December 22, 2026): a month calendar, which is the only place a day is chosen, and beside it that day's times, one joined
// strip for each part of the day. All times show at once. Under them, the chosen time and what to do with it.
// The layout follows the width it is given (container queries in slot-picker.css), so it fits a page, a drawer or a phone.
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { addDays, addMonths, dayOf, daysFrom, daysInMonth, minuteOf, startOfMonth, startOfWeek, today as todayIn, type Day, type TimeFormat } from '../modules/calendar/time';
import { half, hm, longDay, slotWords, written, type PickerLang } from './slot-words';
import '../styles/slot-picker.css';

export interface Slot { start: string; end: string }
const W = {
  en: {
    earlier: 'Previous month', later: 'Next month', next: (m: string) => `Go to ${m}`, none: (m: string) => `No open times in ${m}`, noTimes: 'No open times', open: (n: number) => `${n} open ${n === 1 ? 'time' : 'times'}`, parts: ['Morning', 'Afternoon', 'Evening'],
    choose: 'Select a time', error: 'Open times could not be loaded. Please try again.', retry: 'Try again', loading: 'Loading open times',
  },
  es: {
    earlier: 'Mes anterior', later: 'Mes siguiente', next: (m: string) => `Ir a ${m}`, none: (m: string) => `No hay horarios disponibles en ${m}`, noTimes: 'Sin horarios disponibles', open: (n: number) => `${n} ${n === 1 ? 'horario disponible' : 'horarios disponibles'}`, parts: ['Mañana', 'Tarde', 'Noche'],
    choose: 'Elija una hora', error: 'No se pudieron cargar los horarios. Inténtelo de nuevo.', retry: 'Intentar de nuevo', loading: 'Cargando horarios',
  },
};
const later = (a: Day, b: Day) => (a > b ? a : b);

/** Which part of the day a time belongs to: morning until noon, afternoon until 5 PM, then evening. */
const partOf = (minute: number) => (minute < 720 ? 0 : minute < 1020 ? 1 : 2);

export function SlotPicker({ queryKey, load, tz, picked, onPick, action, header, lang = 'en', format = '12h', windowDays = 365, disabled, fromThisWeek, foldEvening }: {
  queryKey: unknown[]; /** Open times between two days. Times outside them are fine. */ load: (from: Day, to: Day) => Promise<Slot[]>;
  tz: string; picked: Slot | null; /** Null when the person moves to another day, so a time out of sight is never used. */ onPick: (slot: Slot | null) => void;
  /** The buttons that use the chosen time, on the right under the times. */ action: ReactNode; /** What stands above the calendar, such as the page's title. */ header?: ReactNode;
  lang?: PickerLang; format?: TimeFormat; windowDays?: number; disabled?: boolean;
  /** The calendar of this month begins with this week, not with the 1st, and runs on into next month when less than two weeks are left of it. */ fromThisWeek?: boolean;
  /** Evening times wait behind the one word, in a panel that is short of room. */ foldEvening?: boolean;
}) {
  const [evening, setEvening] = useState(false);
  const t = W[lang]; const now = todayIn(tz); const last = addDays(now, windowDays);
  const [start] = useState<Day | null>(() => (picked ? dayOf(picked.start, tz) : null));
  const [month, setMonth] = useState<Day>(startOfMonth(start ?? now)); const [chosen, setChosen] = useState<Day | null>(start);
  const grid = useRef<HTMLDivElement>(null);
  const monthEnd = addDays(month, daysInMonth(month) - 1);
  // The days shown: the whole month, or from this week on.
  const today = todayIn(tz); const rolling = Boolean(fromThisWeek) && month === startOfMonth(today); const first = rolling ? startOfWeek(today, 0) : month; const end = rolling && addDays(first, 13) > monthEnd ? addDays(first, 13) : monthEnd;
  // A day either side, because the visitor's day can start before or end after the agency's.
  const q = useQuery({ queryKey: [...queryKey, month], queryFn: () => load(addDays(later(first, now), -1), addDays(end, 1)), retry: false });
  const byDay = useMemo(() => { const m = new Map<Day, Slot[]>(); for (const s of q.data ?? []) { const d = dayOf(s.start, tz); if (d >= now && d >= first && d <= end && d <= last) m.set(d, [...(m.get(d) ?? []), s]); } return m; }, [q.data, tz, now, first, end, last]);
  const open = useMemo(() => [...byDay.keys()].sort(), [byDay]);
  // The day the person chose, or the first one with an open time while only a month is chosen.
  const day = chosen ?? open[0] ?? null; const slots = day ? byDay.get(day) ?? [] : [];
  const goMonth = (n: number) => { setMonth(startOfMonth(addMonths(month, n))); setChosen(null); onPick(null); };
  const choose = (d: Day) => { if (d !== day) onPick(null); setChosen(d); };
  /** Arrow keys walk the days that have open times. */
  const keys = (e: KeyboardEvent<HTMLButtonElement>, d: Day) => {
    const step = ({ ArrowRight: 1, ArrowDown: 7, ArrowLeft: -1, ArrowUp: -7 } as Record<string, number>)[e.key]; if (!step) return;
    e.preventDefault(); const aim = addDays(d, step); const to = step > 0 ? open.find((x) => x >= aim) : [...open].reverse().find((x) => x <= aim);
    if (to) grid.current?.querySelector<HTMLElement>(`[data-day="${to}"]`)?.focus();
  };

  // Morning, afternoon and evening say which half of the day it is. Before 6 AM they do not, so then every time says it.
  const marked = format === '12h' && slots.some((s) => minuteOf(s.start, tz) < 360);
  const strips = t.parts.map((label, i) => { const list = slots.filter((s) => partOf(minuteOf(s.start, tz)) === i); return { label, list, late: i === 2 }; }).filter((x) => x.list.length);
  const cells = rolling ? daysFrom(first, Math.ceil((Math.round((Date.parse(end) - Date.parse(first)) / 86_400_000) + 1) / 7) * 7) : daysFrom(startOfWeek(month, 0), Math.ceil((daysInMonth(month) + new Date(`${month}T12:00:00Z`).getUTCDay()) / 7) * 7);
  const words = picked ? slotWords(picked, tz, lang, format) : null; const following = startOfMonth(addMonths(month, 1));
  return (
    <div className="sp">
      <div className="sp-layout l-grid l-g32">
        <div className="sp-left">
          {header}
          <div className="sp-month">
            <div className="sp-head">
              <strong aria-live="polite">{end > monthEnd ? `${written(month, lang, { month: 'short', year: 'numeric' })} – ${written(end, lang, { month: 'short', year: 'numeric' })}` : written(month, lang, { month: 'long', year: 'numeric' })}</strong>
              <span>
                <Button type="text" icon={<LeftOutlined />} aria-label={t.earlier} disabled={month <= startOfMonth(now)} onClick={() => goMonth(-1)} />
                <Button type="text" icon={<RightOutlined />} aria-label={t.later} disabled={monthEnd >= last} onClick={() => goMonth(1)} />
              </span>
            </div>
            <div className="sp-grid" ref={grid}>
              {daysFrom('2023-01-01', 7).map((d) => <span key={d} className="sp-week" aria-hidden>{written(d, lang, { weekday: 'narrow' })}</span>)}
              {cells.map((d) => ((rolling ? d > end : d.slice(0, 7) !== month.slice(0, 7)) ? <span key={d} /> : (
                <button key={d} type="button" data-day={d} className="sp-day" disabled={!byDay.has(d)} aria-pressed={d === day} aria-current={d === now ? 'date' : undefined} aria-label={byDay.has(d) ? longDay(d, lang) : `${longDay(d, lang)}, ${t.noTimes}`} onClick={() => choose(d)} onKeyDown={(e) => keys(e, d)}>{Number(d.slice(8))}</button>
              )))}
            </div>
          </div>
        </div>
        <div className="sp-right">
          {q.isPending ? <div role="status" aria-label={t.loading}><Skeleton active paragraph={{ rows: 6 }} /></div>
            : q.error ? <Alert type="error" showIcon title={q.error instanceof ApiError ? q.error.message : t.error} action={<Button size="small" onClick={() => void q.refetch()}>{t.retry}</Button>} />
              : !day ? <div className="l-grid l-g16 l-left"><h2 className="sp-title">{t.none(written(month, lang, { month: 'long' }))}</h2>{monthEnd < last && <Button size="large" onClick={() => goMonth(1)}>{t.next(written(following, lang, { month: 'long' }))}</Button>}</div>
                : (
                  <>
                    <div aria-live="polite"><h2 className="sp-title">{longDay(day, lang)}</h2><p className="sp-count">{slots.length ? t.open(slots.length) : t.noTimes}</p></div>
                    {strips.map((x) => (foldEvening && x.late && !evening && !x.list.some((s) => s.start === picked?.start) && strips.length > 1 ? (
                      <button key={x.label} type="button" className="sp-fold" onClick={() => setEvening(true)}>{x.label}<RightOutlined aria-hidden /></button>
                    ) : (
                      <div key={x.label} className="sp-part">
                        <span className="sp-label" aria-hidden>{x.label}</span>
                        <div className="sp-strip" role="group" aria-label={x.label}>
                          {x.list.map((s) => { const m = minuteOf(s.start, tz); return <button key={s.start} type="button" className="sp-time" aria-pressed={picked?.start === s.start} aria-label={format === '12h' ? `${hm(m, format)} ${half(m)}` : undefined} disabled={disabled} onClick={() => onPick(s)}>{hm(m, format)}{marked && <small>{half(m)}</small>}</button>; })}
                        </div>
                      </div>
                    )))}
                    {slots.length > 0 && <div className={words ? 'sp-foot has-time' : 'sp-foot'}><div className="sp-chosen">{words ? <><strong>{words.time}</strong><span>{words.day}</span></> : <span>{t.choose}</span>}</div><div className="sp-action">{action}</div></div>}
                  </>
                )}
        </div>
      </div>
    </div>
  );
}
