// The full editor for a calendar entry, with a "Find a time" tab. Everything typed in the quick box
// is carried over. Closing with unsaved changes asks first; a failed save keeps the editor open with
// everything still filled in. Ctrl+S (Cmd+S on a Mac) saves.
import { useSize } from '../../ui/size';
import { AddAuthorization } from '../members/AddAuthorization';
import { BellOutlined, DeleteOutlined, PaperClipOutlined, UploadOutlined, DollarOutlined, CalendarOutlined, ClockCircleOutlined, EnvironmentOutlined, ExclamationCircleOutlined, FileTextOutlined, GlobalOutlined, LockOutlined, PlusOutlined, RetweetOutlined, TeamOutlined, UserOutlined, VideoCameraOutlined, CloseOutlined, CheckCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Collapse, Drawer, Empty, Form, Grid, Input, InputNumber, List, Modal, Radio, Segmented, Select, Skeleton, Space, Switch, Tabs, Tag, Tooltip, Typography, Upload } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { RichTextEditor } from '../../lib/richtext';
import { uploadFile } from '../documents/api';
import { act } from '../cards/data';
import { isLocked, isRepeating, useCalActions } from './actions';
import { calendarApi, errorText, fetchEvent, useCalContext, useFreeBusy } from './api';
import { cv, cx } from './dyncss';
import type { EditorTarget } from './host';
import { buildRule, describe, parseRule, presets, BYDAY, type Rule } from './recurrence';
import { BILLING_FIELDS, EditorFields, missingField, useEditorFields } from './EditorFields';
import { caseDefaults } from './caseDefaults';
import { confirmPast, whenLabel } from './past';
import { ColorSwatches, DayPicker, RecordSelect, RemindersEditor, StaffAvatar, StaffSelect, TimeSelect, ZoneSelect } from './shared';
import { addDays, clock, dayOf, diffDays, instantAt, longDate, minuteOf, shortDate, timeRange, today as todayIn, weekday, zoneLabel, type Day } from './time';
import { Icon } from '../../ui/Icon';
import type { Attendee, CalEvent, Reminder, Scope } from './types';
import { EligibilityMarker } from '../eligibility/Marker';

type Kind = 'appointment' | 'event' | 'out_of_office' | 'focus_time' | 'blocked';
const KINDS: Array<{ value: Kind; label: string }> = [
  { value: 'appointment', label: 'Appointment' }, { value: 'event', label: 'Event' }, { value: 'out_of_office', label: 'Out of office' }, { value: 'focus_time', label: 'Focus time' }, { value: 'blocked', label: 'Blocked time' },
];

interface Values {
  kind: Kind; title: string; calendar_id: string | null; all_day: boolean;
  start_day: Day; start_min: number; end_day: Day; end_min: number; time_zone: string | null; end_time_zone: string | null;
  rrule: string | null; skip_holidays: boolean;
  staff_id: string | null; member_id: string | null; member_ids: string[]; appointment_type_id: string | null; program_id: string | null; episode_id: string | null; authorization_id: string | null;
  location_type: string | null; site_id: string | null; room_id: string | null; resource_ids: string[]; address: string; location_notes: string; telehealth_url: string;
  travel_minutes_before: number | null; travel_minutes_after: number | null; interpreter_needed: boolean; language: string; transportation_needed: boolean;
  is_group: boolean; capacity: number | null;
  /** The status a new appointment starts with. */
  status: string;
  attendees: Attendee[]; guest_permissions: { modify: boolean; invite: boolean; see_guests: boolean };
  color: string | null; visibility: 'default' | 'public' | 'private'; show_as: 'busy' | 'free';
  reminders: Reminder[]; use_default_reminders: boolean; description: string;
  auto_decline: boolean; out_of_office_message: string; time_off_type: string | null;
  attachments: Array<{ name?: string; url?: string; document_id?: string }>;
  /** Billing fields and the agency's own fields, by field key. A field that was never set is left for the server to fill in. */
  more: Record<string, unknown>;
}

/** Services that are given in groups. The domestic violence ones are offered only to people who work with those groups. */
const DV_GROUPS = ['dv_survivor', 'dv_accountability'];
const GROUP_SERVICES = ['parenting_class', 'county_counseling', ...DV_GROUPS, 'bh_plan', 'bh_county', 'bh_ffs'];

/** What a meeting with a partner or an inquiry is about. It is set where the meeting is started. */
const PARTNER_LINKS = ['lead_id', 'opportunity_id', 'contact_id', 'organization_id'];

const asKind = (k: unknown): Kind => (['appointment', 'event', 'out_of_office', 'focus_time', 'blocked'].includes(String(k)) ? (k as Kind) : 'event');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fromEvent(raw: Record<string, any>, tz: string, myCalendar: string | null, me: string, defaultLength = 60): Values {
  // An entry opened with no time (for example "Book visit" on a case) starts at the next half hour and lasts the
  // usual length, so it is never a zero-length entry that cannot be saved.
  let e = raw;
  if (!raw.all_day && !raw.start_at) { const half = 30 * 60_000; const start = new Date(Math.ceil((Date.now() + 60_000) / half) * half); e = { ...raw, start_at: start.toISOString(), end_at: raw.end_at ?? new Date(start.getTime() + defaultLength * 60_000).toISOString() }; }
  else if (!raw.all_day && raw.start_at && !raw.end_at) e = { ...raw, end_at: new Date(new Date(raw.start_at).getTime() + defaultLength * 60_000).toISOString() };
  const allDay = Boolean(e.all_day);
  const startDay = allDay ? (e.start_date as Day | undefined) ?? dayOf(e.start_at ?? Date.now(), tz) : dayOf(e.start_at ?? Date.now(), tz);
  const endDay = allDay ? (e.end_date as Day | undefined) ?? startDay : dayOf(e.end_at ?? e.start_at ?? Date.now(), tz);
  const zone = e.time_zone && e.time_zone !== tz ? (e.time_zone as string) : null;
  const shown = zone ?? tz;
  return {
    kind: asKind(e.kind), title: String(e.title ?? ''), calendar_id: (e.calendar_id as string) ?? myCalendar, all_day: allDay,
    start_day: startDay, start_min: allDay ? 9 * 60 : minuteOf(e.start_at ?? Date.now(), shown), end_day: endDay, end_min: allDay ? 10 * 60 : minuteOf(e.end_at ?? e.start_at ?? Date.now(), (e.end_time_zone as string | null) ?? shown) || (allDay ? 600 : 0),
    time_zone: zone, end_time_zone: e.end_time_zone && e.end_time_zone !== (zone ?? tz) ? (e.end_time_zone as string) : null,
    rrule: (e.rrule as string | null) ?? null, skip_holidays: Boolean(e.skip_holidays),
    staff_id: (e.staff_id as string | null) ?? me, member_id: (e.member_id as string | null) ?? null, member_ids: ((e.member_ids as string[] | null) ?? []).filter((m) => m !== e.member_id),
    appointment_type_id: (e.appointment_type_id as string | null) ?? null, program_id: (e.program_id as string | null) ?? null, episode_id: (e.episode_id as string | null) ?? null, authorization_id: (e.authorization_id as string | null) ?? null,
    location_type: (e.location_type as string | null) ?? null, site_id: (e.site_id as string | null) ?? null, room_id: (e.room_id as string | null) ?? null, resource_ids: (e.resource_ids as string[] | null) ?? [],
    address: String(e.address ?? ''), location_notes: String(e.location_notes ?? ''), telehealth_url: String(e.telehealth_url ?? ''),
    travel_minutes_before: (e.travel_minutes_before as number | null) ?? null, travel_minutes_after: (e.travel_minutes_after as number | null) ?? null,
    interpreter_needed: Boolean(e.interpreter_needed), language: String(e.language ?? ''), transportation_needed: Boolean(e.transportation_needed),
    is_group: Boolean(e.is_group), capacity: (e.capacity as number | null) ?? null,
    status: (e.status as string | null) ?? 'scheduled',
    attendees: ((e.attendees as Attendee[] | null) ?? []), guest_permissions: { modify: false, invite: true, see_guests: true, ...((e.guest_permissions as object) ?? {}) },
    color: (e.color as string | null) ?? null, visibility: ((e.visibility as Values['visibility']) ?? 'default'), show_as: ((e.show_as as Values['show_as']) ?? (e.kind === 'out_of_office' ? 'busy' : 'busy')),
    reminders: (e.reminders as Reminder[] | null) ?? [], use_default_reminders: e.use_default_reminders !== false && !((e.reminders as Reminder[] | null)?.length),
    description: String(e.description ?? ''), auto_decline: e.auto_decline !== false && e.kind === 'out_of_office', out_of_office_message: String(e.out_of_office_message ?? ''), time_off_type: (e.time_off_type as string | null) ?? null, attachments: (e.attachments as Values['attachments'] | null) ?? [], more: Object.fromEntries(Object.entries(e).filter(([k, x]) => (BILLING_FIELDS.includes(k) || PARTNER_LINKS.includes(k) || k === 'open_registration' || k === 'group_service' || k.startsWith('c_')) && x !== null && x !== undefined)),
  };
}

