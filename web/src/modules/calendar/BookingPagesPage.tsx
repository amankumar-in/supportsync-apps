// Online booking pages (at the level of Calendly): which staff and appointment types, instant or by
// request, round robin or collective, booking window and notice, buffers, custom hours, intake
// questions, and what members may change afterwards. Each page has a public link, single-use
// personal links, and numbers on how it is used.
import { useOpened } from '../../lib/opened';
import { Link, Navigate, useSearchParams } from 'react-router';
import { PersonalLink } from './PersonalLink';
import { CopyOutlined, DeleteOutlined, EllipsisOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Tooltip, Card, Checkbox, Col, Collapse, Drawer, Dropdown, Empty, Form, Input, InputNumber, List, Radio, Row, Select, Skeleton, Space, Statistic, Switch, Tag, Typography, Flex } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { EmbedDialog } from './EmbedDialog';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { cal, errorText, useCalContext } from './api';
import { CalPage, HoursEditor, hoursProblem, RecordSelect, StaffSelect, ZoneSelect } from './shared';
import type { WeekHours } from './types';
import { BookingSpanish, type SpanishWords } from './BookingSpanish';
import { GuestReminders, RoutingEditor, type GuestReminder, type Routing } from './BookingRouting';

interface PageRow { id: string; name: string; slug: string; mode: string; assignment: string; active: boolean; staff_ids: string[]; appointment_type_ids: string[]; url: string }
export interface Question { key: string; label: string; type: 'text' | 'textarea' | 'dropdown' | 'multiselect' | 'checkbox' | 'phone'; required: boolean; options?: string[]; before?: boolean }

const ASSIGNMENT: Record<string, string> = { one: 'One person', round_robin_availability: 'Round robin, soonest free', round_robin_equal: 'Round robin, shared evenly', collective: 'Everyone together' };

export function BookingPagesPage() {
  const { boot } = useCalContext();
  const { can } = useMeta(); const may = (action: string) => can(`booking_page.${action}`) && can('scheduling.manage_others');
  const { message } = App.useApp();
  const pages = useQuery({ queryKey: ['cal', 'booking-pages'], queryFn: () => cal<{ pages: PageRow[] }>('/api/calendar/booking-pages') });
  // A link to one booking page opens its form here (`recordPath`).
  const [asked, setAsked] = useSearchParams(); const want = asked.get('page'); const [editing, setEditingTo] = useState<string | 'new' | null>(null);
  const setEditing = (to: string | 'new' | null) => { setEditingTo(to); if (!to && asked.has('page')) setAsked((now) => { const next = new URLSearchParams(now); next.delete('page'); return next; }, { replace: true }); };
  const found = pages.data?.pages; const mayEdit = may('edit');
  useEffect(() => {
    if (!want || !found || !mayEdit) return;
    if (found.some((p) => p.id === want)) setEditingTo(want);
    else { void message.warning('This booking page was deleted or does not exist.'); setAsked((now) => { const next = new URLSearchParams(now); next.delete('page'); return next; }, { replace: true }); }
  }, [want, found, mayEdit, message, setAsked]);
  const [stats, setStats] = useState<PageRow | null>(null);
  const [linkFor, setLinkFor] = useState<PageRow | null>(null);
  const [embed, setEmbed] = useState<PageRow | null>(null);
  const copy = (text: string) => { void navigator.clipboard.writeText(text); void message.success('Link copied'); };
  const typeName = (id: string) => boot?.appointment_types.find((t) => t.id === id)?.name ?? 'Appointment';
  return (
    <CalPage title="Booking pages" extra={may('create') ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>New booking page</Button> : null}>
      {pages.error ? <Alert type="error" showIcon title={errorText(pages.error)} /> : pages.isPending ? <Skeleton active /> : pages.data!.pages.length === 0 ? (
        <Empty description="No booking pages yet">{may('create') && <Button type="primary" onClick={() => setEditing('new')}>New booking page</Button>}</Empty>
      ) : (
        <DataTable<PageRow> size="middle" rowKey="id" pagination={false} scroll={{ x: 900 }} dataSource={pages.data!.pages} opens={may('edit') ? { run: (p) => setEditing(p.id) } : null}
          columns={[
            { title: 'Name', dataIndex: 'name', render: (_, p) => <Space size={8}><Typography.Text strong>{p.name}</Typography.Text>{!p.active && <Tag>Off</Tag>}</Space> },
            { title: 'Link', dataIndex: 'url', render: (_, p) => <Space size={4}><a href={p.url} target="_blank" rel="noopener noreferrer">{new URL(p.url, window.location.origin).pathname}</a><Tooltip title="Copy link"><Button type="text" size="small" icon={<CopyOutlined />} aria-label={`Copy link to ${p.name}`} onClick={() => copy(p.url)} /></Tooltip></Space> },
            { title: 'Appointment types', key: 'types', render: (_, p) => (p.appointment_type_ids ?? []).map(typeName).join(', ') || (p.active ? <Tag color="error">Nothing to book</Tag> : 'None') },
            { title: 'Staff', key: 'staff', render: (_, p) => (p.staff_ids ?? []).length },
            { title: 'Assignment', dataIndex: 'assignment', render: (v: string) => ASSIGNMENT[v] ?? v },
            { title: 'Booking', dataIndex: 'mode', render: (v: string) => (v === 'instant' ? 'Instant' : 'Approval required') },
            { title: '', key: 'more', width: 56, render: (_, p) => <Dropdown trigger={['click']} menu={{ items: [
              ...(may('edit') ? [{ key: 'edit', label: 'Edit', onClick: () => setEditing(p.id) }] : []),
              { key: 'link', label: 'Create personal link', onClick: () => setLinkFor(p) }, { key: 'embed', label: 'Embed', onClick: () => setEmbed(p) }, { key: 'stats', label: 'Usage', onClick: () => setStats(p) }, { key: 'record', label: <Link to={`/o/booking_page/${p.id}?record=1`}>All fields and files</Link> },
            ] }}><Button type="text" size="small" icon={<EllipsisOutlined />} aria-label={`Actions for ${p.name}`} /></Dropdown> },
          ]} />
      )}
      {/* Who may only read a booking page reads it on the general page, as before. */}
      {want && !may('edit') && <Navigate replace to={`/o/booking_page/${want}?record=1`} />}
      {editing && <PageEditor id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void pages.refetch(); }} />}
      {stats && <StatsDrawer page={stats} onClose={() => setStats(null)} />}
      {embed && <EmbedDialog page={embed} onClose={() => setEmbed(null)} />}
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

