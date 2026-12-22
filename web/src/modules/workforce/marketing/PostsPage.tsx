// Posts: the list and the month calendar of marketing posts, with status, channel and author filters.
// Follows the Hootsuite Planner and Buffer publishing calendar (month grid by planned date, status colors, approval states).
import { LeftOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import { Badge, Button, Card, Input, Radio, Segmented, Select, Typography } from 'antd';
import type { TableProps } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter, RecordRow, Sort } from '../../../lib/types';
import { dayOf, mkt, useCalendarEvents, useMarketingAccess, useOverview } from './data';
import { ChannelTags, count, FieldsModal, FilterFold, Loaded, MarketingFrame, NoAccess, NothingHere, PickTag, usePhone, usePickLabel } from './shared';
import { DataTable } from '../../../platform/DataTable';

const PAGE_SIZE = 25;
const SORT_FIELDS: Record<string, string> = { title: 'title', status: 'status', scheduled_at: 'scheduled_at', number: 'number', audience: 'audience' };

export function PostsPage() {
  const access = useMarketingAccess();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const view = params.get('view') === 'calendar' ? 'calendar' : 'list';
  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };
  if (!access.posts) return <NoAccess what="view marketing posts" />;
  return (
    <MarketingFrame title="Posts" actions={access.createPost && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>New post</Button>}>
      <PostFilters view={view} onView={(v) => set({ view: v === 'list' ? null : v })} />
      {view === 'calendar' ? <PostCalendar /> : <PostList />}
      <FieldsModal object="marketing_post" fields={['title', 'audience', 'channels', 'scheduled_at']} open={adding} onClose={() => setAdding(false)} title="New post" saveText="Create post"
        onSaved={(record) => navigate(mkt.post(record.id))} />
    </MarketingFrame>
  );
}

/** The filters read from the address, so a view can be shared and the back button works. */
function useFilters() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const filters = { status: get('status'), channels: params.getAll('channel'), author: get('author'), q: get('q') };
  const set = (changes: Record<string, string | string[] | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      next.delete(k);
      if (Array.isArray(v)) v.forEach((x) => next.append(k, x)); else if (v) next.set(k, v);
    }
    next.delete('page');
    setParams(next, { replace: true });
  };
  const toRecordFilters = (): Filter[] => [
    ...(filters.status ? [{ field: 'status', op: 'eq' as const, value: filters.status }] : []),
    ...(filters.channels.length ? [{ field: 'channels', op: 'in' as const, value: filters.channels }] : []),
    ...(filters.author ? [{ field: 'drafted_by', op: 'eq' as const, value: filters.author }] : []),
  ];
  return { filters, set, toRecordFilters, active: [filters.status, filters.channels.length, filters.author, filters.q].filter(Boolean).length };
}

function PostFilters({ view, onView }: { view: 'list' | 'calendar'; onView: (v: 'list' | 'calendar') => void }) {
  const { filters, set, active } = useFilters();
  const { meta, picklist } = useMeta();
  const overview = useOverview();
  const statuses = picklist('marketing_post_status')?.options ?? [];
  const channels = picklist('marketing_channel')?.options ?? [];
  const total = Object.values(overview.data?.counts ?? {}).reduce((a, b) => a + b, 0);
  const authors = meta.people.filter((p, i, all) => p.status === 'active' && all.findIndex((x) => x.id === p.id) === i);
  return (
    <div className="wf-mkt-filters">
      <div className="wf-mkt-statusbar" role="group" aria-label="Status">
        <Radio.Group value={filters.status} onChange={(e) => set({ status: e.target.value || null })} optionType="button" buttonStyle="solid" size="middle"
          options={[{ value: '', label: `All${overview.data ? ` (${total})` : ''}` }, ...statuses.map((s) => ({ value: s.value, label: `${s.label}${overview.data ? ` (${overview.data.counts[s.value] ?? 0})` : ''}` }))]} />
      </div>
      <div className="wf-mkt-filter-row">
        <FilterFold active={active}>
          <Input.Search className="wf-mkt-search" allowClear placeholder="Search posts" defaultValue={filters.q} onSearch={(v) => set({ q: v.trim() || null })} aria-label="Search posts" />
          <Select mode="multiple" allowClear maxTagCount="responsive" className="wf-mkt-select" placeholder="Channel" aria-label="Channel" value={filters.channels} onChange={(v) => set({ channel: v })} options={channels.map((c) => ({ value: c.value, label: c.label }))} />
          <Select allowClear showSearch={{ optionFilterProp: 'label' }} className="wf-mkt-select" placeholder="Author" aria-label="Author" value={filters.author || undefined} onChange={(v) => set({ author: v ?? null })} options={authors.map((p) => ({ value: p.id, label: p.id === meta.user.id ? `${p.name} (me)` : p.name }))} />
        </FilterFold>
        <Segmented className="wf-mkt-view" value={view} onChange={(v) => onView(v as 'list' | 'calendar')} options={[{ value: 'list', label: 'List' }, { value: 'calendar', label: 'Calendar' }]} aria-label="View" />
      </div>
    </div>
  );
}