export function EventEditor({ target, onClose }: { target: EditorTarget; onClose: () => void }) {
  const { boot, tz } = useCalContext();
  const screens = Grid.useBreakpoint();
  const phone = useSize() === 'phone';
  const isEdit = 'eventId' in target && !target.duplicate;
  const [loaded, setLoaded] = useState<{ event: CalEvent | null; series: { rrule: string; description: string } | null } | null>('draft' in target ? { event: null, series: null } : null);
  const [loadError, setLoadError] = useState<unknown>(null);
  useEffect(() => {
    if (!('eventId' in target)) return;
    fetchEvent(target.eventId).then((r) => setLoaded({ event: r.event, series: r.series })).catch(setLoadError);
  }, [target]);
  const initial = useMemo<Values | null>(() => {
    if (!boot || !loaded) return null;
    const me = boot.me.id;
    if ('draft' in target) return fromEvent(target.draft as Partial<CalEvent>, tz, boot.me.calendar_id, me, boot.settings.default_duration ?? 60);
    if (!loaded.event) return null;
    const v = fromEvent({ ...loaded.event, rrule: loaded.series?.rrule ?? loaded.event.rrule }, tz, boot.me.calendar_id, me);
    if ('duplicate' in target && target.duplicate) { v.title = v.title ? `${v.title}` : ''; v.rrule = null; }
    return v;
  }, [boot, loaded, target, tz]);

  const body = loadError ? <Alert type="error" showIcon title="Could not open this entry" description={errorText(loadError)} /> : !initial ? <Skeleton active paragraph={{ rows: 10 }} /> : (
    <EditorForm initial={initial} event={isEdit ? loaded?.event ?? null : null} duplicateOf={'duplicate' in target && target.duplicate ? loaded?.event ?? null : null} autoTime={'draft' in target && Boolean((target.draft as Record<string, unknown>)._auto)} noTime={'draft' in target && !(target.draft as Record<string, unknown>).start_at && !(target.draft as Record<string, unknown>).all_day} startTab={'draft' in target && ((target.draft as Record<string, unknown>)._tab === 'find' || target.tab === 'find') ? 'find' : 'details'} memberLabel={'draft' in target ? (target.draft as Record<string, unknown>)._memberName as string | undefined : undefined} onClose={onClose} />
  );
  return (
    <Drawer open placement="right" size={screens.lg ? 640 : phone ? '100%' : '90%'} closable={false} onClose={() => document.dispatchEvent(new CustomEvent('cal-editor-close'))} destroyOnHidden className="cal-editor-drawer" title={null}>
      {body}
    </Drawer>
  );
}

