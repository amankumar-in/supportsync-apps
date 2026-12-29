// How much each key calls, and the single calls behind it. Precedent: Stripe's request logs with their filters.
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Select } from 'antd';
import { useState } from 'react';
import { count, formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Chart } from '../../ui/Chart';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from '../visits/Ask';
import type { ApiKey, Call, Usage as Figures } from './data';

const nextDay = (d: string) => { const [y, m, n] = d.split('-').map(Number); return new Date(Date.UTC(y!, m! - 1, n! + 1)).toISOString().slice(0, 10); };
export function Usage({ keys }: { keys: ApiKey[] }) {
  const [days, setDays] = useState<7 | 30 | 90>(30); const [key, setKey] = useState<string | null>(null); const [show, setShow] = useState<'all' | 'problems'>('all'); const [find, setFind] = useState(''); const [page, setPage] = useState(1);
  const u = useQuery({ queryKey: ['api-usage', days, key], placeholderData: (b) => b, queryFn: () => act<Figures>('show_api_usage', { days, key_id: key }) }); const d = u.data;
  const c = useQuery({ queryKey: ['api-calls', key, show, find.trim(), page], placeholderData: (b) => b, queryFn: () => act<{ calls: Call[]; total: number }>('list_api_calls', { key_id: key, problems: show === 'problems', request_id: find.trim() || null, page }) });
  if (u.error) return <Nothing title="The usage could not be loaded" action={<Button onClick={() => void u.refetch()}>Try again</Button>}>{errorText(u.error)}</Nothing>;
  const all: string[] = []; if (d) for (let x = d.from; x <= d.to; x = nextDay(x)) all.push(x); const by = new Map(d?.days.map((x) => [x.day, x])); const total = d?.days.reduce((n, x) => n + x.calls, 0) ?? 0; const names = new Map([...keys.map((k) => [k.id, k.name] as const), ...(d?.keys ?? []).map((k) => [k.id, k.name] as const)]);
  return (
    <>
      <div className="dv-filters"><Choose view label="How far back" value={days} onChange={(v) => setDays(v)} options={[{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]} /><Select allowClear aria-label="Key" placeholder="All keys" value={key ?? undefined} onChange={(v) => { setKey(v ?? null); setPage(1); }} options={[...names].map(([value, label]) => ({ value, label }))} showSearch={names.size > 7 ? { optionFilterProp: 'label' } : false} /></div>
      {d && total === 0 && !find && show === 'all' ? <Nothing title={`No calls in the last ${days} days`}>Each request that another system makes with a key is listed here.</Nothing> : <>{d && total > 0 && <>
        <Section title={count(total, 'call')} extra={<span className="dv-small l-quiet l-small l-any">Busiest minute: {formatNumber(d.busiest_minute)} calls. Limit: {formatNumber(d.limits.keyMinute)} a minute for each key</span>}>
          <Chart kind="stacked_column" height={220} whole words={(v) => count(v, 'call')} short={formatNumber} order={all.map(formatDate)} points={all.flatMap((day) => { const x = by.get(day); return [{ x: formatDate(day), y: x ? x.calls - x.refused - x.limited - x.failed : 0, series: 'Succeeded' }, { x: formatDate(day), y: x ? x.refused + x.limited + x.failed : 0, series: 'Refused or failed' }]; })} />
        </Section>
        <Section title="By key"><DataTable<Figures['keys'][number]> className="pg-rows" rowKey="id" opens={null} pagination={false} dataSource={d.keys} cards={['Calls', 'Refused']} columns={[{ title: 'Key', key: 'n', render: (_, k) => <b>{k.name}</b> }, { title: 'Calls', key: 'c', align: 'right', width: 110, render: (_, k) => formatNumber(k.calls) }, { title: 'Records', key: 'r', align: 'right', width: 110, render: (_, k) => formatNumber(k.records) }, { title: 'Refused', key: 'x', align: 'right', width: 110, render: (_, k) => formatNumber(k.refused) }, { title: 'Rate limited', key: 'l', align: 'right', width: 130, render: (_, k) => formatNumber(k.limited) }, { title: 'Server errors', key: 'f', align: 'right', width: 150, render: (_, k) => formatNumber(k.failed) }]} /></Section>
      </>}
      <Section title="Calls of the last 30 days">
        <div className="dv-filters"><Choose view label="Which calls" value={show} onChange={(v) => { setShow(v); setPage(1); }} options={[{ value: 'all', label: 'All' }, { value: 'problems', label: 'Refused or failed' }]} /><Input allowClear prefix={<Icon name="search" />} placeholder="Request ID" aria-label="Request ID" value={find} onChange={(e) => { setFind(e.target.value); setPage(1); }} /></div>
        {c.error ? <Nothing title="The calls could not be loaded">{errorText(c.error)}</Nothing> : <DataTable<Call> className="pg-rows" rowKey="id" loading={c.isLoading} opens={null} dataSource={c.data?.calls ?? []} cards={['Response', 'Time']} locale={{ emptyText: find || show === 'problems' ? 'No calls match' : 'No calls' }} pagination={(c.data?.total ?? 0) > 50 ? { current: page, pageSize: 50, total: c.data?.total, onChange: setPage, showSizeChanger: false } : false}
          columns={[{ title: 'Request', key: 'p', render: (_, x) => <><span className="dv-mono l-any"><b>{x.method}</b> {x.path}</span><div className="dv-small l-quiet l-small l-any">{x.id}</div></> }, { title: 'Key', key: 'k', width: 180, render: (_, x) => x.key_name }, { title: 'Response', key: 's', width: 200, render: (_, x) => <Status tone={x.status < 400 ? 'good' : x.status < 500 ? 'warn' : 'bad'}>{x.status}{x.code ? ` ${x.code}` : ''}</Status> }, { title: 'Records', key: 'r', width: 90, align: 'right', render: (_, x) => formatNumber(x.records) }, { title: 'Duration', key: 'm', width: 90, align: 'right', render: (_, x) => `${formatNumber(x.ms)} ms` }, { title: 'Time', key: 't', width: 180, render: (_, x) => formatDateTime(x.at) }]} />}
      </Section>
      </>}
    </>
  );
}
