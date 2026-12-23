// The only date and time pickers in the product. They take the same settings as Ant Design's, and add one thing: what a person typed
// counts as soon as the field is left. Ant's own hand the typed value over a moment later, so somebody who typed a date and selected
// Save at once was told that it is missing, or lost an optional date without a word. A half-typed date never counts, and a year
// always has four digits (lib/dates-input.ts). Ant's own are not to be imported anywhere else (eslint.config.js).
import { DatePicker as AntDate, TimePicker as AntTime, type DatePickerProps, type TimePickerProps } from 'antd';
import type { RangePickerProps } from 'antd/es/date-picker';
import dayjs, { type Dayjs } from 'dayjs';
import { useRef, type FocusEvent } from 'react';
import { DATE_FORMATS, DATETIME_FORMATS, TIME_FORMATS, typedDate } from '../lib/dates-input';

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

type OneDateProps = Omit<DatePickerProps, 'onChange' | 'value' | 'defaultValue' | 'multiple'> & { value?: Dayjs | null; onChange?: (date: Dayjs | null, text: string) => void };
function OneDate({ format, onBlur, onFocus, onChange, showTime, value, disabledDate, minDate, maxDate, ...rest }: OneDateProps) {
  const unit = showTime ? 'minute' : 'day'; const formats = ways(format, showTime ? DATETIME_FORMATS : DATE_FORMATS); const once = useOnce<Dayjs | null>((a, b) => same(a, b, unit));
  const plain = !rest.picker || rest.picker === 'date';
  const allowed = (d: Dayjs) => !disabledDate?.(d, { type: 'date' }) && !(minDate && d.isBefore(minDate as Dayjs, 'day')) && !(maxDate && d.isAfter(maxDate as Dayjs, 'day'));
  return (
    <AntDate
      {...rest} showTime={showTime} value={value} disabledDate={disabledDate} minDate={minDate} maxDate={maxDate} format={plain ? formats : format}
      onFocus={(e, i) => { once.clear(); onFocus?.(e, i); }}
      onBlur={(e, i) => { const typed = plain ? typedDate(e.target, formats) : null; if (typed && allowed(typed) && !same(typed, value, unit)) { once.tell(typed); onChange?.(typed, typed.format(formats[0])); } onBlur?.(e, i); }}
      onChange={(d, s) => { const next = (d as Dayjs | null) ?? null; if (!once.repeated(next)) onChange?.(next, String(s ?? '')); }}
    />
  );
}

type Pair = [Dayjs | null, Dayjs | null];
function DateRange({ format, onBlur, onFocus, onChange, value, disabledDate, allowEmpty, ...rest }: RangePickerProps) {
  const formats = ways(format, DATE_FORMATS); const box = useRef<HTMLElement | null>(null); const now = (value ?? [null, null]) as Pair; const once = useOnce<Pair>((a, b) => same(a[0], b[0], 'day') && same(a[1], b[1], 'day'));
  const left = (e: FocusEvent<HTMLElement>) => {
    const root = e.target.closest<HTMLElement>('.ant-picker'); box.current = root; if (!root || root.contains(e.relatedTarget as Node | null)) return; // Still between the two ends.
    const texts = [...root.querySelectorAll('input')]; let pair = [0, 1].map((n) => typedDate(texts[n] ?? null, formats)) as Pair; const empty = Array.isArray(allowEmpty) ? allowEmpty : [Boolean(allowEmpty), Boolean(allowEmpty)];
    if (pair.some((d, n) => (!d && (!empty[n] || Boolean(texts[n]?.value.trim()))) || (d && disabledDate?.(d, { type: 'date' }))) || !pair.some(Boolean)) return;
    if (pair[0] && pair[1] && pair[0].isAfter(pair[1], 'day')) pair = [pair[1], pair[0]];
    if (same(pair[0], now[0], 'day') && same(pair[1], now[1], 'day')) return;
    once.tell(pair); onChange?.(pair, pair.map((d) => d?.format(formats[0]) ?? '') as [string, string]);
  };
  return <AntDate.RangePicker {...rest} value={value} disabledDate={disabledDate} allowEmpty={allowEmpty} format={formats} onFocus={(e, i) => { if (!box.current?.contains(e.relatedTarget as Node | null)) once.clear(); onFocus?.(e, i); }} onBlur={(e, i) => { left(e); onBlur?.(e, i); }} onChange={(d, s) => { if (!once.repeated((d ?? [null, null]) as Pair)) onChange?.(d, s); }} />;
}

export const DatePicker = Object.assign(OneDate, { RangePicker: DateRange });

export function TimePicker({ format, onBlur, onFocus, onChange, value, ...rest }: TimePickerProps) {
  const formats = ways(format as Format, TIME_FORMATS); const clock = (d: Dayjs | null | undefined) => d?.format('HH:mm') ?? null; const once = useOnce<Dayjs | null>((a, b) => clock(a) === clock(b));
  return (
    <AntTime
      {...rest} value={value} format={formats as unknown as string}
      onFocus={(e, i) => { once.clear(); onFocus?.(e, i); }}
      onBlur={(e, i) => { const typed = typedDate(e.target, formats); if (typed && clock(typed) !== clock(value as Dayjs | null)) { const at = (value as Dayjs | null) ?? dayjs(); const next = at.hour(typed.hour()).minute(typed.minute()).second(0).millisecond(0); once.tell(next); onChange?.(next, next.format(formats[0])); } onBlur?.(e, i); }}
      onChange={(d, s) => { if (!once.repeated((d as Dayjs | null) ?? null)) onChange?.(d, s); }}
    />
  );
}
