// The one number box of the app. A number that its field does not allow stays as it was typed, is marked with the allowed range and
// is not saved (precedent: the GOV.UK and Epic flowsheet way of validating a measurement). The library's own box would move it to the
// nearest allowed number, or round it, without a word, and the chart would then hold a measurement nobody took. So the library is
// never told the limits: this file checks them.
// While somebody is in the box, nothing writes into it: it shows the browser's own text. No thousands, cents or value from elsewhere is put in, and
// nothing is selected, until the box is left. A rewrite that arrives between two keys, on a slow computer, saved another number than the one typed.
// The library's number box rewrites by design, so this is a plain text box. It is handed in by ui/antd.tsx: an import of 'antd' here would give our own box back (vite.config.ts, `oneForm`).
import type { Input as LibraryText, InputNumberProps } from 'antd';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type FocusEvent, type Ref } from 'react';
import { useFieldProblem } from './field-problem';
import { holdBox } from '../lib/save-gate';

type Bound = string | number | null | undefined;
interface Limits { min?: Bound; max?: Bound; precision?: number; unit?: string; money?: boolean }
const spanish = () => document.documentElement.lang === 'es';
const given = (v: Bound): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const places = (n: number) => String(Number(n.toFixed(10))).split('.')[1]?.length ?? 0;

/** "Between 90 and 115 °F". */
function range({ min, max, unit, money }: Limits): string {
  const low = given(min); const high = given(max); const es = spanish();
  const n = (v: number) => (money ? `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', Number.isInteger(v) ? undefined : { minimumFractionDigits: 2 })}` : v.toLocaleString('en-US'));
  const after = !unit || money ? '' : unit === '%' ? '%' : ` ${unit}`;
  if (low !== null && high !== null) return `${es ? 'Entre' : 'Between'} ${n(low)} ${es ? 'y' : 'and'} ${n(high)}${after}`;
  if (low !== null) return `${es ? 'Mínimo' : 'At least'} ${n(low)}${after}`;
  return `${es ? 'Máximo' : 'At most'} ${n(high!)}${after}`;
}

export function numberProblem(value: number | null, limits: Limits): string | null {
  if (value === null || Number.isNaN(value)) return null;
  const low = given(limits.min); const high = given(limits.max);
  if ((low !== null && value < low) || (high !== null && value > high)) return range(limits);
  const { precision } = limits;
  if (precision !== undefined && places(value) > precision) {
    if (precision === 0) return spanish() ? 'Solo números enteros' : 'Whole numbers only';
    return spanish() ? `Máximo ${precision} decimales` : `At most ${precision} decimal places`;
  }
  return null;
}

const THOUSANDS = /^-?\d{1,3}(,\d{3})+(\.\d*)?$/;
/** What was typed, without what may stand around a number. A comma counts only between thousands: "96,8" is not 968. */
const plain = (text: string) => {
  const bare = text.replace(/[$%\s]/g, '');
  return THOUSANDS.test(bare) ? bare.replace(/,/g, '') : bare;
};
/** What may still become a number while it is typed: thousands on their way, or a minus sign alone. */
const UNFINISHED = /^(-|-?\d{1,3}(,\d{3})*,\d{0,2})$/;
/** The number in a box: null for an empty one, NaN for words that are none. `ours`: the commas in it were put there by the box, so they say nothing. */
const readOf = (text: string, ours: boolean): number | null => {
  const bare = plain(ours ? text.replace(/,/g, '') : text);
  if (bare === '') return null;
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(bare) ? Number(bare) : NaN;
};

type Props<T extends string | number> = InputNumberProps<T> & { ref?: Ref<HTMLInputElement>; 'data-unit'?: string; /** The screen adds these boxes up: while one is wrong it counts nothing, not what stood there before. */ 'data-wrong'?: 'empty' };

