// The one number box of the app. A number that its field does not allow stays as it was typed, is marked with the allowed range and
// is not saved (precedent: the GOV.UK and Epic flowsheet way of validating a measurement). The library's own box would move it to the
// nearest allowed number, or round it, without a word, and the chart would then hold a measurement nobody took. So the library is
// never told the limits: this file checks them.
// The library's box is handed in by ui/antd.tsx: an import of 'antd' here would give our own box back (vite.config.ts, `oneForm`).
import type { InputNumber as LibraryBox, InputNumberProps } from 'antd';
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
const plain = (text: string | undefined) => {
  const bare = (text ?? '').replace(/[$%\s]/g, '');
  return THOUSANDS.test(bare) ? bare.replace(/,/g, '') : bare;
};
/** What may still become a number while it is typed: thousands on their way, or a minus sign alone. */
const UNFINISHED = /^(-|-?\d{1,3}(,\d{3})*,\d{0,2})$/;

type Props<T extends string | number> = InputNumberProps<T> & { ref?: Ref<HTMLInputElement>; 'data-unit'?: string; /** The screen adds these boxes up: while one is wrong it counts nothing, not what stood there before. */ 'data-wrong'?: 'empty' };

export function CheckedNumber<T extends string | number = string | number>({ box: Numbers, ...props }: Props<T> & { box: typeof LibraryBox }) {
  const { min, max, precision, value, defaultValue, onChange, onBlur, onKeyDown, onPressEnter, onStep, onInput, onPaste, formatter, parser, 'data-unit': unit, 'data-wrong': wrongCounts, ...rest } = props;
  const money = props.prefix === '$';
  const [own, setOwn] = useState<T | null>(defaultValue ?? null);
  const at = ('value' in props ? value : own) ?? null;
  // Outside a form nothing wrong reaches the screen that holds the box, which may save at once: it keeps what stood there before,
  // and the box shows what was typed (`kept`).
  const [kept, setKept] = useState<{ v: T | null } | null>(null);
  const before = useRef<T | null>(at); const told = useRef<T | null>(at);
  const shown = kept ? kept.v : at;
  const number = given(shown);
  // What is typed when it is no number at all, such as "1o1".
  const [bad, setBad] = useState<string | null>(null);
  // Emptied while typing, the box stays empty, also where the screen reads an empty box as 0 or 1: the next digits would be put beside that number.
  const [blank, setBlank] = useState(false);
  // While somebody types, the box shows exactly what was typed: it puts in no commas and no cents until it is left.
  const typing = useRef(false); const [unfinished, setUnfinished] = useState(false);
  // While the box is entered, an amount stands without commas, so that taking out a digit never leaves a comma in the wrong place.
  const [editing, setEditing] = useState(false);
  const box = useRef<Element | null>(null);
  // Taking the commas out writes the box anew, and the browser then drops what Tab had chosen: typing would be put behind the old amount.
  // Entered by keyboard, the whole number is chosen again. Under the pointer the cursor stays where the person puts it.
  const pressed = useRef(false);
  useEffect(() => { const t = box.current; if (!editing || !money || pressed.current || !(t instanceof HTMLInputElement)) return undefined; const next = window.setTimeout(() => { if (document.activeElement === t) t.select(); }, 0); return () => window.clearTimeout(next); }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  // What was typed last. A number that the field does not allow is shown in these words, not tidied: "12.50" where only whole numbers go.
  const words = useRef<string | null>(null);
  useEffect(() => { if (at !== told.current) { told.current = at; words.current = null; typing.current = false; setKept(null); setBad(null); } }, [at]);
  const limits: Limits = { min, max, precision: precision ?? (money ? 2 : undefined), money, unit: unit ?? (typeof props.suffix === 'string' ? props.suffix : undefined) };
  const problem = props.disabled || props.readOnly ? null
    : bad !== null && unfinished ? null : bad !== null ? (spanish() ? `“${bad}” no es un número` : `“${bad}” is not a number`)
      : numberProblem(number, limits);
  // Outside a form the box says it itself, once the person has left it or pressed Enter; while they type, a half typed number is not wrong yet.
  const [left, setLeft] = useState(false);
  const { id, inForm: field } = useFieldProblem(problem);
  useLayoutEffect(() => { holdBox(id, problem && !field ? box.current : null); }, [id, problem, field]);
  useEffect(() => () => holdBox(id, null), [id]);

  const tell = (next: T | null) => { if (next === told.current) return; told.current = next; setOwn(() => next); onChange?.(next); };
  // What the screen holds meanwhile: what stood there before, or nothing where the screen adds the boxes up.
  const refusedValue = (wrongCounts === 'empty' ? null : before.current) as T | null;
  const change = (next: T | null) => {
    if (next !== null) setBlank(false);
    if (!field && numberProblem(given(next), limits)) { setKept({ v: next }); tell(refusedValue); return; }
    setKept(null); told.current = next; setOwn(() => next); onChange?.(next);
  };
  const thousands = (v: T | undefined) => {
    const [whole = '', typed] = String(v ?? '').split('.');
    // Cents are filled in once the typing is over ("12.5" reads "12.50"); more decimals than allowed are left to be seen.
    const part = precision && whole !== '' && (typed?.length ?? 0) < precision ? (typed ?? '').padEnd(precision, '0') : typed;
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part === undefined ? '' : `.${part}`}`;
  };

  return (
    <>
      <Numbers<T>
        {...(rest as InputNumberProps<T>)}
        value={(blank ? null : shown) as T}
        aria-valuemin={given(min) ?? undefined} aria-valuemax={given(max) ?? undefined}
        {...(problem && left && !field ? { status: 'error' as const, 'aria-invalid': true } : {})}
        parser={(parser ?? plain) as never}
        {...{ formatter: formatter ?? (((v: T | undefined, info?: { userTyping: boolean; input: string }) => {
          if (typing.current && info) return info.input;
          if (bad !== null) return bad;
          if (words.current !== null && v !== undefined && Number(plain(words.current)) === Number(v) && numberProblem(Number(v), limits)) return words.current;
          const plainly = String(v ?? '');
          return money ? (editing ? thousands(v).replace(/,/g, '') : thousands(v)) : plainly;
        }) as never) }}
        onMouseDown={(e: React.MouseEvent<HTMLInputElement>) => { pressed.current = true; window.addEventListener('mouseup', () => { window.setTimeout(() => { pressed.current = false; }, 0); }, { once: true }); props.onMouseDown?.(e as never); }}
        changeOnBlur={bad === null && !kept}
        onChange={change}
        onInput={(text) => { words.current = text; typing.current = true; setLeft(false); setBlank(text === ''); const read = parser ? '' : plain(text); setUnfinished(UNFINISHED.test(text)); const unread = read !== '' && !Number.isFinite(Number(read)); setBad(unread ? text : null); if (unread && !field) { setKept((was) => was ?? { v: at }); tell(refusedValue); } onInput?.(text); }}
        onPaste={onPaste}
        onFocus={(e) => { box.current = e.target; typing.current = false; setEditing(true); if (!kept && bad === null) before.current = at; props.onFocus?.(e); }}
        onBlur={(e: FocusEvent<HTMLInputElement>) => {
          typing.current = false; setEditing(false); setUnfinished(false); setLeft(true); setBlank(false);
          if (!problem || field) onBlur?.(e);
        }}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
          // A letter that does something (a payment reason, "denied") does nothing while the number is wrong.
          if (problem && onKeyDown && e.key.length === 1 && /\p{L}/u.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setLeft(true); return; }
          // Enter must not send off a number while the box holds something that is none.
          if (e.key === 'Enter' && bad !== null) { e.preventDefault(); e.stopPropagation(); setUnfinished(false); setLeft(true); return; }
          // Enter ends the typing: the box shows the number as it shows it when left.
          if (e.key === 'Enter') { typing.current = false; setEditing(false); setLeft(true); }
          // The library tidies the text when Enter is pressed; a wrong number stays as typed, and the form refuses it.
          if (problem && e.key === 'Enter') { e.stopPropagation(); setLeft(true); return; }
          onKeyDown?.(e);
        }}
        onPressEnter={(e) => { if (!problem) onPressEnter?.(e); }}
        onStep={(next, info) => {
          typing.current = false; words.current = null;
          // The arrows stop at the limit. A number typed beyond it stays where it is.
          let to = Number(next); const low = given(min); const high = given(max);
          if (low !== null && to < low && (number === null || number >= low)) to = low;
          if (high !== null && to > high && (number === null || number <= high)) to = high;
          if (to !== Number(next)) change(to as T);
          if (!numberProblem(to, { min, max, precision })) onStep?.(to as T, info);
        }}
      />
      {problem && left && !field && <span className="ss-number-wrong" role="alert">{problem}</span>}
    </>
  );
}
