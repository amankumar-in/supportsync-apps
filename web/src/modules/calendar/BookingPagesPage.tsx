// Online booking pages (at the level of Calendly): which staff and appointment types, instant or by
// request, round robin or collective, booking window and notice, buffers, custom hours, intake
// questions, and what members may change afterwards. Each page has a public link, single-use
// personal links, and numbers on how it is used.
import { BarChartOutlined, CopyOutlined, DeleteOutlined, EditOutlined, LinkOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Tooltip, Card, Checkbox, Col, Drawer, Empty, Form, Input, InputNumber, List, Modal, Radio, Row, Select, Skeleton, Space, Statistic, Switch, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords } from '../../lib/records';
import { cal, errorText, useCalContext } from './api';
import { CalPage, HoursEditor, hoursProblem, RecordSelect, StaffSelect, ZoneSelect } from './shared';
import type { WeekHours } from './types';

interface PageRow { id: string; name: string; slug: string; mode: string; assignment: string; active: boolean; staff_ids: string[]; appointment_type_ids: string[]; url: string }
interface Question { key: string; label: string; type: 'text' | 'textarea' | 'dropdown' | 'checkbox' | 'phone'; required: boolean; options?: string[] }

export function BookingPagesPage() {
  const { boot } = useCalContext();
  const { can } = useMeta();
  const { message } = App.useApp();
  const pages = useQuery({ queryKey: ['cal', 'booking-pages'], queryFn: () => cal<{ pages: PageRow[] }>('/api/calendar/booking-pages') });
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [stats, setStats] = useState<PageRow | null>(null);
  const [linkFor, setLinkFor] = useState<PageRow | null>(null);
  const copy = (text: string) => { void navigator.clipboard.writeText(text); void message.success('Link copied'); };
  const typeName = (id: string) => boot?.appointment_types.find((t) => t.id === id)?.name ?? 'Appointment';
  return (
    <CalPage title="Booking pages" subtitle="Pages where members and referral partners pick a time without calling." extra={can('booking_page.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>New booking page</Button> : null}>
      {pages.error ? <Alert type="error" showIcon title={errorText(pages.error)} /> : pages.isPending ? <Skeleton active /> : pages.data!.pages.length === 0 ? (
        <Empty description="No booking pages yet.">{can('booking_page.create') && <Button type="primary" onClick={() => setEditing('new')}>Create the first one</Button>}</Empty>
      ) : (
        <div className="calf-pages">
          {pages.data!.pages.map((p) => (
            <Card key={p.id} size="small" className="calf-page-card" title={<Space>{p.name}{!p.active && <Tag>Off</Tag>}</Space>}
              actions={[
                <Tooltip key="c" title="Copy the page's link"><Button type="text" icon={<CopyOutlined />} aria-label="Copy link" onClick={() => copy(p.url)} /></Tooltip>,
                <Tooltip key="l" title="Make a single-use link for one person"><Button type="text" icon={<LinkOutlined />} aria-label="Personal link" onClick={() => setLinkFor(p)} /></Tooltip>,
                <Tooltip key="s" title="How it is used"><Button type="text" icon={<BarChartOutlined />} aria-label="Numbers" onClick={() => setStats(p)} /></Tooltip>,
                can('booking_page.edit') ? <Tooltip key="e" title="Edit"><Button type="text" icon={<EditOutlined />} aria-label="Edit" onClick={() => setEditing(p.id)} /></Tooltip> : null,
              ].filter(Boolean)}
            >
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="calf-page-url">{p.url.replace(/^https?:\/\//, '')}</a>
              <Space wrap size={4}>
                <Tag color={p.mode === 'instant' ? 'green' : 'gold'}>{p.mode === 'instant' ? 'Books instantly' : 'Staff approve each request'}</Tag>
                <Tag>{{ one: 'One person', round_robin_availability: 'Round robin, soonest free', round_robin_equal: 'Round robin, shared evenly', collective: 'Everyone together' }[p.assignment] ?? p.assignment}</Tag>
              </Space>
              <Typography.Paragraph type="secondary" className="cal-note">{p.staff_ids.length} {p.staff_ids.length === 1 ? 'person' : 'people'} · {p.appointment_type_ids.map(typeName).join(', ') || 'Any type'}</Typography.Paragraph>
            </Card>
          ))}
        </div>
      )}
      {editing && <PageEditor id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void pages.refetch(); }} />}
      {stats && <StatsDrawer page={stats} onClose={() => setStats(null)} />}
      {linkFor && <PersonalLink page={linkFor} onClose={() => setLinkFor(null)} />}
    </CalPage>
  );
}

/** Stored languages as the two codes the public page understands; older pages may hold the names. A page always offers English. */
const pageLanguages = (value: unknown): string[] => {
  const list = (Array.isArray(value) ? value : []).map((v) => String(v).trim().toLowerCase());
  const codes = new Set(list.map((v) => (v === 'es' || v.startsWith('es-') || v === 'spanish' || v === 'español' || v === 'espanol' ? 'es' : v === 'en' || v.startsWith('en-') || v === 'english' ? 'en' : null)).filter(Boolean));
  return ['en', ...(codes.has('es') ? ['es'] : [])];
};

function PageEditor({ id, onClose, onSaved }: { id: string | null; onClose: () => void; onSaved: () => void }) {
  const { boot, format } = useCalContext();
  const { picklist } = useMeta();
  const { message, modal } = App.useApp();
  const invalidate = useInvalidateRecords();
  const [form] = Form.useForm();
  const record = useQuery({ queryKey: ['record', 'booking_page', id], queryFn: () => api<Record<string, unknown>>(`/api/o/booking_page/${id}`), enabled: Boolean(id) });
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [hours, setHours] = useState<WeekHours | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const loaded = id ? record.data : {};
  const qs: Question[] = questions ?? ((loaded?.questions as Question[] | undefined) ?? []);
  const customHours: WeekHours | null = hours !== undefined ? hours : ((loaded?.custom_hours as WeekHours | null | undefined) && Object.keys(loaded!.custom_hours as object).length ? loaded!.custom_hours as WeekHours : null);
  const opts = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const save = async () => {
    const v = await form.validateFields();
    if (customHours && hoursProblem(customHours)) { void message.error(hoursProblem(customHours)!); return; }
    setSaving(true);
    try {
      // No special hours is stored as null, which means each person's working hours. An empty object would mean no open times at all.
      const body = { ...v, questions: qs, custom_hours: customHours };
      if (id) await api(`/api/o/booking_page/${id}`, { method: 'PATCH', json: body }); else await api('/api/o/booking_page', { json: body });
      invalidate(); void message.success('Booking page saved'); onSaved();
    } catch (e) { void message.error(errorText(e)); } finally { setSaving(false); }
  };
  const remove = () => modal.confirm({ title: 'Delete this booking page?', content: 'Its link stops working. Appointments already booked stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/o/booking_page/${id}`, { method: 'DELETE' }); invalidate(); onSaved(); } });
  if (id && (record.isPending || !loaded)) return <Drawer open onClose={onClose} size={720}><Skeleton active /></Drawer>;
  const initial = { mode: 'instant', assignment: 'one', client_rule: 'anyone', window_days: 30, min_notice_minutes: 240, slot_increment: 30, allow_reschedule: true, allow_cancel: true, show_staff_names: true, active: true, cancel_cutoff_hours: 24, offer_text_consent: true, ...loaded, languages: id ? pageLanguages(loaded?.languages) : ['en', 'es'] };
  return (
    <Drawer open onClose={onClose} size={760} title={id ? 'Edit booking page' : 'New booking page'} destroyOnHidden
      extra={<Space>{id && <Button danger icon={<DeleteOutlined />} onClick={remove}>Delete</Button>}<Button type="primary" loading={saving} onClick={() => void save()}>Save</Button></Space>}>
      <Form form={form} layout="vertical" initialValues={initial} requiredMark="optional">
        <Row gutter={16}>
          <Col xs={24} md={14}><Form.Item name="name" label="Page title" rules={[{ required: true, message: 'Give the page a title.' }]}><Input maxLength={120} placeholder="For example: Book an ECM intake visit" /></Form.Item></Col>
          <Col xs={24} md={10}><Form.Item name="slug" label="Address ending" rules={[{ required: true, message: 'Choose the end of the web address.' }, { pattern: /^[a-z0-9-]{2,60}$/, message: 'Use lowercase letters, numbers and dashes.' }]} extra="The page lives at …/book/your-agency/this-ending"><Input maxLength={60} placeholder="ecm-intake" /></Form.Item></Col>
        </Row>
        <Form.Item name="description" label="What the visitor reads first"><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        <Typography.Title level={5}>Who and what</Typography.Title>
        <Form.Item name="staff_ids" label="Staff who can be booked" rules={[{ required: true, message: 'Choose at least one person.' }]}><StaffSelect multiple placeholder="Choose staff" /></Form.Item>
        <Form.Item name="appointment_type_ids" label="Appointment types offered" rules={[{ required: true, message: 'Choose at least one appointment type.' }]}>
          <Select mode="multiple" options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: `${t.name} · ${t.default_duration} min${t.online_bookable === false ? ' (not marked for online booking)' : ''}` }))} placeholder="Choose types" />
        </Form.Item>
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="assignment" label="When several people can take it"><Select options={opts('booking_assignment').length ? opts('booking_assignment') : [{ value: 'one', label: 'The visitor picks one person' }, { value: 'round_robin_availability', label: 'Round robin: whoever is free soonest' }, { value: 'round_robin_equal', label: 'Round robin: share bookings evenly' }, { value: 'collective', label: 'Everyone together' }]} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="mode" label="Booking"><Radio.Group options={[{ value: 'instant', label: 'Books instantly' }, { value: 'request', label: 'Staff approve each request' }]} /></Form.Item></Col>
        </Row>
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="client_rule" label="Who may book"><Select options={opts('booking_client_rule').length ? opts('booking_client_rule') : [{ value: 'anyone', label: 'Anyone' }, { value: 'new', label: 'New people only' }, { value: 'existing', label: 'Existing members only (personal link)' }]} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="program_id" label="Program"><RecordSelect object="program" placeholder="Program" /></Form.Item></Col>
        </Row>
        <Typography.Title level={5}>When</Typography.Title>
        <Row gutter={16}>
          <Col xs={12} md={6}><Form.Item name="window_days" label="Up to (days ahead)"><InputNumber min={1} max={365} className="ss-full" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="min_notice_minutes" label="Notice (minutes)"><InputNumber min={0} max={20160} step={60} className="ss-full" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="max_per_day" label="Most a day"><InputNumber min={1} max={100} className="ss-full" placeholder="No limit" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="slot_increment" label="Start times every"><Select options={[10, 15, 20, 30, 60].map((m) => ({ value: m, label: `${m} min` }))} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="buffer_before" label="Gap before (min)"><InputNumber min={0} max={240} className="ss-full" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="buffer_after" label="Gap after (min)"><InputNumber min={0} max={240} className="ss-full" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="time_zone" label="Time zone of the hours"><ZoneSelect allowClear placeholder="The agency's" /></Form.Item></Col>
        </Row>
        <Checkbox checked={Boolean(customHours)} onChange={(e) => setHours(e.target.checked ? (boot?.staff.length ? Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, [{ start: '09:00', end: '17:00' }]])) : {}) : null)}>Use special hours for this page (otherwise each person's working hours)</Checkbox>
        {customHours && <div className="ss-gap-top"><HoursEditor value={customHours} onChange={setHours} format={format} /></div>}
        <Typography.Title level={5} className="ss-gap-top">Where</Typography.Title>
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="location_type" label="How the visit happens"><Select allowClear options={opts('event_location_type')} placeholder="From the appointment type" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="site_id" label="Site"><Select allowClear options={(boot?.sites ?? []).map((s) => ({ value: s.id, label: s.name }))} placeholder="Any site" /></Form.Item></Col>
        </Row>
        <Typography.Title level={5}>Questions for the visitor</Typography.Title>
        <Typography.Paragraph type="secondary">Name, email and phone are always asked. Do not ask for diagnoses or other health details here.</Typography.Paragraph>
        <Space wrap className="ss-gap-bottom">
          <Form.Item name="ask_date_of_birth" valuePropName="checked" noStyle><Checkbox>Ask for date of birth</Checkbox></Form.Item>
          <Form.Item name="ask_medi_cal_id" valuePropName="checked" noStyle><Checkbox>Ask for the Medi-Cal ID (CIN)</Checkbox></Form.Item>
          <Form.Item name="ask_health_plan" valuePropName="checked" noStyle><Checkbox>Ask for the health plan</Checkbox></Form.Item>
          <Form.Item name="require_phone" valuePropName="checked" noStyle><Checkbox>Phone number required (we call back)</Checkbox></Form.Item>
          <Form.Item name="offer_text_consent" valuePropName="checked" noStyle><Checkbox>Offer "OK to text me"</Checkbox></Form.Item>
        </Space>
        <Form.Item name="languages" label="Languages the page is offered in" extra="Spanish shows the page's own wording in Spanish. Add Spanish titles and questions under translations if you want your own wording."><Select mode="multiple" options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} /></Form.Item>
        <QuestionsEditor value={qs} onChange={setQuestions} />
        <Typography.Title level={5} className="ss-gap-top">After booking</Typography.Title>
        <Form.Item name="confirmation_message" label="Thank-you message"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} placeholder="Thanks! We will see you then. Call us if anything changes." /></Form.Item>
        <Space wrap>
          <Form.Item name="allow_reschedule" valuePropName="checked" noStyle><Checkbox>Members may move it</Checkbox></Form.Item>
          <Form.Item name="allow_cancel" valuePropName="checked" noStyle><Checkbox>Members may cancel it</Checkbox></Form.Item>
          <Form.Item name="show_staff_names" valuePropName="checked" noStyle><Checkbox>Show staff names on the page</Checkbox></Form.Item>
        </Space>
        <Form.Item name="cancel_cutoff_hours" label="No changes online within (hours of the visit)" className="ss-gap-top"><InputNumber min={0} max={168} /></Form.Item>
        <Form.Item name="active" label="Page is on" valuePropName="checked"><Switch /></Form.Item>
      </Form>
    </Drawer>
  );
}

