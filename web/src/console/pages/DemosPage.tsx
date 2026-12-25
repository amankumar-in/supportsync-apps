// Our own demos: what is coming, what was, and who is waiting for an answer. Precedents: Chili Piper's meeting list and request queue,
// Calendly's scheduled events (the row opens, and the actions of a meeting stand on it).
import { Badge, Button, Descriptions, Drawer, Form, Input, Modal, Radio, Select, Space, Tabs, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { activeAgency } from '../../lib/api';
import { formatDateTime, formatPhone } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { SlotPicker, type Slot } from '../../platform/SlotPicker';
import { slotWords } from '../../platform/slot-words';
import { Icon } from '../../ui/Icon';
import { Page, Status as Tag, type Tone } from '../../ui/Page';
import { capi, useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import '../../styles/demos.css';

interface Demo { wrote: string | null; join: string | null; id: string; status: string; start: string; end: string; host_id: string | null; host: string | null; type: string | null; video: boolean; online: boolean; organization: string | null; name: string | null; email: string | null; phone: string | null; answers: Array<{ label: string; value: string }>; lead_id: string | null; opportunity_id: string | null; opportunity: string | null; stage: string | null; reason: string | null }
interface Message { id: string; at: string; kind: 'demo' | 'message'; subject: string; text: string | null; name: string | null; organization: string | null; email: string | null; phone: string | null; first_name: string | null; last_name: string | null; job_title: string | null; days: string[]; times: string[]; wanted: string | null; lead_id: string; opportunity_id: string | null; answered_at: string | null; answered_by: string | null }
interface Data { time_zone: string; waiting: number; demos: Demo[]; messages: Message[]; people: Array<{ id: string; name: string }>; reasons: Array<{ value: string; label: string }>; types: Array<{ id: string; name: string; default_duration: number }> }
type Who = { first_name?: string; last_name?: string; email?: string; phone?: string; organization?: string; message_id?: string };

const TABS = ['upcoming', 'past', 'requests', 'answered'] as const;
type TabKey = (typeof TABS)[number];
const STATE: Record<string, [string, Tone]> = {
  requested: ['Requested', 'warn'], scheduled: ['Booked', 'info'], confirmed: ['Confirmed', 'good'], checked_in: ['Arrived', 'good'], in_session: ['Under way', 'info'], completed: ['Held', 'good'], no_show: ['Missed', 'bad'],
  cancelled_by_member: ['Canceled by them', 'none'], cancelled_by_agency: ['Canceled by us', 'none'],
};
const OPEN_STATES = ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'];
const started = (d: Demo) => new Date(d.start).getTime() <= Date.now();
const state = (d: Demo): [string, Tone] => (OPEN_STATES.includes(d.status) && new Date(d.end).getTime() < Date.now() ? ['Not marked', 'warn'] : STATE[d.status] ?? [d.status, 'none']);
const contactLine = (name: string | null, organization: string | null) => <><strong>{organization || name || 'Unknown'}</strong>{organization && name && <><br /><Typography.Text type="secondary">{name}</Typography.Text></>}</>;

export function DemosPage() {
  const [params, setParams] = useSearchParams();
  const tab: TabKey = TABS.find((t) => t === params.get('tab')) ?? 'upcoming';
  const query = useConsole<Data>(['demos', tab], `/api/console/demos?tab=${tab}`);
  const operator = useOperator().data;
  const [demo, setDemo] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [booking, setBooking] = useState<Who | null>(null);
  const toSales = useSalesLink();
  return (
    <Page>
      <PageHead title="Demos" actions={<Space wrap>{operator?.keys.includes('sales.settings') && <Link to="/console/demo-hours"><Button>Demo hours</Button></Link>}<Button type="primary" icon={<Icon name="plus" />} onClick={() => setBooking({})}>New demo</Button></Space>} />
      <Tabs activeKey={tab} onChange={(key) => setParams({ tab: key }, { replace: true })} items={[
        { key: 'upcoming', label: 'Upcoming' }, { key: 'past', label: 'Past' },
        { key: 'requests', label: <>Requests and messages <Badge count={query.data?.waiting ?? 0} /></> }, { key: 'answered', label: 'Answered' },
      ]} />
      {toSales.problem && <Problem error={toSales.problem} />}
      <QueryState query={query}>{(d) => (
        <>
          {(tab === 'upcoming' || tab === 'past') && (
            <DataTable<Demo> rowKey="id" cards={['Organization', 'When', 'With', 'Status']} pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: (r) => setDemo(r.id) }} dataSource={d.demos} scroll={{ x: 'max-content' }} locale={{ emptyText: tab === 'upcoming' ? 'No upcoming demos' : 'No past demos' }}
              columns={[
                { title: 'Organization', render: (_, r) => contactLine(r.name, r.organization) },
                { title: 'When', render: (_, r) => formatDateTime(r.start) },
                { title: 'Kind', dataIndex: 'type' },
                { title: 'With', render: (_, r) => r.host ?? 'Nobody' },
                { title: 'Status', render: (_, r) => { const [label, tone] = state(r); return <Tag tone={tone}>{label}</Tag>; } },
              ]} />
          )}
          {(tab === 'requests' || tab === 'answered') && (
            <DataTable<Message> rowKey="id" cards={['Organization', 'Received', 'Asks for']} pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: (r) => setMessage(r.id) }} dataSource={d.messages} scroll={{ x: 'max-content' }} locale={{ emptyText: tab === 'requests' ? 'No requests waiting' : 'No answered requests' }}
              columns={[
                { title: 'Organization', render: (_, r) => contactLine(r.name, r.organization) },
                { title: 'Asks for', render: (_, r) => <Tag tone={r.kind === 'demo' ? 'info' : 'none'}>{r.kind === 'demo' ? 'Demo' : 'Answer'}</Tag> },
                { title: 'Message', render: (_, r) => <Typography.Paragraph ellipsis={{ rows: 2 }} className="demo-said">{r.text ?? r.subject}</Typography.Paragraph> },
                { title: 'Received', render: (_, r) => formatDateTime(r.at) },
                ...(tab === 'answered' ? [{ title: 'Answered', render: (_: unknown, r: Message) => <>{formatDateTime(r.answered_at)}<br /><Typography.Text type="secondary">{r.answered_by}</Typography.Text></> }] : []),
              ]} />
          )}
          {demo && d.demos.some((x) => x.id === demo) && <DemoDrawer demo={d.demos.find((x) => x.id === demo)!} data={d} toSales={toSales.open} onClose={() => setDemo(null)} />}
          {message && d.messages.some((x) => x.id === message) && <MessageDrawer message={d.messages.find((x) => x.id === message)!} toSales={toSales.open} onBook={(who) => { setMessage(null); setBooking(who); }} onClose={() => setMessage(null)} />}
          {booking && <NewDemoDrawer who={booking} data={d} onClose={() => setBooking(null)} />}
        </>
      )}</QueryState>
    </Page>
  );
}

