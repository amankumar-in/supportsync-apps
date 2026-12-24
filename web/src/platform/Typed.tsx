// Numbers that people know in a certain shape take it while they are typed: a phone number, an ID, a ZIP code. Pasted with or without dashes, they read the same.
// Only typing at the end of the box is shaped, so that correcting a digit in the middle never moves the cursor. The server keeps the plain value.
import { Input, type InputProps } from 'antd';
import { useState } from 'react';
import { formatPhone } from '../lib/format';

const digits = (v: string) => v.replace(/\D/g, ''); const cut = (d: string, at: number[], by = '-') => at.reduce<{ out: string[]; from: number }>((s, to) => (d.length > s.from ? { out: [...s.out, d.slice(s.from, to)], from: to } : s), { out: [], from: 0 }).out.join(by);
const letters = (v: string) => v.toUpperCase().replace(/[\s-]/g, '');
const SHAPES: Record<string, (v: string) => string> = {
  phone: (v) => { if (/[a-z]/i.test(v) || /^\s*\+(?!1)/.test(v)) return v; const d = digits(v).replace(/^1(?=\d)/, ''); if (d.length > 10) return v; return d.length < 4 ? d : d.length < 7 ? `(${d.slice(0, 3)}) ${d.slice(3)}` : `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`; },
  ssn: (v) => cut(digits(v).slice(0, 9), [3, 5, 9]), ein: (v) => cut(digits(v).slice(0, 9), [2, 9]), zip: (v) => cut(digits(v).slice(0, 9), [5, 9]), npi: (v) => digits(v).slice(0, 10),
  cin: letters, hcpcs: letters, state: (v) => letters(v).slice(0, 2), mbi: (v) => cut(letters(v).slice(0, 11), [4, 7, 11]), icd10: (v) => { const t = letters(v).replace('.', ''); return t.length > 3 ? `${t.slice(0, 3)}.${t.slice(3)}` : t; },
};
export const hasShape = (kind: string | undefined): kind is string => Boolean(kind && kind in SHAPES);
export const shaped = (kind: string, value: string) => SHAPES[kind]!(value);

export function Typed({ kind, value, onChange, ...rest }: Omit<InputProps, 'value' | 'onChange'> & { kind: string; value?: string | null; onChange?: (value: string) => void }) {
  const [typing, setTyping] = useState(false); const text = value ?? '';
  // A stored value reads as people write it. It is not a change.
  const shown = typing || !text ? text : kind === 'phone' && /^\+1\d{10}$/.test(text) ? formatPhone(text) : shaped(kind, text);
  return <Input {...rest} autoComplete="off" value={shown}
    onChange={(e) => { const box = e.target; const next = box.value; const atEnd = box.selectionStart === next.length; const longer = next.length > shown.length; setTyping(true); onChange?.(atEnd && longer ? shaped(kind, next) : next); }}
    onBlur={(e) => { if (typing) { setTyping(false); const last = shaped(kind, text); if (last !== text) onChange?.(last); } rest.onBlur?.(e); }} />;
}
