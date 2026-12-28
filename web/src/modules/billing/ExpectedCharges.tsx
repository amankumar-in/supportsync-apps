// Expected charges: what booked visits should bring in, by week, site or payer, and what a visit still lacks before it can be billed.
// Precedent: the visit forecast of the leading practice systems. A visit opens in the calendar.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useSearchParams } from 'react-router';
import { agencyToday, formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { Narrow } from '../../platform/Views';
import { Head, MoreActions, Nothing, Page, Sums } from '../../ui/Page';
import { act } from '../cards/data';
import { States } from './PaymentsFrame';
import { count, LoadError, Money, NoAccess, paths, useExportMenu } from './shared';

interface Visit { event_id: string; start: string; date: string; member_id: string; member: string; member_number: string; code: string | null; modifiers: string[]; units: number | null; payer: string | null; site: string | null; charge: number | null; expected: number | null; missing: string | null }
interface Sum { visits: number; priced: number; charge: number | null; expected: number | null }
interface Expected { from: string; to: string; weeks: Array<Sum & { from: string; to: string }>; by_site: Array<Sum & { name: string | null }>; by_payer: Array<Sum & { name: string | null }>; visits: Visit[]; hidden: number }
const DAYS = [{ value: 14, label: 'Next 2 weeks' }, { value: 28, label: 'Next 4 weeks' }, { value: 84, label: 'Next 12 weeks' }, { value: 0, label: 'Choose dates' }];
const GROUPS = [{ value: 'week', label: 'Week' }, { value: 'site', label: 'Site' }, { value: 'payer', label: 'Payer' }];
type Line = Sum & { key: string; label: string };

export function ExpectedChargesPage() {
  const { can } = useMeta(); const files = useExportMenu(); const [params, setParams] = useSearchParams(); const allowed = can('reports.view') && can('service_line.view'); const amounts = can('rate.view');
  const days = DAYS.some((d) => d.value > 0 && d.value === Number(params.get('days'))) ? Number(params.get('days')) : 28; const tab = params.get('tab') === 'missing' ? 'missing' : params.get('tab') === 'totals' ? 'totals' : 'all'; const only = tab === 'missing';
  const set = (changes: Record<string, string | null>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }, { replace: true });
  const from = params.get('from'); const to = params.get('to'); const own = Boolean(from && to); const asked = own ? { from, to } : { days }; const by = GROUPS.some((x) => x.value === params.get('by')) ? params.get('by')! : 'week'; const today = agencyToday();
  const q = useQuery({ queryKey: ['billing', 'expected', asked], queryFn: () => act<Expected>('get_expected_charges', asked), enabled: allowed, placeholderData: keepPreviousData }); const r = q.data;
  if (!allowed) return <Page><NoAccess what="see expected charges" /></Page>;
  const lacking = r?.visits.filter((v) => v.missing && v.missing !== 'Self-pay') ?? []; const shown = only ? lacking : r?.visits ?? [];
  const lines: Line[] = by === 'week' ? (r?.weeks ?? []).map((w) => ({ ...w, key: w.from, label: `${formatDate(w.from)} to ${formatDate(w.to)}` })) : ((by === 'site' ? r?.by_site : r?.by_payer) ?? []).map((x) => ({ ...x, key: x.name ?? '', label: x.name ?? (by === 'site' ? 'No site' : 'No payer') }));
  const total = (k: 'charge' | 'expected') => (r?.weeks ?? []).reduce((n, w) => n + Number(w[k] ?? 0), 0);
  return (
    <Page cards parts>
      <Head title="Expected charges" back={{ to: paths.charges, label: 'Charges' }} actions={<><MoreActions items={files('/api/billing/lists/expected-charges/file', () => asked)} />
        </>} about={<span className="pg-who"><Narrow label="Period" value={String(own ? 0 : days)} onChange={(k) => { const v = Number(k); set(v ? { days: v === 28 ? null : String(v), from: null, to: null } : { from: today, to: dayjs(today).add(27, 'day').format('YYYY-MM-DD') }); }} options={DAYS.map((d) => ({ value: String(d.value), label: d.label }))} />
        {own && <DatePicker.RangePicker aria-label="First and last day" allowClear={false} value={[dayjs(from), dayjs(to)]} disabledDate={(d) => d.isBefore(today, 'day') || d.isAfter(dayjs(today).add(1, 'year'), 'day')} onChange={(v) => { const [a, b] = v ?? []; if (a && b) set({ from: a.format('YYYY-MM-DD'), to: b.format('YYYY-MM-DD') }); }} />}
        </span>} />
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load expected charges" /> : <>
        {r && r.visits.length > 0 && <Sums of={[['Visits', formatNumber(r.visits.length)], amounts && ['Charges', <Money key="c" value={total('charge')} />], amounts && ['Expected', <Money key="e" value={total('expected')} />, 'main'], lacking.length > 0 && ['Cannot be billed yet', formatNumber(lacking.length), 'bad']]} />}
        <States value={tab} go={(k) => set({ tab: k === 'all' ? null : k })} options={[{ value: 'all', label: 'Visits' }, { value: 'missing', label: 'Cannot be billed yet', count: lacking.length, late: true }, { value: 'totals', label: 'Totals' }]} />
        <section className="pg-sheet">{tab === 'totals' ? <>
          <div className="ss-list-toolbar"><Narrow label="Grouped by" value={by} onChange={(v) => set({ by: v === 'week' ? null : v })} options={GROUPS.map((x) => ({ value: x.value, label: `By ${x.label.toLowerCase()}` }))} /></div>
          <DataTable<Line> opens={null} className="pg-rows" rowKey="key" dataSource={lines} pagination={false} scroll={{ x: 'max-content' }} cards={['Visits', ...(amounts ? ['Charges', 'Expected'] : [])]} columns={[
          { title: GROUPS.find((x) => x.value === by)!.label, key: 'w', render: (_, w) => <b className="ss-keep">{w.label}</b> }, { title: 'Visits', key: 'v', align: 'right', dataIndex: 'visits' }, ...(lines.some((w) => w.priced !== w.visits) ? [{ title: 'With a price', key: 'p', align: 'right' as const, dataIndex: 'priced' }] : []),
          ...(amounts ? [{ title: 'Charges', key: 'c', align: 'right' as const, render: (_: unknown, w: Line) => <Money value={w.charge} /> }, { title: 'Expected', key: 'e', align: 'right' as const, render: (_: unknown, w: Line) => <Money value={w.expected} strong /> }] : []),
        ]} /></> : <DataTable<Visit> className="pg-rows" opens={{ to: (v) => `/calendar?date=${v.date}&event=${v.event_id}` }} rowKey={(v) => `${v.event_id}|${v.start}|${v.member_id}`} loading={q.isPending} dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'visit') }} scroll={{ x: 'max-content' }} cards={['Visit', 'Service', 'Missing', ...(amounts ? ['Expected payment'] : [])]}
          locale={{ emptyText: <Nothing sign="check" title={only && r?.visits.length ? 'Every visit can be billed' : 'No billable visits'} /> }} columns={[
            { title: 'Member', key: 'm', render: (_, v) => <b className="ss-keep">{v.member}</b> }, { title: 'Visit', key: 'd', render: (_, v) => <span className="ss-keep">{formatDateTime(v.start)}</span> }, ...(!lacking.length && !shown.some((v) => v.missing) ? [] : [{ title: 'Missing', key: 'x', render: (_: unknown, v: Visit) => (v.missing ? <span className={v.missing === 'Self-pay' ? undefined : 'bl-needs'}>{v.missing}</span> : 'Nothing') }]), { title: 'Service', key: 's', render: (_, v) => [v.code, ...v.modifiers].filter(Boolean).join(' ') || 'No code' },
            { title: 'Units', key: 'u', align: 'right', dataIndex: 'units' }, { title: 'Payer', key: 'p', render: (_, v) => v.payer ?? 'None' }, ...(shown.some((v) => v.site) ? [{ title: 'Site', key: 'l', render: (_: unknown, v: Visit) => v.site ?? 'No site' }] : []),
            ...(amounts ? [{ title: 'Charge', key: 'c', align: 'right' as const, render: (_: unknown, v: Visit) => v.charge !== null && <Money value={v.charge} /> }, { title: 'Expected payment', key: 'e', align: 'right' as const, render: (_: unknown, v: Visit) => v.expected !== null && <Money value={v.expected} strong /> }] : []),
          ]} />}</section>
        {Boolean(r?.hidden) && <p className="ss-quiet">{count(r!.hidden, 'visit')} of members you may not open {r!.hidden === 1 ? 'is' : 'are'} left out.</p>}
      </>}
    </Page>
  );
}
