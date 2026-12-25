// The calendar. Views: Day, Week, Work week, Custom, Month, Year, Schedule, By staff and By room.
// The address holds the view and date (/calendar/week/2027-03-15) and never any member data.
// Everything the person chooses (view, calendars, colors, filters, zoom) is saved to their settings.
import { Stopped } from '../../platform/Stopped';
import { AppstoreOutlined, DeleteOutlined, DisconnectOutlined, FieldTimeOutlined, LeftOutlined, PrinterOutlined, QuestionCircleOutlined, ReloadOutlined, RightOutlined, SettingOutlined, TeamOutlined, ZoomInOutlined, ZoomOutOutlined, BgColorsOutlined, ScheduleOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MenuProps } from 'antd';
import { Alert, App, Button, Calendar as AntCalendar, Drawer, Dropdown, Empty, Grid, Input, List, Modal, Popover, Segmented, Select, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ActsSlot, NameSlot } from '../../ui/Frame';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useVisitStatus } from '../../lib/visit-status';
import { Icon } from '../../ui/Icon';
import { StartImport } from '../imports/StartImport';
import { isLocked, useCalActions } from './actions';
import { ServiceTypeDialog } from './ServiceTypeDialog';
import { hasFilters, runCalendarSearch, SearchFilterBar, SearchResults, type SearchFilters } from './CalendarSearch';
import { act } from '../cards/data';
import { SetSwitcher } from './ScheduleSets';
import { FindOpenTime } from './FindOpenTime';
import { BOOT_KEY, cal, errorText, fetchEvent, useBootstrap, useCalContext, useEvents, useRefreshCalendar, useSaveFilters, useSaveSettings, type EventsParams } from './api';
import { cv, cx } from './dyncss';
import { eventTitle, type LookContext } from './grid/appearance';
import { useEventActions, useReschedule } from './frontdesk/common';
import { MonthView } from './grid/MonthView';
import { ScheduleView } from './grid/ScheduleView';
import { TimeGrid, type ColumnMode, type CreateRequest, type GridColumn, type QuickAnchor } from './grid/TimeGrid';
import { YearView } from './grid/YearView';
import { CalHost, useCalHost } from './host';
import { QuickCreate, type QuickDraft, type QuickKind } from './QuickCreate';
import { MiniMonth, Rail, useListedCalendars } from './Rail';
import { ColorDot, StaffAvatar } from './shared';
import { zoneName } from './time';
import { addDays, dayName, dayOf, diffDays, instantAt, isDay, isView, longDate, minuteOf, monthName, parseTypedDate, rangeTitle, shortDate, stepDate, today as todayIn, viewRange, VIEW_LABELS, whenText } from './time';
import { usePrintRecord } from './print';
import { SignInBanner } from './OutsideCalendars';
import type { CalEvent, Holiday, ViewKey } from './types';
import { DataTable } from '../../platform/DataTable';

const ZOOMS = [28, 36, 48, 64, 88, 120];
const VIEW_KEYS: Array<{ view: ViewKey; key: string }> = [
  { view: 'day', key: 'D' }, { view: 'week', key: 'W' }, { view: 'work_week', key: '' }, { view: 'month', key: 'M' }, { view: 'year', key: 'Y' },
  { view: 'schedule', key: 'A' }, { view: 'custom', key: 'X' }, { view: 'staff', key: '' }, { view: 'rooms', key: '' },
];

