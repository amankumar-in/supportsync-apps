// Health plan data files: member files from the plan (for example CenCal's monthly member file), return files
// to the plan, uncertain matches to decide, the full log and each plan's file setup.
import { Alert, Input, Result, Select, Skeleton, Table, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useLog, useOptions } from './data';
import { OverviewTab } from './OverviewTab';
import { ReceiveTab } from './ReceiveTab';
import { ReviewTab } from './ReviewTab';
import { SendTab } from './SendTab';
import { SetupTab } from './SetupTab';
import { DIRECTION, errorText, period, StatusTag, statusOptions } from './shared';
import '../../styles/exchange.css';

type Tab = 'overview' | 'receive' | 'review' | 'send' | 'log' | 'setup';

export function ExchangePage() {
  const [params, setParams] = useSearchParams();
  const options = useOptions();
  const tab = (params.get('tab') as Tab | null) ?? 'overview';
  const go = (next: Record<string, string | null>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(next)) { if (v === null) p.delete(k); else p.set(k, v); } setParams(p); };
  if (options.isPending) return <div className="ss-page"><Skeleton active /></div>;
  if (options.error || !options.data) return <div className="ss-page"><Result status="warning" title="Health plan data files could not be loaded" subTitle={errorText(options.error)} /></div>;
  const o = options.data;
  const items = [
    { key: 'overview', label: 'Overview' },
    ...(o.can.receive ? [{ key: 'receive', label: 'Receive a file' }] : []),
    ...(o.can.work ? [{ key: 'review', label: 'Match review' }, { key: 'send', label: 'Send a file' }] : []),
    { key: 'log', label: 'File log' },
    ...(o.can.setup || o.can.createSetup ? [{ key: 'setup', label: 'File setup' }] : []),
  ];
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Health plan data files</Typography.Title>
          <Typography.Text type="secondary">Member information files from health plans, return files to them, and the matches and checks in between.</Typography.Text>
        </div>
      </header>
      <Tabs activeKey={tab} onChange={(k) => go({ tab: k === 'overview' ? null : k, file: null })} items={items.map((i) => ({ key: i.key, label: i.label }))} />
      {tab === 'overview' && <OverviewTab go={go} />}
      {tab === 'receive' && <ReceiveTab options={o} fileId={params.get('file')} go={go} initialKind={params.get('kind')} initialPayer={params.get('payer')} />}
      {tab === 'review' && <ReviewTab />}
      {tab === 'send' && <SendTab options={o} fileId={params.get('file')} go={go} initial={{ kind: params.get('kind'), payer: params.get('payer'), from: params.get('from'), to: params.get('to') }} />}
      {tab === 'log' && <LogTab go={go} payers={o.payers.map((p) => ({ value: p.id, label: p.name }))} initialStatus={params.get('status')} />}
      {tab === 'setup' && <SetupTab options={o} profileId={params.get('profile')} newFor={params.get('newFor')} go={go} />}
    </div>
  );
}

/** Every file received or sent, newest first, with filters. */
function LogTab({ go, payers, initialStatus }: { go: (p: Record<string, string | null>) => void; payers: Array<{ value: string; label: string }>; initialStatus: string | null }) {
  const [direction, setDirection] = useState<string | undefined>();
  const [payerId, setPayerId] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>(initialStatus ?? undefined);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const log = useLog({ direction, payerId, status, q: q || undefined, page, pageSize: 25 });
  return (
    <div className="cl-stack">
      <div className="exch-row-tight">
        <Input.Search allowClear placeholder="File number or name" onSearch={(v) => { setQ(v); setPage(1); }} aria-label="Search files" className="exch-search" />
        <Select allowClear placeholder="Either direction" value={direction} onChange={(v) => { setDirection(v); setPage(1); }} options={Object.entries(DIRECTION).map(([value, label]) => ({ value, label }))} aria-label="Direction" className="exch-filter" />
        <Select allowClear placeholder="Any plan" value={payerId} onChange={(v) => { setPayerId(v); setPage(1); }} options={payers} aria-label="Health plan" className="exch-filter" />
        <Select allowClear placeholder="Any status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={statusOptions} aria-label="Status" className="exch-filter" />
      </div>
      {log.error ? <Alert type="error" showIcon title={errorText(log.error)} /> : (
        <div className="ss-list ss-list-embedded">
          <Table rowKey="id" loading={log.isFetching} dataSource={log.data?.files ?? []} pagination={{ current: page, pageSize: 25, total: log.data?.total ?? 0, onChange: setPage, showSizeChanger: false }}
            onRow={(r) => ({ onClick: () => go({ tab: r.kind === 'CUSTOM' ? 'log' : r.direction === 'inbound' ? 'receive' : 'send', file: r.id }), className: 'ss-clickable-row' })}
            columns={[
              { title: 'File', dataIndex: 'number', onCell: () => ({ className: 'ss-cell-primary' }) },
              { title: 'Direction', dataIndex: 'direction', render: (v: string) => DIRECTION[v] ?? v, onCell: () => ({ 'data-label': 'Direction' }) as never },
              { title: 'Plan', dataIndex: 'payer_name', onCell: () => ({ 'data-label': 'Plan' }) as never },
              { title: 'Kind', dataIndex: 'kind', onCell: () => ({ 'data-label': 'Kind' }) as never },
              { title: 'Period', key: 'period', render: (_, r) => period(r.period_start, r.period_end), onCell: () => ({ 'data-label': 'Period' }) as never },
              { title: 'Rows', dataIndex: 'row_count', onCell: () => ({ 'data-label': 'Rows' }) as never },
              { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusTag status={v} />, onCell: () => ({ 'data-label': 'Status' }) as never },
              { title: 'Created', dataIndex: 'created_at', render: (v: string) => formatDateTime(v), onCell: () => ({ 'data-label': 'Created' }) as never },
            ]} />
          {log.data?.note && <Typography.Paragraph type="secondary">{log.data.note}</Typography.Paragraph>}
        </div>
      )}
    </div>
  );
}
