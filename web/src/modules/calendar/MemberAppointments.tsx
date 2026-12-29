// The place "Visits" of a member, and the visits of a case (design/member-pages, visits): the next one large, with what has to be done there and what is good to know; the ones after it; what
// was asked for and has no day yet; the month; and those that were, each with what was written about it. A visit opens its card over this place. Precedents: the visit card of a home-care
// app such as AlayaCare, Airbnb's trips (the next one large, the others as rows, the past ones below) and Calendly's meetings.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Skeleton } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useAsked } from '../../lib/asked';
import { formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PlaceActions, useInPlace } from '../../platform/Places';
import { Rows, type RowItem } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { inCase, ListCase, useListCase } from '../members/ListCase';
import { useTaskActions } from '../tasks/TaskRowView';
import type { TaskRow } from '../tasks/taskUtils';
import { getSessions } from '../visits/api';
import { SessionList } from '../visits/HistoryPage';
import { cal, errorText, useCalContext } from './api';
import { BookVisit, type BookAsk } from './BookVisit';
import { CANCELLED_STATUSES, OPEN_STATUSES, useEventActions, useReschedule, type RowAction } from './frontdesk/common';
import { CalHost, useCalHost } from './host';
import { addDays, addMonths, dayName, dayOf, daysFrom, daysInMonth, diffDays, minutesBetween, monthName, startOfMonth, timeRange, today as todayIn, weekday, type Day } from './time';
import type { CalEvent } from './types';
import '../../styles/visits-member.css';

interface Result { next: CalEvent | null; previous: CalEvent | null; upcoming: CalEvent[]; past: CalEvent[] }
/** All of them, not the newest 25: the counts and the filter by case are worked out from the rows, so that both always say the same. */
const useAppointments = (memberId: string | undefined) => useQuery({ queryKey: ['cal', 'member-appointments', memberId], queryFn: () => cal<Result>(`/api/calendar/members/${memberId}/appointments?limit=500`), enabled: Boolean(memberId), staleTime: 30_000 });

export function MemberAppointmentsTab({ member, episode }: { member?: RecordRow; episode?: RecordRow }) {
  return <CalHost><Visits member={member} episode={episode} /></CalHost>;
}

const GOING = ['checked_in', 'in_session']; const LIVE = [...OPEN_STATUSES, ...GOING]; type Which = 'all' | 'held' | 'missed' | 'off'; const FIRST = 20;
const gone = (e: CalEvent) => CANCELLED_STATUSES.includes(e.status) || e.status === 'rescheduled';
const plain = (v: unknown): string => (typeof v === 'string' ? v : '');
/** The first words of a visit's note, whichever part holds them. */
const firstWords = (n: RecordRow) => [plain(n.narrative), plain(n.shared_section), ...Object.values((n.content as Record<string, unknown> | null) ?? {}).map(plain).filter((v) => v.includes(' ')), plain(n.plan)].find((v) => v.trim())?.trim().replace(/\s+/g, ' ').slice(0, 260) ?? null;

type Get = ReturnType<typeof useEventActions>;
/** What can be done with a visit, with the words of this page. */
function acts(get: Get, event: CalEvent) {
  const { primary, more } = get(event); const each = primary ? [primary, ...more] : more;
  const say = (a: RowAction) => (a.key === 'note' && !event.note_id ? 'Write note' : a.key === 'reschedule' && event.status !== 'requested' ? 'Move' : a.label);
  return { primary, each, say };
}
/** All of it behind the dots, what cannot be taken back last. */
function Dots({ items, say, label, round }: { items: RowAction[]; say: (a: RowAction) => string; label: string; round?: boolean }) {
  if (!items.length) return null; const last = items.filter((a) => a.danger); const first = items.filter((a) => !a.danger);
  return <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [...first, ...(first.length && last.length ? [null] : []), ...last].map((a) => (a ? { key: a.key, label: say(a), danger: a.danger, onClick: a.onClick } : { type: 'divider' as const })) }}><Button className={round ? 'vm-round' : 'vm-dots'} type={round ? 'default' : 'text'} shape="circle" icon={<Icon name="more" />} aria-label={`More for ${label}`} /></Dropdown>;
}

