// The place "Visits" of a member (and the visits of a case): the next one large with what can be done with it now, then the ones after it, what was asked for and has no day yet, and those that
// were, with the note where one is missing. A visit opens its card over this place. Precedents, looked at on Mobbin on 2026-12-28: Airbnb's trips and Navan's (the next one large, the others as
// rows, the past ones below), Calendly's meetings.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Skeleton } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useAsked } from '../../lib/asked';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PlaceActions, useInPlace } from '../../platform/Places';
import { Band, Chips, Leaf, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Nothing, Panel, Status, type Tone } from '../../ui/Page';
import { inCase, ListCase, useListCase } from '../members/ListCase';
import { getSessions } from '../visits/api';
import { SessionList } from '../visits/HistoryPage';
import { cal, errorText, useCalContext } from './api';
import { CANCELLED_STATUSES, OPEN_STATUSES, useEventActions, useReschedule, useWhere, type RowAction } from './frontdesk/common';
import { CalHost, useCalHost } from './host';
import { dayOf, shortDate, timeRange, today as todayIn } from './time';
import type { CalEvent } from './types';
import '../../styles/member-contact.css';

interface Result { next: CalEvent | null; previous: CalEvent | null; upcoming: CalEvent[]; past: CalEvent[]; counts: { completed: number; no_show: number; cancelled: number; late_cancel: number } }
/** All of them, not the newest 25: the counts and the filter by case are worked out from the rows, so that both always say the same. */
const useAppointments = (memberId: string | undefined) => useQuery({ queryKey: ['cal', 'member-appointments', memberId], queryFn: () => cal<Result>(`/api/calendar/members/${memberId}/appointments?limit=500`), enabled: Boolean(memberId), staleTime: 30_000 });

export function MemberAppointmentsTab({ member, episode }: { member?: RecordRow; episode?: RecordRow }) {
  return <CalHost><Visits member={member} episode={episode} /></CalHost>;
}

const GOING = ['checked_in', 'in_session']; const LIVE = [...OPEN_STATUSES, ...GOING]; type Which = 'all' | 'held' | 'missed' | 'off'; const FIRST = 20;
const TONE: Record<string, Tone> = { requested: 'warn', confirmed: 'good', checked_in: 'info', in_session: 'info', completed: 'good', no_show: 'bad' };
const gone = (e: CalEvent) => CANCELLED_STATUSES.includes(e.status) || e.status === 'rescheduled';

/** What can be done with a visit: one button in words and the rest behind the dots. */
function Acts({ get, event, label, solid, after, before }: { get: ReturnType<typeof useEventActions>; event: CalEvent; label: string; /** The one step of the place. */ solid?: boolean; /** Its day is over: what is missing is how it went, not its start. */ after?: boolean; /** Before its day it is confirmed or moved, not opened to be held. */ before?: boolean }) {
  const { primary, more } = get(event); const say = (a: RowAction) => (a.key === 'note' && !event.note_id ? 'Write note' : after && a.key === 'complete' ? 'It took place' : a.label); if (!primary && !more.length) return null;
  // Confirming and moving are what people come for before the day: they stand open when there is no step of the day.
  const each = primary ? [primary, ...more] : more; const open = (after && each.find((a) => a.key === 'complete')) || (before && primary?.key === 'visit' ? null : primary) || more.find((a) => a.key === 'confirm') || null; const rest = each.filter((a) => a !== open); const last = rest.filter((a) => a.danger); const first = rest.filter((a) => !a.danger);
  return (
    <>
      {open && <Button type={solid ? 'primary' : 'default'} size={solid ? undefined : 'small'} onClick={open.onClick}>{say(open)}</Button>}
      {rest.length > 0 && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [...first, ...(first.length && last.length ? [null] : []), ...last].map((a) => (a ? { key: a.key, label: say(a), danger: a.danger, onClick: a.onClick } : { type: 'divider' as const })) }}><Button type="text" icon={<Icon name="more" />} aria-label={`More for ${label}`} /></Dropdown>}
    </>
  );
}

