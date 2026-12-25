// The only date and time pickers in the product. They take the same settings as Ant Design's, and add one thing: what a person typed
// counts as soon as the field is left. Ant's own hand the typed value over a moment later, so somebody who typed a date and selected
// Save at once was told that it is missing, or lost an optional date without a word. A half-typed date never counts, and a year
// always has four digits (lib/dates-input.ts). Leaving a field with an unfinished date empties it and says so: Ant's own puts the date
// back that stood there before, so that somebody who typed over it saved the old one unseen. Ant's own are not to be imported anywhere else (eslint.config.js).
import { DatePicker as AntDate, TimePicker as AntTime, type DatePickerProps, type TimePickerProps, Form } from 'antd';
import type { RangePickerProps } from 'antd/es/date-picker';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { DATE_FORMATS, DATETIME_FORMATS, dayShortcut, TIME_FORMATS, typedDate } from '../lib/dates-input';
import { zoned } from '../lib/format';
import { Icon } from '../ui/Icon';
import { useSize } from '../ui/size';

type Format = DatePickerProps['format'];
const listed = (format: Format): string[] => (Array.isArray(format) ? format : [format]).filter((f): f is string => typeof f === 'string');
/** How it is shown first, then every way a person may type it. No way with a two-digit year. */
const ways = (format: Format, all: string[]): string[] => [...new Set([...listed(format), ...all])].filter((f) => !/(?<!Y)YY(?!Y)/.test(f));
const same = (a: Dayjs | null | undefined, b: Dayjs | null | undefined, unit: 'day' | 'minute') => (a && b ? a.isSame(b, unit) : !a && !b);

/** Hands a value over once: at blur, and not again when Ant's own answer about the same value follows. */
function useOnce<T>(equal: (a: T, b: T) => boolean) {
  const told = useRef<{ value: T } | null>(null);
  return { tell: (value: T) => { told.current = { value }; }, repeated: (value: T) => { const was = told.current; told.current = null; return Boolean(was && equal(was.value, value)); }, clear: () => { told.current = null; } };
}

/** What stood in a field that was left unfinished. */
const unfinished = (e: FocusEvent<HTMLElement>, typed: Dayjs | null): string | null => { const text = e.target instanceof HTMLInputElement ? e.target.value.trim() : ''; return text && !typed ? text : null; };
/** The whole text is chosen when the field is entered, so that typing replaces it: a phone has no quick way to choose it. */
const chooseAll = (e: FocusEvent<HTMLElement>) => { const box = e.target; if (box instanceof HTMLInputElement && !box.readOnly) window.setTimeout(() => { if (document.activeElement === box) box.select(); }, 0); };
/** On a phone the calendar covers the field, and the tap that opened it could land on a day. So a tap on the field is for typing, and the calendar opens from its
 *  own button. Precedent: the date field of Material Design on phones. */
function usePhoneCalendar(first = false) {
  const phone = useSize() === 'phone'; const [shown, setShown] = useState(first);
  useEffect(() => {
    if (!shown) return undefined; const away = (e: PointerEvent) => { const at = e.target as Element; if (!at.closest('.ant-picker-panel-container')) { e.preventDefault(); setShown(false); } };
    const later = window.setTimeout(() => document.addEventListener('pointerdown', away, true), 0); return () => { window.clearTimeout(later); document.removeEventListener('pointerdown', away, true); };
  }, [shown]);
  const button = <button type="button" className="ss-date-open" aria-label="Open calendar" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={(e) => { e.stopPropagation(); (document.activeElement as HTMLElement | null)?.blur(); setShown(true); }}><Icon name="calendar" size={20} /></button>;
  return { phone, close: () => setShown(false), props: phone ? { open: shown, suffix: button, allowClear: false as const, classNames: { popup: { root: 'ss-date-sheet' } } } : {} };
}
/** The agency's clock, as the pickers hold a time: what the wall shows, without a zone. */
const wallNow = (showTime?: unknown) => () => { const at = dayjs(zoned().format('YYYY-MM-DDTHH:mm')); return showTime ? at : at.startOf('day'); };
const Told = ({ children }: { children: ReactNode }) => <span className="ss-date-told" role="alert"><Icon name="warning" />{children}</span>;

/** What a person typed into a box, kept until the box is left. A box is never read back: what it shows may lack the year ("Jan 25"), so a field that was
 *  only passed through, or clicked and left, saves nothing. A choice in the calendar replaces what was typed. */
