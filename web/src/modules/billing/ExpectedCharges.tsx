// Expected charges: what booked visits should bring in, by week, and what a visit still lacks before it can be billed.
// Precedent: the visit forecast of the leading practice systems. A visit opens in the calendar.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Select, Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Count, Head, MoreActions, Nothing, Page, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { count, LoadError, Money, NoAccess, paths, useExportMenu } from './shared';

interface Visit { event_id: string; start: string; date: string; member_id: string; member: string; member_number: string; code: string | null; modifiers: string[]; units: number | null; payer: string | null; charge: number | null; expected: number | null; missing: string | null }
interface Week { from: string; to: string; visits: number; priced: number; charge: number | null; expected: number | null }
interface Expected { from: string; to: string; weeks: Week[]; visits: Visit[]; hidden: number }
const DAYS = [{ value: 14, label: 'Next 2 weeks' }, { value: 28, label: 'Next 4 weeks' }, { value: 84, label: 'Next 12 weeks' }];

export function ExpectedChargesPage() {
  const { can } = useMeta(); const files = useExportMenu(); const [params, setParams] = useSearchParams(); const allowed = can('reports.view') && can('service_line.view'); const amounts = can('rate.view');
  const days = DAYS.some((d) => d.value === Number(params.get('days'))) ? Number(params.get('days')) : 28; const only = params.get('tab') === 'missing';
  const set = (changes: Record<string, string | null>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }, { replace: true });
  const q = useQuery({ queryKey: ['billing', 'expected', days], queryFn: () => act<Expected>('get_expected_charges', { days }), enabled: allowed, placeholderData: keepPreviousData }); const r = q.data;
  if (!allowed) return <Page><NoAccess what="see expected charges" /></Page>;
  const lacking = r?.visits.filter((v) => v.missing && v.missing !== 'Self-pay') ?? []; const weeks = r?.weeks.filter((w) => w.visits > 0) ?? []; const shown = only ? lacking : r?.visits ?? [];
  return (
    <Page className="ss-list">
      <Head title="Expected charges" back={{ to: paths.charges, label: 'Charges' }} actions={<><MoreActions items={files('/api/billing/lists/expected-charges/file', () => ({ days }))} /><Select aria-label="Period" value={days} onChange={(v: number) => set({ days: v === 28 ? null : String(v) })} options={DAYS} /></>} />
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load expected charges" /> : <>
        {weeks.length > 0 && <Section title="By week"><DataTable<Week> opens={null} size="small" rowKey="from" dataSource={weeks} pagination={false} scroll={{ x: 'max-content' }} cards={['Visits', ...(amounts ? ['Expected payment'] : [])]} columns={[
          { title: 'Week', key: 'w', render: (_, w) => <b className="ss-keep">{formatDate(w.from)} to {formatDate(w.to)}</b> }, { title: 'Visits', key: 'v', align: 'right', dataIndex: 'visits' }, { title: 'With a price', key: 'p', align: 'right', dataIndex: 'priced' },
          ...(amounts ? [{ title: 'Charges', key: 'c', align: 'right' as const, render: (_: unknown, w: Week) => <Money value={w.charge} /> }, { title: 'Expected payment', key: 'e', align: 'right' as const, render: (_: unknown, w: Week) => <Money value={w.expected} strong /> }] : []),
        ]} /></Section>}
        <Tabs className="ss-view-tabs" activeKey={only ? 'missing' : 'all'} onChange={(k) => set({ tab: k === 'missing' ? 'missing' : null })} items={[{ key: 'all', label: <>Visits{r?.visits.length ? <Count n={r.visits.length} /> : null}</> }, { key: 'missing', label: <>Cannot be billed yet{lacking.length ? <Count n={lacking.length} /> : null}</> }]} />
        <DataTable<Visit> opens={{ to: (v) => `/calendar?date=${v.date}&event=${v.event_id}` }} rowKey={(v) => `${v.event_id}|${v.start}|${v.member_id}`} loading={q.isPending} dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'visit') }} scroll={{ x: 'max-content' }} cards={['Visit', 'Service', 'Missing', ...(amounts ? ['Expected payment'] : [])]}
          locale={{ emptyText: <Nothing title={only && r?.visits.length ? 'Every visit can be billed' : 'No billable visits'} /> }} columns={[
            { title: 'Member', key: 'm', render: (_, v) => <b className="ss-keep">{v.member}</b> }, { title: 'Visit', key: 'd', render: (_, v) => <span className="ss-keep">{formatDateTime(v.start)}</span> }, { title: 'Missing', key: 'x', render: (_, v) => (v.missing ? <span className={v.missing === 'Self-pay' ? undefined : 'bl-needs'}>{v.missing}</span> : 'Nothing') }, { title: 'Service', key: 's', render: (_, v) => [v.code, ...v.modifiers].filter(Boolean).join(' ') || 'No code' },
            { title: 'Units', key: 'u', align: 'right', dataIndex: 'units' }, { title: 'Payer', key: 'p', render: (_, v) => v.payer ?? 'None' },
            ...(amounts ? [{ title: 'Charge', key: 'c', align: 'right' as const, render: (_: unknown, v: Visit) => v.charge !== null && <Money value={v.charge} /> }, { title: 'Expected payment', key: 'e', align: 'right' as const, render: (_: unknown, v: Visit) => v.expected !== null && <Money value={v.expected} strong /> }] : []),
          ]} />
        {Boolean(r?.hidden) && <p className="ss-quiet">{count(r!.hidden, 'visit')} of members you may not open {r!.hidden === 1 ? 'is' : 'are'} left out.</p>}
      </>}
    </Page>
  );
}