function EditorForm({ initial, event, duplicateOf, startTab, noTime, autoTime, memberLabel, onClose }: { autoTime?: boolean; initial: Values; event: CalEvent | null; duplicateOf: CalEvent | null; startTab: 'details' | 'find'; noTime?: boolean; memberLabel?: string; onClose: () => void }) {
  const { boot, tz, format, typeById, calendarById } = useCalContext();
  const { picklist, can } = useMeta();
  const actions = useCalActions();
  const { modal } = App.useApp();
  const fields = useEditorFields();
  const phone = useSize() === 'phone';
  // An end that a person chose stays when the kind of appointment is chosen after it.
  const endTyped = useRef(false);
  const [v, setV] = useState<Values>(initial);
  const [start, setStartOf] = useState<Values>(initial);
  const [tab, setTab] = useState<'details' | 'find'>(startTab);
  const [moreOpen, setMoreOpen] = useState(false);
  const [otherDay, setOtherDay] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notify, setNotify] = useState(false);
  const [notifyNote, setNotifyNote] = useState('');
  const [labels, setLabels] = useState<Record<string, string>>(() => ({ ...(event?._labels?.member_id && event.member_id ? { [event.member_id]: event._labels.member_id } : {}), ...(memberLabel && initial.member_id ? { [initial.member_id]: memberLabel } : {}) }));
  const [zones, setZones] = useState(Boolean(initial.time_zone || initial.end_time_zone));
  const [customOpen, setCustomOpen] = useState(false);
  const [guestEmail, setGuestEmail] = useState('');
  const dirty = JSON.stringify(v) !== JSON.stringify(start);
  const set = useCallback(<K extends keyof Values>(key: K, value: Values[K]) => setV((old) => ({ ...old, [key]: value })), []);
  // A message about what was typed goes as soon as something is changed: it may no longer be true.
  useEffect(() => setError(null), [v]);
  const patch = useCallback((p: Partial<Values>) => setV((old) => ({ ...old, ...p })), []);
  const titleRef = useRef<HTMLInputElement>(null);
  // An appointment begins with its member, an entry of another kind with its title.
  useEffect(() => { if (!event && initial.kind !== 'appointment') window.setTimeout(() => titleRef.current?.focus(), 120); }, [event, initial.kind]);

  const shownTz = v.time_zone ?? tz;
  const startAt = instantAt(v.start_day, v.start_min, shownTz);
  // On the night clocks go back an end such as 1:30 AM comes twice: the one after the start is meant.
  const firstEnd = instantAt(v.end_day, v.end_min, v.end_time_zone ?? shownTz); const secondEnd = new Date(firstEnd.getTime() + 3_600_000);
  const endAt = firstEnd <= startAt && minuteOf(secondEnd, v.end_time_zone ?? shownTz) === v.end_min ? secondEnd : firstEnd;
  // A time that nobody chose moves to the first one that is free, so that a new visit never opens in a conflict.
  useEffect(() => {
    if (!autoTime || initial.kind !== 'appointment' || !initial.staff_id) return;
    const from = instantAt(initial.start_day, initial.start_min, tz);
    const length = (instantAt(initial.end_day, initial.end_min, tz).getTime() - from.getTime()) / 60000;
    let gone = false;
    void calendarApi.findTime({ from: from.toISOString(), to: instantAt(addDays(initial.start_day, 14), 0, tz).toISOString(), duration_minutes: length, required_staff_ids: [initial.staff_id], limit: 1 }).then((r) => {
      const free = r.suggestions[0];
      if (gone || !free) return;
      const times = { start_day: dayOf(free.start_at, tz), start_min: minuteOf(free.start_at, tz), end_day: dayOf(free.end_at, tz), end_min: minuteOf(free.end_at, tz) };
      setStartOf((o) => ({ ...o, ...times }));
      setV((o) => (o.start_day === initial.start_day && o.start_min === initial.start_min ? { ...o, ...times } : o));
    }).catch(() => undefined);
    return () => { gone = true; };
  }, [autoTime, initial, tz]);
  const backwards = !v.all_day ? endAt.getTime() <= startAt.getTime() : v.end_day < v.start_day;
  const type = v.appointment_type_id ? typeById.get(v.appointment_type_id) : undefined;
  const { hidden, named, needed } = fields;
  // Where the appointment type names who and where it is for, only those are offered. What is already chosen stays listed, with its warning.
  const allowed = (list: string[] | null | undefined, id: string, chosen: string | null) => !isAppt || !list?.length || list.includes(id) || id === chosen;
  const only = (list: string[] | null | undefined, chosen: string | null) => (isAppt && list?.length ? [{ field: 'id', op: 'in', value: chosen ? [...list, chosen] : list }] : undefined);
  const isAppt = v.kind === 'appointment';
  const writable = (boot?.calendars ?? []).filter((c) => (c.level === 'edit' || c.level === 'manage' || c.is_mine) && c.type !== 'external' && c.type !== 'holiday');
  const canSeeMembers = can('member.view');
  const groupServices = (picklist('plan_service')?.options ?? []).filter((s) => GROUP_SERVICES.includes(s.value) && (can('dv.roster') || !DV_GROUPS.includes(s.value))).map((s) => ({ value: s.value, label: s.label }));
  // The entry moves to the calendar of the person it is for, unless it is on a shared or room calendar.
  const forStaff = (id: string): Partial<Values> => {
    const own = boot?.staff.find((p) => p.id === id)?.calendar_id;
    return { staff_id: id, ...(own && (!v.calendar_id || calendarById.get(v.calendar_id)?.type === 'personal') ? { calendar_id: own } : {}) };
  };

  // ----- What is sent -----
  const payload = useCallback((): Record<string, unknown> => {
    const p: Record<string, unknown> = {
      kind: v.kind, title: v.title.trim() || (isAppt ? type?.name ?? '' : ''), calendar_id: v.calendar_id, all_day: v.all_day,
      color: v.color, visibility: v.visibility, show_as: v.show_as, description: v.description || null,
      reminders: v.use_default_reminders ? [] : v.reminders, use_default_reminders: v.use_default_reminders,
      rrule: v.rrule, skip_holidays: v.rrule ? v.skip_holidays : false,
      attendees: v.attendees, guest_permissions: v.guest_permissions, staff_id: v.staff_id, attachments: v.attachments,
    };
    if (v.all_day) Object.assign(p, { start_date: v.start_day, end_date: v.end_day < v.start_day ? v.start_day : v.end_day, start_at: instantAt(v.start_day, 0, tz).toISOString(), end_at: instantAt(addDays(v.end_day < v.start_day ? v.start_day : v.end_day, 1), 0, tz).toISOString() });
    else Object.assign(p, { start_at: startAt.toISOString(), end_at: endAt.toISOString(), time_zone: v.time_zone, end_time_zone: v.end_time_zone });
    if (isAppt || v.kind === 'event') Object.assign(p, {
      location_type: v.location_type, site_id: v.site_id, room_id: v.room_id, resource_ids: v.resource_ids, address: v.address || null, location_notes: v.location_notes || null,
      telehealth_url: v.telehealth_url || null, travel_minutes_before: v.travel_minutes_before, travel_minutes_after: v.travel_minutes_after,
    });
    if (isAppt) Object.assign(p, {
      member_id: v.member_id, member_ids: v.member_ids.length ? [v.member_id, ...v.member_ids].filter(Boolean) : [], appointment_type_id: v.appointment_type_id, program_id: v.program_id, episode_id: v.episode_id,
      authorization_id: v.authorization_id,
      // Left unticked on a new appointment, these two come from the member's chart.
      interpreter_needed: v.interpreter_needed || (event ? false : undefined), language: v.language || (event ? null : undefined), transportation_needed: v.transportation_needed || (event ? false : undefined),
      is_group: v.is_group, capacity: v.is_group ? v.capacity : null,
      ...(event ? {} : { status: v.status }),
    });
    if (isAppt) Object.assign(p, v.more);
    else Object.assign(p, Object.fromEntries(Object.entries(v.more).filter(([k]) => !BILLING_FIELDS.includes(k))));
    if (v.kind === 'out_of_office') Object.assign(p, { auto_decline: v.auto_decline, out_of_office_message: v.out_of_office_message || null, time_off_type: v.time_off_type });
    return p;
  }, [v, isAppt, type, tz, startAt, endAt]);

  // Live check for warnings while editing.
  const checkBody = (isAppt || v.kind === 'event') && !backwards ? payload() : null;
  const checkKey = checkBody ? JSON.stringify([checkBody.start_at, checkBody.end_at, checkBody.staff_id, checkBody.member_id, checkBody.room_id, checkBody.rrule, checkBody.appointment_type_id, checkBody.authorization_id, checkBody.service_code, (checkBody.attendees as Attendee[]).map((a) => a.user_id)]) : null;
  const [debouncedKey, setDebouncedKey] = useState(checkKey);
  useEffect(() => { const t = window.setTimeout(() => setDebouncedKey(checkKey), 500); return () => window.clearTimeout(t); }, [checkKey]);
  const conflicts = useQuery({
    queryKey: ['cal', 'editor-check', debouncedKey, event?.instance_id],
    queryFn: () => calendarApi.conflicts(checkBody!, event?.id, event?.occurrence),
    enabled: Boolean(debouncedKey) && debouncedKey === checkKey,
    staleTime: 15_000,
  });

  // ----- Save -----
  const save = async () => {
    if (saving) return;
    setError(null);
    if (backwards) { setError('End must be after start.'); return; }
    if (v.kind === 'event' && !v.title.trim()) { setError('Title is required.'); titleRef.current?.focus(); return; }
    if (v.kind === 'out_of_office' && !v.time_off_type) { setError('Time off type is required.'); return; }
    if (isAppt && !v.member_id && !v.is_group) { setError('Member is required for an appointment. Use Event for a meeting without a member.'); return; }
    const empty = missingField([...(isAppt ? fields.billing : []), ...fields.custom], v.more) ?? (isAppt ? missingField(fields.required, v as unknown as Record<string, unknown>) : undefined);
    if (empty) { setTab('details'); setMoreOpen(true); setError(`${empty.label} is required.`); window.setTimeout(() => document.getElementById(`ev-${empty.key}`)?.scrollIntoView({ block: 'center' }), 50); return; }
    // A new appointment in the past, or one moved into the past, is usually a wrong date. Ask once; late entries are still allowed.
    const movedIntoPast = isAppt && !v.all_day && startAt.getTime() < Date.now() && (!event || new Date(String(event.start_at)).getTime() !== startAt.getTime());
    if (movedIntoPast && !(await confirmPast(modal, whenLabel(startAt, shownTz, format)))) return;
    setSaving(true);
    try {
      let scope: Scope | undefined;
      if (event && isRepeating(event)) {
        const picked = await actions.askScope(event, 'change');
        if (!picked) { setSaving(false); return; }
        scope = picked;
      }
      const body = payload();
      const changed = event ? Object.fromEntries(Object.entries(body).filter(([k, val]) => JSON.stringify(val ?? null) !== JSON.stringify((event as Record<string, unknown>)[k] ?? null) || k === 'start_at' || k === 'end_at')) : body;
      if (scope === 'this') delete changed.rrule;
      const result = await actions.run({
        request: (extra) => (event
          ? calendarApi.update(event.instance_id, changed, { ...extra, scope, version: event.version, notify, ...(notifyNote ? { notify_note: notifyNote } as never : {}) })
          : calendarApi.create(body, { ...extra, notify })),
        done: event ? 'Saved' : `${KINDS.find((k) => k.value === v.kind)?.label ?? 'Entry'} saved`,
        canSkip: Boolean(v.rrule) && (!event || scope !== 'this'),
      });
      if (result) onClose();
      else setError('Not saved. Check the message above.');
    } catch (e) { setError(errorText(e)); } finally { setSaving(false); }
  };
  const close = useCallback(() => {
    if (!dirty) { onClose(); return; }
    modal.confirm({ title: 'Discard unsaved changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose });
  }, [dirty, modal, onClose]);
  useEffect(() => { const h = () => close(); document.addEventListener('cal-editor-close', h); return () => document.removeEventListener('cal-editor-close', h); }, [close]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [dirty]);

  // ----- Pieces -----
  // Moving the start moves the end with it, so that the length stays.
  const setStart = (day: Day, min: number) => {
    const length = (endAt.getTime() - startAt.getTime()) / 60000;
    const next = instantAt(day, min, shownTz);
    const end = new Date(next.getTime() + (length > 0 ? length : type?.default_duration ?? boot?.settings.default_duration ?? 60) * 60000);
    patch({ start_day: day, start_min: min, end_day: dayOf(end, v.end_time_zone ?? shownTz), end_min: minuteOf(end, v.end_time_zone ?? shownTz) });
  };
  // Whether the end is less than a day after the start: its list then counts from the start, and offers the next day by name.
  const endsWithinADay = v.end_day === v.start_day || (v.end_day === addDays(v.start_day, 1) && v.end_min <= v.start_min);
  const repeatOptions = [{ value: '', label: 'Does not repeat' }, ...presets(v.start_day), ...(v.rrule && !presets(v.start_day).some((p) => p.value === v.rrule) ? [{ value: v.rrule, label: describe(v.rrule, v.start_day) }] : []), { value: '__custom', label: 'Custom…' }];
  const preview = useQuery({ queryKey: ['cal', 'rrule-preview', v.rrule, startAt.toISOString(), shownTz], queryFn: () => calendarApi.recurrencePreview(v.rrule!, startAt.toISOString(), shownTz, 6), enabled: Boolean(v.rrule), staleTime: 60_000 });
  // How many visits the series makes, and how many the authorization covers.
  const seriesInput = v.rrule && isAppt && !backwards ? { rrule: v.rrule, start_at: startAt.toISOString(), end_at: endAt.toISOString(), time_zone: shownTz, ...(v.authorization_id ? { authorization_id: v.authorization_id } : {}), ...(event ? { event_id: event.id } : {}), ...(typeof v.more.service_code === 'string' && v.more.service_code ? { service_code: v.more.service_code } : {}) } : null;
  const seriesCheck = useQuery({ queryKey: ['cal', 'series-check', seriesInput], queryFn: () => act<{ skipped: string | null; fit: { visits: number; last_day: string | null; stopped_by: string | null; text: string } | null }>('check_series', seriesInput!), enabled: Boolean(seriesInput), staleTime: 30_000 });
  const listOpts = (name: string) => (picklist(name)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const types = (boot?.appointment_types ?? []).filter((t) => !t.allowed_staff?.length || !v.staff_id || t.allowed_staff.includes(v.staff_id) || t.id === v.appointment_type_id);
  const rooms = (boot?.resources ?? []).filter((r) => !v.site_id || !r.site_id || r.site_id === v.site_id);
  const addEmailGuest = () => {
    const email = guestEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
    if (v.attendees.some((a) => a.email?.toLowerCase() === email)) { setGuestEmail(''); return; }
    set('attendees', [...v.attendees, { type: 'guest', email, rsvp: null, optional: false }]);
    setGuestEmail('');
  };
  const staffGuests = v.attendees.filter((a) => a.type === 'staff').map((a) => a.user_id!).filter(Boolean);
  // Each colleague on a visit can have a role (the person the visit is "with" leads it).
  const staffRoles = (picklist('appointment_staff_role')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  // An entry opened without a time stands at the next half hour, which nobody chose: nothing is said against that time until the person picks one. The save still asks.
  const unchosen = Boolean(noTime) && v.start_day === initial.start_day && v.start_min === initial.start_min;
  const warnings = unchosen ? [] : conflicts.data?.warnings ?? [];
  // A conflict that this person may not override stops the save, so the button says so by itself.
  const blocked = warnings.length > 0 && !warnings.every((w) => w.ask) && (conflicts.data?.can_override === false || boot?.me.can_override_conflicts === false);
  const hasMemberOrGuests = Boolean(v.member_id) || v.attendees.length > 0;

  const clash = warnings.length > 0 && (
    <Alert type="warning" showIcon icon={<ExclamationCircleOutlined />} className="cal-editor-alert" action={<Button type="link" size="small" onClick={() => setTab('find')}>Find a time</Button>} title={warnings.length === 1 ? warnings[0]!.message : `${warnings.length} scheduling warnings`}
      description={warnings.every((w) => w.ask) ? undefined : warnings.length > 1 ? <ul className="cal-editor-warnlist">{warnings.slice(0, 8).map((w, i) => <li key={i}>{w.occurrence ? <strong>{shortDate(`${w.occurrence.slice(0, 4)}-${w.occurrence.slice(4, 6)}-${w.occurrence.slice(6, 8)}`)}: </strong> : null}{w.message}</li>)}{warnings.length > 8 && <li>{warnings.length - 8} more</li>}</ul> : (conflicts.data?.can_override === false || boot?.me.can_override_conflicts === false ? 'You can’t save over this conflict. Select another time.' : 'You can still save. You will be asked for a reason.')}
    />
  );
  const details = (
    <div className="cal-editor-one">
      <div className="cal-editor-main">
        {isAppt && (
          <Field icon={<UserOutlined />} label="Member">
            {canSeeMembers ? (
              <>
                {v.member_id && !v.is_group && <EligibilityMarker memberId={v.member_id} />}
                <RecordSelect canAdd purpose="booking" object="member" value={v.member_id} label={v.member_id ? labels[v.member_id] : null} placeholder="Search members" onChange={(id: never) => {
                  patch({ member_id: id, authorization_id: null, episode_id: null });
                  // Start from the member's case: episode, program, authorization for the date and the lead care manager.
                  if (id) void caseDefaults(id as string, v.start_day).then((d) => patch({ episode_id: d.episodeId, ...(d.programId && !v.program_id ? { program_id: d.programId } : {}), authorization_id: d.authorizationId, ...(d.careManagerId && v.staff_id === boot?.me.id && boot?.staff.some((p) => p.id === d.careManagerId) ? forStaff(d.careManagerId) : {}) })).catch(() => undefined);
                }} onLabel={(id, name) => setLabels((l) => ({ ...l, [id]: name }))} />
                {v.member_id && <MemberContext memberId={v.member_id} eventId={event?.id} day={v.start_day} />}
                {(v.member_ids.length > 0 || v.member_id) && (
                  <Collapse ghost size="small" className="cal-editor-collapse" defaultActiveKey={v.member_ids.length ? ['others'] : []} items={[{ key: 'others', label: 'Other members', children: <RecordSelect purpose="booking" object="member" multiple value={v.member_ids} labels={{ ...labels, ...(event?._labels?.members ?? {}) as Record<string, string> }} placeholder="Add other members" onChange={(ids: never) => set('member_ids', ids)} onLabel={(id, name) => setLabels((l) => ({ ...l, [id]: name }))} /> }]} />
                )}
              </>
            ) : <Typography.Text type="secondary">No access to member records</Typography.Text>}
          </Field>
        )}
        {isAppt && (
          <Field icon={<FileTextOutlined />} label="Appointment type">
            <Select
              className="ss-full" allowClear placeholder="Select type" value={v.appointment_type_id ?? undefined} showSearch={{ optionFilterProp: 'label' }} aria-label="Appointment type"
              options={types.map((t) => ({ value: t.id, label: `${t.name} · ${t.default_duration} min` }))}
              notFoundContent="No appointment types"
              onChange={(id) => {
                const t = id ? typeById.get(id) : undefined;
                const end = t && !endTyped.current ? new Date(startAt.getTime() + t.default_duration * 60000) : endAt;
                patch({ appointment_type_id: id ?? null, end_day: dayOf(end, shownTz), end_min: minuteOf(end, shownTz), location_type: v.location_type ?? t?.default_location_type ?? null, is_group: t?.group_allowed ? v.is_group : false, capacity: v.capacity ?? t?.capacity ?? null });
              }}
            />
            {type && <Typography.Text type="secondary" className="cal-note">{[type.service_code && `Service code ${type.service_code}`, type.place_of_service && `Place of service ${type.place_of_service}`, (type.buffer_before || type.buffer_after) && `Buffer ${type.buffer_before ?? 0}/${type.buffer_after ?? 0} min`, type.requires_authorization && 'Requires authorization'].filter(Boolean).join(' · ')}</Typography.Text>}
            {v.member_id && (
              <div className="cal-editor-pair">
                {!hidden('authorization_id') && <RecordSelect object="authorization" value={v.authorization_id} label={event?._labels ? null : null} placeholder={type?.requires_authorization || needed('authorization_id') ? `${named('authorization_id', 'Authorization')} (required)` : named('authorization_id', 'Authorization')} filters={[{ field: 'member_id', op: 'eq', value: v.member_id }]} onChange={(id: never) => set('authorization_id', id)} />}
                <RecordSelect object="program" value={v.program_id} label={event?._labels?.program_id ?? null} placeholder="Program" filters={only(type?.allowed_programs, v.program_id)} onChange={(id: never) => set('program_id', id)} />
              </div>
            )}
            {v.member_id && !v.authorization_id && (
              <div className="cal-note"><AddAuthorization memberId={v.member_id} /></div>
            )}
            {type?.group_allowed && (
              <Space wrap className="ss-gap-top">
                <Switch checked={v.is_group} onChange={(on) => set('is_group', on)} /> <span>Group session</span>
                {v.is_group && <InputNumber min={1} max={500} value={v.capacity ?? undefined} onChange={(n) => set('capacity', n ?? null)} addonBefore="Capacity" aria-label="Capacity" />}
                {v.is_group && !DV_GROUPS.includes(String(v.more.group_service)) && <Checkbox checked={v.more.open_registration === true} onChange={(e) => set('more', { ...v.more, open_registration: e.target.checked })}>Members can sign up in the member website</Checkbox>}
              </Space>
            )}
            {type?.group_allowed && v.is_group && (
              <div className="cal-editor-pair ss-gap-top">
                <Select allowClear placeholder="Group service" aria-label="Group service" value={(v.more.group_service as string | null) ?? undefined} options={groupServices}
                  onChange={(s) => set('more', { ...v.more, group_service: s ?? null, ...(DV_GROUPS.includes(String(s)) ? { open_registration: false } : {}) })} />
                {!v.member_id && <RecordSelect object="program" value={v.program_id} label={event?._labels?.program_id ?? null} placeholder="Program" onChange={(id: never) => set('program_id', id)} />}
              </div>
            )}
          </Field>
        )}
        <Field icon={<CalendarOutlined />} label="Date and time">
          {clash}
          <div className="cal-editor-when">
            <DayPicker value={v.start_day} onChange={(d) => d && (v.all_day ? patch({ start_day: d, end_day: addDays(d, Math.max(0, diffDays(v.start_day, v.end_day))) }) : setStart(d, v.start_min))} className="cal-editor-date" ariaLabel="Start date" />
            {!v.all_day && <TimeSelect label="Start time" format={format} day={v.start_day} tz={shownTz} value={v.start_min} onChange={(m) => setStart(v.start_day, m)} />}
            <span className="cal-editor-to">to</span>
            {!v.all_day && <TimeSelect label="End time" format={format} day={v.start_day} tz={v.end_time_zone ?? shownTz} value={endsWithinADay && v.end_day !== v.start_day ? v.end_min + 1440 : v.end_min} from={endsWithinADay ? v.start_min : undefined} onChange={(m) => { endTyped.current = true; patch({ end_min: m % 1440, ...(endsWithinADay ? { end_day: m >= 1440 ? addDays(v.start_day, 1) : v.start_day } : {}) }); }} />}
            {(v.all_day || v.end_day !== v.start_day || otherDay) && <DayPicker value={v.end_day} min={v.start_day} onChange={(d) => d && set('end_day', d)} className="cal-editor-date" ariaLabel="End date" />}
          </div>
          <Space wrap className="cal-editor-when-opts">
            {v.kind !== 'appointment' && <Checkbox checked={v.all_day} onChange={(e) => patch(e.target.checked ? { all_day: true } : { all_day: false, start_min: 9 * 60, end_min: 10 * 60, end_day: v.start_day })}>All day</Checkbox>}
            {!isAppt && !v.all_day && v.end_day === v.start_day && !otherDay && <Button type="link" size="small" className="cal-link-button" onClick={() => setOtherDay(true)}>Ends on another day</Button>}
            {!v.all_day && <Button type="link" size="small" icon={<GlobalOutlined />} className="cal-link-button" onClick={() => setZones(!zones)}>{zones ? 'Hide time zones' : 'Time zone'}</Button>}
            <Select
              aria-label="Repeat" className="cal-editor-repeat" value={v.rrule ?? ''} options={repeatOptions} popupMatchSelectWidth={false}
              onChange={(value) => { if (value === '__custom') setCustomOpen(true); else set('rrule', value || null); }} disabled={Boolean(event && !isRepeating(event) && event.is_exception)}
              prefix={<RetweetOutlined />}
            />
          </Space>
          {backwards && <Typography.Text type="danger">End must be after start.</Typography.Text>}
          {!v.all_day && clockNote(v.start_day, v.start_min, startAt, shownTz, format) && <Typography.Text type="warning" className="cal-note">{clockNote(v.start_day, v.start_min, startAt, shownTz, format)}</Typography.Text>}
          {!v.all_day && (v.time_zone ?? tz) !== tz && <Typography.Text type="secondary" className="cal-note">Times are in {zoneLabel(shownTz, startAt)}. Your time: {shortDate(dayOf(startAt, tz))}, {timeRange(startAt, endAt, tz, format)}</Typography.Text>}
          {zones && !v.all_day && (
            <div className="cal-editor-zones">
              <label className="cal-editor-zone"><span>Start time zone</span><ZoneSelect value={v.time_zone ?? tz} onChange={(z) => patch({ time_zone: z === tz ? null : z })} /></label>
              <label className="cal-editor-zone"><span>End time zone</span><ZoneSelect value={v.end_time_zone ?? v.time_zone ?? tz} onChange={(z) => patch({ end_time_zone: z === (v.time_zone ?? tz) ? null : z })} /></label>
            </div>
          )}
          {v.rrule && (
            <div className="cal-editor-repeat-preview">
              <Typography.Text type="secondary">{preview.data?.description ?? describe(v.rrule, v.start_day)}{preview.data?.occurrences?.length ? `. Next: ${preview.data.occurrences.slice(0, 4).map((o) => shortDate(dayOf(o.start_at, shownTz))).join(', ')}${preview.data.ends ? '' : '…'}` : ''}</Typography.Text>
              {seriesCheck.data?.skipped && <Typography.Text type="secondary" className="cal-note">{seriesCheck.data.skipped}</Typography.Text>}
              {seriesCheck.data?.fit && <Typography.Text type={seriesCheck.data.fit.stopped_by ? 'warning' : 'secondary'} className="cal-note">{seriesCheck.data.fit.text}{seriesCheck.data.fit.stopped_by && seriesCheck.data.fit.last_day ? <> <Button type="link" size="small" className="cal-link-button" onClick={() => { const r = parseRule(v.rrule); if (r) set('rrule', buildRule({ ...r, ends: 'until', until: seriesCheck.data!.fit!.last_day, count: null } as Rule)); }}>End on {shortDate(seriesCheck.data.fit.last_day, true)}</Button></> : null}</Typography.Text>}
              <Space wrap>
                <Checkbox checked={v.skip_holidays} onChange={(e) => set('skip_holidays', e.target.checked)}>Skip agency holidays</Checkbox>
                {isAppt && v.rrule && v.authorization_id && <Typography.Text type="secondary" className="cal-note">Visits stop when the authorization ends.</Typography.Text>}
              </Space>
            </div>
          )}
        </Field>
        {(isAppt || v.kind === 'event') && (
          <Field icon={<EnvironmentOutlined />} label="Location">
            <Select
              className="ss-full" value={v.location_type ?? 'none'} onChange={(val) => set('location_type', val === 'none' ? null : String(val))} aria-label="Location type"
              options={[{ value: 'none', label: 'Not set' }, ...listOpts('event_location_type').filter((o) => isAppt || ['site', 'telehealth', 'phone', 'address'].includes(o.value))]}
            />
            {(v.location_type === 'site' || (!v.location_type && Boolean(v.site_id || v.room_id))) && (
              <div className="cal-editor-pair">
                <Select className="ss-full" allowClear placeholder="Site" value={v.site_id ?? undefined} onChange={(id) => patch({ site_id: id ?? null, room_id: null })} options={(boot?.sites ?? []).filter((s) => allowed(type?.allowed_sites, s.id, v.site_id)).map((s) => ({ value: s.id, label: s.name }))} aria-label="Site" />
                <Select className="ss-full" allowClear placeholder="Room" value={v.room_id ?? undefined} onChange={(id) => set('room_id', id ?? null)} options={rooms.filter((r) => allowed(type?.allowed_rooms, r.id, v.room_id)).map((r) => ({ value: r.id, label: `${r.name}${r.capacity ? ` (${r.capacity})` : ''}` }))} aria-label="Room" />
              </div>
            )}
            {['address', 'community', 'member_home'].includes(v.location_type ?? '') && <Input placeholder={v.location_type === 'member_home' ? "Address (uses member record if empty)" : 'Address'} value={v.address} onChange={(e) => set('address', e.target.value)} maxLength={300} aria-label="Address" className="ss-gap-top" />}
            {v.location_type === 'telehealth' && <Input prefix={<VideoCameraOutlined />} placeholder="Video link" value={v.telehealth_url} onChange={(e) => set('telehealth_url', e.target.value)} maxLength={500} aria-label="Video link" className="ss-gap-top" />}
            {(boot?.resources ?? []).length > 0 && (
              <Select mode="multiple" className="ss-full ss-gap-top" allowClear placeholder="Equipment or vehicles" value={v.resource_ids} onChange={(ids) => set('resource_ids', ids)} options={(boot?.resources ?? []).filter((r) => r.id !== v.room_id).map((r) => ({ value: r.id, label: `${r.name}${r.type ? ` · ${r.type}` : ''}` }))} aria-label="Equipment or vehicles" maxTagCount="responsive" />
            )}
            {['member_home', 'community', 'address'].includes(v.location_type ?? '') && (
              <div className="cal-travel ss-gap-top">
                <InputNumber min={0} max={240} value={v.travel_minutes_before ?? undefined} onChange={(n) => set('travel_minutes_before', n ?? null)} addonBefore="Travel before" addonAfter="min" aria-label="Travel minutes before" />
                <InputNumber min={0} max={240} value={v.travel_minutes_after ?? undefined} onChange={(n) => set('travel_minutes_after', n ?? null)} addonBefore="Travel after" addonAfter="min" aria-label="Travel minutes after" />
              </div>
            )}
            <Input.TextArea placeholder="Location notes" value={v.location_notes} onChange={(e) => set('location_notes', e.target.value)} autoSize={{ minRows: 1, maxRows: 3 }} maxLength={500} aria-label="Location notes" className="ss-gap-top" />
            {isAppt && (
              <Space wrap className="ss-gap-top">
                <Checkbox checked={v.interpreter_needed} onChange={(e) => set('interpreter_needed', e.target.checked)}>Interpreter needed</Checkbox>
                {v.interpreter_needed && <Input size="small" placeholder="Language" value={v.language} onChange={(e) => set('language', e.target.value)} maxLength={60} aria-label="Language" className="cal-editor-lang" />}
                <Checkbox checked={v.transportation_needed} onChange={(e) => set('transportation_needed', e.target.checked)}>Transportation needed</Checkbox>
              </Space>
            )}
          </Field>
        )}
        {(isAppt || v.kind === 'out_of_office' || v.kind === 'focus_time' || v.kind === 'blocked') && (boot?.me.is_scheduler || boot?.me.can_manage_others) && (
          <Field icon={<UserOutlined />} label="Staff">
            <StaffSelect value={v.staff_id} onChange={(id: never) => patch(forStaff(id))} allowClear={false} exclude={isAppt && type?.allowed_staff?.length ? (boot?.staff ?? []).filter((p) => !allowed(type.allowed_staff, p.id, v.staff_id)).map((p) => p.id) : undefined} />
          </Field>
        )}
        {v.kind === 'out_of_office' && (
          <Field icon={<ClockCircleOutlined />} label="Time off">
            <Select className="ss-full" allowClear placeholder="Time off type" value={v.time_off_type ?? undefined} onChange={(t) => set('time_off_type', t ?? null)} options={listOpts('time_off_type')} aria-label="Time off type" />
            <Checkbox checked={v.auto_decline} onChange={(e) => set('auto_decline', e.target.checked)} className="ss-gap-top">Decline new invitations during this time</Checkbox>
            <Input.TextArea placeholder="Auto-reply message" value={v.out_of_office_message} onChange={(e) => set('out_of_office_message', e.target.value)} autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} className="ss-gap-top" aria-label="Out of office message" />
            {boot?.agency_settings.time_off_needs_approval && <Typography.Text type="secondary" className="cal-note">Requires supervisor approval.</Typography.Text>}
          </Field>
        )}
        {v.kind === 'event' && (
          <Field icon={<TeamOutlined />} label="Guests" compact>
            <StaffSelect multiple value={staffGuests} placeholder="Add staff" exclude={v.staff_id ? [v.staff_id] : []} onChange={(ids: never) => {
              const list = ids as string[];
              const kept = v.attendees.filter((a) => a.type !== 'staff' || list.includes(a.user_id!));
              const added = list.filter((id) => !kept.some((a) => a.user_id === id)).map((id) => ({ type: 'staff' as const, user_id: id, rsvp: null, optional: false }));
              set('attendees', [...kept, ...added]);
            }} />
            <Space.Compact className="ss-full ss-gap-top">
              <Input placeholder="Guest email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} onPressEnter={addEmailGuest} aria-label="Guest email" />
              <Button icon={<PlusOutlined />} onClick={addEmailGuest} aria-label="Add guest" />
            </Space.Compact>
            {v.attendees.length > 0 && (
              <List size="small" className="cal-editor-guests" dataSource={v.attendees} renderItem={(a, i) => (
                <List.Item actions={[
                  a.type === 'staff' ? <Select key="role" size="small" allowClear variant="borderless" className="cal-editor-role" placeholder="Role" aria-label="Role" value={a.role ?? undefined} options={staffRoles} onChange={(role?: string) => set('attendees', v.attendees.map((x, j) => (j === i ? { ...x, role: role ?? undefined } : x)))} /> : null,
                  <Tooltip key="o" title={a.optional ? 'Make required' : 'Make optional'}><Button size="small" type="text" onClick={() => set('attendees', v.attendees.map((x, j) => (j === i ? { ...x, optional: !x.optional } : x)))}>{a.optional ? 'Optional' : 'Required'}</Button></Tooltip>,
                  <Button key="r" size="small" type="text" icon={<CloseOutlined />} aria-label="Remove guest" onClick={() => set('attendees', v.attendees.filter((_, j) => j !== i))} />,
                ].filter(Boolean)}>
                  <Space size={6}>{a.user_id ? <StaffAvatar person={boot?.staff.find((s) => s.id === a.user_id)} size={20} /> : null}<span>{a.name ?? (a.user_id ? boot?.staff.find((s) => s.id === a.user_id)?.name : a.email)}</span>{a.rsvp && <Tag>{a.rsvp === 'yes' ? 'Going' : a.rsvp === 'no' ? 'Not going' : 'Maybe'}</Tag>}</Space>
                </List.Item>
              )} />
            )}
            {v.attendees.length > 0 && (
              <div className="cal-editor-perms">
                <Typography.Text type="secondary">Guest permissions</Typography.Text>
                <Checkbox checked={v.guest_permissions.modify} onChange={(e) => set('guest_permissions', { ...v.guest_permissions, modify: e.target.checked })}>Edit entry</Checkbox>
                <Checkbox checked={v.guest_permissions.invite} onChange={(e) => set('guest_permissions', { ...v.guest_permissions, invite: e.target.checked })}>Invite others</Checkbox>
                <Checkbox checked={v.guest_permissions.see_guests} onChange={(e) => set('guest_permissions', { ...v.guest_permissions, see_guests: e.target.checked })}>See guest list</Checkbox>
              </div>
            )}
            {v.attendees.some((a) => a.type === 'guest') && isAppt && <Typography.Text type="secondary" className="cal-note">Outside guests get a neutral invitation with no member name or details.</Typography.Text>}
            {v.attendees.length > 0 && <Button type="link" size="small" className="cal-link-button" onClick={() => setTab('find')}>Find a time</Button>}
          </Field>
        )}
      </div>
      {/* What most appointments never change stands in one part that opens: precedent Front's "More options". It is open when one of its fields must be answered. */}
      <Collapse ghost className="cal-editor-more" activeKey={moreOpen ? ['more'] : []} onChange={(k) => setMoreOpen(k.length > 0)} items={[{ key: 'more', forceRender: true, label: isAppt ? 'Title, billing, guests and reminders' : 'Description, calendar and reminders', children: <div className="cal-editor-main">
        {isAppt && (
          <Field icon={<FileTextOutlined />} label="Title" compact>
            <Input ref={titleRef as never} placeholder={type ? type.name : 'Appointment'} value={v.title} onChange={(e) => set('title', e.target.value)} maxLength={200} aria-label="Title" />
          </Field>
        )}
        {isAppt && !event && !hidden('status') && (
          <Field icon={<CheckCircleOutlined />} label={named('status', 'Status')}>
            <Segmented aria-label={named('status', 'Status')} value={v.status} onChange={(s) => set('status', String(s))} options={listOpts('appointment_status').filter((o) => o.value === 'scheduled' || o.value === 'confirmed' || o.value === v.status)} />
          </Field>
        )}
        {isAppt && fields.billing.length > 0 && (
          <Field icon={<DollarOutlined />} label="Billing">
            <Collapse ghost size="small" className="cal-editor-collapse" defaultActiveKey={fields.billing.some((f) => f.required) ? ['billing'] : []} items={[{ key: 'billing', forceRender: true, label: 'Payer, code and copay', children: <EditorFields fields={fields.billing.filter((f) => !(f.key === 'copay' && v.more.self_pay))} values={v.more} labels={event?._labels as Record<string, unknown> | undefined} onChange={(key, value) => set('more', { ...v.more, [key]: value, ...(key === 'self_pay' && value ? { copay: null } : {}) })} /> }]} />
          </Field>
        )}
        {fields.custom.length > 0 && (
          <Field icon={<FileTextOutlined />} label="More details">
            <EditorFields fields={fields.custom} values={v.more} labels={event?._labels as Record<string, unknown> | undefined} onChange={(key, value) => set('more', { ...v.more, [key]: value })} />
          </Field>
        )}
        {!hidden('description') && <Field icon={<FileTextOutlined />} label={named('description', 'Description')}>
          <RichTextEditor value={v.description} onChange={(html) => set('description', html)} placeholder="Description" ariaLabel="Description" />
          {isAppt && <Typography.Text type="secondary" className="cal-note">Don’t enter clinical details here. Everyone who can see the entry’s details sees the description.</Typography.Text>}
        </Field>}
        <Field icon={<PaperClipOutlined />} label="Attachments">
          <Attachments value={v.attachments} onChange={(list) => set('attachments', list)} memberId={v.member_id} />
        </Field>
        {isAppt && (
          <Field icon={<TeamOutlined />} label="Guests" compact>
            <StaffSelect multiple value={staffGuests} placeholder="Add staff" exclude={v.staff_id ? [v.staff_id] : []} onChange={(ids: never) => {
              const list = ids as string[];
              const kept = v.attendees.filter((a) => a.type !== 'staff' || list.includes(a.user_id!));
              const added = list.filter((id) => !kept.some((a) => a.user_id === id)).map((id) => ({ type: 'staff' as const, user_id: id, rsvp: null, optional: false }));
              set('attendees', [...kept, ...added]);
            }} />
            <Space.Compact className="ss-full ss-gap-top">
              <Input placeholder="Guest email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} onPressEnter={addEmailGuest} aria-label="Guest email" />
              <Button icon={<PlusOutlined />} onClick={addEmailGuest} aria-label="Add guest" />
            </Space.Compact>
            {v.attendees.length > 0 && (
              <List size="small" className="cal-editor-guests" dataSource={v.attendees} renderItem={(a, i) => (
                <List.Item actions={[
                  a.type === 'staff' ? <Select key="role" size="small" allowClear variant="borderless" className="cal-editor-role" placeholder="Role" aria-label="Role" value={a.role ?? undefined} options={staffRoles} onChange={(role?: string) => set('attendees', v.attendees.map((x, j) => (j === i ? { ...x, role: role ?? undefined } : x)))} /> : null,
                  <Tooltip key="o" title={a.optional ? 'Make required' : 'Make optional'}><Button size="small" type="text" onClick={() => set('attendees', v.attendees.map((x, j) => (j === i ? { ...x, optional: !x.optional } : x)))}>{a.optional ? 'Optional' : 'Required'}</Button></Tooltip>,
                  <Button key="r" size="small" type="text" icon={<CloseOutlined />} aria-label="Remove guest" onClick={() => set('attendees', v.attendees.filter((_, j) => j !== i))} />,
                ].filter(Boolean)}>
                  <Space size={6}>{a.user_id ? <StaffAvatar person={boot?.staff.find((s) => s.id === a.user_id)} size={20} /> : null}<span>{a.name ?? (a.user_id ? boot?.staff.find((s) => s.id === a.user_id)?.name : a.email)}</span>{a.rsvp && <Tag>{a.rsvp === 'yes' ? 'Going' : a.rsvp === 'no' ? 'Not going' : 'Maybe'}</Tag>}</Space>
                </List.Item>
              )} />
            )}
            {v.attendees.length > 0 && (
              <div className="cal-editor-perms">
                <Typography.Text type="secondary">Guest permissions</Typography.Text>
                <Checkbox checked={v.guest_permissions.modify} onChange={(e) => set('guest_permissions', { ...v.guest_permissions, modify: e.target.checked })}>Edit entry</Checkbox>
                <Checkbox checked={v.guest_permissions.invite} onChange={(e) => set('guest_permissions', { ...v.guest_permissions, invite: e.target.checked })}>Invite others</Checkbox>
                <Checkbox checked={v.guest_permissions.see_guests} onChange={(e) => set('guest_permissions', { ...v.guest_permissions, see_guests: e.target.checked })}>See guest list</Checkbox>
              </div>
            )}
            {v.attendees.some((a) => a.type === 'guest') && isAppt && <Typography.Text type="secondary" className="cal-note">Outside guests get a neutral invitation with no member name or details.</Typography.Text>}
            {v.attendees.length > 0 && <Button type="link" size="small" className="cal-link-button" onClick={() => setTab('find')}>Find a time</Button>}
          </Field>
        )}
        <Field icon={<CalendarOutlined />} label="Calendar" compact>
          <Select className="ss-full" value={v.calendar_id ?? undefined} onChange={(id) => set('calendar_id', id)} options={[...writable, ...(boot?.calendars ?? []).filter((c) => c.id === v.calendar_id && !writable.includes(c))].map((c) => ({ value: c.id, label: c.is_mine ? `${c.name} (mine)` : c.name }))} aria-label="Calendar" disabled={Boolean(event?.external_source)} />
          <ColorSwatches value={v.color} allowNone noneLabel={isAppt ? 'Default color' : 'Calendar color'} onChange={(c) => set('color', c)} />
        </Field>
        <Field icon={<LockOutlined />} label="Privacy" compact>
          <Radio.Group value={v.visibility} onChange={(e) => set('visibility', e.target.value)} className="cal-scope" aria-label="Visibility">
            <Radio value="default">Calendar default</Radio>
            <Radio value="public">Shared: calendar viewers see the details</Radio>
            <Radio value="private">Private: others see Busy only</Radio>
          </Radio.Group>
          <Segmented className="ss-gap-top" value={v.show_as} onChange={(s) => set('show_as', s as Values['show_as'])} options={[{ value: 'busy', label: 'Busy' }, { value: 'free', label: 'Free' }]} aria-label="Show as" />
        </Field>
        <Field icon={<BellOutlined />} label="Reminders" compact>
          <Checkbox checked={v.use_default_reminders} onChange={(e) => patch({ use_default_reminders: e.target.checked, reminders: e.target.checked ? [] : v.reminders.length ? v.reminders : (calendarById.get(v.calendar_id ?? '')?.default_reminders ?? boot?.settings.default_reminders ?? []) })}>Use default reminders</Checkbox>
          {!v.use_default_reminders && <RemindersEditor value={v.reminders} onChange={(r) => set('reminders', r)} channels={isAppt ? ['in_app', 'email', 'sms'] : ['in_app', 'email']} />}
          {v.use_default_reminders && isAppt && <Typography.Text type="secondary" className="cal-note">Members get the appointment type’s reminders if they agreed to be contacted.</Typography.Text>}
        </Field>
      </div> }]} />
    </div>
  );

  const saveWord = isAppt && (!event || duplicateOf) ? 'Book visit' : 'Save';
  const resourceIds = [v.room_id, ...v.resource_ids].filter(Boolean) as string[];
  return (
    <div className="cal-editor">
      <div className="cal-editor-head">
        <Button type="text" icon={<CloseOutlined />} aria-label="Close" onClick={close} />
        {isAppt
          ? <Typography.Title level={4} className="cal-editor-name">{event && !duplicateOf ? 'Visit' : 'New visit'}</Typography.Title>
          : <Input ref={titleRef as never} variant="underlined" size="large" className="cal-editor-title" placeholder={isAppt ? `Title${type ? ` (defaults to ${type.name})` : ' (optional)'}` : 'Title'} value={v.title} onChange={(e) => set('title', e.target.value)} maxLength={200} aria-label="Title" />}
        {event && event.can_edit && !event.external_source && (boot?.permissions.calendar_event.delete || event.organizer_id === boot?.me.id) && <Tooltip title="Delete"><Button type="text" icon={<DeleteOutlined />} aria-label="Delete" disabled={isLocked(event)} onClick={() => { onClose(); void actions.deleteEvent(event); }} /></Tooltip>}
        {!phone && <Button type="primary" onClick={() => void save()} loading={saving} disabled={backwards || blocked}>{saveWord}</Button>}
      </div>
      <div className="cal-editor-kinds">
        {event && event.kind === 'appointment'
          ? <Tag className="cal-editor-kindtag">Appointment</Tag>
          : phone ? <Select value={v.kind} onChange={(k) => patch({ kind: k as Kind, all_day: k === 'appointment' ? false : v.all_day, show_as: k === 'focus_time' ? 'busy' : v.show_as, auto_decline: k === 'out_of_office' })} options={KINDS.filter((k) => !event || k.value !== 'appointment')} aria-label="Entry type" className="ss-full" />
          : <Segmented value={v.kind} onChange={(k) => patch({ kind: k as Kind, all_day: k === 'appointment' ? false : v.all_day, show_as: k === 'focus_time' ? 'busy' : v.show_as, auto_decline: k === 'out_of_office' })} options={KINDS.filter((k) => !event || k.value !== 'appointment')} aria-label="Entry type" className="cal-editor-kind" />}
        {duplicateOf && <Tag color="blue">Copy of {duplicateOf.title || 'entry'}</Tag>}
        {event && isRepeating(event) && <Tag icon={<RetweetOutlined />}>Repeating</Tag>}
      </div>
      {error && <Alert type="error" showIcon className="cal-editor-alert" title={error} closable onClose={() => setError(null)} />}
      <Tabs
        activeKey={tab} onChange={(k) => setTab(k as 'details' | 'find')} className="cal-editor-tabs"
        items={[
          { key: 'details', label: 'Details', children: details },
          { key: 'find', label: 'Find a time', children: <FindTime day={v.start_day} startAt={startAt} endAt={endAt} staffIds={[...new Set([v.staff_id, ...staffGuests].filter(Boolean) as string[])]} optional={v.attendees.filter((a) => a.optional && a.user_id).map((a) => a.user_id!)} resourceIds={resourceIds} appointmentTypeId={v.appointment_type_id} eventId={event?.id} onPick={(s, e) => { const sd = dayOf(s, shownTz); patch({ start_day: sd, start_min: minuteOf(s, shownTz), end_day: dayOf(e, shownTz), end_min: minuteOf(e, shownTz) }); setTab('details'); }} onDay={(d) => setStart(d, v.start_min)} /> },
        ]}
      />
      {hasMemberOrGuests && (
        <div className="cal-editor-foot">
          <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)}>{event ? 'Notify guests and member' : 'Send invitations'}</Checkbox>
          {notify && v.attendees.some((a) => a.type === 'guest') && <Input size="small" placeholder="Note to guests" value={notifyNote} onChange={(e) => setNotifyNote(e.target.value)} maxLength={300} aria-label="Note to guests" className="cal-editor-notenote" />}
          {(v.member_id || v.is_group) && <Typography.Text type="secondary" className="cal-note">The member is messaged only if they agreed to that kind of contact.</Typography.Text>}
        </div>
      )}
      {customOpen && <CustomRepeat day={v.start_day} value={v.rrule} onClose={() => setCustomOpen(false)} onSave={(rule) => { set('rrule', rule); setCustomOpen(false); }} />}
      {phone && <div className="cal-editor-mobile-save"><Button block type="primary" size="large" onClick={() => void save()} loading={saving} disabled={backwards || blocked}>{saveWord}</Button></div>}
      <Typography.Text className="ss-sr-only">Times are in {shownTz}. {longDate(v.start_day)}.</Typography.Text>
    </div>
  );
}

