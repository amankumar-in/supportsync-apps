// Shared by the front-desk screens: the day sheet, waitlist, requests, a member's appointments and
// the group roster. One set of row actions and one "move to another time" dialog for all of them.
import { useSize } from '../../../ui/size';
import {
  CalendarOutlined, CheckCircleOutlined, CheckOutlined, CloseCircleOutlined, EditOutlined, EyeOutlined, FileTextOutlined, LoginOutlined, MoreOutlined,
  PlayCircleOutlined, RollbackOutlined, StopOutlined, UserDeleteOutlined,
} from '@ant-design/icons';
import { App, Button, Checkbox, Dropdown, Form, Modal, Select, Typography, Segmented } from 'antd';
import type { MenuProps } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useRowOpens, type RowOpens } from '../../../platform/DataTable';
import { Link, useNavigate } from 'react-router';
import { openVisitFor } from '../../visits/api';
import { useMeta } from '../../../lib/meta';
import { formatPhone } from '../../../lib/format';
import { SlotPicker, type Slot } from '../../../platform/SlotPicker';
import { act } from '../../cards/data';
import { useCalActions } from '../actions';
import { calendarApi, useCalContext } from '../api';
import { useCalHost } from '../host';
import { ColorDot, DayPicker, StaffSelect, TimeSelect } from '../shared';
import { dayOf, durationText, instantAt, minuteOf, minutesBetween, shortDate, timeOf, timeRange, today, type Day, type TimeFormat, zoneLabel, diffDays } from '../time';
import type { CalEvent } from '../types';

/** The current moment, refreshed on a timer so waiting times tick without a reload. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), everyMs); return () => window.clearInterval(timer); }, [everyMs]);
  return now;
}

/** True on phones and small tablets, where tables become cards. */
export function usePhone(): boolean {
  return useSize() === 'phone';
}

export const OPEN_STATUSES = ['requested', 'scheduled', 'confirmed'];
export const CANCELLED_STATUSES = ['cancelled_by_member', 'cancelled_by_agency', 'cancelled'];
export const isCancelled = (event: CalEvent) => CANCELLED_STATUSES.includes(event.status);
export const isAppointment = (event: CalEvent) => event.kind === 'appointment' && event.access === 'details';

/** "12 min", "1 hr 5 min" since a moment. */
export const minutesSince = (instant: string, now: number) => Math.max(0, Math.floor((now - new Date(instant).getTime()) / 60_000));
export const waitText = (minutes: number) => (minutes < 1 ? 'Just arrived' : `Waiting ${durationText(minutes)}`);
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Where an appointment happens, in a few words. */
export function useWhere(): (event: CalEvent) => string {
  const { option } = useMeta();
  return (event) => {
    const labels = event._labels ?? {};
    const kind = event.location_type ? option('event_location_type', event.location_type)?.label ?? event.location_type : '';
    if (event.location_type === 'site' || (!event.location_type && labels.site_id)) return [labels.site_id ?? kind, labels.room_id].filter(Boolean).join(' · ');
    if (event.location_type === 'address' || event.location_type === 'community') return [kind, event.address].filter(Boolean).join(' · ');
    return [kind, event.home_address, event.home_phone ? formatPhone(event.home_phone).replace(/ /g, '\u00a0').replace(/-/g, '\u2011') : null, labels.room_id].filter(Boolean).join(' · ');
  };
}

/** The member (or group, or plain title) an entry is for. */
export function EventWho({ event, link = true }: { event: CalEvent; link?: boolean }) {
  const { can } = useMeta();
  if (event.access === 'busy') return <Typography.Text type="secondary">{event.title || 'Busy'}</Typography.Text>;
  if (event.is_group) {
    const enrolled = (event.roster ?? []).filter((r) => r.status === 'enrolled').length;
    return <span className="l-base l-iflex l-wrap l-g4"><strong>{event.title}</strong> <Typography.Text type="secondary">· {event.capacity ? `${enrolled} of ${event.capacity}` : plural(enrolled, 'member')}</Typography.Text></span>;
  }
  if (event.member_id) {
    const name = event._labels?.member_id ?? 'Member';
    return link && can('member.view') ? <Link to={`/o/member/${event.member_id}`} className="l-base l-iflex l-wrap l-g4 calf-member" onClick={(e) => e.stopPropagation()}>{name}</Link> : <span className="l-base l-iflex l-wrap l-g4 calf-member">{name}</span>;
  }
  return <span className="l-base l-iflex l-wrap l-g4">{event.title}</span>;
}

