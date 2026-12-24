// Admin › Data export: the agency's whole record as files. One person asks, another approves. Precedent: Salesforce Data Export.
import { DownloadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Result, Tag, Typography } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { fetchBytes, formatBytes, saveBytes } from '../documents/api';
import { AskAdmin } from '../../platform/denied';
import '../../styles/export.css';

type State = 'waiting' | 'queued' | 'running' | 'ready' | 'failed' | 'declined' | 'cancelled' | 'expired';
interface Row { id: string; kind: 'agency' | 'bulk'; state: State; parts: string[]; reason: string | null; requested_name: string | null; requested_at: string; decided_name: string | null; decided_at: string | null; decline_reason: string | null; progress: string | null; problem: string | null; finished_at: string | null; expires_at: string | null; group_name: string | null; app_name: string | null; files: Array<{ name: string; type: string; count: number; size: number }> | null; mine: boolean; can_decide: boolean }
const STATE: Record<State, [string, string | undefined]> = { waiting: ['Waiting for approval', 'gold'], queued: ['In line', 'blue'], running: ['Running', 'blue'], ready: ['Ready', 'green'], failed: ['Stopped', 'red'], declined: ['Declined', 'red'], cancelled: ['Canceled', undefined], expired: ['Expired', undefined] };
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

export function DataExportPage() {
  const { can } = useMeta(); const allowed = can('compliance.manage') || (can('setup.agency') && can('data.export')); const [asking, setAsking] = useState(false); const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['data-exports'], enabled: allowed, queryFn: () => act<{ can_ask: boolean; parts: Array<{ value: string; label: string }>; exports: Row[] }>('list_data_exports', {}), refetchInterval: (q) => (q.state.data?.exports.some((x) => ['queued', 'running'].includes(x.state)) ? 5000 : false) });
  if (!allowed) return <div className="ss-page"><Result status="403" title="Access denied" subTitle={<AskAdmin />} /></div>; if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  const label = (r: Row) => (r.kind === 'bulk' ? `Bulk health records, ${r.app_name ?? 'connected system'}` : r.parts.map((p) => data?.parts.find((x) => x.value === p)?.label ?? p).join(', ')); const row = data?.exports.find((x) => x.id === open);
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Data export</Typography.Title>{data?.can_ask && <Button type="primary" onClick={() => setAsking(true)}>New export</Button>}</header>
      <DataTable<Row> rowKey="id" loading={isLoading} dataSource={data?.exports ?? []} opens={{ run: (r) => setOpen(r.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No data exports' }} columns={[
        { title: 'Contents', render: (_, r) => <strong>{label(r)}</strong> }, { title: 'Members', render: (_, r) => r.group_name ?? 'All' }, { title: 'Requested by', render: (_, r) => r.requested_name ?? r.app_name }, { title: 'Requested', render: (_, r) => formatDateTime(r.requested_at) }, { title: 'Status', render: (_, r) => <><Tag color={STATE[r.state][1]}>{STATE[r.state][0]}</Tag>{r.state === 'running' && r.progress}</> },
      ]} />
      {asking && data && <NewExport parts={data.parts} onClose={() => setAsking(false)} />}
      {row && <ExportDialog row={row} title={label(row)} onClose={() => setOpen(null)} />}
    </div>
  );
}
function NewExport({ parts, onClose }: { parts: Array<{ value: string; label: string }>; onClose: () => void }) {
  const [form] = Form.useForm(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const group = Form.useWatch('group_id', form);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); try { await act('request_data_export', { parts: (v.parts as string[]).filter((p) => !(group && p === 'audit')), group_id: v.group_id ?? null, reason: v.reason }); void client.invalidateQueries({ queryKey: ['data-exports'] }); onClose(); } catch (e) { setError(errorText(e)); setBusy(false); } };
  return (
    <Modal open title="New export" okText="Send for approval" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={480} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ parts: ['records', 'documents'] }}>
        <Form.Item name="parts" label="Contents" rules={[{ required: true, type: 'array', min: 1, message: 'Contents is required.' }]}><Checkbox.Group className="de-parts" options={parts.map((p) => ({ ...p, disabled: Boolean(group) && p.value === 'audit' }))} /></Form.Item>
        <Form.Item name="group_id" label="Group of members"><LookupInput object="member_group" filters={[{ field: 'of_object', op: 'in', value: ['member'] }]} placeholder="All members" /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}
function ExportDialog({ row: r, title, onClose }: { row: Row; title: string; onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [why, setWhy] = useState(''); const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, work: () => Promise<unknown>, close = true) => { setBusy(key); try { await work(); void client.invalidateQueries({ queryKey: ['data-exports'] }); if (close) onClose(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const get = (name: string) => void run(name, async () => { const f = await fetchBytes(`/api/data-exports/${r.id}/files/${encodeURIComponent(name)}`); saveBytes(f.data, f.type, name); }, false);
  const stop = () => modal.confirm({ title: r.state === 'ready' ? 'Delete these files?' : 'Cancel this export?', okText: r.state === 'ready' ? 'Delete files' : 'Cancel export', cancelText: 'Keep', okButtonProps: { danger: true }, onOk: () => run('stop', () => act('cancel_data_export', { export_id: r.id })) });
  const footer = r.can_decide ? <><Button loading={busy === 'no'} onClick={() => void run('no', () => act('decide_data_export', { export_id: r.id, approve: false, ...(why.trim() ? { reason: why.trim() } : {}) }))}>Decline</Button><Button type="primary" loading={busy === 'yes'} onClick={() => void run('yes', () => act('decide_data_export', { export_id: r.id, approve: true }))}>Approve</Button></> : <>{['waiting', 'queued', 'running', 'ready'].includes(r.state) && <Button danger type="text" onClick={stop}>{r.state === 'ready' ? 'Delete files' : 'Cancel export'}</Button>}<Button onClick={onClose}>Close</Button></>;
  return (
    <Modal open title={title} onCancel={onClose} footer={footer} width={600} destroyOnHidden>
      <dl className="de-facts"><dt>Status</dt><dd><Tag color={STATE[r.state][1]}>{STATE[r.state][0]}</Tag>{r.progress}</dd><dt>Members</dt><dd>{r.group_name ?? 'All'}</dd><dt>Requested</dt><dd>{r.requested_name ?? r.app_name}, {formatDateTime(r.requested_at)}</dd>{r.reason && <><dt>Reason</dt><dd>{r.reason}</dd></>}{r.decided_name && <><dt>{r.state === 'declined' ? 'Declined' : 'Approved'}</dt><dd>{r.decided_name}, {formatDateTime(r.decided_at)}{r.decline_reason ? `. ${r.decline_reason}` : ''}</dd></>}{r.expires_at && <><dt>Files kept until</dt><dd>{formatDateTime(r.expires_at)}</dd></>}</dl>
      {r.problem && <Alert type="error" showIcon title={r.problem} />}{r.can_decide && <Form layout="vertical"><Form.Item label="Comments, if you decline"><Input.TextArea rows={2} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} /></Form.Item></Form>}
      {r.state === 'ready' && r.kind === 'agency' && <DataTable size="small" rowKey="name" dataSource={r.files ?? []} opens={null} pagination={false} columns={[{ title: 'File', render: (_, f) => <strong>{f.name}</strong> }, { title: 'Entries', align: 'right', dataIndex: 'count' }, { title: 'Size', align: 'right', render: (_, f) => formatBytes(f.size) }, { title: '', key: 'd', render: (_, f) => <Button size="small" icon={<DownloadOutlined />} loading={busy === f.name} onClick={() => get(f.name)}>Download</Button> }]} />}
    </Modal>
  );
}