function useTypedWords() {
  const words = useRef(new Map<EventTarget, string>());
  return {
    note: (e: { target: EventTarget }) => { if (e.target instanceof HTMLInputElement) words.current.set(e.target, e.target.value); },
    of: (box: EventTarget | null | undefined) => (box ? words.current.get(box) : undefined),
    done: (box: EventTarget | null | undefined) => { if (box) words.current.delete(box); },
    chosen: (e: { target: EventTarget | null }) => { if ((e.target as Element | null)?.closest('.ant-picker-dropdown, .ant-picker-clear')) words.current.clear(); },
    cancelled: (e: { key: string }) => { if (e.key === 'Escape') words.current.clear(); },
    forget: () => words.current.clear(),
  };
}

/** In a form nothing is saved before its button, so words that are no date empty the field there and the form says what is missing. A field that saves by
 *  itself would save that emptiness: it keeps what is stored, and only says what is wrong. */
const useInForm = () => Boolean(Form.useFormInstance());

type OneDateProps = Omit<DatePickerProps, 'onChange' | 'value' | 'defaultValue' | 'multiple'> & { value?: Dayjs | null; onChange?: (date: Dayjs | null, text: string) => void; /** Why this day cannot be chosen, in words for the person who typed it. */ refusal?: (date: Dayjs) => string | null };
function OneDate({ format, onBlur, onFocus, onChange, showTime, value, disabledDate, minDate, maxDate, status, refusal, ...rest }: OneDateProps) {
  const [wrong, setWrong] = useState<string | null>(null); const calendar = usePhoneCalendar(Boolean(rest.defaultOpen));
  const unit = showTime ? 'minute' : 'day'; const formats = ways(format, showTime ? DATETIME_FORMATS : DATE_FORMATS); const once = useOnce<Dayjs | null>((a, b) => same(a, b, unit));
  const plain = !rest.picker || rest.picker === 'date'; const words = useTypedWords(); const inForm = useInForm();
  const allowed = (d: Dayjs) => !disabledDate?.(d, { type: 'date' }) && !(minDate && d.isBefore(minDate as Dayjs, 'day')) && !(maxDate && d.isAfter(maxDate as Dayjs, 'day'));
  return (<span className="ss-contents" onInputCapture={words.note} onPointerDownCapture={words.chosen} onKeyUpCapture={words.cancelled}>
    <AntDate
      previewValue={false}
      {...rest} status={wrong ? 'error' : status} {...(rest.disabled ? {} : calendar.props)} {...(calendar.phone && plain && !showTime ? { inputMode: 'numeric' as const } : {})} showTime={showTime} value={value} disabledDate={disabledDate} minDate={minDate} maxDate={maxDate} format={plain ? formats : format}
      onFocus={(e, i) => { once.clear(); if (plain) chooseAll(e); onFocus?.(e, i); }}
      onBlur={(e, i) => { const said = words.of(e.target); if (said === undefined) { onBlur?.(e, i); return; } words.done(e.target); const typed = plain ? typedDate(said, formats, wallNow(showTime)) : null; const half = plain ? unfinished(e, typed) : null; const out = typed && !allowed(typed);
        if (half || out) { setWrong(half ? `“${half}” is not a full date. Type the month, day and full year, such as ${showTime ? '01/31/2026 9:30 AM' : '01/31/2026 or 01312026'}.` : refusal?.(typed!) ?? 'This date can’t be chosen here.'); if (value && inForm) { once.tell(null); onChange?.(null, ''); } } else setWrong(null);
        if (typed && allowed(typed) && !same(typed, value, unit)) { once.tell(typed); onChange?.(typed, typed.format(formats[0])); } onBlur?.(e, i); }}
      onKeyDown={(e, stop) => { const typed = plain && e.key === 'Enter' && e.target instanceof HTMLInputElement ? dayShortcut(e.target.value, wallNow(showTime)) : null; if (typed && allowed(typed)) { stop(); e.preventDefault(); setWrong(null); onChange?.(typed, typed.format(formats[0])); } rest.onKeyDown?.(e, stop); }}
      onChange={(d, s) => { words.forget(); const next = (d as Dayjs | null) ?? null; if (next) setWrong(null); calendar.close(); if (!once.repeated(next)) onChange?.(next, String(s ?? '')); }}
    />
    {wrong && <Told>{wrong}</Told>}
  </span>);
}

