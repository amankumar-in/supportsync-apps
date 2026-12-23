// The measures a funder asks for: target and current value, typed by a person or read from a saved report.
import { App, Button, Form, Select } from 'antd';
import { useMemo, useState } from 'react';
import { formatDate, formatNumber } from '../../../lib/format';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { searchBox } from '../../../ui/Choose';
import { Nothing, Section } from '../../../ui/Page';
import { fundingPost, useFunding, useFundingRefresh } from './data';
import { FormDialog, LoadError, pct, RecordDialog, RowMenu, useDelete } from './shared';

const FIELDS = ['name', 'unit', 'target_value', 'current_value', 'value_as_of', 'source_clause', 'definition', 'notes'];

export function MeasuresTab({ grantId, canEdit }: { grantId: string; canEdit: boolean }) {
  const { message } = App.useApp(); const refresh = useFundingRefresh(); const [open, setOpen] = useState<RecordRow | 'new' | null>(null); const [linking, setLinking] = useState<RecordRow | null>(null); const remove = useDelete('grant_measure', 'measure');
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]); const list = useRecords('grant_measure', { filters, sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }); const reports = useFunding<{ available: boolean; reports: Array<{ id: string; name: string }> }>(['reports'], '/reports', canEdit); const choices = reports.data?.reports ?? [];
  const add = canEdit && <Button onClick={() => setOpen('new')}>Add measure</Button>; if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load the measures" />; const rows = list.data?.records ?? [];
  return (
    <Section title="Required measures" extra={rows.length > 0 && add}>
      <DataTable<RecordRow> opens={{ run: setOpen, when: () => canEdit }} rowKey="id" loading={list.isLoading} dataSource={rows} pagination={false} cards={['Now', 'Target', 'Reached']} scroll={{ x: 'max-content' }} locale={{ emptyText: <Nothing title="No measures" action={add} /> }} columns={[
        { title: 'Measure', key: 'n', render: (_, r) => <><b>{String(r.name)}</b>{r.definition ? <span className="bl-under bl-wrap">{String(r.definition)}</span> : null}</> },
        { title: 'Value from', key: 's', render: (_, r) => <>{r.value_source === 'report' ? String(r.report_name ?? 'Saved report') : 'Entered by hand'}{r.value_as_of ? <span className="bl-under">{formatDate(r.value_as_of)}</span> : null}</> },
        { title: 'Reached', key: 'p', align: 'right', render: (_, r) => (Number(r.target_value) > 0 ? pct((Number(r.current_value ?? 0) / Number(r.target_value)) * 100) : 'No target') },
        { title: 'Now', key: 'c', align: 'right', render: (_, r) => (r.current_value === null || r.current_value === undefined ? 'Not entered' : `${formatNumber(r.current_value)} ${String(r.unit ?? '')}`.trim()) }, { title: 'Target', key: 't', align: 'right', render: (_, r) => formatNumber(r.target_value) || 'None' },
        ...(canEdit ? [{ title: '', key: 'x', align: 'right' as const, render: (_: unknown, r: RecordRow) => <RowMenu of={String(r.name)} items={[...(reports.data?.available ? [{ key: 'l', label: 'Take value from a report', onClick: () => setLinking(r) }] : []), { key: 'd', label: 'Delete', danger: true, onClick: () => remove(r.id, String(r.name)) }]} /> }] : []),
      ]} />
      {open && <RecordDialog object="grant_measure" fields={FIELDS} grantId={grantId} record={open === 'new' ? null : open} title={open === 'new' ? 'Add measure' : 'Edit measure'} ok={open === 'new' ? 'Add measure' : 'Save'} done={open === 'new' ? 'Measure added' : 'Measure saved'} onClose={() => setOpen(null)} />}
      {linking && <FormDialog<{ report_id?: string }> title="Take value from a report" ok="Save" about={String(linking.name)} initial={{ report_id: (linking.report_id as string | null) ?? undefined }} onClose={() => setLinking(null)} onSave={async (v) => { await fundingPost(`/measures/${linking.id}/report`, { report_id: v.report_id || null }); message.success(v.report_id ? 'Report linked' : 'Report taken off'); refresh(); }}>
        <Form.Item name="report_id" label="Saved report" extra="Leave it empty to enter the value by hand."><Select allowClear showSearch={searchBox(choices.length)} placeholder="Choose" options={choices.map((x) => ({ value: x.id, label: x.name }))} /></Form.Item></FormDialog>}
    </Section>
  );
}
