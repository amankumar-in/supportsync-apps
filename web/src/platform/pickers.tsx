// The only date and time pickers in the product. They take the same settings as Ant Design's. One rule decides what is saved: a person's own act.
// What they typed is kept as they type it and handed over once, when they leave the field or press Enter or Tab; what they click or tap in the calendar
// is handed over there and then. The box is never read back, and what Ant's own picker makes of the text is not listened to. What a person typed
// counts as soon as the field is left. Ant's own hand the typed value over a moment later, so somebody who typed a date and selected
// Save at once was told that it is missing, or lost an optional date without a word. A half-typed date never counts, and a year
// always has four digits (lib/dates-input.ts). What a field does not take, an unfinished date or a day that cannot be chosen, stays as it
// was typed, is marked with the reason and keeps the form from saving until it is corrected or taken out (ui/field-problem.ts). Ant's own
// puts the date back that stood there before, or nothing, without a word. Ant's own are not to be imported anywhere else (eslint.config.js).
import { DatePicker as AntDate, TimePicker as AntTime, Form, type DatePickerProps, type TimePickerProps } from 'antd';
import type { RangePickerProps } from 'antd/es/date-picker';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { DATE_FORMATS, DATETIME_FORMATS, dayShortcut, TIME_FORMATS, typedDate } from '../lib/dates-input';
import { zoned } from '../lib/format';
import { Icon } from '../ui/Icon';
import { useSize } from '../ui/size';
import { useFieldProblem } from '../ui/field-problem';
import { holdBox } from '../lib/save-gate';
import { REFUSED, SHOWN } from '../lib/refresh';

type Format = DatePickerProps['format'];
const listed = (format: Format): string[] => (Array.isArray(format) ? format : [format]).filter((f): f is string => typeof f === 'string');
/** How it is shown first, then every way a person may type it. No way with a two-digit year. */
const ways = (format: Format, all: string[]): string[] => [...new Set([...listed(format), ...all])].filter((f) => !/(?<!Y)YY(?!Y)/.test(f));
const same = (a: Dayjs | null | undefined, b: Dayjs | null | undefined, unit: 'day' | 'minute') => (a && b ? a.isSame(b, unit) : !a && !b);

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
const spanish = () => document.documentElement.lang === 'es';
/** The reasons in the reader's language, as the number box says its range. */
const say = (english: string, inSpanish: string) => (spanish() ? inSpanish : english);
const halfDate = (text: string, showTime: boolean) => (showTime && dayjs(text, DATE_FORMATS, true).isValid() ? say(`“${text}” has no time. Type the date and the time, such as ${text} 9:30 AM.`, `“${text}” no tiene hora. Escriba la fecha y la hora, por ejemplo ${text} 9:30 AM.`)
  : say(`“${text}” is not a full date. Type the month, day and full year, such as ${showTime ? '01/31/2026 9:30 AM' : '01/31/2026 or 01312026'}.`, `“${text}” no es una fecha completa. Escriba el mes, el día y el año completo, por ejemplo ${showTime ? '01/31/2026 9:30 AM' : '01/31/2026 o 01312026'}.`));
/** A month and a day without a year. Where the field takes days ahead, the nearest such day is meant; a date that lies in the past by its nature is never guessed. */
const noYear = (text: string) => { const such = `${text}${/\d[-/]\d/.test(text) ? '/' : ', '}1990`; return say(`“${text}” has no year. Add the year, such as ${such}.`, `“${text}” no tiene año. Agregue el año, por ejemplo ${such}.`); };
/** A way of showing that has no year gets one for a day of another year. Strings only: with a function the library lets nobody type. */
const shownAs = (shapes: string[], ...days: Array<Dayjs | null | undefined>) => (days.some((d) => d && d.year() !== wallNow()().year()) ? shapes.map((f) => (/Y/.test(f) ? f : `${f}, YYYY`)) : shapes);
const halfTime = (text: string) => say(`“${text}” is not a full time. Type it with AM or PM, such as 9:30 AM.`, `“${text}” no es una hora completa. Escríbala con AM o PM, por ejemplo 9:30 AM.`);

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
/** What a person typed, box by box, noted at each key: an empty text is a box they emptied. Only typing puts something here, so a value the field merely shows, or
 *  a day under a resting mouse, never counts. Escape, the cross and a day chosen in the calendar take it away. */
