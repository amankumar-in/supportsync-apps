// Setup > Texting and email: whether each channel is connected (and exactly what is missing), the
// agency's sending rules, team inboxes with their reply targets, who gets new conversations, and opt-outs.
import { CheckCircleFilled, CopyOutlined, DeleteOutlined, ExclamationCircleFilled, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Drawer, Empty, Form, Input, InputNumber, List, Popconfirm, Result, Select, Space, Switch, Table, Tabs, Tag, TimePicker, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useDeleteRecord, useSaveRecord } from '../../lib/records';
import { PicklistInput, UserInput } from '../../platform/FieldInput';
import { type Connection, errorText, type Queue, type Settings, useBootstrap, useRefreshMessaging } from './data';
import '../../styles/messaging.css';

interface SettingsData {
  settings: Settings; canManage: boolean; connections: Connection[]; webhooks: { smsInbound: string; smsStatus: string; emailInbound: string; emailSigned: boolean }; push: { configured: boolean };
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
            <Alert type="info" showIcon className="ss-gap-bottom" title="What is needed to connect it"
              description={<><ul className="msg-reasons">{c.missing.map((k) => <li key={k}>{KEY_HELP[k] ?? k} <span className="msg-quiet">(server setting {k})</span></li>)}</ul>
                <span>{c.channel === 'sms' ? 'Texting members also needs a signed agreement with the texting company that covers health information, a number registered with carriers for business texting, and your counsel’s review of the rules below. These are added on the server by whoever hosts SupportSync, never typed into this screen.' : 'Email to members also needs a signed agreement with the email company that covers health information. Keys are added on the server by whoever hosts SupportSync, never typed into this screen.'}</span></>} />
          )}
          <Descriptions size="small" column={1} items={[
            { key: 'from', label: 'Sends from', children: !c.connected ? 'Nothing yet' : c.from ? (c.channel === 'sms' && c.from.startsWith('+') ? formatPhone(c.from) : c.from) : 'Not set' },
            ...(c.channel === 'sms' ? [
              { key: 'in', label: 'Address for incoming texts', children: <Copy text={data.webhooks.smsInbound} /> },
              { key: 'status', label: 'Address for delivery reports', children: <Copy text={data.webhooks.smsStatus} /> },
            ] : [
              { key: 'in', label: 'Address for incoming email and delivery reports', children: <Copy text={data.webhooks.emailInbound} /> },
              { key: 'signed', label: 'Incoming email is checked', children: data.webhooks.emailSigned ? 'Yes, by signature' : 'Not yet: the signing secret (RESEND_WEBHOOK_SECRET) is missing, so incoming email is refused' },
            ]),
          ]} />
        </Card>
      ))}
      <Card title="Last 7 days">
        <Space size="large" wrap>
          {[['delivered', 'Delivered'], ['sent', 'Sent'], ['queued', 'Waiting'], ['blocked', 'Stopped by a rule'], ['failed', 'Not delivered']].map(([k, label]) => <div key={k} className="msg-mini-stat"><strong>{total(k!)}</strong><span>{label}</span></div>)}
        </Space>
        <Typography.Paragraph type="secondary" className="ss-gap-top">Browser notifications: {data.push.configured ? 'set up' : 'not set up yet (the site’s notification keys are missing)'}.</Typography.Paragraph>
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
      await api('/api/messaging/settings', { method: 'PATCH', json: { ...v, quietStart: time(v.quietStart), quietEnd: time(v.quietEnd), helpPhone: v.helpPhone || null, secureLink: v.secureLink || null, smsNumber: v.smsNumber || null, inboundEmail: v.inboundEmail || null } });
      message.success('Saved'); onSaved();
    } catch (e) { message.error(errorText(e, 'Could not save.')); } finally { setSaving(false); }
  };
  return (
    <Form form={form} layout="vertical" onFinish={(v) => void save(v)} disabled={!data.canManage} className="msg-settings-form">
      <Card title="Who the message is from">
        <Form.Item name="displayName" label="Agency name shown in every text" rules={[{ required: true, message: 'Enter the name.' }]} extra="Use the agency’s general name, never the name of a service or program."><Input maxLength={40} /></Form.Item>
        <Form.Item name="helpPhone" label="Phone number for “call us” and HELP replies"><Input maxLength={30} placeholder="(805) 555-0100" /></Form.Item>
        <Form.Item name="secureLink" label="Link in “You have a new secure message”" extra="The sign-in page of the member app. Leave empty until the member app is available."><Input maxLength={300} placeholder="https://" /></Form.Item>
      </Card>
      <Card title="Quiet hours and limits" className="ss-gap-top">
        {!s.capsConfirmed && <Alert type="warning" showIcon className="ss-gap-bottom" title="These defaults are proposals, not confirmed rules." description="The quiet hours (7 p.m. to 9 a.m.) and the limits of 1 text a day and 3 a week come from the product research and still need your counsel’s review. Change them to what your counsel approves, then tick the box below." />}
        <Space size="middle" wrap className="msg-form-row">
          <Form.Item name="quietStart" label="Quiet hours start" extra="In each person’s own time."><TimePicker use12Hours format="h:mm A" minuteStep={15} /></Form.Item>
          <Form.Item name="quietEnd" label="Quiet hours end"><TimePicker use12Hours format="h:mm A" minuteStep={15} /></Form.Item>
          <Form.Item name="capPerDay" label="Most texts to one number in a day" extra="Empty means no limit."><InputNumber min={0} max={50} /></Form.Item>
          <Form.Item name="capPerWeek" label="Most texts to one number in a week"><InputNumber min={0} max={200} /></Form.Item>
          <Form.Item name="maxSmsLength" label="Longest text (characters)"><InputNumber min={70} max={1600} /></Form.Item>
        </Space>
        <Form.Item name="capsConfirmed" valuePropName="checked" label="Our counsel has reviewed these hours and limits"><Switch /></Form.Item>
        <Typography.Paragraph type="secondary">A person’s own quiet hours on their record are used instead when set. Messages written during quiet hours wait and go when quiet hours end, unless staff mark them urgent and give a reason.</Typography.Paragraph>
      </Card>
      <Card title="Wording and ownership" className="ss-gap-top">
        <Form.Item name="freeTextSms" valuePropName="checked" label="Let staff type their own texts" extra="Off: texts use approved templates only. On: staff can type operational notices; anything that looks like a health or identity detail is still stopped."><Switch /></Form.Item>
        <Form.Item name="requireVerified" valuePropName="checked" label="Only text or email a member or helper after someone confirmed the number or address is theirs"><Switch /></Form.Item>
        <Form.Item name="defaultLanguage" label="Language to use when a template has no version in the person’s language"><PicklistInput picklist="language" /></Form.Item>
      </Card>
      <Card title="Reply targets and tidying up" className="ss-gap-top">
        <Space size="middle" wrap className="msg-form-row">
          <Form.Item name="responseTargetMinutes" label="First reply target when a team inbox has none (minutes)" extra="Your agency’s own target. Leave empty for none."><InputNumber min={1} max={43200} /></Form.Item>
          <Form.Item name="autoCloseDays" label="Close conversations waiting on a member after (days)" extra="Leave empty to never close automatically."><InputNumber min={1} max={365} /></Form.Item>
        </Space>
      </Card>
      <Card title="Where replies arrive" className="ss-gap-top">
        <Space size="middle" wrap className="msg-form-row">
          <Form.Item name="smsNumber" label="The agency’s texting number"><Input maxLength={30} placeholder="(805) 555-0100" /></Form.Item>
          <Form.Item name="inboundEmail" label="The agency’s address for replies by email"><Input maxLength={120} placeholder="care@example.org" /></Form.Item>
        </Space>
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
      <Typography.Paragraph type="secondary">A team inbox is a shared queue a group answers together, with its own reply target.</Typography.Paragraph>
      <Table<Queue> rowKey="id" size="small" pagination={false} dataSource={boot?.queues ?? []} loading={!boot} scroll={{ x: 'max-content' }} columns={[
        { title: 'Name', dataIndex: 'name', render: (v: string, row) => <Space>{canEdit ? <Button type="link" className="msg-cell-link" onClick={() => open(row)}>{v}</Button> : v}{row.is_default ? <Tag>Default</Tag> : null}{row.active === false ? <Tag>Not in use</Tag> : null}</Space> },
        { title: 'People who answer', dataIndex: 'member_ids', render: (v: string[] | null) => (v?.length ? v.map((u) => personName(u)).join(', ') : <span className="msg-quiet">Nobody yet</span>) },
        { title: 'New conversations', dataIndex: 'assignment_method', render: (v: string | null) => (v === 'round_robin' ? 'Take turns' : v === 'least_busy' ? 'Fewest open' : 'Someone picks them up') },
        { title: 'First reply target', dataIndex: 'first_response_minutes', render: (v: number | null) => (v ? (v >= 60 ? `${Math.round((v / 60) * 10) / 10} h` : `${v} min`) : <span className="msg-quiet">None</span>) },
      ]} />
      <Drawer title={editing === 'new' ? 'New team inbox' : 'Team inbox'} open={Boolean(editing)} onClose={() => setEditing(null)} size="default" destroyOnHidden
        extra={<Space>{editing && editing !== 'new' && !editing.is_default && can('message_queue.delete') && <Popconfirm title="Delete this team inbox?" description="Its conversations stay and become unassigned to an inbox." okText="Delete" onConfirm={async () => { try { await remove.mutateAsync((editing as Queue).id); setEditing(null); void refresh(); } catch (e) { message.error(errorText(e)); } }}><Button danger icon={<DeleteOutlined />} aria-label="Delete" /></Popconfirm>}<Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save</Button></Space>}>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give it a name.' }]}><Input maxLength={80} /></Form.Item>
          <Form.Item name="description" label="What comes here"><Input.TextArea autoSize maxLength={300} /></Form.Item>
          <Form.Item name="member_ids" label="People who answer"><UserInput multiple /></Form.Item>
          <Form.Item name="assignment_method" label="How new conversations are given out"><PicklistInput picklist="queue_assignment" /></Form.Item>
          <Form.Item name="max_open_per_person" label="Most open conversations per person" extra="People at this number are skipped when taking turns."><InputNumber min={1} max={500} /></Form.Item>
          <Form.Item name="first_response_minutes" label="First reply target (minutes)" extra="A warning shows when a quarter of the time is left, and the conversation is marked overdue after it. Your agency’s own target."><InputNumber min={1} max={43200} /></Form.Item>
          <Form.Item name="categories" label="Categories sent here"><PicklistInput picklist="conversation_category" multiple /></Form.Item>
          <Form.Item name="is_default" label="New conversations come here when no rule matches" valuePropName="checked"><Switch /></Form.Item>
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
    const t = r.then.assign === 'care_manager' ? 'give it to the member’s lead care manager' : r.then.assign === 'user' ? `give it to ${personName(r.then.userId)}` : r.then.assign === 'queue' ? `send it to ${queue ?? 'a team inbox'}` : 'leave it unassigned';
    return `When a new message ${w.length ? `is ${w.join(', ')}` : 'arrives'}: ${t}${r.then.priority ? `, set priority ${r.then.priority}` : ''}${r.then.tags?.length ? `, tag ${r.then.tags.join(', ')}` : ''}.`;
  };
  return (
    <Card title="Who gets new conversations" extra={canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>New rule</Button>}>
      <Typography.Paragraph type="secondary">Rules run in order on a new conversation that nobody owns. The first one that matches is used. If the person chosen is away, the conversation goes to their cover person or back to the team inbox.</Typography.Paragraph>
      <List loading={isLoading} dataSource={data?.rules ?? []} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No rules. New conversations go to the default team inbox." /> }} renderItem={(r) => (
        <List.Item actions={canEdit ? [<Switch key="on" size="small" checked={r.active} aria-label={`${r.name} is on`} onChange={async (next) => { await api(`/api/messaging/rules/${r.id}`, { method: 'PATCH', json: { active: next } }); await refetch(); }} />, <Button key="e" size="small" type="link" onClick={() => open(r)}>Change</Button>,
          <Popconfirm key="d" title="Delete this rule?" okText="Delete" onConfirm={async () => { await api(`/api/messaging/rules/${r.id}`, { method: 'DELETE' }); await refetch(); }}><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Delete rule" /></Popconfirm>] : undefined}>
          <List.Item.Meta title={<Space><Tag>{r.position}</Tag>{r.name}</Space>} description={<Space orientation="vertical" size={0}><span>{describe(r)}</span><span className="msg-quiet">Used {r.matched_count} {r.matched_count === 1 ? 'time' : 'times'}{r.last_matched_at ? `, last ${formatDateTime(r.last_matched_at)}` : ''}</span></Space>} />
        </List.Item>
      )} />
      <Drawer title={editing === 'new' ? 'New rule' : 'Rule'} open={Boolean(editing)} onClose={() => setEditing(null)} size="default" destroyOnHidden extra={<Button type="primary" onClick={() => form.submit()}>Save</Button>}>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the rule a name.' }]}><Input maxLength={120} /></Form.Item>
          <Form.Item name="position" label="Order" extra="Lower numbers run first."><InputNumber min={0} max={1000} /></Form.Item>
          <Typography.Title level={5}>When a new message…</Typography.Title>
          <Form.Item name={['when', 'channels']} label="Comes by"><Select mode="multiple" allowClear placeholder="Any channel" options={[{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }, { value: 'secure', label: 'Secure message' }]} /></Form.Item>
          <Form.Item name={['when', 'keywords']} label="Contains any of these words"><Select mode="tags" placeholder="Type a word and press Enter" open={false} /></Form.Item>
          <Form.Item name={['when', 'languages']} label="The person’s language is"><Select mode="multiple" allowClear placeholder="Any language" options={(picklist('language')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name={['when', 'hasMember']} label="Is from a known member" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name={['when', 'unmatched']} label="Is from a number or address not matched to a record" valuePropName="checked"><Switch /></Form.Item>
          <Typography.Title level={5}>Then…</Typography.Title>
          <Form.Item name={['then', 'assign']} label="Give it to"><Select options={[{ value: 'care_manager', label: 'The member’s lead care manager' }, { value: 'user', label: 'One person' }, { value: 'queue', label: 'A team inbox' }]} /></Form.Item>
          {assign === 'user' && <Form.Item name={['then', 'userId']} label="Person" rules={[{ required: true, message: 'Choose a person.' }]}><UserInput /></Form.Item>}
          {assign === 'queue' && <Form.Item name={['then', 'queueId']} label="Team inbox" rules={[{ required: true, message: 'Choose a team inbox.' }]}><Select options={(boot?.queues ?? []).map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>}
          <Form.Item name={['then', 'priority']} label="Set priority"><PicklistInput picklist="priority" /></Form.Item>
          <Form.Item name={['then', 'tags']} label="Add tags"><Select mode="tags" placeholder="Type a tag and press Enter" open={false} /></Form.Item>
          <Form.Item name="active" label="On" valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Drawer>
    </Card>
  );
}

function OptOuts({ data }: { data: SettingsData }) {
  return (
    <Card title="Numbers and addresses that opted out">
      <Typography.Paragraph type="secondary">A phone number that replies STOP, QUIT, END, REVOKE, OPT OUT, CANCEL or UNSUBSCRIBE gets no more texts, and neither does anyone else who shares that number, until someone replies START from it. One confirmation text is sent. Email addresses appear here after someone uses the unsubscribe link.</Typography.Paragraph>
      <Table size="small" rowKey={(r) => `${r.channel}:${r.address}`} dataSource={data.optOuts} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nobody has opted out" /> }} columns={[
        { title: 'Number or address', dataIndex: 'address', render: (v: string, row) => (row.channel === 'sms' ? formatPhone(v) : v) },
        { title: 'Channel', dataIndex: 'channel', render: (v: string) => (v === 'sms' ? 'Texts' : 'Email') },
        { title: 'When', dataIndex: 'opted_out_at', render: (v: string) => formatDateTime(v) },
        { title: 'How', dataIndex: 'source', render: (v: string | null, row) => (v === 'staff' ? 'Recorded by staff' : v === 'link' ? 'Unsubscribe link' : v === 'simulator' ? `Simulated reply (${row.keyword})` : `Replied ${row.keyword ?? 'STOP'}`) },
      ]} />
    </Card>
  );
}

export function MessagingSetupPage() {
  const { can } = useMeta();
  const { data, isLoading, error, refetch } = useSettings();
  const refresh = useRefreshMessaging();
  if (!can('setup.integrations') && !can('setup.agency') && !can('setup.customize')) return <Result status="403" title="Your role cannot open this part of Setup" subTitle="Ask your agency administrator if you need access." extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;
  if (error) return <Result status="warning" title="This page could not be loaded" subTitle={errorText(error)} extra={<Button onClick={() => void refetch()}>Try again</Button>} />;
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Texting and email</Typography.Title><Typography.Text type="secondary">Connections, the rules every message is checked against, team inboxes and opt-outs.</Typography.Text></div></header>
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