type Pair = [Dayjs | null, Dayjs | null];
function DateRange({ format, onBlur, onFocus, onChange, value, disabledDate, allowEmpty, ...rest }: RangePickerProps) {
  const formats = ways(format, DATE_FORMATS); const box = useRef<HTMLElement | null>(null); const now = (value ?? [null, null]) as Pair; const once = useOnce<Pair>((a, b) => same(a[0], b[0], 'day') && same(a[1], b[1], 'day')); const words = useTypedWords();
  const left = (e: FocusEvent<HTMLElement>) => {
    const root = e.target.closest<HTMLElement>('.ant-picker'); box.current = root; if (!root || root.contains(e.relatedTarget as Node | null)) return; // Still between the two ends.
    const texts = [...root.querySelectorAll('input')]; if (!texts.some((t) => words.of(t) !== undefined)) return; let pair = [0, 1].map((n) => { const said = words.of(texts[n]); return said === undefined ? now[n]! : typedDate(said, formats, wallNow()); }) as Pair; const empty = Array.isArray(allowEmpty) ? allowEmpty : [Boolean(allowEmpty), Boolean(allowEmpty)];
    if (pair.some((d, n) => (!d && (!empty[n] || Boolean(texts[n]?.value.trim()))) || (d && disabledDate?.(d, { type: 'date' }))) || !pair.some(Boolean)) return;
    if (pair[0] && pair[1] && pair[0].isAfter(pair[1], 'day')) pair = [pair[1], pair[0]];
    if (same(pair[0], now[0], 'day') && same(pair[1], now[1], 'day')) return;
    texts.forEach(words.done); once.tell(pair); onChange?.(pair, pair.map((d) => d?.format(formats[0]) ?? '') as [string, string]);
  };
  return <span className="ss-contents" onInputCapture={words.note} onPointerDownCapture={words.chosen} onKeyUpCapture={words.cancelled}><AntDate.RangePicker previewValue={false} {...rest} value={value} disabledDate={disabledDate} allowEmpty={allowEmpty} format={formats} onFocus={(e, i) => { if (!box.current?.contains(e.relatedTarget as Node | null)) once.clear(); onFocus?.(e, i); }} onBlur={(e, i) => { left(e); onBlur?.(e, i); }} onChange={(d, s) => { words.forget(); if (!once.repeated((d ?? [null, null]) as Pair)) onChange?.(d, s); }} /></span>;
}

export const DatePicker = Object.assign(OneDate, { RangePicker: DateRange });

export function TimePicker({ format, onBlur, onFocus, onChange, value, status, ...rest }: TimePickerProps) {
  const [wrong, setWrong] = useState<string | null>(null);
  const words = useTypedWords(); const inForm = useInForm(); const formats = ways(format as Format, TIME_FORMATS); const clock = (d: Dayjs | null | undefined) => d?.format('HH:mm') ?? null; const once = useOnce<Dayjs | null>((a, b) => clock(a) === clock(b));
  return (<span className="ss-contents" onInputCapture={words.note} onPointerDownCapture={words.chosen} onKeyUpCapture={words.cancelled}>
    <AntTime
      previewValue={false}
      {...rest} status={wrong ? 'error' : status} value={value} format={formats as unknown as string}
      onFocus={(e, i) => { once.clear(); chooseAll(e); onFocus?.(e, i); }}
      onBlur={(e, i) => { const said = words.of(e.target); if (said === undefined) { onBlur?.(e, i); return; } words.done(e.target); const typed = typedDate(said, formats); const half = unfinished(e, typed); setWrong(half ? `“${half}” is not a full time. Type it with AM or PM, such as 9:30 AM.` : null); if (half && value && inForm) { once.tell(null); onChange?.(null, ''); } if (typed && clock(typed) !== clock(value as Dayjs | null)) { const at = (value as Dayjs | null) ?? dayjs(); const next = at.hour(typed.hour()).minute(typed.minute()).second(0).millisecond(0); once.tell(next); onChange?.(next, next.format(formats[0])); } onBlur?.(e, i); }}
      onChange={(d, s) => { words.forget(); if (d) setWrong(null); if (!once.repeated((d as Dayjs | null) ?? null)) onChange?.(d, s); }}
    />
    {wrong && <Told>{wrong}</Told>}
  </span>);
}