const STANDARD_REMINDERS: GuestReminder[] = [{ minutes: 1440, channel: 'email' }, { minutes: 60, channel: 'sms' }];

interface MemberRules { appointment_type_ids?: string[] | null; staff_ids?: string[] | null; min_notice_minutes?: number | null }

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
  const asOpened = useOpened(record.data);
  const [routing, setRouting] = useState<Routing | null>(null);
  const [reminders, setReminders] = useState<GuestReminder[] | null>(null);
  const [spanish, setSpanish] = useState<SpanishWords | null>(null); const languages = Form.useWatch('languages', form) as string[] | undefined;
  const typeIds = Form.useWatch('appointment_type_ids', form) as string[] | undefined;
  const staffIds = Form.useWatch('staff_ids', form) as string[] | undefined; const mode = Form.useWatch('mode', form) as string | undefined;
  // Confirming right away needs a proven email or phone, so the box is ticked and stays so.
  useEffect(() => { if (mode === 'instant') form.setFieldValue('verify_contact', true); }, [mode, form]); const assignment = Form.useWatch('assignment', form) as string | undefined;
  const [weights, setWeights] = useState<Record<string, number> | null>(null);
  const [memberRules, setMemberRules] = useState<MemberRules | null>(null);
  const loaded = id ? record.data : {};
  const weightsNow = weights ?? ((loaded?.staff_weights as Record<string, number> | null | undefined) ?? {});
  const memberNow: MemberRules = memberRules ?? ((loaded?.member_rules as MemberRules | null | undefined) ?? {});
  const qs: Question[] = questions ?? ((loaded?.questions as Question[] | undefined) ?? []);
  const rules: Routing = routing ?? ((loaded?.routing as Routing | null | undefined) ?? { rules: [], otherwise: { to: 'any' } });
  const words: SpanishWords = spanish ?? (loaded?.translations as { es?: SpanishWords } | null | undefined)?.es ?? {};
  const remind: GuestReminder[] = reminders ?? ((loaded?.guest_reminders as GuestReminder[] | null | undefined) ?? STANDARD_REMINDERS);
  const customHours: WeekHours | null = hours !== undefined ? hours : ((loaded?.custom_hours as WeekHours | null | undefined) && Object.keys(loaded!.custom_hours as object).length ? loaded!.custom_hours as WeekHours : null);
  const opts = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const save = async () => {
    const v = await form.validateFields();
    if (customHours && hoursProblem(customHours)) { void message.error(hoursProblem(customHours)!); return; }
    setSaving(true);
    try {
      // No special hours is stored as null, which means each person's working hours. An empty object would mean no open times at all.
      const body = { ...v, questions: qs, custom_hours: customHours, translations: { ...(loaded?.translations as object | null | undefined), es: words }, routing: qs.some((q) => q.before) ? rules : null, guest_reminders: remind, staff_weights: weightsNow, member_rules: memberNow };
      if (id) await api(`/api/o/booking_page/${id}`, { method: 'PATCH', json: asOpened(body) }); else await api('/api/o/booking_page', { json: body });
      invalidate(); void message.success('Booking page saved'); onSaved();
    } catch (e) { void message.error(errorText(e)); } finally { setSaving(false); }
  };
  const remove = () => modal.confirm({ title: 'Delete this booking page?', content: 'Its link stops working. Appointments already booked stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/o/booking_page/${id}`, { method: 'DELETE' }); invalidate(); onSaved(); } });
  if (id && (record.isPending || !loaded)) return <Drawer open onClose={onClose} size={720}><Skeleton active /></Drawer>;
  const initial = { mode: 'instant', assignment: 'one', client_rule: 'anyone', window_days: 30, min_notice_minutes: 240, slot_increment: 30, allow_reschedule: true, allow_cancel: true, show_staff_names: true, active: false, access: 'public', cancel_cutoff_hours: 24, offer_text_consent: true, follow_up_hours: 2, ...loaded, languages: id ? pageLanguages(loaded?.languages) : ['en', 'es'] };
  return (
    <Drawer open onClose={onClose} size={760} title={id ? 'Edit booking page' : 'New booking page'} destroyOnHidden
      extra={id ? <Button danger icon={<DeleteOutlined />} onClick={remove}>Delete</Button> : null}
      footer={<Flex justify="flex-end" gap={8}><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={saving} onClick={() => void save()}>{id ? 'Save' : 'Create booking page'}</Button></Flex>}>
      <Form form={form} layout="vertical" initialValues={initial}>
        <Row gutter={16}>
          <Col xs={24} md={14}><Form.Item name="name" label="Page title" rules={[{ required: true, message: 'Page title is required.' }]}><Input maxLength={120} placeholder="ECM intake visit" /></Form.Item></Col>
          <Col xs={24} md={10}><Form.Item name="slug" label="URL ending" rules={[{ required: true, message: 'URL ending is required.' }, { pattern: /^[a-z0-9-]{3,60}$/, message: 'Enter lowercase letters, numbers, and dashes.' }]}><Input maxLength={60} placeholder="ecm-intake" /></Form.Item></Col>
        </Row>
        <Form.Item name="description" label="Introduction"><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        <Typography.Title level={5}>Staff and types</Typography.Title>
        <Form.Item name="staff_ids" label="Staff" rules={[{ required: true, message: 'Staff is required.' }]}><StaffSelect multiple placeholder="Select staff" /></Form.Item>
        <Form.Item name="appointment_type_ids" label="Appointment types" rules={[{ required: true, message: 'Appointment types is required.' }]}>
          <Select mode="multiple" options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, disabled: !t.online_bookable && !((loaded?.appointment_type_ids as string[] | undefined) ?? []).includes(t.id), label: `${t.name} · ${t.default_duration} min${t.online_bookable ? '' : ' (Online booking is off)'}` }))} placeholder="Select types" />
        </Form.Item>
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="assignment" required label="Assignment"><Select options={opts('booking_assignment').length ? opts('booking_assignment') : [{ value: 'one', label: 'Visitor chooses' }, { value: 'round_robin_availability', label: 'Round robin · soonest free' }, { value: 'round_robin_equal', label: 'Round robin · even split' }, { value: 'collective', label: 'Everyone together' }]} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="mode" required label="Booking mode"><Radio.Group options={[{ value: 'instant', label: 'Instant booking' }, { value: 'request', label: 'Approval required' }]} /></Form.Item></Col>
        </Row>
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="client_rule" required label="Eligibility"><Select options={opts('booking_client_rule').length ? opts('booking_client_rule') : [{ value: 'anyone', label: 'Anyone' }, { value: 'new', label: 'New only' }, { value: 'existing', label: 'Existing members (personal link)' }]} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="access" required label="Who can open it"><Select options={opts('booking_access')} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="program_id" label="Program"><RecordSelect object="program" placeholder="Program" /></Form.Item></Col>
        </Row>
        {assignment?.startsWith('round_robin') && (staffIds?.length ?? 0) > 1 && <Form.Item label="Priority" extra="A higher number gets more bookings."><div className="calf-weights">{staffIds!.map((id) => <label key={id}><span>{boot?.staff.find((s) => s.id === id)?.name}</span><InputNumber min={1} max={10} value={weightsNow[id] ?? 1} onChange={(n) => setWeights({ ...weightsNow, [id]: Number(n ?? 1) })} /></label>)}</div></Form.Item>}
        <Collapse ghost size="small" className="ss-gap-bottom" items={[{ key: 'm', label: 'Different rules for existing members', children: (
          <Row gutter={16}>
            <Col xs={24} md={12}><Form.Item label="Appointment types"><Select mode="multiple" allowClear placeholder="All on this page" value={memberNow.appointment_type_ids ?? []} onChange={(v) => setMemberRules({ ...memberNow, appointment_type_ids: v })} options={(boot?.appointment_types ?? []).filter((x) => typeIds?.includes(x.id)).map((x) => ({ value: x.id, label: x.name }))} /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item label="Staff"><Select mode="multiple" allowClear placeholder="All on this page" value={memberNow.staff_ids ?? []} onChange={(v) => setMemberRules({ ...memberNow, staff_ids: v })} options={(boot?.staff ?? []).filter((x) => staffIds?.includes(x.id)).map((x) => ({ value: x.id, label: x.name }))} /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item label="Minimum notice (minutes)"><InputNumber min={0} max={20160} step={60} className="ss-full" placeholder="Same as others" value={memberNow.min_notice_minutes ?? null} onChange={(n) => setMemberRules({ ...memberNow, min_notice_minutes: n })} /></Form.Item></Col>
          </Row>) }]} />
        <Typography.Title level={5}>Availability</Typography.Title>
        <Row gutter={16}>
          <Col xs={12} md={6}><Form.Item name="window_days" label="Booking window (days)"><InputNumber min={1} max={365} className="ss-full" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="min_notice_minutes" label="Minimum notice (minutes)"><InputNumber min={0} max={20160} step={60} className="ss-full" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="max_per_day" label="Maximum per day"><InputNumber min={1} max={100} className="ss-full" placeholder="No limit" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="slot_increment" label="Start time interval"><Select options={[10, 15, 20, 30, 60].map((m) => ({ value: m, label: `${m} min` }))} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="buffer_before" label="Buffer before (min)"><InputNumber min={0} max={240} className="ss-full" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="buffer_after" label="Buffer after (min)"><InputNumber min={0} max={240} className="ss-full" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="time_zone" label="Time zone"><ZoneSelect allowClear placeholder="Agency default" /></Form.Item></Col>
        </Row>
        <Checkbox checked={Boolean(customHours)} onChange={(e) => setHours(e.target.checked ? (boot?.staff.length ? Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, [{ start: '09:00', end: '17:00' }]])) : {}) : null)}>Use custom hours (otherwise each person’s working hours)</Checkbox>
        {customHours && <div className="ss-gap-top"><HoursEditor value={customHours} onChange={setHours} format={format} /></div>}
        <Typography.Title level={5} className="ss-gap-top">Location</Typography.Title>
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="location_type" label="Location type"><Select allowClear options={opts('event_location_type')} placeholder="Appointment type default" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="site_id" label="Site"><Select allowClear options={(boot?.sites ?? []).map((s) => ({ value: s.id, label: s.name }))} placeholder="Any site" /></Form.Item></Col>
        </Row>
        <Typography.Title level={5}>Questions</Typography.Title>
        <Typography.Paragraph type="secondary">Name, email, and phone are always asked. Don’t ask for diagnoses or other health details.</Typography.Paragraph>
        <Space wrap className="ss-gap-bottom">
          <Form.Item name="ask_date_of_birth" valuePropName="checked" noStyle><Checkbox>Ask for date of birth</Checkbox></Form.Item>
          <Form.Item name="ask_medi_cal_id" valuePropName="checked" noStyle><Checkbox>Ask for the Medi-Cal ID (CIN)</Checkbox></Form.Item>
          <Form.Item name="ask_health_plan" valuePropName="checked" noStyle><Checkbox>Ask for the health plan</Checkbox></Form.Item>
          <Form.Item name="verify_contact" valuePropName="checked" noStyle><Checkbox disabled={mode === 'instant'}>Send a code to confirm the email or phone</Checkbox></Form.Item>
          <Form.Item name="require_phone" valuePropName="checked" noStyle><Checkbox>Require phone number</Checkbox></Form.Item>
          <Form.Item name="ask_organization" valuePropName="checked" noStyle><Checkbox>Ask for the organization</Checkbox></Form.Item>
          <Form.Item name="offer_text_consent" valuePropName="checked" noStyle><Checkbox>Offer “OK to text” option</Checkbox></Form.Item>
        </Space>
        <Form.Item name="languages" label="Languages"><Select mode="multiple" options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} /></Form.Item>
        <QuestionsEditor value={qs} onChange={setQuestions} />
        <RoutingEditor value={rules} onChange={setRouting} questions={qs} types={(boot?.appointment_types ?? []).filter((t) => typeIds?.includes(t.id)).map((t) => ({ value: t.id, label: t.name }))} />
        <Form.Item name="privacy_note" label="Privacy notice" className="ss-gap-top"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} placeholder="Do not include health details here. Your contact details are used only for this appointment." /></Form.Item>
        <Typography.Title level={5} className="ss-gap-top">After booking</Typography.Title>
        <Form.Item name="confirmation_message" label="Confirmation message"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} placeholder="Thanks! We will see you then. Call us if anything changes." /></Form.Item>
        {qs.some((q) => q.before) && <Form.Item name="contact_message" label="Message after a contact request"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} placeholder="Thank you for contacting us. We will be in touch." /></Form.Item>}
        <Form.Item name="calendar_title" label="Title in the visitor’s calendar"><Input maxLength={80} placeholder="Appointment" /></Form.Item>
        <Form.Item label="Reminders"><GuestReminders value={remind} onChange={setReminders} /></Form.Item>
        <Row gutter={16}>
          <Col xs={24} md={16}><Form.Item name="follow_up_message" label="Follow-up email"><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="Not sent" /></Form.Item></Col>
          <Col xs={24} md={8}><Form.Item name="follow_up_hours" label="Send after (hours)"><InputNumber min={0} max={336} className="ss-full" /></Form.Item></Col>
        </Row>
        <Form.Item name="ask_feedback" valuePropName="checked"><Checkbox>Ask for feedback in the follow-up email</Checkbox></Form.Item>
        <Form.Item name="no_show_message" label="No-show email"><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="Not sent" /></Form.Item>
        <Space wrap>
          <Form.Item name="allow_reschedule" valuePropName="checked" noStyle><Checkbox>Allow rescheduling</Checkbox></Form.Item>
          <Form.Item name="allow_cancel" valuePropName="checked" noStyle><Checkbox>Allow canceling</Checkbox></Form.Item>
          <Form.Item name="show_staff_names" valuePropName="checked" noStyle><Checkbox>Show staff names</Checkbox></Form.Item>
        </Space>
        {(languages ?? initial.languages).includes('es') && <BookingSpanish value={words} onChange={setSpanish} questions={qs} types={(boot?.appointment_types ?? []).filter((x) => typeIds?.includes(x.id))} />}
        <Form.Item name="cancel_cutoff_hours" label="Online change cutoff (hours before visit)" className="ss-gap-top"><InputNumber min={0} max={168} /></Form.Item>
        <Form.Item name="active" required label="Published" valuePropName="checked"><Switch /></Form.Item>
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
            <Select value={q.type} onChange={(type) => set(i, { type })} options={[{ value: 'text', label: 'Short answer' }, { value: 'textarea', label: 'Paragraph' }, { value: 'dropdown', label: 'Dropdown' }, { value: 'multiselect', label: 'Multiple choice' }, { value: 'checkbox', label: 'Checkbox' }, { value: 'phone', label: 'Phone number' }]} aria-label="Answer type" />
            <Checkbox checked={q.required} onChange={(e) => set(i, { required: e.target.checked })}>Required</Checkbox>
            <Checkbox checked={q.before === true} onChange={(e) => set(i, { before: e.target.checked })}>Ask before showing times</Checkbox>
            <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove question" onClick={() => onChange(value.filter((_, j) => j !== i))} />
          </Space>
          {(q.type === 'dropdown' || q.type === 'multiselect') && <Select mode="tags" className="ss-full ss-gap-top" value={q.options ?? []} onChange={(options) => set(i, { options })} placeholder="Add choices" aria-label="Choices" />}
        </Card>
      ))}
      <Button icon={<PlusOutlined />} onClick={() => onChange([...value, { key: `q${Date.now().toString(36)}`, label: '', type: 'text', required: false }])}>Add question</Button>
    </div>
  );
}