/** Short headings for a phone: "Dec 22", "Dec 20 – 22", "Dec 2026". */
function phoneTitle(view: ViewKey, range: { days: string[]; first: string; last: string }, date: string): string {
  const md = (d: string) => `${monthName(d, true)} ${Number(d.slice(8, 10))}`;
  if (view === 'month' || view === 'schedule') return `${monthName(date, true)} ${date.slice(0, 4)}`;
  if (view === 'year') return date.slice(0, 4);
  const a = range.days[0] ?? range.first; const b = range.days[range.days.length - 1] ?? range.last;
  return a === b ? `${new Date(`${a}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}, ${md(a)}` : a.slice(0, 7) === b.slice(0, 7) ? `${md(a)} – ${Number(b.slice(8, 10))}` : `${md(a)} – ${md(b)}`;
}

export function CalendarPage() {
  return <CalHost><CalendarScreen /></CalHost>;
}

function CalendarScreen() {
  const { data: boot, isPending, isError, error, refetch } = useBootstrap();
  if (isPending) return <div className="cal-page cal-page-loading"><Skeleton active paragraph={{ rows: 12 }} /></div>;
  if (isError || !boot) return <div className="ss-page"><Stopped error={error} onRetry={() => void refetch()} /></div>;
  return <Calendar />;
}

function Calendar() {
  const params = useParams();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const screens = Grid.useBreakpoint();
  const phone = !screens.md;
  // The top bar of the frame holds the page's one button; on a narrow phone it also names the month.
  const nameBar = useContext(NameSlot);
  const actsBar = useContext(ActsSlot).el;
  const { boot, tz, format, typeById, staffById, calendarById, resourceById } = useCalContext();
  const settings = boot!.settings;
  const filters = settings.saved_filters ?? {};
  const { can } = useMeta();
  const host = useCalHost();
  const actions = useCalActions();
  const refresh = useRefreshCalendar();
  const saveSettings = useSaveSettings();
  const saveFilters = useSaveFilters();
  const client = useQueryClient();
  const { message } = App.useApp();
  const { listed, visible } = useListedCalendars();

  // ----- View and date from the address -----
  const today = todayIn(tz);
  const view: ViewKey = isView(params.view) ? params.view : phone && settings.default_view === 'week' ? 'day' : settings.default_view;
  const date = isDay(params.date) ? params.date : today;
  usePrintRecord('calendar', date);
  const go = useCallback((nextView: ViewKey, nextDate: string, replace = false) => navigate(`/calendar/${nextView}/${nextDate}${search.toString() ? `?${search}` : ''}`, { replace }), [navigate, search]);
  // Links in notifications and tasks name a day and an entry (?date=…&event=…): go to the day, open the entry, and leave a clean address.
  const linkedDay = search.get('date'); const linkedEvent = search.get('event');
  const { showEvent } = host;
  useEffect(() => {
    if (linkedDay || linkedEvent) {
      const rest = new URLSearchParams(search); rest.delete('date'); rest.delete('event');
      navigate(`/calendar/${view}/${isDay(linkedDay ?? undefined) ? linkedDay : date}${rest.toString() ? `?${rest}` : ''}`, { replace: true });
      if (linkedEvent) fetchEvent(linkedEvent).then((r) => showEvent(r.event)).catch(() => void message.warning('This appointment was deleted or is not shared with you.'));
      return;
    }
    if (!isView(params.view) || !isDay(params.date)) go(view, date, true);
  }, [params.view, params.date, view, date, go, linkedDay, linkedEvent, search, navigate, showEvent, message]);
  // On a phone, Week and Custom show three days (as Google Calendar does); seven columns do not fit.
  const shown: ViewKey = phone && ['week', 'work_week', 'custom'].includes(view) ? 'custom' : view;
  const viewSettings = useMemo(() => (phone && shown === 'custom' ? { ...settings, custom_view: { unit: 'days' as const, count: 3 } } : settings), [phone, shown, settings]);
  const range = useMemo(() => viewRange(shown, date, viewSettings), [shown, date, viewSettings]);
  // A day in columns has more buttons beside its date: the short form of the date fits there.
  const title = phone ? phoneTitle(shown, range, date) : shown === 'staff' || shown === 'rooms' ? `${phoneTitle(shown, range, date)}, ${date.slice(0, 4)}` : rangeTitle(shown, range, date, false);
  /** A view the person picks is the one the calendar opens with next time, on any device. A phone changes nothing: its week is three days. */
  const pickView = (next: ViewKey) => { go(next, date); if (!phone && next !== settings.default_view) void saveSettings({ default_view: next }); };
  const step = (dir: 1 | -1) => go(view, stepDate(shown, date, dir, viewSettings));

  const [railDrawer, setRailDrawer] = useState(false);
  const zoom = filters.zoom ?? 3;
  const hourHeight = ZOOMS[Math.min(Math.max(zoom, 0), ZOOMS.length - 1)]!;
  const rowsPerHour = settings.density === 15 ? 4 : settings.density === 60 ? 1 : 2;

  // ----- Columns for the time grid -----
  const staffColumns = useMemo(() => {
    const chosen = (filters.staff_columns ?? []).filter((id) => staffById.has(id));
    if (chosen.length) return chosen;
    const fromCalendars = listed.filter((c) => c.type === 'personal' && visible.has(c.id) && c.staff_id).map((c) => c.staff_id!);
    return fromCalendars.length > 1 ? fromCalendars : (boot!.staff ?? []).slice(0, 8).map((s) => s.id);
  }, [filters.staff_columns, staffById, listed, visible, boot]);
  const roomColumns = useMemo(() => {
    const chosen = (filters.room_columns ?? []).filter((id) => resourceById.has(id));
    return chosen.length ? chosen : (boot!.resources ?? []).map((r) => r.id);
  }, [filters.room_columns, resourceById, boot]);

  // Day view with two or more calendars switched on shows them side by side, one column each (up to eight, and not on
  // a phone), so two people's days can be compared and an entry dragged from one to the other.
  const sideBySide = useMemo(() => {
    if (view !== 'day' || phone || settings.side_by_side_day === false) return [];
    const on = listed.filter((c) => visible.has(c.id) && c.type !== 'holiday');
    return on.length >= 2 && on.length <= 8 ? on : [];
  }, [view, phone, settings.side_by_side_day, listed, visible]);
  const mode: ColumnMode = view === 'staff' ? 'staff' : view === 'rooms' ? 'rooms' : sideBySide.length ? 'calendars' : 'days';
  const columns: GridColumn[] = useMemo(() => {
    if (mode === 'staff') return staffColumns.map((id) => { const s = staffById.get(id)!; return { key: `s-${id}`, day: date, title: s.name, sub: s.title ?? s.credentials ?? undefined, staffId: id, person: s }; });
    if (mode === 'rooms') return roomColumns.map((id) => { const r = resourceById.get(id)!; return { key: `r-${id}`, day: date, title: r.name, sub: [r.type, r.capacity ? `${r.capacity} ${r.capacity === 1 ? 'person' : 'people'}` : null].filter(Boolean).join(' · ') || undefined, roomId: id, resource: r }; });
    if (mode === 'calendars') return sideBySide.map((c) => ({ key: `c-${c.id}`, day: date, title: c.name, sub: c.type === 'personal' ? (c.is_mine ? 'Mine' : undefined) : c.type === 'team' ? 'Shared' : c.type === 'external' ? 'Read only' : undefined, calendarId: c.id, calendar: c, readOnly: !['edit', 'manage'].includes(c.level) }));
    return range.days.map((d) => ({ key: d, day: d, title: d }));
  }, [mode, staffColumns, roomColumns, staffById, resourceById, date, range.days, sideBySide]);

  // ----- Data -----
  const canSchedule = boot!.permissions.calendar_event.create;
  const visibleIds = useMemo(() => [...visible], [visible]);
  const showTasks = filters.show_tasks !== false; const showExpirations = filters.show_expirations === true;
  const showHolidays = filters.show_holidays !== false;
  const baseParams: Omit<EventsParams, 'from' | 'to'> = useMemo(() => ({
    calendar_ids: mode === 'days' || mode === 'calendars' ? visibleIds : undefined,
    staff_ids: mode === 'staff' ? staffColumns : undefined,
    resource_ids: mode === 'rooms' ? roomColumns : undefined,
    site_ids: settings.site_filter.length ? settings.site_filter : undefined,
    include: [...(showHolidays ? ['holidays'] : []), ...(showTasks && mode === 'days' ? ['tasks'] : []), ...(showExpirations && mode === 'days' ? ['expirations'] : []), ...(view !== 'month' && view !== 'year' && view !== 'schedule' ? ['working_hours'] : []), ...(filters.reminders?.length ? ['reminders'] : [])],
    hide_declined: settings.show_declined === false,
  }), [mode, visibleIds, staffColumns, roomColumns, settings.site_filter, showHolidays, showTasks, showExpirations, view, settings.show_declined, filters.reminders]);
  const calendarsView = mode === 'days' || mode === 'calendars';
  const hoursPeople = useMemo(() => (mode === 'staff' ? staffColumns : mode === 'calendars' ? [...new Set(sideBySide.filter((c) => c.type === 'personal' && c.staff_id).map((c) => c.staff_id!))] : [boot!.me.id]), [mode, staffColumns, sideBySide, boot]);
  const eventsParams: EventsParams | null = view === 'schedule' || (calendarsView && visibleIds.length === 0) ? null : {
    ...baseParams,
    staff_ids: mode === 'staff' ? staffColumns : baseParams.include?.includes('working_hours') ? hoursPeople : undefined,
    from: instantAt(range.first, 0, tz).toISOString(), to: instantAt(addDays(range.last, 1), 0, tz).toISOString(),
  };
  // In Day and Week views staff_ids is only sent for working hours: the server then narrows events to
  // those people, so for calendar views the narrowing is turned off by sending the calendars too.
  const events = useEvents(eventsParams && calendarsView ? { ...eventsParams, staff_ids: undefined, include: eventsParams.include?.filter((i) => i !== 'working_hours') } : eventsParams);
  const hours = useQuery({
    queryKey: ['cal', 'events', 'hours', hoursPeople, range.first, range.last, tz],
    queryFn: ({ signal }) => cal<{ working_hours?: Record<string, Array<{ start: string; end: string }> | null> }>(`/api/calendar/events?from=${encodeURIComponent(instantAt(range.first, 0, tz).toISOString())}&to=${encodeURIComponent(instantAt(addDays(range.last, 1), 0, tz).toISOString())}&staff_ids=${hoursPeople.join(',')}&include=working_hours&kinds=none`, { signal }),
    enabled: calendarsView && hoursPeople.length > 0 && view !== 'month' && view !== 'year' && view !== 'schedule',
    staleTime: 300_000,
  });

  const filterEvents = useCallback((list: CalEvent[]) => list.filter((e) => {
    if (filters.statuses?.length && e.kind === 'appointment' && !filters.statuses.includes(e.status)) return false;
    if (filters.type_ids?.length && e.kind === 'appointment' && !filters.type_ids.includes(e.appointment_type_id ?? '')) return false;
    if (filters.reminders?.length && e.kind === 'appointment' && !filters.reminders.includes(e.reminder_state ?? 'not_sent')) return false;
    if (filters.booked_only && e.kind !== 'appointment' && e.kind !== 'busy') return false;
    return true;
  }), [filters.statuses, filters.type_ids, filters.booked_only, filters.reminders]);
  const shownEvents = useMemo(() => filterEvents(events.data?.events ?? []), [events.data, filterEvents]);
  // Open slots, drawn in the free part of each person's column; a click starts an appointment there.
  const slotPeople = useMemo(() => (filters.open_slots && canSchedule && range.kind !== 'month' && range.kind !== 'year' && range.kind !== 'schedule' && mode !== 'rooms' ? hoursPeople : []), [filters.open_slots, canSchedule, range.kind, mode, hoursPeople]);
  const slotType = filters.type_ids?.length === 1 ? filters.type_ids[0] : undefined;
  const open = useQuery({
    queryKey: ['cal', 'open-slots', slotPeople, range.first, range.last, slotType, settings.default_duration], enabled: slotPeople.length > 0, staleTime: 60_000,
    queryFn: () => act<{ staff: Array<{ staff_id: string; slots: Array<{ start_at: string; end_at: string }> }> }>('find_open_times', { staff_ids: slotPeople.slice(0, 40), from: range.first, days: Math.min(62, diffDays(range.first, range.last) + 1), every: true, back_to_back: true, ...(slotType ? { appointment_type_id: slotType } : { duration_minutes: settings.default_duration ?? 60 }) }),
  });
  // Someone with no working hours on file has no slots to offer, only an empty day.
  const hoursOf = mode === 'staff' ? events.data?.working_hours : hours.data?.working_hours;
  const openSlots = useMemo(() => (open.data?.staff ?? []).filter((x) => hoursOf?.[x.staff_id]).flatMap((x) => x.slots.map((slot) => ({ staff_id: x.staff_id, ...slot }))), [open.data, hoursOf]);
  const tasks = useMemo(() => (showTasks || showExpirations ? events.data?.tasks ?? [] : []), [events.data, showTasks, showExpirations]);
  const holidays = useMemo(() => (showHolidays ? events.data?.holidays ?? [] : []), [events.data, showHolidays]);

  const statusOf = useVisitStatus();
  const look: LookContext = useMemo(() => ({
    meId: boot!.me.id, tz, format, typeById, calendarById, calendarColors: filters.calendar_colors ?? {},
    statusLabel: (event) => statusOf(event).label,
  }), [boot, tz, format, typeById, calendarById, filters.calendar_colors, statusOf]);

  // ----- Creating -----
  const [quick, setQuick] = useState<{ draft: QuickDraft; anchor: QuickAnchor | null } | null>(null);
  const defaultLength = settings.default_duration ?? 60;
  const canCreate = boot!.permissions.calendar_event.create;
  const onCreate = useCallback((request: CreateRequest) => {
    if (!canCreate && !can('task.create')) return;
    const start = request.start_at; let end = request.end_at;
    if (!request.all_day && start === end) end = new Date(new Date(start).getTime() + defaultLength * 60_000).toISOString();
    const startMin = minuteOf(start, tz); const endMin = startMin + Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000);
    const draft: QuickDraft = { start_at: start, end_at: end, all_day: request.all_day, start_date: request.start_date, end_date: request.end_date, staff_id: request.staff_id ?? (mode === 'days' ? boot!.me.id : undefined), room_id: request.room_id, calendar_id: request.calendar_id ?? undefined };
    if (canCreate) host.newEntry({ ...draft, kind: draft.member_id || !draft.all_day ? 'appointment' : 'event' } as never);
    setQuick({ draft: canCreate ? draft : { ...draft, kind: 'task' }, anchor: phone ? null : { columnKey: request.columnKey, startMin, endMin, allDay: request.all_day, day: request.start_date ?? dayOf(start, tz) } });
  }, [canCreate, can, defaultLength, tz, mode, boot, phone]);
  const createAt = useCallback((kind: QuickKind | 'appointment_full', day?: string) => {
    const d = day ?? (date === today ? today : date);
    const nowMin = Math.ceil((minuteOf(Date.now(), tz) + 1) / 30) * 30;
    const startMin = d === today ? Math.min(nowMin, 23 * 60) : 9 * 60;
    const start = instantAt(d, startMin, tz).toISOString();
    const end = instantAt(d, startMin + defaultLength, tz).toISOString();
    if (kind === 'appointment_full') { host.newEntry({ kind: 'appointment', start_at: start, end_at: end, staff_id: boot!.me.id }); return; }
    const draft = { start_at: start, end_at: end, all_day: kind === 'out_of_office', start_date: d, end_date: d, staff_id: boot!.me.id, kind };
    if (kind === 'task') setQuick({ draft, anchor: null });
    else host.newEntry(draft as never);
  }, [date, today, tz, defaultLength, host, boot]);
  const createDay = useCallback((day: string) => {
    host.newEntry({ kind: 'event', start_at: instantAt(day, 0, tz).toISOString(), end_at: instantAt(addDays(day, 1), 0, tz).toISOString(), all_day: true, start_date: day, end_date: day, staff_id: boot!.me.id } as never);
    if (!phone) setQuick({ draft: { start_at: instantAt(day, 0, tz).toISOString(), end_at: instantAt(addDays(day, 1), 0, tz).toISOString(), all_day: true, start_date: day, end_date: day, staff_id: boot!.me.id }, anchor: phone ? null : { columnKey: day, startMin: 0, endMin: 0, allDay: true, day } });
  }, [tz, boot, phone, host]);
  const closeQuick = useCallback(() => setQuick(null), []);
  const onQuickTimes = useCallback((day: string, startMin: number, endMin: number, allDay: boolean) => {
    setQuick((q) => {
      // Only the times move: changing the column or switching to all-day would rebuild the box and lose what was typed.
      if (!q?.anchor || q.anchor.allDay || allDay || q.anchor.day !== day) return q;
      if (q.anchor.startMin === startMin && q.anchor.endMin === Math.min(endMin, 1440)) return q;
      return { ...q, anchor: { ...q.anchor, startMin, endMin: Math.min(endMin, 1440) } };
    });
  }, []);
  // "Book next visit" and other links arrive as ?new=1&member=: the form opens with that member.
  const bookFor = search.get('new') ? search.get('member') : null;
  useEffect(() => {
    if (!bookFor || !canCreate) return;
    host.newEntry({ kind: 'appointment', member_id: bookFor } as never);
    setSearch((p) => { p.delete('new'); p.delete('member'); return p; }, { replace: true });
  }, [bookFor, canCreate, host, setSearch]);
  // The box itself is left only for a task. For everything else `quick` just keeps the new block drawn while the form is open.
  useEffect(() => { if (!host.editorOpen) setQuick((q) => (q && q.draft.kind !== 'task' ? null : q)); }, [host.editorOpen]);
  useEffect(() => {
    const task = (e: Event) => { host.closeDetails(); setQuick({ draft: { ...(e as CustomEvent<QuickDraft>).detail, kind: 'task' }, anchor: null }); };
    window.addEventListener('cal-new-task', task);
    return () => window.removeEventListener('cal-new-task', task);
  }, [host]);
  const quickBox = quick?.draft.kind === 'task' ? <QuickCreate key={`${quick.draft.start_at}-${quick.draft.all_day}-${quick.draft.kind ?? ''}`} draft={quick.draft} phone={phone} onTimes={onQuickTimes} onClose={closeQuick} onMore={(draft) => { setQuick(null); host.newEntry(draft); }} /> : null;

  // ----- Moving -----
  const onMove = useCallback((event: CalEvent, change: Record<string, unknown>, copy: boolean) => { void actions.moveEvent(event, change, { copy }); }, [actions]);
  const [focused, setFocused] = useState<CalEvent | null>(null);
  // Right-click on an entry: the same actions as its details, each only for a person allowed to take it.
  const reschedule = useReschedule();
  const [serviceType, setServiceType] = useState<CalEvent | null>(null);
  const entryActions = useEventActions({ onReschedule: reschedule.open });
  const [menuFor, setMenuFor] = useState<CalEvent | null>(null);
  const [menuOpen, setMenuOpen] = useState(false); const [importing, setImporting] = useState(false);
  const openEvent = useCallback((event: CalEvent) => {
    setQuick(null);
    if (typeof event.link === 'string') { navigate(event.link); return; }
    if (event.kind === 'task' && event.task_id) { navigate(`/o/task/${event.task_id}`); return; }
    host.showEvent(event);
  }, [host, navigate]);
  const [holiday, setHoliday] = useState<Holiday | null>(null);

  // ----- Search -----
  // What is searched for stays on this screen and never goes into the address: a member's name must not end up in a copied
  // link, the browser's history or a server log.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchFilters, setSearchFilters] = useState<SearchFilters>({});
  const searching = searchOpen && (searchTerm.length >= 2 || hasFilters(searchFilters));
  const searchResults = useQuery({ queryKey: ['cal', 'search', searchTerm, searchFilters], queryFn: () => runCalendarSearch(searchTerm.length >= 2 ? searchTerm : '', searchFilters), enabled: searching });
  const runSearch = (text: string) => setSearchTerm(text.trim());
  const closeSearch = () => { setSearchOpen(false); setSearchText(''); setSearchTerm(''); setSearchFilters({}); };

  // ----- Go to date -----
  const [goOpen, setGoOpen] = useState(false);
  const [goText, setGoText] = useState('');
  const [goError, setGoError] = useState<string | null>(null);
  const goToTyped = () => {
    const day = parseTypedDate(goText, tz);
    if (!day) { setGoError('Enter a valid date, for example 3/14/2027.'); return; }
    setGoOpen(false); setGoText(''); setGoError(null); go(view, day);
  };

  // ----- Dialogs -----
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);

  // ----- Keyboard shortcuts -----
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!settings.keyboard_shortcuts) return;
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      if (quick || host.editorOpen) { if (e.key === 'Escape') setQuick(null); return; }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable || target.closest('.ant-modal, .ant-drawer, .ant-popover, .ant-select-dropdown, .ant-picker-dropdown')) return;
      const k = e.key;
      const views: Record<string, ViewKey> = { '1': 'day', d: 'day', '2': 'week', w: 'week', '3': 'month', m: 'month', '4': 'custom', x: 'custom', '5': 'schedule', a: 'schedule', '6': 'year', y: 'year' };
      if (views[k]) { e.preventDefault(); pickView(views[k]!); return; }
      switch (k) {
        case 'c': e.preventDefault(); createAt('appointment'); break;
        case 't': e.preventDefault(); go(view, today); break;
        case 'j': case 'n': e.preventDefault(); step(1); break;
        case 'k': case 'p': e.preventDefault(); step(-1); break;
        case 'g': e.preventDefault(); setGoOpen(true); break;
        case '/': e.preventDefault(); setSearchOpen(true); break;
        case 's': e.preventDefault(); navigate('/settings/calendar'); break;
        case 'r': e.preventDefault(); refresh(); void message.info('Refreshed'); break;
        case 'z': e.preventDefault(); void actions.undoLast(); break;
        case '?': e.preventDefault(); setShortcutsOpen(true); break;
        case 'e': if (focused) { e.preventDefault(); openEvent(focused); } break;
        // Status of the selected appointment, by keyboard: Shift with the first letter of the step.
        case 'F': case 'I': case 'B': case 'D': case 'N': {
          if (!focused) break;
          const wanted = { F: 'confirm', I: 'check_in', B: 'start', D: 'complete', N: 'no_show' }[k]!;
          const { primary, more } = entryActions(focused);
          const step = [primary, ...more].find((a) => a?.key === wanted);
          if (step) { e.preventDefault(); step.onClick(); } else void message.info('That action isn’t available for this entry.');
          break;
        }
        case 'Delete': case 'Backspace': if (focused && focused.can_edit) { e.preventDefault(); void actions.deleteEvent(focused); } break;
        case 'Escape': setQuick(null); break;
        default: break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  // "/" searches the calendar here (it is caught before the app-wide search box takes it).
  useEffect(() => {
    if (!settings.keyboard_shortcuts) return;
    const slash = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable) return;
      e.preventDefault(); e.stopPropagation(); setSearchOpen(true);
    };
    window.addEventListener('keydown', slash, true);
    return () => window.removeEventListener('keydown', slash, true);
  }, [settings.keyboard_shortcuts]);

  // ----- Swipe between ranges on touch screens -----
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const [monthOpen, setMonthOpen] = useState(false);
  const pull = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => { if (e.touches.length === 1) swipe.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, t: Date.now() }; };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = swipe.current; swipe.current = null;
    if (!s || (e.target as HTMLElement).closest('.cal-ev, .cal-banner, .cal-quick')) return;
    const t = e.changedTouches[0]!; const dx = t.clientX - s.x; const dy = t.clientY - s.y;
    if (Date.now() - s.t < 600 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) step(dx < 0 ? 1 : -1);
  };

  // ----- Offline and errors -----
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => { const up = () => { setOnline(true); refresh(); }; const down = () => setOnline(false); window.addEventListener('online', up); window.addEventListener('offline', down); return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); }; }, [refresh]);

  const changeZoom = (delta: number) => void saveFilters({ zoom: Math.min(ZOOMS.length - 1, Math.max(0, zoom + delta)) });
  const [legendOpen, setLegendOpen] = useState(false);

  const viewMenu = VIEW_KEYS.filter((v) => !phone || ['day', 'custom', 'week', 'month', 'schedule'].includes(v.view)).filter((v) => (v.view === 'rooms' ? (boot!.resources ?? []).length > 0 : true)).map((v) => ({
    key: v.view, label: <span className="cal-view-item"><span>{v.view === 'custom' ? (phone ? '3 days' : settings.custom_view.unit === 'weeks' ? `${settings.custom_view.count} ${settings.custom_view.count === 1 ? 'week' : 'weeks'}` : `${settings.custom_view.count} ${settings.custom_view.count === 1 ? 'day' : 'days'}`) : VIEW_LABELS[v.view]}</span>{v.key && !phone && <kbd className="ss-kbd">{v.key}</kbd>}</span>,
  }));

  const loading = events.isFetching && !events.data;
  const dayIsEmpty = (view === 'day' || view === 'staff' || view === 'rooms') && events.data && shownEvents.length === 0 && tasks.length === 0 && !loading;

  const grid = (() => {
    if (searching) return <SearchResults results={searchResults.data?.events ?? []} total={searchResults.data?.total ?? 0} loading={searchResults.isFetching} error={searchResults.error} look={look} term={searchTerm} onOpen={(e) => { go('day', e.all_day ? e.start_date ?? dayOf(e.start_at, tz) : dayOf(e.start_at, tz)); openEvent(e); }} />;
    if (mode === 'days' && visibleIds.length === 0) return <Empty className="cal-empty" description="No calendars selected" />;
    if (mode === 'staff' && columns.length === 0) return <Empty className="cal-empty" description="No staff selected"><Button type="primary" onClick={() => setColumnsOpen(true)}>Select staff</Button></Empty>;
    if (mode === 'rooms' && columns.length === 0) return <Empty className="cal-empty" description="No rooms"><Button onClick={() => navigate('/o/schedule_resource')}>Manage rooms</Button></Empty>;
    if (range.kind === 'month') return <MonthView days={range.days} month={view === 'month' ? date.slice(0, 7) : null} events={shownEvents} holidays={holidays} tasks={tasks} look={look} showWeekNumbers={settings.show_week_numbers} quickDay={quick?.anchor?.allDay ? quick.anchor.day : null} quickContent={quickBox} onQuickClose={closeQuick} onCreateDay={createDay} onOpen={openEvent} onHolidayOpen={setHoliday} onDayClick={(d) => go('day', d)} onMove={(e, change) => onMove(e, change, false)} />;
    if (range.kind === 'year') return <YearView year={Number(date.slice(0, 4))} weekStart={settings.week_start} events={shownEvents} holidays={holidays} look={look} onOpen={openEvent} onDayClick={(d) => go('day', d)} onCreateDay={createDay} />;
    if (range.kind === 'schedule') return <ScheduleView start={date} params={{ ...baseParams, include: baseParams.include?.filter((i) => i !== 'working_hours') }} look={look} showTasks={showTasks} hideDeclined={settings.show_declined === false} filter={filterEvents} onOpen={openEvent} onDayClick={(d) => go('day', d)} onCreateDay={createDay} />;
    return (
      <TimeGrid
        mode={mode} columns={columns} events={shownEvents} holidays={holidays} tasks={tasks}
        workingHours={mode === 'staff' ? events.data?.working_hours : hours.data?.working_hours} hoursFor={boot!.me.id} openSlots={openSlots}
        look={look} hourHeight={hourHeight} rowsPerHour={rowsPerHour} secondaryTz={settings.secondary_time_zone} showWeekNumbers={settings.show_week_numbers}
        quick={quick?.anchor ?? null} quickContent={quickBox} onQuickClose={closeQuick}
        onCreate={onCreate} onOpen={openEvent} onMove={onMove} onDayClick={(d) => go('day', d)} onHolidayOpen={setHoliday} onFocusEvent={setFocused}
        emptyHint={dayIsEmpty ? (
          <div className="cal-empty-hint" role="note">
            <Typography.Text type="secondary">No entries{mode === 'days' ? ` on ${shortDate(date)}` : ''}</Typography.Text>
            {hours.data?.working_hours?.[boot!.me.id] === null && <Typography.Text type="secondary"> · <a onClick={() => navigate('/calendar/availability')}>Set working hours</a></Typography.Text>}
            {canCreate && <Typography.Text type="secondary"> · <a onClick={() => host.newEntry({ kind: 'appointment', start_at: instantAt(date, 9 * 60, tz).toISOString(), end_at: instantAt(date, 10 * 60, tz).toISOString(), staff_id: boot!.me.id })}>Add appointment</a></Typography.Text>}
          </div>
        ) : null}
      />
    );
  })();

  const onEntryMenu = (ev: React.MouseEvent) => {
    const id = (ev.target as HTMLElement).closest<HTMLElement>('[data-entry]')?.dataset.entry;
    // Tasks shown on the calendar have their own screen; the menu is for calendar entries.
    if (!id || id.startsWith('task_')) { setMenuFor(null); setMenuOpen(false); return; }
    const known = [...shownEvents, ...(searchResults.data?.events ?? [])].find((x) => x.instance_id === id);
    setMenuOpen(true);
    if (known) setMenuFor(known);
    // The schedule list keeps its own entries: fetch the one that was clicked.
    else { setMenuFor(null); void fetchEvent(id).then((r) => setMenuFor(r.event), () => setMenuOpen(false)); }
  };
  const contextItems: MenuProps['items'] = (() => {
    if (!menuFor) return [{ key: 'loading', label: 'Loading…', disabled: true }];
    const { primary, more } = entryActions(menuFor);
    const all = [primary, ...more].filter((a): a is NonNullable<typeof a> => Boolean(a));
    const statusKeys = ['approve', 'confirm', 'check_in', 'start', 'complete', 'no_show', 'reopen'];
    const status = all.filter((a) => statusKeys.includes(a.key));
    const rest = all.filter((a) => !statusKeys.includes(a.key));
    const item = (a: (typeof all)[number]) => ({ key: a.key, label: a.label, icon: a.icon, danger: a.danger, onClick: a.onClick });
    return [
      { key: 'title', type: 'group' as const, label: eventTitle(menuFor) },
      ...(status.length ? [{ key: 'status', label: 'Change status', children: status.map(item) }] : []),
      ...rest.filter((a) => a.key !== 'edit' && a.key !== 'delete').map(item),
      ...(rest.some((a) => a.key === 'edit') ? [{ key: 'move', label: 'Move to another staff member or room', onClick: () => host.editEvent(menuFor.instance_id) }, item(rest.find((a) => a.key === 'edit')!)] : []),
      ...(menuFor.kind === 'appointment' && menuFor.member_id && menuFor.can_edit && rest.some((a) => a.key === 'edit') && can('eligibility.run') ? [{ key: 'service-type', label: 'Change eligibility service type', onClick: () => setServiceType(menuFor) }] : []),
      ...(menuFor.can_edit && menuFor.access !== 'busy' && !menuFor.external_source && (boot!.permissions.calendar_event.delete || menuFor.organizer_id === boot!.me.id) ? [{ key: 'delete', label: 'Delete', danger: true, disabled: isLocked(menuFor), onClick: () => void actions.deleteEvent(menuFor) }] : []),
    ];
  })();

  const rail = <Rail date={date} rangeFirst={range.days[0] ?? range.first} rangeLast={range.days[range.days.length - 1] ?? range.last} listed={listed} visibleIds={visible} onPick={(d) => { go(view === 'year' ? 'day' : view, d); setRailDrawer(false); }} onCreate={(k) => { setRailDrawer(false); createAt(k); }} onFindTime={() => { setRailDrawer(false); host.newEntry({ kind: 'event', start_at: instantAt(date, 9 * 60, tz).toISOString(), end_at: instantAt(date, 10 * 60, tz).toISOString(), _tab: 'find' } as never); }} />;

  const viewName = shown === 'custom' ? (phone ? '3 days' : settings.custom_view.unit === 'weeks' ? `${settings.custom_view.count} ${settings.custom_view.count === 1 ? 'week' : 'weeks'}` : `${settings.custom_view.count} ${settings.custom_view.count === 1 ? 'day' : 'days'}`) : VIEW_LABELS[view];
  const weekOf = Array.from({ length: 7 }, (_, i) => addDays(date, i - ((new Date(`${date}T12:00:00Z`).getUTCDay() - settings.week_start + 7) % 7)));
  const dateButton = (button: ReactElement) => (
    <Popover
      open={goOpen} onOpenChange={(o) => { setGoOpen(o); setGoError(null); }} trigger="click" placement="bottomLeft"
      content={(
        <div className="cal-goto">
          <Input autoFocus={!phone} aria-label="Go to date" placeholder="Date (3/14/2027 or Mar 14)" value={goText} onChange={(e) => { setGoText(e.target.value); setGoError(null); }} onPressEnter={goToTyped} status={goError ? 'error' : undefined} />
          {goError && <Typography.Text type="danger" className="cal-note">{goError}</Typography.Text>}
          <AntCalendar fullscreen={false} value={dayjs(date)} onSelect={(d, info) => { if (info.source !== 'date') return; setGoOpen(false); go(view, d.format('YYYY-MM-DD')); }} className="cal-goto-cal" />
        </div>
      )}
    >
      {button}
    </Popover>
  );
  const moreMenu = (
    <Dropdown
      trigger={['click']}
          menu={{ items: [
            ...(nameBar ? [{ key: 'view', icon: <Icon name="calendar" />, label: `View: ${viewName}`, children: viewMenu.map((v) => ({ key: `view-${v.key}`, label: v.label })) }] : []),
            ...(nameBar ? [{ key: 'today', label: 'Today' }, { key: 'search', icon: <Icon name="search" />, label: 'Search' }, { key: 'calendars', label: 'Calendars' }] : []),
            ...(canCreate ? [{ key: 'find', icon: <FieldTimeOutlined />, label: 'Find open time' }] : []),
            ...((range.kind === 'grid' || range.kind === 'columns') && !phone ? [{ key: 'zoom-in', icon: <ZoomInOutlined />, label: 'Zoom in', disabled: zoom >= ZOOMS.length - 1 }, { key: 'zoom-out', icon: <ZoomOutOutlined />, label: 'Zoom out', disabled: zoom <= 0 }] : []),
            { key: 'legend', icon: <BgColorsOutlined />, label: 'Legend' },
            { key: 'settings', icon: <SettingOutlined />, label: 'Settings' },
            { key: 'day-sheet', icon: <ScheduleOutlined />, label: 'Day sheet' },
            { key: 'refresh', icon: <ReloadOutlined />, label: 'Refresh' },
            ...(can('feature.print') ? [{ key: 'print', icon: <PrinterOutlined />, label: 'Print' }] : []),
            ...(can('data.import') && can('calendar_event.import') && can('calendar_event.create') ? [{ key: 'import', icon: <Icon name="upload" />, label: 'Import appointments' }] : []),
            { key: 'trash', icon: <DeleteOutlined />, label: 'Trash' },
            { type: 'divider' as const },
            { key: 'density', icon: <AppstoreOutlined />, label: 'Rows per hour', children: [15, 30, 60].map((d) => ({ key: `density-${d}`, label: `${60 / d} (${d} minutes)` })) },
            { key: 'weekends', label: settings.show_weekends ? 'Hide weekends' : 'Show weekends' },
            { key: 'weeknums', label: settings.show_week_numbers ? 'Hide week numbers' : 'Show week numbers' },
            { key: 'sidebyside', label: settings.side_by_side_day === false ? 'Show calendars side by side' : 'Show calendars in one column' },
            { type: 'divider' as const },
            { key: 'shortcuts', icon: <QuestionCircleOutlined />, label: 'Keyboard shortcuts' },
          ], onClick: ({ key }) => {
            if (key.startsWith('view-')) pickView(key.slice(5) as ViewKey);
            else if (key === 'today') go(view, today);
            else if (key === 'calendars') setRailDrawer(true);
            else if (key === 'search') setSearchOpen(true);
            else if (key === 'find') setFinding(true);
            else if (key === 'legend') setLegendOpen(true);
            else if (key === 'zoom-in') changeZoom(1);
            else if (key === 'zoom-out') changeZoom(-1);
            else if (key === 'import') setImporting(true);
            else if (key === 'settings') navigate('/settings/calendar');
            else if (key === 'day-sheet') navigate(`/calendar/day-sheet?date=${date}`);
            else if (key === 'refresh') { refresh(); void client.invalidateQueries({ queryKey: BOOT_KEY }); }
            else if (key === 'print') window.print();
            else if (key === 'trash') setTrashOpen(true);
            else if (key.startsWith('density-')) void saveSettings({ density: Number(key.slice(8)) as 15 | 30 | 60 });
            else if (key === 'weekends') void saveSettings({ show_weekends: !settings.show_weekends });
            else if (key === 'weeknums') void saveSettings({ show_week_numbers: !settings.show_week_numbers });
            else if (key === 'sidebyside') void saveSettings({ side_by_side_day: settings.side_by_side_day === false });
            else if (key === 'shortcuts') setShortcutsOpen(true);
          } }}
        >
      <Button type="text" icon={<Icon name="more" />} aria-label="Settings and more" />
    </Dropdown>
  );

  return (
    <div ref={pageRef} className={cx('cal-page', phone && 'is-phone', boot!.agency_settings.type_color_style === 'outline' && 'cal-outline')} onTouchStart={phone ? onTouchStart : undefined} onTouchEnd={phone ? onTouchEnd : undefined}>
      {nameBar ? createPortal(
        <>
          {dateButton(<button type="button" className="ls-view cal-bar-month" aria-label={`${title}. Go to a date`}><b>{monthName(date)}{date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`}</b><Icon name="down" size={12} /></button>)}
          {moreMenu}
          {canCreate && <Button type="text" className="ls-plus" icon={<Icon name="plus" />} aria-label="New appointment" onClick={() => createAt('appointment')} />}
        </>, nameBar,
      ) : null}
      {(!nameBar || searchOpen || mode === 'staff' || mode === 'rooms') && (
        <header className="cal-toolbar">
          {!nameBar && <Button type="text" className="cal-who" onClick={() => setRailDrawer(true)}>Calendars <Icon name="down" size={12} /></Button>}
          <h1 className="ss-sr-only">Calendar</h1>
          {!nameBar && (
            <span className="cal-when">
              <Tooltip title={`Previous (K)`}><Button type="text" icon={<LeftOutlined />} aria-label="Previous" onClick={() => step(-1)} /></Tooltip>
              <Tooltip title={longDate(today)}><Button type="text" onClick={() => go(view, today)} className="cal-today">Today</Button></Tooltip>
              {dateButton(<button type="button" className="cal-title" aria-label={`${title}. Go to a date (G)`}>{title}</button>)}
              <Tooltip title="Next (J)"><Button type="text" icon={<RightOutlined />} aria-label="Next" onClick={() => step(1)} /></Tooltip>
            </span>
          )}
          <span className="ss-toolbar-spacer" />
          {(events.isFetching || hours.isFetching) && events.data && <span className="cal-syncing" aria-live="polite">Updating…</span>}
          {searchOpen && !phone && (
            <Input.Search autoFocus allowClear className="cal-search" placeholder="Search calendar" aria-label="Search calendar" value={searchText}
              onChange={(e) => setSearchText(e.target.value)} onSearch={runSearch} onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }} />
          )}
          {searchOpen && <Button type="text" onClick={closeSearch}>{phone ? 'Close' : 'Close search'}</Button>}
          {!searchOpen && !nameBar && <Tooltip title="Search (/)"><Button type="text" icon={<Icon name="search" />} aria-label="Search" onClick={() => setSearchOpen(true)} /></Tooltip>}
          {!phone && (mode === 'staff' || mode === 'rooms') && <SetSwitcher date={date} staff={mode === 'staff' ? staffColumns : []} rooms={mode === 'rooms' ? roomColumns : []} />}
          {(mode === 'staff' || mode === 'rooms') && <Button type="text" icon={<TeamOutlined />} onClick={() => setColumnsOpen(true)}>{mode === 'staff' ? 'Staff' : 'Rooms'}</Button>}
          {!nameBar && (
            <Dropdown trigger={['click']} menu={{ items: viewMenu, selectable: true, selectedKeys: [view], onClick: ({ key }) => pickView(key as ViewKey) }}>
              <Button type="text" className="cal-view-button">{viewName} <Icon name="down" size={12} /></Button>
            </Dropdown>
          )}
          {!nameBar && moreMenu}
          {!nameBar && !actsBar && canCreate && <Button type="primary" onClick={() => createAt('appointment')}>New appointment</Button>}
        </header>
      )}
      {!nameBar && actsBar && canCreate && createPortal(<Button type="primary" onClick={() => createAt('appointment')}>New appointment</Button>, actsBar)}
      {phone && (shown === 'day' || shown === 'custom') && !searching && (
        // As in Outlook: the week strip pulls down to the month, by its handle or by a finger on the strip.
        <div className="cal-pull"
          onTouchStart={(e) => { e.stopPropagation(); pull.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }; }}
          onTouchEnd={(e) => {
            e.stopPropagation(); const from = pull.current; pull.current = null; if (!from) return;
            const dx = e.changedTouches[0]!.clientX - from.x; const dy = e.changedTouches[0]!.clientY - from.y;
            if (Math.abs(dy) > 30 && Math.abs(dy) > Math.abs(dx)) setMonthOpen(dy > 0);
            else if (!monthOpen && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) go(view, addDays(date, dx < 0 ? 7 : -7));
          }}>
          {monthOpen
            ? <MiniMonth value={date} rangeFirst={date} rangeLast={date} weekStart={settings.week_start} tz={tz} onPick={(d) => { setMonthOpen(false); go(view, d); }} />
            : (
              <div className="ds-week cal-week" role="group" aria-label="Week">
                {weekOf.map((d) => (
                  <button type="button" key={d} className={cx(d === today && 'is-today', d === date && 'is-on')} aria-pressed={d === date} aria-label={longDate(d)} onClick={() => go(view, d)}>
                    <small>{dayName(d, true)}</small><b>{Number(d.slice(8, 10))}</b>
                  </button>
                ))}
              </div>
            )}
          <button type="button" className="cal-pull-handle" aria-expanded={monthOpen} aria-label={monthOpen ? 'Show the week' : 'Show the month'} onClick={() => setMonthOpen((o) => !o)} />
        </div>
      )}

      {!online && <Alert type="warning" showIcon icon={<DisconnectOutlined />} className="cal-banner-alert" title="You are offline. Changes can’t be saved until you reconnect." />}
      {events.isError && <Alert type="error" showIcon className="cal-banner-alert" title="Could not update the calendar" description={errorText(events.error)} action={<Button size="small" onClick={() => void events.refetch()}>Retry</Button>} />}
      {searchOpen && (
        <SearchFilterBar value={searchFilters} onChange={setSearchFilters}>
          {phone && <Input.Search autoFocus allowClear className="cal-search-phone" placeholder="Search calendar" aria-label="Search calendar" value={searchText} onChange={(e) => setSearchText(e.target.value)} onSearch={runSearch} />}
        </SearchFilterBar>
      )}
      <SignInBanner />
      {settings.time_zone === null && !filters.tz_prompt_dismissed && boot!.time_zone !== Intl.DateTimeFormat().resolvedOptions().timeZone && (
        <Alert
          type="info" showIcon closable className="cal-banner-alert" onClose={() => void saveFilters({ tz_prompt_dismissed: Intl.DateTimeFormat().resolvedOptions().timeZone })}
          title={phone ? `Times in ${zoneName(tz)}` : `Device time zone: ${zoneName(Intl.DateTimeFormat().resolvedOptions().timeZone)} · Calendar time zone: ${zoneName(tz)}`}
          action={<Button size="small" type="link" onClick={() => void saveSettings({ time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}>{phone ? 'Use device' : 'Use device time zone'}</Button>}
        />
      )}

      <div className="cal-main">
        <main className={cx('cal-view', `cal-view-${view}`, loading && 'is-loading')} aria-busy={loading} aria-label={`${VIEW_LABELS[view]} view, ${title}`}>
          <Dropdown trigger={['contextMenu']} open={menuOpen} onOpenChange={(open) => { if (!open) setMenuOpen(false); }} menu={{ items: contextItems, onClick: () => setMenuOpen(false) }}>
            <div className="cal-view-body" onContextMenuCapture={onEntryMenu}>
              {loading ? <div className="cal-view-loading"><Skeleton active paragraph={{ rows: 10 }} /></div> : grid}
            </div>
          </Dropdown>
        </main>
      </div>

      <Drawer open={railDrawer} placement="left" onClose={() => setRailDrawer(false)} size={300} title="Calendars" className="cal-rail-drawer">{rail}</Drawer>
      {phone && <Drawer open={Boolean(quickBox && !quick?.anchor)} placement="bottom" onClose={closeQuick} size="auto" closable={false} className="cal-sheet" destroyOnHidden>{quickBox}</Drawer>}
      {legendOpen && <Modal open title="Legend" footer={null} onCancel={() => setLegendOpen(false)} width={420}><Legend /></Modal>}
      {!phone && quickBox && !quick?.anchor && (
        <Modal open centered width={420} footer={null} closable={false} onCancel={closeQuick} destroyOnHidden className="cal-quick-modal">{quickBox}</Modal>
      )}

      <Modal open={Boolean(holiday)} onCancel={() => setHoliday(null)} title={holiday?.title} footer={can('agency_holiday.edit') ? <Button onClick={() => navigate(`/o/agency_holiday/${holiday?.holiday_id}`)}>Open holiday</Button> : null} width={380} destroyOnHidden>
        {holiday && <Typography.Paragraph>{holiday.start_date === holiday.end_date ? longDate(holiday.start_date) : `${shortDate(holiday.start_date)} – ${shortDate(holiday.end_date, true)}`} · {holiday.closed ? 'Agency closed · Online booking is off' : 'Agency open'}</Typography.Paragraph>}
      </Modal>
      {reschedule.dialog}
      {serviceType && <ServiceTypeDialog event={serviceType} onClose={() => setServiceType(null)} />}
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} enabled={settings.keyboard_shortcuts} onToggle={(on) => void saveSettings({ keyboard_shortcuts: on })} />
      {finding && <FindOpenTime onClose={() => setFinding(false)} />}
      {trashOpen && <TrashDialog onClose={() => setTrashOpen(false)} look={look} />}
      {columnsOpen && <ColumnsDialog mode={mode === 'rooms' ? 'rooms' : 'staff'} value={mode === 'rooms' ? roomColumns : staffColumns} onClose={() => setColumnsOpen(false)} onSave={(ids) => { void saveFilters(mode === 'rooms' ? { room_columns: ids } : { staff_columns: ids }); setColumnsOpen(false); }} />}
      {importing && <StartImport object="calendar_event" types={[{ key: 'calendar_event', plural: 'Appointments' }]} onClose={() => setImporting(false)} />}
    </div>
  );
}

