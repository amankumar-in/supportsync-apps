// Who may read a colleague's own mailbox, why and until when (COMM-276). Nobody by default; a second person decides, and each opening is in the audit trail.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Modal } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { UserInput } from '../../../platform/FieldInput';
import { Nothing, Notice, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../data';

interface Entry { id: string; owner_name: string; user_name: string; reason: string; days: number; asked_at: string; decided_at: string | null; decided_by_name: string | null; approved: boolean | null; ends_at: string | null; open: boolean; mine_to_decide: boolean }
interface Values { owner_id: string; reason: string; days: number }

export function PrivateInboxes() {
  const { message, modal } = App.useApp(); const [form] = Form.useForm<Values>(); const [asking, setAsking] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['messaging', 'private-access'], queryFn: () => act<{ may_ask: boolean; may_decide: boolean; entries: Entry[] }>('list_private_inbox_access', {}) });
  const run = async (what: () => Promise<unknown>, done: string) => { try { await what(); void message.success(done); await list.refetch(); } catch (e) { void message.error(errorText(e)); } };
  const ask = async (v: Values) => { setBusy(true); setProblem(null); try { await act('ask_private_inbox_access', { ...v }); setAsking(false); form.resetFields(); void message.success('Request sent'); await list.refetch(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const decide = (e: Entry, approve: boolean) => modal.confirm({
    title: approve ? `Let ${e.user_name} read the private inbox of ${e.owner_name}?` : 'Refuse this request?', okText: approve ? 'Approve' : 'Refuse', onOk: () => run(() => act('decide_private_inbox_access', { id: e.id, approve }), approve ? 'Approved' : 'Refused'),
    content: approve ? `For ${e.days} ${e.days === 1 ? 'day' : 'days'}, to read only. ${e.owner_name} is told, and every opening is in the audit log.` : undefined,
  });
  if (list.error) return <Nothing title="Private inboxes could not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>} />;
  if (!list.data || (!list.data.may_ask && !list.data.may_decide && !list.data.entries.length)) return null;
  return (
    <Section title="Access to private inboxes" extra={list.data.may_ask && <Button onClick={() => { setProblem(null); setAsking(true); }}>Request access</Button>}>
      <p className="msg-quiet">Email to a person’s own address is private to them until it is linked to a member or moved to a team inbox.</p>
      <DataTable<Entry> className="pg-rows" opens={null} rowKey="id" pagination={false} dataSource={list.data.entries} cards={['Who asked', 'Reason', 'Status']} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No requests' }} columns={[
        { title: 'Inbox of', dataIndex: 'owner_name', render: (v: string) => <strong>{v}</strong> }, { title: 'Who asked', dataIndex: 'user_name' }, { title: 'Reason', dataIndex: 'reason' }, { title: 'Requested', dataIndex: 'asked_at', render: (v: string) => formatDateTime(v) },
        { title: 'Status', render: (_, e) => (e.open ? <Status tone="warn">Open until {formatDateTime(e.ends_at!)}</Status> : !e.decided_at ? <Status tone="info">Waiting for a decision</Status> : <Status tone="none">{e.approved ? 'Ended' : 'Refused'}</Status>) },
        { title: 'Decided by', dataIndex: 'decided_by_name', render: (v: string | null) => v ?? '' },
        { title: '', key: 'do', render: (_, e) => (e.mine_to_decide ? <span className="msg-inline"><Button data-saves size="small" onClick={() => decide(e, true)}>Approve</Button><Button size="small" type="text" onClick={() => decide(e, false)}>Refuse</Button></span>
          : e.open ? <Button size="small" type="text" onClick={() => void run(() => act('end_private_inbox_access', { id: e.id }), 'Access ended')}>End access</Button> : null) },
      ]} />
      <Modal open={asking} title="Request access to a private inbox" okText="Send request" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsking(false)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ days: 1 }} onFinish={(v) => void ask(v)}>
          <Form.Item name="owner_id" label="Whose inbox" rules={[{ required: true, message: 'Whose inbox is required.' }]}><UserInput /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }, { min: 10, message: 'Write the reason in a sentence.' }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
          <Form.Item name="days" label="For how long" rules={[{ required: true, message: 'For how long is required.' }]}><InputNumber min={1} max={30} precision={0} suffix="days" className="msg-form-select" /></Form.Item>
        </Form>
      </Modal>
    </Section>
  );
}
