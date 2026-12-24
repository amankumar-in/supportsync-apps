// Dialogs opened from the inbox: snooze, merge, link, make a task, and the shortcut list.
import { RecordSelect } from '../calendar/shared';
import { useQuery } from '@tanstack/react-query';
import { App, Alert, Button, Form, Input, List, Modal, Select, Space, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { agencyDay, zoned } from '../../lib/format';
import { errorText, shortWhen, type Thread } from './data';
import { StartFormModal } from '../clinical/forms/StartForm';
import { StartSigningButton } from '../documents/sign/StartSigning';

const snoozeChoices = (): Array<{ label: string; at: Dayjs }> => {
  const now = zoned();
  const nextMonday = now.day() === 0 ? now.add(1, 'day') : now.add(8 - now.day(), 'day');
  return [
    { label: 'In 1 hour', at: now.add(1, 'hour') }, { label: 'In 3 hours', at: now.add(3, 'hour') },
    { label: 'Tomorrow, 8:00 AM', at: now.add(1, 'day').hour(8).minute(0).second(0) }, { label: 'In 2 days, 8:00 AM', at: now.add(2, 'day').hour(8).minute(0).second(0) },
    { label: 'Next Monday, 8:00 AM', at: nextMonday.hour(8).minute(0).second(0) },
  ];
};

export function SnoozeDialog({ open, onClose, onPick, title = 'Snooze until', ok = 'Snooze' }: { ok?: string; open: boolean; onClose: () => void; onPick: (iso: string) => void | Promise<void>; title?: string }) {
  const [custom, setCustom] = useState<string | null>(null);
  return (
    <Modal title={title} open={open} onCancel={onClose} footer={null} destroyOnHidden width={380}>
      <List size="small" dataSource={snoozeChoices()} renderItem={(c) => (
        <List.Item className="msg-snooze-item"><Button type="text" block className="msg-snooze-button" onClick={() => { void onPick(c.at.toISOString()); onClose(); }}><span>{c.label}</span><span className="msg-quiet">{c.at.format('ddd h:mm A')}</span></Button></List.Item>
      )} />
      <Space.Compact className="ss-full ss-gap-top">
        <DateInput showTime value={custom ?? undefined} onChange={setCustom} className="ss-full" placeholder="Date and time" disabledDate={(d) => d.isBefore(dayjs(), 'day')} aria-label="Date and time" />
        <Button type="primary" disabled={!custom || dayjs(custom).isBefore(dayjs())} onClick={() => { if (custom) { void onPick(custom); onClose(); } }}>{ok}</Button>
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
    <Modal title="Merge conversations" open={open} onCancel={onClose} okText={`Merge ${picked.length || ''}`.trim()} okButtonProps={{ disabled: !picked.length }} confirmLoading={busy} onOk={() => void merge()} destroyOnHidden>
      <Alert type="info" showIcon className="ss-gap-bottom" title="The selected conversations close and their messages move here. This can’t be undone." />
      <Input.Search placeholder="Search conversations" allowClear onSearch={setTerm} aria-label="Search conversations" className="ss-gap-bottom" />
      <List size="small" loading={isLoading} dataSource={rows} locale={{ emptyText: 'No conversations' }} className="msg-pick-list" renderItem={(t) => (
        <List.Item className="msg-pick-item" onClick={() => setPicked((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id]))}>
          <input type="checkbox" checked={picked.includes(t.id)} readOnly aria-label={`Merge ${t.subject}`} />
          <span className="msg-pick-main"><Typography.Text strong ellipsis>{t.subject}</Typography.Text><Typography.Text type="secondary" ellipsis>{t.person_name ?? t.external_address ?? 'No contact'} · {shortWhen(t.last_message_at ?? t.created_at)}</Typography.Text></span>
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
        <Form.Item label="Record type" required><Select value={object} onChange={setObject} options={types.map((o) => ({ value: o.key, label: o.label }))} /></Form.Item>
        <Form.Item label="Record" required><LookupInput key={object} object={object} value={recordId} onChange={(v) => setRecordId(v ?? undefined)} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function TaskDialog({ open, onClose, thread, messageId, call, onDone }: { open: boolean; onClose: () => void; thread: Thread; messageId?: string | null; call?: boolean; onDone: () => void }) {
  const { message } = App.useApp();
  const { meta } = useMeta();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue({ subject: `${call ? 'Call about' : 'Follow up'}: ${thread.subject}`.slice(0, 200), type: call ? 'call' : 'follow_up', assigneeId: meta.user.id, priority: thread.priority ?? 'normal', dueDate: agencyDay().add(1, 'day').format('YYYY-MM-DD') }); } }, [open, thread, form, meta.user.id, call]);
  const save = async (v: Record<string, unknown>) => {
    setBusy(true);
    try { await api(`/api/messaging/threads/${thread.id}/task`, { json: { ...v, messageId: messageId ?? null } }); message.success('Task created'); onDone(); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={call ? 'Create call task' : messageId ? 'Create task from message' : 'Create task from conversation'} open={open} onCancel={onClose} okText="Create task" confirmLoading={busy} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)}>
        <Form.Item name="subject" label="Task" rules={[{ required: true, message: 'Task is required.' }]}><Input maxLength={200} /></Form.Item>
        <div className="msg-pair">
          <Form.Item name="type" label="Category" rules={[{ required: true }]}><PicklistInput picklist="task_type" /></Form.Item>
          <Form.Item name="assigneeId" label="Assigned to"><UserInput /></Form.Item>
          <Form.Item name="dueDate" label="Due"><DateInput /></Form.Item>
          <Form.Item name="priority" label="Priority"><PicklistInput picklist="priority" /></Form.Item>
        </div>
      </Form>
    </Modal>
  );
}

