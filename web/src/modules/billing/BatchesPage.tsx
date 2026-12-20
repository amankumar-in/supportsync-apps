// Batches and payer files: approved claims grouped per payer into one 837P file, what happened to each file, and acknowledgments coming back.
import { CloudUploadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, DatePicker, Input, Modal, Select, Space, Table, Tabs, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { AckImportDrawer } from './AckImport';
import { ScrubTag } from './claimShared';
import { billingPost, useAll, useBillingRefresh, useSettings } from './data';
import { AgeTag, BillingPage, count, errorText, label, LoadError, Money, NoAccess, FilterFold, NothingHere, paths, PickTag, TestModeTag, usePhone } from './shared';
import type { Batch, Claim } from './types';

type Show = 'prepared' | 'waiting' | 'acknowledged' | 'problems' | 'all';
const SHOWS: Show[] = ['prepared', 'waiting', 'acknowledged', 'problems', 'all'];
const PRESET: Record<Show, Filter[]> = {
  prepared: [{ field: 'status', op: 'eq', value: 'prepared' }],
  waiting: [{ field: 'status', op: 'eq', value: 'transmitted' }],
  acknowledged: [{ field: 'status', op: 'eq', value: 'acknowledged' }],
  problems: [{ field: 'status', op: 'in', value: ['failed', 'rejected'] }],
  all: [],
};
const EMPTY: Record<Show, string> = {
  prepared: 'No batch is waiting to be sent. Prepare one from approved claims.',
  waiting: 'No sent batch is waiting for its file acknowledgment (999).',
  acknowledged: 'No batch has been acknowledged yet.',
  problems: 'No batch failed to send or was rejected.',
  all: 'No batches yet. Approved electronic claims are grouped into a batch per payer, with one 837P file.',
};

export function BatchesPage() {
  const { can } = useMeta();
  const navigate = useNavigate();
  const phone = usePhone();
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  const show: Show = SHOWS.includes(params.get('show') as Show) ? (params.get('show') as Show) : 'all';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [payerId, setPayerId] = useState<string | undefined>();
  const [range, setRange] = useState<[string, string] | null>(null);
  const [page, setPage] = useState(1);
  const [preparing, setPreparing] = useState(false);
  const [importing, setImporting] = useState(false);
  const canView = can('claim.view');
  const canSubmit = can('billing.submit');
  const filters = useMemo<Filter[]>(() => [
    ...PRESET[show],
    ...(payerId ? [{ field: 'payer_id', op: 'eq' as const, value: payerId }] : []),
    ...(range ? [{ field: 'created_at', op: 'between' as const, value: [dayjs(range[0]).startOf('day').toISOString(), dayjs(range[1]).endOf('day').toISOString()] }] : []),
  ], [show, payerId, range]);
  const list = useRecords('billing_batch', { q: search || undefined, filters, sort: [{ field: 'created_at', dir: 'desc' }], page, pageSize: 25 }, canView);
  const counts = {
    prepared: useRecords('billing_batch', { filters: PRESET.prepared, pageSize: 1 }, canView).data?.total,
    waiting: useRecords('billing_batch', { filters: PRESET.waiting, pageSize: 1 }, canView).data?.total,
    problems: useRecords('billing_batch', { filters: PRESET.problems, pageSize: 1 }, canView).data?.total,
  };
  const approved = useRecords('claim', { filters: [{ field: 'status', op: 'eq', value: 'approved' }, { field: 'batch_id', op: 'is_empty' }, { field: 'form', op: 'ne', value: 'invoice' }], pageSize: 1 }, canView);
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, canView);

  if (!canView) return <BillingPage title="Batches and payer files"><NoAccess what="see claim batches" /></BillingPage>;
  const rows = (list.data?.records ?? []) as Batch[];
  const filtered = Boolean(search || payerId || range);
  const usage = settings.data?.settings.edi.usageIndicator;

  const columns: ColumnsType<Batch> = [
    { title: 'Batch', key: 'n', render: (_, b) => <Link to={paths.batch(b.id)} className="ss-row-link">{b.number}</Link> },
    { title: 'Status', key: 's', render: (_, b) => <PickTag list="billing_batch_status" value={b.status} /> },
    { title: 'Payer', key: 'p', render: (_, b) => label(b, 'payer_id') },
    { title: 'Claims', key: 'c', align: 'right', render: (_, b) => b.claim_count ?? 0 },
    { title: 'Total charge', key: 't', align: 'right', render: (_, b) => <Money value={b.total_charge} /> },
    { title: 'How it travels', key: 'tr', render: (_, b) => <PickTag list="billing_transport" value={b.transport} /> },
    { title: 'Test or production', key: 'u', render: (_, b) => <TestModeTag mode={b.usage_indicator} /> },
    { title: 'Prepared', key: 'cr', render: (_, b) => <span className="bl-nowrap">{formatDate(b.created_at)}</span> },
    { title: 'Sent', key: 'sent', render: (_, b) => (b.sent_at ? <span className="bl-nowrap">{formatDateTime(b.sent_at)} · {label(b, 'sent_by', '')}</span> : <span className="ss-empty">Not sent</span>) },
    { title: 'Waiting', key: 'age', render: (_, b) => (b.status === 'transmitted' ? <AgeTag since={b.sent_at} /> : <span className="ss-empty">—</span>) },
    { title: '999 result', key: '999', render: (_, b) => b.ack_999_result ?? <span className="ss-empty">—</span> },
    { title: 'Interchange', key: 'isa', render: (_, b) => (b.interchange_control ? <span className="bl-code">{b.interchange_control}</span> : <span className="ss-empty">—</span>) },
  ];
  const tab = (key: Show, text: string, n?: number, tone = 'var(--ant-color-text-tertiary)') => ({ key, label: <span>{text} {n ? <Badge count={n} size="small" color={tone} /> : null}</span> });

  return (
    <BillingPage
      title="Batches and payer files" wide tag={<TestModeTag mode={usage} />}
      about="Approved electronic claims go to each payer in a batch: one checked 837P file, stored with its fingerprint and never changed. Send it, then bring in the payer’s acknowledgments."
      actions={(
        <>
          {can('billing.post') && <Button icon={<CloudUploadOutlined />} onClick={() => setImporting(true)}>Bring in a 999 or 277CA</Button>}
          {canSubmit && <Button type="primary" icon={<PlusOutlined />} onClick={() => setPreparing(true)} disabled={!approved.data?.total}>Prepare a batch{approved.data?.total ? ` (${approved.data.total} approved)` : ''}</Button>}
        </>
      )}
    >
      {usage === 'T' && <Alert type="warning" showIcon className="ss-gap-bottom" title="Claim files are marked as tests" description="A payer will not pay from a test file. An administrator switches to production in Billing setup, under Connections, once the payer has approved test files." />}
      <Tabs
        activeKey={show} onChange={(k) => { setParams((p) => { const n = new URLSearchParams(p); if (k === 'all') n.delete('show'); else n.set('show', k); return n; }); setPage(1); }}
        items={[tab('all', 'All'), tab('prepared', 'Ready to send', counts.prepared), tab('waiting', 'Sent, waiting for 999', counts.waiting), tab('acknowledged', 'Acknowledged'), tab('problems', 'Problems', counts.problems, 'var(--ant-color-error)')]}
      />
      <div className="bl-toolbar">
        <Input allowClear className="bl-search" prefix={<SearchOutlined />} placeholder="Batch number or file name" aria-label="Search batches" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <FilterFold active={[payerId, range].filter(Boolean).length}>
        <Select allowClear className="bl-filter" placeholder="Any payer" aria-label="Payer" value={payerId} onChange={(v) => { setPayerId(v); setPage(1); }} showSearch={{ optionFilterProp: 'label' }} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
        <DatePicker.RangePicker aria-label="Prepared between" format="MM/DD/YYYY" placeholder={['Prepared from', 'Prepared to']} value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(d) => { setRange(d?.[0] && d[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : null); setPage(1); }} />
        </FilterFold>
        <Button icon={<ReloadOutlined />} aria-label="Reload the list" onClick={() => void list.refetch()} />
        {filtered && <Button type="link" onClick={() => { setSearch(''); setPayerId(undefined); setRange(null); }}>Clear filters</Button>}
      </div>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load batches" /> : phone ? (
        <div className="bl-card-list">
          {!list.isLoading && !rows.length && <NothingHere text={filtered ? 'No batches match these filters.' : EMPTY[show]} />}
          {rows.map((b) => (
            <Link key={b.id} to={paths.batch(b.id)} className="bl-card-item">
              <div className="bl-card-item-head"><Typography.Text strong>{b.number}</Typography.Text><Money value={b.total_charge} strong /></div>
              <span>{label(b, 'payer_id')} · {count(Number(b.claim_count ?? 0), 'claim')}</span>
              <span className="bl-row"><PickTag list="billing_batch_status" value={b.status} /><TestModeTag mode={b.usage_indicator} /></span>
              <span className="bl-hint">{b.sent_at ? `Sent ${formatDateTime(b.sent_at)}` : `Prepared ${formatDate(b.created_at)}`}</span>
            </Link>
          ))}
          {(list.data?.total ?? 0) > 25 && <Space><Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><Button disabled={page * 25 >= (list.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next page</Button></Space>}
        </div>
      ) : (
        <Table
          className="bl-table" size="middle" rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }}
          onRow={(b) => ({ onDoubleClick: () => navigate(paths.batch(b.id)) })}
          locale={{ emptyText: <NothingHere text={filtered ? 'No batches match these filters.' : EMPTY[show]} /> }}
          pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => count(t, 'batch', 'batches') }}
        />
      )}
      <PrepareBatchModal open={preparing} onClose={() => setPreparing(false)} max={settings.data?.settings.claimsPerBatch ?? 100} />
      <AckImportDrawer open={importing} onClose={() => setImporting(false)} />
    </BillingPage>
  );
}

