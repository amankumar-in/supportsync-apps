// Admin › Data export: the agency's record as files, for everybody, a chosen part or one member. One person asks, another approves, and a file leaves only locked
// with a password. Precedent: Salesforce Data Export; the approval and the locked download of Box Governance.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Select, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Facts, Head, MoreActions, Nothing, Page, Status, type Tone } from '../../ui/Page';
import { LoadError } from '../clinical/shared';
import { fetchBytes, formatBytes, saveBytes } from '../documents/api';
import { Ask } from '../programs/Ask';
import { AgreementEnd } from './AgreementEnd';
import type { ExportList, ExportRow, State } from './data';
import { SentToFields, sentTo } from './SentToFields';
import '../../styles/export.css';

const STATE: Record<State, [string, Tone]> = { waiting: ['Waiting for approval', 'warn'], queued: ['Queued', 'info'], running: ['Running', 'info'], ready: ['Ready', 'good'], failed: ['Stopped', 'bad'], declined: ['Declined', 'bad'], cancelled: ['Canceled', 'none'], expired: ['Expired', 'none'] };
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

export function DataExportPage() {
  const [asking, setAsking] = useState(false); const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['data-exports'], queryFn: () => act<ExportList>('list_data_exports', {}), refetchInterval: (q) => (q.state.data?.exports.some((x) => ['queued', 'running'].includes(x.state)) ? 5000 : false) });
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  const contents = (r: ExportRow) => (r.kind === 'api' ? 'Extract through the API' : r.kind === 'bulk' ? `Bulk health records, ${r.app_name ?? 'connected system'}` : r.parts.map((p) => data?.parts.find((x) => x.value === p)?.label ?? p).join(', ')); const row = data?.exports.find((x) => x.id === open);
  return (
    <Page cards parts>
      <Head title="Data export" tab="Data export" actions={<><MoreActions items={[]}><Button href="/export-format" target="_blank" rel="noopener">File format</Button></MoreActions>{data?.can_ask && data.exports.length > 0 && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAsking(true)}>New export</Button>}</>} />
      <AgreementEnd />
      <DataTable<ExportRow> className="pg-rows" rowKey="id" loading={isLoading} dataSource={data?.exports ?? []} opens={{ run: (r) => setOpen(r.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="download" title="No data exports" action={data?.can_ask && <Button type="primary" onClick={() => setAsking(true)}>New export</Button>}>Members’ records, documents or the audit trail as files. A second person approves each export.</Nothing> }} cards={['members', 'state']} columns={[
        { title: 'Contents', key: 'contents', render: (_, r) => <strong>{contents(r)}</strong> }, { title: 'Members', key: 'members', render: (_, r) => r.audience ?? 'All' }, { title: 'Requested by', key: 'by', render: (_, r) => r.requested_name ?? r.app_name }, { title: 'Requested', key: 'at', render: (_, r) => formatDateTime(r.requested_at) },
        { title: 'Status', key: 'state', render: (_, r) => <><Status tone={STATE[r.state][1]}>{STATE[r.state][0]}</Status>{r.state === 'running' && r.progress}</> },
      ]} />
      {asking && data && <NewExport parts={data.parts} onClose={() => setAsking(false)} />}
      {row && <ExportDialog row={row} title={contents(row)} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function NewExport({ parts, onClose }: { parts: ExportList['parts']; onClose: () => void }) {
  return (
    <Ask wide title="New export" ok="Send for approval" done="Sent for approval" onClose={onClose} initial={{ parts: ['records', 'documents'], members: 'all', where: 'agency' }} run={(v) => {
      const some = v.members !== 'all';
      return act('request_data_export', { parts: (v.parts as string[]).filter((p) => !(some && p === 'audit')), reason: v.reason, recipient_ids: v.recipient_ids ?? [], ...sentTo(v), ...(v.members === 'group' ? { group_id: v.group_id } : v.members === 'cases' ? { program_id: v.program_id ?? null, site_id: v.site_id ?? null, from: v.from ?? null, to: v.to ?? null } : {}) });
    }}><NewExportFields parts={parts} /></Ask>
  );
}
function NewExportFields({ parts }: { parts: ExportList['parts'] }) {
  const form = Form.useFormInstance(); const members = Form.useWatch('members', form) as string | undefined; const some = members !== 'all';
  return (
    <>
      <Form.Item name="members" label="Members"><Select options={[{ value: 'all', label: 'All members' }, { value: 'cases', label: 'By program, site or dates' }, { value: 'group', label: 'A member group' }]} /></Form.Item>
      {members === 'group' && <Form.Item name="group_id" label="Member group" rules={[{ required: true, message: 'Member group is required.' }]}><LookupInput object="member_group" filters={[{ field: 'of_object', op: 'in', value: ['member'] }]} /></Form.Item>}
      {members === 'cases' && (
        <>
          <Form.Item name="program_id" label="Program" rules={[({ getFieldsValue }) => ({ validator: () => { const v = getFieldsValue(['program_id', 'site_id', 'from', 'to']) as Record<string, unknown>; return Object.values(v).some(Boolean) ? Promise.resolve() : Promise.reject(new Error('Choose a program, a site or dates.')); } })]}><LookupInput object="program" placeholder="Any program" /></Form.Item>
          <Form.Item name="site_id" label="Site"><LookupInput object="site" placeholder="Any site" /></Form.Item>
          <div className="de-dates"><Form.Item name="from" label="Episode open from"><DateInput /></Form.Item><Form.Item name="to" label="Episode open to"><DateInput /></Form.Item></div>
        </>
      )}
      <Form.Item name="parts" label="Contents" extra="Holds every value, also fields that some roles cannot read." rules={[{ required: true, type: 'array', min: 1, message: 'Contents is required.' }]}><Checkbox.Group className="l-grid l-g8" options={parts.map((p) => ({ ...p, disabled: some && p.value === 'audit' }))} /></Form.Item>
      <SentToFields />
      <Form.Item name="recipient_ids" label="Staff who may also download it"><UserInput multiple placeholder="Only the requester and the approver" /></Form.Item>
      <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
    </>
  );
}

function ExportDialog({ row: r, title, onClose }: { row: ExportRow; title: string; onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [why, setWhy] = useState(''); const [busy, setBusy] = useState<string | null>(null); const [file, setFile] = useState<string | null>(null); const [checked, setChecked] = useState<{ files: number; format: string; problems: string[] } | null>(null);
  const run = async (key: string, work: () => Promise<unknown>, close = true) => { setBusy(key); try { await work(); void client.invalidateQueries({ queryKey: ['data-exports'] }); if (close) onClose(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const stop = () => modal.confirm({ title: r.state === 'ready' ? 'Delete these files?' : 'Cancel this export?', okText: r.state === 'ready' ? 'Delete files' : 'Cancel export', cancelText: 'Keep', okButtonProps: { danger: true }, onOk: () => run('stop', () => act('cancel_data_export', { export_id: r.id })) });
  const footer = r.can_decide ? <><Button loading={busy === 'no'} onClick={() => void run('no', () => act('decide_data_export', { export_id: r.id, approve: false, ...(why.trim() ? { reason: why.trim() } : {}) }))}>Decline</Button><Button type="primary" loading={busy === 'yes'} onClick={() => void run('yes', () => act('decide_data_export', { export_id: r.id, approve: true }))}>Approve</Button></>
    : <>{['waiting', 'queued', 'running', 'ready'].includes(r.state) && <Button danger type="text" onClick={stop}>{r.state === 'ready' ? 'Delete files' : 'Cancel export'}</Button>}{r.state === 'ready' && r.kind === 'agency' && <Button loading={busy === 'check'} onClick={() => void run('check', async () => setChecked(await act('check_data_export', { export_id: r.id })), false)}>Check files</Button>}<Button onClick={onClose}>Close</Button></>;
  return (
    <Modal open title={title} onCancel={onClose} footer={footer} width={640} destroyOnHidden>
      <div className="de-facts"><Facts items={[
        ['Status', <><Status tone={STATE[r.state][1]}>{STATE[r.state][0]}</Status> {r.progress}</>], ['Members', r.audience ?? 'All'], r.sent_to && ['Recipient', r.sent_to], ['Requested', `${r.requested_name ?? r.app_name}, ${formatDateTime(r.requested_at)}`], r.reason && ['Reason', r.reason],
        r.decided_name && [r.state === 'declined' ? 'Declined' : 'Approved', `${r.decided_name}, ${formatDateTime(r.decided_at)}${r.decline_reason ? `. ${r.decline_reason}` : ''}`], r.expires_at && ['Files kept until', formatDateTime(r.expires_at)],
      ]} /></div>
      {r.problem && <Alert type="error" showIcon title={r.problem} />}
      {checked && <Alert className="ss-gap-bottom" type={checked.problems.length ? 'error' : 'success'} showIcon title={checked.problems.length ? 'Some files differ' : `All ${checked.files} files match their fingerprints and format ${checked.format}`} description={checked.problems.length ? <ul className="de-list">{checked.problems.map((p) => <li key={p}>{p}</li>)}</ul> : undefined} />}
      {r.can_decide && <Form layout="vertical"><Form.Item label="Reason for declining (optional)"><Input.TextArea rows={2} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} /></Form.Item></Form>}
      {r.state === 'ready' && r.kind === 'agency' && <DataTable className="pg-rows" size="small" rowKey="name" dataSource={r.files ?? []} opens={null} pagination={false} columns={[{ title: 'File', render: (_, f) => <><strong>{f.name}</strong><br /><Typography.Text type="secondary">{f.type}</Typography.Text></> }, { title: 'Entries', align: 'right', dataIndex: 'count' }, { title: 'Size', align: 'right', render: (_, f) => formatBytes(f.size) }, { title: '', key: 'd', render: (_, f) => <Button size="small" onClick={() => setFile(f.name)}>Download</Button> }]} />}
      {file && (
        <Ask title={`Download ${file}`} ok="Download" done="File downloaded" onClose={() => setFile(null)} run={async (v) => { const f = await fetchBytes(`/api/data-exports/${r.id}/files/${encodeURIComponent(file)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: v.password }) }); saveBytes(f.data, f.type, f.name); }}>
          <Form.Item name="password" label="Password to open the file" extra="We do not keep it. Tell the recipient the password by phone, not in the same email as the file." rules={[{ required: true, min: 12, message: 'Use at least 12 characters.' }]}><Input.Password autoComplete="new-password" maxLength={128} /></Form.Item>
          <Form.Item name="again" label="Password again" dependencies={['password']} rules={[{ required: true, message: 'Password again is required.' }, ({ getFieldValue }) => ({ validator: (_, x) => (!x || x === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error('The passwords are different.'))) })]}><Input.Password autoComplete="new-password" maxLength={128} /></Form.Item>
        </Ask>
      )}
    </Modal>
  );
}
