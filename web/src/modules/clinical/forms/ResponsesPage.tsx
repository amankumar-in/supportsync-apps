// Completed forms across members: filter by form, status, score band and alerts; open or print any.
import { useQuery } from '@tanstack/react-query';
import { Input, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { listRecords } from '../../../lib/records';
import type { Filter } from '../../../lib/types';
import type { ResponseRow } from '../api';
import { CATEGORY_LABELS } from '../builder/defs';
import { LoadError, MemberLink, PageHead, SeverityTag } from '../shared';
import { DataTable } from '../../../platform/DataTable';

const STATUS: Record<string, { label: string; color?: string }> = { draft: { label: 'In progress', color: 'gold' }, completed: { label: 'Completed', color: 'blue' }, signed: { label: 'Signed', color: 'green' }, amended: { label: 'Amended', color: 'purple' } };

export function ResponsesPage() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [alerts, setAlerts] = useState(false);
  const [page, setPage] = useState(1);
  const filters: Filter[] = [
    ...(status.length ? [{ field: 'status', op: 'in', value: status }] : []),
    ...(category ? [{ field: 'category', op: 'eq', value: category }] : []),
    ...(alerts ? [{ field: 'flags', op: 'is_not_empty' }] : []),
  ] as Filter[];
  const query = useQuery({ queryKey: ['records', 'form_response', 'page', q, filters, page], queryFn: () => listRecords('form_response', { q: q || undefined, filters, sort: [{ field: 'created_at', dir: 'desc' }], page, pageSize: 50 }) });
  const rows = (query.data?.records ?? []) as unknown as ResponseRow[];
  return (
    <div className="ss-page">
      <PageHead title="Form responses" back="/forms" />
      <Space wrap className="cl-toolbar">
        <Input.Search allowClear placeholder="Search responses" onSearch={(v) => { setQ(v); setPage(1); }} className="cl-search" aria-label="Search forms" />
        <Select mode="multiple" allowClear placeholder="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))} className="cl-filter" aria-label="Status" />
        <Select allowClear placeholder="Category" value={category} onChange={(v) => { setCategory(v ?? null); setPage(1); }} options={Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'note_template').map(([value, label]) => ({ value, label }))} className="cl-filter" aria-label="Category" />
        <Select value={alerts ? 'alerts' : 'all'} onChange={(v) => { setAlerts(v === 'alerts'); setPage(1); }} options={[{ value: 'all', label: 'All alerts' }, { value: 'alerts', label: 'With alerts' }]} className="cl-filter" aria-label="Alerts" />
      </Space>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
        <DataTable opens={{ to: (r) => `/forms/responses/${r.id}` }}
          rowKey="id" loading={query.isLoading} dataSource={rows} scroll={{ x: 960 }}
          pagination={{ current: page, pageSize: 50, total: query.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => `${t} ${t === 1 ? 'response' : 'responses'}` }}
          locale={{ emptyText: 'No form responses' }}
          columns={[
            { title: 'Form', key: 'f', render: (_, r: ResponseRow) => <div><Link className="ss-row-link" to={`/forms/responses/${r.id}`}>{r.form_name ?? (r._labels as Record<string, string> | undefined)?.form_id ?? 'Form'}</Link><div className="cl-muted">{r.number}{r.version ? ` · v${r.version}` : ''}</div></div> },
            { title: 'Member', key: 'm', render: (_, r: ResponseRow) => <MemberLink id={r.member_id} name={(r._labels as Record<string, string> | undefined)?.member_id} /> },
            { title: 'Date administered', key: 'd', render: (_, r: ResponseRow) => formatDate(r.administered_on) },
            { title: 'Result', key: 's', render: (_, r: ResponseRow) => (r.total_score !== null && r.total_score !== undefined ? <Space size={4}><strong className="ss-num">{r.total_score}</strong>{r.score_band && <Typography.Text type="secondary">{r.score_band}</Typography.Text>}</Space> : r.outcome ?? (r.stop_reason ? 'Stopped early' : '')) },
            { title: 'Alerts', key: 'a', render: (_, r: ResponseRow) => (r.alerts?.length ? <Space size={4} wrap>{r.alerts.slice(0, 2).map((a) => <SeverityTag key={a.key} severity={a.severity}>{a.message.length > 40 ? `${a.message.slice(0, 40)}…` : a.message}</SeverityTag>)}</Space> : null) },
            { title: 'Status', key: 'st', render: (_, r: ResponseRow) => <Space size={4} wrap><Tag color={STATUS[r.status]?.color}>{STATUS[r.status]?.label ?? r.status}</Tag>{r.fill_source === 'member' && !r.verified && r.status !== 'draft' && <Tag color="orange">Member-reported</Tag>}{r.practice_mode && <Tag>Practice</Tag>}</Space> },
          ]}
        />
      )}
    </div>
  );
}
