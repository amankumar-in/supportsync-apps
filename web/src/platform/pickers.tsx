// The only date and time pickers in the product. They take the same settings as Ant Design's, and add one thing: what a person typed
// counts as soon as the field is left. Ant's own hand the typed value over a moment later, so somebody who typed a date and selected
// Save at once was told that it is missing, or lost an optional date without a word. A half-typed date never counts, and a year
// always has four digits (lib/dates-input.ts). What a field does not take, an unfinished date or a day that cannot be chosen, stays as it
// was typed, is marked with the reason and keeps the form from saving until it is corrected or taken out (ui/field-problem.ts). Ant's own
// puts the date back that stood there before, or nothing, without a word. Ant's own are not to be imported anywhere else (eslint.config.js).
import { DatePicker as AntDate, TimePicker as AntTime, type DatePickerProps, type TimePickerProps } from 'antd';
import type { RangePickerProps } from 'antd/es/date-picker';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { DATE_FORMATS, DATETIME_FORMATS, dayShortcut, lacksYear, TIME_FORMATS, typedDate } from '../lib/dates-input';
import { zoned } from '../lib/format';
import { Icon } from '../ui/Icon';
import { useSize } from '../ui/size';
import { useFieldProblem } from '../ui/field-problem';
import { holdBox } from '../lib/save-gate';

type Format = DatePickerProps['format'];
const listed = (format: Format): string[] => (Array.isArray(format) ? format : [format]).filter((f): f is string => typeof f === 'string');
/** A first format that is a function says how the day is shown ("Today"); what is typed is still read by the others. */
const shownFirst = (format: Format, typed: string[]) => { const first = Array.isArray(format) ? format[0] : format; return typeof first === 'function' ? [first, ...typed] : typed; };
/** How it is shown first, then every way a person may type it. No way with a two-digit year. */
const ways = (format: Format, all: string[]): string[] => [...new Set([...listed(format), ...all])].filter((f) => !/(?<!Y)YY(?!Y)/.test(f));
const same = (a: Dayjs | null | undefined, b: Dayjs | null | undefined, unit: 'day' | 'minute') => (a && b ? a.isSame(b, unit) : !a && !b);

/** Hands a value over once: at blur, and not again when Ant's own answer about the same value follows. */
function useOnce<T>(equal: (a: T, b: T) => boolean) {
  const told = useRef<{ value: T } | null>(null);
  return { tell: (value: T) => { told.current = { value }; }, repeated: (value: T) => { const was = told.current; told.current = null; return Boolean(was && equal(was.value, value)); }, clear: () => { told.current = null; } };
}

/** The box that was left, or nothing while the person is still in it. A click in its calendar moves the focus there, so a blur can come from the calendar, with no box:
 *  what was typed is read from the box that was entered. Going into the calendar is not leaving. */
const leftBox = (e: FocusEvent<HTMLElement>, entered: HTMLInputElement | null): HTMLInputElement | null => {
  const to = e.relatedTarget;
  if (to && (to === entered || (to instanceof Element && to.closest('.ant-picker-dropdown')))) return null;
  return e.target instanceof HTMLInputElement ? e.target : entered;
};
/** Holds the box that was entered. */
function useEntered() {
  const box = useRef<HTMLInputElement | null>(null);
  return { box, enter: (e: { target: EventTarget | null }) => { if (e.target instanceof HTMLInputElement) box.current = e.target; } };
}
/** What stands in the box. */
const textOf = (e: { target: EventTarget | null }) => (e.target instanceof HTMLInputElement ? e.target.value.trim() : '');
const halfDate = (text: string, showTime: boolean) => (!showTime && lacksYear(text) ? `“${text}” has no year. Add the year.` : showTime && dayjs(text, DATE_FORMATS, true).isValid() ? `“${text}” has no time. Type the date and the time, such as ${text} 9:30 AM.`
  : `“${text}” is not a full date. Type the month, day and full year, such as ${showTime ? '01/31/2026 9:30 AM' : '01/31/2026 or 01312026'}.`);
const halfTime = (text: string) => `“${text}” is not a full time. Type it with AM or PM, such as 9:30 AM.`;

