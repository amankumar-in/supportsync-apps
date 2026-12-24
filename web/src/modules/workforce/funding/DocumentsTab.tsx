// The documents a funder asks for: who prepares each one, by when, and whether it was sent. The starter list holds names only; a person edits it to match the funder's own.
import { App, Button } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Nothing, Section } from '../../../ui/Page';
import { fundingPost, useFundingRefresh } from './data';
import { count, DeadlineTag, errorText, LoadError, PickTag, RecordDialog, RowMenu, useDelete } from './shared';

const FIELDS = ['name', 'status', 'due_date', 'assignee_id', 'document_id', 'funder_reference', 'required', 'notes'];

export function DocumentsTab({ grantId, canEdit }: { grantId: string; canEdit: boolean }) {
  const { message } = App.useApp(); const { personName, can } = useMeta(); const refresh = useFundingRefresh(); const [open, setOpen] = useState<RecordRow | 'new' | null>(null); const [busy, setBusy] = useState(false); const remove = useDelete('grant_document_item', 'document');
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]); const list = useRecords('grant_document_item', { filters, sort: [{ field: 'position', dir: 'asc' }], pageSize: 200 }); const rows = list.data?.records ?? [];
  const start = async () => { setBusy(true); try { const r = await fundingPost<{ added: number }>('/checklists/start', { grant_id: grantId }); message.success(r.added ? `${count(r.added, 'document')} added` : 'All standard documents are on the list'); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const usual = canEdit && can('grant_document_item.create') && <Button loading={busy} onClick={() => void start()}>Add standard documents</Button>; const add = canEdit && <Button onClick={() => setOpen('new')}>Add document</Button>;
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load the documents" />;
  return (
    <Section title="Documents for the funder" extra={rows.length > 0 && add}>
      <DataTable<RecordRow> opens={{ run: setOpen, when: () => canEdit }} rowKey="id" loading={list.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} cards={['Status', 'Due', 'Owner']} scroll={{ x: 'max-content' }} locale={{ emptyText: <Nothing title="No documents" action={<>{add} {usual}</>} /> }} columns={[
        { title: 'Document', key: 'n', render: (_, r) => <><b>{String(r.name)}</b>{r.required === false ? <span className="bl-under">Not required</span> : null}</> }, { title: 'Status', key: 's', render: (_, r) => <PickTag list="grant_document_status" value={r.status} /> },
        { title: 'Due', key: 'd', render: (_, r) => (!r.due_date ? 'No date' : ['submitted', 'ready', 'not_needed'].includes(String(r.status)) ? formatDate(r.due_date) : <DeadlineTag date={String(r.due_date)} />) }, { title: 'Owner', key: 'o', render: (_, r) => (r.assignee_id ? personName(r.assignee_id) : 'Nobody') },
        { title: 'File', key: 'f', render: (_, r) => (r.document_id ? <Link to={`/o/document/${String(r.document_id)}`}>{r._labels?.document_id ?? 'Document'}</Link> : 'None') }, { title: 'Funder reference', key: 'r', render: (_, r) => String(r.funder_reference ?? 'None') },
        ...(canEdit ? [{ title: '', key: 'x', align: 'right' as const, render: (_: unknown, r: RecordRow) => <RowMenu of={String(r.name)} items={[{ key: 'd', label: 'Delete', danger: true, onClick: () => remove(r.id, String(r.name)) }]} /> }] : []),
      ]} />
      {open && <RecordDialog object="grant_document_item" fields={FIELDS} grantId={grantId} record={open === 'new' ? null : open} title={open === 'new' ? 'Add document' : 'Edit document'} ok={open === 'new' ? 'Add document' : 'Save'} done={open === 'new' ? 'Document added' : 'Document saved'} onClose={() => setOpen(null)} />}
    </Section>
  );
}
