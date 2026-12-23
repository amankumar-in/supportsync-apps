// Setup > Texting and email: whether each channel is connected (and exactly what is missing), the
// agency's sending rules, team inboxes with their reply targets, who gets new conversations, and opt-outs.
import { CheckCircleFilled, CopyOutlined, DeleteOutlined, ExclamationCircleFilled, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Descriptions, Drawer, Empty, Form, Input, InputNumber, List, Popconfirm, Result, Select, Space, Switch, Tabs, Tag, Typography } from 'antd';
import { TimePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useDeleteRecord, useSaveRecord } from '../../lib/records';
import { PicklistInput, UserInput } from '../../platform/FieldInput';
import { type Connection, errorText, type Queue, type Settings, useBootstrap, useRefreshMessaging } from './data';
import { DataTable } from '../../platform/DataTable';
import '../../styles/messaging.css';

interface SettingsData {
  settings: Settings; topics: Array<{ value: string; label: string; always_written: boolean }>; canManage: boolean; connections: Connection[]; webhooks: { smsInbound: string; smsStatus: string; emailInbound: string; emailSigned: boolean }; push: { configured: boolean };
  outbox: Array<{ status: string; count: number }>; optOuts: Array<{ channel: string; address: string; opted_out_at: string; keyword: string | null; source: string | null }>;
}
interface Rule { id: string; name: string; position: number; active: boolean; when: { channels?: string[]; categories?: string[]; languages?: string[]; keywords?: string[]; hasMember?: boolean | null; unmatched?: boolean | null }; then: { assign?: 'care_manager' | 'user' | 'queue' | null; userId?: string | null; queueId?: string | null; priority?: string | null; tags?: string[] }; matched_count: number; last_matched_at: string | null }
const useSettings = () => useQuery({ queryKey: ['messaging', 'settings'], queryFn: () => api<SettingsData>('/api/messaging/settings') });
const KEY_HELP: Record<string, string> = {
  TWILIO_ACCOUNT_SID: 'Twilio account ID', TWILIO_AUTH_TOKEN: 'Twilio secret token', TWILIO_FROM: 'The agency’s texting number (or messaging service)', RESEND_API_KEY: 'Resend key', MAIL_FROM: 'The address email is sent from',
};

function Copy({ text }: { text: string }) {
  const { message } = App.useApp();
  return <Space.Compact className="ss-full"><Input readOnly value={text} aria-label="Address to copy" /><Button icon={<CopyOutlined />} onClick={() => void navigator.clipboard.writeText(text).then(() => message.success('Copied'))}>Copy</Button></Space.Compact>;
}

