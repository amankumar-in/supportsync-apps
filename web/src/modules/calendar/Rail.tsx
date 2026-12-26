// The calendar's side panel: the small month, people's calendars, my and other calendars
// (on/off, color, "display this only"), saved schedule sets and filters.
import { CaretDownOutlined, CheckSquareOutlined, DownOutlined, EyeInvisibleOutlined, EyeOutlined, FilterOutlined, LeftOutlined, MoreOutlined, PlusOutlined, RightOutlined, SettingOutlined, TeamOutlined, UserAddOutlined } from '@ant-design/icons';
import { Button, Checkbox, Collapse, Divider, Dropdown, Modal, Select, Space, Switch, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useCalContext, useSaveFilters, useSaveSettings } from './api';
import { SetDialog, SetList } from './ScheduleSets';
import { zoneName } from './time';
import { calendarColor } from './grid/appearance';
import { ColorDot, ColorSwatches, StaffSelect } from './shared';
import { cx } from './dyncss';
import { addDays, addMonths, daysFrom, dayNumber, monthName, startOfMonth, startOfWeek, today as todayIn, weekdayName, yearOf, type Day } from './time';
import type { CalendarInfo, SavedFilters } from './types';
import type { QuickKind } from './QuickCreate';

export function MiniMonth({ value, rangeFirst, rangeLast, weekStart, tz, onPick, marked }: { value: Day; rangeFirst: Day; rangeLast: Day; weekStart: number; tz: string; onPick: (day: Day) => void; marked?: Set<Day> }) {
  const [shown, setShown] = useState<Day>(startOfMonth(value));
  const [lastValue, setLastValue] = useState(value);
  if (lastValue !== value) { setLastValue(value); if (value.slice(0, 7) !== shown.slice(0, 7)) setShown(startOfMonth(value)); }
  const first = startOfWeek(shown, weekStart);
  const days = daysFrom(first, 42);
  const today = todayIn(tz);
  return (
    <div className="cal-mini" aria-label="Pick a date">
      <div className="cal-mini-head">
        <Typography.Text strong className="cal-mini-title">{monthName(shown)} {yearOf(shown)}</Typography.Text>
        <Space size={0}>
          <Button type="text" size="small" icon={<LeftOutlined />} aria-label="Previous month" onClick={() => setShown(addMonths(shown, -1))} />
          <Button type="text" size="small" icon={<RightOutlined />} aria-label="Next month" onClick={() => setShown(addMonths(shown, 1))} />
        </Space>
      </div>
      <div className="cal-mini-grid">
        {Array.from({ length: 7 }, (_, i) => <span key={i} className="cal-mini-wd" aria-hidden>{weekdayName((i + weekStart) % 7, true).slice(0, 1)}</span>)}
        {days.map((d) => (
          <button
            type="button" key={d} onClick={() => onPick(d)} aria-label={formatDate(d)} aria-current={d === today ? 'date' : undefined}
            className={cx('cal-mini-day', d.slice(0, 7) !== shown.slice(0, 7) && 'is-outside', d === today && 'is-today', d === value && 'is-selected', d >= rangeFirst && d <= rangeLast && 'in-range', marked?.has(d) && 'is-marked')}
          >{dayNumber(d)}</button>
        ))}
      </div>
    </div>
  );
}

export interface RailProps {
  date: Day;
  rangeFirst: Day;
  rangeLast: Day;
  listed: CalendarInfo[];
  visibleIds: Set<string>;
  onPick: (day: Day) => void;
}

