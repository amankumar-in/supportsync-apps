import { Link } from 'react-router';
import { CommentOutlined, DeleteOutlined, MailOutlined, MessageOutlined, PhoneOutlined, PushpinFilled, PushpinOutlined, SwapOutlined, TeamOutlined, CheckSquareOutlined, SafetyCertificateOutlined, FileTextOutlined, IdcardOutlined, UserSwitchOutlined, FileDoneOutlined, ShareAltOutlined, EditOutlined, FormOutlined, ProfileOutlined, MedicineBoxOutlined, CalendarOutlined, DollarOutlined, FolderOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Empty, Form, Input, Segmented, Skeleton, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { formatDate, formatDateTime, fromNow } from '../lib/format';
import { useMeta } from '../lib/meta';
import { ContactDialog } from '../modules/members/ContactDialog';
import { DateInput } from './FieldInput';

interface Entry { id: string; type: string; subject: string | null; body: string | null; pinned: boolean; occurred_at: string; user_id: string | null; user_name: string | null; meta: Record<string, unknown> }

const TYPES: Array<{ value: string; label: string; icon: ReactNode; verb: string }> = [
  { value: 'note', label: 'Note', icon: <CommentOutlined />, verb: 'wrote a note' },
  { value: 'call', label: 'Call', icon: <PhoneOutlined />, verb: 'logged a call' },
  { value: 'email', label: 'Email', icon: <MailOutlined />, verb: 'logged an email' },
  { value: 'sms', label: 'Text', icon: <MessageOutlined />, verb: 'logged a text message' },
  { value: 'meeting', label: 'Meeting', icon: <TeamOutlined />, verb: 'logged a meeting' },
];

/** One icon per kind of related record, so the list can be scanned. */
const RELATED_ICON: Record<string, ReactNode> = {
  task: <CheckSquareOutlined />, consent: <SafetyCertificateOutlined />, note: <FileTextOutlined />, eligibility_check: <IdcardOutlined />, outreach_attempt: <PhoneOutlined />, assignment: <UserSwitchOutlined />,
  authorization: <FileDoneOutlined />, referral_out: <ShareAltOutlined />, signature_request: <EditOutlined />, form_response: <FormOutlined />, care_plan: <ProfileOutlined />, transition_event: <MedicineBoxOutlined />,
  calendar_event: <CalendarOutlined />, service_line: <DollarOutlined />, claim: <DollarOutlined />, document: <FolderOutlined />,
};

export function ActivityTimeline({ object, id, canAdd }: { object: string; id: string; canAdd: boolean }) {
  const { meta, option } = useMeta();
  const { message, modal } = App.useApp();
  // On a member, a call, text, email or meeting is a contact attempt: one log, read by the outreach count, clocks and billing.
  const contactLog = object === 'member';
  const [contact, setContact] = useState<string | null>(null);
  const METHOD: Record<string, string> = { call: 'phone', sms: 'text', email: 'email', meeting: 'in_person' };
  const client = useQueryClient();
  const [type, setType] = useState('note');
  const [form] = Form.useForm();
  const key = ['activity', object, id];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api<{ entries: Entry[] }>(`/api/o/${object}/${id}/activity`) });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: (values: { subject?: string; body?: string; occurredAt?: string }) => api(`/api/o/${object}/${id}/activity`, { json: { type, subject: values.subject || null, body: values.body || null, ...(values.occurredAt ? { occurredAt: values.occurredAt } : {}) } }),
    onSuccess: () => { form.resetFields(); void refresh(); },
    onError: (e) => message.error(e instanceof Error ? e.message : 'Could not save.'),
  });
  const pin = async (entry: Entry) => { await api(`/api/activity/${entry.id}`, { method: 'PATCH', json: { pinned: !entry.pinned } }); void refresh(); };
  const remove = (entry: Entry) => modal.confirm({ title: 'Delete this entry?', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/activity/${entry.id}`, { method: 'DELETE' }); void refresh(); } });
  const icon = (t: string, kind?: unknown) => (t === 'related' ? RELATED_ICON[String(kind)] ?? <FileTextOutlined /> : t === 'stage_change' ? <SwapOutlined /> : TYPES.find((x) => x.value === t)?.icon ?? <CommentOutlined />);

  return (
    <div className="ss-activity">
      {contact && <ContactDialog memberId={id} method={contact} onClose={() => { setContact(null); void refresh(); }} />}
      {canAdd && (
        <Form form={form} layout="vertical" className="ss-activity-composer" onFinish={(values) => add.mutate(values)}>
          <Segmented size="small" value={type} onChange={(value) => setType(String(value))} options={TYPES.map((t) => ({ value: t.value, label: t.label, icon: t.icon }))} />
          {type !== 'note' && contactLog && (
            <div className="ss-activity-contact">
              <Typography.Text type="secondary">A {TYPES.find((t) => t.value === type)?.label.toLowerCase()} with a member is logged as a contact attempt, with what happened and when to try again.</Typography.Text>
              <Button type="primary" icon={TYPES.find((t) => t.value === type)?.icon} onClick={() => setContact(METHOD[type] ?? 'phone')}>Log this {TYPES.find((t) => t.value === type)?.label.toLowerCase()}</Button>
            </div>
          )}
          {type !== 'note' && !contactLog && <Form.Item name="subject" className="ss-tight"><Input placeholder={type === 'call' ? 'Who you spoke with and the result' : 'Subject'} maxLength={300} /></Form.Item>}
          {(type === 'note' || !contactLog) && (
            <>
              <Form.Item name="body" className="ss-tight" rules={type === 'note' ? [{ required: true, message: 'Write something first.' }] : undefined}>
                <Input.TextArea autoSize={{ minRows: 2, maxRows: 10 }} placeholder={type === 'note' ? 'Write a note…' : 'Details'} maxLength={50000} />
              </Form.Item>
              <div className="ss-activity-composer-foot">
                {type !== 'note' ? <Form.Item name="occurredAt" className="ss-tight ss-activity-when"><DateInput showTime /></Form.Item> : <span />}
                <Button type="primary" htmlType="submit" loading={add.isPending}>Save</Button>
              </div>
            </>
          )}
        </Form>
      )}
      {isLoading ? <Skeleton active /> : !data?.entries.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No activity yet" /> : (
        <Timeline
          items={data.entries.map((entry) => ({
            key: entry.id,
            icon: icon(entry.type, entry.meta?.kind),
            content: (
              <div className={entry.pinned ? 'ss-activity-entry ss-activity-pinned' : 'ss-activity-entry'}>
                <div className="ss-activity-head">
                  {(entry.type !== 'related' || entry.user_name) && <><Typography.Text strong>{entry.user_name ?? 'System'}</Typography.Text>{' '}</>}
                  <Typography.Text type="secondary">{entry.type === 'related' ? String(entry.meta.verb ?? '') : entry.type === 'stage_change' ? 'changed the status' : TYPES.find((t) => t.value === entry.type)?.verb ?? entry.type}</Typography.Text>
                  <Tooltip title={formatDateTime(entry.occurred_at)}><Typography.Text type="secondary" className="ss-activity-time">{fromNow(entry.occurred_at)}</Typography.Text></Tooltip>
                  {entry.type !== 'stage_change' && entry.type !== 'related' && !entry.meta?.attempt && (
                    <span className="ss-activity-actions">
                      <Button type="text" size="small" aria-label={entry.pinned ? 'Unpin' : 'Pin to top'} icon={entry.pinned ? <PushpinFilled /> : <PushpinOutlined />} onClick={() => void pin(entry)} />
                      {entry.user_id === meta.user.id && <Button type="text" size="small" aria-label="Delete entry" icon={<DeleteOutlined />} onClick={() => remove(entry)} />}
                    </span>
                  )}
                </div>
                {entry.type === 'related' && (
                  <div className="ss-activity-subject">
                    {entry.meta.link ? <Link to={String(entry.meta.link)}>{String(entry.meta.text ?? '')}</Link> : <Typography.Text>{String(entry.meta.text ?? '')}</Typography.Text>}
                    {Boolean(entry.meta.when) && <Typography.Text type="secondary"> · {formatDateTime(entry.meta.when)}</Typography.Text>}
                  </div>
                )}
                {Boolean(entry.meta?.attempt) && (
                  <div className="ss-activity-subject">
                    <Tag color={option('outreach_outcome', entry.meta.outcome)?.color ?? 'default'} variant="filled">{option('outreach_outcome', entry.meta.outcome)?.label ?? String(entry.meta.outcome)}</Tag>
                    <Typography.Text type="secondary">{option('outreach_method', entry.meta.method)?.label ?? String(entry.meta.method)}{entry.meta.minutes ? ` · ${String(entry.meta.minutes)} min` : ''}{entry.meta.contact_used ? ` · ${String(entry.meta.contact_used)}` : ''}{entry.meta.next_attempt_on ? ` · try again ${formatDate(entry.meta.next_attempt_on)}` : ''}</Typography.Text>
                  </div>
                )}
                {entry.subject && <div className="ss-activity-subject">{entry.subject}</div>}
                {entry.body && <div className="ss-longtext">{entry.body}</div>}
              </div>
            ),
          }))}
        />
      )}
    </div>
  );
}
