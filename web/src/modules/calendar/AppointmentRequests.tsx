// Appointment requests from booking pages and the member website, in one queue: accept, propose another time, or decline.
// Precedent: the appointment request inbox in Epic MyChart and athenaOne's patient self-scheduling requests.
import { Nothing } from '../../ui/Page';
import { formatPhone } from '../../lib/format';
import { MoreOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Dropdown, Form, Input, Modal, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { phoneCells } from '../../lib/phoneTable';
import { DataTable } from '../../platform/DataTable';
import { SlotPicker, type Slot } from '../../platform/SlotPicker';
import { act } from '../cards/data';
import { useCalActions } from './actions';
import { cal, errorText, useCalContext } from './api';
import { EventTime, EventWho, usePhone } from './frontdesk/common';
import { useCalHost } from './host';
import { notSentText } from './not-sent';
import { StaffSelect } from './shared';
import { dayOf, diffDays, shortDate, whenText, type Day } from './time';
import type { ActionResult, CalEvent } from './types';

export interface AppointmentRequest { id: string; source: 'booking_page' | 'member_app'; event: CalEvent | null; member_id: string | null; name: string | null; reason: string | null; preferred: string | null; answer_note: string | null; requested_at: string; proposed: boolean; contact?: string | null }
interface Answer { told: { queued: boolean; channel?: string; reason?: string } }

export const useAppointmentRequests = (enabled = true) => useQuery({ queryKey: ['cal', 'requests', 'appointments'], queryFn: () => act<{ requests: AppointmentRequest[] }>('list_appointment_requests', {}), refetchInterval: 60_000, enabled });

export function AppointmentRequests() {
  const { tz, format } = useCalContext();
  const { can } = useMeta();
  const host = useCalHost();
  const actions = useCalActions();
  const { message } = App.useApp();
  const list = useAppointmentRequests();
  const [timing, setTiming] = useState<AppointmentRequest | null>(null);
  const [declining, setDeclining] = useState<AppointmentRequest | null>(null);
  const phone = usePhone();
  const mayAnswer = can('calendar_event.edit');

  const say = (told: Answer['told'] | undefined) => { if (told && !told.queued) void message.warning(`The person was not told. ${notSentText(told.reason)}`, 8); };
  const send = async (name: string, input: Record<string, unknown>, done: string) => {
    const result = await actions.run({ request: (extra) => cal<ActionResult & Answer>(`/api/actions/${name}`, { json: { ...input, ...(extra.override_reason ? { override_reason: extra.override_reason } : {}) } }), done });
    void list.refetch();
    say((result as (ActionResult & Answer) | null)?.told);
    return Boolean(result);
  };

  if (list.isPending) return <Skeleton active />;
  if (list.error) return <Alert type="error" showIcon title={errorText(list.error)} />;
  if (!list.data.requests.length) return <Nothing sign="calendar" title="No appointment requests">A time somebody asks for on your booking pages waits here until you accept it.</Nothing>;
  const open = (r: AppointmentRequest) => (r.event ? host.showEvent(r.event) : mayAnswer ? setTiming(r) : undefined);
  return (
    <>
      <div className="ss-list ss-list-embedded"><DataTable opens={{ run: open }}
        rowKey="id" dataSource={list.data.requests} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 1060 }}
        columns={phoneCells<AppointmentRequest>([
          { title: 'Member', key: 'w', render: (_, r: AppointmentRequest) => <Space orientation="vertical" size={0}>{r.name ? <strong>{r.name}</strong> : r.event ? <EventWho event={r.event} link={false} /> : null}{r.contact && <Typography.Text type="secondary">{r.contact.includes('@') ? r.contact : formatPhone(r.contact)}</Typography.Text>}</Space> },
          { title: 'Requested time', key: 't', render: (_, r: AppointmentRequest) => (
            <Space orientation="vertical" size={0}>
              {r.event ? <EventTime event={r.event} tz={tz} format={format} withDate /> : r.preferred ? <span>{r.preferred}</span> : <Typography.Text type="secondary">No preference</Typography.Text>}
              {r.proposed && <Tag color="blue">Waiting for the member</Tag>}
              {!r.proposed && r.answer_note && <Typography.Text type="secondary">{r.answer_note}</Typography.Text>}
            </Space>) },
          { title: 'Reason', key: 'r', render: (_, r: AppointmentRequest) => r.reason ?? r.event?._labels?.appointment_type_id ?? '' },
          { title: 'Staff', key: 's', render: (_, r: AppointmentRequest) => r.event?._labels?.staff_id ?? '' },
          { title: 'Source', key: 'o', render: (_, r: AppointmentRequest) => (r.source === 'member_app' ? 'Member website' : 'Booking page') },
          { title: 'Received', key: 'b', render: (_, r: AppointmentRequest) => shortDate(dayOf(r.requested_at, tz)), sorter: (a: AppointmentRequest, b: AppointmentRequest) => a.requested_at.localeCompare(b.requested_at) },
          ...(mayAnswer ? [{ title: '', key: 'a', width: 330, render: (_: unknown, r: AppointmentRequest) => (
            <Space size={4} onClick={(e) => e.stopPropagation()}>
              {!r.proposed && (r.event
                ? <Button size="small" type="primary" onClick={() => void send('accept_appointment_request', { id: r.id }, 'Request accepted')}>Accept</Button>
                : <Button size="small" type="primary" onClick={() => setTiming(r)}>Schedule</Button>)}
              {!phone && (r.event || r.proposed) && <Button size="small" onClick={() => setTiming(r)}>{r.proposed ? 'Change time' : 'Propose another time'}</Button>}
              {!phone && <Button size="small" danger onClick={() => setDeclining(r)}>Decline</Button>}
              {phone && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [...(r.event || r.proposed ? [{ key: 'time', label: r.proposed ? 'Change time' : 'Propose another time' }] : []), { key: 'decline', label: 'Decline', danger: true }], onClick: ({ key }) => (key === 'time' ? setTiming(r) : setDeclining(r)) }}><Button size="small" type="text" icon={<MoreOutlined />} aria-label={`More actions for ${who(r)}`} /></Dropdown>}
            </Space>) }] : []),
        ])}
      /></div>
      {timing && <TimeDrawer request={timing} onClose={() => setTiming(null)} onSend={async (name, input, done) => { if (await send(name, { id: timing.id, ...input }, done)) setTiming(null); }} />}
      {declining && <DeclineDialog request={declining} onClose={() => setDeclining(null)} onDecline={async (input) => { if (await send('decline_appointment_request', { id: declining.id, ...input }, 'Request declined')) setDeclining(null); }} />}
    </>
  );
}

