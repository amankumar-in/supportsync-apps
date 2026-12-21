// Dialogs opened from the inbox: snooze, merge, link, make a task, and the shortcut list.
import { useQuery } from '@tanstack/react-query';
import { App, Alert, Button, DatePicker, Form, Input, List, Modal, Select, Space, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { errorText, shortWhen, type Thread } from './data';

const snoozeChoices = (): Array<{ label: string; at: Dayjs }> => {
  const now = dayjs();
  const nextMonday = now.day() === 0 ? now.add(1, 'day') : now.add(8 - now.day(), 'day');
  return [
    { label: 'In 1 hour', at: now.add(1, 'hour') }, { label: 'In 3 hours', at: now.add(3, 'hour') },
    { label: 'Tomorrow, 8:00 AM', at: now.add(1, 'day').hour(8).minute(0).second(0) }, { label: 'In 2 days, 8:00 AM', at: now.add(2, 'day').hour(8).minute(0).second(0) },
    { label: 'Next Monday, 8:00 AM', at: nextMonday.hour(8).minute(0).second(0) },
  ];
};

export function SnoozeDialog({ open, onClose, onPick, title = 'Snooze until' }: { open: boolean; onClose: () => void; onPick: (iso: string) => void | Promise<void>; title?: string }) {
  const [custom, setCustom] = useState<Dayjs | null>(null);
  return (
    <Modal title={title} open={open} onCancel={onClose} footer={null} destroyOnHidden width={380}>
      <List size="small" dataSource={snoozeChoices()} renderItem={(c) => (
        <List.Item className="msg-snooze-item"><Button type="text" block className="msg-snooze-button" onClick={() => { void onPick(c.at.toISOString()); onClose(); }}><span>{c.label}</span><span className="msg-quiet">{c.at.format('ddd h:mm A')}</span></Button></List.Item>
      )} />
      <Space.Compact className="ss-full ss-gap-top">
        <DatePicker showTime={{ format: 'h:mm A', minuteStep: 15 }} format="MMM D, YYYY h:mm A" value={custom} onChange={setCustom} className="ss-full" placeholder="Pick a date and time" disabledDate={(d) => d.isBefore(dayjs(), 'day')} aria-label="Pick a date and time" />
        <Button type="primary" disabled={!custom || custom.isBefore(dayjs())} onClick={() => { if (custom) { void onPick(custom.toISOString()); onClose(); } }}>Snooze</Button>
      </Space.Compact>
    </Modal>
  );
}

export function MergeDialog({ open, onClose, target, onDone }: { open: boolean; onClose: () => void; target: Thread; onDone: () => void }) {
  const { message } = App.useApp();
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['messaging', 'merge-search', term, target.member_id], enabled: open, queryFn: () => api<{ threads: Thread[] }>('/api/messaging/threads/query', { json: { q: term, pageSize: 20, ...(term ? {} : target.member_id ? { memberId: target.member_id } : {}) } }) });
  useEffect(() => { if (open) { setPicked([]); setTerm(''); } }, [open]);
  const merge = async () => {
    setBusy(true);
    try { await api(`/api/messaging/threads/${target.id}/merge`, { json: { sourceIds: picked } }); message.success('Conversations merged'); onDone(); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const rows = (data?.threads ?? []).filter((t) => t.id !== target.id);
  return (
    <Modal title="Merge another conversation into this one" open={open} onCancel={onClose} okText={`Merge ${picked.length || ''}`.trim()} okButtonProps={{ disabled: !picked.length }} confirmLoading={busy} onOk={() => void merge()} destroyOnHidden>
      <Alert type="info" showIcon className="ss-gap-bottom" title="Every message from the conversations you pick moves here. They close and point to this one. This cannot be undone." />
      <Input.Search placeholder="Search conversations" allowClear onSearch={setTerm} aria-label="Search conversations" className="ss-gap-bottom" />
      <List size="small" loading={isLoading} dataSource={rows} locale={{ emptyText: 'No other conversations found' }} className="msg-pick-list" renderItem={(t) => (
        <List.Item className="msg-pick-item" onClick={() => setPicked((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id]))}>
          <input type="checkbox" checked={picked.includes(t.id)} readOnly aria-label={`Merge ${t.subject}`} />
          <span className="msg-pick-main"><Typography.Text strong ellipsis>{t.subject}</Typography.Text><Typography.Text type="secondary" ellipsis>{t.person_name ?? t.external_address ?? 'Nobody yet'} · {shortWhen(t.last_message_at ?? t.created_at)}</Typography.Text></span>
        </List.Item>
      )} />
    </Modal>
  );
}