/** What is wrong with what was typed: kept until the box is left with something that is taken, told to the form around it, and gone when the value changes from elsewhere. */
function useNotTaken(value: unknown) {
  const [state, setState] = useState<{ said: string; box: Element } | null>(null);
  const { id, inForm } = useFieldProblem(state?.said ?? null);
  useEffect(() => { setState(null); }, [value]);
  useEffect(() => { holdBox(id, inForm ? null : state?.box ?? null); return () => holdBox(id, null); }, [id, inForm, state]);
  return {
    wrong: state?.said ?? null, set: (said: string | null, box?: EventTarget | null) => setState(said && box instanceof Element ? { said, box } : null),
    /** Inside a form this stands in place of the form's own line (styles/app.css), so the reason is said once. */
    say: state ? <span className="ss-date-told" role="alert"><Icon name="warning" />{state.said}</span> : null,
  };
}
/** Whether the person took the text out. The library puts the old date back in the box as soon as it is left, before anybody asks what stands
 *  there, so it is noted while they do it: an emptied field is empty. */
function useEmptied() {
  const boxes = useRef(new Set<EventTarget>());
  return {
    note: (e: { target: EventTarget }) => { if (e.target instanceof HTMLInputElement) boxes.current[e.target.value.trim() ? 'delete' : 'add'](e.target); },
    is: (box: EventTarget | null) => Boolean(box && boxes.current.has(box)),
    clear: () => boxes.current.clear(),
  };
}
/** The library writes its value into the box again whenever it is handed a new object, also one for the same day, and a form draws its boxes again at
 *  every Save. So the same day is the same object: what was typed and refused stays as it was typed. */
function useSame<T>(value: T, key: string): T {
  const [held, setHeld] = useState({ value, key });
  if (held.key !== key) setHeld({ value, key });
  return held.key === key ? held.value : value;
}
const keyOf = (d: Dayjs | null | undefined) => (d ? `${d.valueOf()}` : String(d));
/** Tab or Enter that is kept from the library (a day that cannot be chosen) still closes the calendar, which would cover the reason and the button below. */
function useShut() {
  const [shut, setShut] = useState(false);
  return { shut: () => setShut(true), open: () => setShut(false), props: shut ? { open: false } : {} };
}
/** The whole text is chosen when the field is entered, so that typing replaces it: a phone has no quick way to choose it. */
const chooseAll = (e: FocusEvent<HTMLElement>) => { const box = e.target; if (box instanceof HTMLInputElement && !box.readOnly) window.setTimeout(() => { if (document.activeElement === box) box.select(); }, 0); };
/** On a phone the calendar covers the field, and the tap that opened it could land on a day. So a tap on the field is for typing, and the calendar opens from its
 *  own button. Precedent: the date field of Material Design on phones. */
function usePhoneCalendar(first = false, away: () => void = () => {}) {
  const phone = useSize() === 'phone'; const [shown, setShown] = useState(first); const leaving = useRef(away); useEffect(() => { leaving.current = away; });
  useEffect(() => {
    if (!shown) return undefined; const out = (e: PointerEvent) => { const at = e.target as Element; if (!at.closest('.ant-picker-panel-container')) { e.preventDefault(); setShown(false); leaving.current(); } };
    const later = window.setTimeout(() => document.addEventListener('pointerdown', out, true), 0); return () => { window.clearTimeout(later); document.removeEventListener('pointerdown', out, true); };
  }, [shown]);
  const button = <button type="button" className="ss-date-open" aria-label="Open calendar" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={(e) => { e.stopPropagation(); (document.activeElement as HTMLElement | null)?.blur(); setShown(true); }}><Icon name="calendar" size={20} /></button>;
  return { phone, close: () => setShown(false), props: phone ? { open: shown, suffix: button, allowClear: false as const, classNames: { popup: { root: 'ss-date-sheet' } } } : {} };
}
/** The agency's clock, as the pickers hold a time: what the wall shows, without a zone. */
const wallNow = (showTime?: unknown) => () => { const at = dayjs(zoned().format('YYYY-MM-DDTHH:mm')); return showTime ? at : at.startOf('day'); };