export function EventType({ event }: { event: CalEvent }) {
  const { option } = useMeta();
  const name = event._labels?.appointment_type_id ?? (event.kind !== 'appointment' ? option('event_kind', event.kind)?.label ?? '' : event.location_type === 'member_home' ? 'Home visit' : '');
  if (!name) return <span className="l-quiet">Appointment</span>;
  return <span className="l-mid l-iflex l-g6"><ColorDot color={event.color ?? event.calendar_color} /> {name}</span>;
}

/** "9 – 9:45 AM" with the length underneath or beside it. */
export function EventTime({ event, tz, format, withDate }: { event: CalEvent; tz: string; format: TimeFormat; withDate?: boolean }) {
  if (event.all_day) return <span className="calf-time"><strong>{withDate ? shortDate(event.start_date ?? dayOf(event.start_at, tz), true) : 'All day'}</strong></span>;
  // An appointment kept in another zone reads in its own zone, with the reader's time beside it.
  const at = event.time_zone && event.time_zone !== tz ? event.time_zone : tz;
  return (
    <span className="calf-time">
      {withDate && <span className="l-quiet l-tiny">{shortDate(dayOf(event.start_at, at), true)}</span>}
      <strong className="ss-num">{timeRange(event.start_at, event.end_at, at, format)}{at !== tz ? ` ${zoneLabel(at, event.start_at)}` : ''}</strong>
      {at !== tz && <Typography.Text type="secondary" className="calf-time-len">Your time: {timeRange(event.start_at, event.end_at, tz, format)}</Typography.Text>}
      <Typography.Text type="secondary" className="calf-time-len">{durationText(minutesBetween(event.start_at, event.end_at))}</Typography.Text>
    </span>
  );
}

// ----- Row actions -----
export interface RowAction { key: string; label: string; icon: ReactNode; onClick: () => void; danger?: boolean }

