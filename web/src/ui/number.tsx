// The one number box of the app. A number that its field does not allow stays as it was typed, is marked with the allowed range and
// is not saved (precedent: the GOV.UK and Epic flowsheet way of validating a measurement). The library's own box would move it to the
// nearest allowed number, or round it, without a word, and the chart would then hold a measurement nobody took. So the library is
// never told the limits: this file checks them.
// The library's box is handed in by ui/antd.tsx: an import of 'antd' here would give our own box back (vite.config.ts, `oneForm`).
import type { InputNumber as LibraryBox, InputNumberProps } from 'antd';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useState, type KeyboardEvent, type FocusEvent, type Ref } from 'react';
import { holdNumber } from '../lib/wrong-numbers';

/** The field of a form around a number box: it refuses the save with what the box says (ui/antd.tsx). */
export const NumberField = createContext<((id: string, problem: string | null | undefined) => void) | null>(null);

type Bound = string | number | null | undefined;
interface Limits { min?: Bound; max?: Bound; precision?: number; unit?: string; money?: boolean }
const spanish = () => document.documentElement.lang === 'es';
const given = (v: Bound): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const places = (n: number) => String(Number(n.toFixed(10))).split('.')[1]?.length ?? 0;

/** "Between 90 and 115 °F". */
function range({ min, max, unit, money }: Limits): string {
  const low = given(min); const high = given(max); const es = spanish();
  const n = (v: number) => (money ? `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US')}` : v.toLocaleString('en-US'));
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

/** What was typed, without what may stand around a number. A comma counts only between thousands: "96,8" is not 968. */
const plain = (money: boolean) => (text: string | undefined) => {
  const bare = (text ?? '').replace(/[$%\s]/g, '');
  // An amount of money has its thousands put in while it is typed, so its commas are the box's own.
  return money || /^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(bare) ? bare.replace(/,/g, '') : bare;
};

type Props<T extends string | number> = InputNumberProps<T> & { ref?: Ref<HTMLInputElement>; 'data-unit'?: string };

export function CheckedNumber<T extends string | number = string | number>({ box: Numbers, ...props }: Props<T> & { box: typeof LibraryBox }) {
  const { min, max, precision, value, defaultValue, onChange, onBlur, onKeyDown, onPressEnter, onStep, onInput, onPaste, formatter, parser, 'data-unit': unit, ...rest } = props;
  const id = useId(); const field = useContext(NumberField);
  const money = props.prefix === '$';
  const [own, setOwn] = useState<T | null>(defaultValue ?? null);
  const at = ('value' in props ? value : own) ?? null;
  const number = given(at);
  // What is typed when it is no number at all, such as "1o1".
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => { setBad(null); }, [at]);
  const problem = props.disabled || props.readOnly ? null
    : bad !== null ? (spanish() ? `“${bad}” no es un número` : `“${bad}” is not a number`)
      : numberProblem(number, { min, max, precision: precision ?? (money ? 2 : undefined), money, unit: unit ?? (typeof props.suffix === 'string' ? props.suffix : undefined) });
  // Outside a form the box says it itself, once the person has left it or pressed Enter; while they type, a half typed number is not wrong yet.
  const [left, setLeft] = useState(false);

  // Told only when it changes: telling on every drawing would draw the field again, without end.
  const said = problem ? `${props['aria-label'] ? `${props['aria-label']}: ` : ''}${problem}.` : null;
  useLayoutEffect(() => { field?.(id, problem); }, [field, id, problem]);
  useLayoutEffect(() => { holdNumber(id, said ? { value: number, said } : null); }, [id, number, said]);
  useEffect(() => () => { field?.(id, undefined); holdNumber(id, null); }, [field, id]);

  const change = (next: T | null) => { setOwn(() => next); onChange?.(next); };
  const thousands = (v: T | undefined, info?: { userTyping: boolean }) => {
    const [whole = '', typed] = String(v ?? '').split('.');
    // Cents are filled in once the typing is over ("12.5" reads "12.50"); more decimals than allowed are left to be seen.
    const part = precision && !info?.userTyping && whole !== '' && (typed?.length ?? 0) < precision ? (typed ?? '').padEnd(precision, '0') : typed;
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part === undefined ? '' : `.${part}`}`;
  };

  return (
    <>
      <Numbers<T>
        {...(rest as InputNumberProps<T>)}
        value={at as T}
        aria-valuemin={given(min) ?? undefined} aria-valuemax={given(max) ?? undefined}
        {...(problem && left && !field ? { status: 'error' as const, 'aria-invalid': true } : {})}
        parser={(parser ?? plain(money)) as never}
        {...(formatter ? { formatter } : money ? { formatter: thousands as never } : {})}
        changeOnBlur={bad === null}
        onChange={change}
        onInput={(text) => { const read = parser ? '' : plain(money)(text); setBad(read !== '' && !Number.isFinite(Number(read)) ? text : null); onInput?.(text); }}
        onPaste={(e) => {
          // "12,50" pasted into an amount would be read as 1,250. It is not taken, and the box says why.
          const pasted = money ? e.clipboardData.getData('text').trim() : '';
          if (/\d,\d{1,2}$/.test(pasted)) { e.preventDefault(); setBad(pasted); setLeft(true); }
          onPaste?.(e);
        }}
        onFocus={(e) => { setLeft(false); props.onFocus?.(e); }}
        onBlur={(e: FocusEvent<HTMLInputElement>) => { setLeft(true); if (!problem || field) onBlur?.(e); }}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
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