function useDraft() {
  const typed = useRef(new Map<EventTarget, string>()); const picking = useRef(false); const stood = useRef(new WeakMap<EventTarget, string>());
  return {
    of: (box: EventTarget | null) => (box ? typed.current.get(box) : undefined), put: (box: EventTarget, text: string) => { typed.current.set(box, text); },
    drop: (box: EventTarget) => { typed.current.delete(box); }, clear: () => typed.current.clear(), any: () => typed.current.size > 0,
    note: (e: { target: EventTarget }) => { if (e.target instanceof HTMLInputElement) { picking.current = false; typed.current.set(e.target, e.target.value.trim()); } },
    /** A press on something that chooses a value: the library's next answer is the person's choice. */
    press: (e: { target: EventTarget | null }) => { if (e.target instanceof Element && e.target.closest('.ant-picker-cell, .ant-picker-time-panel, .ant-picker-footer, .ant-picker-ok, .ant-picker-clear')) picking.current = true; },
    /** Escape gives the typed words up. A box that was emptied gets back what stood in it when it was entered, which the library does not do by itself. */
    cancel: (e: { key: string }) => {
      if (e.key !== 'Escape') return;
      for (const [box, text] of typed.current) { const before = stood.current.get(box); if (!text && before && box instanceof HTMLInputElement) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, before); box.dispatchEvent(new Event('input', { bubbles: true })); } }
      typed.current.clear();
    },
    enter: (e: { target: EventTarget }) => { if (e.target instanceof HTMLInputElement && !typed.current.has(e.target)) stood.current.set(e.target, e.target.value); },
    chose: () => picking.current,
  };
}
/** A field that saves by itself shows what was just chosen until the server has answered and the page has read it again, or has refused it. A form holds its own value. */
function useUntilAnswered<T>(given: T, key: string): [T, (next: T) => void] {
  const inForm = Boolean(Form.useFormInstance()); const [sent, setSent] = useState<{ value: T; over: string } | null>(null);
  if (sent && sent.over !== key) setSent(null);
  useEffect(() => {
    const done = () => setSent(null); window.addEventListener(SHOWN, done); window.addEventListener(REFUSED, done);
    return () => { window.removeEventListener(SHOWN, done); window.removeEventListener(REFUSED, done); };
  }, []);
  return [sent && sent.over === key ? sent.value : given, (next: T) => { if (!inForm) setSent({ value: next, over: key }); }];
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
/** The whole text is chosen when the field is entered, so that typing replaces it: a phone has no quick way to choose it. At once for the keyboard, and again
 *  after the press of a mouse, which puts the cursor somewhere; not once something was typed, or the next digit would replace the first. */
const chooseAll = (e: FocusEvent<HTMLElement>) => {
  const box = e.target; if (!(box instanceof HTMLInputElement) || box.readOnly) return; box.select(); let typed = false; const note = () => { typed = true; };
  box.addEventListener('beforeinput', note, { once: true }); window.setTimeout(() => { box.removeEventListener('beforeinput', note); if (!typed && document.activeElement === box) box.select(); }, 0);
};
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

type OneDateProps = Omit<DatePickerProps, 'onChange' | 'value' | 'defaultValue' | 'multiple'> & { value?: Dayjs | null; onChange?: (date: Dayjs | null, text: string) => void; /** Why this day cannot be chosen, in words for the person who typed it. */ refusal?: (date: Dayjs) => string | null; /** Why this moment has not happened yet, where only what happened is taken. */ tooLate?: (moment: Dayjs) => string | null };
function OneDate({ format, onBlur, onFocus, onChange, showTime, value: given, disabledDate, minDate, maxDate, status, refusal, tooLate, ...rest }: OneDateProps) {
  const [held, keep] = useUntilAnswered(given, keyOf(given)); const draft = useDraft(); const value = useSame(held, keyOf(held)); const shut = useShut(); const picked = useRef<Dayjs | null>(null); const aside = useRef(() => {});
  const calendar = usePhoneCalendar(Boolean(rest.defaultOpen), () => aside.current()); const not = useNotTaken(value?.valueOf()); const entered = useEntered();
  const unit = showTime ? 'minute' : 'day'; const shapes = ways(format, showTime ? DATETIME_FORMATS : DATE_FORMATS); const formats = shapes.filter((f) => /Y/.test(f));
  const plain = !rest.picker || rest.picker === 'date';
  // A time alone, in a field for a date and a time, is a time of today.
  const timeToday = (text: string) => { const t = showTime ? dayjs(text, TIME_FORMATS, true) : null; return t?.isValid() ? wallNow(true)().hour(t.hour()).minute(t.minute()) : null; };
  const take = (next: Dayjs | null) => { keep(next); onChange?.(next, next ? next.format(formats[0]) : ''); };
  // A moment that already happened: one that lies ahead is refused, also a time typed alone just after midnight.
  const within = (d: Dayjs) => !disabledDate?.(d, { type: 'date' }) && !(minDate && d.isBefore(minDate as Dayjs, 'day')) && !(maxDate && d.isAfter(maxDate as Dayjs, 'day'));
  const dayWords = (d: Dayjs) => (spanish() ? d.toDate().toLocaleDateString('es-US', { day: 'numeric', month: 'short', year: 'numeric' }) : d.format('MMM D, YYYY'));
  const bound = (d: Dayjs) => (minDate && d.isBefore(minDate as Dayjs, 'day') ? say(`Choose ${dayWords(minDate as Dayjs)} or later.`, `Elija el ${dayWords(minDate as Dayjs)} o después.`) : maxDate && d.isAfter(maxDate as Dayjs, 'day') ? say(`Choose ${dayWords(maxDate as Dayjs)} or earlier.`, `Elija el ${dayWords(maxDate as Dayjs)} o antes.`) : say('This date can’t be chosen here.', 'Esta fecha no se puede elegir aquí.'));
  const refused = (d: Dayjs) => tooLate?.(d) ?? (within(d) ? null : refusal?.(d) ?? bound(d));
  // A date in the past by its nature takes no day in the coming week.
  const ahead = () => [1, 2, 3, 4, 5, 6, 7].some((n) => !refused(wallNow()().add(n, 'day')));
  const read = (text: string) => typedDate(text, formats, wallNow(showTime), ahead()) ?? dayShortcut(text, wallNow(showTime)) ?? timeToday(text);
  const unread = (text: string) => (typedDate(text, formats, wallNow(showTime), true) ? noYear(text) : halfDate(text, Boolean(showTime)));
  /** The one place where typed words become the value. False where they do not: they stay as typed, with the reason. */
  const hand = (box: HTMLInputElement): boolean => {
    const text = draft.of(box); if (text === undefined || rest.disabled || rest.inputReadOnly) return true;
    if (!text) {
      if (value && rest.allowClear === false) { not.set(say('Enter a date.', 'Escriba una fecha.'), box); return false; }
      draft.drop(box); not.set(null); if (value) take(null); return true;
    }
    const typed = read(text); if (!typed) { not.set(unread(text), box); return false; }
    if (showTime && !value && dayOnly.current) { unfinished(typed); return false; }
    const said = refused(typed); if (said) { not.set(said, box); return false; }
    draft.drop(box); not.set(null); if (!same(typed, value, unit)) take(typed); return true;
  };
  // Tab and Enter are handled before the library sees them, so that it cannot put the old value back first.
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => {
    draft.cancel(e);
    if (!plain || (e.key !== 'Tab' && e.key !== 'Enter') || !(e.target instanceof HTMLInputElement) || draft.of(e.target) === undefined) return;
    if (hand(e.target)) return; if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } calendar.close(); shut.shut();
  };
  // A day tapped in an empty date-and-time box, and no time: the calendar holds midnight, which nobody chose. It is not saved. Typing, a time, OK and Now are choices.
  const dayOnly = useRef(false); const typedOver = () => { dayOnly.current = false; }; const around = useRef<HTMLSpanElement | null>(null);
  const chose = (e: { target: EventTarget | null }) => { const at = e.target as Element;
    if (at.closest('.ant-picker-time-panel, .ant-picker-footer-extra')) dayOnly.current = false; else if (showTime && !value && at.closest('.ant-picker-cell')) dayOnly.current = !timed.current;
    if (at.closest('.ant-picker-time-panel')) timed.current = true; };
  const timed = useRef(false);
  const unfinished = (day: Dayjs) => {
    const box = around.current?.querySelector('input'); if (!box) return; const text = day.format('MMM D, YYYY'); calendar.close();
    // Typed into the box as a person would, so that the library keeps it as it stands and it does not read 12:00 AM.
    window.setTimeout(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text); box.dispatchEvent(new Event('input', { bubbles: true })); draft.drop(box); shut.shut(); not.set(halfDate(text, true), box); });
  };
  // A value put there from outside (Now) replaces what was tapped in the calendar.
  useEffect(() => { picked.current = null; dayOnly.current = false; timed.current = false; }, [value]);
  // Tapping beside the sheet of a date with a time keeps what was chosen, as a click beside the calendar does on a computer. The library throws it away without OK.
  useEffect(() => { aside.current = () => {
    const box = entered.box.current; if (box && draft.of(box) !== undefined) { picked.current = null; hand(box); return; }
    const next = picked.current; picked.current = null; if (!showTime || !next) return;
    const said = refused(next);
    if (!value && dayOnly.current) unfinished(next);
    else if (said) not.set(said, around.current?.querySelector('input'));
    else if (!same(next, value, unit)) { not.set(null); take(next); }
  }; });
  // Now and Today are an answer, like a day: the calendar closes, and the focus goes back into the field without opening it again.
  const answered = (e: { target: EventTarget | null }) => { if (!(e.target as Element).closest('.ant-picker-footer-extra button')) return; calendar.close(); shut.shut(); if (calendar.phone) return; window.setTimeout(() => { quiet.current = true; around.current?.querySelector('input')?.focus({ preventScroll: true }); quiet.current = false; }, 0); };
  const quiet = useRef(false);
  return (<span className="ss-contents" ref={around} onClick={answered} onKeyDownCapture={keys} onFocusCapture={draft.enter} onInputCapture={(e) => { typedOver(); shut.open(); draft.note(e); }} onPointerDownCapture={(e) => { shut.open(); draft.press(e); chose(e); }}>
    <AntDate
      previewValue={false} {...rest} status={not.wrong ? 'error' : status} {...(rest.disabled ? {} : calendar.props)} {...shut.props}
      // With a time, the library throws away unconfirmed typing when its calendar closes. A refused moment has to stay as typed.
      {...(showTime && not.wrong ? { needConfirm: false } : {})} {...(calendar.phone && plain && !showTime ? { inputMode: 'numeric' as const } : {})} showTime={showTime} value={value} disabledDate={disabledDate} minDate={minDate} maxDate={maxDate} format={plain ? shownAs(shapes, value) : format} preserveInvalidOnBlur={plain}
      onFocus={(e, i) => { if (!quiet.current) shut.open(); entered.enter(e); if (plain) chooseAll(e); onFocus?.(e, i); }}
      onBlur={(e, i) => { const box = leftBox(e, entered.box.current); if (plain && box) hand(box); onBlur?.(e, i); }}
      onKeyDown={rest.onKeyDown}
      onOpenChange={(open) => { const box = entered.box.current; if (!open && plain && box && document.activeElement !== box) hand(box); rest.onOpenChange?.(open); }}
      onCalendarChange={(d) => { picked.current = (d as Dayjs | null) ?? null; }}
      onChange={(d) => { // What the library reads out of typed text is not taken: that is hand's work.
        if (plain && !draft.chose()) return; picked.current = null; draft.clear(); const next = (d as Dayjs | null) ?? null; if (next && tooLate?.(next)) return;
        if (next && showTime && !value && dayOnly.current) { unfinished(next); return; } not.set(null); calendar.close(); if (!same(next, value, unit)) take(next); }}
    />
    {not.say}
  </span>);
}