/** Picks approved electronic claims, one payer at a time, and builds the batch file. */
function PrepareBatchModal({ open, onClose, max }: { open: boolean; onClose: () => void; max: number }) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const refresh = useBillingRefresh();
  const settings = useSettings(open);
  const [payerId, setPayerId] = useState<string | undefined>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [transport, setTransport] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const claims = useAll<Claim>('claim', { filters: [{ field: 'status', op: 'eq', value: 'approved' }, { field: 'batch_id', op: 'is_empty' }, { field: 'form', op: 'ne', value: 'invoice' }], sort: [{ field: 'approved_at', dir: 'asc' }] }, open);
  const all = claims.data ?? [];
  const byPayer = new Map<string, { name: string; claims: Claim[] }>();
  for (const c of all) { const g = byPayer.get(c.payer_id) ?? { name: label(c, 'payer_id'), claims: [] }; g.claims.push(c); byPayer.set(c.payer_id, g); }
  const payer = payerId ?? [...byPayer.keys()][0];
  const group = payer ? byPayer.get(payer)?.claims ?? [] : [];
  const picked = chosen.length ? group.filter((c) => chosen.includes(c.id)) : group.slice(0, max);
  const transports = settings.data?.transports ?? [];
  const use = transport ?? settings.data?.settings.edi.transport ?? 'download';
  const close = () => { setPayerId(undefined); setChosen([]); setError(null); onClose(); };
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const { batch } = await billingPost<{ batch: Batch }>('/batches', { claimIds: picked.map((c) => c.id), transport: use });
      refresh(); message.success(`Batch ${batch.number} prepared with ${count(picked.length, 'claim')}.`); close(); navigate(paths.batch(batch.id));
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Prepare a batch" width={760} okText={`Prepare the file (${count(picked.length, 'claim')})`} okButtonProps={{ disabled: !picked.length, loading: busy }} onOk={() => void submit()} onCancel={close} destroyOnHidden>
      <div className="bl-stack">
        <Typography.Paragraph type="secondary">One batch goes to one payer. The 837P file is built and checked against the national format; if it fails, nothing is prepared. Preparing does not send anything.</Typography.Paragraph>
        {error && <Alert type="error" showIcon title={error} />}
        {claims.isLoading ? <Typography.Text>Loading approved claims…</Typography.Text> : !all.length ? <NothingHere text="No approved electronic claims are waiting for a batch." /> : (
          <>
            <Space wrap>
              <Select className="bl-filter-wide" aria-label="Payer" value={payer} onChange={(v) => { setPayerId(v); setChosen([]); }} options={[...byPayer.entries()].map(([id, g]) => ({ value: id, label: `${g.name} (${g.claims.length})` }))} />
              <Select className="bl-filter-wide" aria-label="How the file travels" value={use} onChange={setTransport} options={transports.map((t) => ({ value: t.key, label: `${t.label}${t.ok ? '' : ' (not set up)'}`, disabled: !t.ok }))} />
            </Space>
            {group.length > max && <Alert type="info" showIcon title={`A batch holds at most ${max} claims. The oldest ${max} are chosen; make another batch for the rest.`} />}
            <Table
              className="bl-table" size="small" rowKey="id" pagination={false} dataSource={group} scroll={{ y: 320, x: 'max-content' }}
              rowSelection={{ selectedRowKeys: picked.map((c) => c.id), onChange: (keys) => setChosen((keys as string[]).slice(0, max)) }}
              columns={[
                { title: 'Claim', key: 'n', render: (_, c) => c.number },
                { title: 'Member', key: 'm', render: (_, c) => label(c, 'member_id') },
                { title: 'Service dates', key: 'd', render: (_, c) => `${formatDate(c.service_from)}${c.service_to && c.service_to !== c.service_from ? ` – ${formatDate(c.service_to)}` : ''}` },
                { title: 'Checks', key: 's', render: (_, c) => <ScrubTag claim={c} /> },
                { title: 'Total', key: 't', align: 'right', render: (_, c) => <Money value={c.total_charge} /> },
              ]}
            />
            <Typography.Text strong>{count(picked.length, 'claim')} · <Money value={picked.reduce((s, c) => s + Number(c.total_charge ?? 0), 0)} /></Typography.Text>
          </>
        )}
      </div>
    </Modal>
  );
}