// ----- Legend -----
function Legend() {
  const { boot } = useCalContext();
  const { picklist } = useMeta();
  return (
    <div className="cal-legend">
      {(boot?.appointment_types ?? []).length > 0 && (
        <>
          <Typography.Text strong>Appointment types</Typography.Text>
          <ul className="cal-legend-list">{boot!.appointment_types.map((t) => <li key={t.id}><ColorDot color={t.color} /> {t.name}</li>)}</ul>
        </>
      )}
      <Typography.Text strong>Statuses</Typography.Text>
      <ul className="cal-legend-list">{(picklist('appointment_status')?.options ?? []).filter((o) => o.active !== false).map((o) => <li key={o.value}><Tag color={o.color && o.color !== 'default' ? o.color : undefined}>{o.label}</Tag></li>)}</ul>
      <Typography.Text strong>Entry styles</Typography.Text>
      <ul className="cal-legend-list cal-legend-samples">
        <li><span className={cx('cal-legend-sample', cv.token('primary'))} /> Confirmed or accepted</li>
        <li><span className={cx('cal-legend-sample is-unanswered', cv.token('primary'))} /> Invitation not answered</li>
        <li><span className={cx('cal-legend-sample is-maybe', cv.token('primary'))} /> Maybe</li>
        <li><span className={cx('cal-legend-sample is-declined', cv.token('primary'))} /> Declined</li>
        <li><span className={cx('cal-legend-sample is-pending', cv.token('primary'))} /> Pending approval</li>
        <li><span className={cx('cal-legend-sample is-canceled', cv.token('primary'))} /> Canceled or rescheduled</li>
        <li><span className={cx('cal-legend-sample is-busy', cv.token('neutral'))} /> Busy (details hidden)</li>
      </ul>
    </div>
  );
}

