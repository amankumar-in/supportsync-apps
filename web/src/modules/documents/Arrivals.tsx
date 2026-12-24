// Admin, Documents: the scanners and fax services that hand files in, and the files that the virus check stopped.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { API_URL } from '../../config';
import { formatDate, formatDateTime } from '../../lib/format';
import { UserInput } from '../../platform/FieldInput';
import { DataTable } from '../../platform/DataTable';
import { Nothing, Section, Status } from '../../ui/Page';
import { act, errorText, formatBytes, saveBytes } from './api';
import { scannerScript } from './scanner-script';

const SOURCES = [{ value: 'scan', label: 'Scans' }, { value: 'fax', label: 'Faxes' }, { value: 'email', label: 'Email attachments' }];
interface Key { id: string; name: string; source: string; created_at: string; last_used_at: string | null; files: number; revoked_at: string | null; by_name: string | null }
const address = () => `${API_URL || window.location.origin}/api/public/scans`;

export function Scanners() {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['documents', 'intake-keys'], queryFn: () => act<{ keys: Key[] }>('list_intake_keys') });
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [form] = Form.useForm<{ name: string; source: string }>();
  const reload = () => client.invalidateQueries({ queryKey: ['documents', 'intake-keys'] });
  const connect = async (v: { name: string; source: string }) => {
    setBusy(true); setProblem(null);
    try { setMade((await act<{ key: string }>('make_intake_key', v)).key); setAdding(false); form.resetFields(); await reload(); }
    catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const off = (k: Key) => modal.confirm({ title: `Disconnect ${k.name}?`, content: 'Its key stops working at once. Files that arrived stay.', okText: 'Disconnect', okButtonProps: { danger: true }, onOk: () => act('revoke_intake_key', { id: k.id }).then(reload, (e: unknown) => void message.error(errorText(e))) });
  if (q.isLoading) return <Skeleton active />;
  if (q.error || !q.data) return <Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const program = () => saveBytes(new TextEncoder().encode(scannerScript(address())).buffer as ArrayBuffer, 'text/plain', 'send-scans.ps1');
  return (
    <Section title="Scanners and fax services" extra={<Button onClick={() => { setProblem(null); setAdding(true); }}>Connect</Button>}>
      {!q.data.keys.length ? <Nothing title="No scanners or fax services" /> : (
        <DataTable<Key> opens={null} rowKey="id" dataSource={q.data.keys} pagination={false} cards={['Last used']} columns={[
          { title: 'Name', render: (_, k) => <b>{k.name}</b> },
          { title: 'Hands in', render: (_, k) => SOURCES.find((s) => s.value === k.source)?.label },
          { title: 'Files', align: 'right', dataIndex: 'files' },
          { title: 'Last used', render: (_, k) => (k.last_used_at ? formatDateTime(k.last_used_at) : 'Never') },
          { title: 'Connected by', dataIndex: 'by_name' },
          { title: '', align: 'right', render: (_, k) => (k.revoked_at ? <Status tone="none">Disconnected {formatDate(k.revoked_at)}</Status> : <Button size="small" onClick={() => off(k)}>Disconnect</Button>) },
        ]} />
      )}
      <p className="dx-quiet ss-gap-top">For a scanner that saves to a folder, run the Windows program on the computer that can open the folder.</p>
      <Button onClick={program}>Download the Windows program</Button>
      <Modal open={adding} title="Connect a scanner or fax service" okText="Connect" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAdding(false)} destroyOnHidden>
        {problem && <p className="dx-problem" role="alert">{problem}</p>}
        <Form form={form} layout="vertical" initialValues={{ source: 'scan' }} onFinish={(v) => void connect(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} placeholder="Front desk scanner" /></Form.Item>
          <Form.Item name="source" label="Hands in"><Select options={SOURCES} /></Form.Item>
        </Form>
      </Modal>
      <Modal open={Boolean(made)} title="Key" onCancel={() => setMade(null)} footer={[<Button key="x" onClick={() => setMade(null)}>Close</Button>, <Button key="c" type="primary" onClick={() => void navigator.clipboard.writeText(made!).then(() => message.success('Key copied'))}>Copy key</Button>]}>
        <p>Copy the key now. It is not shown again.</p>
        <Input readOnly value={made ?? ''} aria-label="Key" onFocus={(e) => e.target.select()} />
        <p className="dx-quiet">The Windows program asks for it when it starts. A fax service sends files to {address()} with this key as a bearer token.</p>
      </Modal>
    </Section>
  );
}