function Connections({ data }: { data: SettingsData }) {
  const total = (status: string) => data.outbox.find((o) => o.status === status)?.count ?? 0;
  return (
    <Space orientation="vertical" size="middle" className="ss-full">
      {data.connections.map((c) => (
        <Card key={c.channel} title={<Space>{c.connected ? <CheckCircleFilled className="msg-state-yes" /> : <ExclamationCircleFilled className="msg-state-warn" />}{c.channel === 'sms' ? 'Texting' : 'Email'}<Tag color={c.connected ? 'success' : c.mode === 'simulator' ? 'warning' : 'error'}>{c.connected ? 'Connected' : c.mode === 'simulator' ? 'Not connected (simulated)' : 'Not connected'}</Tag></Space>}>
          <Typography.Paragraph>{c.message}</Typography.Paragraph>
          {!c.connected && (
            <Alert type="info" showIcon className="ss-gap-bottom" title="Missing to connect"
              description={<><ul className="msg-reasons">{c.missing.map((k) => <li key={k}>{KEY_HELP[k] ?? k} <span className="msg-quiet">(server setting {k})</span></li>)}</ul>
                <span>{c.channel === 'sms' ? 'Texting members also needs a signed agreement covering health information, a number registered for business texting, and your counsel’s review of the sending rules. Keys are added on the server, never in this screen.' : 'Email to members also needs a signed agreement covering health information. Keys are added on the server, never in this screen.'}</span></>} />
          )}
          <Descriptions size="small" column={1} items={[
            { key: 'from', label: 'Sends from', children: !c.connected ? 'None' : c.from ? (c.channel === 'sms' && c.from.startsWith('+') ? formatPhone(c.from) : c.from) : 'Not set' },
            ...(c.channel === 'sms' ? [
              { key: 'in', label: 'Incoming text webhook', children: <Copy text={data.webhooks.smsInbound} /> },
              { key: 'status', label: 'Delivery report webhook', children: <Copy text={data.webhooks.smsStatus} /> },
            ] : [
              { key: 'in', label: 'Incoming email webhook', children: <Copy text={data.webhooks.emailInbound} /> },
              { key: 'signed', label: 'Signature check', children: data.webhooks.emailSigned ? 'On' : 'Off · RESEND_WEBHOOK_SECRET is missing, so incoming email is refused' },
            ]),
          ]} />
        </Card>
      ))}
      <Card title="Last 7 days">
        <Space size="large" wrap>
          {[['delivered', 'Delivered'], ['sent', 'Sent'], ['queued', 'Queued'], ['blocked', 'Blocked'], ['failed', 'Not delivered']].map(([k, label]) => <div key={k} className="msg-mini-stat"><strong>{total(k!)}</strong><span>{label}</span></div>)}
        </Space>
        <Typography.Paragraph type="secondary" className="ss-gap-top">Browser notifications: {data.push.configured ? 'Set up' : 'Not set up · Notification keys missing'}</Typography.Paragraph>
      </Card>
    </Space>
  );
}