// ----- Keyboard shortcuts -----
const SHORTCUTS: Array<[string, string]> = [
  ['C', 'Create an entry'], ['E', 'Open the selected entry'], ['Delete', 'Delete the selected entry'], ['Right-click', 'Actions for an entry'],
  ['Shift+F', 'Confirm appointment'], ['Shift+I', 'Check in'], ['Shift+B', 'Start'], ['Shift+D', 'Complete'], ['Shift+N', 'No-show'], ['Z', 'Undo'],
  ['T', 'Go to today'], ['J or N', 'Next period'], ['K or P', 'Previous period'], ['G', 'Go to date'], ['/', 'Search'], ['S', 'Settings'], ['R', 'Refresh'],
  ['Arrow keys', 'Move between times and entries'], ['Enter', 'Open an entry or create one'], ['1 or D', 'Day view'], ['2 or W', 'Week view'], ['3 or M', 'Month view'], ['4 or X', 'Custom view'], ['5 or A', 'Schedule view'], ['6 or Y', 'Year view'],
  ['Shift+Arrow keys', 'Move the selected entry'], ['?', 'Show shortcuts'], ['Esc', 'Close or cancel'], ['Ctrl+S or Cmd+S', 'Save in the editor'], ['Alt while dragging', 'Copy instead of move'],
];
function ShortcutsDialog({ open, onClose, enabled, onToggle }: { open: boolean; onClose: () => void; enabled: boolean; onToggle: (on: boolean) => void }) {
  return (
    <Modal open={open} onCancel={onClose} title="Keyboard shortcuts" footer={<Space><Button onClick={() => onToggle(!enabled)}>{enabled ? 'Turn off shortcuts' : 'Turn on shortcuts'}</Button><Button type="primary" onClick={onClose}>Done</Button></Space>} width={520} destroyOnHidden>
      {!enabled && <Alert type="info" showIcon className="ss-gap-bottom" title="Single-key shortcuts are off." />}
      <DataTable opens={null} size="small" pagination={false} rowKey={(r) => r[0]} dataSource={SHORTCUTS} showHeader={false} columns={[{ dataIndex: 0, render: (k: string) => <kbd className="ss-kbd">{k}</kbd>, width: 170 }, { dataIndex: 1 }]} />
    </Modal>
  );
}