interface Stopped { scanner: { connected: boolean; name: string }; waiting: number; files: Array<{ id: string; name: string | null; size: number; found: string | null; unchecked: boolean; at: string; sent_by: string | null; removed_at: string | null }> }
export function StoppedFiles() {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['documents', 'stopped'], queryFn: () => act<Stopped>('list_stopped_files') });
  if (q.isLoading) return <Skeleton active />;
  if (q.error || !q.data) return <Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const d = q.data;
  const remove = (id: string) => modal.confirm({ title: 'Delete this file?', content: 'Its contents are deleted for good. The entry stays on this list.', okText: 'Delete file', okButtonProps: { danger: true }, onOk: () => act('delete_stopped_file', { id }).then(() => client.invalidateQueries({ queryKey: ['documents', 'stopped'] }), (e: unknown) => void message.error(errorText(e))) });
  return (
    <>
      <p>{d.scanner.connected ? `Every file is checked by ${d.scanner.name} before it is saved.` : 'No virus scanner is connected. Files are not checked.'}{d.waiting > 0 && ` ${d.waiting.toLocaleString('en-US')} on file ${d.waiting === 1 ? 'is' : 'are'} not checked yet.`}</p>
      {!d.files.length ? <Nothing title="No stopped files" /> : (
        <DataTable opens={null} rowKey="id" dataSource={d.files} cards={['Result', 'Date and time']} columns={[
          { title: 'File', render: (_, f) => <b>{f.name ?? 'File without a name'}</b> },
          { title: 'Result', render: (_, f) => f.found ?? 'Not checked: the virus check did not work' },
          { title: 'Sent by', render: (_, f) => f.sent_by ?? 'Outside the agency' },
          { title: 'Date and time', render: (_, f) => formatDateTime(f.at) },
          { title: 'Size', align: 'right', render: (_, f) => formatBytes(f.size) },
          { title: '', align: 'right', render: (_, f) => (f.unchecked ? <Status tone="none">Not saved</Status> : f.removed_at ? <Status tone="none">Deleted</Status> : <Button size="small" danger onClick={() => remove(f.id)}>Delete</Button>) },
        ]} />
      )}
    </>
  );
}

/** One person takes over another's folders: everything the first was given by name. */
export function CopyAccess() {
  const { message } = App.useApp();
  const [form] = Form.useForm<{ from: string; to: string }>();
  const [busy, setBusy] = useState(false);
  const copy = async (v: { from: string; to: string }) => {
    setBusy(true);
    try {
      const { folders } = await act<{ folders: number | unknown[] }>('copy_folder_access', { from_user_id: v.from, to_user_id: v.to });
      const n = Array.isArray(folders) ? folders.length : folders;
      void message.success(n ? `Access copied for ${n} ${n === 1 ? 'folder' : 'folders'}` : 'Nothing to copy: no folder was shared with this person by name');
      form.resetFields();
    } catch (error) { void message.error(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Section title="Copy folder access">
      <Form form={form} layout="inline" className="dx-admin-row" onFinish={(v) => void copy(v)}>
        <Form.Item name="from" label="From" rules={[{ required: true, message: 'From is required.' }]}><UserInput placeholder="Name" /></Form.Item>
        <Form.Item name="to" label="To" rules={[{ required: true, message: 'To is required.' }]}><UserInput placeholder="Name" /></Form.Item>
        <Button htmlType="submit" loading={busy}>Copy access</Button>
      </Form>
    </Section>
  );
}