type OneDateProps = Omit<DatePickerProps, 'onChange' | 'value' | 'defaultValue' | 'multiple'> & { value?: Dayjs | null; onChange?: (date: Dayjs | null, text: string) => void; /** A day that lies behind is asked for: one typed without its year is not taken. */ needsYear?: boolean; /** Why this day cannot be chosen, in words for the person who typed it. */ refusal?: (date: Dayjs) => string | null; /** Why this moment has not happened yet, where only what happened is taken. */ tooLate?: (moment: Dayjs) => string | null };
function OneDate({ format, onBlur, onFocus, onChange, showTime, value: given, disabledDate, minDate, maxDate, status, refusal, tooLate, needsYear, ...rest }: OneDateProps) {
  const value = useSame(given, keyOf(given)); const shut = useShut(); const picked = useRef<Dayjs | null>(null); const aside = useRef(() => {});
  const calendar = usePhoneCalendar(Boolean(rest.defaultOpen), () => aside.current()); const not = useNotTaken(value?.valueOf()); const emptied = useEmptied(); const entered = useEntered();
  const unit = showTime ? 'minute' : 'day'; const formats = ways(format, showTime ? DATETIME_FORMATS : DATE_FORMATS); const once = useOnce<Dayjs | null>((a, b) => same(a, b, unit));
  const plain = !rest.picker || rest.picker === 'date';
  // A time alone, in a field for a date and a time, is a time of today.
  const timeToday = (text: string) => { const t = showTime ? dayjs(text, TIME_FORMATS, true) : null; return t?.isValid() ? wallNow(true)().hour(t.hour()).minute(t.minute()) : null; };
  const take = (next: Dayjs | null) => { once.tell(next); onChange?.(next, next ? next.format(formats[0]) : ''); };
  // A moment that already happened: one that lies ahead is refused, also a time typed alone just after midnight.
  const within = (d: Dayjs) => !disabledDate?.(d, { type: 'date' }) && !(minDate && d.isBefore(minDate as Dayjs, 'day')) && !(maxDate && d.isAfter(maxDate as Dayjs, 'day'));
  const bound = (d: Dayjs) => (minDate && d.isBefore(minDate as Dayjs, 'day') ? `Choose ${(minDate as Dayjs).format('MMM D, YYYY')} or later.` : maxDate && d.isAfter(maxDate as Dayjs, 'day') ? `Choose ${(maxDate as Dayjs).format('MMM D, YYYY')} or earlier.` : 'This date can’t be chosen here.');
  const refused = (d: Dayjs) => tooLate?.(d) ?? (within(d) ? null : refusal?.(d) ?? bound(d));
  // The library puts the old value back when Tab or Enter leaves a date it does not allow, and the old one would be saved. It does not see the key.
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (!plain || (e.key !== 'Tab' && e.key !== 'Enter') || !(e.target instanceof HTMLInputElement)) return;
    const text = e.target.value.trim(); const typed = text ? typedDate(e.target, formats, wallNow(showTime), needsYear) ?? dayShortcut(text, wallNow(showTime)) ?? timeToday(text) : null;
    // Enter or Tab on an emptied field takes the date out.
    if (!text && value && rest.allowClear !== false && !rest.disabled && !rest.inputReadOnly) { emptied.clear(); not.set(null); take(null); return; }
    const said = typed ? refused(typed) : null; if (!said) return; e.stopPropagation(); if (e.key === 'Enter') e.preventDefault(); calendar.close(); shut.shut(); not.set(said, e.target);
  };
  // A day tapped in an empty date-and-time box, and no time: the calendar holds midnight, which nobody chose. It is not saved. Typing, a time, OK and Now are choices.
  const dayOnly = useRef(false); const around = useRef<HTMLSpanElement | null>(null);
  const chose = (e: { target: EventTarget | null }) => { const at = e.target as Element;
    if (at.closest('.ant-picker-time-panel, .ant-picker-footer-extra')) dayOnly.current = false; else if (showTime && !value && at.closest('.ant-picker-cell')) dayOnly.current = !timed.current;
    if (at.closest('.ant-picker-time-panel')) timed.current = true; };
  const timed = useRef(false);
  const unfinished = (day: Dayjs) => {
    const box = around.current?.querySelector('input'); if (!box) return; const text = day.format('MMM D, YYYY'); calendar.close();
    // Typed into the box as a person would, so that the library keeps it as it stands and it does not read 12:00 AM.
    window.setTimeout(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text); box.dispatchEvent(new Event('input', { bubbles: true })); shut.shut(); not.set(halfDate(text, true), box); });
  };
  // A value put there from outside (Now) replaces what was tapped in the calendar.
  useEffect(() => { picked.current = null; dayOnly.current = false; timed.current = false; }, [value]);
  // Tapping beside the sheet of a date with a time keeps what was chosen, as a click beside the calendar does on a computer. The library throws it away without OK.
  useEffect(() => { aside.current = () => {
    const next = picked.current; picked.current = null; if (!showTime || !next) return;
    const said = refused(next);
    if (!value && dayOnly.current) unfinished(next);
    else if (said) not.set(said, around.current?.querySelector('input'));
    else if (!same(next, value, unit)) { not.set(null); take(next); }
  }; });
  return (<span className="ss-contents" ref={around} onKeyDownCapture={keys} onInputCapture={(e) => { dayOnly.current = false; shut.open(); emptied.note(e); }} onPointerDownCapture={(e) => { shut.open(); chose(e); }}>
    <AntDate
      {...rest} status={not.wrong ? 'error' : status} {...(rest.disabled ? {} : calendar.props)} {...shut.props}
      // With a time, the library throws away unconfirmed typing when its calendar closes. A refused moment has to stay as typed.
      {...(showTime && not.wrong ? { needConfirm: false } : {})} {...(calendar.phone && plain && !showTime ? { inputMode: 'numeric' as const } : {})} showTime={showTime} value={value} disabledDate={disabledDate} minDate={minDate} maxDate={maxDate} format={plain ? shownFirst(format, formats) : format} preserveInvalidOnBlur={plain}
      onFocus={(e, i) => { shut.open(); entered.enter(e); once.clear(); if (plain) chooseAll(e); onFocus?.(e, i); }}
      onBlur={(e, i) => { const box = leftBox(e, entered.box.current);
        if (plain && !rest.disabled && !rest.inputReadOnly && box) { const gone = emptied.is(box); emptied.clear(); const text = gone ? '' : textOf({ target: box }); const typed = gone ? null : typedDate(box, formats, wallNow(showTime), needsYear) ?? timeToday(text);
          if (text && !typed) not.set(halfDate(text, Boolean(showTime)), box);
          else if (typed && showTime && !value && dayOnly.current) unfinished(typed);
          else if (typed && refused(typed)) not.set(refused(typed), box);
          else if (!text && value && rest.allowClear === false) not.set('Enter a date.', box);
          else { not.set(null); if (!same(typed, value, unit)) take(typed); } } onBlur?.(e, i); }}
      onKeyDown={(e, stop) => { if (plain && e.key === 'Enter' && e.target instanceof HTMLInputElement) { const short = dayShortcut(e.target.value, wallNow(showTime)) ?? timeToday(e.target.value.trim()); const typed = short ?? typedDate(e.target, formats, wallNow(showTime), needsYear);
        // Enter takes a whole typed date at once, as Tab does: a page that follows the field (a day sheet) must not wait until the field is left.
        if (short && !refused(short)) { stop(); e.preventDefault(); not.set(null); onChange?.(short, short.format(formats[0])); }
        else if (typed && !refused(typed) && !same(typed, value, unit)) { not.set(null); take(typed); }
        const text = e.target.value.trim(); if (!typed && text && !typedDate(e.target, formats)) not.set(halfDate(text, Boolean(showTime)), e.target); } rest.onKeyDown?.(e, stop); }}
      onCalendarChange={(d) => { picked.current = (d as Dayjs | null) ?? null; }}
      onChange={(d, s) => { picked.current = null; const next = (d as Dayjs | null) ?? null; if (next && tooLate?.(next)) return;
        if (next && showTime && !value && dayOnly.current) { unfinished(next); return; } if (next) { not.set(null); emptied.clear(); } calendar.close(); if (!once.repeated(next)) onChange?.(next, String(s ?? '')); }}
    />
    {not.say}
  </span>);
}