// ----- Trash -----
function TrashDialog({ onClose, look }: { onClose: () => void; look: LookContext }) {
  const { message, modal } = App.useApp();
  const refresh = useRefreshCalendar();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['cal', 'trash'], queryFn: () => cal<{ events: Array<CalEvent & { deleted_at: string; can_purge: boolean }> }>('/api/calendar/trash') });
  const restore = async (e: CalEvent) => { try { await cal(`/api/calendar/trash/${e.id}/restore`, { method: 'POST', json: {} }); void message.success('Restored'); refresh(); void refetch(); } catch (err) { void message.error(errorText(err)); } };
  const purge = (e: CalEvent) => modal.confirm({
    title: 'Delete permanently?', content: 'This can’t be undone.', okText: 'Delete permanently', okButtonProps: { danger: true },
    onOk: async () => { try { await cal('/api/actions/delete_calendar_entry_forever', { json: { id: e.id } }); void refetch(); } catch (err) { void message.error(errorText(err)); } },
  });
  return (
    <Modal open onCancel={onClose} title="Trash" footer={<Button onClick={onClose}>Close</Button>} width={640} destroyOnHidden>
      <Typography.Paragraph type="secondary">Deleted entries stay here for 30 days. Appointments and entries with a member are never deleted permanently.</Typography.Paragraph>
      {error ? <Alert type="error" showIcon title={errorText(error)} /> : (
        <List
          loading={isPending} dataSource={data?.events ?? []} locale={{ emptyText: 'No deleted entries' }}
          renderItem={(e) => (
            <List.Item actions={[<Button key="r" size="small" onClick={() => void restore(e)}>Restore</Button>, e.can_purge ? <Button key="d" size="small" danger type="text" onClick={() => purge(e)}>Delete permanently</Button> : null].filter(Boolean)}>
              <List.Item.Meta title={eventTitle(e)} description={`${whenText(e, look.tz, look.format)} · Deleted ${shortDate(dayOf(e.deleted_at, look.tz))}`} />
            </List.Item>
          )}
        />
      )}
    </Modal>
  );
}