function PostList() {
  const { filters, toRecordFilters } = useFilters();
  const [params, setParams] = useSearchParams();
  const phone = usePhone();
  const label = usePickLabel();
  const { personName } = useMeta();
  const page = Number(params.get('page') ?? 1) || 1;
  const sortParam = params.get('sort') ?? 'scheduled_at:desc';
  const [field, dir] = sortParam.split(':') as [string, 'asc' | 'desc'];
  const sort: Sort[] = [{ field: SORT_FIELDS[field] ?? 'scheduled_at', dir: dir === 'asc' ? 'asc' : 'desc' }];
  const query = useRecords('marketing_post', { q: filters.q || undefined, filters: toRecordFilters(), sort, page, pageSize: PAGE_SIZE });
  const onChange: TableProps<RecordRow>['onChange'] = (pagination, _f, sorter) => {
    const next = new URLSearchParams(params);
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    if (s?.order && s.field) next.set('sort', `${String(s.field)}:${s.order === 'ascend' ? 'asc' : 'desc'}`); else next.delete('sort');
    if (pagination.current && pagination.current > 1) next.set('page', String(pagination.current)); else next.delete('page');
    setParams(next, { replace: true });
  };
  const order = (key: string) => (field === key ? (dir === 'asc' ? 'ascend' as const : 'descend' as const) : null);
  const columns: TableProps<RecordRow>['columns'] = phone
    ? [{
      title: 'Post', key: 'post',
      render: (_: unknown, r: RecordRow) => (
        <div className="wf-mkt-cell-stack">
          <Link to={mkt.post(r.id)} className="ss-row-link">{String(r.title ?? '')}</Link>
          <span className="wf-mkt-cell-meta"><PickTag list="marketing_post_status" value={r.status} />{r.scheduled_at ? formatDateTime(r.scheduled_at) : 'Not scheduled'}</span>
          <ChannelTags channels={r.channels} />
        </div>
      ),
    }]
    : [
      { title: 'Number', dataIndex: 'number', key: 'number', width: 110, sorter: true, sortOrder: order('number') },
      { title: 'Title', dataIndex: 'title', key: 'title', sorter: true, sortOrder: order('title'), render: (_: unknown, r: RecordRow) => <Link to={mkt.post(r.id)} className="ss-row-link">{String(r.title ?? '')}</Link> },
      { title: 'Status', dataIndex: 'status', key: 'status', width: 170, sorter: true, sortOrder: order('status'), render: (v: unknown) => <PickTag list="marketing_post_status" value={v} /> },
      { title: 'Audience', dataIndex: 'audience', key: 'audience', width: 170, sorter: true, sortOrder: order('audience'), render: (v: unknown) => label('marketing_audience', v) || '—' },
      { title: 'Channels', dataIndex: 'channels', key: 'channels', render: (v: unknown) => <ChannelTags channels={v} /> },
      { title: 'Scheduled date', dataIndex: 'scheduled_at', key: 'scheduled_at', width: 170, sorter: true, sortOrder: order('scheduled_at'), render: (v: unknown) => (v ? formatDateTime(v) : <span className="ss-empty">Not scheduled</span>) },
      { title: 'Author', dataIndex: 'drafted_by', key: 'drafted_by', width: 150, render: (v: unknown) => personName(v) || '—' },
      { title: 'Approved by', dataIndex: 'approved_by', key: 'approved_by', width: 150, render: (v: unknown) => personName(v) || <span className="ss-empty">—</span> },
    ];
  return (
    <Loaded query={query} rows={6}>
      {(data) => (
        <DataTable<RecordRow> opens={{ to: (r) => mkt.post(r.id) }} className="wf-mkt-table" size="middle" rowKey="id" dataSource={data.records} columns={columns} onChange={onChange} showHeader={!phone}
          pagination={{ current: page, pageSize: PAGE_SIZE, total: data.total, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => count(t, 'post') }}
          locale={{ emptyText: <NothingHere text={filters.q || toRecordFilters().length ? 'No posts' : 'No posts'} /> }} />
      )}
    </Loaded>
  );
}