const LINKABLE = ['member', 'lead', 'organization', 'contact', 'referral', 'claim', 'episode', 'authorization', 'opportunity'];

export function LinkDialog({ open, onClose, threadId, onDone }: { open: boolean; onClose: () => void; threadId: string; onDone: () => void }) {
  const { message } = App.useApp();
  const { meta, can } = useMeta();
  const [object, setObject] = useState('member');
  const [recordId, setRecordId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const types = LINKABLE.map((key) => meta.objects.find((o) => o.key === key)).filter((o): o is NonNullable<typeof o> => Boolean(o && can(`${o.key}.view`)));
  useEffect(() => { if (open) setRecordId(undefined); }, [open, object]);
  const save = async () => {
    setBusy(true);
    try { await api(`/api/messaging/threads/${threadId}/links`, { json: { object, id: recordId } }); message.success('Linked'); onDone(); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Link to a record" open={open} onCancel={onClose} okText="Link" okButtonProps={{ disabled: !recordId }} confirmLoading={busy} onOk={() => void save()} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item label="Kind of record"><Select value={object} onChange={setObject} options={types.map((o) => ({ value: o.key, label: o.label }))} /></Form.Item>
        <Form.Item label="Record" extra="The conversation shows on that record’s Messages tab."><LookupInput key={object} object={object} value={recordId} onChange={(v) => setRecordId(v ?? undefined)} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function TaskDialog({ open, onClose, thread, messageId, onDone }: { open: boolean; onClose: () => void; thread: Thread; messageId?: string | null; onDone: () => void }) {
  const { message } = App.useApp();
  const { meta } = useMeta();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue({ subject: `Follow up: ${thread.subject}`.slice(0, 200), assigneeId: meta.user.id, priority: thread.priority ?? 'normal', dueDate: dayjs().add(1, 'day').format('YYYY-MM-DD') }); } }, [open, thread, form, meta.user.id]);
  const save = async (v: Record<string, unknown>) => {
    setBusy(true);
    try { await api(`/api/messaging/threads/${thread.id}/task`, { json: { ...v, messageId: messageId ?? null } }); message.success('Task created'); onDone(); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={messageId ? 'Make a task from this message' : 'Make a task from this conversation'} open={open} onCancel={onClose} okText="Create task" confirmLoading={busy} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)}>
        <Form.Item name="subject" label="Task" rules={[{ required: true, message: 'Say what needs doing.' }]}><Input maxLength={200} /></Form.Item>
        <Space size="middle" wrap className="msg-form-row">
          <Form.Item name="assigneeId" label="Assigned to"><UserInput /></Form.Item>
          <Form.Item name="dueDate" label="Due"><DateInput /></Form.Item>
          <Form.Item name="priority" label="Priority"><PicklistInput picklist="priority" /></Form.Item>
        </Space>
        <Typography.Text type="secondary">The task links back to this conversation{thread.member_id ? ' and to the member' : ''}.</Typography.Text>
      </Form>
    </Modal>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['j / k', 'Next / previous conversation'], ['Enter or o', 'Open the conversation'], ['u', 'Back to the list'], ['r', 'Reply'], ['n', 'Write an internal note'], ['a', 'Assign'], ['e', 'Close the conversation'],
  ['s', 'Snooze'], ['x', 'Select the conversation'], ['c', 'New conversation'], ['/', 'Search'], ['Shift + U', 'Mark as unread'], ['Ctrl or ⌘ + Enter', 'Send'], ['?', 'Show this list'],
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" open={open} onCancel={onClose} footer={null} width={460}>
      <dl className="msg-shortcuts">{SHORTCUTS.map(([keys, what]) => (<div key={keys} className="msg-shortcut-row"><dt><kbd className="ss-kbd">{keys}</kbd></dt><dd>{what}</dd></div>))}</dl>
      <Typography.Text type="secondary">Shortcuts are off while you are typing.</Typography.Text>
    </Modal>
  );
}