// ----- Choosing staff or room columns -----
function ColumnsDialog({ mode, value, onClose, onSave }: { mode: 'staff' | 'rooms'; value: string[]; onClose: () => void; onSave: (ids: string[]) => void }) {
  const { boot } = useCalContext();
  const [ids, setIds] = useState<string[]>(value);
  const options = mode === 'staff' ? (boot?.staff ?? []).map((s) => ({ value: s.id, label: s.name })) : (boot?.resources ?? []).map((r) => ({ value: r.id, label: `${r.name}${r.type ? ` (${r.type})` : ''}` }));
  const move = (index: number, dir: -1 | 1) => { const next = [...ids]; const j = index + dir; if (j < 0 || j >= next.length) return; [next[index], next[j]] = [next[j]!, next[index]!]; setIds(next); };
  const byId = new Map(options.map((o) => [o.value, o.label]));
  return (
    <Modal open onCancel={onClose} title={mode === 'staff' ? 'Staff columns' : 'Room columns'} okText="Show" onOk={() => onSave(ids)} width={480} destroyOnHidden>
      <Select mode="multiple" className="ss-full" value={ids} onChange={setIds} options={options} showSearch={{ optionFilterProp: 'label' }} placeholder={mode === 'staff' ? 'Select staff' : 'Select rooms'} aria-label="Columns" />
      <List
        size="small" className="ss-gap-top" dataSource={ids}
        renderItem={(id, i) => {
          const person = mode === 'staff' ? boot?.staff.find((s) => s.id === id) : undefined;
          return (
            <List.Item actions={[<Button key="u" size="small" type="text" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</Button>, <Button key="d" size="small" type="text" disabled={i === ids.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</Button>]}>
              <Space>{person && <StaffAvatar person={person} size={20} />}{byId.get(id) ?? id}</Space>
            </List.Item>
          );
        }}
      />
      <Segmented className="ss-gap-top" options={[{ value: 'all', label: 'All' }, { value: 'none', label: 'Clear' }]} value={null as never} onChange={(v) => setIds(v === 'all' ? options.map((o) => o.value) : [])} />
    </Modal>
  );
}
