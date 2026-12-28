// Booked and available time by staff member. Precedent: provider utilization in athenaOne: hours to book, hours booked, and what became of the appointments.
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Select, Tabs } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { download } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Head, MoreActions, Nothing, Notice, Page } from '../../ui/Page';
import { act } from '../cards/data';
import { useFilterOptions } from './api';
import { Sheet } from './Frame';
import { daysOf, PeriodPicker, type Range } from './PeriodPicker';

interface Totals { working: number | null; away: number | null; available: number | null; booked: number; share: number | null; appointments: number; kept: number; missed: number; canceled: number; weeks: number[] }
interface Row extends Totals { user_id: string; name: string; job_title: string | null; site: string | null; week_available?: number[] | null }
type Line = Row & { sum?: true; toggle?: true };
interface Booked { weeks: string[]; rows: Row[]; total: Totals; no_hours: number; may_see_all: boolean }
const PERIODS = ['this_week', 'next_week', 'last_month', 'this_month', 'next_month', 'last_quarter', 'this_quarter'];
const h = (v: number | null) => (v === null ? '' : v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })); const pct0 = (v: number | null) => (v === null ? '0%' : `${v.toLocaleString('en-US')}%`); const pct = (v: number | null) => (v === null ? <span className="ss-quiet">n/a</span> : `${v.toLocaleString('en-US')}%`); const n = (v: number) => (v || <span className="ss-quiet">0</span>);