function Rules({ data, onSaved }: { data: SettingsData; onSaved: () => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const s = data.settings;
  useEffect(() => { form.setFieldsValue({ ...s, quietStart: s.quietStart ? dayjs(s.quietStart, 'HH:mm') : null, quietEnd: s.quietEnd ? dayjs(s.quietEnd, 'HH:mm') : null }); }, [s, form]);
  const save = async (v: Record<string, unknown>) => {
    setSaving(true);
    try {
      const time = (x: unknown) => (x && dayjs.isDayjs(x) ? x.format('HH:mm') : null);
      await api('/api/messaging/settings', { method: 'PATCH', json: { ...v, quietStart: time(v.quietStart), quietEnd: time(v.quietEnd), helpPhone: v.helpPhone || null, secureLink: v.secureLink || null, smsNumber: v.smsNumber || null, inboundEmail: v.inboundEmail || null, emailNotice: v.emailNotice || null } });
      message.success('Saved'); onSaved();
    } catch (e) { message.error(errorText(e, 'Could not save.')); } finally { setSaving(false); }
  };
  return (
    <Form form={form} layout="vertical" onFinish={(v) => void save(v)} disabled={!data.canManage} className="msg-settings-form">
      <Card title="Sender">
        <Form.Item name="displayName" label="Agency name in texts" rules={[{ required: true, message: 'Enter the name.' }]} extra="Use the agency’s general name, never the name of a service or program."><Input maxLength={40} /></Form.Item>
        <Form.Item name="helpPhone" label="Help phone number"><Input maxLength={30} placeholder="(805) 555-0100" /></Form.Item>
        <Form.Item name="secureLink" label="Secure message link" extra="Empty: your member website."><Input maxLength={300} placeholder="https://" /></Form.Item>
      </Card>
      <Card title="Quiet hours and limits" className="ss-gap-top">
        {!s.capsConfirmed && <Alert type="warning" showIcon className="ss-gap-bottom" title="Proposed defaults, not confirmed" description="Quiet hours are 7 p.m. to 9 a.m., with 1 text a day and 3 a week. Have your counsel review them, then turn on the switch below." />}
        <Space size="middle" wrap className="msg-form-row">
          <Form.Item name="quietStart" label="Quiet hours start" extra="In each person’s own time."><TimePicker use12Hours format="h:mm A" minuteStep={15} /></Form.Item>
          <Form.Item name="quietEnd" label="Quiet hours end"><TimePicker use12Hours format="h:mm A" minuteStep={15} /></Form.Item>
          <Form.Item name="capPerDay" label="Daily text limit" extra="Leave empty for no limit."><InputNumber min={0} max={50} /></Form.Item>
          <Form.Item name="capPerWeek" label="Weekly text limit"><InputNumber min={0} max={200} /></Form.Item>
          <Form.Item name="maxSmsLength" label="Maximum text length"><InputNumber min={70} max={1600} /></Form.Item>
        </Space>
        <Form.Item name="capsConfirmed" valuePropName="checked" label="Counsel reviewed the hours, limits and texts without an agreement"><Switch /></Form.Item>
        <Typography.Paragraph type="secondary">A person’s own quiet hours on their record override these.</Typography.Paragraph>
      </Card>
      <Card title="Texts without a written agreement" className="ss-gap-top" extra={!s.capsConfirmed && <Tag color="warning" variant="filled">Not confirmed</Tag>}>
        <Form.Item name="givenTopics" label="May go to a number the person gave for their care" extra="All other texts need a written agreement that names them. Payments always do."><Checkbox.Group className="msg-topics" options={data.topics.filter((t) => !t.always_written)} /></Form.Item>
      </Card>
      <Card title="Wording" className="ss-gap-top">
        <Form.Item name="freeTextSms" valuePropName="checked" label="Allow free-text texts" extra="When off, texts use approved templates only."><Switch /></Form.Item>
        <Form.Item name="requireVerified" valuePropName="checked" label="Require confirmed contact"><Switch /></Form.Item>
        <Form.Item name="defaultLanguage" label="Default template language"><PicklistInput picklist="language" /></Form.Item>
      </Card>
      <Card title="Reply targets" className="ss-gap-top">
        <Space size="middle" wrap className="msg-form-row">
          <Form.Item name="responseTargetMinutes" label="Default first reply target (minutes)" extra="Leave empty for none."><InputNumber min={1} max={43200} /></Form.Item>
          <Form.Item name="autoCloseDays" label="Auto-close after (days)" extra="Leave empty to never close."><InputNumber min={1} max={365} /></Form.Item>
        </Space>
      </Card>
      <Card title="Reply addresses" className="ss-gap-top">
        <Space size="middle" wrap className="msg-form-row">
          <Form.Item name="smsNumber" label="Texting number"><Input maxLength={30} placeholder="(805) 555-0100" /></Form.Item>
          <Form.Item name="inboundEmail" label="Inbound email"><Input maxLength={120} placeholder="care@example.org" /></Form.Item>
        </Space>
      </Card>
      <Card title="Under every email" className="ss-gap-top">
        <Form.Item name="emailNotice" label="Confidentiality notice (optional)" extra="Stands under the signature of every email. Have your counsel approve the words."><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
      </Card>
      {data.canManage && <div className="msg-settings-save"><Button type="primary" htmlType="submit" loading={saving}>Save</Button></div>}
    </Form>
  );
}

function Queues() {
  const { message } = App.useApp();
  const { can, personName } = useMeta();
  const { data: boot } = useBootstrap();
  const refresh = useRefreshMessaging();
  const save = useSaveRecord('message_queue');
  const remove = useDeleteRecord('message_queue');
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<Queue | 'new' | null>(null);
  const canEdit = can('message_queue.edit');
  const open = (q: Queue | 'new') => { setEditing(q); form.resetFields(); form.setFieldsValue(q === 'new' ? { assignment_method: 'manual', active: true, member_ids: [] } : { ...q, member_ids: q.member_ids ?? [] }); };
  const submit = async (v: Record<string, unknown>) => {
    try { await save.mutateAsync({ id: editing && editing !== 'new' ? editing.id : undefined, values: v }); message.success('Team inbox saved'); setEditing(null); void refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  return (
    <Card title="Team inboxes" extra={can('message_queue.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>New team inbox</Button>}>
      <DataTable<Queue> opens={{ run: (row) => open(row), when: () => canEdit }} rowKey="id" size="small" pagination={false} dataSource={boot?.queues ?? []} loading={!boot} scroll={{ x: 'max-content' }} columns={[
        { title: 'Name', dataIndex: 'name', render: (v: string, row) => <Space>{canEdit ? <Button type="link" className="msg-cell-link" onClick={() => open(row)}>{v}</Button> : v}{row.is_default ? <Tag>Default</Tag> : null}{row.active === false ? <Tag>Not in use</Tag> : null}</Space> },
        { title: 'Members', dataIndex: 'member_ids', render: (v: string[] | null) => (v?.length ? v.map((u) => personName(u)).join(', ') : <span className="msg-quiet">None</span>) },
        { title: 'Assignment', dataIndex: 'assignment_method', render: (v: string | null) => (v === 'round_robin' ? 'Round robin' : v === 'least_busy' ? 'Least busy' : 'Manual') },
        { title: 'First reply target', dataIndex: 'first_response_minutes', render: (v: number | null) => (v ? (v >= 60 ? `${Math.round((v / 60) * 10) / 10} h` : `${v} min`) : <span className="msg-quiet">None</span>) },
      ]} />
      <Drawer title={editing === 'new' ? 'New team inbox' : 'Team inbox'} open={Boolean(editing)} onClose={() => setEditing(null)} size="default" destroyOnHidden
        extra={<Space>{editing && editing !== 'new' && !editing.is_default && can('message_queue.delete') && <Popconfirm title="Delete this team inbox?" description="Its conversations stay but have no team inbox." okText="Delete" onConfirm={async () => { try { await remove.mutateAsync((editing as Queue).id); setEditing(null); void refresh(); } catch (e) { message.error(errorText(e)); } }}><Button danger icon={<DeleteOutlined />} aria-label="Delete" /></Popconfirm>}<Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save</Button></Space>}>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={80} /></Form.Item>
          <Form.Item name="description" label="Description"><Input.TextArea autoSize maxLength={300} /></Form.Item>
          <Form.Item name="member_ids" label="Members"><UserInput multiple /></Form.Item>
          <Form.Item name="email_address" label="Email address (optional)" extra="Email to this address comes to this inbox, and replies leave from it." rules={[{ type: 'email', message: 'Enter an email address such as care@example.org.' }]}><Input maxLength={120} /></Form.Item>
          <Form.Item name="from_name" label="Sender name (optional)" extra="Shown to the person who gets the email. Empty: the agency’s name."><Input maxLength={80} /></Form.Item>
          <Form.Item name="assignment_method" label="Assignment method"><PicklistInput picklist="queue_assignment" /></Form.Item>
          <Form.Item name="max_open_per_person" label="Open conversation limit"><InputNumber min={1} max={500} /></Form.Item>
          <Form.Item name="first_response_minutes" label="First reply target (minutes)" extra="Warns at 25% of the time left, then overdue."><InputNumber min={1} max={43200} /></Form.Item>
          <Form.Item name="categories" label="Categories"><PicklistInput picklist="conversation_category" multiple /></Form.Item>
          <Form.Item name="is_default" label="Default inbox" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="active" label="In use" valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Drawer>
    </Card>
  );
}

function AssignRules() {
  const { message } = App.useApp();
  const { can, picklist, personName } = useMeta();
  const { data: boot } = useBootstrap();
  const { data, refetch, isLoading } = useQuery({ queryKey: ['messaging', 'rules'], queryFn: () => api<{ rules: Rule[] }>('/api/messaging/rules') });
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const assign = Form.useWatch(['then', 'assign'], form) as string | undefined;
  const canEdit = can('setup.customize');
  const open = (r: Rule | 'new') => { setEditing(r); form.resetFields(); form.setFieldsValue(r === 'new' ? { active: true, position: ((data?.rules.length ?? 0) + 1) * 10, when: {}, then: { assign: 'queue' } } : r); };
  const submit = async (v: Record<string, unknown>) => {
    try {
      if (editing === 'new') await api('/api/messaging/rules', { json: v }); else if (editing) await api(`/api/messaging/rules/${editing.id}`, { method: 'PATCH', json: v });
      message.success('Rule saved'); setEditing(null); await refetch();
    } catch (e) { message.error(errorText(e)); }
  };
  const describe = (r: Rule) => {
    const w: string[] = [];
    if (r.when.channels?.length) w.push(`by ${r.when.channels.map((c) => (c === 'sms' ? 'text' : c === 'secure' ? 'secure message' : c)).join(' or ')}`);
    if (r.when.keywords?.length) w.push(`mentions ${r.when.keywords.map((k) => `“${k}”`).join(' or ')}`);
    if (r.when.languages?.length) w.push(`language is ${r.when.languages.join(' or ')}`);
    if (r.when.categories?.length) w.push(`category is ${r.when.categories.join(' or ')}`);
    if (r.when.hasMember === true) w.push('from a known member'); if (r.when.unmatched) w.push('from someone not matched to a record');
    const queue = boot?.queues.find((q) => q.id === r.then.queueId)?.name;
    const t = r.then.assign === 'care_manager' ? 'give it to the member’s care manager' : r.then.assign === 'user' ? `give it to ${personName(r.then.userId)}` : r.then.assign === 'queue' ? `send it to ${queue ?? 'a team inbox'}` : 'leave it unassigned';
    return `When a new message ${w.length ? `is ${w.join(', ')}` : 'arrives'}: ${t}${r.then.priority ? `, set priority ${r.then.priority}` : ''}${r.then.tags?.length ? `, tag ${r.then.tags.join(', ')}` : ''}.`;
  };
  return (
    <Card title="Assignment rules" extra={canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>New rule</Button>}>
      <Typography.Paragraph type="secondary">Rules run in order on new unassigned conversations. The first match applies.</Typography.Paragraph>
      <List loading={isLoading} dataSource={data?.rules ?? []} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No rules" /> }} renderItem={(r) => (
        <List.Item actions={canEdit ? [<Switch key="on" size="small" checked={r.active} aria-label={`${r.name} is on`} onChange={async (next) => { await api(`/api/messaging/rules/${r.id}`, { method: 'PATCH', json: { active: next } }); await refetch(); }} />, <Button key="e" size="small" type="link" onClick={() => open(r)}>Edit</Button>,
          <Popconfirm key="d" title="Delete this rule?" okText="Delete" onConfirm={async () => { await api(`/api/messaging/rules/${r.id}`, { method: 'DELETE' }); await refetch(); }}><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Delete rule" /></Popconfirm>] : undefined}>
          <List.Item.Meta title={<Space><Tag>{r.position}</Tag>{r.name}</Space>} description={<Space orientation="vertical" size={0}><span>{describe(r)}</span><span className="msg-quiet">Matched {r.matched_count}{r.last_matched_at ? ` · Last ${formatDateTime(r.last_matched_at)}` : ''}</span></Space>} />
        </List.Item>
      )} />
      <Drawer title={editing === 'new' ? 'New rule' : 'Rule'} open={Boolean(editing)} onClose={() => setEditing(null)} size="default" destroyOnHidden extra={<Button type="primary" onClick={() => form.submit()}>Save</Button>}>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
          <Form.Item name="position" label="Order" extra="Lower numbers run first."><InputNumber min={0} max={1000} /></Form.Item>
          <Typography.Title level={5}>Conditions</Typography.Title>
          <Form.Item name={['when', 'channels']} label="Channel"><Select mode="multiple" allowClear placeholder="Any channel" options={[{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }, { value: 'secure', label: 'Secure message' }]} /></Form.Item>
          <Form.Item name={['when', 'keywords']} label="Keywords"><Select mode="tags" placeholder="Add keywords" open={false} /></Form.Item>
          <Form.Item name={['when', 'languages']} label="Language"><Select mode="multiple" allowClear placeholder="Any language" options={(picklist('language')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name={['when', 'hasMember']} label="From a known member" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name={['when', 'unmatched']} label="From an unmatched contact" valuePropName="checked"><Switch /></Form.Item>
          <Typography.Title level={5}>Actions</Typography.Title>
          <Form.Item name={['then', 'assign']} label="Assign to"><Select options={[{ value: 'care_manager', label: 'Member’s care manager' }, { value: 'user', label: 'One person' }, { value: 'queue', label: 'A team inbox' }]} /></Form.Item>
          {assign === 'user' && <Form.Item name={['then', 'userId']} label="Person" rules={[{ required: true, message: 'Person is required.' }]}><UserInput /></Form.Item>}
          {assign === 'queue' && <Form.Item name={['then', 'queueId']} label="Team inbox" rules={[{ required: true, message: 'Team inbox is required.' }]}><Select options={(boot?.queues ?? []).map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>}
          <Form.Item name={['then', 'priority']} label="Set priority"><PicklistInput picklist="priority" /></Form.Item>
          <Form.Item name={['then', 'tags']} label="Add tags"><Select mode="tags" placeholder="Add tags" open={false} /></Form.Item>
          <Form.Item name="active" label="On" valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Drawer>
    </Card>
  );
}

function OptOuts({ data }: { data: SettingsData }) {
  return (
    <Card title="Opt-outs">
      <Typography.Paragraph type="secondary">A STOP reply ends texts to that number, and to anyone who shares it, until a START reply.</Typography.Paragraph>
      <DataTable opens={null} size="small" rowKey={(r) => `${r.channel}:${r.address}`} dataSource={data.optOuts} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No opt-outs" /> }} columns={[
        { title: 'Contact used', dataIndex: 'address', render: (v: string, row) => (row.channel === 'sms' ? formatPhone(v) : v) },
        { title: 'Channel', dataIndex: 'channel', render: (v: string) => (v === 'sms' ? 'Texts' : 'Email') },
        { title: 'Date and time', dataIndex: 'opted_out_at', render: (v: string) => formatDateTime(v) },
        { title: 'Source', dataIndex: 'source', render: (v: string | null, row) => (v === 'staff' ? 'Recorded by staff' : v === 'link' ? 'Unsubscribe link' : v === 'simulator' ? `Simulated reply (${row.keyword})` : `Replied ${row.keyword ?? 'STOP'}`) },
      ]} />
    </Card>
  );
}

export function MessagingSetupPage() {
  const { can } = useMeta();
  const { data, isLoading, error, refetch } = useSettings();
  const refresh = useRefreshMessaging();
  if (!can('setup.integrations') && !can('setup.agency') && !can('setup.customize')) return <Result status="403" title="You don’t have access to Setup" subTitle="Ask your administrator for access." extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  if (error) return <Result status="warning" title="Could not load this page" subTitle={errorText(error)} extra={<Button onClick={() => void refetch()}>Retry</Button>} />;
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Texting and email</Typography.Title></div></header>
      {isLoading || !data ? <Card loading /> : (
        <Tabs items={[
          { key: 'connections', label: 'Connections', children: <Connections data={data} /> },
          { key: 'rules', label: 'Sending rules', children: <Rules data={data} onSaved={() => { void refetch(); void refresh(); }} /> },
          { key: 'queues', label: 'Team inboxes', children: <Space orientation="vertical" size="middle" className="ss-full"><Queues /><AssignRules /></Space> },
          { key: 'optouts', label: `Opt-outs${data.optOuts.length ? ` (${data.optOuts.length})` : ''}`, children: <OptOuts data={data} /> },
        ]} />
      )}
    </div>
  );
}
