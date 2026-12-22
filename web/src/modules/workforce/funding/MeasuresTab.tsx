// Measures tab. Follows the outcomes and indicators of Blackbaud Grantmaking and Fluxx: each measure the funder requires,
// its target and current value, typed by a person or read from a saved report.
import { DeleteOutlined, EditOutlined, LinkOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Progress, Space, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { formatDate, formatNumber } from '../../../lib/format';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { fundingPost, useFunding, useFundingRefresh } from './data';
import { ActionModal, errorText, Loaded, NothingHere, PickTag, RecordModal, type ActionRequest } from './shared';
import { DataTable } from '../../../platform/DataTable';

const FIELDS = ['name', 'definition', 'source_clause', 'unit', 'target_value', 'current_value', 'value_as_of', 'notes'];

export function MeasuresTab({ grantId, closed, canManage }: { grantId: string; closed: boolean; canManage: boolean }) {
  const { message, modal } = App.useApp();
  const refresh = useFundingRefresh();
  const remove = useDeleteRecord('grant_measure');
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [action, setAction] = useState<ActionRequest | null>(null);
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]);
  const records = useRecords('grant_measure', { filters, sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 });
  const reports = useFunding<{ available: boolean; reports: Array<{ id: string; name: string }> }>(['reports'], '/reports', canManage);
  const canEdit = canManage && !closed;
  const linkReport = (r: RecordRow) => setAction({
    title: `Link report to “${String(r.name)}”`, okText: 'Save', reasonLabel: '',
    fields: [{ name: 'report_id', label: 'Saved report', kind: 'select', options: (reports.data?.reports ?? []).map((x) => ({ value: x.id, label: x.name })) }],
    onSubmit: async (v) => { await fundingPost(`/measures/${r.id}/report`, { report_id: v.report_id || null }); message.success(v.report_id ? 'Report linked' : 'Report unlinked'); refresh(); },
  });
  const askDelete = (r: RecordRow) => modal.confirm({
    title: `Delete measure “${String(r.name)}”?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await remove.mutateAsync(r.id); message.success('Measure deleted'); refresh(); } catch (e) { message.error(errorText(e)); } },
  });
  return (
    <div className="wf-fund-tab">
      <div className="wf-fund-tab-head">
        <Typography.Title level={5}>Required measures</Typography.Title>
        {canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add measure</Button>}
      </div>
      <Loaded query={records} rows={3}>
        {(data) => (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: () => canEdit }}
            size="small" rowKey="id" dataSource={data.records} pagination={false} scroll={{ x: 'max-content' }}
            locale={{ emptyText: <NothingHere text="No measures">{canEdit && <Button type="primary" onClick={() => setAdding(true)}>Add measure</Button>}</NothingHere> }}
            columns={[
              { title: 'Measure', key: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)), render: (_, r) => <div><strong>{String(r.name)}</strong>{r.definition ? <div><Typography.Text type="secondary">{String(r.definition)}</Typography.Text></div> : null}</div> },
              { title: 'Unit', dataIndex: 'unit', render: (v: string | null) => v ?? '—' },
              { title: 'Target', dataIndex: 'target_value', align: 'right', sorter: (a, b) => Number(a.target_value ?? 0) - Number(b.target_value ?? 0), render: (v: number | null) => formatNumber(v) || '—' },
              { title: 'Current', dataIndex: 'current_value', align: 'right', render: (v: number | null) => formatNumber(v) || '—' },
              {
                title: 'Progress', key: 'progress', width: 160, sorter: (a, b) => Number(a.current_value ?? 0) / (Number(a.target_value) || 1) - Number(b.current_value ?? 0) / (Number(b.target_value) || 1),
                render: (_, r) => (Number(r.target_value) > 0 ? <Progress size="small" percent={Math.min(100, Math.round((Number(r.current_value ?? 0) / Number(r.target_value)) * 100))} aria-label={`${String(r.name)} progress`} /> : <span className="ss-empty">—</span>),
              },
              { title: 'Value date', dataIndex: 'value_as_of', render: (v: string | null) => formatDate(v) || '—' },
              { title: 'Value source', key: 'source', render: (_, r) => (r.value_source === 'report' ? <span>{String(r.report_name ?? 'Saved report')}</span> : <PickTag list="grant_measure_source" value={r.value_source} />) },
              ...(canEdit ? [{
                title: 'Actions', key: 'actions', align: 'right' as const,
                render: (_: unknown, r: RecordRow) => (
                  <Space size={0}>
                    {reports.data?.available && <Button type="text" size="small" icon={<LinkOutlined />} aria-label={`Link report to ${String(r.name)}`} onClick={() => linkReport(r)} />}
                    <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Edit ${String(r.name)}`} onClick={() => setEditing(r)} />
                    <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Delete ${String(r.name)}`} onClick={() => askDelete(r)} />
                  </Space>
                ),
              }] : []),
            ]}
          />
        )}
      </Loaded>
      <RecordModal object="grant_measure" fields={FIELDS} open={adding || Boolean(editing)} record={editing} parent={{ field: 'grant_id', id: grantId }} title={editing ? 'Edit measure' : 'Add measure'} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} />
      <ActionModal request={action} onClose={() => setAction(null)} />
    </div>
  );
}
