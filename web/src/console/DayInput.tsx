import { DatePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { DATE_FORMATS, typedDate } from '../lib/dates-input';

/** A date without a time, kept as YYYY-MM-DD. For screens outside an agency, where there is no agency time zone. A typed date counts as soon as the field is left. */
export function DayInput({ value, onChange, id, disabled, 'aria-label': label }: { value?: string | null; onChange?: (value: string | null) => void; id?: string; disabled?: boolean; 'aria-label'?: string }) {
  const pick = (d: Dayjs | null) => onChange?.(d ? d.format('YYYY-MM-DD') : null);
  return <DatePicker id={id} className="ss-full" disabled={disabled} aria-label={label} format={DATE_FORMATS} placeholder="MM/DD/YYYY" value={value ? dayjs(value) : null} onBlur={(e) => { const d = typedDate(e.target, DATE_FORMATS); if (d && d.format('YYYY-MM-DD') !== value) pick(d); }} onChange={pick} />;
}