export function CheckedNumber<T extends string | number = string | number>({ box: Text, ...props }: Props<T> & { box: typeof LibraryText }) {
  const { min, max, precision, step = 1, value, defaultValue, onChange, onBlur, onFocus, onKeyDown, onPressEnter, onStep, onInput, className, controls, keyboard, changeOnWheel, changeOnBlur, stringMode, formatter, parser, 'data-unit': unit, 'data-wrong': wrongCounts, ...rest } = props;
  void controls; void changeOnWheel; void changeOnBlur; void stringMode; void formatter; void parser;
  const money = props.prefix === '$';
  const [own, setOwn] = useState<T | null>(defaultValue ?? null);
  const at = ('value' in props ? value : own) ?? null;
  // What the person typed. It stays after the box is left only while it is no number that the field takes.
  const [typed, setTyped] = useState<{ text: string; ours: boolean } | null>(null);
  // What stood in the box when it was entered. It stays so until the box is left, whatever arrives meanwhile.
  const [held, setHeld] = useState<string | null>(null);
  const before = useRef<T | null>(at); const told = useRef<T | null>(at);
  // Outside a form nothing wrong reaches the screen that holds the box, which may save at once: it keeps what stood there before.
  const [kept, setKept] = useState<{ v: T | null } | null>(null);
  const inside = useRef(false); const done = useRef(false); const comma = useRef(false);
  const box = useRef<HTMLInputElement | null>(null);

  const written = (v: T | null) => {
    if (v === null || v === undefined) return '';
    const [whole = '', cents] = String(v).split('.');
    if (!money) return String(v);
    // Cents are filled in ("12.5" reads "12.50"); more decimals than allowed are left to be seen.
    const part = precision && (cents?.length ?? 0) < precision ? (cents ?? '').padEnd(precision, '0') : cents;
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part === undefined ? '' : `.${part}`}`;
  };
  const shown = typed ? typed.text : held ?? written(kept ? kept.v : (at as T | null));

  // A value from elsewhere (a reset, a prefill, another record) takes its place in a box nobody is in, or after Enter.
  useEffect(() => {
    if (at === told.current) return;
    told.current = at;
    if (inside.current && !done.current) return;
    setTyped(null); setHeld(null); setKept(null);
  }, [at]);

  const limits: Limits = { min, max, precision: precision ?? (money ? 2 : undefined), money, unit: unit ?? (typeof props.suffix === 'string' ? props.suffix : undefined) };
  const read = typed ? readOf(typed.text, typed.ours) : given(at);
  const none = typed !== null && Number.isNaN(read);
  const [unfinished, setUnfinished] = useState(false);
  const problem = props.disabled || props.readOnly ? null
    : none ? (unfinished ? null : spanish() ? `“${typed.text}” no es un número` : `“${typed.text}” is not a number`)
      : numberProblem(read, limits);
  // Outside a form the box says it itself, once the person has left it or pressed Enter; while they type, a half typed number is not wrong yet.
  const [left, setLeft] = useState(false);
  const { id, inForm: field } = useFieldProblem(problem);
  useLayoutEffect(() => { holdBox(id, problem && !field ? box.current : null); }, [id, problem, field]);
  useEffect(() => () => holdBox(id, null), [id]);

  const tell = (next: T | null) => { if (next === told.current) return; told.current = next; setOwn(() => next); onChange?.(next); };
  /** Gives the screen what stands in the box. Nothing here touches the box. */
  const give = (next: number | null) => {
    if (next !== null && Number.isNaN(next)) {
      // In a form the field keeps the save from going; outside one the screen is given what stood there before.
      if (!field) { setKept((was) => was ?? { v: before.current }); tell((wrongCounts === 'empty' ? null : before.current) as T | null); }
      return;
    }
    if (!field && numberProblem(next, limits)) { setKept((was) => was ?? { v: before.current }); tell((wrongCounts === 'empty' ? null : before.current) as T | null); return; }
    setKept(null); tell(next as T | null);
  };
  const type = (text: string) => {
    const ours = !comma.current && (typed ? typed.ours : (held ?? '').includes(','));
    done.current = false; setLeft(false); setTyped({ text, ours }); setUnfinished(UNFINISHED.test(text)); give(readOf(text, ours)); onInput?.(text);
  };
  const arrow = (way: 1 | -1) => {
    const low = given(min); const high = given(max); const from = read === null || Number.isNaN(read) ? 0 : read; const by = Number(step);
    let to = Number((from + way * by).toFixed(Math.max(places(by), places(from))));
    // The arrows stop at the limit. A number typed beyond it stays where it is.
    if (low !== null && to < low && from >= low) to = low;
    if (high !== null && to > high && from <= high) to = high;
    done.current = false; setTyped({ text: String(to), ours: false }); setUnfinished(false); give(to);
    if (!numberProblem(to, { min, max, precision })) onStep?.(to as T, { offset: step, type: way > 0 ? 'up' : 'down', emitter: 'keyboard' });
  };

  return (
    <>
      <Text
        {...(rest as object)}
        ref={(x) => { box.current = x?.input ?? null; }}
        className={className ? `ss-number ${className}` : 'ss-number'}
        inputMode={props.inputMode ?? 'decimal'} autoComplete="off" spellCheck={false} role="spinbutton"
        value={shown}
        aria-valuenow={read === null || Number.isNaN(read) ? undefined : read} aria-valuemin={given(min) ?? undefined} aria-valuemax={given(max) ?? undefined}
        {...(problem && left && !field ? { status: 'error' as const, 'aria-invalid': true } : {})}
        onChange={(e) => type(e.target.value)}
        onBeforeInput={(e: React.FormEvent<HTMLInputElement>) => { if ((e.nativeEvent as InputEvent).data?.includes(',')) comma.current = true; props.onBeforeInput?.(e as never); }}
        onPaste={(e) => { if (e.clipboardData.getData('text').includes(',')) comma.current = true; props.onPaste?.(e); }}
        onFocus={(e) => {
          inside.current = true; done.current = false;
          if (!typed) { comma.current = false; setHeld(written(kept ? kept.v : (at as T | null))); if (!kept) before.current = at as T | null; }
          onFocus?.(e);
        }}
        onBlur={(e: FocusEvent<HTMLInputElement>) => {
          inside.current = false; setHeld(null); setUnfinished(false); setLeft(true);
          if (typed) {
            const last = readOf(typed.text, typed.ours);
            // Read once more, and the person's number wins over one that arrived while they were in the box.
            give(last);
            if (!numberProblem(last, limits) && !(last !== null && Number.isNaN(last))) setTyped(null);
          }
          if (!problem || field) onBlur?.(e);
        }}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && keyboard !== false && !props.disabled && !props.readOnly && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); arrow(e.key === 'ArrowUp' ? 1 : -1); }
          // A letter that does something (a payment reason, "denied") does nothing while the number is wrong.
          if (problem && onKeyDown && e.key.length === 1 && /\p{L}/u.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setLeft(true); return; }
          if (e.key === 'Enter') {
            done.current = true; setLeft(true); setUnfinished(false);
            // Enter must not send off a number that the field does not take.
            if (none) e.preventDefault();
            if (none || problem) { e.stopPropagation(); return; }
          }
          onKeyDown?.(e);
          if (e.key === 'Enter') onPressEnter?.(e);
        }}
      />
      {problem && left && !field && <span className="ss-number-wrong" role="alert">{problem}</span>}
    </>
  );
}