interface Split { name: string; bookings: number; cancelled: number; no_show: number }

function StatsDrawer({ page, onClose }: { page: PageRow; onClose: () => void }) {
  const [days, setDays] = useState(90);
  const { data, isPending, error } = useQuery({ queryKey: ['cal', 'booking-stats', page.id, days], queryFn: () => cal<{ by_type: Split[]; by_staff: Split[]; bookings: number; waiting_for_approval: number; cancelled: number; rescheduled: number; completed: number; no_show: number; popular_hours: Array<{ hour: number; count: number }>; popular_days: Array<{ day: string; count: number }> }>(`/api/calendar/booking-pages/${page.id}/analytics?days=${days}`) });
  return (
    <Drawer open onClose={onClose} title={`${page.name} · Usage`} size={520} extra={<Select value={days} onChange={setDays} options={[30, 90, 180, 365].map((d) => ({ value: d, label: `Last ${d} days` }))} aria-label="Period" />}>
      {error ? <Alert type="error" showIcon title={errorText(error)} /> : isPending ? <Skeleton active /> : data!.bookings + data!.waiting_for_approval + data!.completed + data!.no_show + data!.cancelled + data!.rescheduled === 0 ? <p>No bookings in the last {days} days</p> : (
        <>
          <div className="calf-stats">
            {([['bookings', 'Booked'], ['waiting_for_approval', 'Pending'], ['completed', 'Completed'], ['no_show', 'No-shows'], ['cancelled', 'Canceled'], ['rescheduled', 'Rescheduled']] as const).filter(([k]) => k === 'bookings' || data![k] > 0).map(([k, l]) => <Card key={k} size="small" className="calf-stat"><Statistic title={l} value={data![k]} /></Card>)}
          </div>
          {(['by_type', 'by_staff'] as const).map((k) => <div key={k}><Typography.Title level={5}>{k === 'by_type' ? 'By appointment type' : 'By staff'}</Typography.Title><List size="small" dataSource={data![k]} locale={{ emptyText: 'No bookings yet' }} renderItem={(x) => <List.Item><span>{x.name}</span><span><strong>{x.bookings}</strong>{x.cancelled || x.no_show ? <Typography.Text type="secondary"> · {[x.cancelled ? `${x.cancelled} cancelled` : null, x.no_show ? `${x.no_show} no-show` : null].filter(Boolean).join(', ')}</Typography.Text> : null}</span></List.Item>} /></div>)}
          <Typography.Title level={5}>Busiest days</Typography.Title>
          <List size="small" dataSource={data!.popular_days} locale={{ emptyText: 'No bookings yet' }} renderItem={(d) => <List.Item><span>{d.day}</span><strong>{d.count}</strong></List.Item>} />
          <Typography.Title level={5}>Busiest start times</Typography.Title>
          <List size="small" dataSource={data!.popular_hours} locale={{ emptyText: 'No bookings yet' }} renderItem={(h) => <List.Item><span>{h.hour % 12 || 12} {h.hour < 12 ? 'AM' : 'PM'}</span><strong>{h.count}</strong></List.Item>} />
        </>
      )}
    </Drawer>
  );
}
