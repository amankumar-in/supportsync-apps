// Documents tab. Follows the application document checklist of Fluxx and Blackbaud Grantmaking: each document a funder asks for,
// whether it is required, who prepares it, its status and when it was sent. The starter list is names only; a person
// edits it to match the funder's own list.
import { App, Button, Space, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { fundingPost, useFundingRefresh } from './data';
import { DeadlineTag, errorText, Loaded, NothingHere, PickTag, RecordModal } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';

const FIELDS = ['name', 'required', 'status', 'due_date', 'assignee_id', 'document_id', 'funder_reference', 'notes'];

export function DocumentsTab({ grantId, closed, canManage }: { grantId: string; closed: boolean; canManage: boolean }) {
  const { message, modal } = App.useApp();
  const { personName, can } = useMeta();
  const refresh = useFundingRefresh();
  const remove = useDeleteRecord('grant_document_item');
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState(false);
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]);
  const records = useRecords('grant_document_item', { filters, sort: [{ field: 'position', dir: 'asc' }], pageSize: 200 });
  const canEdit = canManage && !closed;
  const start = async () => {
    setStarting(true);
    try { const r = await fundingPost<{ added: number }>('/checklists/start', { grant_id: grantId }); message.success(r.added ? `Added ${r.added} ${r.added === 1 ? 'document' : 'documents'}` : 'No new documents to add'); refresh(); }
    catch (e) { message.error(errorText(e)); }
    finally { setStarting(false); }
  };
  const askDelete = (r: RecordRow) => modal.confirm({
    title: `Delete “${String(r.name)}”?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await remove.mutateAsync(r.id); message.success('Document deleted'); refresh(); } catch (e) { message.error(errorText(e)); } },
  });
  return (
    <div className="wf-fund-tab">
      <div className="wf-fund-tab-head">
        <Typography.Title level={5}>Application documents</Typography.Title>
        {canEdit && (
          <Space wrap>
            {can('grant_document_item.create') && <Button icon={<Icon name="check" />} loading={starting} onClick={() => void start()}>Start checklist</Button>}
            <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add document</Button>
          </Space>
        )}
      </div>
      <Loaded query={records} rows={3}>
        {(data) => (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: () => canEdit }}
            size="small" rowKey="id" dataSource={data.records} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={[]} scroll={{ x: 'max-content' }}
            locale={{ emptyText: <NothingHere text="No documents" /> }}
            columns={[
              { title: 'Document', dataIndex: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)) },
              { title: 'Required', dataIndex: 'required', render: (v: boolean | null) => (v === false ? 'No' : 'Yes') },
              { title: 'Status', dataIndex: 'status', sorter: (a, b) => String(a.status).localeCompare(String(b.status)), render: (v: string) => <PickTag list="grant_document_status" value={v} /> },
              { title: 'Due', dataIndex: 'due_date', sorter: (a, b) => String(a.due_date ?? '9999').localeCompare(String(b.due_date ?? '9999')), render: (v: string | null, r) => (!v ? '—' : ['submitted', 'ready', 'not_needed'].includes(String(r.status)) ? formatDate(v) : <DeadlineTag date={v} />) },
              { title: 'Owner', dataIndex: 'assignee_id', render: (v: string | null) => (v ? personName(v) : <Status tone="none">Unassigned</Status>) },
              { title: 'Linked document', dataIndex: 'document_id', render: (v: string | null, r) => (v ? <Link to={`/o/document/${v}`}>{r._labels?.document_id ?? 'Open'}</Link> : '—') },
              { title: 'Funder reference', dataIndex: 'funder_reference', render: (v: string | null) => v ?? '—' },
              ...(canEdit ? [{
                title: 'Actions', key: 'actions', align: 'right' as const,
                render: (_: unknown, r: RecordRow) => (
                  <Space size={0}>
                    <Button type="text" size="small" icon={<Icon name="edit" />} aria-label={`Edit ${String(r.name)}`} onClick={() => setEditing(r)} />
                    <Button type="text" size="small" danger icon={<Icon name="trash" />} aria-label={`Delete ${String(r.name)}`} onClick={() => askDelete(r)} />
                  </Space>
                ),
              }] : []),
            ]}
          />
        )}
      </Loaded>
      <RecordModal object="grant_document_item" fields={FIELDS} open={adding || Boolean(editing)} record={editing} parent={{ field: 'grant_id', id: grantId }} title={editing ? 'Edit document' : 'Add document'} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} />
    </div>
  );
}
