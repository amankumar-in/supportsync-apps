import { useQuery } from '@tanstack/react-query';
import { Card, DatePicker, Input, Select, Space, Table, Tag, Typography } from 'antd';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';

interface Entry { id: number; at: string; user_name: string | null; action: string; object: string | null; record_id: string | null; record_label: string | null; summary: string | null; reason: string | null; ip: string | null; changes: Record<string, unknown> | null }
const ACTIONS: Record<string, string> = { view: 'Opened', create: 'Created', update: 'Changed', delete: 'Deleted', restore: 'Restored', export: 'Exported', import: 'Imported', setup: 'Setup change', activity: 'Timeline entry', sign: 'Signed', submit: 'Submitted', eligibility: 'Eligibility check' };

export function AuditTrail() {
  const { meta, object: getObject } = useMeta();
  const [filters, setFilters] = useState<{ userId?: string; action?: string; object?: string; q?: string; range?: [Dayjs, Dayjs] | null }>({});
  const [page, setPage] = useState(1);
  const body = { userId: filters.userId, action: filters.action, object: filters.object, q: filters.q || undefined, from: filters.range?.[0]?.startOf('day').toISOString(), to: filters.range?.[1]?.endOf('day').toISOString(), page, pageSize: 50 };
  const { data, isFetching } = useQuery({ queryKey: ['audit', body], queryFn: () => api<{ entries: Entry[]; total: number }>('/api/audit/query', { json: body }) });
  const set = (patch: Partial<typeof filters>) => { setFilters({ ...filters, ...patch }); setPage(1); };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Audit trail</Typography.Title><Typography.Text type="secondary">Every time a protected record is opened, created, changed, deleted or exported, and every setup change. Entries cannot be edited.</Typography.Text></div></header>
      <Card>
        <Space wrap className="ss-gap-bottom">
          <Input.Search allowClear placeholder="Search record or person" onSearch={(q) => set({ q })} className="ss-list-search" />
          <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Person" className="ss-filter-field" onChange={(userId) => set({ userId })} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} />
          <Select allowClear placeholder="Action" className="ss-filter-op" onChange={(action) => set({ action })} options={Object.entries(ACTIONS).map(([value, label]) => ({ value, label }))} />
          <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Record type" className="ss-filter-field" onChange={(object) => set({ object })} options={meta.objects.map((o) => ({ value: o.key, label: o.label }))} />
          <DatePicker.RangePicker format="MM/DD/YYYY" onChange={(range) => set({ range: range as [Dayjs, Dayjs] | null })} />
        </Space>
        <Table<Entry> rowKey="id" size="small" loading={isFetching} dataSource={data?.entries ?? []} scroll={{ x: 'max-content' }}
          pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (t) => `${t.toLocaleString('en-US')} entries` }}
          expandable={{ rowExpandable: (row) => Boolean(row.changes && Object.keys(row.changes).length), expandedRowRender: (row) => <pre className="ss-json">{JSON.stringify(row.changes, null, 2)}</pre> }}
          columns={[
            { title: 'When', dataIndex: 'at', width: 190, render: (v: string) => formatDateTime(v) },
            { title: 'Who', dataIndex: 'user_name', render: (v: string | null) => v ?? 'System' },
            { title: 'Action', dataIndex: 'action', render: (v: string) => <Tag>{ACTIONS[v] ?? v}</Tag> },
            { title: 'Record type', dataIndex: 'object', render: (v: string | null) => (v ? getObject(v)?.label ?? v : '') },
            { title: 'Record', render: (_, row) => (row.object && row.record_id && getObject(row.object) ? <Link to={`/o/${row.object}/${row.record_id}`}>{row.record_label || 'Open'}</Link> : row.record_label) },
            { title: 'Details', dataIndex: 'summary', render: (v: string | null, row) => v ?? (row.changes ? `${Object.keys(row.changes).length} field(s) changed` : '') },
            { title: 'Reason given', dataIndex: 'reason' },
            { title: 'Network address', dataIndex: 'ip' },
          ]}
        />
      </Card>
    </div>
  );
}