function Visits({ member, episode }: { member?: RecordRow; episode?: RecordRow }) {
  const memberId = member ? String(member.id) : episode?.member_id ? String(episode.member_id) : undefined; const { tz, format, boot } = useCalContext(); const { can, option, meta } = useMeta(); const placed = useInPlace(); const where = useWhere();
  const host = useCalHost(); const reschedule = useReschedule(); const get = useEventActions({ onReschedule: reschedule.open }); const [asked, forget] = useAsked('visit'); const [which, setWhich] = useState<Which>('all'); const [all, setAll] = useState(false); const [video, setVideo] = useState(false);
  const q = useAppointments(memberId); const chosen = useListCase(member ? memberId : undefined); const only = episode ? String(episode.id) : chosen; const labels = episode?._labels as Record<string, string> | undefined;
  const mine = [{ field: 'member_id', op: 'eq' as const, value: memberId }]; const on = Boolean(memberId);
  const requests = useRecords('appointment_request', { filters: [...mine, { field: 'status', op: 'in', value: ['open', 'proposed'] }], pageSize: 20 }, on && can('appointment_request.view')).data?.records ?? [];
  const waits = useRecords('waitlist_entry', { filters: [...mine, { field: 'status', op: 'in', value: ['waiting', 'offered'] }], pageSize: 20 }, on && can('waitlist_entry.view')).data?.records ?? [];
  const recalls = useRecords('recall', { filters: [...mine, { field: 'status', op: 'in', value: ['due', 'contacted'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 20 }, on && can('recall.view')).data?.records ?? [];
  const sessions = useQuery({ queryKey: ['visit-history', `member=${memberId}`], queryFn: () => getSessions(`member=${memberId}`), enabled: on && !episode }).data?.sessions.length ?? 0;
  const mayBook = boot?.permissions.calendar_event.create === true;
  const book = (more: Record<string, unknown> = {}) => host.newEntry({ kind: 'appointment', _tab: 'find', member_id: memberId, episode_id: only ?? undefined, _memberName: (member?._name as string | undefined) ?? labels?.member_id, ...more } as never);
  // The address asks for the booking (the Add menu, a task): it opens once and leaves the address.
  useEffect(() => { if (asked && boot && memberId) { forget(); if (mayBook) book(); } }, [asked, boot, memberId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!memberId) return <Nothing title="No member" />;

  const name = String(member?.preferred_name || member?.first_name || 'this member'); const today = todayIn(tz); const day = (e: CalEvent) => dayOf(e.start_at, tz); const kind = (e: CalEvent) => e._labels?.appointment_type_id ?? e.title; const staff = (e: CalEvent) => (e.staff_id === meta.user.id ? 'you' : e._labels?.staff_id ?? '');
  const mineOnly = (list: CalEvent[] | undefined) => (list ?? []).filter((e) => inCase(only, e)); const later = mineOnly(q.data?.upcoming); const earlier = mineOnly(q.data?.past);
  // A visit of today that has begun, or whose time has come, is still the one to work with; the server counts it among the past ones.
  const running = earlier.filter((e) => LIVE.includes(e.status) && (GOING.includes(e.status) || day(e) === today)).sort((x, y) => Number(GOING.includes(y.status)) - Number(GOING.includes(x.status)) || x.start_at.localeCompare(y.start_at));
  const ahead = [...running, ...later]; const next = ahead[0]; const rest = ahead.slice(1); const past = earlier.filter((e) => !running.includes(e));
  const held = past.filter((e) => e.status === 'completed'); const missed = past.filter((e) => e.status === 'no_show'); const off = past.filter(gone); const lateOff = off.filter((e) => e.late_cancel === true).length;
  const fits = which === 'held' ? held : which === 'missed' ? missed : which === 'off' ? off : past; const shown = all ? fits : fits.slice(0, FIRST);
  const state = (e: CalEvent) => <Status tone={TONE[e.status] ?? 'none'}>{(e.agency_status && boot?.agency_settings.agency_statuses?.find((s) => s.key === e.agency_status)?.label) || option('appointment_status', e.status)?.label || e.status}</Status>;
  const time = (e: CalEvent) => (e.all_day ? 'All day' : timeRange(e.start_at, e.end_at, tz, format));
  const line = (e: CalEvent): ReactNode => <><span>{[time(e), staff(e), where(e).replaceAll(' · ', ', ')].filter(Boolean).join(', ')}</span>{(e.interpreter_needed || e.transportation_needed || e.is_recurring) && <span>{[e.interpreter_needed && `Interpreter${e.language ? `: ${option('language', e.language)?.label ?? e.language}` : ''}`, e.transportation_needed && 'Needs a ride', e.is_recurring && 'Repeats'].filter(Boolean).join(', ')}</span>}</>;
  const title = (e: CalEvent) => <>{kind(e)}, {shortDate(day(e), day(e).slice(0, 4) !== today.slice(0, 4))}</>;
  const row = (e: CalEvent): RowItem => ({ key: e.instance_id, day: day(e), title: title(e), note: line(e), end: e.status === 'scheduled' ? undefined : state(e), onClick: () => host.showEvent(e), actions: <Acts get={get} event={e} label={kind(e)} before={day(e) > today} /> });
  const old = (e: CalEvent): RowItem => {
    const open = LIVE.includes(e.status); const why = e.cancel_reason ? option('appointment_cancel_reason', e.cancel_reason)?.label : e.no_show_reason ? option('appointment_no_show_reason', e.no_show_reason)?.label : null;
    return { key: e.instance_id, day: day(e), past: true, title: title(e), note: <><span>{[time(e), staff(e), where(e).replaceAll(' · ', ', ')].filter(Boolean).join(', ')}</span>{(why || e.late_cancel) && <span>{[why, e.late_cancel && 'late'].filter(Boolean).join(', ')}</span>}</>, onClick: () => host.showEvent(e),
      end: open ? <Status tone="warn">Nobody said how it went</Status> : e.status === 'completed' ? (e.note_id ? 'Has a note' : <Status tone="warn">No note</Status>) : state(e), actions: <Acts get={get} event={e} label={kind(e)} after={open} /> };
  };
  const planned = next && (day(next) === today || GOING.includes(next.status)); const step = planned ? get(next).primary : null; const wantsDay = requests.length + waits.length + recalls.length;
  // Nothing is planned, asked for or past: the one button then stands in the middle and not a second time beside the title.
  const none = Boolean(q.data) && !next && !past.length && !wantsDay && !sessions;
  const button = mayBook && !none && <Button type={step ? 'default' : 'primary'} icon={<Icon name="plus" />} onClick={() => book()}>Book visit</Button>;
  let body: ReactNode;
  if (q.isPending) body = <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>;
  else if (q.error) body = <Panel><Nothing title="The visits could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Panel>;
  else body = <>
    {next && step ? <Band mark={<Leaf day={day(next)} />} title={`${kind(next)} ${GOING.includes(next.status) ? 'has started' : 'today'}`} actions={<Acts get={get} event={next} label={kind(next)} solid />}>{line(next)} <button type="button" className="mc-inline is-on-band" onClick={() => host.showEvent(next)}>See everything about it</button></Band>
      : next ? <Panel title={planned ? 'Today' : 'Next visit'}><Rows items={[{ ...row(next), next: true, end: state(next) }]} /></Panel>
        : none ? <Panel><Nothing sign="calendar" title="No visits yet" action={mayBook && <Button onClick={() => book()}>Book visit</Button>}>Book a home, office, video or phone visit with {name}.</Nothing></Panel>
          : <Panel><Nothing title="No visit is planned" /></Panel>}
    {rest.length > 0 && <Panel title="After that" count={rest.length}><Rows items={rest.map(row)} /></Panel>}
    {wantsDay > 0 && <Panel title="Has no day yet" count={wantsDay}><Rows items={[
      ...requests.map((r): RowItem => ({ key: r.id, icon: 'calendar', title: r.asked_by ? `Asked for by ${String(r.asked_by)}` : 'Asked for a visit', note: [r.reason, r.preferred].filter(Boolean).join(', ') || undefined, end: r.status === 'proposed' ? <Status tone="info">A time was proposed</Status> : <Status tone="warn">Waits for an answer</Status>, to: '/calendar/requests' })),
      ...waits.map((r): RowItem => ({ key: r.id, icon: 'clock', title: `On the waitlist${r._labels?.appointment_type_id ? `: ${r._labels.appointment_type_id}` : ''}`, note: [r.earliest_date && `from ${formatDate(r.earliest_date)}`, r.latest_date && `until ${formatDate(r.latest_date)}`, r.notes].filter(Boolean).join(', ') || undefined, end: r.status === 'offered' ? <Status tone="info">A time was offered</Status> : undefined, to: '/calendar/waitlist', actions: mayBook ? <Button size="small" onClick={() => book({ appointment_type_id: r.appointment_type_id ?? undefined })}>Book</Button> : undefined })),
      ...recalls.map((r): RowItem => ({ key: r.id, icon: 'repeat', title: String(r.reason || 'Due for a visit'), note: r.due_date ? `Due ${formatDate(r.due_date)}` : undefined, late: Boolean(r.due_date && String(r.due_date).slice(0, 10) < today), end: r.due_date && String(r.due_date).slice(0, 10) < today ? 'Late' : undefined, to: '/calendar/waitlist?view=recalls', actions: mayBook ? <Button size="small" onClick={() => book({ appointment_type_id: r.appointment_type_id ?? undefined, staff_id: r.staff_id ?? undefined })}>Book</Button> : undefined })),
    ]} /></Panel>}
    {past.length > 0 && <>
      {(missed.length > 0 || off.length > 0) && <Chips label="Past visits" items={([{ key: 'all', label: 'All past', count: past.length }, { key: 'held', label: 'Took place', count: held.length }, { key: 'missed', label: 'No-shows', count: missed.length }, { key: 'off', label: 'Canceled', count: off.length }] as Array<{ key: Which; label: string; count: number }>).filter((c) => c.count > 0).map((c) => ({ ...c, on: which === c.key, onPick: () => setWhich(c.key) }))} end={lateOff > 0 && <span className="mc-quiet">{lateOff} canceled late</span>} />}
      <Panel title={which === 'held' ? 'Took place' : which === 'missed' ? 'No-shows' : which === 'off' ? 'Canceled or moved' : 'Past'} count={fits.length}><Rows items={shown.map(old)} />{shown.length < fits.length && <Button type="link" className="mc-more-rows" onClick={() => setAll(true)}>Show all {fits.length}</Button>}</Panel>
    </>}
    {sessions > 0 && <Panel>
      <button type="button" className="cd-row mc-fold" aria-expanded={video} onClick={() => setVideo(!video)}><span className="cd-sign"><Icon name="video" size={20} /></span><span className="cd-row-words"><b>Sessions that were held</b><small>Video, phone and home visits with their length and note</small></span><span className="cd-row-end">{sessions}</span><Icon name={video ? 'up' : 'down'} size={16} className="cd-go" /></button>
      {video && <SessionList memberId={memberId} compact />}
    </Panel>}
  </>;
  return (
    <div className="plc-stack mc-place">
      {placed ? <PlaceActions>{button}</PlaceActions> : button && <div className="mc-tools">{button}</div>}
      {member && <ListCase memberId={memberId} />}
      {body}
      {reschedule.dialog}
    </div>
  );
}

/** "Book visit" from anywhere outside the calendar, for one member. */
export function BookAppointment({ memberId }: { memberId: string }) {
  return <CalHost><Book memberId={memberId} /></CalHost>;
}
function Book({ memberId }: { memberId: string }) {
  const host = useCalHost();
  return <Button icon={<Icon name="calendar" />} onClick={() => host.newEntry({ kind: 'appointment', _tab: 'find', member_id: memberId })}>Book visit</Button>;
}