/** What can be done with an entry right now, most likely step first. Respects the entry and the person's role. */
export function useEventActions(options: { onReschedule: (event: CalEvent) => void }): (event: CalEvent) => { primary: RowAction | null; more: RowAction[] } {
  const actions = useCalActions();
  const host = useCalHost();
  const { boot, tz } = useCalContext();
  const { can } = useMeta(); const navigate = useNavigate(); const { message } = App.useApp();
  // A home visit with one member is held on its own page, as in the appointment's panel.
  const toVisit = (event: CalEvent) => void openVisitFor(event.instance_id).then((v) => navigate(`/visits/${v.id}`)).catch((e: unknown) => void message.error(e instanceof Error ? e.message : 'The visit could not be opened'));
  return (event) => {
    const more: RowAction[] = [];
    let primary: RowAction | null = null;
    const details = event.access === 'details';
    const mayEdit = details && event.can_edit && boot?.permissions.calendar_event.edit !== false && !event.external_source;
    const allowed = (action: string) => mayEdit && (boot?.status_actions ?? []).includes(action);
    const status = (key: string, label: string, icon: ReactNode, danger?: boolean): RowAction => ({ key, label, icon, danger, onClick: () => void actions.setStatus(event, key) });
    if (event.kind === 'appointment' && details) {
      const s = event.status;
      // Arrival and session steps only from the visit's own day.
      const future = dayOf(event.start_at, tz) > today(tz);
      const list: RowAction[] = [];
      if (s === 'requested' && allowed('approve')) list.push(status('approve', 'Approve', <CheckOutlined />));
      if (!future && ['scheduled', 'confirmed'].includes(s) && event.location_type !== 'member_home' && allowed('check_in')) list.push(status('check_in', 'Check in', <LoginOutlined />));
      const visitPage = event.location_type === 'member_home' && Boolean(event.member_id) && !event.is_group && (event.staff_id === boot?.me.id || event.organizer_id === boot?.me.id);
      if (visitPage && ['scheduled', 'confirmed', 'checked_in', 'in_session'].includes(s) && mayEdit) list.push({ key: 'visit', label: 'Open visit', icon: <PlayCircleOutlined />, onClick: () => toVisit(event) });
      else if (!future && ['scheduled', 'confirmed', 'checked_in'].includes(s) && allowed('start')) list.push(status('start', event.location_type === 'member_home' ? 'Start visit' : 'Start', <PlayCircleOutlined />));
      if (!future && ['scheduled', 'confirmed', 'checked_in', 'in_session'].includes(s) && allowed('complete')) list.push(status('complete', 'Complete', <CheckCircleOutlined />));
      if ((s === 'completed' || s === 'in_session') && (event.note_id || (mayEdit && can('note.create'))) && (event.member_id || event.note_id)) {
        list.push({ key: 'note', label: event.note_id ? 'Open note' : 'Write note', icon: <FileTextOutlined />, onClick: () => void actions.startNote(event) });
      }
      if (s === 'scheduled' && allowed('confirm')) list.push(status('confirm', 'Confirm', <CheckOutlined />));
      if (!future && ['scheduled', 'confirmed'].includes(s) && allowed('no_show')) list.push(status('no_show', 'No-show', <UserDeleteOutlined />));
      if (OPEN_STATUSES.includes(s) && mayEdit) {
        list.push({ key: 'reschedule', label: s === 'requested' ? 'Propose another time' : 'Reschedule', icon: <CalendarOutlined />, onClick: () => options.onReschedule(event) });
        list.push({ key: 'cancel', label: s === 'requested' ? 'Decline' : 'Cancel', icon: <CloseCircleOutlined />, danger: true, onClick: () => actions.cancelEvent(event) });
      }
      if (['checked_in', 'in_session', 'completed', 'no_show', ...CANCELLED_STATUSES].includes(s) && allowed('reopen')) list.push(status('reopen', 'Reopen', <RollbackOutlined />));
      primary = list.find((a) => !['confirm', 'no_show', 'reschedule', 'cancel', 'reopen'].includes(a.key)) ?? null;
      more.push(...list.filter((a) => a !== primary));
    }
    if (details && event.member_id && event.kind === 'appointment' && boot?.permissions.calendar_event.create) more.push({ key: 'book', label: 'Book another appointment', icon: <CalendarOutlined />, onClick: () => host.newEntry({ kind: 'appointment', member_id: event.member_id }) });
    if (details) more.push({ key: 'details', label: 'Open details', icon: <EyeOutlined />, onClick: () => host.showEvent(event) });
    if (mayEdit) more.push({ key: 'edit', label: 'Edit', icon: <EditOutlined />, onClick: () => host.editEvent(event.instance_id) });
    if (mayEdit && event.kind !== 'appointment' && boot?.permissions.calendar_event.delete) more.push({ key: 'delete', label: 'Delete', icon: <StopOutlined />, danger: true, onClick: () => void actions.deleteEvent(event) });
    return { primary, more };
  };
}

/** The main button and a "more" menu for one entry. */
export function RowActions({ event, get, label, size = 'small' }: { event: CalEvent; get: ReturnType<typeof useEventActions>; label: string; size?: 'small' | 'middle' }) {
  const { primary, more } = get(event);
  if (!primary && !more.length) return null;
  const items: MenuProps['items'] = more.map((a) => ({ key: a.key, label: a.label, icon: a.icon, danger: a.danger }));
  return (
    <span className="calf-actions" onClick={(e) => e.stopPropagation()} role="presentation">
      {primary && <Button size={size} type={primary.key === 'note' ? 'default' : 'primary'} icon={primary.icon} onClick={primary.onClick}>{primary.label}</Button>}
      {more.length > 0 && (
        <Dropdown trigger={['click']} placement="bottomRight" menu={{ items, onClick: ({ key, domEvent }) => { domEvent.stopPropagation(); more.find((a) => a.key === key)?.onClick(); } }}>
          <Button size={size} type="text" icon={<MoreOutlined />} aria-label={`More actions for ${label}`} />
        </Dropdown>
      )}
    </span>
  );
}