type Pair = [Dayjs | null, Dayjs | null];
function DateRange({ format, onBlur, onFocus, onChange, value: given, disabledDate, allowEmpty, status, ...rest }: RangePickerProps) {
  const value = useSame(given, `${keyOf(given?.[0])}-${keyOf(given?.[1])}`); const shut = useShut(); const formats = ways(format, DATE_FORMATS); const box = useRef<HTMLElement | null>(null); const now = (value ?? [null, null]) as Pair; const once = useOnce<Pair>((a, b) => same(a[0], b[0], 'day') && same(a[1], b[1], 'day'));
  const not = useNotTaken(`${now[0]?.valueOf()}-${now[1]?.valueOf()}`); const emptied = useEmptied();
  const left = (e: FocusEvent<HTMLElement>) => {
    const root = e.target.closest<HTMLElement>('.ant-picker') ?? box.current; box.current = root; const to = e.relatedTarget; if (!root || root.contains(to as Node | null) || (to instanceof Element && to.closest('.ant-picker-dropdown'))) return; // Still between the two ends.
    const texts = [...root.querySelectorAll('input')]; // A day chosen from the calendar afterwards stands in the box in its place, and counts.
    const gone = texts.map((t, n) => { const back = typedDate(t, formats, wallNow()); return emptied.is(t) && (!t.value.trim() || Boolean(back && now[n] && back.isSame(now[n], 'day'))); }); let pair = [0, 1].map((n) => (gone[n] ? null : typedDate(texts[n] ?? null, formats, wallNow()))) as Pair; const empty = Array.isArray(allowEmpty) ? allowEmpty : [Boolean(allowEmpty), Boolean(allowEmpty)];
    const unread = texts.find((t, n) => !gone[n] && t.value.trim() && !pair[n]); if (unread) { not.set(halfDate(unread.value.trim(), false), unread); return; }
    const out = pair.findIndex((d) => d && disabledDate?.(d, { type: 'date' })); if (out >= 0) { not.set('This date can’t be chosen here.', texts[out]); return; }
    const missing = pair.findIndex((d, n) => !d && !empty[n]); if (missing >= 0 && (pair.some(Boolean) || now.some(Boolean))) { not.set('Enter both dates.', texts[missing]); return; }
    not.set(null); if (missing >= 0) return;
    if (pair[0] && pair[1] && pair[0].isAfter(pair[1], 'day')) pair = [pair[1], pair[0]];
    if (same(pair[0], now[0], 'day') && same(pair[1], now[1], 'day')) return;
    once.tell(pair); onChange?.(pair, pair.map((d) => d?.format(formats[0]) ?? '') as [string, string]);
  };
  // As in the single picker: the library must not see the key that leaves a day it does not allow.
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => {
    if ((e.key !== 'Tab' && e.key !== 'Enter') || !(e.target instanceof HTMLInputElement)) return; const text = e.target.value.trim(); const typed = typedDate(e.target, formats, wallNow());
    // Text that is no date is said at once, and Tab still goes on to the other end.
    if (text && !typed) { not.set(halfDate(text, false), e.target); if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); shut.shut(); } return; }
    // One end taken out: Tab leads to the x inside the field, where the library does not count the field as left.
    if (!text && now.some(Boolean) && emptied.is(e.target) && !(Array.isArray(allowEmpty) ? allowEmpty.some(Boolean) : allowEmpty)) { not.set('Enter both dates.', e.target); if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); shut.shut(); } return; }
    if (!typed || !disabledDate?.(typed, { type: 'date' })) return; e.stopPropagation(); if (e.key === 'Enter') e.preventDefault(); shut.shut(); not.set('This date can’t be chosen here.', e.target);
  };
  // Both ends taken out: the period is taken out, there and then. Where the field is left from differs too much to wait for it.
  const typedIn = (e: { target: EventTarget }) => {
    emptied.note(e); const texts = [...((e.target as HTMLElement).closest('.ant-picker')?.querySelectorAll('input') ?? [])];
    if (rest.allowClear !== false && texts.length === 2 && texts.every((t) => emptied.is(t)) && now.some(Boolean)) { emptied.clear(); not.set(null); once.tell([null, null]); onChange?.(null, ['', '']); }
  };
  return (<span className="ss-contents" onKeyDownCapture={keys} onInputCapture={(e) => { shut.open(); typedIn(e); }} onPointerDownCapture={shut.open}>
    <AntDate.RangePicker {...rest} {...shut.props} status={not.wrong ? 'error' : status} preserveInvalidOnBlur value={value} disabledDate={disabledDate} allowEmpty={allowEmpty} format={formats} onFocus={(e, i) => { shut.open(); if (!box.current?.contains(e.relatedTarget as Node | null)) once.clear(); box.current = (e.target as HTMLElement).closest<HTMLElement>('.ant-picker') ?? box.current; onFocus?.(e, i); }} onBlur={(e, i) => { left(e); onBlur?.(e, i); }} onChange={(d, s) => { if (d) not.set(null); if (!once.repeated((d ?? [null, null]) as Pair)) onChange?.(d, s); }} />
    {not.say}
  </span>);
}

