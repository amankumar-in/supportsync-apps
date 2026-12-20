// Remittances: what payers say they paid. List, filters, lines waiting for a match, and adding one by file, paste or hand.
import { DownloadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { App, Badge, Button, DatePicker, Input, Select, Table, Tabs, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { listAll, useAll } from './data';
import { DepositsTab } from './Deposits';
import { RemitAddDrawer } from './RemitAdd';
import { MatchTag } from './remitShared';
import { BillingPage, LoadError, Money, NoAccess, NothingHere, PickTag, count, errorText, label, paths, saveCsv, usePhone, usePickLabel } from './shared';
import type { RemitLine, Remittance } from './types';

type Show = 'all' | 'to-post' | 'unreconciled' | 'unmatched' | 'deposits';
const SHOWS: Show[] = ['all', 'to-post', 'unreconciled', 'unmatched', 'deposits'];
const PRESETS: Record<Exclude<Show, 'unmatched' | 'deposits'>, Filter[]> = {
  all: [],
  'to-post': [{ field: 'unposted', op: 'gt', value: 0 }],
  unreconciled: [{ field: 'status', op: 'ne', value: 'reconciled' }],
};
const EMPTY: Record<Show, string> = {
  all: 'No remittances yet. Add one from a payer file, or enter a paper remittance by hand.',
  'to-post': 'Nothing to post. Every payment on file has been posted.',
  unreconciled: 'Nothing to reconcile. Every remittance has been matched to its bank deposit.',
  unmatched: 'Nothing to match. Every remittance line found its claim and charge.',
  deposits: '',
};

function UnmatchedLines() {
  const phone = usePhone();
  const [page, setPage] = useState(1);
  const query = useRecords('remittance_line', { filters: [{ field: 'service_line_id', op: 'is_empty' }], sort: [{ field: 'created_at', dir: 'desc' }], page, pageSize: 25 });
  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the lines waiting for a match" />;
  const rows = (query.data?.records ?? []) as RemitLine[];
  const open = (line: RemitLine) => `${paths.remittance(line.remittance_id)}?tab=unmatched`;
  if (phone) {
    if (!query.isLoading && !rows.length) return <NothingHere text={EMPTY.unmatched} />;
    return (
      <div className="bl-card-list">
        {rows.map((line) => (
          <div className="bl-card-item" key={line.id}>
            <div className="bl-card-item-head"><Link to={open(line)} className="ss-row-link">{label(line, 'remittance_id', 'Remittance')}</Link><Money value={line.paid} strong /></div>
            <span>{line.patient_name ?? 'Name not given'} · {formatDate(line.service_date)} · {[line.service_code, line.modifiers].filter(Boolean).join(' ') || 'No code'}</span>
            <MatchTag line={line} />
          </div>
        ))}
      </div>
    );
  }
  const columns: ColumnsType<RemitLine> = [
    { title: 'Remittance', render: (_, line) => <Link to={open(line)} className="ss-row-link">{label(line, 'remittance_id', 'Open')}</Link> },
    { title: 'Name on the remittance', dataIndex: 'patient_name', render: (v: string | null) => v ?? <span className="ss-empty">—</span> },
    { title: 'Claim number sent back', render: (_, line) => <span className="bl-code">{line.claim_number_on_file ?? line.payer_claim_number ?? '—'}</span> },
    { title: 'Service', render: (_, line) => <span className="bl-nowrap">{formatDate(line.service_date)} · {[line.service_code, line.modifiers].filter(Boolean).join(' ') || 'No code'}</span> },
    { title: 'Billed', align: 'right', render: (_, line) => <Money value={line.billed} /> },
    { title: 'Paid', align: 'right', render: (_, line) => <Money value={line.paid} strong /> },
    { title: 'Why it is waiting', render: (_, line) => <MatchTag line={line} /> },
    { title: '', render: (_, line) => <Link to={open(line)}>Match it</Link> },
  ];
  return (
    <Table
      className="bl-table" size="middle" rowKey="id" loading={query.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }}
      locale={{ emptyText: <NothingHere text={EMPTY.unmatched} /> }}
      pagination={{ current: page, pageSize: 25, total: query.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (total) => count(total, 'line') }}
    />
  );
}

export function RemittancesPage() {
  const { can, picklist } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const phone = usePhone();
  const pick = usePickLabel();
  const [params, setParams] = useSearchParams();
  const show: Show = SHOWS.includes(params.get('show') as Show) ? (params.get('show') as Show) : 'all';
  const [search, setSearch] = useState('');
  const [payerId, setPayerId] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const [range, setRange] = useState<[string, string] | null>(null);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const adding = params.get('add') === '1';
  const canPost = can('billing.post');
  const canView = can('remittance.view');

  const filters = useMemo<Filter[]>(() => [
    ...(show === 'unmatched' || show === 'deposits' ? [] : PRESETS[show]),
    ...(payerId ? [{ field: 'payer_id', op: 'eq' as const, value: payerId }] : []),
    ...(status ? [{ field: 'status', op: 'eq' as const, value: status }] : []),
    ...(range ? [{ field: 'payment_date', op: 'between' as const, value: range }] : []),
  ], [show, payerId, status, range]);
  const listParams = { q: search || undefined, filters, sort: [{ field: 'payment_date', dir: 'desc' as const }, { field: 'number', dir: 'desc' as const }] };
  const list = useRecords('remittance', { ...listParams, page, pageSize: 25 }, canView && show !== 'unmatched' && show !== 'deposits');
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, canView);
  const toPost = useRecords('remittance', { filters: PRESETS['to-post'], pageSize: 1 }, canView);
  const unreconciled = useRecords('remittance', { filters: PRESETS.unreconciled, pageSize: 1 }, canView);
  const waitingDeposits = useRecords('bank_deposit', { filters: [{ field: 'status', op: 'eq', value: 'unmatched' }], pageSize: 1 }, canView && can('bank_deposit.view'));
  const unmatched = useRecords('remittance_line', { filters: [{ field: 'service_line_id', op: 'is_empty' }], pageSize: 1 }, canView && can('remittance_line.view'));

  if (!canView) return <BillingPage title="Remittances"><NoAccess what="see remittances" /></BillingPage>;

  const update = (changes: Record<string, string | null>) => setParams((current) => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); }
    return next;
  });
  const reset = () => setPage(1);
  const rows = (list.data?.records ?? []) as Remittance[];
  const filtered = Boolean(search || payerId || status || range);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const all = await listAll<Remittance>('remittance', listParams, 5000);
      saveCsv(`remittances-${dayjs().format('YYYY-MM-DD')}.csv`,
        ['Number', 'Payer', 'Check or trace number', 'Payment date', 'Method', 'Source', 'Paid', 'Paid on claims', 'Provider-level adjustments', 'Posted', 'Still to post', 'Status', 'Deposit date', 'Deposit amount', 'Deposit reference'],
        all.map((r) => [r.number, label(r, 'payer_id', ''), r.payment_reference, r.payment_date, pick('payment_method', r.payment_method), pick('remit_source', r.source), r.total_paid, r.claims_paid, r.provider_adjustment_total, r.posted, r.unposted, pick('remit_status', r.status), r.deposit_date, r.deposit_amount, r.deposit_reference]));
      message.success(`${count(all.length, 'remittance')} saved as a spreadsheet file.`);
    } catch (e) { message.error(errorText(e, 'The export failed.')); }
    finally { setExporting(false); }
  };

  const columns: ColumnsType<Remittance> = [
    { title: 'Remittance', render: (_, r) => <Link to={paths.remittance(r.id)} className="ss-row-link">{r.number}</Link> },
    { title: 'Payer', render: (_, r) => label(r, 'payer_id') },
    { title: 'Check or trace number', render: (_, r) => (r.payment_reference ? <span className="bl-code">{r.payment_reference}</span> : <span className="ss-empty">—</span>) },
    { title: 'Payment date', render: (_, r) => <span className="bl-nowrap">{formatDate(r.payment_date)}</span> },
    { title: 'Method', render: (_, r) => pick('payment_method', r.payment_method) || <span className="ss-empty">—</span> },
    { title: 'Paid', align: 'right', render: (_, r) => <Money value={r.total_paid} strong /> },
    { title: 'Provider-level adjustments', align: 'right', render: (_, r) => (Number(r.provider_adjustment_total ?? 0) ? <Money value={r.provider_adjustment_total} /> : <span className="ss-empty">None</span>) },
    { title: 'Posted', align: 'right', render: (_, r) => <Money value={r.posted ?? 0} /> },
    { title: 'Still to post', align: 'right', render: (_, r) => (Number(r.unposted ?? 0) ? <Money value={r.unposted} strong /> : <span className="bl-muted">Nothing</span>) },
    { title: 'Status', render: (_, r) => <span className="bl-row"><PickTag list="remit_status" value={r.status} fallback="New" />{r.balanced === false && <PickTagWarn />}</span> },
    { title: 'Source', render: (_, r) => pick('remit_source', r.source) },
  ];

  const tabLabel = (text: string, n: number | undefined) => <span>{text} {n ? <Badge count={n} size="small" color="var(--ant-color-warning)" /> : null}</span>;

  return (
    <BillingPage
      title="Remittances" about="What each payer says it paid, adjusted and denied. Post the lines, then match the payment to the bank deposit."
      actions={(
        <>
          {show !== 'unmatched' && show !== 'deposits' && <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportCsv()}>Export</Button>}
          {canPost && <Button type="primary" icon={<PlusOutlined />} onClick={() => update({ add: '1' })}>Add a remittance</Button>}
        </>
      )}
    >
      <Tabs
        activeKey={show} onChange={(key) => { update({ show: key === 'all' ? null : key }); reset(); }}
        items={[
          { key: 'all', label: 'All' },
          { key: 'to-post', label: tabLabel('To post', toPost.data?.total) },
          { key: 'unreconciled', label: tabLabel('Not matched to a deposit', unreconciled.data?.total) },
          ...(can('remittance_line.view') ? [{ key: 'unmatched', label: tabLabel('Lines waiting for a match', unmatched.data?.total) }] : []),
          ...(can('bank_deposit.view') ? [{ key: 'deposits', label: tabLabel('Bank deposits', waitingDeposits.data?.total) }] : []),
        ]}
      />
      {show === 'deposits' ? <DepositsTab /> : show === 'unmatched' ? <UnmatchedLines /> : (
        <>
          <div className="bl-toolbar">
            <Input allowClear className="bl-search" prefix={<SearchOutlined />} placeholder="Search number or reference" aria-label="Search remittances" value={search} onChange={(e) => { setSearch(e.target.value); reset(); }} />
            <Select allowClear className="bl-filter" placeholder="Any payer" aria-label="Payer" value={payerId} onChange={(v) => { setPayerId(v); reset(); }} showSearch={{ optionFilterProp: 'label' }} loading={payers.isLoading} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
            <Select allowClear className="bl-filter" placeholder="Any status" aria-label="Status" value={status} onChange={(v) => { setStatus(v); reset(); }} options={(picklist('remit_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
            <DatePicker.RangePicker
              aria-label="Payment date" format="MM/DD/YYYY" placeholder={['Paid from', 'Paid to']} value={range ? [dayjs(range[0]), dayjs(range[1])] : null}
              onChange={(dates) => { setRange(dates?.[0] && dates[1] ? [dates[0].format('YYYY-MM-DD'), dates[1].format('YYYY-MM-DD')] : null); reset(); }}
            />
            <Button icon={<ReloadOutlined />} aria-label="Reload the list" onClick={() => void list.refetch()} />
            {filtered && <Button type="link" onClick={() => { setSearch(''); setPayerId(undefined); setStatus(undefined); setRange(null); reset(); }}>Clear filters</Button>}
          </div>
          {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load remittances" /> : phone ? (
            <div className="bl-card-list">
              {!list.isLoading && !rows.length && <NothingHere text={filtered ? 'No remittances match these filters.' : EMPTY[show]} />}
              {rows.map((r) => (
                <Link key={r.id} to={paths.remittance(r.id)} className="bl-card-item bl-rem-card">
                  <div className="bl-card-item-head"><Typography.Text strong>{r.number}</Typography.Text><Money value={r.total_paid} strong /></div>
                  <span>{label(r, 'payer_id')} · {formatDate(r.payment_date)}</span>
                  {r.payment_reference && <span className="bl-code">{r.payment_reference}</span>}
                  <span className="bl-row"><PickTag list="remit_status" value={r.status} fallback="New" />{Number(r.unposted ?? 0) > 0 && <span className="bl-hint">Still to post: <Money value={r.unposted} /></span>}</span>
                </Link>
              ))}
              {(list.data?.total ?? 0) > 25 && <Button onClick={() => setPage(page + 1)} disabled={page * 25 >= (list.data?.total ?? 0)}>Next page</Button>}
            </div>
          ) : (
            <Table
              className="bl-table" size="middle" rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }}
              onRow={(r) => ({ onDoubleClick: () => navigate(paths.remittance(r.id)) })}
              locale={{ emptyText: <NothingHere text={filtered ? 'No remittances match these filters.' : EMPTY[show]}>{canPost && !filtered && show === 'all' && <Button type="primary" icon={<PlusOutlined />} onClick={() => update({ add: '1' })}>Add a remittance</Button>}</NothingHere> }}
              pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (total) => count(total, 'remittance') }}
            />
          )}
        </>
      )}
      <RemitAddDrawer open={adding && canPost} onClose={() => update({ add: null })} />
    </BillingPage>
  );
}

function PickTagWarn() {
  return <Typography.Text type="warning" className="bl-hint">Does not add up</Typography.Text>;
}
