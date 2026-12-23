// Filled-in forms across members: search, filter by status, kind and alerts, and open one. Precedent: a results list (Salesforce list views).
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Popover, Select } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { listRecords } from '../../../lib/records';
import type { Filter } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Count, Head, Page } from '../../../ui/Page';
import type { ResponseRow } from '../api';
import { CATEGORY_LABELS } from '../builder/defs';
import { LoadError, MemberLink, SeverityTag } from '../shared';
import { ResponseStatus } from './status';
import '../../../styles/assessment.css';

const STATUSES = [{ value: 'draft', label: 'In progress' }, { value: 'completed', label: 'Completed' }, { value: 'signed', label: 'Signed' }, { value: 'amended', label: 'Amended' }];
const RANK = ['critical', 'high', 'moderate', 'low', 'none'];
const named = (r: ResponseRow) => r.form_name ?? (r._labels as Record<string, string> | undefined)?.form_id ?? 'Form';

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
  const more = Number(Boolean(category)) + Number(alerts);
  return (
    <Page>
      <Head title="Form responses" back={{ to: '/forms', label: 'Assessments' }} />
      <div className="rs-filters">
        <Input.Search allowClear placeholder="Search responses" onSearch={(v) => { setQ(v); setPage(1); }} aria-label="Search responses" />
        <Select mode="multiple" allowClear showSearch={false} placeholder="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={STATUSES} aria-label="Status" />
        <Popover trigger="click" placement="bottomLeft" content={<div className="rs-popover">
          <Select allowClear placeholder="Kind" value={category} onChange={(v) => { setCategory(v ?? null); setPage(1); }} options={Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'note_template').map(([value, label]) => ({ value, label }))} aria-label="Kind" />
          <Select value={alerts ? 'alerts' : 'all'} onChange={(v) => { setAlerts(v === 'alerts'); setPage(1); }} options={[{ value: 'all', label: 'With or without alerts' }, { value: 'alerts', label: 'With alerts' }]} aria-label="Alerts" />
        </div>}><Button icon={<Icon name="filter" />}>Filter{more > 0 && <Count n={more} />}</Button></Popover>
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
        <DataTable<ResponseRow> opens={{ to: (r) => `/forms/responses/${r.id}` }}
          rowKey="id" loading={query.isLoading} dataSource={rows} cards={['Member', 'Status']}
          pagination={{ current: page, pageSize: 50, total: query.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => `${t} ${t === 1 ? 'response' : 'responses'}` }}
          locale={{ emptyText: 'No form responses' }}
          columns={[
            { title: 'Form', key: 'f', render: (_, r) => <div><strong>{named(r)}</strong><div className="rs-quiet">{r.number}{r.version ? `, version ${r.version}` : ''}</div></div> },
            { title: 'Member', key: 'm', render: (_, r) => <MemberLink id={r.member_id} name={(r._labels as Record<string, string> | undefined)?.member_id} /> },
            { title: 'Date administered', key: 'd', render: (_, r) => formatDate(r.administered_on) },
            { title: 'Result', key: 's', render: (_, r) => (r.total_score !== null && r.total_score !== undefined ? `${r.total_score}${r.score_band ? `, ${r.score_band}` : ''}` : r.outcome ?? (r.stop_reason ? 'Stopped early' : '')) },
            { title: 'Alerts', key: 'a', render: (_, r) => { const top = [...(r.alerts ?? [])].sort((a, b) => RANK.indexOf(a.severity) - RANK.indexOf(b.severity))[0]; return top ? <span className="rs-alert-cell"><SeverityTag severity={top.severity} /><span className="rs-quiet">{top.message}{r.alerts!.length > 1 ? ` (and ${r.alerts!.length - 1} more)` : ''}</span></span> : null; } },
            { title: 'Status', key: 'st', render: (_, r) => <ResponseStatus r={r} /> },
          ]}
        />
      )}
    </Page>
  );
}