export function Rail({ date, rangeFirst, rangeLast, listed, visibleIds, onPick }: RailProps) {
  const { boot, tz } = useCalContext();
  const { picklist } = useMeta();
  const navigate = useNavigate();
  const saveSettings = useSaveSettings();
  const saveFilters = useSaveFilters();
  const filters: SavedFilters = boot?.settings.saved_filters ?? {};
  const [colorFor, setColorFor] = useState<CalendarInfo | null>(null);
  const [setOpen, setSetOpen] = useState(false);
  const me = boot?.me;
  const colorCtx = { calendarById: new Map(listed.map((c) => [c.id, c])), calendarColors: filters.calendar_colors ?? {} };

  const mine = listed.filter((c) => c.is_mine || (c.type !== 'personal' && c.type !== 'holiday' && c.type !== 'external' && (c.level === 'edit' || c.level === 'manage') && !(filters.other_calendars ?? []).includes(c.id)));
  const others = listed.filter((c) => !mine.includes(c));
  const allIds = listed.map((c) => c.id);

  const setSelected = (ids: string[]) => void saveSettings({ selected_calendars: ids.length === allIds.length ? null : ids });
  const toggle = (id: string, on: boolean) => setSelected(on ? [...visibleIds, id] : [...visibleIds].filter((x) => x !== id));
  const only = (id: string) => setSelected([id]);
  const hide = (id: string) => {
    void saveFilters({ other_calendars: (filters.other_calendars ?? []).filter((x) => x !== id), hidden_calendars: [...((filters as { hidden_calendars?: string[] }).hidden_calendars ?? []), id] } as Partial<SavedFilters>);
  };
  const addPerson = (userId: string | null) => {
    if (!userId) return;
    const calendar = boot?.calendars.find((c) => c.type === 'personal' && c.staff_id === userId);
    if (!calendar) return;
    const hidden = ((filters as { hidden_calendars?: string[] }).hidden_calendars ?? []).filter((x) => x !== calendar.id);
    void saveFilters({ other_calendars: [...new Set([...(filters.other_calendars ?? []), calendar.id])], hidden_calendars: hidden } as Partial<SavedFilters>);
    if (!visibleIds.has(calendar.id)) setSelected([...visibleIds, calendar.id]);
  };

  const statusOptions = (picklist('appointment_status')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const typeOptions = (boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }));
  const siteOptions = (boot?.sites ?? []).map((s) => ({ value: s.id, label: s.name }));
  const filterCount = (filters.statuses?.length ?? 0) + (filters.type_ids?.length ?? 0) + (boot?.settings.site_filter.length ?? 0) + (filters.booked_only ? 1 : 0) + (filters.reminders?.length ?? 0) + (filters.open_slots ? 1 : 0);

  const calendarRow = (c: CalendarInfo) => {
    const color = calendarColor(c.id, colorCtx);
    const on = visibleIds.has(c.id);
    return (
      <div key={c.id} className="cal-rail-cal">
        <Checkbox checked={on} onChange={(e) => toggle(c.id, e.target.checked)} className={cx('cal-rail-check', 'cal-colored-check')}>
          <span className="cal-rail-cal-name">
            <ColorDot color={color} className="cal-rail-swatch" />
            <span className="cal-rail-cal-text">{c.is_mine ? `${c.name}` : c.name}</span>
          </span>
        </Checkbox>
        {c.external_error && <Tooltip title={`Could not refresh: ${c.external_error}`}><span className="cal-rail-error" aria-label="Could not refresh">!</span></Tooltip>}
        <Dropdown
          trigger={['click']}
          menu={{ items: [
            { key: 'only', label: 'Show only this', icon: <EyeOutlined />, onClick: () => only(c.id) },
            ...(!c.is_mine ? [{ key: 'hide', label: 'Hide from list', icon: <EyeInvisibleOutlined />, onClick: () => hide(c.id) }] : []),
            { key: 'color', label: 'Change color', onClick: () => setColorFor(c) },
            { type: 'divider' as const },
            { key: 'settings', label: c.level === 'manage' ? 'Settings and sharing' : 'Calendar details', icon: <SettingOutlined />, onClick: () => navigate(`/settings/calendar?tab=calendars&calendar=${c.id}`) },
          ] }}
        >
          <Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Options for ${c.name}`} className="cal-rail-more" />
        </Dropdown>
      </div>
    );
  };

  return (
    <aside className="cal-rail" aria-label="Calendar side panel">

      <MiniMonth value={date} rangeFirst={rangeFirst} rangeLast={rangeLast} weekStart={boot?.settings.week_start ?? 0} tz={tz} onPick={onPick} />

      <div className="cal-rail-people">
        <StaffSelect value={null} onChange={(v: never) => addPerson(v)} ariaLabel="Add staff calendar" placeholder="Add staff calendar" exclude={me ? [me.id] : []} className="cal-rail-people-select" />
      </div>

      <Collapse
        ghost size="small" collapsible="header" className="cal-rail-sections" defaultActiveKey={['mine', 'other']} expandIcon={({ isActive }) => <DownOutlined rotate={isActive ? 0 : -90} />}
        items={[
          ...[{
            key: 'sets', label: <span className="cal-rail-head"><TeamOutlined /> Schedule sets</span>,
            extra: <Tooltip title="New schedule set"><Button type="text" size="small" icon={<PlusOutlined />} aria-label="New schedule set" onClick={(e) => { e.stopPropagation(); setSetOpen(true); }} /></Tooltip>,
            children: <SetList date={date} />,
          }],
          {
            key: 'mine', label: <span className="cal-rail-head">My calendars</span>,
            children: <div className="cal-rail-cals">{mine.map(calendarRow)}{mine.length === 0 && <Typography.Text type="secondary">None</Typography.Text>}</div>,
          },
          {
            key: 'other', label: <span className="cal-rail-head">Other calendars</span>,
            extra: <Tooltip title="Add or create calendars"><Button type="text" size="small" icon={<UserAddOutlined />} aria-label="Add or create calendars" onClick={(e) => { e.stopPropagation(); navigate('/settings/calendar?tab=add'); }} /></Tooltip>,
            children: <div className="cal-rail-cals">{others.map(calendarRow)}{others.length === 0 && <Typography.Text type="secondary" className="cal-note">No other calendars</Typography.Text>}</div>,
          },
          {
            key: 'filters', label: <span className="cal-rail-head"><FilterOutlined /> Filters{filterCount ? ` (${filterCount})` : ''}</span>,
            children: (
              <div className="cal-rail-filters">
                <Select mode="multiple" allowClear placeholder="Any status" aria-label="Status" value={filters.statuses ?? []} onChange={(v) => void saveFilters({ statuses: v })} options={statusOptions} maxTagCount="responsive" className="ss-full" />
                <Select mode="multiple" allowClear placeholder="Any appointment type" aria-label="Appointment type" value={filters.type_ids ?? []} onChange={(v) => void saveFilters({ type_ids: v })} options={typeOptions} maxTagCount="responsive" className="ss-full" />
                {siteOptions.length > 0 && <Select mode="multiple" allowClear placeholder="Every site" aria-label="Site" value={boot?.settings.site_filter ?? []} onChange={(v) => void saveSettings({ site_filter: v })} options={siteOptions} maxTagCount="responsive" className="ss-full" />}
                <Select mode="multiple" allowClear placeholder="Any reminder status" aria-label="Reminder status" value={filters.reminders ?? []} onChange={(v) => void saveFilters({ reminders: v })} options={REMINDER_STATES} maxTagCount="responsive" className="ss-full" />
                <label className="cal-rail-switch"><Switch size="small" checked={filters.show_tasks !== false} onChange={(on) => void saveFilters({ show_tasks: on })} /> <CheckSquareOutlined /> Tasks</label>
                <label className="cal-rail-switch"><Switch size="small" checked={filters.show_expirations === true} onChange={(on) => void saveFilters({ show_expirations: on })} /> Expiration dates</label>
                <label className="cal-rail-switch"><Switch size="small" checked={filters.show_holidays !== false} onChange={(on) => void saveFilters({ show_holidays: on })} /> Holidays</label>
                <label className="cal-rail-switch"><Switch size="small" checked={boot?.settings.show_declined !== false} onChange={(on) => void saveSettings({ show_declined: on })} /> Declined entries</label>
                <label className="cal-rail-switch"><Switch size="small" checked={Boolean(filters.booked_only)} onChange={(on) => void saveFilters({ booked_only: on })} /> Appointments only</label>
                <label className="cal-rail-switch"><Switch size="small" checked={Boolean(filters.open_slots)} onChange={(on) => void saveFilters({ open_slots: on })} /> Open slots</label>
                {filterCount > 0 && <Button size="small" onClick={() => { void saveFilters({ statuses: [], type_ids: [], booked_only: false, reminders: [], open_slots: false }); void saveSettings({ site_filter: [] }); }}>Clear filters</Button>}
              </div>
            ),
          },
        ]}
      />
      <Divider className="cal-rail-divider" />
      <Typography.Text type="secondary" className="cal-rail-foot">Times in {zoneName(tz)}</Typography.Text>

      <Modal open={Boolean(colorFor)} title={colorFor ? `Color for ${colorFor.name}` : ''} footer={null} onCancel={() => setColorFor(null)} width={340} destroyOnHidden>
        {colorFor && (
          <>
            <ColorSwatches value={calendarColor(colorFor.id, colorCtx)} allowNone noneLabel="Calendar color" onChange={(color) => {
              const next = { ...(filters.calendar_colors ?? {}) };
              if (color) next[colorFor.id] = color; else delete next[colorFor.id];
              void saveFilters({ calendar_colors: next });
              setColorFor(null);
            }} />
            <Typography.Paragraph type="secondary" className="cal-note">Only you see this color.</Typography.Paragraph>
          </>
        )}
      </Modal>
      {setOpen && <SetDialog set={null} onClose={() => setSetOpen(false)} />}
    </aside>
  );
}

/** Calendars shown in the side panel, and which of them are switched on. */
export function useListedCalendars() {
  const { boot } = useCalContext();
  return useMemo(() => {
    const filters = (boot?.settings.saved_filters ?? {}) as SavedFilters & { hidden_calendars?: string[] };
    const others = new Set(filters.other_calendars ?? []);
    const hidden = new Set(filters.hidden_calendars ?? []);
    const listed = (boot?.calendars ?? []).filter((c) => {
      if (hidden.has(c.id) && !c.is_mine) return false;
      if (c.is_mine) return true;
      if (others.has(c.id)) return true;
      if (c.type === 'personal') return false;
      // Shared, room and holiday calendars appear when they were shared with the person or they can change them.
      return c.type === 'holiday' || c.level === 'edit' || c.level === 'manage' || Boolean(c.shares?.length);
    }).sort((a, b) => Number(b.is_mine) - Number(a.is_mine) || a.name.localeCompare(b.name));
    const selected = boot?.settings.selected_calendars;
    const visible = new Set(selected ? listed.filter((c) => selected.includes(c.id)).map((c) => c.id) : listed.map((c) => c.id));
    return { listed, visible };
  }, [boot]);
}

/** What came of the reminder for an appointment (see the server's reminder states). */
const REMINDER_STATES = [{ value: 'not_sent', label: 'Not reminded' }, { value: 'waiting', label: 'Waiting for an answer' }, { value: 'confirmed', label: 'Member confirmed' }, { value: 'declined', label: 'Member canceled or declined' }, { value: 'failed', label: 'Not delivered' }];
export const dayAfter = (day: Day) => addDays(day, 1);

// Create, with the other kinds of entry beside it. It stands last in the calendar's bar, the one solid button of the page.
export function CreateButton({ onCreate, onFindTime, short }: { onCreate: (kind: QuickKind | 'appointment_full') => void; onFindTime: () => void; short?: boolean }) {
  const { boot } = useCalContext();
  const { can } = useMeta();
  const navigate = useNavigate();
  return (
  <Space.Compact className="cal-create">
        <Button type="primary" icon={<PlusOutlined />} aria-label={short ? 'Create' : undefined} onClick={() => onCreate('appointment_full')} disabled={!boot?.permissions.calendar_event.create}>{short ? null : 'Create'}</Button>
        <Dropdown trigger={['click']} disabled={!boot?.permissions.calendar_event.create} menu={{ items: [
          { key: 'appointment', label: 'Appointment' }, { key: 'event', label: 'Event' }, { key: 'task', label: 'Task', disabled: !can('task.create') },
          { key: 'out_of_office', label: 'Out of office' }, { key: 'focus_time', label: 'Focus time' }, { key: 'blocked', label: 'Blocked time' },
          { type: 'divider' as const }, { key: 'find', label: 'Find a time' },
          ...(boot?.permissions.booking_page.view ? [{ key: 'booking', label: 'Booking pages' }] : []),
        ], onClick: ({ key }) => { if (key === 'find') onFindTime(); else if (key === 'booking') navigate('/calendar/booking-pages'); else onCreate(key as QuickKind); } }}>
          <Button type="primary" icon={<CaretDownOutlined />} aria-label="More entry types" />
        </Dropdown>
      </Space.Compact>
  );
}
