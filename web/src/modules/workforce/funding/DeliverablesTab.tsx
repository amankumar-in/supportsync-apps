// Deliverables tab. Follows the requirements and reports-due lists of Blackbaud Grantmaking and the deliverables of a
// Salesforce Nonprofit Cloud award: due dates, who owns each, complete with evidence, change the date with the funder's
// approval, waive or reopen with a reason. Each open deliverable of a live grant has a task for its owner.
import { CheckOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Descriptions, Dropdown, Segmented, Space, Table, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { fundingPost, useFundingRefresh, type GrantSummary } from './data';
import { ActionModal, DeadlineTag, errorText, Loaded, NothingHere, PickTag, RecordModal, type ActionRequest } from './shared';

const FIELDS = ['title', 'type', 'due_date', 'assignee_id', 'recurrence', 'source_clause', 'details', 'target_value', 'current_value', 'measure_definition', 'value_as_of'];

export function DeliverablesTab({ grantId, summary, closed }: { grantId: string; summary: GrantSummary; closed: boolean }) {
  const { message, modal } = App.useApp();
  const { personName } = useMeta();
  const refresh = useFundingRefresh();
  const remove = useDeleteRecord('grant_deliverable');
  const [show, setShow] = useState<'open' | 'finished' | 'all'>('open');
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [action, setAction] = useState<ActionRequest | null>(null);
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]);
  const records = useRecords('grant_deliverable', { filters, sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 300 });
  const canEdit = summary.can.manage && !closed;

  const done = (text: string) => { message.success(text); refresh(); };
  const complete = (r: RecordRow) => setAction({
    title: `Complete “${String(r.title)}”`, okText: 'Complete', reasonLabel: '',
    fields: [
      { name: 'evidence', label: 'Evidence', kind: 'textarea', placeholder: 'What was delivered, or where the proof is' },
      { name: 'delivered_on', label: 'Delivery date', kind: 'date' },
      { name: 'delivery_method', label: 'Delivery method', kind: 'text', placeholder: 'For example portal upload or email' },
    ],
    onSubmit: async (v) => { await fundingPost(`/deliverables/${r.id}/complete`, { evidence: v.evidence || null, delivered_on: v.delivered_on || null, delivery_method: v.delivery_method || null }); done('Deliverable completed'); },
  });
  const extend = (r: RecordRow) => setAction({
    title: `Change due date of “${String(r.title)}”`, okText: 'Change due date',
    fields: [
      { name: 'due_date', label: 'New due date', kind: 'date', required: true },
      { name: 'approval', label: 'Funder approval', kind: 'text', required: true, placeholder: 'Who approved, when and how' },
    ],
    onSubmit: async (v) => { await fundingPost(`/deliverables/${r.id}/extend`, { due_date: v.due_date, reason: v.reason, approval: v.approval }); done('Due date changed'); },
  });
  const waive = (r: RecordRow) => setAction({
    title: `Waive “${String(r.title)}”`, okText: 'Waive', danger: true,
    onSubmit: async (v) => { await fundingPost(`/deliverables/${r.id}/waive`, { reason: v.reason }); done('Deliverable waived'); },
  });
  const reopen = (r: RecordRow) => setAction({
    title: `Reopen “${String(r.title)}”`, okText: 'Reopen',
    onSubmit: async (v) => { await fundingPost(`/deliverables/${r.id}/reopen`, { reason: v.reason }); done('Deliverable reopened'); },
  });
  const askDelete = (r: RecordRow) => modal.confirm({
    title: `Delete “${String(r.title)}”?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await remove.mutateAsync(r.id); message.success('Deliverable deleted'); refresh(); } catch (e) { message.error(errorText(e)); } },
  });

  return (
    <div className="wf-fund-tab">
      <div className="wf-fund-tab-head">
        <Typography.Title level={5}>Deliverables</Typography.Title>
        {canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add deliverable</Button>}
      </div>
      <div className="wf-fund-toolbar">
        <Segmented value={show} onChange={(v) => setShow(v as typeof show)} options={[{ value: 'open', label: 'Open' }, { value: 'finished', label: 'Finished' }, { value: 'all', label: 'All' }]} />
      </div>
      <Loaded query={records} rows={4}>
        {(data) => {
          const rows = data.records.filter((r) => show === 'all' || (show === 'open' ? r.status === 'open' : r.status !== 'open'));
          return (
            <Table<RecordRow>
              size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <NothingHere text={data.records.length ? 'No deliverables match this filter' : 'No deliverables'} /> }}
              expandable={{
                expandedRowRender: (r) => (
                  <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
                    { key: 'details', label: 'Requirements', children: String(r.details ?? '—') },
                    { key: 'clause', label: 'Source clause', children: String(r.source_clause ?? '—') },
                    ...(r.original_due_date ? [{ key: 'orig', label: 'Original due date', children: formatDate(r.original_due_date) }, { key: 'ext', label: 'Extension', children: `${String(r.extension_reason ?? '')} · Approval: ${String(r.extension_approval ?? '')}` }] : []),
                    ...(r.status === 'completed' ? [{ key: 'del', label: 'Delivered', children: `${formatDate(r.delivered_on)}${r.delivery_method ? ` · ${String(r.delivery_method)}` : ''}` }, { key: 'ev', label: 'Evidence', children: String(r.evidence ?? '—') }, { key: 'by', label: 'Completed by', children: personName(r.completed_by) }] : []),
                    ...(r.status === 'waived' ? [{ key: 'waive', label: 'Waiver reason', children: String(r.waived_reason ?? '—') }] : []),
                    ...(r.type === 'target' ? [{ key: 'tv', label: 'Target', children: `${String(r.current_value ?? 0)} of ${String(r.target_value ?? '—')}${r.measure_definition ? ` · ${String(r.measure_definition)}` : ''}` }] : []),
                  ]} />
                ),
              }}
              columns={[
                { title: 'Deliverable', key: 'title', sorter: (a, b) => String(a.title).localeCompare(String(b.title)), render: (_, r) => <Space size={4} wrap><strong>{String(r.title)}</strong>{r.recurrence && r.recurrence !== 'none' ? <PickTag list="grant_recurrence" value={r.recurrence} /> : null}</Space> },
                { title: 'Type', dataIndex: 'type', render: (v: string) => <PickTag list="grant_duty_type" value={v} /> },
                {
                  title: 'Due', dataIndex: 'due_date', sorter: (a, b) => String(a.due_date ?? '').localeCompare(String(b.due_date ?? '')), defaultSortOrder: 'ascend',
                  render: (v: string, r) => (r.status === 'open' ? <DeadlineTag date={v} /> : formatDate(v)),
                },
                { title: 'Owner', dataIndex: 'assignee_id', render: (v: string | null) => (v ? personName(v) : <Tag variant="filled">Unassigned</Tag>) },
                { title: 'Status', dataIndex: 'status', render: (v: string) => <PickTag list="grant_duty_status" value={v} /> },
                { title: 'Task', dataIndex: 'task_id', render: (v: string | null, r) => (v && r.status === 'open' ? <Link to={`/o/task/${v}`}>Open task</Link> : <span className="ss-empty">—</span>) },
                ...(canEdit ? [{
                  title: 'Actions', key: 'actions', align: 'right' as const,
                  render: (_: unknown, r: RecordRow) => (
                    <Space size={4} wrap>
                      {r.status === 'open'
                        ? <Button size="small" icon={<CheckOutlined />} onClick={() => complete(r)}>Complete</Button>
                        : <Button size="small" onClick={() => reopen(r)}>Reopen</Button>}
                      <Dropdown trigger={['click']} menu={{ items: [
                        ...(r.status === 'open' ? [{ key: 'extend', label: 'Change due date', onClick: () => extend(r) }, { key: 'waive', label: 'Waive', onClick: () => waive(r) }] : []),
                        ...(r.status === 'open' ? [{ key: 'edit', icon: <EditOutlined />, label: 'Edit', onClick: () => setEditing(r) }, { key: 'delete', icon: <DeleteOutlined />, danger: true, label: 'Delete', onClick: () => askDelete(r) }] : []),
                      ] }} disabled={r.status !== 'open'}>
                        <Button size="small">More</Button>
                      </Dropdown>
                    </Space>
                  ),
                }] : []),
              ]}
            />
          );
        }}
      </Loaded>
      <RecordModal object="grant_deliverable" fields={FIELDS} open={adding || Boolean(editing)} record={editing} parent={{ field: 'grant_id', id: grantId }} lockedOnEdit={['due_date']} title={editing ? 'Edit deliverable' : 'Add deliverable'} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} />
      <ActionModal request={action} onClose={() => setAction(null)} />
    </div>
  );
}
