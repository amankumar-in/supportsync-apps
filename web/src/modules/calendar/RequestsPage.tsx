// Scheduling items waiting for a decision (online booking requests and time off), shown as a tab of Approvals,
// and completed appointments that still have no signed note, shown under Supervision, Documentation due.
import { CheckOutlined, CloseOutlined, FileTextOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Checkbox, Empty, Form, Input, List, Modal, Select, Skeleton, Space, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { phoneCells } from '../../lib/phoneTable';
import { useMeta } from '../../lib/meta';
import { useCalActions } from './actions';
import { cal, calendarApi, errorText, useCalContext } from './api';
import { EventTime, EventWho, useEventActions, useReschedule, RowActions } from './frontdesk/common';
import { CalHost, useCalHost } from './host';
import { StaffAvatar } from './shared';
import { dayOf, shortDate, whenText } from './time';
import type { ActionResult, CalEvent } from './types';
import { act } from '../cards/data';
import { DataTable } from '../../platform/DataTable';

/** The old Scheduling, Requests address: everything on it now lives in Approvals. */
export function RequestsPage() {
  const list = useSearchParams()[0].get('list');
  return <Navigate to={`/approvals?tab=scheduling${list ? `&list=${encodeURIComponent(list)}` : ''}`} replace />;
}

export function SchedulingRequests() {
  return <CalHost><Requests part="requests" /></CalHost>;
}

export function MissingNotes() {
  return <CalHost><Requests part="notes" /></CalHost>;
}

function Requests({ part }: { part: 'requests' | 'notes' }) {
  const { tz, format, staffById, boot } = useCalContext();
  const { option, can } = useMeta();
  const host = useCalHost();
  const actions = useCalActions();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const reschedule = useReschedule();
  const get = useEventActions({ onReschedule: reschedule.open });
  const [notesFor, setNotesFor] = useState<string>('me');
  const [decline, setDecline] = useState<CalEvent | null>(null);
  const [declineNote, setDeclineNote] = useState('');
  const requests = useQuery({ queryKey: ['cal', 'requests'], queryFn: () => cal<{ booking_requests: CalEvent[]; time_off: Array<CalEvent & { affected?: CalEvent[] }> }>('/api/calendar/requests'), refetchInterval: 60_000, enabled: part === 'requests' });
  const notes = useQuery({ queryKey: ['cal', 'missing-notes', notesFor], queryFn: () => cal<{ after_days: number; not_confirmed: boolean; events: Array<CalEvent & { days_since: number }> }>(`/api/calendar/missing-notes?staff_id=${notesFor}`), enabled: part === 'notes' });

  const outside = useQuery({ queryKey: ['cal', 'outside-changes'], queryFn: () => act<{ changes: OutsideChange[] }>('list_outside_calendar_changes', {}), refetchInterval: 60_000, enabled: part === 'requests' });
  const [accepting, setAccepting] = useState<OutsideChange | null>(null);
  const [params, setParams] = useSearchParams();
  const answer = async (c: OutsideChange, input: Record<string, unknown>, done: string) => {
    await actions.run({ request: (extra) => cal<ActionResult>('/api/actions/answer_outside_calendar_change', { json: { id: c.id, ...input, ...(extra.override_reason ? { override_reason: extra.override_reason } : {}) } }), done });
    void outside.refetch();
  };

  const decide = async (event: CalEvent, approve: boolean, note?: string) => {
    const result = await actions.run({ request: () => calendarApi.timeOffDecision(event.instance_id, approve, note), done: approve ? 'Time off approved' : 'Time off declined' });
    if (result?.affected?.length) void message.warning(`${result.affected.length} ${result.affected.length === 1 ? 'appointment overlaps' : 'appointments overlap'} this time off. Reassign ${result.affected.length === 1 ? 'it' : 'them'} in the By staff view.`);
    void requests.refetch();
  };

  const bookingTab = requests.isPending ? <Skeleton active /> : requests.error ? <Alert type="error" showIcon title={errorText(requests.error)} /> : requests.data!.booking_requests.length === 0 ? <Empty description="No booking requests" /> : (
    <div className="ss-list ss-list-embedded"><DataTable opens={{ run: (e) => host.showEvent(e) }}
      rowKey="instance_id" dataSource={requests.data!.booking_requests} pagination={false} scroll={{ x: 760 }}
      columns={phoneCells<CalEvent>([
        { title: 'Requested time', key: 't', render: (_, e: CalEvent) => <EventTime event={e} tz={tz} format={format} withDate /> },
        { title: 'Member', key: 'w', render: (_, e: CalEvent) => <button type="button" className="calf-linklike" onClick={() => host.showEvent(e)}><EventWho event={e} link={false} /></button> },
        { title: 'Staff', key: 's', render: (_, e: CalEvent) => e._labels?.staff_id ?? '' },
        { title: 'Booked', key: 'b', render: (_, e: CalEvent) => (e.created_at ? shortDate(dayOf(e.created_at, tz)) : '') },
        { title: '', key: 'a', width: 200, render: (_, e: CalEvent) => <RowActions event={e} get={get} label={e.title} /> },
      ])}
    /></div>
  );

  const timeOffTab = requests.isPending ? <Skeleton active /> : requests.data!.time_off.length === 0 ? <Empty description="No time off requests" /> : (
    <List
      dataSource={requests.data!.time_off}
      renderItem={(e) => (
        <List.Item actions={e.can_edit || boot?.me.can_manage_others ? [
          <Button key="a" type="primary" icon={<CheckOutlined />} onClick={() => void decide(e, true)}>Approve</Button>,
          <Button key="d" danger icon={<CloseOutlined />} onClick={() => { setDecline(e); setDeclineNote(''); }}>Decline</Button>,
        ] : [<Tag key="w">Pending approval</Tag>]}>
          <List.Item.Meta
            avatar={<StaffAvatar person={staffById.get(e.staff_id ?? '')} size={32} />}
            title={<Space>{e._labels?.staff_id ?? staffById.get(e.staff_id ?? '')?.name}<Tag>{option('time_off_type', e.time_off_type)?.label ?? 'Time off'}</Tag></Space>}
            description={<span>{whenText(e, tz, format)}{e.description ? ` · ${e.description.replace(/<[^>]+>/g, '')}` : ''}</span>}
          />
        </List.Item>
      )}
    />
  );

  const notesTab = (
    <>
      <Space wrap className="ss-gap-bottom">
        <Select value={notesFor} onChange={setNotesFor} className="calf-staff-select" aria-label="Whose appointments" options={[{ value: 'me', label: 'My appointments' }, ...(boot?.me.is_scheduler ? [{ value: 'all', label: 'All' }] : []), ...(boot?.me.is_scheduler ? (boot?.staff ?? []).map((s) => ({ value: s.id, label: s.name })) : [])]} />
        {notes.data && <Typography.Text type="secondary">Completed more than {notes.data.after_days} {notes.data.after_days === 1 ? 'day' : 'days'} ago · No signed note{notes.data.not_confirmed ? ' · Proposed default, not confirmed' : ''}</Typography.Text>}
      </Space>
      {notes.isPending ? <Skeleton active /> : notes.error ? <Alert type="error" showIcon title={errorText(notes.error)} /> : notes.data!.events.length === 0 ? <Empty description="No appointments without notes" /> : (
        <div className="ss-list ss-list-embedded"><DataTable opens={{ run: (e) => host.showEvent(e) }}
          rowKey="instance_id" dataSource={notes.data!.events} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 720 }}
          columns={phoneCells<CalEvent>([
            { title: 'Visit', key: 't', render: (_, e: CalEvent) => <EventTime event={e} tz={tz} format={format} withDate /> },
            { title: 'Member', key: 'm', render: (_, e: CalEvent) => <EventWho event={e} /> },
            { title: 'Staff', key: 's', render: (_, e: CalEvent) => e._labels?.staff_id ?? '' },
            { title: 'Days since', key: 'd', render: (_, e: CalEvent) => <Tag color={(e.days_since ?? 0) > 7 ? 'red' : (e.days_since ?? 0) > 3 ? 'orange' : undefined}>{e.days_since}</Tag>, sorter: (a: CalEvent, b: CalEvent) => (a.days_since ?? 0) - (b.days_since ?? 0), defaultSortOrder: 'descend' as const },
            { title: '', key: 'a', render: (_, e: CalEvent) => (e.note_id ? <Button icon={<FileTextOutlined />} onClick={() => navigate(`/notes/${e.note_id}`)}>Open draft</Button> : can('note.create') ? <Button type="primary" icon={<FileTextOutlined />} onClick={() => void actions.startNote(e)}>Write note</Button> : null) },
          ])}
        /></div>
      )}
    </>
  );

  const outsideTab = outside.isPending ? <Skeleton active /> : outside.error ? <Alert type="error" showIcon title={errorText(outside.error)} /> : outside.data.changes.length === 0 ? <Empty description="No changes made outside" /> : (
    <div className="ss-list ss-list-embedded"><DataTable opens={{ run: (c) => host.showEvent(c.event) }}
      rowKey="id" dataSource={outside.data.changes} pagination={false} scroll={{ x: 820 }}
      columns={phoneCells<OutsideChange>([
        { title: 'Appointment', key: 't', render: (_, c: OutsideChange) => <Space orientation="vertical" size={0}><EventTime event={c.event} tz={tz} format={format} withDate />{c.whole_series && <Typography.Text type="secondary">Whole series</Typography.Text>}</Space> },
        { title: 'Member', key: 'w', render: (_, c: OutsideChange) => <EventWho event={c.event} /> },
        { title: 'Staff', key: 's', render: (_, c: OutsideChange) => c.event._labels?.staff_id ?? '' },
        { title: 'Change', key: 'c', render: (_, c: OutsideChange) => (c.kind === 'deleted' ? <Tag color="red">Deleted</Tag> : <span>Moved to {whenText({ ...c.event, start_at: c.start_at!, end_at: c.end_at! }, tz, format)}</span>) },
        { title: 'Made in', key: 'p', render: (_, c: OutsideChange) => c.provider },
        { title: '', key: 'a', width: 200, render: (_, c: OutsideChange) => <Space onClick={(e) => e.stopPropagation()}><Button size="small" type="primary" onClick={() => setAccepting(c)}>Accept</Button><Button size="small" onClick={() => void answer(c, { accept: false }, 'Change declined')}>Decline</Button></Space> },
      ])}
    /></div>
  );

  if (part === 'notes') return <section className="cl-stack" aria-label="Completed visits without a note">{notesTab}{reschedule.dialog}</section>;
  return (
    <>
      <Tabs size="small" activeKey={['booking', 'timeoff', 'outside'].includes(params.get('list') ?? '') ? params.get('list')! : 'booking'} onChange={(key) => setParams((p) => { p.set('list', key); return p; }, { replace: true })} items={[
        { key: 'booking', label: <Badge count={requests.data?.booking_requests.length ?? 0} offset={[10, 0]} size="small">Booking requests</Badge>, children: bookingTab },
        { key: 'timeoff', label: <Badge count={requests.data?.time_off.length ?? 0} offset={[10, 0]} size="small">Time off requests</Badge>, children: timeOffTab },
        { key: 'outside', label: <Badge count={outside.data?.changes.length ?? 0} offset={[10, 0]} size="small">Changed outside</Badge>, children: outsideTab },
      ]} />
      <Modal open={Boolean(decline)} title="Decline time off" okText="Decline" okButtonProps={{ danger: true }} onCancel={() => setDecline(null)} onOk={() => { if (decline) void decide(decline, false, declineNote); setDecline(null); }} destroyOnHidden>
        <Typography.Paragraph type="secondary">{decline ? whenText(decline, tz, format) : ''}</Typography.Paragraph>
        <Input.TextArea placeholder="Reason (shown to the staff member)" value={declineNote} onChange={(e) => setDeclineNote(e.target.value)} autoSize={{ minRows: 2, maxRows: 4 }} maxLength={400} aria-label="Reason" />
      </Modal>
      {accepting && <AcceptOutside change={accepting} onClose={() => setAccepting(null)} onAccept={(input) => { const c = accepting; setAccepting(null); void answer(c, { accept: true, ...input }, c.kind === 'moved' ? 'Appointment moved' : 'Appointment cancelled'); }} />}
      {reschedule.dialog}
    </>
  );
}