/** What daylight saving does to a chosen time: a time skipped that night, or one that comes twice. */
function clockNote(day: Day, minutes: number, at: Date, tz: string, format: '12h' | '24h'): string | null {
  if (minuteOf(at, tz) !== minutes % 1440) return `Clocks go forward that night, so ${clock(minutes, format)} doesn’t exist. ${clock(minuteOf(at, tz), format)} is used.`;
  const later = new Date(at.getTime() + 3_600_000); const earlier = new Date(at.getTime() - 3_600_000);
  if (minuteOf(later, tz) === minutes % 1440 && dayOf(later, tz) === day) return `Clocks go back that night, so ${clock(minutes, format)} occurs twice. The first one is used (${zoneLabel(tz, at)}).`;
  if (minuteOf(earlier, tz) === minutes % 1440 && dayOf(earlier, tz) === day) return `Clocks go back that night, so ${clock(minutes, format)} comes twice. The second one is used (${zoneLabel(tz, at)}).`;
  return null;
}

/** Files on the entry. They are kept with the agency's documents, on the member when the entry has one. */
function Attachments({ value, onChange, memberId }: { value: Values['attachments']; onChange: (list: Values['attachments']) => void; memberId: string | null }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const add = async (file: File) => {
    setBusy(true);
    try {
      const out = await uploadFile('/api/documents/upload', file, { ...(memberId ? { object: 'member', record_id: memberId } : {}), on_duplicate: 'keep_both' }, () => undefined).done;
      const made = out.results?.[0];
      if (!made?.document) throw new Error(made?.message ?? 'The file could not be added.');
      onChange([...value, { name: file.name, document_id: made.document.id }]);
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div>
      {value.map((a, i) => <div key={a.document_id ?? a.url ?? i} className="cal-attachment">{a.document_id ? <Link to={`/o/document/${a.document_id}`} target="_blank">{a.name ?? 'File'}</Link> : <a href={a.url} target="_blank" rel="noopener noreferrer">{a.name ?? a.url}</a>}<Button size="small" type="text" icon={<CloseOutlined />} aria-label={`Remove ${a.name ?? 'file'}`} onClick={() => onChange(value.filter((_, j) => j !== i))} /></div>)}
      {can('document.create') && <Upload showUploadList={false} beforeUpload={(f) => { void add(f); return false; }}><Button icon={<UploadOutlined />} loading={busy}>Add file</Button></Upload>}
    </div>
  );
}

function Field({ icon, label, children, compact }: { icon: ReactNode; label: string; children: ReactNode; compact?: boolean }) {
  return (
    <section className={cx('cal-editor-field', compact && 'is-compact')} aria-label={label}>
      <div className="cal-editor-field-label"><span className="cal-editor-field-icon" aria-hidden>{icon}</span>{label}</div>
      <div className="cal-editor-field-body">{children}</div>
    </section>
  );
}

/** While booking: the member's other appointments that day, and their upcoming, missed and cancelled ones. */
function MemberContext({ memberId, eventId, day }: { memberId: string; eventId?: string; day: Day }) {
  const { tz, format } = useCalContext();
  const { data } = useQuery({ queryKey: ['cal', 'member-appointments', memberId], queryFn: () => import('./api').then((m) => m.cal<{ next: CalEvent | null; upcoming: CalEvent[]; past: CalEvent[]; counts: { completed: number; no_show: number; cancelled: number; late_cancel: number } }>(`/api/calendar/members/${memberId}/appointments`)), staleTime: 30_000 });
  if (!data) return null;
  const sameDay = data.upcoming.filter((e) => e.id !== eventId && dayOf(e.start_at, tz) === day);
  const missed = data.past.filter((e) => e.status === 'no_show');
  const cancelled = [...data.past, ...data.upcoming].filter((e) => ['cancelled_by_member', 'cancelled_by_agency'].includes(e.status));
  const line = (e: CalEvent) => <li key={e.instance_id}>{shortDate(dayOf(e.start_at, tz), true)}, {timeRange(e.start_at, e.end_at, tz, format)} · {e.title}{e._labels?.staff_id ? ` · ${e._labels.staff_id}` : ''}</li>;
  return (
    <div className="cal-member-context">
      {sameDay.length > 0 && <Alert type="warning" showIcon className="ss-gap-top" title={`Member already has ${sameDay.length === 1 ? 'an appointment' : `${sameDay.length} appointments`} that day`} description={<ul className="cal-editor-warnlist">{sameDay.map(line)}</ul>} />}
      <Collapse ghost size="small" className="cal-editor-collapse" items={[
        { key: 'u', label: `Upcoming (${data.upcoming.filter((e) => e.id !== eventId).length})`, children: data.upcoming.length ? <ul className="cal-editor-warnlist">{data.upcoming.filter((e) => e.id !== eventId).slice(0, 10).map(line)}</ul> : <Typography.Text type="secondary">None</Typography.Text> },
        { key: 'n', label: `No-shows (${data.counts.no_show})`, children: missed.length ? <ul className="cal-editor-warnlist">{missed.slice(0, 10).map(line)}</ul> : <Typography.Text type="secondary">None</Typography.Text> },
        { key: 'c', label: `Canceled (${data.counts.cancelled}${data.counts.late_cancel ? `, ${data.counts.late_cancel} late` : ''})`, children: cancelled.length ? <ul className="cal-editor-warnlist">{cancelled.slice(0, 10).map(line)}</ul> : <Typography.Text type="secondary">None</Typography.Text> },
      ]} />
    </div>
  );
}

/** Custom repeat: every N days/weeks/months/years, chosen weekdays, monthly by date or by weekday, and how it ends. */
function CustomRepeat({ day, value, onClose, onSave }: { day: Day; value: string | null; onClose: () => void; onSave: (rrule: string) => void }) {
  const start = parseRule(value) ?? { freq: 'WEEKLY', interval: 1, byday: [BYDAY[weekday(day)]!], bymonthday: null, bysetpos: null, ends: 'never', until: null, count: 10 } as Rule;
  const [rule, setRule] = useState<Rule>(start);
  const [monthly, setMonthly] = useState<'date' | 'weekday'>(start.byday.some((d) => /^-?\d/.test(d)) ? 'weekday' : 'date');
  const nth = Math.ceil(Number(day.slice(8, 10)) / 7);
  const wd = BYDAY[weekday(day)]!;
  const final = (): string => {
    const r = { ...rule };
    if (r.freq === 'WEEKLY' && !r.byday.length) r.byday = [wd];
    if (r.freq === 'MONTHLY') r.byday = monthly === 'weekday' ? [`${nth > 4 ? -1 : nth}${wd}`] : [];
    if (r.freq === 'DAILY' || r.freq === 'YEARLY') r.byday = [];
    return buildRule(r);
  };
  const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  return (
    <Modal open title="Custom repeat" okText="Done" onCancel={onClose} onOk={() => onSave(final())} width={420} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item required label="Repeat every">
          <Space.Compact>
            <InputNumber min={1} max={99} value={rule.interval} onChange={(n) => setRule({ ...rule, interval: Number(n ?? 1) })} aria-label="Interval" />
            <Select value={rule.freq} onChange={(f) => setRule({ ...rule, freq: f })} options={[{ value: 'DAILY', label: rule.interval > 1 ? 'days' : 'day' }, { value: 'WEEKLY', label: rule.interval > 1 ? 'weeks' : 'week' }, { value: 'MONTHLY', label: rule.interval > 1 ? 'months' : 'month' }, { value: 'YEARLY', label: rule.interval > 1 ? 'years' : 'year' }]} aria-label="Unit" className="cal-repeat-unit" />
          </Space.Compact>
        </Form.Item>
        {rule.freq === 'WEEKLY' && (
          <Form.Item required label="Repeat on">
            <div className="cal-repeat-days" role="group" aria-label="Weekdays">
              {BYDAY.map((d, i) => (
                <button type="button" key={d} aria-pressed={rule.byday.includes(d)} aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]} className={cx('cal-repeat-day', rule.byday.includes(d) && 'is-on')} onClick={() => setRule({ ...rule, byday: rule.byday.includes(d) ? rule.byday.filter((x) => x !== d) : [...rule.byday, d] })}>{LETTERS[i]}</button>
              ))}
            </div>
          </Form.Item>
        )}
        {rule.freq === 'MONTHLY' && (
          <Form.Item required label="On">
            <Radio.Group value={monthly} onChange={(e) => setMonthly(e.target.value)} className="cal-scope">
              <Radio value="date">Day {Number(day.slice(8, 10))} of the month</Radio>
              <Radio value="weekday">The {nth > 4 ? 'last' : ['first', 'second', 'third', 'fourth'][nth - 1]} {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday(day)]}</Radio>
            </Radio.Group>
          </Form.Item>
        )}
        <Form.Item required label="Ends">
          <Radio.Group value={rule.ends} onChange={(e) => setRule({ ...rule, ends: e.target.value })} className="cal-scope">
            <Radio value="never">Never</Radio>
            <Radio value="until"><Space>On <DayPicker ariaLabel="Repeat until" value={rule.until ?? addDays(day, 90)} min={day} onChange={(d) => setRule({ ...rule, ends: 'until', until: d })} /></Space></Radio>
            <Radio value="count"><Space>After <InputNumber min={1} max={730} value={rule.count ?? 10} onChange={(n) => setRule({ ...rule, ends: 'count', count: Number(n ?? 1) })} aria-label="Number of times" /> times</Space></Radio>
          </Radio.Group>
        </Form.Item>
        <Typography.Text type="secondary">{describe(final(), day)}</Typography.Text>
      </Form>
    </Modal>
  );
}