/** Opens a record in the sales workspace, letting the Operator in first as far as their console role allows. */
function useSalesLink() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const open = async (path: string) => {
    try {
      const { id } = await capi<{ id: string }>('/api/console/demos/enter', { json: {} });
      activeAgency.set(id);
      client.removeQueries({ queryKey: ['meta'] });
      navigate(path);
    } catch (e) { setProblem((e as Error).message); }
  };
  return { open, problem };
}

function DemoDrawer({ demo, data, toSales, onClose }: { demo: Demo; data: Data; toSales: (path: string) => Promise<void>; onClose: () => void }) {
  const { save, busy, problem, clear } = useSave();
  const operator = useOperator().data;
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'move'>('view');
  const [asking, setAsking] = useState<'cancel' | 'reassign' | null>(null);
  const [form] = Form.useForm();
  const open = OPEN_STATES.includes(demo.status);
  const act = async (path: string, json: unknown, done: string) => { if (await save(`/api/console/demos/${demo.id}/${path}`, 'POST', json, done)) { setAsking(null); return true; } return false; };
  const agency = async () => { const made = await save<{ request_id: string }>(`/api/console/demos/${demo.id}/agency`, 'POST', {}, ''); if (made) navigate(`/console/agencies/new?request=${made.request_id}`); };
  const [label, tone] = state(demo);
  return (
    <Drawer open size={640} title={demo.organization ?? demo.name ?? 'Demo'} onClose={onClose} extra={<Tag tone={tone}>{label}</Tag>}>
      <Problem error={asking ? null : problem} />
      {mode === 'move' ? (
        <MoveDemo demo={demo} tz={data.time_zone} busy={busy} onBack={() => setMode('view')} onMove={async (start) => { if (await act('move', { start }, 'Demo moved')) onClose(); }} />
      ) : (
        <>
          {open && (
            <Space wrap className="ss-gap-bottom">
              {/* From ten minutes before, as for every video visit. */}
              {demo.video && demo.join && Date.now() >= Date.parse(demo.start) - 10 * 60_000 && <Button type="primary" href={demo.join} target="_blank" rel="noopener noreferrer">Start video</Button>}
              {!started(demo) && demo.status !== 'confirmed' && <Button type="primary" loading={busy} onClick={() => void act('mark', { as: 'confirm' }, 'Demo confirmed')}>Confirm</Button>}
              {started(demo) && <><Button type="primary" loading={busy} onClick={() => void act('mark', { as: 'held' }, 'Marked as held')}>Held</Button><Button loading={busy} onClick={() => void act('mark', { as: 'missed' }, 'Marked as missed')}>Missed</Button></>}
              <Button onClick={() => { clear(); setMode('move'); }}>Move</Button>
              <Button onClick={() => { clear(); setAsking('reassign'); }}>Reassign</Button>
              <Button onClick={() => { clear(); setAsking('cancel'); }}>Cancel demo</Button>
            </Space>
          )}
          <Descriptions column={1} size="small" bordered items={[
            { key: 'when', label: 'When', children: formatDateTime(demo.start) },
            { key: 'kind', label: 'Kind', children: `${demo.type ?? 'Demo'}${demo.video ? ', video' : ''}` },
            { key: 'with', label: 'With', children: demo.host ?? 'Nobody' },
            { key: 'name', label: 'Contact', children: demo.name ?? 'Not recorded' },
            { key: 'email', label: 'Email', children: demo.email ? <a href={`mailto:${demo.email}`}>{demo.email}</a> : 'Not recorded' },
            { key: 'phone', label: 'Phone', children: demo.phone ? formatPhone(demo.phone) : 'Not recorded' },
            ...(demo.wrote ? [{ key: 'wrote', label: 'Website request', children: demo.wrote }] : []),
            ...demo.answers.map((a) => ({ key: a.label, label: a.label, children: a.value })),
            ...(demo.reason ? [{ key: 'why', label: 'Cancellation note', children: demo.reason }] : []),
          ]} />
          <Space wrap className="ss-gap-top">
            {demo.opportunity_id && <Button onClick={() => void toSales(`/o/opportunity/${demo.opportunity_id}`)}>Open opportunity</Button>}
            {demo.lead_id && !demo.opportunity_id && <Button onClick={() => void toSales(`/o/lead/${demo.lead_id}`)}>Open lead</Button>}
            {demo.opportunity_id && operator?.keys.includes('tenants.manage') && <Button loading={busy} onClick={() => void agency()}>New demo agency</Button>}
          </Space>
        </>
      )}
      <Modal open={asking === 'reassign'} title="Reassign demo" okText="Reassign" confirmLoading={busy} onCancel={() => setAsking(null)} onOk={() => form.submit()} destroyOnHidden>
        <Problem error={problem} />
        <Form form={form} layout="vertical" preserve={false} initialValues={{ staff_id: undefined }} onFinish={(v: { staff_id: string }) => void act('reassign', v, 'Demo reassigned')}>
          <Form.Item name="staff_id" label="Who gives it" rules={[{ required: true, message: 'Who gives it is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={data.people.filter((p) => p.id !== demo.host_id).map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        </Form>
      </Modal>
      <Modal open={asking === 'cancel'} title="Cancel demo" okText="Cancel demo" cancelText="Keep it" okButtonProps={{ danger: true }} confirmLoading={busy} onCancel={() => setAsking(null)} onOk={() => form.submit()} destroyOnHidden>
        <Problem error={problem} />
        <p>{demo.email ? `An email says the demo is canceled: ${demo.email}` : 'No email address is on file, so nobody is told.'}</p>
        <Form form={form} layout="vertical" preserve={false} initialValues={{ by: 'them' }} onFinish={async (v) => { if (await act('cancel', v, 'Demo canceled')) onClose(); }}>
          <Form.Item name="by" label="Who canceled" required><Radio.Group optionType="button" options={[{ value: 'them', label: 'They did' }, { value: 'us', label: 'We did' }]} /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select options={data.reasons} /></Form.Item>
          <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
        </Form>
      </Modal>
    </Drawer>
  );
}

const slotsFrom = (query: string) => (from: string, to: string) => capi<{ slots: Slot[] }>(`/api/console/demos/slots?${query}&from=${from}&to=${to}`).then((r) => r.slots);

function MoveDemo({ demo, tz, busy, onBack, onMove }: { demo: Demo; tz: string; busy: boolean; onBack: () => void; onMove: (start: string) => Promise<void> }) {
  const [picked, setPicked] = useState<Slot | null>(null);
  return (
    <>
      <p>Now {formatDateTime(demo.start)}. {demo.email ? 'The new time goes to them by email.' : 'No email address is on file, so nobody is told.'}</p>
      <SlotPicker queryKey={['console', 'demo-slots', demo.id]} load={slotsFrom(`demo_id=${demo.id}`)} tz={tz} picked={picked} onPick={setPicked}
        action={<Space><Button onClick={onBack}>Back</Button><Button type="primary" disabled={!picked} loading={busy} onClick={() => picked && void onMove(picked.start)}>Move demo</Button></Space>} />
    </>
  );
}

function MessageDrawer({ message, toSales, onBook, onClose }: { message: Message; toSales: (path: string) => Promise<void>; onBook: (who: Who) => void; onClose: () => void }) {
  const { save, busy, problem } = useSave();
  const who: Who = { first_name: message.first_name ?? '', last_name: message.last_name ?? '', email: message.email ?? '', phone: message.phone ?? '', organization: message.organization ?? '', message_id: message.answered_at ? undefined : message.id };
  return (
    <Drawer open size={640} title={message.organization ?? message.name ?? 'Message'} onClose={onClose}>
      <Problem error={problem} />
      <Space wrap className="ss-gap-bottom">
        <Button type="primary" onClick={() => onBook(who)}>Book a demo</Button>
        {!message.answered_at && <Button loading={busy} onClick={async () => { if (await save(`/api/console/demos/messages/${message.id}/answered`, 'POST', {}, 'Marked as answered')) onClose(); }}>Mark as answered</Button>}
        <Button onClick={() => void toSales(`/o/lead/${message.lead_id}`)}>Open lead</Button>
        {message.opportunity_id && <Button onClick={() => void toSales(`/o/opportunity/${message.opportunity_id}`)}>Open opportunity</Button>}
      </Space>
      {message.text && <Typography.Paragraph className="demo-message">{message.text}</Typography.Paragraph>}
      <Descriptions column={1} size="small" bordered items={[
        { key: 'name', label: 'Contact', children: message.name ?? 'Not recorded' },
        { key: 'title', label: 'Job title', children: message.job_title ?? 'Not recorded' },
        { key: 'email', label: 'Email', children: message.email ? <a href={`mailto:${message.email}`}>{message.email}</a> : 'Not recorded' },
        { key: 'phone', label: 'Phone', children: message.phone ? formatPhone(message.phone) : 'Not recorded' },
        ...(message.wanted ? [{ key: 'wanted', label: 'Time they tried to book', children: formatDateTime(message.wanted) }] : []),
        { key: 'at', label: 'Received', children: formatDateTime(message.at) },
      ]} />
    </Drawer>
  );
}

function NewDemoDrawer({ who, data, onClose }: { who: Who; data: Data; onClose: () => void }) {
  const { save, busy, problem } = useSave();
  const [form] = Form.useForm();
  const [picked, setPicked] = useState<Slot | null>(null);
  const type = Form.useWatch('type_id', form) as string | undefined ?? data.types[0]?.id;
  const staff = Form.useWatch('staff_id', form) as string | undefined;
  const book = async () => {
    const values = await form.validateFields().catch(() => null) as Record<string, unknown> | null;
    if (values && picked && await save('/api/console/demos', 'POST', { ...values, start: picked.start, message_id: who.message_id }, 'Demo booked')) onClose();
  };
  const time = picked ? slotWords(picked, data.time_zone, 'en', '12h') : null;
  // What the visitor asked for stands above the form of whoever sets the time.
  const asked = who.message_id ? data.messages.find((m) => m.id === who.message_id) ?? null : null;
  return (
    <Drawer open size={720} title="New demo" onClose={onClose}>
      <Problem error={problem} />
      {asked && (asked.text || asked.job_title || asked.days.length > 0 || asked.times.length > 0 || asked.wanted) && <Descriptions size="small" column={1} className="ss-gap-bottom" items={[
        ...(asked.text ? [{ key: 'text', label: 'They wrote', children: asked.text }] : []), ...(asked.job_title ? [{ key: 'title', label: 'Job title', children: asked.job_title }] : []),
        ...(asked.days.length || asked.times.length ? [{ key: 'suits', label: 'Times that suit', children: [...asked.days, ...asked.times].join(', ') }] : []),
        ...(asked.wanted ? [{ key: 'wanted', label: 'Time they tried to book', children: formatDateTime(asked.wanted) }] : []),
      ]} />}
      <Form form={form} layout="vertical" initialValues={{ ...who, type_id: data.types[0]?.id, language: 'en' }}>
        <div className="demo-fields">
          <Form.Item name="first_name" label="First name" rules={[{ required: true, whitespace: true, message: 'First name is required.' }]}><Input maxLength={80} /></Form.Item>
          <Form.Item name="last_name" label="Last name"><Input maxLength={80} /></Form.Item>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Email is required.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="phone" label="Phone"><Input maxLength={30} /></Form.Item>
          <Form.Item name="organization" label="Organization"><Input maxLength={200} /></Form.Item>
          <Form.Item name="language" label="Language of the email" rules={[{ required: true, message: 'Language is required.' }]}><Select options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} /></Form.Item>
          <Form.Item name="type_id" label="Kind" rules={[{ required: true, message: 'Kind is required.' }]}><Select options={data.types.map((t) => ({ value: t.id, label: `${t.name}, ${t.default_duration} minutes` }))} onChange={() => setPicked(null)} /></Form.Item>
          <Form.Item name="staff_id" label="Who gives it"><Select allowClear placeholder="Whoever is free" options={data.people.map((p) => ({ value: p.id, label: p.name }))} onChange={() => setPicked(null)} /></Form.Item>
        </div>
      </Form>
      {type && <SlotPicker key={`${type}:${staff ?? ''}`} queryKey={['console', 'demo-slots', 'new', type, staff ?? '']} load={slotsFrom(`type_id=${type}${staff ? `&staff_id=${encodeURIComponent(staff)}` : ''}`)} tz={data.time_zone} picked={picked} onPick={setPicked}
        action={<Button type="primary" disabled={!time} loading={busy} onClick={() => void book()}>Book demo</Button>} />}
    </Drawer>
  );
}
