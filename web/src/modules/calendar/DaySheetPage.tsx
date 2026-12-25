// The day sheet: everyone's appointments for a day, for the front desk and supervisors. Who has
// arrived and how long they have waited, whose visit is in progress, who has not been seen yet, and one-click
// check-in, start, complete, no-show, reschedule and cancel. Prints and downloads as a file.
import { DownloadOutlined, LeftOutlined, PrinterOutlined, ReloadOutlined, RightOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Empty, Input, Popover, Segmented, Select, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import { useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { API_URL } from '../../config';
import { useMeta } from '../../lib/meta';
import { cal, errorText, useCalContext, useRefreshCalendar } from './api';
import { EventCard, EventTime, EventType, EventWho, isAppointment, isCancelled, minutesSince, RowActions, useEventActions, useNow, usePhone, useReschedule, useWhere, waitText } from './frontdesk/common';
import { CalHost, useCalHost } from './host';
import { CalPage, DayPicker, StaffAvatar, StatusTag } from './shared';
import { usePrintRecord } from './print';
import { StatLine } from '../clinical/shared';
import { addDays, durationText, isDay, longDate, today as todayIn, type Day } from './time';
import type { CalEvent, Holiday } from './types';
import { DataTable, type RowOpens } from '../../platform/DataTable';
import { NameSlot } from '../../ui/Frame';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { ListSearch } from '../../ui/ListBar';
import { Head, MoreActions } from '../../ui/Page';

interface Agenda { time_zone: string; days: Array<{ date: Day; events: CalEvent[]; tasks: CalEvent[]; holidays: Holiday[] }> }

export function DaySheetPage() {
  return <CalHost><DaySheet /></CalHost>;
}

function DaySheet() {
  const { tz, format, boot, staffById } = useCalContext();
  const { can } = useMeta();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams(); const navigate = useNavigate();
  const today = todayIn(tz);
  const date: Day = isDay(params.get('date')) ? params.get('date')! : today;
  usePrintRecord('day_sheet', date);
  const who = params.get('staff') ?? (boot?.me.is_scheduler ? 'all' : 'me');
  const [group, setGroup] = useState<'time' | 'staff'>('time');
  // On a phone a pressed row shows its buttons; until one is pressed, the next arrival stands open.
  const [openRow, setOpenRow] = useState<string | null | undefined>(undefined);
  /** Where a finger came down on the week: a stroke to the left shows the next week, to the right the week before (as in Jobber's schedule). */
  const swipe = useRef<number | null>(null);
  /** The small window for another day closes when a day was chosen. */
  const [jumping, setJumping] = useState(false);
  const [filter, setFilter] = useState<'all' | 'waiting' | 'not_arrived' | 'in_session' | 'done' | 'cancelled'>('all');
  const [q, setQ] = useState('');
  const site = params.get('site');
  const phone = usePhone();
  const bar = useContext(NameSlot);
  const now = useNow();
  const host = useCalHost();
  const opens: RowOpens<CalEvent> = { run: (e) => host.showEvent(e) };
  const refresh = useRefreshCalendar();
  const reschedule = useReschedule();
  const get = useEventActions({ onReschedule: reschedule.open });
  const where = useWhere();
  const set = (patch: Record<string, string | null>) => { const next = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) { if (v === null) next.delete(k); else next.set(k, v); } setParams(next, { replace: true }); };
  const staffIds = who === 'all' ? (boot?.staff ?? []).map((s) => s.id) : who === 'me' ? [boot?.me.id ?? ''] : [who];
  const { data, isPending, error, refetch, isFetching } = useQuery({
    queryKey: ['cal', 'agenda', 'day-sheet', date, staffIds],
    queryFn: () => cal<Agenda>(`/api/calendar/agenda?date=${date}&days=1&staff_ids=${staffIds.join(',')}`),
    enabled: Boolean(boot), refetchInterval: date === today ? 30_000 : false,
  });
  // Coverage for the day's members: the latest answer for each, and one button that checks everyone booked that day.
  interface Cover { check_id: string; status: string | null; active: boolean | null; headline: string | null; payer: string | null; for_date: string | null; same_month: boolean; checked_at: string | null; share_of_cost: number | null }
  const cover = useQuery({
    queryKey: ['cal', 'day-coverage', date],
    queryFn: () => cal<{ can_see: boolean; can_check: boolean; members: Record<string, Cover>; batch: { id: string; status: string; total: number; done: number; failed_count: number; skipped_count: number } | null }>(`/api/calendar/day-coverage?date=${date}`),
    enabled: Boolean(boot), refetchInterval: (q) => (['queued', 'running'].includes(q.state.data?.batch?.status ?? '') ? 2500 : false),
  });
  const checking = ['queued', 'running'].includes(cover.data?.batch?.status ?? '');
  const [starting, setStarting] = useState(false);
  const checkAll = async () => {
    setStarting(true);
    try { const r = await cal<{ members: number }>('/api/calendar/day-coverage', { json: { date } }); void message.info(`Checking coverage for ${r.members} member${r.members === 1 ? '' : 's'}`); await cover.refetch(); }
    catch (e) { void message.error(errorText(e)); } finally { setStarting(false); }
  };
  const coverage = (e: CalEvent) => {
    if (!e.member_id || e.kind !== 'appointment') return null;
    const c = cover.data?.members[e.member_id];
    if (!c) return <Typography.Text type="secondary">Unverified</Typography.Text>;
    const tag = c.status === 'active' ? <Tag color="green" variant="filled">Active</Tag> : c.status === 'inactive' ? <Tag color="red" variant="filled">Not active</Tag> : <Tag color="orange" variant="filled">Not found</Tag>;
    return (
      <Space size={4} wrap>
        <Tooltip title={[c.headline, c.payer, c.for_date ? `For ${longDate(c.for_date)}` : null].filter(Boolean).join(' · ')}><Link to={`/o/eligibility_check/${c.check_id}`}>{tag}</Link></Tooltip>
        {(c.share_of_cost ?? 0) > 0 && <Tag color="gold" variant="outlined">Share of cost</Tag>}
        {!c.same_month && <Typography.Text type="secondary" className="calf-wait">From {c.for_date?.slice(0, 7)}</Typography.Text>}
      </Space>
    );
  };
  const day = data?.days[0];
  const all = useMemo(() => (day?.events ?? []).filter((e) => e.kind === 'appointment' || e.kind === 'event').sort((a, b) => a.start_at.localeCompare(b.start_at)), [day]);
  const late = (e: CalEvent) => ['scheduled', 'confirmed'].includes(e.status) && new Date(e.start_at).getTime() < now - 10 * 60_000 && date === today;
  const open = all.filter((e) => ['scheduled', 'confirmed', 'requested'].includes(e.status) && e.kind === 'appointment');
  const ahead = (e: CalEvent) => new Date(e.start_at).getTime() >= now - 10 * 60_000;
  const counts = {
    total: all.filter((e) => isAppointment(e) && !isCancelled(e) && e.status !== 'rescheduled').length,
    waiting: all.filter((e) => e.status === 'checked_in').length,
    in_session: all.filter((e) => e.status === 'in_session').length,
    // Three different things, never one word: a visit that should have begun, one still ahead, and one of a time gone by that nobody marked.
    late: open.filter(late).length,
    to_come: open.filter(ahead).length,
    not_arrived: open.filter((e) => !late(e) && !ahead(e)).length,
    done: all.filter((e) => e.status === 'completed').length,
    no_show: all.filter((e) => e.status === 'no_show').length,
    moved: all.filter((e) => e.status === 'rescheduled').length,
    cancelled: all.filter(isCancelled).length,
  };
  const shown = all.filter((e) => {
    if (filter === 'waiting' && e.status !== 'checked_in') return false;
    if (filter === 'not_arrived' && !['scheduled', 'confirmed', 'requested'].includes(e.status)) return false;
    if (filter === 'in_session' && e.status !== 'in_session') return false;
    if (filter === 'done' && !['completed', 'no_show'].includes(e.status)) return false;
    if (filter === 'cancelled' && !(isCancelled(e) || e.status === 'rescheduled')) return false;
    if (site && e.site_id !== site) return false;
    if (q.trim()) { const t = q.trim().toLowerCase(); return [e.title, e._labels?.member_id, e._labels?.staff_id, e._labels?.appointment_type_id].some((x) => x?.toLowerCase().includes(t)); }
    return true;
  });
  const waitingRoom = all.filter((e) => e.status === 'checked_in').sort((a, b) => (a.checked_in_at ?? '').localeCompare(b.checked_in_at ?? ''));

  const byStaff = useMemo(() => {
    const map = new Map<string, CalEvent[]>();
    for (const e of shown) { const k = e.staff_id ?? 'none'; map.set(k, [...(map.get(k) ?? []), e]); }
    return [...map.entries()].sort(([a], [b]) => (staffById.get(a)?.name ?? '').localeCompare(staffById.get(b)?.name ?? ''));
  }, [shown, staffById]);

  const columns = [
    { title: 'Time', key: 'time', width: 150, render: (_: unknown, e: CalEvent) => <span className={late(e) ? 'calf-late' : undefined}><EventTime event={e} tz={tz} format={format} />{late(e) && <Tag color="orange" className="calf-late-tag">Late</Tag>}</span> },
    { title: 'Member', key: 'who', render: (_: unknown, e: CalEvent) => <button type="button" className="calf-linklike" onClick={() => host.showEvent(e)}><EventWho event={e} link={false} /></button> },
    { title: 'Type', key: 'type', render: (_: unknown, e: CalEvent) => <EventType event={e} /> },
    ...(who !== 'me' && group === 'time' ? [{ title: 'Staff', key: 'staff', render: (_: unknown, e: CalEvent) => (e.staff_id ? <Space size={6}><StaffAvatar person={staffById.get(e.staff_id)} size={20} />{e._labels?.staff_id ?? staffById.get(e.staff_id)?.name}</Space> : null) }] : []),
    { title: 'Location', key: 'where', render: (_: unknown, e: CalEvent) => where(e) },
    ...(shown.some((e) => e.description) ? [{ title: 'Details', key: 'details', width: 220, ellipsis: true, render: (_: unknown, e: CalEvent) => e.description }] : []),
    ...(cover.data?.can_see ? [{ title: 'Coverage', key: 'coverage', width: 170, render: (_: unknown, e: CalEvent) => coverage(e) }] : []),
    { title: 'Status', key: 'status', width: 170, render: (_: unknown, e: CalEvent) => <Space size={4} wrap><StatusTag of={e} />{e.status === 'checked_in' && e.checked_in_at && <Typography.Text type="secondary" className="calf-wait">{waitText(minutesSince(e.checked_in_at, now))}</Typography.Text>}{e.confirmation_status === 'confirmed' && e.status === 'scheduled' && <Tag color="green">Confirmed by member</Tag>}</Space> },
    { title: '', key: 'actions', width: 170, render: (_: unknown, e: CalEvent) => <RowActions event={e} get={get} label={e._labels?.member_id ?? e.title} /> },
  ];

  const counters = (
    <StatLine items={([['total', 'appointments', 'all'], ['late', 'late', 'not_arrived'], ['to_come', 'to come', 'not_arrived'], ['not_arrived', 'not arrived', 'not_arrived'], ['waiting', 'waiting', 'waiting'], ['in_session', 'in progress', 'in_session'], ['done', 'done', 'done'], ['no_show', 'no-shows', 'done'], ['moved', 'rescheduled', 'cancelled'], ['cancelled', 'canceled', 'cancelled']] as const).filter(([key]) => key === 'total' || counts[key] > 0).map(([key, label, f]) => ({
        label: filter === f && f !== 'all' && key !== 'no_show' ? `${label} (showing)` : label, value: counts[key], tone: (key === 'no_show' || key === 'late') && counts[key] ? 'warn' as const : undefined,
        hint: f === 'all' ? 'Show all' : 'Show only these', onClick: () => setFilter(filter === f ? 'all' : f),
      }))} />
  );
  const closed = day?.holidays?.length ? <Alert type={day.holidays.some((h) => h.closed) ? 'warning' : 'info'} showIcon className="ss-gap-bottom" title={`${day.holidays.map((h) => h.title).join(', ')}${day.holidays.some((h) => h.closed) ? ' · Agency closed' : ''}`} /> : null;
  // A phone (after Jobber's schedule): the day is the title in the bar, a week of days to tap, one line with search and Filter, then a row for each visit.
  if (bar) {
    const first = addDays(date, -new Date(`${date}T12:00:00Z`).getUTCDay()); const week = Array.from({ length: 7 }, (_, i) => addDays(first, i));
    const narrowed = (site ? 1 : 0) + (params.get('staff') ? 1 : 0) + (filter === 'all' ? 0 : 1);
    const states = ([['not_arrived', 'Not arrived'], ['waiting', 'Waiting'], ['in_session', 'In progress'], ['done', 'Done'], ['cancelled', 'Canceled or rescheduled']] as const);
    const said = ([['total', 'appointments', 'all'], ['late', 'late', 'not_arrived'], ['to_come', 'to come', 'not_arrived'], ['not_arrived', 'not arrived', 'not_arrived'], ['waiting', 'waiting', 'waiting'], ['in_session', 'in progress', 'in_session'], ['done', 'done', 'done'], ['no_show', 'no-shows', 'done'], ['moved', 'rescheduled', 'cancelled'], ['cancelled', 'canceled', 'cancelled']] as const).filter(([key]) => key === 'total' || counts[key] > 0);
    const next = date === today ? shown.find((e) => !isCancelled(e) && ['scheduled', 'confirmed'].includes(e.status ?? '') && get(e).primary) : undefined;
    return (
      <div className="ss-page ss-list ls-led cal-subpage ds-phone">
        <Head title="Day sheet" />
        {createPortal(<>
          <Popover trigger="click" placement="bottomLeft" arrow={false} open={jumping} onOpenChange={setJumping} content={<div className="ds-jump"><DayPicker ariaLabel="Day" value={date} onChange={(d) => { if (d) { set({ date: d }); setJumping(false); } }} /><Button type="link" disabled={date === today} onClick={() => { set({ date: null }); setJumping(false); }}>Today</Button></div>}>
            <button type="button" className="ls-view" aria-label={`Day: ${longDate(date)}`}><b>{longDate(date).split(', ')[1]?.split(' ')[0] ?? longDate(date)}</b><Icon name="down" size={12} /></button>
          </Popover>
          <MoreActions items={[
            who !== 'me' ? { key: 'group', label: group === 'staff' ? 'Group by time' : 'Group by staff', onClick: () => setGroup(group === 'staff' ? 'time' : 'staff') } : null,
            { key: 'refresh', label: 'Refresh', onClick: () => { refresh(); void refetch(); } },
            cover.data?.can_check ? { key: 'check', label: checking ? `Checking eligibility ${cover.data?.batch?.done ?? 0} of ${cover.data?.batch?.total ?? 0}` : 'Check eligibility', disabled: starting || checking, onClick: () => void checkAll() } : null,
            !checking && cover.data?.batch && (cover.data.batch.failed_count + cover.data.batch.skipped_count) > 0 ? { key: 'failed', label: <Link to={`/eligibility?batch=${cover.data.batch.id}`}>{cover.data.batch.failed_count + cover.data.batch.skipped_count} could not be checked</Link> } : null,
            can('feature.print') ? { key: 'print', label: 'Print', onClick: () => window.print() } : null,
            can('data.export&calendar_event.export') ? { key: 'download', label: <a href={`${API_URL}/api/calendar/agenda?date=${date}&days=1&staff_ids=${staffIds.join(',')}&format=csv${site ? `&site_id=${site}` : ''}`}>Download</a> } : null,
          ].filter((x): x is NonNullable<typeof x> => Boolean(x))} />
        </>, bar)}
        <Segmented block className="ds-as ss-joined" aria-label="Show as" value="list" onChange={(v) => { if (v === 'day') navigate(`/calendar/day/${date}`); }} options={[{ value: 'day', label: 'Day' }, { value: 'list', label: 'List' }]} />
        <div className="ds-week" role="group" aria-label="Week" onTouchStart={(e) => { swipe.current = e.touches[0]?.clientX ?? null; }} onTouchEnd={(e) => { const from = swipe.current; swipe.current = null; const moved = from === null ? 0 : (e.changedTouches[0]?.clientX ?? from) - from; if (Math.abs(moved) > 48) set({ date: addDays(date, moved < 0 ? 7 : -7) }); }}>
          <button type="button" className="ds-step" aria-label="Previous week" onClick={() => set({ date: addDays(date, -7) })}><Icon name="left" size={16} /></button>
          {week.map((d, i) => <button key={d} type="button" aria-pressed={d === date} aria-label={longDate(d)} className={d === date ? 'is-on' : d === today ? 'is-today' : undefined} onClick={() => set({ date: d === today ? null : d })}><small>{'SMTWTFS'[i]}</small><b>{Number(d.slice(8))}</b></button>)}
          <button type="button" className="ds-step" aria-label="Next week" onClick={() => set({ date: addDays(date, 7) })}><Icon name="right" size={16} /></button>
        </div>
        <div className="ss-list-toolbar">
          <ListSearch what="appointments" value={q} onChange={setQ} />
          <Popover trigger="click" placement="bottomRight" arrow={false} content={<div className="ds-jump">
            <Select value={filter} onChange={setFilter} aria-label="Status" options={[{ value: 'all', label: 'Every status' }, ...states.map(([value, label]) => ({ value, label }))]} />
            {(boot?.sites.length ?? 0) > 1 && <Select value={site ?? ''} onChange={(v) => set({ site: v || null })} showSearch={{ optionFilterProp: 'label' }} aria-label="Site" options={[{ value: '', label: 'All sites' }, ...(boot?.sites ?? []).map((x) => ({ value: x.id, label: x.name }))]} />}
            <Select value={who} onChange={(v) => set({ staff: v })} showSearch={{ optionFilterProp: 'label' }} aria-label="Whose appointments"
              options={[{ value: 'me', label: 'My appointments' }, ...(boot?.me.is_scheduler || can('calendar_event.view') ? [{ value: 'all', label: 'All staff' }] : []), ...(boot?.staff ?? []).map((x) => ({ value: x.id, label: x.name }))]} />
          </div>}>
            <Button type="text" icon={<Icon name="filter" />} className={narrowed ? 'ls-on' : undefined} aria-label="Filter">{narrowed > 0 && <b>{narrowed}</b>}</Button>
          </Popover>
        </div>
        {closed}
        <p className="ds-said">{said.map(([key, label, f], i) => <span key={key}>{i > 0 && ', '}<button type="button" aria-pressed={f !== 'all' && filter === f} title={f === 'all' ? 'Show all' : 'Show only these'} onClick={() => setFilter(f === 'all' || filter === f ? 'all' : f)}>{counts[key]} {counts[key] === 1 ? label.replace(/s$/, '') : label}</button></span>)}</p>
        {error ? <Alert type="error" showIcon title="Could not load the day sheet" description={errorText(error)} action={<Button onClick={() => void refetch()}>Retry</Button>} /> : isPending ? <Skeleton active paragraph={{ rows: 8 }} /> : shown.length === 0 ? <div className="ds-none"><p>{all.length ? 'No appointments' : `No appointments on ${longDate(date)}`}</p><Button onClick={() => host.newEntry({ kind: 'appointment', start_at: new Date().toISOString(), end_at: new Date(Date.now() + 3600_000).toISOString() })}>Book appointment</Button></div> : (
          <>
            {waitingRoom.length > 0 && date === today && (
              <p className="ds-waits"><b>Waiting room</b>{waitingRoom.map((e) => <button key={e.instance_id} type="button" className={minutesSince(e.checked_in_at ?? e.start_at, now) > 15 ? 'is-long' : undefined} onClick={() => setOpenRow(e.instance_id)}><b>{e._labels?.member_id ?? e.title}</b><span>{minutesSince(e.checked_in_at ?? e.start_at, now) < 1 ? 'Just arrived' : durationText(minutesSince(e.checked_in_at ?? e.start_at, now))} · <EventTime event={e} tz={tz} format={format} start />{who !== 'me' && e._labels?.staff_id ? ` · ${e._labels.staff_id}` : ''}</span></button>)}</p>
            )}
            {(group === 'staff' && who !== 'me' ? byStaff : [['', shown] as [string, CalEvent[]]]).map(([staffId, list]) => (
              <section key={staffId || 'all'} aria-label={staffId ? staffById.get(staffId)?.name ?? 'Unassigned' : 'Appointments'}>
                {staffId && <h2 className="ds-staff">{staffById.get(staffId)?.name ?? 'Unassigned'}<span>{list.length}</span></h2>}
                <ul className="ds-rows">
                  {list.map((e) => { const on = openRow === undefined ? e === next : openRow === e.instance_id; return (
                    <li key={e.instance_id} className={isCancelled(e) ? 'is-quiet' : undefined}>
                      <button type="button" className="ds-row" aria-expanded={on} onClick={() => setOpenRow(on ? null : e.instance_id)}>
                        <span className="ds-time"><EventTime event={e} tz={tz} format={format} start /></span>
                        {e.member_id && !e.is_group ? <Face name={e._labels?.member_id ?? ''} /> : <span className="ds-kind"><Icon name={e.is_group ? 'members' : 'calendar'} size={20} /></span>}
                        <span className="ds-who"><b><EventWho event={e} link={false} /></b><span className="ds-state"><StatusTag of={e} /></span><small>{late(e) && <b className="ds-late">Late</b>}{e.status === 'checked_in' && e.checked_in_at ? `${waitText(minutesSince(e.checked_in_at, now))} · ` : ''}<EventType event={e} /> {where(e)}{who !== 'me' && group !== 'staff' && e._labels?.staff_id ? ` · ${e._labels.staff_id}` : ''}</small></span>
                      </button>
                      {on && <div className="ds-do"><RowActions event={e} get={get} label={e._labels?.member_id ?? e.title} size="middle" /><Button type="text" onClick={() => host.showEvent(e)}>Details</Button></div>}
                    </li>
                  ); })}
                </ul>
              </section>
            ))}
          </>
        )}
        {reschedule.dialog}
      </div>
    );
  }
  return (
    <CalPage
      title="Day sheet" subtitle={longDate(date)} wide
      extra={<>
        <div className="calf-day"><Space.Compact>
          <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => set({ date: addDays(date, -1) })} />
          <Button onClick={() => set({ date: null })} disabled={date === today}>Today</Button>
          <Button icon={<RightOutlined />} aria-label="Next day" onClick={() => set({ date: addDays(date, 1) })} />
        </Space.Compact>
        <DayPicker ariaLabel="Day" value={date} onChange={(d) => d && set({ date: d })} /></div>
        <div className="calf-whose">
        {(boot?.sites.length ?? 0) > 1 && <Select className="calf-staff-select" value={site ?? ''} onChange={(v) => set({ site: v || null })} showSearch={{ optionFilterProp: 'label' }} aria-label="Site" options={[{ value: '', label: 'All sites' }, ...(boot?.sites ?? []).map((x) => ({ value: x.id, label: x.name }))]} />}
        <Select
          className="calf-staff-select" value={who} onChange={(v) => set({ staff: v })} showSearch={{ optionFilterProp: 'label' }} aria-label="Whose appointments"
          options={[{ value: 'me', label: 'My appointments' }, ...(boot?.me.is_scheduler || can('calendar_event.view') ? [{ value: 'all', label: 'All staff' }] : []), ...(boot?.staff ?? []).map((s) => ({ value: s.id, label: s.name }))]}
        /></div>
        <div className="calf-do"><Button icon={<ReloadOutlined />} aria-label="Refresh" loading={isFetching} onClick={() => { refresh(); void refetch(); }} />
        {cover.data?.can_check && <Button icon={<SafetyCertificateOutlined />} loading={starting || checking} onClick={() => void checkAll()}>{checking ? `Checking eligibility ${cover.data?.batch?.done ?? 0} of ${cover.data?.batch?.total ?? 0}` : 'Check eligibility'}</Button>}
        {!checking && cover.data?.batch && (cover.data.batch.failed_count + cover.data.batch.skipped_count) > 0 && <Link to={`/eligibility?batch=${cover.data.batch.id}`}>{cover.data.batch.failed_count + cover.data.batch.skipped_count} could not be checked</Link>}
        {can('feature.print') && <Button icon={<PrinterOutlined />} onClick={() => window.print()}>Print</Button>}
        {can('data.export&calendar_event.export') && <Button icon={<DownloadOutlined />} href={`${API_URL}/api/calendar/agenda?date=${date}&days=1&staff_ids=${staffIds.join(',')}&format=csv${site ? `&site_id=${site}` : ''}`}>Download</Button>}</div>
      </>}
    >
      {closed}
      {counters}
      {waitingRoom.length > 0 && date === today && (
        <Card size="small" title={`Waiting room (${waitingRoom.length})`} className="calf-waiting ss-gap-bottom">
          <div className="calf-waiting-list">
            {waitingRoom.map((e) => (
              <div key={e.instance_id} className={minutesSince(e.checked_in_at ?? e.start_at, now) > 15 ? 'calf-waiting-item is-long' : 'calf-waiting-item'}>
                <EventWho event={e} />
                <Typography.Text type="secondary">{waitText(minutesSince(e.checked_in_at ?? e.start_at, now))} · {e._labels?.staff_id ?? 'Staff'} · <EventTime event={e} tz={tz} format={format} /></Typography.Text>
                <RowActions event={e} get={get} label={e._labels?.member_id ?? e.title} />
              </div>
            ))}
          </div>
        </Card>
      )}
      <Space wrap className="calf-toolbar">
        <Input.Search allowClear placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="calf-search" aria-label="Search day sheet" />
        {who !== 'me' && <Segmented value={group} onChange={(v) => setGroup(v as 'time' | 'staff')} options={[{ value: 'time', label: 'By time' }, { value: 'staff', label: 'By staff' }]} aria-label="Group by" />}
        {filter !== 'all' && <Button onClick={() => setFilter('all')}>Show all</Button>}
      </Space>
      {error ? <Alert type="error" showIcon title="Could not load the day sheet" description={errorText(error)} action={<Button onClick={() => void refetch()}>Retry</Button>} /> : isPending ? <Skeleton active paragraph={{ rows: 8 }} /> : shown.length === 0 ? (
        <Empty description={all.length ? 'No appointments' : `No appointments on ${longDate(date)}`}><Button type="primary" onClick={() => host.newEntry({ kind: 'appointment', start_at: new Date().toISOString(), end_at: new Date(Date.now() + 3600_000).toISOString() })}>Book appointment</Button></Empty>
      ) : phone ? (
        <div className="calf-cards">{shown.map((e) => <EventCard key={e.instance_id} event={e} tz={tz} format={format} get={get} staffName={who !== 'me' ? e._labels?.staff_id : null} onOpen={host.showEvent} opens={opens} extra={<StatusTag of={e} />} />)}</div>
      ) : group === 'staff' && who !== 'me' ? (
        <div className="calf-groups">
          {byStaff.map(([staffId, list]) => (
            <Card key={staffId} size="small" title={<Space><StaffAvatar person={staffById.get(staffId)} size={22} />{staffById.get(staffId)?.name ?? 'Unassigned'}<Typography.Text type="secondary">{list.length}</Typography.Text></Space>} className="calf-group">
              <DataTable opens={opens} size="small" rowKey="instance_id" dataSource={list} pagination={false} columns={columns} rowClassName={(e) => (isCancelled(e) ? 'calf-row-quiet' : '')} />
            </Card>
          ))}
        </div>
      ) : (
        <DataTable locale={{ emptyText: 'No appointments' }} opens={opens} size="middle" rowKey="instance_id" dataSource={shown} pagination={false} columns={columns} scroll={{ x: 900 }} rowClassName={(e) => (isCancelled(e) ? 'calf-row-quiet' : late(e) ? 'calf-row-late' : '')} />
      )}
      {reschedule.dialog}
    </CalPage>
  );
}