/** A day as a small leaf of the calendar. */
const Day2 = ({ day, big }: { day: Day; big?: boolean }) => <span className={big ? 'vm-leaf is-big' : 'vm-leaf'} aria-hidden><small>{monthName(day, true)}</small><b>{Number(day.slice(8))}</b></span>;

/** The month, with the days that have a visit marked. A marked day opens its visit. */
function Month({ month, onMonth, visits, today, tz, onOpen }: { month: Day; onMonth: (m: Day) => void; visits: CalEvent[]; today: Day; tz: string; onOpen: (e: CalEvent) => void }) {
  const byDay = new Map(visits.map((e) => [dayOf(e.start_at, tz), e])); const lead = weekday(month); const days = daysFrom(month, daysInMonth(month));
  return (
    <section className="pg-panel vm-card vm-month" aria-label="Month">
      <div className="vm-title"><h3>{monthName(month)} {month.slice(0, 4)}</h3><span><Button type="text" shape="circle" icon={<Icon name="left" />} aria-label="Previous month" onClick={() => onMonth(startOfMonth(addMonths(month, -1)))} /><Button type="text" shape="circle" icon={<Icon name="right" />} aria-label="Next month" onClick={() => onMonth(startOfMonth(addMonths(month, 1)))} /></span></div>
      <div className="vm-days">
        {daysFrom('2023-01-01', 7).map((d) => <small key={d} aria-hidden>{dayName(d, true).slice(0, 1)}</small>)}
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
        {days.map((d) => { const e = byDay.get(d); const cls = [e && 'is-on', e && d < today && 'is-past', d === today && 'is-today'].filter(Boolean).join(' ') || undefined; return e ? <button key={d} type="button" className={cls} aria-label={`${e._labels?.appointment_type_id ?? e.title}, ${monthName(d)} ${Number(d.slice(8))}`} onClick={() => onOpen(e)}>{Number(d.slice(8))}</button> : <span key={d} className={cls}>{Number(d.slice(8))}</span>; })}
      </div>
    </section>
  );
}