export function BookedTimePage() {
  const { can } = useMeta(); const { message } = App.useApp(); const phone = useSize() === 'phone'; const options = useFilterOptions(); const [range, setRange] = useState<Range>(() => daysOf('this_month')); const [site, setSite] = useState<string>(); const [team, setTeam] = useState<string>(); const [everybody, setEverybody] = useState(false);
  const [params, setParams] = useSearchParams(); const byWeek = params.get('tab') === 'weeks';
  const ask = { from: range[0], to: range[1], ...(site ? { site_id: site } : {}), ...(team ? { team_id: team } : {}) }; const allowed = can('reports.view') && can('calendar_event.view');
  const q = useQuery({ queryKey: ['reports', 'booked-time', ask], queryFn: () => act<Booked>('show_booked_time', ask), placeholderData: (was) => was, enabled: allowed, retry: false }); const d = q.data;
  if (!allowed) return <Page open className="rp-page"><Nothing title="Your role does not allow you to open this report" /></Page>;
  const save = (format: string) => void download('/api/calendar/booked-time/export', { ...ask, format, ...(byWeek ? { by_week: true } : {}) }).catch((e: Error) => message.error(e.message));
  const list = (of: Array<{ id: string; name: string }> | undefined) => (of ?? []).map((x) => ({ value: x.id, label: x.name })); const sites = list(options.data?.sites); const teams = list(options.data?.teams);
  // Where nobody has working hours there is nothing to take a share of: the three columns would say nothing on every line.
  const unset = Boolean(d?.rows.length) && d!.no_hours === d!.rows.length;
  // The total stands last in the table, like in every report.
  // Who has the most booked stands first: a list by name hides the people with appointments among rows of zeros.
  const ranked = [...(d?.rows ?? [])].sort((a, b) => b.booked - a.booked || b.appointments - a.appointments || a.name.localeCompare(b.name));
  // Who has nothing booked is one line under the table, not rows of zeros.
  // By week and on a phone there is no column for canceled ones, so somebody with only those has nothing to show.
  const busy = ranked.filter((r) => r.booked || (!byWeek && !phone && (r.appointments || r.canceled))); const idle = busy.length ? ranked.length - busy.length : 0;
  const rows: Array<Line> = d?.rows.length ? [...(everybody || !idle ? ranked : busy), ...(idle > 0 ? [{ ...d.total, user_id: 'idle', name: '', job_title: null, site: null, toggle: true as const }] : []), ...(d.rows.length > 1 ? [{ ...d.total, ...(d.no_hours === d.rows.length ? { working: null, available: null } : {}), user_id: 'total', name: 'Total', job_title: byWeek && d.no_hours > 0 && d.no_hours < d.rows.length ? `${d.rows.length - d.no_hours} of ${d.rows.length} with working hours` : null, site: null, sum: true as const }] : [])] : [];
  type Column = { title: string; key: string; align?: 'right'; hidden?: boolean; render: (v: unknown, r: Line) => ReactNode };
  const who = (r: Line) => <><strong>{r.name}</strong>{(r.job_title || r.site) && <small className="l-quiet l-block l-tiny">{[r.job_title, r.site].filter(Boolean).join(', ')}</small>}</>;
  const onPhone = (r: Line, figure: ReactNode) => <span className="l-flex l-mid l-between l-g12 ss-full"><span className="l-min0">{who(r)}</span><b className="l-nowrap">{figure}</b></span>;
  const hoursOf = (v: number) => (v ? h(v) : '0');
  const day = (w: string) => formatDate(w).replace(/, \d{4}$/, '');
  // A week is named by its first and last day: the first and last of a period are often cut.
  const short = (w: string, k: number) => { const next = d!.weeks[k + 1]; const last = next ? new Date(Date.parse(`${next}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : range[1]; return `${day(w)} to ${day(last).replace(new RegExp(`^${day(w).slice(0, 3)} `), '')}`; };
  // The total's weeks are those of everybody with working hours and those without; only the first have something to be measured against.
  const openOf = (r: Line, k: number) => (r.sum ? (d?.rows.some((x) => x.week_available) ? d.rows.reduce((n, x) => n + (x.week_available?.[k] ?? 0), 0) : null) : r.week_available?.[k] ?? null);
  const bookedOf = (r: Line, k: number) => (r.sum ? d!.rows.reduce((n, x) => n + (x.week_available ? x.weeks[k]! : 0), 0) : r.weeks[k]!);
  const weekly = (r: Line, k: number) => (openOf(r, k) === null ? `${hoursOf(r.weeks[k]!)} h` : `${hoursOf(bookedOf(r, k))} of ${h(openOf(r, k))} h`);
  const counted = d ? d.rows.length - d.no_hours : 0;
  const weekColumns: Column[] = [
    { title: 'Staff member', key: 'name', render: (_, r) => (phone ? <>{who(r)}{(d?.weeks ?? []).map((w, k) => <span key={w} className="l-flex l-between l-g12 l-small ss-full"><span className="l-quiet">{short(w, k)}</span><span className="l-nowrap">{weekly(r, k)}</span></span>)}{!r.sum && r.week_available === null && <small className="l-quiet l-block">No working hours set</small>}</> : who(r)) },
    ...(d?.weeks ?? []).map((w, k): Column => ({ title: short(w, k), key: w, align: 'right', hidden: phone, render: (_, r) => <span className="l-nowrap">{weekly(r, k)}</span> })),
  ];
  const summaryColumns: Column[] = [
    { title: 'Staff member', key: 'name', render: (_, r) => (phone ? <>{onPhone(r, `${hoursOf(r.booked)} h booked`)}<small className="l-quiet l-block">{r.sum ? (counted && counted < d!.rows.length ? `${pct0(r.share)} of available, for the ${counted} of ${d!.rows.length} with working hours` : counted ? `${pct0(r.share)} of ${h(r.available)} h available` : 'No working hours set') : r.available === null ? 'No working hours set' : `${pct0(r.share)} of ${h(r.available)} h available`}</small></> : who(r)) },
    { title: 'Working hours', key: 'w', align: 'right', hidden: unset, render: (_, r) => (r.working === null ? r.sum ? '' : <span className="ss-quiet">Not set</span> : h(r.working)) }, { title: 'Time off and holidays', key: 'a', align: 'right', hidden: !rows.some((r) => r.away), render: (_, r) => (r.away ? h(r.away) : '') },
    { title: 'Available hours', key: 'v', align: 'right', hidden: unset, render: (_, r) => h(r.available) }, { title: 'Booked hours', key: 'b', align: 'right', render: (_, r) => hoursOf(r.booked) }, { title: 'Share booked', key: 's', align: 'right', hidden: unset, render: (_, r) => r.share === null ? pct(null) : <b>{pct(r.share)}</b> },
    { title: 'Appointments', key: 'n', align: 'right', render: (_, r) => n(r.appointments) }, { title: 'No outcome yet', key: 'o', align: 'right', render: (_, r) => n(r.appointments - r.kept - r.missed) }, { title: 'Kept', key: 'k', align: 'right', render: (_, r) => n(r.kept) }, { title: 'Missed', key: 'm', align: 'right', render: (_, r) => n(r.missed) }, { title: 'Canceled', key: 'c', align: 'right', render: (_, r) => n(r.canceled) },
  ];
  return (
    <Page open className="ss-report rp-page">
      <Head title={unset || phone ? 'Booked time' : 'Booked and available time'} tab="Booked and available time" back={{ to: '/reports', label: 'Reports' }}
        actions={can('data.export&calendar_event.export') && (phone ? <MoreActions items={[{ key: 'pdf', label: 'PDF' }, { key: 'xlsx', label: 'Excel' }, { key: 'csv', label: 'CSV' }].map((o) => ({ key: o.key, label: `Download ${o.label}`, onClick: () => save(o.key) }))} /> : <Dropdown trigger={['click']} menu={{ items: [{ key: 'pdf', label: 'PDF' }, { key: 'xlsx', label: 'Excel' }, { key: 'csv', label: 'CSV' }], onClick: ({ key }) => save(key) }}><Button icon={<Icon name="download" />}>Export</Button></Dropdown>)} />
      <div className="ss-dash-filters ss-no-print" role="group" aria-label="Filters">
        <PeriodPicker value={range} usual="this_month" periods={PERIODS} onChange={setRange} />
        {sites.length > 1 && <Select className="ss-dash-filter" allowClear placeholder="Site" aria-label="Site" value={site} onChange={setSite} options={sites} showSearch={searchBox(sites.length)} />}
        {teams.length > 0 && <Select className="ss-dash-filter" allowClear placeholder="Team" aria-label="Team" value={team} onChange={setTeam} options={teams} showSearch={searchBox(teams.length)} />}
      </div>
      <div className="ss-gap-top"><Notice of={[unset && { tone: 'info', title: 'No working hours are set', why: 'Set them to see available hours and the share booked.', action: can('scheduling.manage_others') && <Link to="/calendar/availability">Set working hours</Link> }]} /></div>
      {q.error ? <Nothing title="Could not load booked time" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error).message}</Nothing> : <Sheet>
        <Tabs activeKey={byWeek ? 'weeks' : 'totals'} onChange={(k) => setParams(k === 'weeks' ? { tab: k } : {}, { replace: true })} items={[{ key: 'totals', label: 'Totals' }, { key: 'weeks', label: 'By week' }]} />
        <DataTable<Line> showHeader={!phone} rowKey="user_id" loading={q.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No staff' }} cards={phone ? [] : byWeek ? [] : unset ? ['Booked hours', 'Appointments'] : ['Share booked', 'Booked hours', 'Available hours']}
          opens={{ to: (r) => (r.sum || r.toggle ? null : `/workforce/staff/${r.user_id}`), when: (r) => !r.sum && !r.toggle }} columns={(byWeek ? weekColumns : summaryColumns).filter((c) => !phone || c.key === 'name').map((c) => ({ ...c, render: (v: unknown, r: Line) => (!r.toggle ? c.render(v, r) : c.key === 'name' && <Button type="link" className="rp-idle ss-no-print" onClick={() => setEverybody(!everybody)}>{everybody ? 'Show only staff with appointments' : `Show ${idle} more with nothing booked`}</Button>) }))} />
        <p className="rp-note">{!unset && !byWeek && 'Available hours leave out holidays and approved time off. '}{byWeek && `${unset ? 'Booked hours' : 'Booked of available hours'}, Monday to Sunday. Without working hours, booked hours only. `}Overlapping appointments count once.{d && !unset && !byWeek && d.rows.length > 1 && d.no_hours > 0 && <> {d.no_hours === 1 ? '1 person has' : `${d.no_hours} people have`} no working hours, so their booked hours are not in the total share. {can('scheduling.manage_others') && <Link to="/calendar/availability">Set working hours</Link>}</>}</p>
      </Sheet>}
    </Page>
  );
}
