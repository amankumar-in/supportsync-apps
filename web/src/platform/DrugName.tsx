// The name of a medication or an allergy, typed freely with the known names offered. A misspelled name is offered its likely spelling, and
// a name the drug families do not know is said so, so that no name passes in silence. Precedent: the coded allergy and medication search of
// Epic and PointClickCare, which also takes free text and marks it as not checked.
import { AutoComplete, Button } from 'antd';
import { useMemo, useState, type ComponentProps } from 'react';
import { didYouMean, drugNames, knownDrug } from '../lib/drug-families';

type Props = Omit<ComponentProps<typeof AutoComplete>, 'value' | 'onChange'> & { kind: 'drug' | 'allergy'; value?: string; onChange?: (value: string) => void };

export function DrugName({ kind, value, onChange, ...rest }: Props) {
  const all = useMemo(() => drugNames(kind === 'allergy'), [kind]); const [open, setOpen] = useState(false);
  const typed = (value ?? '').trim().toLowerCase();
  const options = typed.length < 2 ? [] : all.filter((n) => n.toLowerCase().startsWith(typed) && n.toLowerCase() !== typed).slice(0, 8).map((n) => ({ value: n }));
  const spelled = typed.length >= 5 && !options.length ? didYouMean(value!.trim()) : null;
  const unknown = typed.length >= 3 && !options.length && !spelled && !open && !knownDrug(value!);
  return <>
    <AutoComplete {...rest} className="ss-full" maxLength={200} value={value} options={options} onChange={(v) => onChange?.(String(v ?? ''))} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} />
    {spelled ? <div className="ss-field-note" role="status">Did you mean <Button type="link" size="small" className="ss-did-you-mean" onClick={() => onChange?.(spelled)}>{spelled}</Button>?</div> : null}
    {unknown ? <div className="ss-field-note" role="status">Not in the drug list. Compare by hand.</div> : null}
  </>;
}
