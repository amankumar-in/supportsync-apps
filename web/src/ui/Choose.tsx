// Choosing one of a few. Up to four answers stand on the page as buttons, up to seven are a plain list, and only a longer list gets a search box
// (docs/design-rules.md, "Choices").
import { Radio, Select } from 'antd';
import type { ReactNode } from 'react';
import { Shown, useReading } from './reading';

/** The `showSearch` of a drop-down with this many answers. */
export const searchBox = (count: number) => (count > 7 ? { optionFilterProp: 'label' as const } : false);

export interface ChooseProps<V extends string | number> { options: Array<{ value: V; label: string; /** One short line under the answer. */ note?: ReactNode; disabled?: boolean }>; value?: V | null; onChange?: (value: V) => void; id?: string; disabled?: boolean; label?: string; /** It chooses what a list shows: the quiet pills of a view's states, not the framed answers of a form. */ view?: boolean; placeholder?: string }
/** A question with one answer. Works as the child of a Form.Item. */
export function Choose<V extends string | number>({ options, value, onChange, id, disabled, label, view, placeholder = 'Select' }: ChooseProps<V>) {
  const noted = options.some((o) => o.note); const reading = useReading(); const chosen = options.find((o) => o.value === value);
  if (reading && !view && !noted && chosen) return <Shown fixed={disabled}>{chosen.label}</Shown>;
  if (options.length <= 4 || noted) return <Radio.Group id={id} aria-label={label} disabled={disabled} className={noted ? 'pg-choose is-noted' : view ? 'pg-choose ss-states' : 'pg-choose'} value={value ?? undefined} onChange={(e) => onChange?.(e.target.value as V)} options={options.map((o) => ({ value: o.value, disabled: o.disabled, label: o.note ? <><b>{o.label}</b><span>{o.note}</span></> : o.label }))} {...(noted ? {} : { optionType: 'button' as const })} />;
  return <Select id={id} aria-label={label} disabled={disabled} className="ss-full" placeholder={placeholder} value={value ?? undefined} onChange={(v) => onChange?.(v as V)} showSearch={searchBox(options.length)} options={options} />;
}