// ----- Move to another time -----
/** A small dialog: new date and time, an optional reason, and whether to tell the member. */
export function RescheduleDialog({ event, onClose }: { event: CalEvent; onClose: () => void }) {
  const { tz, format, boot } = useCalContext();
  const { picklist } = useMeta();
  const actions = useCalActions();
  const length = Math.max(5, minutesBetween(event.start_at, event.end_at));
  const [day, setDay] = useState<Day>(() => dayOf(event.start_at, tz));
  const [minute, setMinute] = useState(() => minuteOf(event.start_at, tz));
  const [staff, setStaff] = useState<string | null>(event.staff_id ?? null);
  const [reason, setReason] = useState<string>();
  const [notify, setNotify] = useState(false);
  const [askedBy, setAskedBy] = useState<string | undefined>(event.member_id ? undefined : 'staff');
  const [busy, setBusy] = useState(false);
  // The button stays on while something required is missing, and says what on a press.
  const [asked, setAsked] = useState(false); const [unchanged, setUnchanged] = useState(false);
  const [free, setFree] = useState(false); const [picked, setPicked] = useState<Slot | null>(null);
  const load = async (from: Day, to: Day): Promise<Slot[]> => {
    const r = await act<{ staff: Array<{ slots: Array<{ start_at: string; end_at: string }> }> }>('find_open_times', { from, days: diffDays(from, to) + 1, every: true, duration_minutes: length, staff_ids: [staff!], ...(event.appointment_type_id ? { appointment_type_id: event.appointment_type_id } : {}) });
    return r.staff.flatMap((x) => x.slots.map((t) => ({ start: t.start_at, end: t.end_at })));
  };
  const reasons = (picklist('appointment_reschedule_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const start = instantAt(day, minute, tz);
  const same = start.getTime() === new Date(event.start_at).getTime() && staff === (event.staff_id ?? null);
  const proposing = event.status === 'requested';
  const submit = async () => {
    setBusy(true);
    const end = new Date(start.getTime() + length * 60_000);
    const result = await actions.run({
      request: (extra) => calendarApi.reschedule(event.instance_id, {
        start_at: start.toISOString(), end_at: end.toISOString(), ...(staff && staff !== event.staff_id ? { staff_id: staff } : {}), reason: reason ?? null, rescheduled_by: askedBy, notify,
        override_reason: extra.override_reason ?? null, version: event.version,
      }),
      done: proposing ? 'New time proposed' : 'Rescheduled',
    });
    setBusy(false);
    if (result) onClose();
  };
  return (
    <Modal
      open centered width={440} destroyOnHidden title={proposing ? 'Propose another time' : 'Reschedule visit'} okText={proposing ? 'Propose time' : 'Reschedule'}
      okButtonProps={{ loading: busy }} cancelText="Cancel" onOk={() => { if (same) { setUnchanged(true); return; } if (askedBy) { void submit(); return; } setAsked(true); document.getElementById('calf-resched-asked')?.scrollIntoView({ block: 'center' }); }} onCancel={onClose}
    >
      <Typography.Paragraph type="secondary" className="ss-tight">
        {event._labels?.member_id ?? event.title} · Current: {shortDate(dayOf(event.start_at, tz))}, {timeRange(event.start_at, event.end_at, tz, format)}
      </Typography.Paragraph>
      <Form layout="vertical" requiredMark="optional">
        <div className="l-flex l-wrap l-g12">
          <Form.Item required label="New date" htmlFor="calf-resched-date" className="calf-grow"><DayPicker id="calf-resched-date" ariaLabel="New date" className="ss-full" value={day} onChange={(d) => d && setDay(d)} min={today(tz)} /></Form.Item>
          <Form.Item required label="Start time" htmlFor="calf-resched-time"><TimeSelect id="calf-resched-time" label="Start time" format={format} value={minute} onChange={setMinute} /></Form.Item>
        </div>
        <Typography.Paragraph type="secondary" className="calf-hint">
          {same ? (unchanged ? 'Choose a new date, time or staff.' : 'No change') : `New time: ${shortDate(day)}, ${timeOf(start, tz, format)} – ${timeOf(new Date(start.getTime() + length * 60_000), tz, format)} (${durationText(length)})`}
        </Typography.Paragraph>
        {staff && (free ? <SlotPicker key={staff} queryKey={['cal', 'reschedule-times', event.instance_id, staff]} load={load} tz={tz} format={format} picked={picked} action={null} onPick={(s) => { setPicked(s); if (s) { setDay(dayOf(s.start, tz)); setMinute(minuteOf(s.start, tz)); } }} />
          : <Button type="link" className="cal-free-times" onClick={() => setFree(true)}>Show free times</Button>)}
        {boot?.me.can_manage_others !== false && <Form.Item required label="Staff" htmlFor="calf-resched-staff"><StaffSelect id="calf-resched-staff" value={staff} onChange={(v: string | null) => setStaff(v)} allowClear={false} /></Form.Item>}
        {event.member_id && <Form.Item required id="calf-resched-asked" label={<span>Asked by <Typography.Text type="secondary">(required)</Typography.Text></span>} {...(asked && !askedBy ? { validateStatus: 'error' as const, help: 'Asked by is required.' } : {})}><Segmented aria-label="Asked by" value={askedBy ?? ''} onChange={(v) => setAskedBy(String(v))} options={(picklist('appointment_rescheduled_by')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
        <Form.Item label="Reason" htmlFor="calf-resched-reason"><Select id="calf-resched-reason" allowClear placeholder="Select reason" value={reason} onChange={setReason} options={reasons} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
        {event.member_id && <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)}>Notify member</Checkbox>}
        {event.member_id && <Typography.Paragraph type="secondary" className="cal-note">A notice goes out only if the member agreed to this kind of contact.</Typography.Paragraph>}
      </Form>
    </Modal>
  );
}

/** Holds the entry being rescheduled and draws the dialog. */
export function useReschedule(): { open: (event: CalEvent) => void; dialog: ReactNode } {
  const [event, setEvent] = useState<CalEvent | null>(null);
  return { open: setEvent, dialog: event ? <RescheduleDialog key={event.instance_id} event={event} onClose={() => setEvent(null)} /> : null };
}

/** A list of appointments as cards (phones) with the same actions as the tables. */
export function EventCard({ event, tz, format, get, withDate, extra, staffName, onOpen, opens }: { opens?: RowOpens<CalEvent>; event: CalEvent; tz: string; format: TimeFormat; get: ReturnType<typeof useEventActions>; withDate?: boolean; extra?: ReactNode; staffName?: string | null; onOpen?: (event: CalEvent) => void }) {
  const where = useWhere();
  const rowOpens = useRowOpens<CalEvent>();
  const row = rowOpens(event, opens);
  const quiet = event.kind !== 'appointment' || event.access === 'busy';
  const place = where(event);
  return (
    <div {...row} className={[quiet ? 'calf-card ss-box calf-quiet' : 'calf-card ss-box', row.className].filter(Boolean).join(' ')}>
      <div className="calf-card-top l-mid l-flex l-g8 l-between">
        <EventTime event={event} tz={tz} format={format} withDate={withDate} />
        {extra}
      </div>
      <div className="calf-card-who">
        {onOpen && event.access === 'details' ? <button type="button" className="calf-linklike" onClick={() => onOpen(event)}><EventWho event={event} link={false} /></button> : <EventWho event={event} />}
      </div>
      <div className="calf-card-meta">
        <EventType event={event} />
        {staffName && <span>{staffName}</span>}
        {place && <span>{place}</span>}
      </div>
      <div className="l-flex l-end"><RowActions event={event} get={get} label={event._labels?.member_id ?? event.title} size="middle" /></div>
    </div>
  );
}