function Visits({ member, episode }: { member?: RecordRow; episode?: RecordRow }) {
  const memberId = member ? String(member.id) : episode?.member_id ? String(episode.member_id) : undefined; const { tz, format, boot } = useCalContext(); const { can, option, meta } = useMeta(); const placed = useInPlace(); const size = useSize(); const phone = size === 'phone'; const beside = size === 'web';
  const host = useCalHost(); const reschedule = useReschedule(); const get = useEventActions({ onReschedule: reschedule.open }); const [asked, forget] = useAsked('visit'); const [which, setWhich] = useState<Which>('all'); const [all, setAll] = useState(false); const [video, setVideo] = useState(false); const [booking, setBooking] = useState<BookAsk | null>(null); const [month, setMonth] = useState<Day | null>(null);
  const q = useAppointments(memberId); const chosen = useListCase(member ? memberId : undefined); const only = episode ? String(episode.id) : chosen; const labels = episode?._labels as Record<string, string> | undefined;
  const mine = [{ field: 'member_id', op: 'eq' as const, value: memberId }]; const on = Boolean(memberId);
  const requests = useRecords('appointment_request', { filters: [...mine, { field: 'status', op: 'in', value: ['open', 'proposed'] }], pageSize: 20 }, on && can('appointment_request.view')).data?.records ?? [];
  const waits = useRecords('waitlist_entry', { filters: [...mine, { field: 'status', op: 'in', value: ['waiting', 'offered'] }], pageSize: 20 }, on && can('waitlist_entry.view')).data?.records ?? [];
  const recalls = useRecords('recall', { filters: [...mine, { field: 'status', op: 'in', value: ['due', 'contacted'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 20 }, on && can('recall.view')).data?.records ?? [];
  const notes = useRecords('note', { filters: mine, sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 200 }, on && can('note.view')).data?.records ?? [];
  const tasks = useRecords('task', { filters: [...mine, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 100 }, on && Boolean(member) && can('task.view'));
  const taskActions = useTaskActions(() => undefined);
  const sessions = useQuery({ queryKey: ['visit-history', `member=${memberId}`], queryFn: () => getSessions(`member=${memberId}`), enabled: on && !episode }).data?.sessions.length ?? 0;
  const mayBook = boot?.permissions.calendar_event.create === true;
  const name = String(member?.preferred_name || member?.first_name || labels?.member_id || 'the member');
  const book = (ask: BookAsk = {}) => setBooking(ask);
  // The address asks for the booking (the Add menu, a task): it opens once and leaves the address.
  useEffect(() => { if (asked && boot && memberId) { forget(); if (mayBook) book(); } }, [asked, boot, memberId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!memberId) return <Nothing title="No member" />;

  const today = todayIn(tz); const day = (e: CalEvent) => dayOf(e.start_at, tz); const kind = (e: CalEvent) => String(e._labels?.appointment_type_id ?? e.title);
  const mineOnly = (list: CalEvent[] | undefined) => (list ?? []).filter((e) => inCase(only, e)); const later = mineOnly(q.data?.upcoming); const earlier = mineOnly(q.data?.past);
  // A visit of today that has begun, or whose time has come, is still the one to work with; the server counts it among the past ones.
  const running = earlier.filter((e) => LIVE.includes(e.status) && (GOING.includes(e.status) || day(e) === today)).sort((x, y) => Number(GOING.includes(y.status)) - Number(GOING.includes(x.status)) || x.start_at.localeCompare(y.start_at));
  const ahead = [...running, ...later]; const next = ahead[0]; const rest = ahead.slice(1); const past = earlier.filter((e) => !running.includes(e));
  const held = past.filter((e) => e.status === 'completed'); const missed = past.filter((e) => e.status === 'no_show'); const off = past.filter(gone); const lateOff = off.filter((e) => e.late_cancel === true).length;
  const fits = which === 'held' ? held : which === 'missed' ? missed : which === 'off' ? off : past; const shown = all ? fits : fits.slice(0, FIRST);
  const statusWord = (e: CalEvent) => (e.agency_status && boot?.agency_settings.agency_statuses?.find((s) => s.key === e.agency_status)?.label) || option('appointment_status', e.status)?.label || e.status;
  const time = (e: CalEvent) => (e.all_day ? 'All day' : timeRange(e.start_at, e.end_at, tz, format).replace(' – ', ' to '));
  const mineStaff = (e: CalEvent) => e.staff_id === meta.user.id; const staff = (e: CalEvent) => (mineStaff(e) ? 'you' : e._labels?.staff_id ?? '');
  const address = (e: CalEvent) => (e.location_type === 'member_home' ? e.home_address : e.location_type === 'address' || e.location_type === 'community' ? e.address : null) ?? null;
  const place = (e: CalEvent): string => {
    if (e.location_type === 'site' || (!e.location_type && e._labels?.site_id)) return [e._labels?.site_id, e._labels?.room_id].filter(Boolean).join(', ') || 'Office';
    return address(e) ?? (e.location_type ? option('event_location_type', e.location_type)?.label ?? '' : '');
  };
  // The year is said only for a day more than half a year away.
  const dateWord = (d: Day) => `${monthName(d, true)} ${Number(d.slice(8))}${Math.abs(diffDays(today, d)) > 183 ? `, ${d.slice(0, 4)}` : ''}`;
  const when = (d: Day) => (d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : diffDays(today, d) < 7 && d > today ? dayName(d) : `${dayName(d)}, ${dateWord(d)}`);

  // What the next visit can do: the step of the day, or before the day the confirmation, is the one black button.
  const n = next ? acts(get, next) : null;
  const step = n ? (n.primary ?? n.each.find((a) => a.key === 'confirm') ?? null) : null;
  const move = n?.each.find((a) => a.key === 'reschedule') ?? null;
  const otherActs = n ? n.each.filter((a) => a !== step && (a !== move || (phone && Boolean(step)))) : [];
  const directions = next && address(next) && boot?.agency_settings.map_links ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address(next)!)}` : null;
  // What is open and due by the day of the visit is what there is to do there.
  const due = next ? ((tasks.data?.records ?? []) as unknown as TaskRow[]).filter((t) => t.due_date && t.due_date <= day(next)) : [];
  const know: Array<[IconName, string]> = next ? ([
    next.location_notes && ['home', String(next.location_notes)], next.interpreter_needed && ['translate', `Interpreter needed${next.language ? `: ${option('language', next.language)?.label ?? next.language}` : ''}`],
    next.transportation_needed && ['car', 'Needs a ride'], next.is_recurring && ['repeat', 'Repeats'], member?.best_time && ['clock', `Best time to reach ${name}: ${String(member.best_time)}`],
  ].filter(Boolean) as Array<[IconName, string]>) : [];

  const card = next && n && (
    <section className="pg-panel vm-card vm-next" aria-label="Next visit">
      <div className="vm-head">
        <Day2 day={day(next)} big />
        <div className="vm-words">
          <h3><button type="button" onClick={() => host.showEvent(next)}>{kind(next)}</button></h3>
          <b>{GOING.includes(next.status) ? 'Has started, ' : ''}{when(day(next))}, {time(next)}</b>
          {!phone && <span>{[place(next), staff(next) && `With ${staff(next)}`].filter(Boolean).join('. ')}{next.status !== 'scheduled' && !GOING.includes(next.status) ? `. ${statusWord(next)}` : ''}</span>}
        </div>
        {!phone && <div className="vm-do">{move && move !== step && <Button onClick={move.onClick}>{n.say(move)}</Button>}{step && <Button type="primary" onClick={step.onClick}>{n.say(step)}</Button>}<Dots items={otherActs} say={n.say} label={kind(next)} /></div>}
      </div>
      {phone && <>
        <p className="vm-where">{[place(next), staff(next) && `With ${staff(next)}`].filter(Boolean).join('. ')}{next.status !== 'scheduled' && !GOING.includes(next.status) ? `. ${statusWord(next)}` : ''}</p>
        <div className="vm-do">{step ? <Button type="primary" onClick={step.onClick}>{n.say(step)}</Button> : move && <Button onClick={move.onClick}>{n.say(move)}</Button>}{directions && <a className="vm-round" href={directions} target="_blank" rel="noopener noreferrer" aria-label="Directions"><Icon name="place" size={20} /></a>}<Dots items={otherActs} say={n.say} label={kind(next)} round /></div>
      </>}
      {(due.length > 0 || know.length > 0 || (!phone && directions)) && <div className={due.length && (know.length || (!phone && directions)) ? 'vm-two' : 'vm-two is-one'}>
        {due.length > 0 && <div>
          <h4>To do there</h4>
          <ul className="vm-todo">{due.slice(0, 4).map((t) => (
            <li key={t.id}>
              {can('task.complete') || t.source === 'workflow' ? <button type="button" className="vm-check" aria-label={`Complete ${t.subject}`} onClick={() => void taskActions.complete(t)} /> : <span className="vm-check is-none" aria-hidden />}
              <Link to={`${memberAddress(memberId, 'tasks')}&task=${t.id}`}><b>{t.subject}</b><small className={t.due_date! < today ? 'is-late' : undefined}>{t.due_date! < today ? `Late since ${dateWord(t.due_date!)}` : t.due_date === today ? 'Due today' : `Due ${dateWord(t.due_date!)}`}</small></Link>
            </li>
          ))}</ul>
          {due.length > 4 && <Link className="vm-more" to={memberAddress(memberId, 'tasks')}>{due.length - 4} more</Link>}
        </div>}
        {(know.length > 0 || (!phone && directions)) && <div className="vm-know">
          {know.length > 0 && <h4>Good to know</h4>}
          <ul>{know.map(([icon, words]) => <li key={icon}><Icon name={icon} />{words}</li>)}</ul>
          {!phone && directions && <a className="vm-pill" href={directions} target="_blank" rel="noopener noreferrer"><Icon name="place" />Directions</a>}
        </div>}
      </div>}
    </section>
  );

  const after = (e: CalEvent) => {
    const a = acts(get, e); const d = day(e);
    return (
      <li key={e.instance_id}>
        <button type="button" className="vm-row" onClick={() => host.showEvent(e)}>
          <Day2 day={d} />
          <span className="vm-words">
            <b>{kind(e)}</b>
            <span>{[dayName(d), time(e), place(e), mineStaff(e) ? 'with you' : e._labels?.staff_id].filter(Boolean).join(', ')}</span>
            {phone && e.transportation_needed && <em>Needs a ride</em>}
          </span>
        </button>
        {!phone && e.transportation_needed && <em>Needs a ride</em>}
        {!phone && e.status !== 'scheduled' && <span className="vm-state">{statusWord(e)}</span>}
        {!phone && <Dots items={a.each} say={a.say} label={kind(e)} />}
      </li>
    );
  };

  const wantsDay = requests.length + waits.length + recalls.length;
  const byNote = new Map(notes.map((r) => [r.id, r]));
  const summary = (e: CalEvent): { text: string; warn?: boolean } => {
    const why = e.cancel_reason ? option('appointment_cancel_reason', e.cancel_reason)?.label : e.no_show_reason ? option('appointment_no_show_reason', e.no_show_reason)?.label : null;
    if (LIVE.includes(e.status)) return { text: 'Nobody said how it went', warn: true };
    if (e.status !== 'completed') return { text: [statusWord(e), why, e.late_cancel && 'late'].filter(Boolean).join(', ') };
    if (!e.note_id) return { text: 'No note', warn: true };
    const note = byNote.get(e.note_id); return { text: (note && firstWords(note)) || 'Has a note' };
  };
  const old = (e: CalEvent) => {
    const d = day(e); const s = summary(e); const short = dateWord(d);
    const length = e.status === 'completed' && !e.all_day ? `${minutesBetween(e.start_at, e.end_at)} min` : null;
    return (
      <li key={e.instance_id}>
        <button type="button" className="vm-past" onClick={() => host.showEvent(e)}>
          <span className="vm-date">{short}</span>
          <span className="vm-words"><b>{kind(e)}</b><span>{[mineStaff(e) ? 'You' : e._labels?.staff_id, length].filter(Boolean).join(', ')}</span></span>
          <span className={s.warn ? 'vm-said is-warn' : e.status === 'completed' ? 'vm-said' : 'vm-said is-off'}>{s.text}</span>
          {!phone && <Icon name="right" />}
        </button>
      </li>
    );
  };

  const tabs = ([{ key: 'all', label: 'All', count: past.length }, { key: 'held', label: 'Held', count: held.length }, { key: 'missed', label: 'No-shows', count: missed.length }, { key: 'off', label: 'Canceled', count: off.length }] as Array<{ key: Which; label: string; count: number }>).filter((c) => c.key === 'all' || c.count > 0);
  // Nothing is planned, asked for or past: the one button then stands in the middle and not a second time beside the title.
  const none = Boolean(q.data) && !next && !past.length && !wantsDay && !sessions;
  const solid = Boolean(step);
  const button = mayBook && !none && <Button type={solid ? 'default' : 'primary'} icon={<Icon name="plus" />} onClick={() => book()}>{phone ? 'Visit' : 'Book visit'}</Button>;
  const shownMonth = month ?? startOfMonth(next ? day(next) : today);
  const heldNow = held.filter((e) => day(e).slice(0, 7) === today.slice(0, 7)).length;
  let body: ReactNode;
  if (q.isPending) body = <section className="pg-panel vm-card"><Skeleton active paragraph={{ rows: 6 }} /></section>;
  else if (q.error) body = <section className="pg-panel vm-card"><Nothing title="The visits could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></section>;
  else if (none) body = <section className="pg-panel vm-card"><Nothing sign="calendar" title="No visits yet" action={mayBook && <Button onClick={() => book()}>Book visit</Button>}>Book a home, office, video or phone visit with {name}.</Nothing></section>;
  else body = <>
    <div className={beside ? 'vm-top' : 'vm-top is-one'}>
      <div className="vm-main">
        {card || <section className="pg-panel vm-card"><p className="vm-none">No visit is planned</p></section>}
        {rest.length > 0 && <section className="pg-panel vm-card"><div className="vm-title"><h3>After that</h3></div><ul className="vm-list">{rest.map(after)}</ul></section>}
        {wantsDay > 0 && <section className="pg-panel vm-card"><div className="vm-title"><h3>Has no day yet</h3></div><Rows items={[
          ...requests.map((r): RowItem => ({ key: r.id, icon: 'calendar', title: r.asked_by ? `Asked for by ${String(r.asked_by)}` : 'Asked for a visit', note: [r.reason, r.preferred].filter(Boolean).join(', ') || undefined, end: r.status === 'proposed' ? 'A time was proposed' : 'Waits for an answer', to: '/calendar/requests' })),
          ...waits.map((r): RowItem => ({ key: r.id, icon: 'clock', title: `On the waitlist${r._labels?.appointment_type_id ? `: ${r._labels.appointment_type_id}` : ''}`, note: [r.earliest_date && `from ${formatDate(r.earliest_date)}`, r.latest_date && `until ${formatDate(r.latest_date)}`, r.notes].filter(Boolean).join(', ') || undefined, end: r.status === 'offered' ? 'A time was offered' : undefined, to: '/calendar/waitlist', actions: mayBook ? <Button onClick={() => book({ typeId: r.appointment_type_id as string | null })}>Book</Button> : undefined })),
          ...recalls.map((r): RowItem => ({ key: r.id, icon: 'repeat', title: String(r.reason || 'Due for a visit'), note: r.due_date ? `Due ${formatDate(r.due_date)}` : undefined, late: Boolean(r.due_date && String(r.due_date).slice(0, 10) < today), end: r.due_date && String(r.due_date).slice(0, 10) < today ? 'Late' : undefined, to: '/calendar/waitlist?view=recalls', actions: mayBook ? <Button onClick={() => book({ typeId: r.appointment_type_id as string | null, staffId: r.staff_id as string | null, recallId: r.id })}>Book</Button> : undefined })),
        ]} /></section>}
      </div>
      {!phone && <aside className="vm-side">
        <Month month={shownMonth} onMonth={setMonth} visits={[...past.filter((e) => !gone(e)), ...ahead]} today={today} tz={tz} onOpen={host.showEvent} />
        {heldNow > 0 && <section className="pg-panel vm-card"><div className="vm-title"><h3>{monthName(today)}</h3></div><p className="vm-fact">Visits held<b>{heldNow}</b></p></section>}
      </aside>}
    </div>
    {past.length > 0 && <section className="pg-panel vm-card vm-history">
      <div className="vm-title"><h3>Past visits</h3>{tabs.length > 1 && <div className="vm-tabs" role="group" aria-label="Past visits">{tabs.map((c) => <button key={c.key} type="button" aria-pressed={which === c.key} onClick={() => setWhich(c.key)}>{c.label} {c.count}</button>)}</div>}</div>
      {which === 'off' && lateOff > 0 && <p className="vm-none">{lateOff} canceled late</p>}
      <ul className="vm-list">{shown.map(old)}</ul>
      {shown.length < fits.length && <Button type="link" onClick={() => setAll(true)}>Show all {fits.length}</Button>}
    </section>}
    {sessions > 0 && <section className="pg-panel vm-card">
      <button type="button" className="vm-fold" aria-expanded={video} onClick={() => setVideo(!video)}><span>Video, phone and home sessions that were held</span><b>{sessions}</b><Icon name={video ? 'up' : 'down'} /></button>
      {video && <SessionList memberId={memberId} compact />}
    </section>}
  </>;
  return (
    <div className="plc-stack vm">
      {placed ? <PlaceActions>{button}</PlaceActions> : button && <div>{button}</div>}
      {member && <ListCase memberId={memberId} />}
      {body}
      {booking && <BookVisit memberId={memberId} name={name} episodeId={only} ask={booking} onClose={() => setBooking(null)} />}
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
