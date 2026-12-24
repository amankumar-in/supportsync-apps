// The street of an address, with whole addresses suggested as it is typed where an address finder is connected.
// Choosing one fills street, city, state and ZIP in the finder's standard form. Precedent: Salesforce address autocomplete.
import { useQuery } from '@tanstack/react-query';
import { AutoComplete, Form, Input } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

interface Suggestion { street: string; city: string; state: string; zip: string }
const labelOf = (s: Suggestion) => `${s.street}, ${s.city}, ${[s.state, s.zip].filter(Boolean).join(' ')}`;
interface Props { id?: string; disabled?: boolean; value?: unknown; onChange?: (v: string) => void; /** The key of the street field, for example "mailing_street". */ field: string; maxLength?: number }

export function StreetInput({ id, disabled, value, onChange, field, maxLength }: Props) {
  const form = Form.useFormInstance(); const prefix = field.slice(0, -'street'.length);
  const [typed, setTyped] = useState(''); const [asked, setAsked] = useState('');
  useEffect(() => { const t = setTimeout(() => setAsked(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);
  const found = useQuery({ queryKey: ['address-suggest', asked], queryFn: () => api<{ found: Suggestion[] }>(`/api/forms/addresses?q=${encodeURIComponent(asked)}`), enabled: asked.length >= 5, staleTime: 60_000, retry: false });
  const options = (found.data?.found ?? []).map((s) => ({ value: labelOf(s), label: labelOf(s) }));
  const pick = (label: string) => {
    const s = found.data?.found.find((x) => labelOf(x) === label); if (!s) return;
    onChange?.(s.street); form?.setFieldsValue({ [`${prefix}city`]: s.city, [`${prefix}state`]: s.state || undefined, [`${prefix}zip`]: s.zip }); setTyped('');
  };
  return (
    <AutoComplete id={id} disabled={disabled} className="ss-full" options={typed.trim().length >= 5 ? options : []} value={(value as string | undefined) ?? ''} onSelect={pick} onSearch={setTyped} onChange={(v: string) => { if (!options.some((o) => o.value === v)) onChange?.(v); }}>
      <Input maxLength={maxLength ?? 255} autoComplete="off" />
    </AutoComplete>
  );
}
