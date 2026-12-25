// The time grid used by Day, Week, Work week, Custom, By staff and By room views: a column per day
// (or per person, or per room), an all-day banner row on top, the current-time line, working hours
// shaded, and drag to create, move, resize and reassign.
//
// Pointer handling: a press on an empty slot starts "create"; a press on an entry starts "move" once
// the pointer travels a few pixels (a plain click opens the entry); the bottom handle starts
// "resize". On touch screens a long press arms the drag so normal scrolling keeps working.
import { CalendarOutlined, CheckOutlined, CheckCircleFilled, LoginOutlined, PlayCircleFilled, CheckSquareOutlined, LockOutlined, RetweetOutlined, VideoCameraOutlined, PhoneOutlined, HomeOutlined, StopOutlined, ClockCircleOutlined } from '@ant-design/icons';
import { Popover, Typography } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { canDrag } from '../actions';
import { cv, cx } from '../dyncss';
import { useAgencyZone } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { StaffAvatar } from '../shared';
import { addDays, clock, dayName, dayNumber, dayOf, diffDays, instantAt, minuteOf, minutesBetween, today as todayIn, weekNumber, zoneLabel, type Day } from '../time';
import type { CalendarInfo, CalEvent, Holiday, Resource, StaffInfo, WorkingBlock } from '../types';
import { EntryCard } from './EntryCard';
import { chipDetail, visitOpen, visitTime, eventClasses, eventLabel, eventTitle, type LookContext, entryProps, memberName } from './appearance';
import { clamp, layoutColumnCapped, packBanners, snap, snapDown } from './layout';

export interface GridColumn {
  key: string; day: Day; title: string; sub?: string;
  staffId?: string | null; roomId?: string | null; person?: StaffInfo; resource?: Resource;
  /** Day view with calendars side by side: the calendar this column shows. */
  calendarId?: string | null; calendar?: CalendarInfo; readOnly?: boolean;
}
export type ColumnMode = 'days' | 'staff' | 'rooms' | 'calendars';

export interface CreateRequest { start_at: string; end_at: string; all_day: boolean; start_date?: Day; end_date?: Day; staff_id?: string | null; room_id?: string | null; calendar_id?: string | null; columnKey: string }
export interface QuickAnchor { columnKey: string; startMin: number; endMin: number; allDay: boolean; day: Day }

interface Props {
  mode: ColumnMode;
  columns: GridColumn[];
  events: CalEvent[];
  holidays: Holiday[];
  tasks: CalEvent[];
  workingHours?: Record<string, WorkingBlock[] | null>;
  /** Whose working hours shade the day columns (Day and Week views). */
  hoursFor?: string | null;
  look: LookContext;
  hourHeight: number;
  rowsPerHour: number;
  secondaryTz?: string | null;
  showWeekNumbers?: boolean;
  /** The quick-create box, anchored to the slot being created. */
  quick: QuickAnchor | null;
  quickContent: ReactNode;
  onQuickClose: () => void;
  onCreate: (request: CreateRequest) => void;
  onOpen: (event: CalEvent) => void;
  onMove: (event: CalEvent, change: { start_at?: string; end_at?: string; all_day?: boolean; start_date?: Day; end_date?: Day; staff_id?: string | null; room_id?: string | null; calendar_id?: string }, copy: boolean) => void;
  onDayClick?: (day: Day) => void;
  onHolidayOpen?: (holiday: Holiday) => void;
  /** Entry to keep focused after the grid redraws (keyboard use). */
  focusId?: string | null;
  onFocusEvent?: (event: CalEvent | null) => void;
  /** Free times to draw behind the entries ("Open slots"). */
  openSlots?: Array<{ staff_id: string; start_at: string; end_at: string }>;
  emptyHint?: ReactNode;
  columnHeaderExtra?: (column: GridColumn) => ReactNode;
}

type Drag =
  | { kind: 'create'; col: number; anchor: number; current: number; moved: boolean }
  | { kind: 'move'; event: CalEvent; fromCol: number; grabMinute: number; col: number; delta: number; moved: boolean; copy: boolean }
  | { kind: 'resize'; event: CalEvent; col: number; end: number; moved: boolean }
  | { kind: 'banner'; event: CalEvent; fromDay: number; toDay: number; moved: boolean };

const DAY = 1440;
const isTimedOnGrid = (event: CalEvent) => !event.all_day && minutesBetween(event.start_at, event.end_at) < DAY;

/** Whether an entry belongs in a column. */
function inColumn(event: CalEvent, column: GridColumn, mode: ColumnMode): boolean {
  if (mode === 'staff') return event.staff_id === column.staffId || Boolean(event.attendees?.some((a) => a.type === 'staff' && a.user_id === column.staffId && a.rsvp !== 'no'));
  if (mode === 'rooms') return event.room_id === column.roomId || Boolean(event.resource_ids?.includes(column.roomId ?? ''));
  if (mode === 'calendars') return event.calendar_id === column.calendarId;
  return true;
}

// A tap ends before its click. What the tap opens would take that click itself and close again, so it opens with the click.
function afterTap(run: () => void) {
  let done = false;
  const go = (e?: Event) => {
    if (done) return;
    done = true; window.removeEventListener('click', go, true); e?.stopPropagation(); e?.preventDefault(); run();
  };
  window.addEventListener('click', go, true);
  window.setTimeout(() => go(), 400);
}

// A card on hover is for a pointer; a finger taps and gets the panel.
const canHover = typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches;

