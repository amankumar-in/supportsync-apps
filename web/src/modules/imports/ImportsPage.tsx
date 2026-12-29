// Admin › Imports: every file that was imported, what it did, and whether it can still be undone. Precedent: HubSpot's Imports list.
import { Stopped } from '../../platform/Stopped';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { errorText, importPath, STATUS, sum, type Batch } from './data';
import { StartImport } from './StartImport';
import '../../styles/imports.css';
import { Nothing, Page, Status as Tag } from '../../ui/Page';
import { PartsFrame } from '../../platform/PartsFrame';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';

type Listed = Batch & { plural: string };
interface List { imports: Listed[]; total: number; types: Array<{ key: string; plural: string }>; undo_days: number }
export function ImportsPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const object = params.get('type'); const [page, setPage] = useState(1); const [starting, setStarting] = useState(false); const [settings, setSettings] = useState(false); const allowed = can('data.import');
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['imports', object, page], enabled: allowed, queryFn: () => act<List>('list_imports', { object, page }), refetchInterval: (q) => (q.state.data?.imports.some((b) => ['checking', 'running', 'undoing'].includes(b.status)) ? 3000 : false) });
  if (!allowed) return <Page><Stopped kind="refused" /></Page>; if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  return (
    <PartsFrame title="Imports" actions={<>{can('setup.customize') && <Button icon={<Icon name="settings" />} aria-label="Import settings" onClick={() => setSettings(true)} />}{Boolean(object || data?.imports.length) && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setStarting(true)}>New import</Button>}</>}>
      {!isLoading && !object && !data?.imports.length ? <Nothing title="No imports" sign="file" action={<Button type="primary" onClick={() => setStarting(true)}>New import</Button>}>Bring members, staff or other records in from a spreadsheet. Each import can be undone for {data?.undo_days ?? 30} days.</Nothing> : <>
      <Select allowClear showSearch={{ optionFilterProp: 'label' }} className="im-filter ss-gap-bottom" placeholder="Record type" aria-label="Record type" value={object ?? undefined} onChange={(v) => { setPage(1); setParams(v ? { type: v } : {}, { replace: true }); }} options={data?.types.map((t) => ({ value: t.key, label: t.plural }))} />
      <DataTable<Listed> cards={['Status', 'Record type', 'Added', 'Not imported', 'Date']} rowKey="id" loading={isLoading} dataSource={data?.imports ?? []} opens={{ to: (b) => importPath(b.id) }} pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: setPage }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No imports' }} columns={[
        { title: 'File', render: (_, b) => <strong>{b.source === 'list' ? 'Update from a list' : b.file_name}</strong> }, { title: 'Record type', dataIndex: 'plural' }, { title: 'Status', render: (_, b) => <Tag tone={toneOf(STATUS[b.status][1])}>{STATUS[b.status][0]}</Tag> },
        { title: 'Rows', align: 'right', render: (_, b) => formatNumber(b.row_count) }, { title: 'Added', align: 'right', render: (_, b) => formatNumber(b.counts.created ?? null) }, { title: 'Updated', align: 'right', render: (_, b) => formatNumber(b.counts.updated ?? null) }, { title: 'Not imported', align: 'right', render: (_, b) => (b.finished_at ? formatNumber(sum(b, 'failed', 'error', 'duplicate') || null) : '') },
        { title: 'Started by', dataIndex: 'created_by_name' }, { title: 'Date', render: (_, b) => formatDateTime(b.created_at) },
      ]} />
      </>}
      {starting && <StartImport types={data?.types} object={object ?? undefined} onClose={() => setStarting(false)} />}
      {settings && data && <Settings days={data.undo_days} onClose={() => setSettings(false)} />}
    </PartsFrame>
  );
}
function Settings({ days, onClose }: { days: number; onClose: () => void }) {
  const [form] = Form.useForm(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); try { await act('save_import_settings', v); void client.invalidateQueries({ queryKey: ['imports'] }); onClose(); } catch (e) { setError(errorText(e)); setBusy(false); } };
  return <Modal open title="Import settings" okText="Save" confirmLoading={busy} onOk={() => void save()} onCancel={onClose} width={400} destroyOnHidden>{error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}<Form form={form} layout="vertical" requiredMark={false} initialValues={{ undo_days: days }}><Form.Item name="undo_days" label="Undo period (days)" extra="File rows are deleted when the undo period ends." rules={[{ required: true, message: 'Undo period is required.' }]}><InputNumber min={1} max={90} precision={0} /></Form.Item></Form></Modal>;
}
