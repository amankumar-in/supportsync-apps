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
const PROVIDERS = [{ value: 'google', label: 'Google Workspace' }, { value: 'microsoft', label: 'Microsoft 365' }, { value: 'imap', label: 'Other (IMAP)' }];

export function Mailboxes() {
  const { can } = useMeta(); const { data: boot } = useBootstrap(); const { message, modal } = App.useApp();
  const list = useQuery({ queryKey: ['messaging', 'mailboxes'], queryFn: () => act('list_mailboxes', {}) as Promise<{ mailboxes: Mailbox[] }> });
  const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm<{ provider: string; address: string; purpose: Mailbox['purpose']; queue_id?: string }>();
  const purpose = Form.useWatch('purpose', form);
  const purposes = [...(can('setup.customize') && can('intake.mailbox') ? [{ value: 'intake' as const, label: 'Referrals (intake)' }] : []), ...(can('setup.customize') ? [{ value: 'team' as const, label: 'A team inbox' }] : []), { value: 'personal' as const, label: 'My own mail' }];
  const used = (b: Mailbox) => (b.purpose === 'intake' ? 'Referrals (intake)' : b.purpose === 'team' ? b.queue_name ?? 'Deleted inbox' : b.user_name ?? 'A person');
  const run = async (what: () => Promise<unknown>, done: string) => { try { await what(); void message.success(done); await list.refetch(); } catch (e) { void message.error(errorText(e)); } };
  const add = async () => {
    const v = await form.validateFields(); setBusy(true); setProblem(null);
    try { await act('add_mailbox', v); form.resetFields(); setAdding(false); await list.refetch(); } catch (e) { setProblem(errorText(e, 'The mailbox could not be added.')); } finally { setBusy(false); }
  };
  if (list.error) return <Nothing title="The mailboxes could not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>} />;
  return (
    <Section title="Mailboxes" extra={<Button onClick={() => { setProblem(null); setAdding(true); }}>Add mailbox</Button>}>
      <Notice of={[{ tone: 'info', title: 'No mailbox is connected yet', why: 'Mail does not arrive by itself. Save an email as an .eml file and add it here.' }]} />
      <DataTable<Mailbox> opens={null} rowKey="id" pagination={false} loading={list.isPending} dataSource={list.data?.mailboxes ?? []} cards={['Used for', 'Status']} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No mailboxes' }} columns={[
        { title: 'Address', dataIndex: 'address', render: (v: string) => <strong>{v}</strong> },
        { title: 'Used for', render: (_, b) => used(b) },
        { title: 'Provider', dataIndex: 'provider', render: (v: string) => PROVIDERS.find((p) => p.value === v)?.label ?? v },
        { title: 'Status', render: () => <Status tone="warn">Not connected</Status> },
        { title: '', key: 'more', width: 48, render: (_, b) => (
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'email', label: <Upload accept=".eml,message/rfc822" showUploadList={false} beforeUpload={(file) => { void file.text().then((email) => run(() => act('add_mailbox_email', { id: b.id, email }), 'Email added')); return false; }}>Add an email file</Upload> },
            { key: 'remove', label: 'Remove', danger: true, onClick: () => modal.confirm({ title: `Remove ${b.address}?`, content: 'What already came in stays.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => act('remove_mailbox', { id: b.id }), 'Mailbox removed') }) },
          ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${b.address}`} /></Dropdown>
        ) },
      ]} />
      <Modal open={adding} title="Add mailbox" okText="Add mailbox" confirmLoading={busy} onOk={() => void add()} onCancel={() => setAdding(false)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ provider: 'google', purpose: purposes[0]!.value }}>
          <Form.Item name="address" label="Email address" rules={[{ required: true, message: 'Email address is required.' }, { type: 'email', message: 'Enter an email address.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="provider" label="Provider" rules={[{ required: true, message: 'Provider is required.' }]}><Choose options={PROVIDERS} /></Form.Item>
          <Form.Item name="purpose" label="Used for" rules={[{ required: true, message: 'Choose what it is for.' }]}><Choose options={purposes} /></Form.Item>
          {purpose === 'team' && <Form.Item name="queue_id" label="Team inbox" rules={[{ required: true, message: 'Team inbox is required.' }]}><Choose options={(boot?.queues ?? []).filter((q) => q.active !== false).map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>}
        </Form>
      </Modal>
    </Section>
  );
}
