// The day sheet: everyone's appointments for a day, for the front desk and supervisors. Who has
// arrived and how long they have waited, who is in session, who has not been seen yet, and one-click
// check-in, start, complete, no-show, reschedule and cancel. Prints and downloads as a file.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Empty, Select, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { MoreFilters, Narrow, States } from '../../platform/Views';
import { MoreActions } from '../../ui/Page';
import { ListSearch } from '../../ui/ListBar';
import { Icon } from '../../ui/Icon';
import { ReminderRun } from './ReminderRunPage';
import { API_URL } from '../../config';
import { useMeta } from '../../lib/meta';
import { cal, errorText, useCalContext, useRefreshCalendar } from './api';
import { EventCard, EventTime, EventType, EventWho, isAppointment, isCancelled, minutesSince, RowActions, useEventActions, useNow, usePhone, useReschedule, useWhere, waitText } from './frontdesk/common';
import { useCalHost } from './host';
import { CalPage, StaffAvatar, StatusTag } from './shared';
import { usePrintRecord } from './print';
import { StatLine } from '../clinical/shared';
import { addDays, longDate, today as todayIn, type Day } from './time';
import type { CalEvent, Holiday } from './types';
import { DataTable, type RowOpens } from '../../platform/DataTable';

interface Agenda { time_zone: string; days: Array<{ date: Day; events: CalEvent[]; tasks: CalEvent[]; holidays: Holiday[] }> }