function PostCalendar() {
  const { filters, toRecordFilters } = useFilters();
  const [params, setParams] = useSearchParams();
  const phone = usePhone();
  const { meta } = useMeta();
  const zone = meta.agency.timezone;
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : dayjs().tz(zone).format('YYYY-MM');
  const first = dayjs(`${month}-01`);
  const from = first.format('YYYY-MM-DD');
  const to = first.endOf('month').format('YYYY-MM-DD');
  const goto = (m: string | null) => { const next = new URLSearchParams(params); if (m) next.set('month', m); else next.delete('month'); setParams(next, { replace: true }); };
  const posts = useRecords('marketing_post', { q: filters.q || undefined, filters: [...toRecordFilters(), { field: 'scheduled_at', op: 'between', value: [from, to] }], sort: [{ field: 'scheduled_at', dir: 'asc' }], pageSize: 500 });
  const unscheduled = useRecords('marketing_post', { filters: [...toRecordFilters(), { field: 'scheduled_at', op: 'is_empty' }, { field: 'status', op: 'not_in', value: ['published', 'withdrawn'] }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 25 });
  const events = useCalendarEvents(from, to, meta.permissions.includes('campaign.view'));
  const today = dayjs().tz(zone).format('YYYY-MM-DD');
  const byDay = useMemo(() => {
    const map = new Map<string, RecordRow[]>();
    for (const r of posts.data?.records ?? []) { const d = dayOf(r.scheduled_at, zone); map.set(d, [...(map.get(d) ?? []), r]); }
    return map;
  }, [posts.data, zone]);
  const eventsOn = (day: string) => (events.data?.events ?? []).filter((e) => e.start_date.slice(0, 10) <= day && (e.end_date ?? e.start_date).slice(0, 10) >= day);
  const days = useMemo(() => {
    const base = dayjs(`${month}-01`);
    const start = base.startOf('week');
    const end = base.endOf('month').endOf('week');
    const out: string[] = [];
    for (let d = start; !d.isAfter(end, 'day'); d = d.add(1, 'day')) out.push(d.format('YYYY-MM-DD'));
    return out;
  }, [month]);
  const monthDays = days.filter((d) => d.startsWith(month));
  const nav = (
    <div className="wf-mkt-cal-nav">
      <Button icon={<LeftOutlined />} aria-label="Previous month" onClick={() => goto(first.subtract(1, 'month').format('YYYY-MM'))} />
      <Typography.Title level={4} className="wf-mkt-cal-month">{first.format('MMMM YYYY')}</Typography.Title>
      <Button icon={<RightOutlined />} aria-label="Next month" onClick={() => goto(first.add(1, 'month').format('YYYY-MM'))} />
      <Button onClick={() => goto(null)}>Today</Button>
    </div>
  );
  const chip = (r: RecordRow) => (
    <Link key={r.id} to={mkt.post(r.id)} className={`wf-mkt-chip wf-mkt-chip-${String(r.status)}`} title={String(r.title ?? '')}>
      <span className="wf-mkt-chip-time">{new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(String(r.scheduled_at)))}</span>
      <span className="wf-mkt-chip-title">{String(r.title ?? '')}</span>
    </Link>
  );
  const body = (
    <Loaded query={posts} rows={6}>
      {() => phone ? (
        <div className="wf-mkt-agenda">
          {monthDays.filter((d) => byDay.has(d) || eventsOn(d).length).map((d) => (
            <div key={d} className={`wf-mkt-agenda-day${d === today ? ' wf-mkt-today' : ''}`}>
              <div className="wf-mkt-agenda-date">{dayjs(d).format('ddd, MMM D')}</div>
              <div className="wf-mkt-agenda-items">
                {(byDay.get(d) ?? []).map(chip)}
                {eventsOn(d).map((e) => <span key={e.id} className="wf-mkt-event" title={e.name}>{e.name}</span>)}
              </div>
            </div>
          ))}
          {!monthDays.some((d) => byDay.has(d) || eventsOn(d).length) && <NothingHere text="No posts this month" />}
        </div>
      ) : (
        <div className="wf-mkt-cal" role="grid" aria-label={first.format('MMMM YYYY')}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((n) => <div key={n} className="wf-mkt-cal-head" role="columnheader">{n}</div>)}
          {days.map((d) => (
            <div key={d} role="gridcell" className={`wf-mkt-cal-day${d.startsWith(month) ? '' : ' wf-mkt-cal-out'}${d === today ? ' wf-mkt-today' : ''}`}>
              <span className="wf-mkt-cal-num">{dayjs(d).date()}</span>
              {(byDay.get(d) ?? []).map(chip)}
              {eventsOn(d).map((e) => <span key={e.id} className="wf-mkt-event" title={`${e.name}${e.location ? ` · ${e.location}` : ''}`}>{e.name}</span>)}
            </div>
          ))}
        </div>
      )}
    </Loaded>
  );
  return (
    <div className="wf-mkt-cal-wrap">
      {nav}
      {body}
      <Card size="small" title={<span>Not scheduled <Badge count={unscheduled.data?.total ?? 0} showZero color="#8c8c8c" /></span>} className="wf-mkt-unscheduled">
        <Loaded query={unscheduled} rows={2}>
          {(data) => (data.records.length ? (
            <div className="wf-mkt-unscheduled-list">
              {data.records.map((r) => (
                <Link key={r.id} to={mkt.post(r.id)} className="wf-mkt-unscheduled-item"><PickTag list="marketing_post_status" value={r.status} /><span>{String(r.title ?? '')}</span></Link>
              ))}
            </div>
          ) : <NothingHere text="No unscheduled posts" />)}
        </Loaded>
      </Card>
    </div>
  );
}