const who = (r: AppointmentRequest) => r.name ?? r.event?._labels?.member_id ?? r.event?.title ?? 'Member';

/** Open times for one request. Propose sends a link to accept or decline; Book puts it on the calendar at once. */
function TimeDrawer({ request, onClose, onSend }: { request: AppointmentRequest; onClose: () => void; onSend: (name: string, input: Record<string, unknown>, done: string) => Promise<void> }) {
  const { boot, tz, format } = useCalContext();
  const event = request.event;
  const [typeId, setTypeId] = useState<string | null>(event?.appointment_type_id ?? null);
  const [staffId, setStaffId] = useState<string | null>(event?.staff_id ?? boot?.me.id ?? null);
  const [picked, setPicked] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async (from: Day, to: Day): Promise<Slot[]> => {
    const r = await act<{ staff: Array<{ slots: Array<{ start_at: string; end_at: string }> }> }>('find_open_times', { ...(typeId ? { appointment_type_id: typeId } : {}), staff_ids: [staffId], from, days: diffDays(from, to) + 1, every: true });
    return (r.staff[0]?.slots ?? []).map((x) => ({ start: x.start_at, end: x.end_at }));
  };
  const use = async (name: string, done: string) => {
    if (!picked) return;
    setBusy(true);
    await onSend(name, { start_at: picked.start, end_at: picked.end, ...(staffId ? { staff_id: staffId } : {}), ...(typeId ? { appointment_type_id: typeId } : {}) }, done);
    setBusy(false);
  };
  return (
    <Drawer open onClose={onClose} title={`Appointment for ${who(request)}`} size={900} destroyOnHidden>
      {(request.reason || request.preferred || event) && (
        <Typography.Paragraph>
          {request.reason && <>Reason: {request.reason}<br /></>}
          {request.preferred && <>Preferred: {request.preferred}<br /></>}
          {event && <>{request.proposed ? 'Proposed' : 'Requested'}: {whenText(event, tz, format)}</>}
        </Typography.Paragraph>
      )}
      <Form layout="vertical" className="l-flex l-wrap l-g12">
        <Form.Item label="Appointment type" htmlFor="req-type" className="calf-grow"><Select id="req-type" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any" value={typeId ?? undefined} onChange={(v) => { setTypeId(v ?? null); setPicked(null); }} options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }))} /></Form.Item>
        <Form.Item required label="Staff" htmlFor="req-staff" className="calf-grow"><StaffSelect id="req-staff" allowClear={false} value={staffId} onChange={(v: string | null) => { setStaffId(v); setPicked(null); }} /></Form.Item>
      </Form>
      {staffId && (
        <SlotPicker key={`${typeId}-${staffId}`} queryKey={['cal', 'request-times', request.id, typeId, staffId]} load={load} tz={tz} format={format} picked={picked} onPick={setPicked}
          action={<>
            <Button disabled={!picked || busy} onClick={() => void use('propose_appointment_time', 'Time proposed')}>Propose</Button>
            <Button type="primary" disabled={!picked} loading={busy} onClick={() => void use('accept_appointment_request', 'Appointment booked')}>Book</Button>
          </>} />
      )}
    </Drawer>
  );
}

function DeclineDialog({ request, onClose, onDecline }: { request: AppointmentRequest; onClose: () => void; onDecline: (input: { reason: string; note?: string }) => Promise<void> }) {
  const { picklist } = useMeta();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const submit = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); await onDecline({ reason: v.reason, ...(v.note?.trim() ? { note: v.note.trim() } : {}) }); setBusy(false); };
  return (
    <Modal open title="Decline request" okText="Decline" okButtonProps={{ danger: true, loading: busy }} onCancel={onClose} onOk={() => void submit()} width={480} destroyOnHidden>
      <Typography.Paragraph type="secondary">{who(request)}</Typography.Paragraph>
      <Form form={form} layout="vertical">
        <Form.Item name="reason" label="Reason" extra="Not sent to the person." rules={[{ required: true, message: 'Reason is required.' }]}><Select placeholder="Select reason" options={(picklist('appointment_request_decline')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="note" label="Comments"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
      </Form>
    </Modal>
  );
}