function QuestionsEditor({ value, onChange }: { value: Question[]; onChange: (q: Question[]) => void }) {
  const set = (i: number, patch: Partial<Question>) => onChange(value.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  return (
    <div className="calf-questions">
      {value.map((q, i) => (
        <Card key={q.key} size="small" className="calf-question">
          <Space wrap className="ss-full">
            <Input value={q.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Question" maxLength={200} aria-label="Question" className="calf-question-label" />
            <Select value={q.type} onChange={(type) => set(i, { type })} options={[{ value: 'text', label: 'Short answer' }, { value: 'textarea', label: 'Paragraph' }, { value: 'dropdown', label: 'Pick one' }, { value: 'checkbox', label: 'Tick box' }, { value: 'phone', label: 'Phone number' }]} aria-label="Answer type" />
            <Checkbox checked={q.required} onChange={(e) => set(i, { required: e.target.checked })}>Required</Checkbox>
            <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove question" onClick={() => onChange(value.filter((_, j) => j !== i))} />
          </Space>
          {q.type === 'dropdown' && <Select mode="tags" className="ss-full ss-gap-top" value={q.options ?? []} onChange={(options) => set(i, { options })} placeholder="Type each choice and press Enter" aria-label="Choices" />}
        </Card>
      ))}
      <Button icon={<PlusOutlined />} onClick={() => onChange([...value, { key: `q${Date.now().toString(36)}`, label: '', type: 'text', required: false }])}>Add a question</Button>
    </div>
  );
}

function StatsDrawer({ page, onClose }: { page: PageRow; onClose: () => void }) {
  const [days, setDays] = useState(90);
  const { data, isPending, error } = useQuery({ queryKey: ['cal', 'booking-stats', page.id, days], queryFn: () => cal<{ bookings: number; waiting_for_approval: number; cancelled: number; rescheduled: number; completed: number; no_show: number; popular_hours: Array<{ hour: number; count: number }>; popular_days: Array<{ day: string; count: number }> }>(`/api/calendar/booking-pages/${page.id}/analytics?days=${days}`) });
  return (
    <Drawer open onClose={onClose} title={`${page.name}: how it is used`} size={520} extra={<Select value={days} onChange={setDays} options={[30, 90, 180, 365].map((d) => ({ value: d, label: `Last ${d} days` }))} aria-label="Period" />}>
      {error ? <Alert type="error" showIcon title={errorText(error)} /> : isPending ? <Skeleton active /> : (
        <>
          <div className="calf-stats">
            {([['bookings', 'Booked'], ['waiting_for_approval', 'Waiting'], ['completed', 'Completed'], ['no_show', 'No-shows'], ['cancelled', 'Cancelled'], ['rescheduled', 'Moved']] as const).map(([k, l]) => <Card key={k} size="small" className="calf-stat"><Statistic title={l} value={data![k]} /></Card>)}
          </div>
          <Typography.Title level={5}>Busiest days</Typography.Title>
          <List size="small" dataSource={data!.popular_days} locale={{ emptyText: 'No bookings yet.' }} renderItem={(d) => <List.Item><span>{d.day}</span><strong>{d.count}</strong></List.Item>} />
          <Typography.Title level={5}>Busiest start times</Typography.Title>
          <List size="small" dataSource={data!.popular_hours} locale={{ emptyText: 'No bookings yet.' }} renderItem={(h) => <List.Item><span>{h.hour % 12 || 12} {h.hour < 12 ? 'AM' : 'PM'}</span><strong>{h.count}</strong></List.Item>} />
        </>
      )}
    </Drawer>
  );
}

function PersonalLink({ page, onClose }: { page: PageRow; onClose: () => void }) {
  const { message } = App.useApp();
  const [memberId, setMemberId] = useState<string | null>(null);
  const [days, setDays] = useState(14);
  const [link, setLink] = useState<{ url: string; expires_at: string } | null>(null);
  const make = async () => { try { setLink(await cal(`/api/calendar/booking-pages/${page.id}/link`, { json: { member_id: memberId, expires_in_days: days } })); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Modal open title="A personal, single-use link" onCancel={onClose} footer={<Button onClick={onClose}>Done</Button>} destroyOnHidden>
      <Typography.Paragraph type="secondary">Send it to one person. With a member chosen, the booking goes straight onto their record instead of creating a new lead. It works once.</Typography.Paragraph>
      <Space orientation="vertical" className="ss-full">
        <RecordSelect object="member" value={memberId} onChange={(v: never) => setMemberId(v)} placeholder="Member (optional)" />
        <Space><span>Expires after</span><InputNumber min={1} max={90} value={days} onChange={(n) => setDays(Number(n ?? 14))} /><span>days</span></Space>
        <Button type="primary" onClick={() => void make()}>Make link</Button>
        {link && <Input.Search readOnly value={link.url} enterButton={<CopyOutlined />} onSearch={() => { void navigator.clipboard.writeText(link.url); void message.success('Link copied'); }} aria-label="Personal link" />}
        {link && <Typography.Text type="secondary">Expires {new Date(link.expires_at).toLocaleDateString('en-US')}.</Typography.Text>}
      </Space>
    </Modal>
  );
}
