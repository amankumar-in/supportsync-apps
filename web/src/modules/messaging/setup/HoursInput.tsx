// Opening hours for each day of the week: a tick for an open day, and from and to. Works inside a Form.Item.
import { Button, Checkbox } from 'antd';
import dayjs from 'dayjs';
import { TimePicker } from '../../../platform/pickers';
import '../../../styles/messaging.css';
import type { OfficeHours } from '../data';
import { DAYS, type Day } from './data';

const asTime = (t: string) => dayjs(`2000-01-01T${t}`);
/** One time of the day, kept as HH:mm and shown with AM or PM. */
export const TimeOfDay = ({ value, onChange, id }: { value?: string | null; onChange?: (value: string | null) => void; id?: string }) => (
  <TimePicker id={id} use12Hours format="h:mm A" minuteStep={15} needConfirm={false} className="ss-full" value={value ? asTime(value) : null} onChange={(t) => onChange?.(t ? t.format('HH:mm') : null)} />
);
export function HoursInput({ value, onChange, disabled }: { value?: OfficeHours | null; onChange?: (hours: OfficeHours | null) => void; disabled?: boolean }) {
  const hours = value ?? {}; const usual = DAYS.map(([d]) => hours[d]).find(Boolean) ?? { from: '08:00', to: '17:00' }; const first = DAYS.find(([d]) => hours[d])?.[0]; const uneven = first && DAYS.some(([d]) => hours[d] && (hours[d]!.from !== hours[first]!.from || hours[d]!.to !== hours[first]!.to));
  const set = (day: Day, h: { from: string; to: string } | null) => { const next = { ...hours }; if (h) next[day] = h; else delete next[day]; onChange?.(Object.keys(next).length ? next : null); };
  return (
    <div className="msg-hours l-grid l-g8">
      {DAYS.map(([day, name]) => { const h = hours[day]; const wrong = h && h.to <= h.from; return (
        <div key={day} className="msg-hours-day">
          <Checkbox checked={Boolean(h)} disabled={disabled} onChange={(e) => set(day, e.target.checked ? usual : null)}>{name}</Checkbox>
          {h ? <div><TimePicker use12Hours format="h:mm A" minuteStep={15} needConfirm={false} allowClear={false} disabled={disabled} aria-label={`${name} opens`} value={asTime(h.from)} onChange={(t) => { if (t) set(day, { ...h, from: t.format('HH:mm') }); }} /><span>to</span><TimePicker use12Hours format="h:mm A" minuteStep={15} needConfirm={false} allowClear={false} disabled={disabled} aria-label={`${name} closes`} status={wrong ? 'error' : undefined} value={asTime(h.to)} onChange={(t) => { if (t) set(day, { ...h, to: t.format('HH:mm') }); }} /></div> : value && <span className="msg-quiet">Closed</span>}
          {wrong && <span className="msg-late">Closing time must be after opening time.</span>}
        </div>
      ); })}
      {uneven && !disabled && <Button type="link" size="small" onClick={() => onChange?.(Object.fromEntries(DAYS.filter(([d]) => hours[d]).map(([d]) => [d, hours[first]!])))}>Use {DAYS.find(([d]) => d === first)![1]}’s times for every open day</Button>}
    </div>
  );
}