type Pair = [Dayjs | null, Dayjs | null];
function DateRange({ format, onBlur, onFocus, onChange, value: given, disabledDate, allowEmpty, status, ...rest }: RangePickerProps) {
  const [held, keep] = useUntilAnswered(given, `${keyOf(given?.[0])}-${keyOf(given?.[1])}`); const value = useSame(held, `${keyOf(held?.[0])}-${keyOf(held?.[1])}`);
  const shut = useShut(); const shapes = ways(format, DATE_FORMATS); const formats = shapes.filter((f) => /Y/.test(f)); const box = useRef<HTMLElement | null>(null); const now = (value ?? [null, null]) as Pair;
  const not = useNotTaken(`${now[0]?.valueOf()}-${now[1]?.valueOf()}`); const draft = useDraft(); const empty = Array.isArray(allowEmpty) ? allowEmpty : [Boolean(allowEmpty), Boolean(allowEmpty)];
  const read = (text: string) => typedDate(text, formats, wallNow(), !disabledDate?.(wallNow()().add(1, 'day'), { type: 'date' })) ?? dayShortcut(text, wallNow());
  const unread = (text: string) => (typedDate(text, formats, wallNow(), true) ? noYear(text) : halfDate(text, false));
  const take = (pair: Pair | null) => { draft.clear(); not.set(null); keep(pair); onChange?.(pair, (pair?.map((d) => d?.format(formats[0]) ?? '') ?? ['', '']) as [string, string]); };
  const left = (e: FocusEvent<HTMLElement>) => {
    const root = e.target.closest<HTMLElement>('.ant-picker') ?? box.current; box.current = root; const to = e.relatedTarget; if (!root || root.contains(to as Node | null) || (to instanceof Element && to.closest('.ant-picker-dropdown'))) return; // Still between the two ends.
    if (!draft.any()) return; const boxes = [...root.querySelectorAll('input')]; const said = [0, 1].map((n) => draft.of(boxes[n] ?? null));
    const bad = said.findIndex((t) => Boolean(t && !read(t))); if (bad >= 0) { not.set(unread(said[bad]!), boxes[bad]); return; }
    let pair = said.map((t, n) => (t === undefined ? now[n]! : t ? read(t) : null)) as Pair;
    const out = pair.findIndex((d, n) => said[n] !== undefined && d && disabledDate?.(d, { type: 'date' })); if (out >= 0) { not.set(say('This date can’t be chosen here.', 'Esta fecha no se puede elegir aquí.'), boxes[out]); return; }
    const missing = pair.findIndex((d, n) => !d && !empty[n]); if (missing >= 0 && (pair.some(Boolean) || now.some(Boolean))) { not.set(say('Enter both dates.', 'Escriba las dos fechas.'), boxes[missing]); return; }
    if (pair[0] && pair[1] && pair[0].isAfter(pair[1], 'day')) pair = [pair[1], pair[0]];
    if (same(pair[0], now[0], 'day') && same(pair[1], now[1], 'day')) { draft.clear(); not.set(null); return; }
    take(pair);
  };
  // As in the single picker: the library must not see the key that leaves words it cannot take.
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => {
    draft.cancel(e); if ((e.key !== 'Tab' && e.key !== 'Enter') || !(e.target instanceof HTMLInputElement)) return; const text = draft.of(e.target); if (text === undefined) return;
    const typed = text ? read(text) : null;
    // Text that is no date is said at once, and Tab still goes on to the other end.
    const said = text && !typed ? unread(text) : typed && disabledDate?.(typed, { type: 'date' }) ? say('This date can’t be chosen here.', 'Esta fecha no se puede elegir aquí.') : !text && now.some(Boolean) && !empty.some(Boolean) ? say('Enter both dates.', 'Escriba las dos fechas.') : null;
    if (!said) return; not.set(said, e.target); if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); shut.shut(); }
  };
  // Both ends taken out: the period is taken out, there and then. Where the field is left from differs too much to wait for it.
  const typedIn = (e: { target: EventTarget }) => {
    draft.note(e); const boxes = [...((e.target as HTMLElement).closest('.ant-picker')?.querySelectorAll('input') ?? [])];
    if (rest.allowClear !== false && boxes.length === 2 && boxes.every((t) => draft.of(t) === '') && now.some(Boolean)) take(null);
  };
  // The field is also left from a button inside it (Tab goes from the end date to the sign that empties the field): the library says nothing then, so leaving is heard here too.
  return (<span className="ss-contents" onKeyDownCapture={keys} onFocusCapture={draft.enter} onBlurCapture={left} onInputCapture={(e) => { shut.open(); typedIn(e); }} onPointerDownCapture={(e) => { shut.open(); draft.press(e); }}>
    <AntDate.RangePicker previewValue={false} {...rest} {...shut.props} status={not.wrong ? 'error' : status} preserveInvalidOnBlur value={value} disabledDate={disabledDate} allowEmpty={allowEmpty} format={shownAs(shapes, now[0], now[1])} onFocus={(e, i) => { shut.open(); box.current = (e.target as HTMLElement).closest<HTMLElement>('.ant-picker') ?? box.current; onFocus?.(e, i); }} onBlur={(e, i) => { left(e); onBlur?.(e, i); }}
      onChange={(d) => { if (!draft.chose()) return; take((d as Pair | null) ?? null); }} />
    {not.say}
  </span>);
}

