// Revenue: where the charges of a period stand, from recorded to paid, and the measures of the revenue cycle with what each one counts.
// Precedent: the revenue cycle dashboards of the leading claim products: one table in the order money moves, each number opening the charges behind it.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { formatNumber } from '../../lib/format';
import { Button, Select } from 'antd';
import { useNavigate } from 'react-router';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Notice, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { useAll } from './data';
import { askedPayer, PayerFilter } from './payerFilter';
import { PeriodSelect, usePeriod } from './Period';
import { count, LoadError, Money, MoreFilters, paths, usePhone } from './shared';

interface Row { key: string; label: string; about: string; charges: number | null; billed: number | null; paid: number | null; open: number | null }
interface Measure { key: string; label: string; definition: string; value: number | null; unit: 'days' | 'percent' | 'money' | 'charges'; basis: string | null; shown: boolean; report: string | null }
interface Revenue { asOf: string; money: boolean; mayOpen: boolean; recorded: Row; rows: Row[]; outstanding: Row; unpriced: number | null; measures: Measure[]; note: string | null }

const short = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 });
function Figure({ m }: { m: Measure }) {
  if (!m.shown) return <>Not shown</>;
  if (m.value === null) return <span className="ss-quiet">Nothing to count</span>;
  return <b className="ss-keep">{m.unit === 'money' ? <Money value={m.value} strong /> : m.unit === 'percent' ? `${short(m.value)}%` : m.unit === 'days' ? count(Number(short(m.value).replace(/,/g, '')), 'day') : count(m.value, 'charge')}</b>;
}

export function RevenueTab() {
  const { params, set, from, to } = usePeriod(); const navigate = useNavigate(); const phone = usePhone(); const payer = params.get('payer'); const program = params.get('program'); const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] });
  const ask = { from, to, ...askedPayer(payer), ...(program ? { program_id: program } : {}) };
  const q = useQuery({ queryKey: ['billing', 'revenue', ask], queryFn: () => act<Revenue>('show_revenue', ask), placeholderData: keepPreviousData }); const d = q.data;
  const options = (programs.data ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name) })); const on = [payer, program].filter(Boolean).length;
  const list = (more: Record<string, string>) => `${paths.charges}?${new URLSearchParams({ tab: 'all', ...more, from, to, ...(payer ? { payer } : {}), ...(program ? { program } : {}) }).toString()}`;
  const filters = [<PayerFilter key="payer" value={payer} onChange={(v) => set({ payer: v })} />, <Select key="program" allowClear className="bl-filter" placeholder="Program" aria-label="Program" value={program ?? undefined} onChange={(v?: string) => set({ program: v })} showSearch={searchBox(options.length)} options={options} />];
  const number = (r: Row, v: number | null) => (v === null ? 'Not shown' : r.charges ? <Money value={v} strong={r.key === 'recorded' || r.key === 'outstanding'} /> : <span className="ss-quiet">$0.00</span>);
  const toReport = (key: string) => `${paths.reports}?report=${key}`;
  return (
    <>
      <div className="ss-list-toolbar">
        <PeriodSelect from={from} to={to} onChange={(a, b) => set({ from: a, to: b })} />
        {phone ? <MoreFilters active={on}>{filters}</MoreFilters> : filters}{on > 0 && <Button type="text" onClick={() => set({ payer: null, program: null })}>Clear</Button>}
      </div>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load revenue" /> : <>
        <Notice of={[d?.unpriced ? { tone: 'warn', title: `${count(d.unpriced, 'charge')} without an amount`, why: 'No rate was found, so totals are too low.', action: <Button onClick={() => navigate(toReport('charges_without_rate'))}>Show charges</Button> } : null]} />
        <Section title="Charge status">
          <DataTable<Row> rowKey="key" loading={q.isLoading} pagination={false} scroll={{ x: 'max-content' }} dataSource={d ? [d.recorded, ...d.rows, d.outstanding] : []} cards={['Charges', 'Amount', 'Paid', 'Still open']}
            opens={d?.mayOpen ? { to: (r) => (r.charges ? list(r.key === 'recorded' ? {} : { position: r.key }) : null) } : null} columns={[
              { title: 'Step', key: 'k', render: (_, r) => <><b>{r.label}</b><span className="bl-under bl-wrap">{r.about}</span></> },
              { title: 'Charges', key: 'n', align: 'right', render: (_, r) => (r.charges === null ? 'Not shown' : r.charges ? formatNumber(r.charges) : <span className="ss-quiet">0</span>) },
              ...(d?.money ? [{ title: 'Amount', key: 'b', align: 'right' as const, render: (_: unknown, r: Row) => number(r, r.billed) }, { title: 'Paid', key: 'p', align: 'right' as const, render: (_: unknown, r: Row) => number(r, r.paid) }, { title: 'Still open', key: 'o', align: 'right' as const, render: (_: unknown, r: Row) => number(r, r.open) }] : []),
            ]} />
        </Section>
        <Section title="Measures">
          <DataTable<Measure> rowKey="key" loading={q.isLoading} pagination={false} scroll={{ x: 'max-content' }} dataSource={d?.measures ?? []} opens={{ to: (m) => (m.report ? toReport(m.report) : null), when: (m) => Boolean(m.report) }} cards={['Result', 'Counted from']} columns={[
            { title: 'Measure', key: 'm', render: (_, m) => <><b>{m.label}</b><span className="bl-under bl-wrap">{m.definition}</span></> },
            { title: 'Result', key: 'v', align: 'right', render: (_, m) => <Figure m={m} /> },
            { title: 'Counted from', key: 'b', render: (_, m) => m.basis ?? '' },
          ]} />
        </Section>
        {d?.note && <p className="ss-quiet">{d.note}</p>}
      </>}
    </>
  );
}
