import { useViews } from '../../platform/Views';
import { useSearchParams } from 'react-router';
// Small building blocks used across the calendar screens.
import { Head } from '../../ui/Page';
import { ListHead, ViewSwitch } from '../../ui/ListBar';
import { CheckOutlined, CopyOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { AutoComplete, Avatar, Button, Dropdown, InputNumber, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { ViewTabs, type ViewDef } from '../../platform/Views';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { nothingFound, useChosen, type LookupPurpose } from '../../lib/lookup';
import { lookup, useBootstrap } from './api';
import { NewMemberDialog } from './NewMemberDialog';
import { cv, cx, PALETTE, toHex } from './dyncss';
import { addDays, clock, instantAt, minuteOf, zoneOptions, type Day, type TimeFormat } from './time';
import type { HoursBlock, Reminder, StaffInfo, WeekHours } from './types';

export function ColorDot({ color, className }: { color: string | null | undefined; className?: string }) {
  return <span className={cx('cal-dot', cv.color(color), className)} aria-hidden />;
}

/** A row of color swatches (the same set wherever a color is chosen). */
export function ColorSwatches({ value, onChange, allowNone, noneLabel = 'Calendar color' }: { value?: string | null; onChange?: (color: string | null) => void; allowNone?: boolean; noneLabel?: string }) {
  const current = value ? toHex(value) : null;
  return (
    <div className="cal-swatches" role="radiogroup" aria-label="Color">
      {allowNone && (
        <Tooltip title={noneLabel}><button type="button" role="radio" aria-checked={!current} aria-label={noneLabel} className={cx('cal-swatch cal-swatch-none', !current && 'is-on')} onClick={() => onChange?.(null)}>{!current && <CheckOutlined />}</button></Tooltip>
      )}
      {PALETTE.map((c) => (
        <Tooltip key={c.value} title={c.label}>
          <button type="button" role="radio" aria-checked={current === c.value} aria-label={c.label} className={cx('cal-swatch', cv.color(c.value), current === c.value && 'is-on')} onClick={() => onChange?.(c.value)}>{current === c.value && <CheckOutlined />}</button>
        </Tooltip>
      ))}
    </div>
  );
}

export function StaffAvatar({ person, size = 24 }: { person: Pick<StaffInfo, 'name' | 'image' | 'color'> | undefined; size?: number }) {
  if (!person) return <Avatar size={size} className="cal-avatar">?</Avatar>;
  return <Avatar size={size} src={person.image ?? undefined} className={cx('cal-avatar', cv.color(person.color))} alt="">{initials(person.name)}</Avatar>;
}

export function StatusTag({ status, own }: { status: string | null | undefined; own?: unknown }) {
  const { option } = useMeta();
  const { data } = useBootstrap();
  if (!status) return null;
  // The agency's own status, when the appointment has one, in place of the fixed one it stands on.
  const mine = own ? data?.agency_settings.agency_statuses?.find((s) => s.key === own) : undefined;
  if (mine) return <Tag color={mine.color && mine.color !== 'default' ? mine.color : undefined} className="cal-status-tag">{mine.label}</Tag>;
  const found = option('appointment_status', status);
  return <Tag color={found?.color && found.color !== 'default' ? found.color : undefined} className="cal-status-tag">{found?.label ?? status}</Tag>;
}

/** Pick people from the agency. */
export function StaffSelect({ value, onChange, multiple, placeholder = 'Select staff', allowClear = true, exclude, id, disabled, className, ariaLabel }: { value?: string | string[] | null; onChange?: (value: never) => void; multiple?: boolean; placeholder?: string; allowClear?: boolean; exclude?: string[]; id?: string; disabled?: boolean; className?: string; ariaLabel?: string }) {
  const { data } = useBootstrap();
  const options = (data?.staff ?? []).filter((s) => !exclude?.includes(s.id)).map((s) => ({ value: s.id, label: s.name, person: s }));
  return (
    <Select
      id={id} aria-label={ariaLabel ?? placeholder} disabled={disabled} className={className ?? 'ss-full'} mode={multiple ? 'multiple' : undefined} value={value ?? undefined} onChange={(v) => onChange?.((v ?? (multiple ? [] : null)) as never)} allowClear={allowClear} placeholder={placeholder}
      showSearch={{ optionFilterProp: 'label' }} options={options} maxTagCount="responsive"
      optionRender={(o) => <Space size={8}><StaffAvatar person={(o.data as { person: StaffInfo }).person} size={20} /><span>{o.label}</span>{(o.data as { person: StaffInfo }).person.title && <Typography.Text type="secondary">{(o.data as { person: StaffInfo }).person.title}</Typography.Text>}</Space>}
    />
  );
}

/** Type-ahead on any record type (members by name or record number, programs, sites…). */
export function RecordSelect({ canAdd, purpose, object, value, onChange, label, placeholder, filters, id, disabled, multiple, labels, onLabel, ariaLabel }: {
  ariaLabel?: string;
  /** Offers "New member" under the results, for people who may add one. */
  canAdd?: boolean;
  /** Work that must find a member outside the caseload. */
  purpose?: LookupPurpose;
  object: string; value?: string | string[] | null; onChange?: (value: never) => void; label?: string | null; placeholder?: string; filters?: Array<{ field: string; op: string; value?: unknown }>;
  id?: string; disabled?: boolean; multiple?: boolean; labels?: Record<string, string | null | undefined>; onLabel?: (id: string, name: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [known, setKnown] = useState<Record<string, string>>({});
  const { can } = useMeta();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const offer = canAdd && object === 'member' && can('member.create');
  useEffect(() => { const t = window.setTimeout(() => setTerm(search.trim()), 200); return () => window.clearTimeout(t); }, [search]);
  const { data, isFetching } = useQuery({ queryKey: ['cal', 'lookup', object, term, filters, purpose], queryFn: () => lookup(object, term, filters, purpose), staleTime: 30_000 });
  const unnamed = data ? (Array.isArray(value) ? value : value ? [value] : []).filter((v) => !data.options.some((o) => o.id === v) && !known[v] && !labels?.[v] && !(v === value && label)) : [];
  const chosen = useChosen(object, unnamed);
  const options = useMemo(() => {
    const found = (data?.options ?? []).map((o) => ({ value: o.id, label: o.name, subtitle: o.subtitle ?? null }));
    const ids = (Array.isArray(value) ? value : value ? [value] : []).filter((v) => !found.some((f) => f.value === v));
    return [...ids.map((v) => ({ value: v, label: known[v] ?? labels?.[v] ?? (v === value ? label : null) ?? chosen.get(v) ?? 'Loading…' })), ...found];
  }, [data, value, label, labels, known, chosen]);
  return (<>
    <Select
      {...(offer ? { open, onOpenChange: setOpen, popupRender: (menu: ReactNode) => <>{menu}<div className="cal-select-add"><Button type="text" block icon={<PlusOutlined />} onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); setAdding(search); }}>New member</Button></div></> } : {})}
      id={id} aria-label={ariaLabel ?? placeholder ?? label ?? 'Search'} disabled={disabled} className="ss-full" mode={multiple ? 'multiple' : undefined} value={value ?? undefined} allowClear placeholder={placeholder ?? 'Search'}
      showSearch={{ filterOption: false, onSearch: setSearch }} loading={isFetching} options={options} notFoundContent={nothingFound(data, isFetching)}
      optionRender={(o) => <span className="cal-option"><span>{o.label}</span>{(o.data as { subtitle?: string | null }).subtitle && <Typography.Text type="secondary" className="cal-option-sub">{(o.data as { subtitle?: string | null }).subtitle}</Typography.Text>}</span>}
      onChange={(v, picked) => {
        const list = (Array.isArray(picked) ? picked : picked ? [picked] : []) as Array<{ value: string; label: string }>;
        setKnown((k) => ({ ...k, ...Object.fromEntries(list.map((p) => [p.value, p.label])) }));
        for (const p of list) onLabel?.(p.value, p.label);
        onChange?.((v ?? (multiple ? [] : null)) as never);
      }}
    />
    {adding !== null && <NewMemberDialog typed={adding} onClose={() => setAdding(null)} onReady={(newId, name) => { setKnown((k) => ({ ...k, [newId]: name })); onLabel?.(newId, name); onChange?.((multiple ? [...(Array.isArray(value) ? value : []), newId] : newId) as never); setAdding(null); }} />}
  </>);
}

/** A date as 'YYYY-MM-DD'. */
export function DayPicker({ value, onChange, id, disabled, allowClear = false, className, placeholder, min, ariaLabel }: { value?: Day | null; onChange?: (day: Day | null) => void; id?: string; disabled?: boolean; allowClear?: boolean; className?: string; placeholder?: string; min?: Day; ariaLabel?: string }) {
  // The first format is how dates are shown; the others are accepted when typed ("2/11/2027", "Feb 11 2027", "2027-02-11").
  return <DatePicker id={id} aria-label={ariaLabel ?? placeholder ?? 'Date'} disabled={disabled} allowClear={allowClear} className={className} placeholder={placeholder ?? 'Date'} format={['ddd, MMM D, YYYY', 'M/D/YYYY', 'MMM D, YYYY', 'MMM D YYYY', 'MMMM D, YYYY', 'MMMM D YYYY', 'YYYY-MM-DD']} needConfirm={false} value={value ? dayjs(value) : null} minDate={min ? dayjs(min) : undefined} onChange={(d) => onChange?.(d ? d.format('YYYY-MM-DD') : null)} />;
}

const parseClock = (text: string): number | null => {
  const m = /^\s*(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?m?\.?\s*$/i.exec(text);
  if (!m) return null;
  let h = Number(m[1]); const mi = Number(m[2] ?? 0);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0); }
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
};
/** A time of day in minutes after midnight. Pick from the list or type one ("2:30p", "14:30"). */
export function TimeSelect({ value, onChange, format, step = 15, from, id, disabled, label, day, tz }: { value: number; onChange: (minutes: number) => void; format: TimeFormat; step?: number; from?: number; id?: string; disabled?: boolean; label: string; day?: Day; tz?: string }) {
  const [text, setText] = useState<string | null>(null);
  const options = useMemo(() => {
    const out: Array<{ value: string; label: ReactNode; at: number }> = [];
    for (let m = from !== undefined ? from + step : 0; m < (from !== undefined ? from + 1440 : 1440); m += step) {
      // Leave out clock times that do not exist that day (the hour skipped when daylight saving starts).
      if (day && tz) { const d = m >= 1440 ? addDays(day, 1) : day; if (minuteOf(instantAt(d, m % 1440, tz), tz) !== m % 1440) continue; }
      const span = from !== undefined ? m - from : 0;
      out.push({ value: clock(m, format), at: m, label: from !== undefined ? <span>{clock(m, format)} <Typography.Text type="secondary">({span < 60 ? `${span} min` : `${Math.round((span / 60) * 100) / 100} hr`}{m >= 1440 ? ', next day' : ''})</Typography.Text></span> : clock(m, format) });
    }
    return out;
  }, [format, step, from, day, tz]);
  // A time chosen from the list carries its day. A typed one stays on the day of the start, so that an earlier time is said to be
  // wrong and never moves to the next day unseen; only an end that is already past midnight stays there.
  const commit = (raw: string) => { const parsed = parseClock(raw); setText(null); if (parsed !== null) onChange(from !== undefined && value >= 1440 && parsed <= from ? parsed + 1440 : parsed); };
  const pick = (m: number) => { setText(null); onChange(m); };
  return <AutoComplete id={id} disabled={disabled} aria-label={label} className="cal-time-select" value={text ?? clock(value, format)} options={options} onChange={(v) => setText(v)} onSelect={(_, option) => pick((option as { at: number }).at)} onBlur={() => { if (text !== null) commit(text); }} onInputKeyDown={(e) => { if (e.key === 'Enter' && text !== null) commit(text); }} popupMatchSelectWidth={170} />;
}