export const DatePicker = Object.assign(OneDate, { RangePicker: DateRange });

export function TimePicker({ format, onBlur, onFocus, onChange, value: given, status, ...rest }: TimePickerProps) {
  const [held, keep] = useUntilAnswered(given as Dayjs | null | undefined, keyOf(given as Dayjs | null | undefined)); const draft = useDraft(); const value = useSame(held, keyOf(held));
  const not = useNotTaken(value?.valueOf()); const entered = useEntered();
  const formats = ways(format as Format, TIME_FORMATS); const clock = (d: Dayjs | null | undefined) => d?.format('HH:mm') ?? null;
  const take = (next: Dayjs | null) => { keep(next); onChange?.(next, next ? next.format(formats[0]) : ''); };
  const hand = (box: HTMLInputElement): boolean => {
    const text = draft.of(box); if (text === undefined || rest.disabled || rest.inputReadOnly) return true;
    if (!text) {
      if (value && rest.allowClear === false) { not.set(say('Enter a time.', 'Escriba una hora.'), box); return false; }
      draft.drop(box); not.set(null); if (value) take(null); return true;
    }
    const typed = typedDate(text, formats); if (!typed) { not.set(halfTime(text), box); return false; }
    draft.drop(box); not.set(null); if (clock(typed) !== clock(value)) take((value ?? dayjs()).hour(typed.hour()).minute(typed.minute()).second(0).millisecond(0)); return true;
  };
  return (<span className="ss-contents" onInputCapture={draft.note} onPointerDownCapture={draft.press} onFocusCapture={draft.enter}
    // Enter says at once what is wrong, before it can send off the form around the box.
    onKeyDownCapture={(e) => { draft.cancel(e); if ((e.key !== 'Tab' && e.key !== 'Enter') || !(e.target instanceof HTMLInputElement) || draft.of(e.target) === undefined) return; if (!hand(e.target) && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }}>
    <AntTime
      previewValue={false} {...rest} status={not.wrong ? 'error' : status} value={value} format={formats as unknown as string} preserveInvalidOnBlur
      onFocus={(e, i) => { entered.enter(e); chooseAll(e); onFocus?.(e, i); }}
      onBlur={(e, i) => { const box = leftBox(e, entered.box.current); if (box) hand(box); onBlur?.(e, i); }}
      onChange={(d, t) => { if (!draft.chose()) return; draft.clear(); not.set(null); keep((d as Dayjs | null) ?? null); onChange?.(d, t); }}
    />
    {not.say}
  </span>);
}
