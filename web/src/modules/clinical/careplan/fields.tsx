// The parts that writing a goal and changing a suggested one share: the day of a line, how far off a goal is due, and the sign that takes a line away.
import { Button, Popover, Radio } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { DateInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { useToday } from '../api';

export const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => <Button type="text" size="small" className="cpw-x" icon={<Icon name="close" />} aria-label={label} onClick={onClick} />;

/** A day said short: the year only when it is not the one that runs or the next. */
export function useShortDay(): (value?: string | null) => string {
  const next = Number(useToday().slice(0, 4)) + 1;
  return (value) => (value ? formatDate(value).replace(Number(String(value).slice(0, 4)) <= next ? /, \d{4}$/ : /$^/, '') : '');
}

/** A day of a step or an action: said short where it stands, and changed there. */
export function Day({ label, value, on, save }: { label: string; value: string | null | undefined; on: boolean; save: (v: string | null) => void }) {
  const [open, setOpen] = useState(false); const short = useShortDay(); const words = short(value) || 'No date';
  if (!on) return <span className="cpw-day"><Icon name="calendar" />{words}</span>;
  return <Popover trigger="click" open={open} onOpenChange={setOpen} title={label} content={<DateInput open value={value ?? undefined} onChange={(v) => { save((v as string | null) ?? null); setOpen(false); }} />}>
    <button type="button" className="cpw-day" aria-label={`${label}: ${value ? formatDate(value) : 'No date'}`}><Icon name="calendar" />{words}</button>
  </Popover>;
}

const SPANS = [[1, '1 month'], [3, '3 months'], [6, '6 months']] as const;
/** By when: three spans from today and any other day. */
/** A date within the coming year says its month and day alone, so that it stands on one line in its box. */
const near = (value: string, today: string) => (value >= today && dayjs(value).diff(today, 'month') < 12 ? formatDate(value).replace(/, \d{4}$/, '') : formatDate(value));
export function Spans({ value: given, disabled, onChange }: { value: string | null | undefined; disabled?: boolean; onChange: (day: string | null) => void }) {
  const today = useToday(); const value = given ? String(given).slice(0, 10) : null; const [other, setOther] = useState(false);
  const day = (months: number): string => dayjs(today).add(months, 'month').format('YYYY-MM-DD');
  // A date the app or a person set counts as the span it lies within a few days of.
  const picked = SPANS.find(([m]) => value && Math.abs(dayjs(value).diff(day(m), 'day')) === 0)?.[0] ?? (value ? 0 : undefined);
  return <>
    <Radio.Group aria-label="Due date" className="cpw-spans" disabled={disabled} value={other ? 0 : picked} onChange={(e) => { const m = Number(e.target.value); setOther(m === 0); if (m) onChange(day(m)); }}>
      {SPANS.map(([m, w]) => <Radio key={m} value={m}>{w}</Radio>)}
      <Radio value={0} onClick={() => { if (!disabled) setOther(true); }}>{picked === 0 && !other ? near(value!, today) : 'Another date'}</Radio>
    </Radio.Group>
    {other && <DateInput value={value ?? undefined} onChange={(v) => { onChange((v as string | null) ?? null); setOther(false); }} />}
  </>;
}