export function ZoneSelect({ value, onChange, allowClear, placeholder, id }: { value?: string | null; onChange?: (zone: string | null) => void; allowClear?: boolean; placeholder?: string; id?: string }) {
  const options = useMemo(() => zoneOptions(), []);
  return <Select id={id} className="ss-full" value={value ?? undefined} onChange={(v) => onChange?.(v ?? null)} allowClear={allowClear} placeholder={placeholder ?? 'Time zone'} showSearch={{ optionFilterProp: 'label' }} options={options} />;
}

// ----- Reminders -----
const UNITS = [{ value: 1, label: 'minutes' }, { value: 60, label: 'hours' }, { value: 1440, label: 'days' }, { value: 10080, label: 'weeks' }];
const unitFor = (minutes: number) => [...UNITS].reverse().find((u) => minutes >= u.value && minutes % u.value === 0)?.value ?? 1;
export const reminderText = (r: Reminder) => { const unit = unitFor(r.minutes); const count = r.minutes / unit; const name = UNITS.find((u) => u.value === unit)!.label; return `${count} ${count === 1 ? name.slice(0, -1) : name} before · ${r.channel === 'in_app' ? 'In app' : r.channel === 'sms' ? 'Text' : 'Email'}`; };
export function RemindersEditor({ value, onChange, channels = ['in_app', 'email', 'sms'], max = 5 }: { value?: Reminder[] | null; onChange?: (value: Reminder[]) => void; channels?: Array<Reminder['channel']>; max?: number }) {
  const list = value ?? [];
  const set = (index: number, patch: Partial<Reminder>) => onChange?.(list.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const names: Record<string, string> = { in_app: 'In app', email: 'Email', sms: 'Text message', call: 'Voice call' };
  return (
    <div className="cal-reminders">
      {list.map((r, index) => {
        const unit = unitFor(r.minutes);
        return (
          <div key={index} className="cal-reminder-row">
            <Select aria-label="Channel" value={r.channel} onChange={(channel) => set(index, { channel })} options={channels.map((c) => ({ value: c, label: names[c] }))} className="cal-reminder-how" />
            <InputNumber aria-label="Time before" min={0} max={999} value={r.minutes / unit} onChange={(v) => { if (v !== null) set(index, { minutes: Math.max(0, Number(v)) * unit }); }} className="cal-reminder-count" />
            <Select aria-label="Unit" value={unit} onChange={(next) => set(index, { minutes: (r.minutes / unit) * next })} options={UNITS} className="cal-reminder-unit" />
            <span className="cal-reminder-before">before</span>
            <Button type="text" icon={<DeleteOutlined />} aria-label="Remove reminder" onClick={() => onChange?.(list.filter((_, i) => i !== index))} />
          </div>
        );
      })}
      {list.length < max && <Button type="link" icon={<PlusOutlined />} className="cal-link-button" onClick={() => onChange?.([...list, { minutes: list.length ? 60 : 10, channel: channels[0]! }])}>Add reminder</Button>}
    </div>
  );
}

// ----- Working hours by weekday -----
export const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const WEEKDAY_LABELS: Record<string, string> = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const toHhmm = (minutes: number) => `${String(Math.floor(Math.min(minutes, 1439) / 60)).padStart(2, '0')}:${String(Math.min(minutes, 1439) % 60).padStart(2, '0')}`;

/** One day's blocks of hours. Used for a weekday and for a single changed date. */
export function BlocksEditor({ blocks, onChange, format, extra }: { blocks: HoursBlock[]; onChange: (blocks: HoursBlock[]) => void; format: TimeFormat; extra?: (block: HoursBlock, change: (patch: Partial<HoursBlock>) => void) => ReactNode }) {
  const set = (index: number, patch: Partial<HoursBlock>) => onChange(blocks.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  return (
    <div className="cal-blocks">
      {blocks.map((block, index) => {
        const overlaps = blocks.some((other, i) => i !== index && toMinutes(other.start) < toMinutes(block.end) && toMinutes(block.start) < toMinutes(other.end));
        const backwards = toMinutes(block.end) <= toMinutes(block.start);
        return (
          <div key={index} className="cal-block-row">
            <TimeSelect label="From" format={format} value={toMinutes(block.start)} onChange={(m) => set(index, { start: toHhmm(m) })} />
            <span aria-hidden>–</span>
            <TimeSelect label="To" format={format} value={toMinutes(block.end)} onChange={(m) => set(index, { end: toHhmm(m % 1440 || 1439) })} />
            {extra?.(block, (patch) => set(index, patch))}
            <Button type="text" icon={<DeleteOutlined />} aria-label="Remove hours" onClick={() => onChange(blocks.filter((_, i) => i !== index))} />
            {(overlaps || backwards) && <Typography.Text type="danger" className="cal-block-problem">{backwards ? 'End must be after start.' : 'Hours overlap another block.'}</Typography.Text>}
          </div>
        );
      })}
    </div>
  );
}
export const hoursProblem = (hours: WeekHours): string | null => {
  for (const key of WEEKDAY_KEYS) {
    const blocks = hours[key] ?? [];
    for (const [i, b] of blocks.entries()) {
      if (toMinutes(b.end) <= toMinutes(b.start)) return `${WEEKDAY_LABELS[key]}: end must be after start.`;
      if (blocks.some((o, j) => j !== i && toMinutes(o.start) < toMinutes(b.end) && toMinutes(b.start) < toMinutes(o.end))) return `${WEEKDAY_LABELS[key]}: hours overlap.`;
    }
  }
  return null;
};

/** Weekly hours: several blocks a day, "copy to" other days. */
export function HoursEditor({ value, onChange, format, weekStart = 0, extra }: { value: WeekHours; onChange: (hours: WeekHours) => void; format: TimeFormat; weekStart?: number; extra?: (block: HoursBlock, change: (patch: Partial<HoursBlock>) => void) => ReactNode }) {
  const order = WEEKDAY_KEYS.map((_, i) => WEEKDAY_KEYS[(i + weekStart) % 7]!);
  return (
    <div className="cal-hours">
      {order.map((key) => {
        const blocks = value[key] ?? [];
        const last = blocks[blocks.length - 1];
        const nextStart = last ? Math.min(toMinutes(last.end) + 60, 1380) : 540;
        return (
          <div key={key} className="cal-hours-day">
            <div className="cal-hours-name">{WEEKDAY_LABELS[key]}</div>
            <div className="cal-hours-body">
              {blocks.length ? <BlocksEditor blocks={blocks} format={format} extra={extra} onChange={(next) => onChange({ ...value, [key]: next })} /> : <Typography.Text type="secondary" className="cal-hours-off">Not working</Typography.Text>}
            </div>
            <div className="cal-hours-actions">
              <Tooltip title={`Add hours on ${WEEKDAY_LABELS[key]}`}><Button type="text" icon={<PlusOutlined />} aria-label={`Add hours on ${WEEKDAY_LABELS[key]}`} onClick={() => onChange({ ...value, [key]: [...blocks, { start: toHhmm(nextStart), end: toHhmm(Math.min(nextStart + (last ? 180 : 480), 1439)) }] })} /></Tooltip>
              <Dropdown
                trigger={['click']}
                menu={{ items: [
                  { key: 'weekdays', label: 'Copy to every weekday', onClick: () => onChange({ ...value, ...Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, blocks.map((b) => ({ ...b }))])) }) },
                  { key: 'all', label: 'Copy to every day', onClick: () => onChange(Object.fromEntries(WEEKDAY_KEYS.map((d) => [d, blocks.map((b) => ({ ...b }))]))) },
                  { type: 'divider' as const },
                  ...order.filter((d) => d !== key).map((d) => ({ key: d, label: `Copy to ${WEEKDAY_LABELS[d]}`, onClick: () => onChange({ ...value, [d]: blocks.map((b) => ({ ...b })) }) })),
                ] }}
              >
                <Tooltip title={`Copy ${WEEKDAY_LABELS[key]} to other days`}><Button type="text" icon={<CopyOutlined />} aria-label={`Copy ${WEEKDAY_LABELS[key]} to other days`} /></Tooltip>
              </Dropdown>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The day sheet, the day route, the room board and the list of video and phone visits are views of the calendar: they stand under its bar and follow its day, chosen where Day, Week and Month are chosen (they were pages of their own until 2026-12-26). */
export const SIDE_VIEWS = [{ key: 'day-sheet', label: 'Day sheet' }, { key: 'route', label: 'Day route' }, { key: 'room-board', label: 'Room board' }, { key: 'visits', label: 'Video and phone visits' }] as const;
export type SideView = (typeof SIDE_VIEWS)[number]['key'];
export const isSideView = (key: string): key is SideView => SIDE_VIEWS.some((v) => v.key === key);
export const sideViewPath = (view: SideView, date?: string | null) => `/calendar/${view}${date ? `/${date}` : ''}`;
/** Who waits for a time is one page: the waitlist and the recall list are its views (two pages until 2026-12-26). */
export const TO_SCHEDULE: ViewDef[] = [{ key: 'waitlist', label: 'Waitlist', may: 'waitlist_entry.view' }, { key: 'recalls', label: 'Recall list', may: 'recall.view' }];

/** A list of the calendar's area (to schedule, booking pages): the head of a list (ui/ListBar.tsx), the view as the title, with
 *  search and Filter beside it and the one button in the top bar. */
export function CalList({ title, views, actions, tools, children }: { title: string; views?: ViewDef[]; actions?: ReactNode; tools?: ReactNode; children: ReactNode }) {
  return (
    <div className="ss-page ss-list ls-led">
      <ListHead title={title} actions={actions} view={views ? <ListViews views={views} /> : <ViewSwitch views={[{ key: 'all', name: title }]} value="all" />}>{tools}</ListHead>
      {children}
    </div>
  );
}
function ListViews({ views }: { views: ViewDef[] }) {
  const { mine, view } = useViews(views); const [, setParams] = useSearchParams();
  return <ViewSwitch label="List" views={mine.map((v) => ({ key: v.key, name: v.label }))} value={view ?? ''} onChange={(key) => setParams(key === mine[0]?.key ? {} : { view: key })} />;
}

/** The frame of the calendar's side screens (day sheet, settings, waitlist…). */
/** A calendar side page. The area's tabs (Calendar, Day sheet, Waitlist…) sit above it, so it has no back link of its own. */
export function CalPage({ title, subtitle, extra, children, wide, view, views }: { title: string; subtitle?: ReactNode; extra?: ReactNode; children: ReactNode; wide?: boolean; /** This list is a view of the calendar and stands under the calendar's own bar: no head of its own, its filters and buttons in one line above it. */ view?: SideView; /** The views of this page, when it holds more than one list. */ views?: ViewDef[] }) {
  if (view) return (
    <div className="cal-side">
      <h2 className="cal-side-title">{title}{subtitle ? <>, {subtitle}</> : null}</h2>
      {extra && <div className="ss-list-toolbar l-wrap cal-side-tools cal-no-print">{extra}</div>}
      {children}
    </div>
  );
  return (
    <div className={cx('ss-page cal-subpage', wide && 'cal-subpage-wide')}>
      <Head title={title} about={subtitle} actions={extra} />
      {views && <ViewTabs views={views} />}
      {children}
    </div>
  );
}
