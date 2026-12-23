import { useQuery } from '@tanstack/react-query';
import { Card, Input, Select, Space, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { fromAgencyWall } from '../../lib/agencyTime';
import { DATE_FORMATS } from '../../lib/dates-input';

interface Entry { id: number; at: string; user_name: string | null; action: string; object: string | null; record_id: string | null; record_label: string | null; summary: string | null; reason: string | null; ip: string | null; changes: Record<string, unknown> | null }
const ACTIONS: Record<string, string> = { view: 'Viewed', create: 'Created', update: 'Changed', delete: 'Deleted', restore: 'Restored', export: 'Exported', import: 'Imported', setup: 'Setup change', activity: 'Timeline entry', sign: 'Signed', submit: 'Submitted', eligibility: 'Eligibility check' };

export function AuditTrail() {
  const { meta, object: getObject } = useMeta();
  const [filters, setFilters] = useState<{ userId?: string; action?: string; object?: string; q?: string; range?: [Dayjs, Dayjs] | null }>({});
  const [page, setPage] = useState(1);
  const body = { userId: filters.userId, action: filters.action, object: filters.object, q: filters.q || undefined, from: filters.range?.[0] ? fromAgencyWall(filters.range[0].startOf('day'), meta.agency.timezone) : undefined, to: filters.range?.[1] ? fromAgencyWall(filters.range[1].endOf('day'), meta.agency.timezone) : undefined, page, pageSize: 50 };
  const { data, isFetching } = useQuery({ queryKey: ['audit', body], queryFn: () => api<{ entries: Entry[]; total: number }>('/api/audit/query', { json: body }) });
  const set = (patch: Partial<typeof filters>) => { setFilters({ ...filters, ...patch }); setPage(1); };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Audit log</Typography.Title></div></header>
      <Card>
        <Space wrap className="ss-gap-bottom">
          <Input.Search allowClear placeholder="Search" onSearch={(q) => set({ q })} className="ss-list-search" />
          <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="User" className="ss-filter-field" onChange={(userId) => set({ userId })} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} />
          <Select allowClear placeholder="Action" className="ss-filter-op" onChange={(action) => set({ action })} options={Object.entries(ACTIONS).map(([value, label]) => ({ value, label }))} />
          <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Record type" className="ss-filter-field" onChange={(object) => set({ object })} options={meta.objects.map((o) => ({ value: o.key, label: o.label }))} />
          <DatePicker.RangePicker format={DATE_FORMATS} onChange={(range) => set({ range: range as [Dayjs, Dayjs] | null })} />
        </Space>
        <DataTable<Entry> opens={null} rowKey="id" size="small" loading={isFetching} dataSource={data?.entries ?? []} scroll={{ x: 'max-content' }}
          pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (t) => `${t.toLocaleString('en-US')} ${t === 1 ? 'entry' : 'entries'}` }}
          expandable={{ rowExpandable: (row) => Boolean(row.changes && Object.keys(row.changes).length), expandedRowRender: (row) => <pre className="ss-json">{JSON.stringify(row.changes, null, 2)}</pre> }}
          columns={[
            { title: 'Date and time', dataIndex: 'at', width: 190, render: (v: string) => formatDateTime(v) },
            { title: 'User', dataIndex: 'user_name', render: (v: string | null) => v ?? 'System' },
            { title: 'Action', dataIndex: 'action', render: (v: string) => <Tag>{ACTIONS[v] ?? v}</Tag> },
            { title: 'Record type', dataIndex: 'object', render: (v: string | null) => (v ? getObject(v)?.label ?? v : '') },
            { title: 'Record', render: (_, row) => (row.object && row.record_id && getObject(row.object) ? <Link to={`/o/${row.object}/${row.record_id}`}>{row.record_label || 'Open'}</Link> : row.record_label) },
            { title: 'Details', dataIndex: 'summary', render: (v: string | null, row) => v ?? (row.changes ? `${Object.keys(row.changes).length} ${Object.keys(row.changes).length === 1 ? 'field' : 'fields'} changed` : '') },
            { title: 'Reason', dataIndex: 'reason' },
            { title: 'IP address', dataIndex: 'ip' },
          ]}
        />
      </Card>
    </div>
  );
}
