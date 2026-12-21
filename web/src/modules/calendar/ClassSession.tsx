// A class session's plan and invitations, shown in the group roster drawer: the topic and objectives (approved by a
// second person), what earlier sessions covered, follow-ups, who is authorized, each person's invitation status, and a
// preview of exactly who would be sent which reminder before anything goes out.
import { CheckCircleFilled, SendOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Form, Input, Modal, Skeleton, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { cal, errorText } from './api';
import { RecordSelect } from './shared';
import type { CalEvent } from './types';

type Invite = 'invited' | 'delivered' | 'accepted' | 'declined' | 'undeliverable' | 'no_reply';
interface ClassView {
  event_id: string; own_row: boolean; title: string; start_at: string; is_class: boolean; repeating: boolean;
  plan: { topic: string | null; objectives: string | null; followups: string | null; written_by: string | null; approved_by: string | null; approved_at: string | null };
  facilitator: string | null; capacity: number; capacity_from: string;
  roster: Array<{ member_id: string; name: string; status: string; attendance: string | null; invite: Invite | null; invited_at: string | null; answered_at: string | null; answered_how: string | null; authorized: boolean | null }>;
  earlier: Array<{ id: string; start_at: string; topic: string | null; followups: string | null; held: boolean; attended: number }>;
  can_edit: boolean; can_approve: boolean;
}
interface Preview { title: string; when: string; will_send: number; will_not: number; recipients: Array<{ member_id: string; name: string; channel: 'sms' | 'email' | null; to: string | null; language: string; subject: string | null; text: string | null; send_after: string | null; reason: string | null; invite: Invite | null }> }

const INVITE: Record<Invite, { label: string; color?: string }> = {
  invited: { label: 'Invited' }, delivered: { label: 'Delivered', color: 'blue' }, accepted: { label: 'Accepted', color: 'green' }, declined: { label: 'Declined', color: 'orange' },
  undeliverable: { label: 'Undeliverable', color: 'red' }, no_reply: { label: 'No reply', color: 'gold' },
};

export function ClassSession({ event, onRosterChanged }: { event: CalEvent; onRosterChanged?: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm<{ topic: string; objectives: string; followups: string }>();
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [refusal, setRefusal] = useState<{ count: number; capacity: number; task: string | null } | null>(null);
  const base = `/api/calendar/events/${event.instance_id}/class`;
  const q = useQuery({ queryKey: ['cal', 'class', event.instance_id], queryFn: () => cal<ClassView>(base) });
  const v = q.data;
  useEffect(() => { if (v) form.setFieldsValue({ topic: v.plan.topic ?? '', objectives: v.plan.objectives ?? '', followups: v.plan.followups ?? '' }); }, [v, form]);
  const done = async (view?: ClassView) => { if (view) client.setQueryData(['cal', 'class', event.instance_id], view); else await q.refetch(); await client.invalidateQueries({ queryKey: ['cal', 'events'] }); onRosterChanged?.(); };
  const run = async (key: string, work: () => Promise<void>) => { setBusy(key); try { await work(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };

  if (q.isPending) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (q.error || !v) return <Alert type="error" showIcon title="The class plan did not load." description={errorText(q.error)} />;
  const enrolled = v.roster.filter((r) => r.status === 'enrolled');
  const savePlan = () => run('plan', async () => { const values = await form.validateFields(); await done(await cal<ClassView>(`${base}/plan`, { method: 'PUT', json: values })); void message.success('Plan saved'); });
  const register = () => run('register', async () => {
    if (!adding) return;
    const r = await cal<{ added: string[]; refused: string[]; capacity: number; task_id: string | null; view: ClassView }>(`${base}/register`, { json: { member_ids: [adding] } });
    setAdding(null); await done(r.view);
    if (r.refused.length) setRefusal({ count: r.refused.length, capacity: r.capacity, task: r.task_id }); else { setRefusal(null); void message.success('Registered'); }
  });
  const openPreview = () => run('preview', async () => { setPreview(await cal<Preview>(`${base}/reminders`)); });
  const send = () => run('send', async () => {
    const r = await cal<{ sent: number; not_sent: Array<{ name: string; reason: string | null }>; view: ClassView }>(`${base}/reminders`, { json: {} });
    setPreview(null); await done(r.view); void message.success(`${r.sent} reminder${r.sent === 1 ? '' : 's'} queued${r.not_sent.length ? `; ${r.not_sent.length} not sent` : ''}`);
  });

  return (
    <div className="calc">
      <section className="calc-block" aria-label="Plan for this session">
        <h3 className="calc-head">Plan for this session</h3>
        <Typography.Paragraph type="secondary" className="cal-note">
          {formatDateTime(v.start_at)}{v.facilitator ? ` · facilitator ${v.facilitator}` : ''}{v.repeating ? '. Each session of the series has its own plan.' : ''}
        </Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false} disabled={!v.can_edit}>
          <Form.Item name="topic" label="Topic" rules={[{ max: 200 }]}><Input maxLength={200} placeholder="What this session is about" /></Form.Item>
          <Form.Item name="objectives" label="Objectives"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} placeholder="What each person should be able to do afterwards" /></Form.Item>
          <Form.Item name="followups" label="Follow-ups from this session" extra="Written after the session: what to pick up next time, and anything owed to a member."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item>
        </Form>
        <Space wrap>
          {v.can_edit && <Button type="primary" loading={busy === 'plan'} onClick={() => void savePlan()}>Save the plan</Button>}
          {v.plan.approved_at
            ? <Typography.Text type="success"><CheckCircleFilled /> Approved by {v.plan.approved_by} on {formatDate(v.plan.approved_at)}</Typography.Text>
            : v.plan.topic ? <Typography.Text type="secondary">Not approved yet{v.plan.written_by ? `. Written by ${v.plan.written_by}; a second person approves it.` : '.'}</Typography.Text> : null}
          {v.can_approve && <Button loading={busy === 'approve'} onClick={() => void run('approve', async () => { await done(await cal<ClassView>(`${base}/approve`, { json: {} })); void message.success('Plan approved'); })}>Approve the plan</Button>}
        </Space>
      </section>

      {v.earlier.length > 0 && (
        <section className="calc-block" aria-label="Earlier sessions">
          <h3 className="calc-head">Earlier sessions</h3>
          <ul className="calc-earlier">
            {v.earlier.map((s) => (
              <li key={s.id}>
                <span className="calc-earlier-when">{formatDate(s.start_at)}</span>
                <span><strong>{s.topic ?? 'No topic recorded'}</strong>{s.held ? ` · held${s.attended ? `, ${s.attended} attended` : ''}` : ''}{s.followups ? <><br /><Typography.Text type="secondary">Follow-ups: {s.followups}</Typography.Text></> : null}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="calc-block" aria-label="Registration and invitations">
        <h3 className="calc-head">Registration and invitations <span className="calc-count">{enrolled.length} of {v.capacity}</span></h3>
        <Typography.Paragraph type="secondary" className="cal-note">This class holds {v.capacity}{v.capacity_from === 'class' ? '' : ' (the agency’s setting, which is not confirmed against the contract)'}. A registration past that is refused and a review task is made.</Typography.Paragraph>
        {v.can_edit && (
          <Space.Compact className="ss-full ss-gap-bottom">
            <RecordSelect object="member" value={adding} onChange={(id: never) => setAdding(id)} placeholder="Register a member" />
            <Button icon={<UserAddOutlined />} disabled={!adding} loading={busy === 'register'} onClick={() => void register()}>Register</Button>
          </Space.Compact>
        )}
        {refusal && <Alert className="ss-gap-bottom" type="warning" showIcon closable onClose={() => setRefusal(null)} title={`Not registered: the class is full (${refusal.capacity})`} description={<>A review task was made for the facilitator to decide what to offer. {refusal.task && <Link to={`/o/task/${refusal.task}`}>Open the task</Link>}</>} />}
        <Table
          size="small" rowKey="member_id" pagination={false} dataSource={enrolled} locale={{ emptyText: 'Nobody is registered yet.' }} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Member', render: (_, r) => <Link to={`/o/member/${r.member_id}`}>{r.name}</Link> },
            { title: 'Authorized', render: (_, r) => (r.authorized === null ? <Typography.Text type="secondary">Not judged</Typography.Text> : r.authorized ? 'Yes' : <Typography.Text type="warning">No authorization for this day</Typography.Text>) },
            { title: 'Invitation', render: (_, r) => (r.invite ? <Space size={4}><Tag color={INVITE[r.invite].color} variant="filled">{INVITE[r.invite].label}</Tag>{r.answered_how === 'staff' && <Typography.Text type="secondary">recorded by staff</Typography.Text>}</Space> : <Typography.Text type="secondary">Not invited</Typography.Text>) },
            ...(v.can_edit ? [{ title: '', key: 'answer', render: (_: unknown, r: ClassView['roster'][number]) => (
              <Dropdown trigger={['click']} menu={{ items: [{ key: 'accepted', label: 'They said they will come' }, { key: 'declined', label: 'They said they cannot come' }], onClick: ({ key }) => void run(`a-${r.member_id}`, async () => { await done(await cal<ClassView>(`${base}/answer`, { json: { member_id: r.member_id, answer: key } })); }) }}>
                <Button size="small" loading={busy === `a-${r.member_id}`}>Record an answer</Button>
              </Dropdown>
            ) }] : []),
          ]}
        />
        {v.can_edit && enrolled.length > 0 && <Button className="ss-gap-top" icon={<SendOutlined />} loading={busy === 'preview'} onClick={() => void openPreview()}>Preview reminders</Button>}
      </section>

      <Modal
        open={Boolean(preview)} onCancel={() => setPreview(null)} width={860} title="Reminders: who gets what" destroyOnHidden
        footer={[<Button key="c" onClick={() => setPreview(null)}>Close</Button>, <Button key="s" type="primary" icon={<SendOutlined />} loading={busy === 'send'} disabled={!preview?.will_send} onClick={() => void send()}>Send {preview?.will_send ?? 0} reminder{preview?.will_send === 1 ? '' : 's'}</Button>]}
      >
        {preview && (
          <>
            <Typography.Paragraph>{preview.title}, {preview.when}. Each message goes to one person and names nobody else. Nothing has been sent yet.</Typography.Paragraph>
            {preview.will_not > 0 && <Alert className="ss-gap-bottom" type="warning" showIcon title={`${preview.will_not} ${preview.will_not === 1 ? 'person' : 'people'} will not get a message`} description="The reason is beside each name. Tell them another way." />}
            <Table
              size="small" rowKey="member_id" pagination={false} dataSource={preview.recipients} scroll={{ x: 'max-content' }}
              expandable={{ rowExpandable: (r) => Boolean(r.text), expandedRowRender: (r) => <div className="calc-wording">{r.subject && <Typography.Paragraph strong>{r.subject}</Typography.Paragraph>}<pre>{r.text}</pre></div> }}
              columns={[
                { title: 'To', dataIndex: 'name' },
                { title: 'How', render: (_, r) => (r.channel === 'sms' ? `Text to ${r.to}` : r.channel === 'email' ? `Email to ${r.to}` : <Typography.Text type="warning">Not sent</Typography.Text>) },
                { title: 'Language', render: (_, r) => (r.channel ? (r.language === 'es' ? 'Spanish' : 'English') : '') },
                { title: 'Note', render: (_, r) => r.reason ?? (r.invite ? `Already ${INVITE[r.invite].label.toLowerCase()}` : '') },
              ]}
            />
          </>
        )}
      </Modal>
    </div>
  );
}
