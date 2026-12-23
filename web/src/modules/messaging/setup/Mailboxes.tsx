// The mailboxes of the agency, one list for intake, team inboxes and people (Front's channels). Nothing is connected to a mail provider yet, and
// the page says so; an email saved as a file goes the way the mailbox's own mail will.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Upload } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Nothing, Notice, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText, useBootstrap } from '../data';

interface Mailbox { id: string; provider: string; address: string; purpose: 'intake' | 'team' | 'personal'; queue_name: string | null; user_name: string | null }
const PROVIDERS = [{ value: 'google', label: 'Google Workspace' }, { value: 'microsoft', label: 'Microsoft 365' }, { value: 'imap', label: 'Other (IMAP)' }, { value: 'fax', label: 'Fax line' }, { value: 'phone', label: 'Phone line (voicemail)' }];
const isNumber = (p: string | undefined) => p === 'fax' || p === 'phone';
const base64 = (file: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(file); });

export function Mailboxes() {
  const { can } = useMeta(); const { data: boot } = useBootstrap(); const { message, modal } = App.useApp();
  const list = useQuery({ queryKey: ['messaging', 'mailboxes'], queryFn: () => act('list_mailboxes', {}) as Promise<{ mailboxes: Mailbox[] }> });
  const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm<{ provider: string; address: string; purpose: Mailbox['purpose']; queue_id?: string }>();
  const purpose = Form.useWatch('purpose', form); const provider = Form.useWatch('provider', form);
  const [received, setReceived] = useState<{ box: Mailbox; file: File } | null>(null); const [from, setFrom] = useState('');
  const purposes = [...(can('setup.customize') && can('intake.mailbox') ? [{ value: 'intake' as const, label: 'Referrals (intake)' }] : []), ...(can('setup.customize') ? [{ value: 'team' as const, label: 'A team inbox' }] : []), { value: 'personal' as const, label: 'My own mail' }];
  const used = (b: Mailbox) => (b.purpose === 'intake' ? 'Referrals (intake)' : b.purpose === 'team' ? b.queue_name ?? 'Deleted inbox' : b.user_name ?? 'A person');
  const run = async (what: () => Promise<unknown>, done: string) => { try { await what(); void message.success(done); await list.refetch(); } catch (e) { void message.error(errorText(e)); } };
  const add = async () => {
    const v = await form.validateFields(); setBusy(true); setProblem(null);
    try { await act('add_mailbox', v); form.resetFields(); setAdding(false); await list.refetch(); } catch (e) { setProblem(errorText(e, 'The mailbox could not be added.')); } finally { setBusy(false); }
  };
  if (list.error) return <Nothing title="The mailboxes could not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>} />;
  return (
    <Section title="Mailboxes and lines" extra={<Button onClick={() => { setProblem(null); setAdding(true); }}>Add mailbox or line</Button>}>
      <Notice of={[{ tone: 'info', title: 'No mailbox or line is connected yet', why: 'Nothing arrives by itself. Add a saved email, a fax PDF or a voicemail recording here.' }]} />
      <DataTable<Mailbox> opens={null} rowKey="id" pagination={false} loading={list.isPending} dataSource={list.data?.mailboxes ?? []} cards={['Used for', 'Status']} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No mailboxes' }} columns={[
        { title: 'Address', dataIndex: 'address', render: (v: string) => <strong>{v}</strong> },
        { title: 'Used for', render: (_, b) => used(b) },
        { title: 'Provider', dataIndex: 'provider', render: (v: string) => PROVIDERS.find((p) => p.value === v)?.label ?? v },
        { title: 'Status', render: () => <Status tone="warn">Not connected</Status> },
        { title: '', key: 'more', width: 48, render: (_, b) => (
          <Dropdown trigger={['click']} menu={{ items: [
            isNumber(b.provider)
              ? { key: 'file', label: <Upload accept={b.provider === 'fax' ? '.pdf,application/pdf' : 'audio/*'} showUploadList={false} beforeUpload={(file) => { setFrom(''); setReceived({ box: b, file }); return false; }}>{b.provider === 'fax' ? 'Add a received fax' : 'Add a voicemail'}</Upload> }
              : { key: 'email', label: <Upload accept=".eml,message/rfc822" showUploadList={false} beforeUpload={(file) => { void file.text().then((email) => run(() => act('add_mailbox_email', { id: b.id, email }), 'Email added')); return false; }}>Add an email file</Upload> },
            { key: 'remove', label: 'Remove', danger: true, onClick: () => modal.confirm({ title: `Remove ${b.address}?`, content: 'What already came in stays.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => act('remove_mailbox', { id: b.id }), 'Mailbox removed') }) },
          ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${b.address}`} /></Dropdown>
        ) },
      ]} />
      <Modal open={received !== null} title={received?.box.provider === 'fax' ? 'Add a received fax' : 'Add a voicemail'} okText="Add" okButtonProps={{ disabled: from.trim().length < 3 }} onCancel={() => setReceived(null)}
        onOk={async () => { const r = received!; setReceived(null); await run(async () => act('add_received_file', { id: r.box.id, from: from.trim(), file_name: r.file.name, data: await base64(r.file) }), 'Added to the team inbox'); }}>
        <Form layout="vertical"><Form.Item label="From (number or name)" required><Input value={from} onChange={(e) => setFrom(e.target.value)} maxLength={120} /></Form.Item></Form>
      </Modal>
      <Modal open={adding} title="Add mailbox or line" okText="Add" confirmLoading={busy} onOk={() => void add()} onCancel={() => setAdding(false)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ provider: 'google', purpose: purposes[0]!.value }}>
          <Form.Item name="provider" label="Provider" rules={[{ required: true, message: 'Provider is required.' }]}><Choose options={PROVIDERS} /></Form.Item>
          <Form.Item name="address" label={isNumber(provider) ? 'Number' : 'Email address'} rules={[{ required: true, message: isNumber(provider) ? 'Number is required.' : 'Email address is required.' }, ...(isNumber(provider) ? [] : [{ type: 'email' as const, message: 'Enter an email address.' }])]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="purpose" label="Used for" rules={[{ required: true, message: 'Choose what it is for.' }]}><Choose options={purposes} /></Form.Item>
          {purpose === 'team' && <Form.Item name="queue_id" label="Team inbox" rules={[{ required: true, message: 'Team inbox is required.' }]}><Choose options={(boot?.queues ?? []).filter((q) => q.active !== false).map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>}
        </Form>
      </Modal>
    </Section>
  );
}
