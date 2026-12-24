// An address kept as one text, asked for in its parts (api/src/platform/addresses.ts): street, unit when there is one, and "City, ST 12345" on the last line.
import { Input } from 'antd';
import { useState } from 'react';
import { PicklistInput } from './FieldInput';

interface Parts { street: string; unit: string; city: string; state: string; zip: string }
const NONE: Parts = { street: '', unit: '', city: '', state: '', zip: '' };
const partsOf = (text: string | null | undefined): Parts => {
  const lines = (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean); if (!lines.length) return NONE;
  const end = /^(.*), ([A-Za-z]{0,2}) (\S*)$/.exec(lines.at(-1)!); return end ? { street: lines[0] === lines.at(-1) ? '' : lines[0]!, unit: lines.length > 2 ? lines[1]! : '', city: end[1]!, state: end[2]!, zip: end[3]! } : { ...NONE, street: lines[0]!, unit: lines[1] ?? '' };
};
/** What is typed goes along as it is, so that the server names what is missing. */
const textOf = (p: Parts) => (Object.values(p).every((x) => !x.trim()) ? null : [p.street.trim(), p.unit.trim(), `${p.city.trim()}, ${p.state} ${p.zip.trim()}`].filter(Boolean).join('\n'));

export function AddressInput({ value, onChange, id, disabled }: { value?: string | null; onChange?: (value: string | null) => void; id?: string; disabled?: boolean }) {
  const [typed, setTyped] = useState<{ parts: Parts; text: string | null } | null>(null);
  // A form that was filled again, or emptied, counts before what was typed.
  const parts = typed && typed.text === (value ?? null) ? typed.parts : partsOf(value); const put = (patch: Partial<Parts>) => { const next = { ...parts, ...patch }; const text = textOf(next); setTyped({ parts: next, text }); onChange?.(text); };
  return (
    <div className="ss-address" role="group" aria-label="Address">
      <Input id={id} disabled={disabled} placeholder="Street" aria-label="Street" maxLength={120} value={parts.street} onChange={(e) => put({ street: e.target.value })} />
      <Input disabled={disabled} placeholder="Unit" aria-label="Unit" maxLength={60} value={parts.unit} onChange={(e) => put({ unit: e.target.value })} />
      <div><Input disabled={disabled} placeholder="City" aria-label="City" maxLength={80} value={parts.city} onChange={(e) => put({ city: e.target.value })} />
        <PicklistInput disabled={disabled} placeholder="State" picklist="us_state" value={parts.state || undefined} onChange={(v) => put({ state: String(v ?? '') })} />
        <Input disabled={disabled} placeholder="ZIP code" aria-label="ZIP code" inputMode="numeric" maxLength={10} value={parts.zip} onChange={(e) => put({ zip: e.target.value })} /></div>
    </div>
  );
}