/** Find a time: everyone's free and busy time for the day side by side, and suggested times. */
function FindTime({ day, startAt, endAt, staffIds, optional, resourceIds, appointmentTypeId, eventId, onPick, onDay }: { day: Day; startAt: Date; endAt: Date; staffIds: string[]; optional: string[]; resourceIds: string[]; appointmentTypeId: string | null; eventId?: string; onPick: (start: Date, end: Date) => void; onDay: (day: Day) => void }) {
  const { boot, tz, format, staffById, resourceById } = useCalContext();
  const from = instantAt(day, 0, tz); const to = instantAt(addDays(day, 1), 0, tz);
  const fb = useFreeBusy({ from: from.toISOString(), to: to.toISOString(), staff_ids: staffIds, resource_ids: resourceIds });
  const length = Math.max(15, Math.round((endAt.getTime() - startAt.getTime()) / 60000));
  const required = staffIds.filter((s) => !optional.includes(s));
  const suggestions = useQuery({
    queryKey: ['cal', 'find-time', day, staffIds, optional, resourceIds, length, appointmentTypeId, eventId],
    queryFn: () => calendarApi.findTime({ from: instantAt(day, 0, tz).toISOString(), to: instantAt(addDays(day, 14), 0, tz).toISOString(), duration_minutes: length, required_staff_ids: required, optional_staff_ids: optional, resource_ids: resourceIds.length ? resourceIds : undefined, appointment_type_id: appointmentTypeId ?? undefined, ignore_event_id: eventId, limit: 12 }),
    enabled: required.length > 0,
    staleTime: 30_000,
  });
  const startHour = 6; const endHour = 21; const span = (endHour - startHour) * 60;
  const pos = (iso: string) => Math.max(0, Math.min(span, minuteOf(iso, tz) - startHour * 60 + (dayOf(iso, tz) > day ? 1440 : dayOf(iso, tz) < day ? -1440 : 0)));
  const bar = (start: string, end: string, kind: string, key: string) => { const a = pos(start); const b = pos(end); if (b <= a) return null; return <span key={key} className={cx('cal-ft-block', `is-${kind}`, cv.num('fl', (a / span) * 100), cv.num('fw', ((b - a) / span) * 100))} />; };
  const rows: Array<{ key: string; label: ReactNode; busy: Array<{ start: string; end: string }>; ooo: Array<{ start: string; end: string }>; hours: Array<{ start: string; end: string }> | null }> = [
    ...staffIds.map((id) => ({ key: id, label: <Space size={6}><StaffAvatar person={staffById.get(id)} size={20} /><span>{staffById.get(id)?.name ?? 'Staff'}{optional.includes(id) && <Typography.Text type="secondary"> (optional)</Typography.Text>}</span></Space>, busy: fb.data?.staff[id]?.busy ?? [], ooo: fb.data?.staff[id]?.out_of_office ?? [], hours: fb.data?.staff[id]?.working_hours ?? null })),
    ...resourceIds.map((id) => ({ key: id, label: <span>{resourceById.get(id)?.name ?? 'Room'}</span>, busy: fb.data?.resources[id]?.busy ?? [], ooo: [], hours: null })),
  ];
  if (!staffIds.length && !resourceIds.length) return <Empty description="No staff or rooms selected" />;
  return (
    <div className="cal-ft">
      <Space wrap className="cal-ft-head">
        <Button type="text" icon={<Icon name="left" />} onClick={() => onDay(addDays(day, -1))} aria-label="Previous day" />
        <DayPicker ariaLabel="Day" value={day} onChange={(d) => d && onDay(d)} />
        <Button type="text" icon={<Icon name="right" />} onClick={() => onDay(addDays(day, 1))} aria-label="Next day" />
        <Typography.Text type="secondary">{length} minutes · times in {zoneLabel(tz)}</Typography.Text>
      </Space>
      {fb.isError && <Alert type="error" showIcon title={errorText(fb.error)} />}
      <div className="cal-ft-grid" role="table" aria-label="Free and busy time">
        <div className="cal-ft-row cal-ft-scale" role="row">
          <span className="cal-ft-name" />
          <div className="cal-ft-track">{Array.from({ length: (endHour - startHour) / 3 }, (_, i) => <span key={i} className={cx('cal-ft-tick', cv.num('fl', ((i * 180) / span) * 100))}>{clock((startHour + i * 3) * 60, format, true)}</span>)}</div>
        </div>
        {rows.map((r) => (
          <div key={r.key} className="cal-ft-row" role="row">
            <span className="cal-ft-name">{r.label}</span>
            <div className="cal-ft-track" onClick={(e) => {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const minute = Math.round((((e.clientX - rect.left) / rect.width) * span) / 15) * 15 + startHour * 60;
              const s = instantAt(day, minute, tz); onPick(s, new Date(s.getTime() + length * 60000));
            }}>
              {r.hours === null ? null : <span className={cx('cal-ft-block is-off', cv.num('fl', 0), cv.num('fw', 100))} />}
              {(r.hours ?? []).map((h, i) => bar(h.start, h.end, 'work', `h${i}`))}
              {r.ooo.map((b, i) => bar(b.start, b.end, 'ooo', `o${i}`))}
              {r.busy.map((b, i) => bar(b.start, b.end, 'busy', `b${i}`))}
              {dayOf(startAt, tz) === day && bar(startAt.toISOString(), endAt.toISOString(), 'chosen', 'chosen')}
            </div>
          </div>
        ))}
      </div>
      <div aria-live="polite"><b>Chosen: {shortDate(dayOf(startAt.toISOString(), tz))}, {timeRange(startAt.toISOString(), endAt.toISOString(), tz, format)}</b></div>
      <Typography.Text type="secondary" className="cal-note">Select an open slot. Green is open, gray is outside working hours{rows.some((r) => r.busy.length) ? ', dark is busy' : ''}{rows.some((r) => r.ooo.length) ? ', striped is time off' : ''}.</Typography.Text>
      <Typography.Title level={5} className="ss-gap-top">Suggested times</Typography.Title>
      {!required.length ? <Typography.Text type="secondary">Mark at least one guest as required.</Typography.Text> : suggestions.isPending ? <Skeleton active paragraph={{ rows: 2 }} /> : suggestions.isError ? <Alert type="error" showIcon title={errorText(suggestions.error)} /> : suggestions.data?.suggestions.length ? (
        <div className="cal-ft-suggestions">
          {/* A day is named once, with its times beside it. */}
          {[...new Set(suggestions.data.suggestions.map((s) => dayOf(s.start_at, tz)))].slice(0, 4).map((d) => (
            <div key={d} className="cal-ft-day l-flex l-mid l-g8 l-wrap">
              <b>{shortDate(d)}</b>
              {suggestions.data.suggestions.filter((s) => dayOf(s.start_at, tz) === d).map((s) => (
                <Button key={s.start_at} onClick={() => onPick(new Date(s.start_at), new Date(s.end_at))} className={cx('cal-ft-suggestion', new Date(s.start_at).getTime() === startAt.getTime() && 'is-picked')} aria-pressed={new Date(s.start_at).getTime() === startAt.getTime()}>
                  <span>{timeRange(s.start_at, s.end_at, tz, format)}</span>
                  {s.room_id && <Typography.Text type="secondary"> · {suggestions.data.rooms[s.room_id]}</Typography.Text>}
                  {s.optional_busy.length > 0 && <Typography.Text type="warning"> · {s.optional_busy.length} optional busy</Typography.Text>}
                </Button>
              ))}
            </div>
          ))}
        </div>
      ) : <Typography.Text type="secondary">No times available in the next two weeks</Typography.Text>}
      <Typography.Text className="ss-sr-only">{todayIn(tz)}{boot ? '' : ''}</Typography.Text>
    </div>
  );
}