/** An appointment someone moved or deleted in their outside calendar. */
interface OutsideChange { id: string; kind: 'moved' | 'deleted'; whole_series: boolean; provider: string; start_at: string | null; end_at: string | null; event: CalEvent }

function AcceptOutside({ change, onClose, onAccept }: { change: OutsideChange; onClose: () => void; onAccept: (input: { notify: boolean; cancel_reason?: string }) => void }) {
  const { tz, format } = useCalContext();
  const { picklist } = useMeta();
  const [form] = Form.useForm();
  const moved = change.kind === 'moved';
  const reasons = (picklist('appointment_cancel_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  return (
    <Modal open title={moved ? 'Move appointment' : 'Cancel appointment'} okText={moved ? 'Move appointment' : 'Cancel appointment'} cancelText="Close" okButtonProps={{ danger: !moved }} onCancel={onClose} onOk={() => void form.validateFields().then(onAccept).catch(() => undefined)} width={480} destroyOnHidden>
      <Typography.Paragraph>{change.event.title}<br /><Typography.Text type="secondary">{whenText(change.event, tz, format)}{moved ? ` → ${whenText({ ...change.event, start_at: change.start_at!, end_at: change.end_at! }, tz, format)}` : ''}</Typography.Text></Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ notify: false }}>
        {!moved && <Form.Item name="cancel_reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select options={reasons} placeholder="Select reason" showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}
        {change.event.member_id && <Form.Item name="notify" valuePropName="checked"><Checkbox>Notify the member</Checkbox></Form.Item>}
      </Form>
    </Modal>
  );
}