export function TimeGrid(props: Props) {
  const { mode, columns, events, holidays, tasks, workingHours, hoursFor, look, hourHeight, rowsPerHour, secondaryTz, quick, quickContent, onQuickClose, onCreate, onOpen, onMove } = props;
  const { tz, format } = look;
  const scrollRef = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [allDayOpen, setAllDayOpen] = useState(false);
  // The day's tasks stand as a count until asked for: the top of the day belongs to the appointments.
  const [tasksOpen, setTasksOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const today = todayIn(tz);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);

  // How many entries fit side by side in a column before the rest are gathered into "+N".
  const [colWidth, setColWidth] = useState(200);
  useEffect(() => {
    const el = colsRef.current;
    if (!el) return;
    const measure = () => setColWidth(el.clientWidth / Math.max(1, columns.length));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [columns.length]);
  const maxLanes = Math.max(2, Math.floor(colWidth / 56));

  // ----- Which entries go where -----
  const columnDays = columns.map((c) => c.day);
  const firstDay = columnDays[0] ?? today;
  const dayIndex = useCallback((day: Day) => (mode === 'days' ? columnDays.indexOf(day) : day === firstDay ? 0 : -1), [mode, columnDays, firstDay]);

  const segments = useMemo(() => columns.map((column) => {
    const dayStart = instantAt(column.day, 0, tz).getTime();
    const dayEnd = instantAt(addDays(column.day, 1), 0, tz).getTime();
    const list = [...events, ...tasks.filter((t) => !t.all_day && t.start_at)]
      .filter((e) => isTimedOnGrid(e) && inColumn(e, column, mode))
      .filter((e) => new Date(e.start_at).getTime() < dayEnd && new Date(e.end_at).getTime() > dayStart);
    const span = (e: CalEvent) => {
      const s = Math.max(new Date(e.start_at).getTime(), dayStart);
      const en = Math.min(new Date(e.end_at).getTime(), dayEnd);
      const start = s === dayStart ? 0 : minuteOf(s, tz);
      const end = en >= dayEnd ? DAY : Math.max(minuteOf(en, tz), start + 1);
      return { start, end, clippedStart: s > new Date(e.start_at).getTime(), clippedEnd: en < new Date(e.end_at).getTime() };
    };
    const { placed, overflow } = layoutColumnCapped(list, (e) => span(e), maxLanes);
    return { placed: placed.map((p) => ({ ...p, ...span(p.item) })), overflow };
  }), [columns, events, tasks, tz, mode, maxLanes]);

  // All-day row: all-day entries, timed entries of a day or longer, holidays and all-day tasks.
  type BannerItem = { kind: 'event'; event: CalEvent } | { kind: 'holiday'; holiday: Holiday };
  const banners = useMemo(() => {
    if (mode !== 'days') {
      // Staff and room columns are all the same day: banners go in the columns they belong to.
      const items: Array<{ item: BannerItem; first: number; last: number }> = [];
      const longOnes = [...events, ...tasks.filter((t) => t.all_day)].filter((e) => !isTimedOnGrid(e));
      columns.forEach((column, i) => { for (const e of longOnes) if (inColumn(e, column, mode)) items.push({ item: { kind: 'event', event: e }, first: i, last: i }); });
      for (const h of holidays) items.push({ item: { kind: 'holiday', holiday: h }, first: 0, last: columns.length - 1 });
      return packBanners(items, (x) => ({ first: x.first, last: x.last }), columns.length).map((b) => ({ ...b, item: b.item.item }));
    }
    const items: BannerItem[] = [
      ...holidays.map((holiday) => ({ kind: 'holiday' as const, holiday })),
      ...[...events, ...(tasksOpen ? tasks.filter((t) => t.all_day) : [])].filter((e) => !isTimedOnGrid(e)).map((event) => ({ kind: 'event' as const, event })),
    ];
    const range = (item: BannerItem) => {
      if (item.kind === 'holiday') return { first: diffDays(firstDay, item.holiday.start_date), last: diffDays(firstDay, item.holiday.end_date) };
      const e = item.event;
      const a = e.all_day ? (e.start_date ?? dayOf(e.start_at, tz)) : dayOf(e.start_at, tz);
      const b = e.all_day ? (e.end_date ?? a) : dayOf(new Date(new Date(e.end_at).getTime() - 1), tz);
      // Hidden weekends: map onto the visible columns.
      const first = columnDays.findIndex((d) => d >= a);
      let last = -1; for (let i = columnDays.length - 1; i >= 0; i--) if (columnDays[i]! <= b) { last = i; break; }
      if (first < 0 || last < 0 || last < first) return { first: -1, last: -2 };
      return { first: a < columnDays[0]! ? -1 : first, last: b > columnDays[columnDays.length - 1]! ? columnDays.length : last, clipFirst: first, clipLast: last };
    };
    return packBanners(items, range, columns.length, (x, y) => (x.kind === 'holiday' ? -1 : y.kind === 'holiday' ? 1 : 0));
  }, [mode, events, tasks, tasksOpen, holidays, columns, firstDay, columnDays, tz]);
  const taskCounts = useMemo(() => (mode === 'days' ? columns.map((c) => tasks.filter((t) => t.all_day && (t.start_date ?? dayOf(t.start_at, tz)) === c.day).length) : columns.map(() => 0)), [mode, columns, tasks, tz]);
  const hasTasks = taskCounts.some((n) => n > 0);
  const bannerRows = banners.reduce((max, b) => Math.max(max, b.row + 1), 0);
  const maxCollapsed = 3;
  const collapsed = !allDayOpen && bannerRows > maxCollapsed;
  const shownRows = collapsed ? maxCollapsed - 1 : bannerRows;
  const hiddenPerColumn = useMemo(() => {
    const out = columns.map(() => 0);
    if (collapsed) for (const b of banners) if (b.row >= shownRows) for (let d = b.first; d <= b.last; d++) out[d]!++;
    return out;
  }, [banners, collapsed, shownRows, columns]);

  // ----- Scrolling: open at the current time (or 7 am) -----
  const scrolledFor = useRef<string>('');
  const agencyZone = useAgencyZone();
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const key = `${columns.length}:${firstDay}:${hourHeight}`;
    if (scrolledFor.current === key) return;
    const showsToday = columns.some((c) => c.day === today);
    const keepMinute = scrolledFor.current ? (el.scrollTop + el.clientHeight / 2) / (hourHeight / 60) : null;
    scrolledFor.current = key;
    // Open on today at the visit that is going on or comes next, else at the present hour; other days at their earliest visit.
    const inSight = events.filter((e) => e.kind === 'appointment' && isTimedOnGrid(e) && columns.some((c) => c.day === dayOf(e.start_at, tz)));
    const ahead = inSight.filter((e) => dayOf(e.start_at, tz) === today && new Date(e.end_at).getTime() > Date.now()).map((e) => minuteOf(e.start_at, tz));
    const starts = inSight.map((e) => minuteOf(e.start_at, tz));
    const first = showsToday ? (ahead.length ? Math.min(...ahead) : minuteOf(Date.now(), tz)) : starts.length ? Math.min(...starts) : 8 * 60;
    const minute = keepMinute ?? Math.max(0, first - 40);
    el.scrollTop = keepMinute !== null ? Math.max(0, minute * (hourHeight / 60) - el.clientHeight / 2) : minute * (hourHeight / 60);
  }, [columns, firstDay, hourHeight, today, tz, events]);

  // ----- Geometry -----
  const pointAt = useCallback((clientX: number, clientY: number) => {
    const host = colsRef.current;
    if (!host) return null;
    const colEls = Array.from(host.querySelectorAll<HTMLElement>('[data-col]'));
    let col = colEls.findIndex((el) => { const r = el.getBoundingClientRect(); return clientX >= r.left && clientX < r.right; });
    if (col < 0) { const first = colEls[0]?.getBoundingClientRect(); col = first && clientX < first.left ? 0 : colEls.length - 1; }
    const rect = colEls[col]?.getBoundingClientRect();
    if (!rect) return null;
    const minute = clamp(((clientY - rect.top) / rect.height) * DAY, 0, DAY);
    return { col, minute };
  }, []);
  const bannerDayAt = useCallback((clientX: number) => {
    const host = bannerRef.current;
    if (!host) return 0;
    const r = host.getBoundingClientRect();
    return clamp(Math.floor(((clientX - r.left) / r.width) * columns.length), 0, columns.length - 1);
  }, [columns.length]);

  // Auto-scroll while dragging near the top or bottom edge.
  const autoScroll = useRef<number | null>(null);
  const edgeScroll = (clientY: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const speed = clientY < r.top + 40 ? -12 : clientY > r.bottom - 40 ? 12 : 0;
    if (autoScroll.current) window.cancelAnimationFrame(autoScroll.current);
    autoScroll.current = null;
    if (!speed) return;
    const step = () => { el.scrollTop += speed; autoScroll.current = window.requestAnimationFrame(step); };
    autoScroll.current = window.requestAnimationFrame(step);
  };
  const stopAutoScroll = () => { if (autoScroll.current) window.cancelAnimationFrame(autoScroll.current); autoScroll.current = null; };

  const setBoth = (next: Drag | null) => { dragRef.current = next; setDrag(next); };
  const start = useRef<{ x: number; y: number; pointer: string; armed: boolean; timer?: number } | null>(null);

  const finish = useCallback((cancel: boolean) => {
    stopAutoScroll();
    const d = dragRef.current;
    const byFinger = start.current?.pointer === 'touch';
    setBoth(null);
    start.current = null;
    if (!d || cancel) return;
    const act = (run: () => void) => (byFinger && !d.moved ? afterTap(run) : run());
    const column = (i: number) => columns[i]!;
    if (d.kind === 'create') {
      const a = Math.min(d.anchor, d.current); let b = Math.max(d.anchor, d.current);
      if (!d.moved) b = a + 0; // a plain click: the page applies the default length
      const col = column(d.col);
      act(() => onCreate({
        columnKey: col.key, all_day: false,
        start_at: instantAt(col.day, a, tz).toISOString(), end_at: instantAt(col.day, b, tz).toISOString(),
        staff_id: col.staffId ?? undefined, room_id: col.roomId ?? undefined, calendar_id: col.calendarId ?? undefined,
      }));
      return;
    }
    if (d.kind === 'move') {
      if (!d.moved) { act(() => onOpen(d.event)); return; }
      const from = column(d.fromCol); const to = column(d.col);
      const dayShift = mode === 'days' ? diffDays(from.day, to.day) : 0;
      const shift = dayShift * DAY + d.delta;
      const change: Parameters<Props['onMove']>[1] = {};
      if (shift) {
        // Shift by wall-clock time so a move across a daylight-saving change keeps the clock time.
        const startDay = dayOf(d.event.start_at, tz); const startMin = minuteOf(d.event.start_at, tz);
        const length = minutesBetween(d.event.start_at, d.event.end_at);
        const total = startMin + shift;
        const newDay = addDays(startDay, Math.floor(total / DAY));
        const newStart = instantAt(newDay, ((total % DAY) + DAY) % DAY, tz);
        change.start_at = newStart.toISOString();
        change.end_at = new Date(newStart.getTime() + length * 60_000).toISOString();
      }
      if (mode === 'staff' && to.staffId && to.staffId !== from.staffId) change.staff_id = to.staffId;
      if (mode === 'rooms' && to.roomId && to.roomId !== from.roomId) change.room_id = to.roomId;
      // Dropped on another calendar's column: the entry moves to that calendar (and to its person, when it is someone's own).
      if (mode === 'calendars' && to.calendarId && to.calendarId !== from.calendarId && !to.readOnly) { change.calendar_id = to.calendarId; if (to.calendar?.type === 'personal' && to.calendar.staff_id) change.staff_id = to.calendar.staff_id; }
      if (Object.keys(change).length) onMove(d.event, change, d.copy);
      return;
    }
    if (d.kind === 'resize') {
      if (!d.moved) { act(() => onOpen(d.event)); return; }
      const col = column(d.col);
      const end = instantAt(col.day, d.end, tz);
      if (end.getTime() !== new Date(d.event.end_at).getTime()) onMove(d.event, { end_at: end.toISOString() }, false);
      return;
    }
    if (d.kind === 'banner') {
      if (!d.moved) { act(() => onOpen(d.event)); return; }
      const shift = mode === 'days' ? diffDays(column(d.fromDay).day, column(d.toDay).day) : 0;
      const e = d.event;
      const change: Parameters<Props['onMove']>[1] = {};
      if (shift) {
        if (e.all_day) { const a = e.start_date ?? dayOf(e.start_at, tz); const b = e.end_date ?? a; change.all_day = true; change.start_date = addDays(a, shift); change.end_date = addDays(b, shift); }
        else { change.start_at = new Date(new Date(e.start_at).getTime() + shift * 86_400_000).toISOString(); change.end_at = new Date(new Date(e.end_at).getTime() + shift * 86_400_000).toISOString(); }
      }
      if (mode === 'staff') { const to = column(d.toDay); if (to.staffId && to.staffId !== e.staff_id) change.staff_id = to.staffId; }
      if (mode === 'rooms') { const to = column(d.toDay); if (to.roomId && to.roomId !== e.room_id) change.room_id = to.roomId; }
      if (mode === 'calendars') { const to = column(d.toDay); if (to.calendarId && to.calendarId !== e.calendar_id && !to.readOnly) { change.calendar_id = to.calendarId; if (to.calendar?.type === 'personal' && to.calendar.staff_id) change.staff_id = to.calendar.staff_id; } }
      if (Object.keys(change).length) onMove(e, change, false);
    }
  }, [columns, mode, onCreate, onMove, onOpen, tz]);

  useEffect(() => {
    if (!drag) return;
    const move = (ev: PointerEvent) => {
      const s = start.current; const d = dragRef.current;
      if (!s || !d) return;
      const far = Math.abs(ev.clientX - s.x) > 4 || Math.abs(ev.clientY - s.y) > 4;
      if (s.pointer === 'touch' && !s.armed) { if (far) { window.clearTimeout(s.timer); setBoth(null); start.current = null; } return; }
      if (!far && !d.moved) return;
      ev.preventDefault();
      if (d.kind === 'banner') { setBoth({ ...d, toDay: bannerDayAt(ev.clientX), moved: true }); return; }
      const p = pointAt(ev.clientX, ev.clientY);
      if (!p) return;
      edgeScroll(ev.clientY);
      if (d.kind === 'create') setBoth({ ...d, current: clamp(snap(p.minute), 0, DAY), moved: true });
      else if (d.kind === 'move') setBoth({ ...d, col: p.col, delta: snap(p.minute - d.grabMinute), moved: true, copy: ev.altKey });
      else if (d.kind === 'resize') { const startMin = minuteOf(d.event.start_at, tz); const sameDay = dayOf(d.event.start_at, tz) === columns[d.col]!.day; setBoth({ ...d, end: clamp(snap(p.minute), sameDay ? startMin + 15 : 15, DAY), moved: true }); }
    };
    // An entry picked up by a finger follows it: the page must not scroll under it.
    const hold = (ev: TouchEvent) => { if (start.current?.pointer === 'touch' && start.current.armed && ev.cancelable) ev.preventDefault(); };
    window.addEventListener('touchmove', hold, { passive: false });
    const up = () => finish(false);
    const cancel = () => finish(true);
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') finish(true); };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('touchmove', hold); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); window.removeEventListener('keydown', key); };
  }, [drag, finish, pointAt, bannerDayAt, tz, columns]);

  const begin = (ev: React.PointerEvent, next: Drag) => {
    if (ev.button !== 0) return;
    const touch = ev.pointerType === 'touch';
    start.current = { x: ev.clientX, y: ev.clientY, pointer: ev.pointerType, armed: !touch };
    if (touch && next.kind !== 'create') {
      // Long press to pick up an entry on a touch screen.
      start.current.timer = window.setTimeout(() => { if (start.current) { start.current.armed = true; navigator.vibrate?.(15); setBoth({ ...dragRef.current!, moved: true }); } }, 380);
    } else if (touch) {
      // On touch, tapping a slot creates; dragging scrolls.
      start.current.armed = false;
    }
    setBoth(next);
  };

  const onColumnPointerDown = (ev: React.PointerEvent, col: number) => {
    // Events from popovers (portals) bubble through React; only real presses on the column count.
    if (!(ev.currentTarget as HTMLElement).contains(ev.target as Node)) return;
    if ((ev.target as HTMLElement).closest('.cal-ev, .cal-ghost-quick')) return;
    const p = pointAt(ev.clientX, ev.clientY);
    if (!p) return;
    const minute = snapDown(p.minute);
    begin(ev, { kind: 'create', col, anchor: minute, current: minute + 15, moved: false });
  };
  // ----- Keyboard -----
  // Arrow keys: up and down between times, left and right between columns; on an entry, up and down go to the next entry of
  // the column. Shift with an arrow moves the entry itself, as dragging does.
  const [slot, setSlot] = useState<{ col: number; minute: number } | null>(null);
  const slotStep = 60 / rowsPerHour >= 60 ? 60 : 30;
  const slotRef = useRef<HTMLButtonElement>(null);
  const goSlot = (col: number, minute: number) => { setSlot({ col: clamp(col, 0, columns.length - 1), minute: clamp(minute, 0, DAY - slotStep) }); window.setTimeout(() => { slotRef.current?.focus({ preventScroll: true }); slotRef.current?.scrollIntoView({ block: 'nearest' }); }, 0); };
  const createAt = (col: number, minute: number) => {
    const column = columns[col]!;
    if (column.readOnly) return;
    onCreate({ columnKey: column.key, all_day: false, start_at: instantAt(column.day, minute, tz).toISOString(), end_at: instantAt(column.day, minute, tz).toISOString(), staff_id: column.staffId ?? undefined, room_id: column.roomId ?? undefined, calendar_id: column.calendarId ?? undefined });
  };
  const onSlotKey = (ev: ReactKeyboardEvent) => {
    if (!slot) return;
    const to: Record<string, [number, number]> = { ArrowUp: [0, -slotStep], ArrowDown: [0, slotStep], ArrowLeft: [-1, 0], ArrowRight: [1, 0], PageUp: [0, -240], PageDown: [0, 240] };
    if (to[ev.key]) { ev.preventDefault(); ev.stopPropagation(); goSlot(slot.col + to[ev.key]![0], slot.minute + to[ev.key]![1]); }
    else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); createAt(slot.col, slot.minute); }
    else if (ev.key === 'Escape') setSlot(null);
  };
  const nudge = (event: CalEvent, key: string) => {
    if (!canDrag(event) || event.all_day) return;
    const col = columns.findIndex((c) => inColumn(event, c, mode) && (mode !== 'days' || c.day === dayOf(event.start_at, tz)));
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const shift = key === 'ArrowUp' ? -15 : 15; const length = minutesBetween(event.start_at, event.end_at);
      const start = instantAt(dayOf(event.start_at, tz), minuteOf(event.start_at, tz) + shift, tz);
      onMove(event, { start_at: start.toISOString(), end_at: new Date(start.getTime() + length * 60_000).toISOString() }, false);
      return;
    }
    const to = columns[col + (key === 'ArrowLeft' ? -1 : 1)];
    if (col < 0 || !to || to.readOnly) return;
    if (mode === 'staff' && to.staffId) onMove(event, { staff_id: to.staffId }, false);
    else if (mode === 'rooms' && to.roomId) onMove(event, { room_id: to.roomId }, false);
    else if (mode === 'calendars' && to.calendarId) onMove(event, { calendar_id: to.calendarId, ...(to.calendar?.type === 'personal' && to.calendar.staff_id ? { staff_id: to.calendar.staff_id } : {}) }, false);
    else if (mode === 'days') { const start = instantAt(to.day, minuteOf(event.start_at, tz), tz); onMove(event, { start_at: start.toISOString(), end_at: new Date(start.getTime() + minutesBetween(event.start_at, event.end_at) * 60_000).toISOString() }, false); }
  };
  const onEventKey = (ev: ReactKeyboardEvent, event: CalEvent) => {
    if (ev.key.startsWith('Arrow')) {
      ev.preventDefault(); ev.stopPropagation();
      if (ev.shiftKey) { nudge(event, ev.key); return; }
      const here = (ev.currentTarget as HTMLElement).closest<HTMLElement>('[data-col]');
      if (!here) return;
      const col = Number(here.dataset.col);
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { goSlot(col + (ev.key === 'ArrowLeft' ? -1 : 1), Math.floor(minuteOf(event.start_at, tz) / slotStep) * slotStep); return; }
      const list = segments[col]!.placed.map((p) => ({ id: p.item.instance_id, start: p.start })).sort((a, b) => a.start - b.start);
      const next = list[list.findIndex((x) => x.id === event.instance_id) + (ev.key === 'ArrowUp' ? -1 : 1)];
      if (next) document.getElementById(`ev-${next.id}`)?.focus(); else goSlot(col, Math.floor(minuteOf(ev.key === 'ArrowUp' ? event.start_at : event.end_at, tz) / slotStep) * slotStep - (ev.key === 'ArrowUp' ? slotStep : 0));
      return;
    }
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(event); }
  };

  // ----- Drawing -----
  const hh = cv.num('hh', hourHeight);
  const rows = cv.num('rows', rowsPerHour);
  const nowMinute = minuteOf(now, tz);
  const timeLabel = (minutes: number, zone: string) => (zone === tz ? clock(minutes, format) : clock(minuteOf(instantAt(firstDay, minutes, tz), zone), format));

  const work = (column: GridColumn) => {
    const who = mode === 'staff' ? column.staffId : mode === 'days' ? hoursFor : mode === 'calendars' ? (column.calendar?.type === 'personal' ? column.calendar.staff_id : null) : null;
    if (!who || !workingHours) return null;
    const blocks = workingHours[who];
    if (blocks === undefined || blocks === null) return null;
    const dayStart = instantAt(column.day, 0, tz).getTime(); const dayEnd = instantAt(addDays(column.day, 1), 0, tz).getTime();
    return (
      <>
        <div className="cal-tg-off" aria-hidden />
        {blocks.filter((b) => new Date(b.start).getTime() < dayEnd && new Date(b.end).getTime() > dayStart).map((b, i) => {
          const s = Math.max(new Date(b.start).getTime(), dayStart); const e = Math.min(new Date(b.end).getTime(), dayEnd);
          const top = s === dayStart ? 0 : minuteOf(s, tz); const end = e === dayEnd ? DAY : minuteOf(e, tz);
          return <div key={i} className={cx('cal-tg-work', cv.top(top), cv.dur(end - top))} aria-hidden title={b.location ?? undefined}>{b.location ? <span className="cal-tg-worksite">{b.location}</span> : null}</div>;
        })}
      </>
    );
  };

  const ghostFor = (colIndex: number) => {
    const d = drag;
    const q = quick;
    const nodes: ReactNode[] = [];
    if (d?.kind === 'create' && d.col === colIndex && d.moved) {
      const a = Math.min(d.anchor, d.current); const b = Math.max(d.anchor, d.current, a + 15);
      nodes.push(<div key="create" className={cx('cal-ghost cal-ghost-create', cv.top(a), cv.dur(b - a))}><span>{clock(a, format)} – {clock(b, format)}</span></div>);
    }
    if (d?.kind === 'move' && d.moved && d.col === colIndex) {
      const from = columns[d.fromCol]!; const to = columns[colIndex]!;
      const dayShift = mode === 'days' ? diffDays(from.day, to.day) : 0;
      const startMin = minuteOf(d.event.start_at, tz) + d.delta + dayShift * DAY - diffDays(dayOf(d.event.start_at, tz), to.day) * DAY;
      const length = minutesBetween(d.event.start_at, d.event.end_at);
      const top = clamp(startMin, 0, DAY - 15);
      nodes.push(
        <div key="move" className={cx('cal-ev cal-ghost-move', eventClasses(d.event, look), cv.top(top), cv.dur(Math.min(length, DAY - top)), cv.left(0), cv.width(1000))}>
          <span className="cal-ev-title">{d.copy ? 'Copy: ' : ''}{eventTitle(d.event)}</span>
          <span className="cal-ev-time">{clock(startMin, format)} – {clock(startMin + length, format)}</span>
        </div>,
      );
    }
    if (q && !q.allDay && columns[colIndex]!.key === q.columnKey) {
      nodes.push(
        <Popover key="quick" open={Boolean(quickContent)} content={quickContent} placement="right" trigger={[]} destroyOnHidden onOpenChange={(open) => { if (!open) onQuickClose(); }} classNames={{ root: 'cal-quick-pop' }}>
          <div className={cx('cal-ghost cal-ghost-quick', cv.top(q.startMin), cv.dur(Math.max(q.endMin - q.startMin, 15)))}><span>{clock(q.startMin, format)} – {clock(q.endMin, format)}</span></div>
        </Popover>,
      );
    }
    return nodes;
  };

  const header = (column: GridColumn, index: number) => {
    const isToday = column.day === today;
    if (mode === 'days') {
      return (
        <div key={column.key} className={cx('cal-tg-colhead', isToday && 'is-today')} >
          <button type="button" className="cal-tg-daynum" onClick={() => props.onDayClick?.(column.day)} aria-label={`Open ${dayName(column.day)} ${column.day} in Day view`}>{dayNumber(column.day)}</button>
          <span className="cal-tg-dayname">{dayName(column.day, colWidth < 130)}</span>
          {props.showWeekNumbers && index === 0 && <span className="cal-tg-weeknum">W{weekNumber(column.day)}</span>}
        </div>
      );
    }
    return (
      <div key={column.key} className="cal-tg-colhead cal-tg-colhead-entity" >
        {mode === 'staff' ? <StaffAvatar person={column.person} size={28} /> : <span className={cx('cal-room-dot', (column.calendar?.color ?? column.resource?.color) ? cv.color((column.calendar?.color ?? column.resource?.color)!) : cv.token('neutral'))} aria-hidden />}
        <span className="cal-tg-entity">
          <Typography.Text strong ellipsis className="cal-tg-entity-name">{column.title}</Typography.Text>
          {column.sub && <Typography.Text type="secondary" ellipsis className="cal-tg-entity-sub">{column.sub}</Typography.Text>}
        </span>
        {props.columnHeaderExtra?.(column)}
      </div>
    );
  };

  const eventIcon = (e: CalEvent) => {
    if (e.kind === 'task') return e.done ? <CheckCircleFilled /> : <CheckSquareOutlined />;
    if (e.access === 'busy') return null;
    if (e.visibility === 'private') return <LockOutlined />;
    if (e.status === 'no_show' || ['cancelled_by_member', 'cancelled_by_agency'].includes(e.status)) return <StopOutlined />;
    if (e.status === 'completed') return <CheckCircleFilled />;
    if (e.status === 'in_session') return <PlayCircleFilled />;
    if (e.status === 'checked_in') return <LoginOutlined />;
    if (e.location_type === 'telehealth') return <VideoCameraOutlined />;
    if (e.location_type === 'phone') return <PhoneOutlined />;
    if (e.location_type === 'member_home') return <HomeOutlined />;
    if (e.status === 'requested' || e.approval_status === 'pending') return <ClockCircleOutlined />;
    if (e.status === 'confirmed') return <CheckOutlined />;
    return null;
  };

  return (
    <div className={cx('cal-tg', `cal-tg-${mode}`, cv.cols(columns.length), hh, rows, secondaryTz && 'has-second-zone', drag && 'is-dragging')} role="region" aria-label="Days and times">
      <div className="cal-tg-head">
        <div className="cal-tg-corner">
          {secondaryTz && <span className="cal-tg-zone">{zoneLabel(secondaryTz, instantAt(firstDay, 720, tz))}</span>}
          {(secondaryTz || tz !== agencyZone) && <span className="cal-tg-zone">{zoneLabel(tz, instantAt(firstDay, 720, tz))}</span>}
        </div>
        <div className="cal-tg-colheads">{columns.map(header)}</div>
      </div>

      <div className={cx('cal-tg-allday', bannerRows === 0 && !hasTasks && 'is-empty')}>
        <div className="cal-tg-corner cal-tg-allday-label">
          {bannerRows > maxCollapsed && (
            <button type="button" className="cal-tg-expand" onClick={() => setAllDayOpen((v) => !v)} aria-expanded={allDayOpen} aria-label={allDayOpen ? 'Show fewer all-day entries' : 'Show all all-day entries'}><Icon name={allDayOpen ? 'up' : 'down'} size={12} /></button>
          )}
        </div>
        <div
          ref={bannerRef} className={cx('cal-tg-banners', cv.num('brows', Math.max(1, (collapsed ? maxCollapsed : bannerRows) + (hasTasks ? 1 : 0))))}
          onDoubleClick={(ev) => {
            if (!(ev.currentTarget as HTMLElement).contains(ev.target as Node) || (ev.target as HTMLElement).closest('.cal-banner, .cal-tg-tasks')) return;
            const c = columns[bannerDayAt(ev.clientX)]!;
            onCreate({ columnKey: c.key, all_day: true, start_date: c.day, end_date: c.day, start_at: instantAt(c.day, 0, tz).toISOString(), end_at: instantAt(addDays(c.day, 1), 0, tz).toISOString(), staff_id: c.staffId ?? undefined, calendar_id: c.calendarId ?? undefined, room_id: c.roomId ?? undefined });
          }}
          onClick={(ev) => {
            if (!(ev.currentTarget as HTMLElement).contains(ev.target as Node) || (ev.target as HTMLElement).closest('.cal-banner, .cal-tg-more, .cal-tg-tasks')) return;
            const c = columns[bannerDayAt(ev.clientX)]!;
            onCreate({ columnKey: c.key, all_day: true, start_date: c.day, end_date: c.day, start_at: instantAt(c.day, 0, tz).toISOString(), end_at: instantAt(addDays(c.day, 1), 0, tz).toISOString(), staff_id: c.staffId ?? undefined, calendar_id: c.calendarId ?? undefined, room_id: c.roomId ?? undefined });
          }}
        >
          {banners.filter((b) => b.row < shownRows).map((b) => {
            const item = b.item as BannerItem;
            const moving = drag?.kind === 'banner' && item.kind === 'event' && drag.event.instance_id === item.event.instance_id && drag.moved;
            const shift = moving ? drag.toDay - drag.fromDay : 0;
            const first = clamp(b.first + shift, 0, columns.length - 1); const last = clamp(b.last + shift, 0, columns.length - 1);
            if (item.kind === 'holiday') {
              return (
                <button type="button" key={`h-${item.holiday.id}`} className={cx('cal-banner cal-banner-holiday', cv.token('success'), cv.col(first + 1), cv.span(last - first + 1), cv.row(b.row + 1))} onClick={() => props.onHolidayOpen?.(item.holiday)} aria-label={`Holiday: ${item.holiday.title}${item.holiday.closed ? ', closed' : ''}`}>
                  <CalendarOutlined /> <span className="cal-banner-title">{item.holiday.title}{item.holiday.closed ? ' (closed)' : ''}</span>
                </button>
              );
            }
            const e = item.event;
            const draggable = canDrag(e);
            return (
              <div
                key={e.instance_id} role="button" tabIndex={0} aria-label={eventLabel(e, look)} {...entryProps(e, look)}
                className={cx('cal-banner', eventClasses(e, look), cv.col(first + 1), cv.span(last - first + 1), cv.row(b.row + 1), b.startsBefore && 'starts-before', b.endsAfter && 'ends-after', moving && 'is-moving', draggable && 'is-draggable')}
                onPointerDown={(ev) => { if (draggable) begin(ev, { kind: 'banner', event: e, fromDay: bannerDayAt(ev.clientX), toDay: bannerDayAt(ev.clientX), moved: false }); }}
                onClick={() => { if (!draggable) onOpen(e); }}
                onKeyDown={(ev) => onEventKey(ev, e)}
              >
                {eventIcon(e)}{!e.all_day && <span className="cal-banner-time">{clock(minuteOf(e.start_at, tz), format, true)}</span>}
                <span className="cal-banner-title">{eventTitle(e)}</span>
              </div>
            );
          })}
          {taskCounts.map((n, i) => (n > 0 ? (
            <button type="button" key={`tasks-${columns[i]!.key}`} className={cx('cal-tg-tasks', cv.col(i + 1), cv.row((collapsed ? maxCollapsed : bannerRows) + 1))} aria-expanded={tasksOpen} onClick={() => setTasksOpen((v) => !v)}>
              {n} {n === 1 ? 'task' : 'tasks'} <Icon name={tasksOpen ? 'up' : 'down'} size={12} />
            </button>
          ) : null))}
          {collapsed && hiddenPerColumn.map((n, i) => (n > 0 ? (
            <button type="button" key={`more-${i}`} className={cx('cal-tg-more', cv.col(i + 1), cv.row(maxCollapsed))} onClick={() => setAllDayOpen(true)}>{n} more</button>
          ) : null))}
        </div>
      </div>

      {props.emptyHint}
      <div ref={scrollRef} className="cal-tg-scroll">
        <div className="cal-tg-body">
          <div className="cal-tg-gutter" aria-hidden>
            {secondaryTz && (
              <div className="cal-tg-hours cal-tg-hours-second">
                {Array.from({ length: 24 }, (_, h) => <div key={h} className="cal-tg-hour">{h > 0 ? timeLabel(h * 60, secondaryTz) : ''}</div>)}
              </div>
            )}
            <div className="cal-tg-hours">
              {Array.from({ length: 24 }, (_, h) => <div key={h} className="cal-tg-hour">{h > 0 ? clock(h * 60, format) : ''}</div>)}
            </div>
          </div>
          <div ref={colsRef} className="cal-tg-cols" tabIndex={0} aria-label="Times. Use the arrow keys to choose one." onKeyDown={(ev) => { if (ev.target !== ev.currentTarget || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(ev.key)) return; ev.preventDefault(); ev.stopPropagation(); const col = Math.max(0, columns.findIndex((c) => c.day === today)); goSlot(col, Math.max(0, Math.ceil(minuteOf(Date.now(), tz) / slotStep) * slotStep)); }}>
            {columns.map((column, colIndex) => {
              const isToday = column.day === today;
              return (
                <div
                  key={column.key} data-col={colIndex} className={cx('cal-tg-col', isToday && 'is-today', dayIndex(column.day) >= 0 && 'is-shown')}
                  onPointerDown={(ev) => onColumnPointerDown(ev, colIndex)}
                  role="group" aria-label={`${mode === 'days' ? `${dayName(column.day)} ${column.day}` : column.title}. Press Enter on a time to add an entry.`}
                >
                  {work(column)}
                  {(props.openSlots ?? []).filter((o) => dayOf(o.start_at, tz) === column.day && o.staff_id === (mode === 'staff' ? column.staffId : mode === 'calendars' ? column.calendar?.staff_id : hoursFor)).map((o) => (
                    <button type="button" key={o.start_at} tabIndex={-1} className={cx('cal-open-slot', cv.top(minuteOf(o.start_at, tz)), cv.dur(minutesBetween(o.start_at, o.end_at)))} aria-label={`Open, ${clock(minuteOf(o.start_at, tz), format)}`} onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={() => onCreate({ columnKey: column.key, all_day: false, start_at: o.start_at, end_at: o.end_at, staff_id: o.staff_id, calendar_id: column.calendarId ?? undefined })}><span>{clock(minuteOf(o.start_at, tz), format, true)}</span></button>
                  ))}
                  {slot?.col === colIndex && <button type="button" ref={slotRef} className={cx('cal-key-slot', cv.top(slot.minute), cv.dur(slotStep))} aria-label={`${mode === 'days' ? dayName(column.day) : column.title}, ${clock(slot.minute, format)}. Press Enter to create.`} onKeyDown={onSlotKey} onPointerDown={(ev) => ev.stopPropagation()} onClick={() => createAt(colIndex, slot.minute)} onBlur={() => setSlot(null)}><span>{clock(slot.minute, format, true)}</span></button>}
                  {segments[colIndex]!.placed.map((p) => {
                    const e = p.item;
                    const draggable = canDrag(e);
                    const resizing = drag?.kind === 'resize' && drag.event.instance_id === e.instance_id && drag.moved && drag.col === colIndex;
                    const moving = drag?.kind === 'move' && drag.event.instance_id === e.instance_id && drag.moved;
                    const end = resizing ? drag.end : p.end;
                    const length = end - p.start;
                    const pixels = (length * hourHeight) / 60;
                    const short = pixels < 40;
                    const detail = chipDetail(e);
                    const person = e.access === 'details' ? memberName(e) : null;
                    const what = person ? e.title || '' : null;
                    const open = visitOpen(e, now);
                    const said = [e.status === 'no_show' ? 'No-show' : open, visitTime(e, tz, format)].filter(Boolean).join(' · ');
                    return (
                      <EntryCard key={`${e.instance_id}-${colIndex}`} event={e} tz={tz} format={format} off={Boolean(drag) || !canHover}>
                      <div
                        id={`ev-${e.instance_id}`} role="button" tabIndex={0} aria-label={eventLabel(e, look)} data-entry={e.instance_id} data-ev={e.instance_id}
                        className={cx('cal-ev', eventClasses(e, look), cv.top(p.start), cv.dur(length), cv.left(p.left), cv.width(p.width), cv.z(p.lane + 1), short && 'is-short', pixels < 60 && 'is-oneline', open && 'is-open', moving && !drag.copy && 'is-moving', draggable && 'is-draggable', p.clippedStart && 'clip-start', p.clippedEnd && 'clip-end')}
                        onPointerDown={(ev) => {
                          if (!draggable) return;
                          if ((ev.target as HTMLElement).closest('.cal-ev-resize')) return;
                          const pt = pointAt(ev.clientX, ev.clientY);
                          begin(ev, { kind: 'move', event: e, fromCol: colIndex, col: colIndex, grabMinute: pt?.minute ?? p.start, delta: 0, moved: false, copy: false });
                        }}
                        onClick={(ev) => { ev.stopPropagation(); if (!draggable) onOpen(e); }}
                        onKeyDown={(ev) => onEventKey(ev, e)}
                        onFocus={() => props.onFocusEvent?.(e)}
                      >
                        <span className="cal-ev-title">{eventIcon(e)} <b>{person ?? eventTitle(e)}</b>{short && what ? <span className="cal-ev-what"> {what}</span> : null}</span>
                        {!short && pixels < 76 && <span className="cal-ev-detail">{said}{what ? ` · ${what}` : ''}</span>}
                        {pixels >= 76 && what && <span className="cal-ev-detail">{what}</span>}
                        {pixels >= 76 && <span className="cal-ev-time">{said}{(e.is_recurring || e.occurrence) && <RetweetOutlined className="cal-ev-repeat" aria-hidden />}</span>}
                        {pixels >= 96 && detail && <span className="cal-ev-detail">{detail}</span>}
                        {draggable && !p.clippedEnd && (
                          <span
                            className="cal-ev-resize" aria-hidden
                            onPointerDown={(ev) => { ev.stopPropagation(); begin(ev, { kind: 'resize', event: e, col: colIndex, end: p.end, moved: false }); }}
                          />
                        )}
                      </div>
                      </EntryCard>
                    );
                  })}
                  {segments[colIndex]!.overflow.map((o) => (
                    <Popover key={`more-${o.start}`} trigger="click" placement="right" classNames={{ root: 'cal-mv-more-pop' }} content={(
                      <div className="cal-mv-daylist">
                        {o.items.map((e) => (
                          <button type="button" key={e.instance_id} className={cx('cal-yv-item', eventClasses(e, look))} onClick={() => onOpen(e)} aria-label={eventLabel(e, look)} {...entryProps(e, look)}>
                            <span className="cal-mv-dot" aria-hidden /><span className="cal-yv-time">{clock(minuteOf(e.start_at, tz), format, true)}</span><span className="cal-yv-title">{eventTitle(e)}</span>
                          </button>
                        ))}
                      </div>
                    )}>
                      <button type="button" className={cx('cal-ev-more', cv.top(o.start), cv.dur(Math.max(o.end - o.start, 30)), cv.left(Math.round(((maxLanes - 1) / maxLanes) * 1000)), cv.width(Math.round(1000 / maxLanes)))} aria-label={`${o.items.length} more ${o.items.length === 1 ? 'entry' : 'entries'} at this time`}>+{o.items.length}</button>
                    </Popover>
                  ))}
                  {isToday && (
                    <div className={cx('cal-now', cv.top(nowMinute))} aria-hidden><span className="cal-now-dot" /></div>
                  )}
                  {!isToday && columns.some((c) => c.day === today) && mode === 'days' && <div className={cx('cal-now cal-now-faint', cv.top(nowMinute))} aria-hidden />}
                  {ghostFor(colIndex)}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {quick?.allDay && (
        <Popover open={Boolean(quickContent)} content={quickContent} trigger={[]} destroyOnHidden onOpenChange={(open) => { if (!open) onQuickClose(); }} classNames={{ root: 'cal-quick-pop' }}>
          <span className="cal-quick-allday-anchor" aria-hidden />
        </Popover>
      )}
    </div>
  );
}
