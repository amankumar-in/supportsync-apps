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
const plain = (money: boolean) => (text: string | undefined) => {
  const bare = (text ?? '').replace(/[$%\s]/g, '');
  // An amount of money has its thousands put in while it is typed, so its commas are the box's own.
  return money || THOUSANDS.test(bare) ? bare.replace(/,/g, '') : bare;
};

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
  useEffect(() => { if (at !== told.current) { told.current = at; setKept(null); setBad(null); } }, [at]);
  const limits: Limits = { min, max, precision: precision ?? (money ? 2 : undefined), money, unit: unit ?? (typeof props.suffix === 'string' ? props.suffix : undefined) };
  const problem = props.disabled || props.readOnly ? null
    : bad !== null ? (spanish() ? `“${bad}” no es un número` : `“${bad}” is not a number`)
      : numberProblem(number, limits);
  // Outside a form the box says it itself, once the person has left it or pressed Enter; while they type, a half typed number is not wrong yet.
  const [left, setLeft] = useState(false);
  const { id, inForm: field } = useFieldProblem(problem);
  const box = useRef<Element | null>(null);
  // The person typed a comma into an amount: the box then stops putting in its own, so that "12,50" stays as typed.
  const comma = useRef(false);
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
  const thousands = (v: T | undefined, info?: { userTyping: boolean }) => {
    const [whole = '', typed] = String(v ?? '').split('.');
    // Cents are filled in once the typing is over ("12.5" reads "12.50"); more decimals than allowed are left to be seen.
    const part = precision && !info?.userTyping && whole !== '' && (typed?.length ?? 0) < precision ? (typed ?? '').padEnd(precision, '0') : typed;
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part === undefined ? '' : `.${part}`}`;
  };

  /** A comma the person typed counts only between thousands. If this one does not, the box says so and holds what was typed. */
  const misplaced = (typed: string) => {
    if (!comma.current || !typed.includes(',') || THOUSANDS.test(typed)) { comma.current = false; return false; }
    setBad(typed); if (!field) { setKept((was) => was ?? { v: at }); tell(refusedValue); }
    return true;
  };

  return (
    <>
      <Numbers<T>
        {...(rest as InputNumberProps<T>)}
        value={(blank ? null : shown) as T}
        aria-valuemin={given(min) ?? undefined} aria-valuemax={given(max) ?? undefined}
        {...(problem && left && !field ? { status: 'error' as const, 'aria-invalid': true } : {})}
        parser={(parser ?? plain(money)) as never}
        {...(formatter ? { formatter } : money ? { formatter: ((v: T | undefined, info?: { userTyping: boolean; input: string }) => (info?.userTyping && comma.current && info.input.includes(',') ? info.input : bad !== null && !info?.userTyping ? bad : thousands(v, info))) as never } : {})}
        changeOnBlur={bad === null && !kept}
        onChange={change}
        onInput={(text) => { setLeft(false); if (!text.includes(',')) comma.current = false; setBlank(text === ''); const read = parser ? '' : plain(money)(text); const unread = read !== '' && !Number.isFinite(Number(read)); setBad(unread ? text : null); if (unread && !field) { setKept((was) => was ?? { v: at }); tell(refusedValue); } onInput?.(text); }}
        onPaste={(e) => {
          // "12,50" pasted into an amount would be read as 1,250. It is not taken, and the box says why.
          const pasted = money ? e.clipboardData.getData('text').trim() : '';
          if (/\d,\d{1,2}$/.test(pasted)) { e.preventDefault(); setBad(pasted); setLeft(true); }
          onPaste?.(e);
        }}
        onFocus={(e) => { box.current = e.target; if (!kept && bad === null) before.current = at; props.onFocus?.(e); }}
        onBlur={(e: FocusEvent<HTMLInputElement>) => {
          setLeft(true); setBlank(false);
          if (misplaced(e.target.value)) return;
          if (!problem || field) onBlur?.(e);
        }}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
          // A letter that does something (a payment reason, "denied") does nothing while the number is wrong.
          if (problem && onKeyDown && e.key.length === 1 && /\p{L}/u.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setLeft(true); return; }
          if (money && e.key === ',') comma.current = true;
          // Enter must not send off the number that the box would make of "12,50".
          if (e.key === 'Enter' && misplaced((e.target as HTMLInputElement).value)) { e.preventDefault(); e.stopPropagation(); setLeft(true); return; }
          // The library tidies the text when Enter is pressed; a wrong number stays as typed, and the form refuses it.
          if (problem && e.key === 'Enter') { e.stopPropagation(); setLeft(true); return; }
          onKeyDown?.(e);
        }}
        onPressEnter={(e) => { if (!problem) onPressEnter?.(e); }}
        onStep={(next, info) => {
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