export const DatePicker = Object.assign(OneDate, { RangePicker: DateRange });

export function TimePicker({ format, onBlur, onFocus, onChange, value: given, status, ...rest }: TimePickerProps) {
  const value = useSame(given, keyOf(given as Dayjs | null | undefined)) as typeof given;
  const not = useNotTaken((value as Dayjs | null | undefined)?.valueOf()); const emptied = useEmptied(); const entered = useEntered();
  const formats = ways(format as Format, TIME_FORMATS); const clock = (d: Dayjs | null | undefined) => d?.format('HH:mm') ?? null; const once = useOnce<Dayjs | null>((a, b) => clock(a) === clock(b));
  const empties = Boolean(value) && rest.allowClear !== false && !rest.disabled && !rest.inputReadOnly;
  const takeOut = () => { emptied.clear(); once.tell(null); not.set(null); onChange?.(null, ''); };
  return (<span className="ss-contents" onInputCapture={emptied.note} onKeyDownCapture={(e) => { if (empties && (e.key === 'Tab' || e.key === 'Enter') && e.target instanceof HTMLInputElement && !e.target.value.trim()) takeOut(); }}>
    <AntTime
      {...rest} status={not.wrong ? 'error' : status} value={value} format={formats as unknown as string} preserveInvalidOnBlur
      onFocus={(e, i) => { entered.enter(e); once.clear(); chooseAll(e); onFocus?.(e, i); }}
      // Enter says at once what is wrong, before it can send off the form around the box.
      onKeyDown={(e, stop) => { const text = textOf(e); if (e.key === 'Enter' && text && !typedDate(e.target as HTMLInputElement, formats)) { e.preventDefault(); not.set(halfTime(text), e.target); }
        rest.onKeyDown?.(e, stop); }}
      onBlur={(e, i) => { const box = leftBox(e, entered.box.current);
        if (!rest.disabled && !rest.inputReadOnly && box) { const gone = emptied.is(box); emptied.clear(); const text = gone ? '' : textOf({ target: box }); const typed = gone ? null : typedDate(box, formats);
          if (text && !typed) not.set(halfTime(text), box);
          else if (!text && value && rest.allowClear === false) not.set('Enter a time.', box);
          else { not.set(null); if (!typed && value) { once.tell(null); onChange?.(null, ''); }
            if (typed && clock(typed) !== clock(value as Dayjs | null)) { const at = (value as Dayjs | null) ?? dayjs(); const next = at.hour(typed.hour()).minute(typed.minute()).second(0).millisecond(0); once.tell(next); onChange?.(next, next.format(formats[0])); } } } onBlur?.(e, i); }}
      onChange={(d, s) => { if (d) { not.set(null); emptied.clear(); } if (!once.repeated((d as Dayjs | null) ?? null)) onChange?.(d, s); }}
    />
    {not.say}
  </span>);
}
