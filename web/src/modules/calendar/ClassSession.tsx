// A class session's plan and invitations, shown in the group roster drawer: the topic and objectives (approved by a
// second person), what earlier sessions covered, follow-ups, who is authorized, each person's invitation status, and a
// preview of exactly who would be sent which reminder before anything goes out.
import { CheckCircleFilled, SendOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Form, Input, Modal, Skeleton, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { cal, errorText } from './api';
import { RecordSelect } from './shared';
import type { CalEvent } from './types';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { useMeta } from '../../lib/meta';
import { Choose } from '../../ui/Choose';

type Invite = 'invited' | 'delivered' | 'accepted' | 'declined' | 'undeliverable' | 'no_reply';
interface ClassView {
  event_id: string; own_row: boolean; title: string; start_at: string; is_class: boolean; repeating: boolean;
  plan: { topic: string | null; objectives: string | null; followups: string | null; written_by: string | null; approved_by: string | null; approved_at: string | null };
  facilitator: string | null; capacity: number; capacity_from: 'class' | 'rule' | 'agency'; capacity_confirmed: boolean; service: string | null; dv: boolean;
  roster: Array<{ member_id: string; name: string; status: string; attendance: string | null; invite: Invite | null; invited_at: string | null; answered_at: string | null; answered_how: string | null; authorized: boolean | null; safe_contact: { referral_id: string; ok: boolean; on: string | null } | null }>;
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
  const { can } = useMeta();
  const [check, setCheck] = useState<{ id: string; name: string; safe: boolean | null } | null>(null);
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
  if (q.error || !v) return <Alert type="error" showIcon title="Could not load the class plan" description={errorText(q.error)} />;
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
    setPreview(null); await done(r.view); void message.success(`${r.sent} reminder${r.sent === 1 ? '' : 's'} queued${r.not_sent.length ? ` · ${r.not_sent.length} not sent` : ''}`);
  });

  return (
    <div className="calc">
      <section className="calc-block" aria-label="Plan for this session">
        <h3 className="calc-head">Plan for this session</h3>
        <Typography.Paragraph type="secondary" className="cal-note">
          {formatDateTime(v.start_at)}{v.facilitator ? ` · Facilitator ${v.facilitator}` : ''}{v.repeating ? ' · Plan applies to this session only' : ''}
        </Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false} disabled={!v.can_edit}>
          <Form.Item name="topic" label="Topic" rules={[{ max: 200 }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="objectives" label="Objectives"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item>
          <Form.Item name="followups" label="Follow-ups"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item>
        </Form>
        <Space wrap>
          {v.can_edit && <Button type="primary" loading={busy === 'plan'} onClick={() => void savePlan()}>Save plan</Button>}
          {v.plan.approved_at
            ? <Typography.Text type="success"><CheckCircleFilled /> Approved · {v.plan.approved_by} · {formatDate(v.plan.approved_at)}</Typography.Text>
            : v.plan.topic ? <Typography.Text type="secondary">Not approved{v.plan.written_by ? ` · Written by ${v.plan.written_by}` : ''}</Typography.Text> : null}
          {v.can_approve && <Button loading={busy === 'approve'} onClick={() => void run('approve', async () => { await done(await cal<ClassView>(`${base}/approve`, { json: {} })); void message.success('Plan approved'); })}>Approve plan</Button>}
        </Space>
      </section>

      {v.earlier.length > 0 && (
        <section className="calc-block" aria-label="Earlier sessions">
          <h3 className="calc-head">Earlier sessions</h3>
          <ul className="calc-earlier">
            {v.earlier.map((s) => (
              <li key={s.id}>
                <span className="calc-earlier-when">{formatDate(s.start_at)}</span>
                <span><strong>{s.topic ?? 'No topic'}</strong>{s.held ? ` · Held${s.attended ? ` · ${s.attended} attended` : ''}` : ''}{s.followups ? <><br /><Typography.Text type="secondary">Follow-ups: {s.followups}</Typography.Text></> : null}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="calc-block" aria-label="Registration and invitations">
        <h3 className="calc-head">Registration and invitations <span className="calc-count">{enrolled.length} of {v.capacity}</span></h3>
        <Typography.Paragraph type="secondary" className="cal-note">{[v.service, `Capacity ${v.capacity}${v.capacity_from === 'class' ? '' : ` from the ${v.capacity_from === 'rule' ? 'program’s rules' : 'agency settings'}${v.capacity_confirmed ? '' : ', not confirmed'}`}`].filter(Boolean).join(' · ')}</Typography.Paragraph>
        {v.can_edit && (
          <Space.Compact className="ss-full ss-gap-bottom">
            <RecordSelect object="member" value={adding} onChange={(id: never) => setAdding(id)} placeholder="Member" />
            <Button icon={<UserAddOutlined />} disabled={!adding} loading={busy === 'register'} onClick={() => void register()}>Register</Button>
          </Space.Compact>
        )}
        {refusal && <Alert className="ss-gap-bottom" type="warning" showIcon closable onClose={() => setRefusal(null)} title={`${v.is_class ? 'Class' : 'Group'} full (${refusal.capacity})`} description={<>A review task was created for the facilitator. {refusal.task && <Link to={`/o/task/${refusal.task}`}>Open task</Link>}</>} />}
        <DataTable opens={{ to: (r) => `/o/member/${r.member_id}` }}
          size="small" rowKey="member_id" pagination={false} dataSource={enrolled} locale={{ emptyText: 'No registrations yet' }} scroll={{ x: 'max-content' }} cards={v.dv ? ['Safe contact', 'Invitation', 'Authorized'] : ['Invitation', 'Authorized']}
          columns={[
            { title: 'Member', render: (_, r) => <Link className="ss-row-link" to={`/o/member/${r.member_id}`}>{r.name}</Link> },
            { title: 'Authorized', render: (_, r) => (r.authorized === null ? <Typography.Text type="secondary">Not checked</Typography.Text> : r.authorized ? 'Yes' : <Typography.Text type="warning">Not authorized for this day</Typography.Text>) },
            { title: 'Invitation', render: (_, r) => (r.invite ? <Space size={4}><Tag color={INVITE[r.invite].color} variant="filled">{INVITE[r.invite].label}</Tag>{r.answered_how === 'staff' && <Typography.Text type="secondary">Recorded by staff</Typography.Text>}</Space> : <Typography.Text type="secondary">Not invited</Typography.Text>) },
            ...(v.dv ? [{ title: 'Safe contact', key: 'safe', render: (_: unknown, r: ClassView['roster'][number]) => {
              const s = r.safe_contact; if (!s) return <Typography.Text type="warning">No active referral</Typography.Text>;
              return <Space size={8} wrap><Typography.Text type={s.ok ? undefined : 'warning'}>{s.ok && s.on ? `Checked ${formatDate(s.on)}` : s.on ? 'Needs a new check' : 'Not checked'}</Typography.Text>
                {v.can_edit && can('county_authorization.edit') && !s.ok && <Button size="small" onClick={() => setCheck({ id: s.referral_id, name: r.name, safe: null })}>Record check</Button>}</Space>;
            } }] : []),
            ...(v.can_edit ? [{ title: '', key: 'answer', render: (_: unknown, r: ClassView['roster'][number]) => (
              <Dropdown trigger={['click']} menu={{ items: [{ key: 'accepted', label: 'Accepted' }, { key: 'declined', label: 'Declined' }], onClick: ({ key }) => void run(`a-${r.member_id}`, async () => { await done(await cal<ClassView>(`${base}/answer`, { json: { member_id: r.member_id, answer: key } })); }) }}>
                <Button size="small" loading={busy === `a-${r.member_id}`}>Record response</Button>
              </Dropdown>
            ) }] : []),
          ]}
        />
        {v.can_edit && enrolled.length > 0 && <Button className="ss-gap-top" icon={<SendOutlined />} loading={busy === 'preview'} onClick={() => void openPreview()}>Preview reminders</Button>}
      </section>

      <Modal open={Boolean(check)} title="Record check" width={480} destroyOnHidden onCancel={() => setCheck(null)} okText="Save check" okButtonProps={{ disabled: check?.safe === null, loading: busy === 'check' }}
        onOk={() => void run('check', async () => { await act('confirm_safe_contact', { id: check!.id, safe: check!.safe }); setCheck(null); await done(); void message.success('Check saved'); })}>
        {check && <Form layout="vertical"><Form.Item label={`Is it safe to text or email ${check.name} at the contact details on file?`} extra="Ask the participant. The answer counts for 30 days.">
          <Choose label="Safe to contact" value={check.safe === null ? null : check.safe ? 'yes' : 'no'} onChange={(x) => setCheck({ ...check, safe: x === 'yes' })} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
        </Form.Item></Form>}
      </Modal>

      <Modal
        open={Boolean(preview)} onCancel={() => setPreview(null)} width={860} title="Reminder preview" destroyOnHidden
        footer={[<Button key="c" onClick={() => setPreview(null)}>Close</Button>, <Button key="s" type="primary" icon={<SendOutlined />} loading={busy === 'send'} disabled={!preview?.will_send} onClick={() => void send()}>Send {preview?.will_send ?? 0} reminder{preview?.will_send === 1 ? '' : 's'}</Button>]}
      >
        {preview && (
          <>
            <Typography.Paragraph>{preview.title} · {preview.when}</Typography.Paragraph>
            {preview.will_not > 0 && <Alert className="ss-gap-bottom" type="warning" showIcon title={`${preview.will_not} ${preview.will_not === 1 ? 'person' : 'people'} will not get a message`} description={v.dv ? 'Ask each participant how to reach them safely, then record the check.' : 'Contact them another way.'} />}
            <DataTable opens={null}
              size="small" rowKey="member_id" pagination={false} dataSource={preview.recipients} scroll={{ x: 'max-content' }} cards={['Channel', 'Note', 'Language']}
              expandable={{ rowExpandable: (r) => Boolean(r.text), expandedRowRender: (r) => <div className="calc-wording">{r.subject && <Typography.Paragraph strong>{r.subject}</Typography.Paragraph>}<pre>{r.text}</pre></div> }}
              columns={[
                { title: 'To', dataIndex: 'name' },
                { title: 'Channel', render: (_, r) => (r.channel === 'sms' ? `Text to ${r.to}` : r.channel === 'email' ? `Email to ${r.to}` : <Typography.Text type="warning">Not sent</Typography.Text>) },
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