const ASKS = [{ value: 'upload', label: 'Send us a document' }, { value: 'answer', label: 'Answer a question' }, { value: 'confirm', label: 'Confirm something' }, { value: 'review', label: 'Read something' }];

/** Something the member does on the member website, asked from the conversation where it came up. */
export function MemberTodoDialog({ open, onClose, threadId, member, onDone }: { open: boolean; onClose: () => void; threadId: string; member?: { id: string; name: string } | null; onDone: () => void }) {
  // A form and a signature are made by their own screens, which open from here with the member filled in.
  const { can } = useMeta(); const [next, setNext] = useState<'form' | 'sign' | null>(null);
  const asks = [...ASKS, ...(member && can('forms.assign') ? [{ value: 'form', label: 'Fill in a form' }] : []), ...(member && can('signature_request.create') ? [{ value: 'sign', label: 'Sign a document' }] : [])];
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const kind = Form.useWatch('kind', form);
  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue({ kind: 'upload' }); } }, [open, form]);
  const own = kind === 'form' || kind === 'sign';
  const save = async (v: Record<string, unknown>) => {
    if (v.kind === 'form' || v.kind === 'sign') { setNext(v.kind); onClose(); return; }
    setBusy(true);
    try { await api(`/api/messaging/threads/${threadId}/member-todo`, { json: v }); message.success('Added to the member’s to-dos'); onDone(); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <>
    <Modal title="Ask the member to do something" open={open} onCancel={onClose} okText={kind === 'form' ? 'Choose the form' : kind === 'sign' ? 'Choose the document' : 'Add to their to-dos'} confirmLoading={busy} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)}>
        <Form.Item name="kind" label="Action" rules={[{ required: true }]}><Select options={asks} /></Form.Item>
        {kind === 'form' && <p>Choose the form, then press “Send to member” on it.</p>}
        {!own && <><Form.Item name="title" label="Title the member sees" rules={[{ required: true, message: 'Title the member sees is required.' }]}><Input maxLength={160} /></Form.Item>
        {kind === 'answer' || kind === 'confirm' ? <Form.Item name="question" label="Question" rules={[{ required: true, message: 'Question is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item> : null}
        {kind === 'review' ? <Form.Item name="detail" label="Document to read" rules={[{ required: true, message: 'What they read is required.' }]}><Input.TextArea maxLength={2000} autoSize={{ minRows: 3 }} /></Form.Item> : null}
        <Form.Item name="due_on" label="Due"><DateInput /></Form.Item></>}
      </Form>
    </Modal>
    {member && next === 'form' && <StartFormModal open memberId={member.id} memberName={member.name} onClose={() => setNext(null)} />}
    {member && <StartSigningButton memberId={member.id} shown={{ open: next === 'sign', onClose: () => setNext(null) }} />}
    </>
  );
}

/** Staff talking among themselves, about a member or not. Nothing in it reaches anyone outside. */
export function DiscussDialog({ open, onClose, member, onDone }: { open: boolean; onClose: () => void; member?: { id: string; name: string } | null; onDone: (threadId: string) => void }) {
  const { message } = App.useApp();
  const { meta } = useMeta();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue({ memberId: member?.id ?? null, with: [] }); } }, [open, form, member?.id]);
  const save = async (v: { memberId?: string | null; topic: string; with: string[]; note: string }) => {
    setBusy(true);
    const mentions = v.with.map((id) => `@[${meta.people.find((p) => p.id === id)?.name ?? 'Colleague'}](${id})`).join(' ');
    try {
      const made = await api<{ id: string }>('/api/messaging/threads', { json: { memberId: v.memberId ?? undefined, subject: v.topic, message: { channel: 'note', body: `${v.note.trim()}\n\n${mentions}` } } });
      onDone(made.id); onClose();
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Start a staff discussion" open={open} onCancel={onClose} okText="Start discussion" confirmLoading={busy} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)}>
        <Form.Item name="memberId" label="About the member">{member ? <Select disabled options={[{ value: member.id, label: member.name }]} /> : <RecordSelect object="member" label="Member" placeholder="Search members" />}</Form.Item>
        <Form.Item name="topic" label="Topic" rules={[{ required: true, message: 'Topic is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="with" label="With" rules={[{ required: true, type: 'array', min: 1, message: 'Colleague is required.' }]}><UserInput multiple /></Form.Item>
        <Form.Item name="note" label="Note" rules={[{ required: true, whitespace: true, message: 'Note is required.' }]}><Input.TextArea maxLength={10000} autoSize={{ minRows: 3, maxRows: 10 }} /></Form.Item>
      </Form>
    </Modal>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['j / k', 'Next / previous conversation'], ['Enter or o', 'Open conversation'], ['u', 'Back to the list'], ['r', 'Reply'], ['n', 'Write note'], ['a', 'Assign'], ['e', 'Close conversation'],
  ['s', 'Snooze'], ['x', 'Select conversation'], ['c', 'New conversation'], ['/', 'Search'], ['Shift + U', 'Mark as unread'], ['Ctrl or ⌘ + Enter', 'Send'], ['?', 'Show this list'],
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" open={open} onCancel={onClose} footer={null} width={460}>
      <dl className="msg-shortcuts">{SHORTCUTS.map(([keys, what]) => (<div key={keys} className="msg-shortcut-row"><dt><kbd className="ss-kbd">{keys}</kbd></dt><dd>{what}</dd></div>))}</dl>
    </Modal>
  );
}