/** The day sheet, a view of the calendar: the day is the calendar's. */
export function DaySheet({ day: shownDay }: { day: Day }) {
  const { tz, format, boot, staffById } = useCalContext();
  const { can } = useMeta();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const today = todayIn(tz);
  // The reminders of a day are a state of its sheet (`?tab=reminders`). A chosen day stays; from today's sheet they open on tomorrow, the day people are reminded of.
  const reminding = params.get('tab') === 'reminders' && can('calendar_event.edit');
  const date = shownDay; const navigate = useNavigate();
  // From today's sheet the reminders open on tomorrow, the day people are reminded of (`?day=next`, also from the old address without a day); a chosen day stays.
  const next = params.get('day') === 'next';
  useEffect(() => { if (!next) return; const rest = new URLSearchParams(params); rest.delete('day'); void navigate(`/calendar/day-sheet/${date === today ? addDays(today, 1) : date}?${rest}`, { replace: true }); }, [next, params, date, today, navigate]);
  usePrintRecord('day_sheet', date);
  const who = params.get('staff') ?? (boot?.me.is_scheduler ? 'all' : 'me');
  const [group, setGroup] = useState<'time' | 'staff'>('time');
  const [filter, setFilter] = useState<'all' | 'waiting' | 'not_arrived' | 'in_session' | 'done' | 'cancelled' | 'rescheduled'>('all');
  const [q, setQ] = useState('');
  const site = params.get('site');
  const phone = usePhone();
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
    queryFn: () => cal<{ can_see: boolean; can_check: boolean; closed?: string[]; members: Record<string, Cover>; batch: { id: string; status: string; total: number; done: number; failed_count: number; skipped_count: number } | null }>(`/api/calendar/day-coverage?date=${date}`),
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
    if (cover.data?.closed?.includes(e.member_id)) return <Typography.Text type="secondary">You can’t open this member. Ask your supervisor.</Typography.Text>;
    const c = cover.data?.members[e.member_id];
    if (!c) return <Typography.Text type="secondary">Unverified</Typography.Text>;
    const tag = c.status === 'active' ? <Tag color="green" variant="filled">Active</Tag> : c.status === 'inactive' ? <Tag color="red" variant="filled">Not active</Tag> : <Tag color="orange" variant="filled">Not found</Tag>;
    return (
      <Space size={4} wrap>
        <Tooltip title={[c.headline, c.payer, c.for_date ? `For ${longDate(c.for_date)}` : null].filter(Boolean).join(' · ')}><Link to={`/o/eligibility_check/${c.check_id}`}>{tag}</Link></Tooltip>
        {(c.share_of_cost ?? 0) > 0 && <Tag color="gold" variant="outlined">Share of cost</Tag>}
        {!c.same_month && <Typography.Text type="secondary" className="l-tiny">From {c.for_date?.slice(0, 7)}</Typography.Text>}
      </Space>
    );
  };
  const day = data?.days[0];
  const all = useMemo(() => (day?.events ?? []).filter((e) => e.kind === 'appointment' || e.kind === 'event' || e.restricted === true).sort((a, b) => a.start_at.localeCompare(b.start_at)), [day]);
  const counts = {
    total: all.filter((e) => (isAppointment(e) || (e.restricted && e.title === 'Restricted appointment')) && !isCancelled(e) && e.status !== 'rescheduled').length,
    waiting: all.filter((e) => e.status === 'checked_in').length,
    in_session: all.filter((e) => e.status === 'in_session').length,
    not_arrived: all.filter((e) => ['scheduled', 'confirmed', 'requested'].includes(e.status) && e.kind === 'appointment').length,
    done: all.filter((e) => e.status === 'completed').length,
    no_show: all.filter((e) => e.status === 'no_show').length,
    cancelled: all.filter((e) => isCancelled(e)).length,
    rescheduled: all.filter((e) => e.status === 'rescheduled').length,
  };
  // Nobody arrives anywhere for a visit at the member's home, so nobody is late for it.
  const late = (e: CalEvent) => e.location_type !== 'member_home' && ['scheduled', 'confirmed'].includes(e.status) && new Date(e.start_at).getTime() < now - 10 * 60_000 && date === today;
  const shown = all.filter((e) => {
    if (filter === 'waiting' && e.status !== 'checked_in') return false;
    if (filter === 'not_arrived' && !['scheduled', 'confirmed', 'requested'].includes(e.status)) return false;
    if (filter === 'in_session' && e.status !== 'in_session') return false;
    if (filter === 'done' && !['completed', 'no_show'].includes(e.status)) return false;
    if (filter === 'cancelled' && !isCancelled(e)) return false;
    if (filter === 'rescheduled' && e.status !== 'rescheduled') return false;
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

  // The same person booked twice at one time: the rows say so.
  const overlaps = new Set(all.filter((a) => a.staff_id && !isCancelled(a) && all.some((b) => b.instance_id !== a.instance_id && b.staff_id === a.staff_id && !isCancelled(b) && b.start_at < a.end_at && a.start_at < b.end_at)).map((a) => a.instance_id));
  const columns = [
    { title: 'Time', key: 'time', width: 130, render: (_: unknown, e: CalEvent) => <span className={late(e) ? 'calf-late' : undefined}><EventTime event={e} tz={tz} format={format} />{late(e) && <Tag color="orange" className="calf-late-tag">Late</Tag>}{overlaps.has(e.instance_id) && <Tag color="orange" className="calf-late-tag">Overlaps</Tag>}</span> },
    { title: 'Member', key: 'who', width: 150, render: (_: unknown, e: CalEvent) => <button type="button" className="calf-linklike ds-who" onClick={() => host.showEvent(e)}><EventWho event={e} link={false} /></button> },
    { title: 'Type', key: 'type', width: 120, render: (_: unknown, e: CalEvent) => <EventType event={e} /> },
    ...(who !== 'me' && group === 'time' ? [{ title: 'Staff', key: 'staff', render: (_: unknown, e: CalEvent) => (e.staff_id ? <Space size={6}><StaffAvatar person={staffById.get(e.staff_id)} size={20} />{e._labels?.staff_id ?? staffById.get(e.staff_id)?.name}</Space> : null) }] : []),
    { title: 'Location', key: 'where', width: 340, render: (_: unknown, e: CalEvent) => where(e) },
    ...(shown.some((e) => e.description) ? [{ title: 'Details', key: 'details', width: 220, ellipsis: true, render: (_: unknown, e: CalEvent) => e.description }] : []),
    ...(cover.data?.can_see ? [{ title: 'Coverage', key: 'coverage', width: 120, render: (_: unknown, e: CalEvent) => coverage(e) }] : []),
    { title: 'Status', key: 'status', width: 140, render: (_: unknown, e: CalEvent) => <Space size={4} wrap><StatusTag status={e.status} own={e.agency_status} />{e.status === 'checked_in' && e.checked_in_at && <Typography.Text type="secondary" className="l-tiny">{waitText(minutesSince(e.checked_in_at, now))}</Typography.Text>}{e.confirmation_status === 'confirmed' && e.status === 'scheduled' && <Tag color="green">Confirmed by member</Tag>}</Space> },
    { title: '', key: 'actions', width: 160, align: 'right' as const, render: (_: unknown, e: CalEvent) => <RowActions event={e} get={get} label={e._labels?.member_id ?? e.title} /> },
  ];

  return (
    <CalPage
      title="Day sheet" subtitle={longDate(date)} wide view="day-sheet"
      extra={<>
        {can('calendar_event.edit') && <States options={[{ value: 'appointments', label: 'Appointments' }, { value: 'reminders', label: 'Reminders' }]} value={reminding ? 'reminders' : 'appointments'} onChange={(v) => set({ tab: v === 'reminders' ? 'reminders' : null, day: v === 'reminders' && date === today ? 'next' : null })} />}
        {!reminding && <>
        <span className="ss-toolbar-spacer" />
        {!checking && cover.data?.batch && (cover.data.batch.failed_count + cover.data.batch.skipped_count) > 0 && <Link to={`/eligibility?batch=${cover.data.batch.id}`}>{cover.data.batch.failed_count + cover.data.batch.skipped_count} could not be checked</Link>}
        {checking && <Typography.Text type="secondary">Checking eligibility {cover.data?.batch?.done ?? 0} of {cover.data?.batch?.total ?? 0}</Typography.Text>}
        <ListSearch what="day sheet" value={q} onChange={setQ} />
        <MoreFilters active={(site ? 1 : 0) + (who !== 'me' ? 1 : 0) + (who !== 'me' && group === 'staff' ? 1 : 0)}>
          <Select
            className="calf-staff-select" value={who} onChange={(v) => set({ staff: v })} showSearch={{ optionFilterProp: 'label' }} aria-label="Whose appointments"
            options={[{ value: 'me', label: 'My appointments' }, ...(boot?.me.is_scheduler || can('calendar_event.view') ? [{ value: 'all', label: 'All staff' }] : []), ...(boot?.staff ?? []).map((s) => ({ value: s.id, label: s.name }))]}
          />
          {(boot?.sites.length ?? 0) > 1 && <Select className="calf-staff-select" value={site ?? ''} onChange={(v) => set({ site: v || null })} showSearch={{ optionFilterProp: 'label' }} aria-label="Site" options={[{ value: '', label: 'All sites' }, ...(boot?.sites ?? []).map((x) => ({ value: x.id, label: x.name }))]} />}
          {who !== 'me' && <Narrow label="Group by" value={group} onChange={setGroup} options={[{ value: 'time', label: 'By time' }, { value: 'staff', label: 'By staff' }]} />}
        </MoreFilters>
        <MoreActions items={[
          { key: 'refresh', label: 'Refresh', icon: <Icon name="refresh" />, disabled: isFetching, onClick: () => { refresh(); void refetch(); } },
          ...(cover.data?.can_check ? [{ key: 'eligibility', label: 'Check eligibility', icon: <Icon name="shield" />, disabled: starting || checking, onClick: () => void checkAll() }] : []),
          ...(can('feature.print') ? [{ key: 'print', label: 'Print', icon: <Icon name="print" />, onClick: () => window.print() }] : []),
          ...(can('data.export&calendar_event.export') ? [{ key: 'download', label: 'Download', icon: <Icon name="download" />, onClick: () => window.location.assign(`${API_URL}/api/calendar/agenda?date=${date}&days=1&staff_ids=${staffIds.join(',')}&format=csv${site ? `&site_id=${site}` : ''}`) }] : []),
        ]} />
        </>}
      </>}
    >
      {reminding ? <ReminderRun date={date} /> : <>
      {day?.holidays?.length ? <Alert type={day.holidays.some((h) => h.closed) ? 'warning' : 'info'} showIcon className="ss-gap-bottom" title={`${day.holidays.map((h) => h.title).join(', ')}${day.holidays.some((h) => h.closed) ? ' · Agency closed' : ''}`} /> : null}
      <StatLine items={([['total', 'appointments', 'all'], ['not_arrived', 'not arrived', 'not_arrived'], ['waiting', 'waiting', 'waiting'], ['in_session', 'in session', 'in_session'], ['done', 'done', 'done'], ['no_show', 'no-shows', 'done'], ['cancelled', 'canceled', 'cancelled'], ['rescheduled', 'rescheduled', 'rescheduled']] as const).filter(([key]) => key === 'total' || counts[key] > 0).map(([key, label, f]) => ({
        label: filter === f && f !== 'all' && key !== 'no_show' ? `${label} (showing)` : label, value: counts[key], tone: key === 'no_show' && counts[key] ? 'warn' as const : undefined,
        hint: f === 'all' ? 'Show all' : 'Show only these', onClick: () => setFilter(filter === f ? 'all' : f),
      }))} />
      {waitingRoom.length > 0 && date === today && (
        <Card size="small" title={`Waiting room (${waitingRoom.length})`} className="calf-waiting ss-gap-bottom">
          <div className="l-grid l-g6">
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
      {filter !== 'all' && <Button className="ss-gap-bottom" onClick={() => setFilter('all')}>Show all</Button>}
      {error ? <Alert type="error" showIcon title="Could not load the day sheet" description={errorText(error)} action={<Button onClick={() => void refetch()}>Retry</Button>} /> : isPending ? <Skeleton active paragraph={{ rows: 8 }} /> : shown.length === 0 ? (
        <Empty description={all.length ? 'No appointments' : `No appointments on ${longDate(date)}`}><Button type="primary" onClick={() => host.newEntry({ kind: 'appointment', start_at: new Date().toISOString(), end_at: new Date(Date.now() + 3600_000).toISOString() })}>Book appointment</Button></Empty>
      ) : phone ? (
        <div className="l-grid l-g8">{shown.map((e) => <EventCard key={e.instance_id} event={e} tz={tz} format={format} get={get} staffName={who !== 'me' ? e._labels?.staff_id : null} onOpen={host.showEvent} opens={opens} extra={<>{overlaps.has(e.instance_id) && <Tag color="orange">Overlaps</Tag>}<StatusTag status={e.status} own={e.agency_status} /></>} />)}</div>
      ) : group === 'staff' && who !== 'me' ? (
        <div className="l-grid l-g12">
          {byStaff.map(([staffId, list]) => (
            <Card key={staffId} size="small" title={<Space><StaffAvatar person={staffById.get(staffId)} size={22} />{staffById.get(staffId)?.name ?? 'Unassigned'}<Typography.Text type="secondary">{list.length}</Typography.Text></Space>} className="calf-group">
              <DataTable opens={opens} size="small" rowKey="instance_id" dataSource={list} pagination={false} columns={columns} rowClassName={(e) => (isCancelled(e) ? 'calf-row-quiet' : '')} />
            </Card>
          ))}
        </div>
      ) : (
        <DataTable locale={{ emptyText: 'No appointments' }} opens={opens} size="middle" rowKey="instance_id" dataSource={shown} pagination={false} columns={columns} scroll={{ x: 900 }} rowClassName={(e) => (isCancelled(e) ? 'calf-row-quiet' : '')} />
      )}
      </>}
      {reschedule.dialog}
    </CalPage>
  );
}
