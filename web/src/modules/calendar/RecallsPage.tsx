// Recall list: members due to come back, worked by due date. Each try to reach them is kept, and the recall closes when the
// visit is booked or with a reason. Precedent: the recall worklist in athenaOne and eClinicalWorks.
import { MoreOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Empty, Form, Input, Modal, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { agencyToday, formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { phoneCells } from '../../lib/phoneTable';
import { useRecord } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { RecordForm } from '../../platform/RecordForm';
import { act } from '../cards/data';
import { errorText, useCalContext } from './api';
import { FindOpenTime } from './FindOpenTime';
import { usePhone } from './frontdesk/common';
import { LogContact } from './LogContact';
import { NewButton } from '../../ui/ListBar';
import { CalList, StaffSelect, TO_SCHEDULE } from './shared';
import { States, MoreFilters } from '../../platform/Views';

interface Recall { id: string; member_id: string; member_name: string; phone: string | null; safe_number?: boolean; due_date: string; reason: string; appointment_type_id: string | null; type_name: string | null; staff_id: string | null; staff_name: string | null; status: string; attempts: number; last_contact_at: string | null; close_reason: string | null; closed_at: string | null; booked_event_id: string | null; booked_at: string | null }


/** The recall list, a view of To schedule. */
export function Recalls() {
  const { boot } = useCalContext();
  const { can, option } = useMeta();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'closed' ? 'closed' : 'open';
  const [staff, setStaff] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [calling, setCalling] = useState<Recall | null>(null);
  const [booking, setBooking] = useState<Recall | null>(null);
  const [closing, setClosing] = useState<Recall | null>(null);
  const record = useRecord('recall', editing ?? undefined);
  const list = useQuery({ queryKey: ['cal', 'recalls', tab, staff, type], queryFn: () => act<{ recalls: Recall[] }>('list_recalls', { status: tab, ...(staff ? { staff_id: staff } : {}), ...(type ? { appointment_type_id: type } : {}) }) });
  const reload = () => void client.invalidateQueries({ queryKey: ['cal', 'recalls'] });
  const phone = usePhone();
  const today = agencyToday();
  const mayEdit = can('recall.edit');
  const actions = { title: '', key: 'a', width: 220, render: (_: unknown, r: Recall) => (
    <Space size={4} onClick={(e) => e.stopPropagation()}>
      {can('calendar_event.create') && <Button size="small" type="primary" onClick={() => setBooking(r)}>Book</Button>}
      {!phone && <Button size="small" onClick={() => setCalling(r)}>Log contact</Button>}
      <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [...(phone ? [{ key: 'contact', label: 'Log contact' }] : []), { key: 'edit', label: 'Edit' }, { key: 'close', label: 'Close recall' }], onClick: ({ key }) => (key === 'edit' ? setEditing(r.id) : key === 'contact' ? setCalling(r) : setClosing(r)) }}><Button size="small" type="text" icon={<MoreOutlined />} aria-label={`More actions for ${r.member_name}`} /></Dropdown>
    </Space>) };
  const member = { title: 'Member', key: 'm', render: (_: unknown, r: Recall) => <span><strong>{r.member_name}</strong>{r.phone && <><br />{r.safe_number && 'Safe number '}<a href={`tel:${r.phone}`}>{formatPhone(r.phone)}</a></>}</span>, sorter: (a: Recall, b: Recall) => a.member_name.localeCompare(b.member_name) };
  const due = { title: 'Due date', key: 'd', render: (_: unknown, r: Recall) => <Space size={4}>{formatDate(r.due_date)}{tab === 'open' && r.due_date < today && <Tag color="red">Overdue</Tag>}</Space>, sorter: (a: Recall, b: Recall) => a.due_date.localeCompare(b.due_date) };
  const why = { title: 'Reason', key: 'r', render: (_: unknown, r: Recall) => <span>{r.reason}{r.type_name && <><br /><Typography.Text type="secondary">{r.type_name}</Typography.Text></>}</span> };
  const tries = { title: 'Attempts', key: 'n', render: (_: unknown, r: Recall) => (r.attempts ? <span>{r.attempts}{r.last_contact_at && <Typography.Text type="secondary"> · {formatDate(r.last_contact_at)}</Typography.Text>}</span> : ''), sorter: (a: Recall, b: Recall) => a.attempts - b.attempts };
  const person = { title: 'Staff', key: 's', render: (_: unknown, r: Recall) => r.staff_name ?? '' };
  const outcome = { title: 'Outcome', key: 'o', render: (_: unknown, r: Recall) => (r.status === 'scheduled' ? `Booked${r.booked_at ? ` for ${formatDateTime(r.booked_at)}` : ''}` : option('recall_close_reason', r.close_reason)?.label ?? 'Closed') };
  return (
    <CalList title="To schedule" views={TO_SCHEDULE}
      actions={can('recall.create') ? <NewButton words="New recall" onClick={() => setAdding(true)} /> : null}
      tools={<>
        <States options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} value={tab} onChange={(k) => setParams(k === 'closed' ? { view: 'recalls', tab: 'closed' } : { view: 'recalls' }, { replace: true })} />
        <span className="ss-toolbar-spacer" />
        <MoreFilters active={(staff ? 1 : 0) + (type ? 1 : 0)}>
          <StaffSelect className="calf-staff-select" placeholder="Any staff" value={staff} onChange={(v: string | null) => setStaff(v)} />
          <Select allowClear placeholder="Any appointment type" aria-label="Appointment type" className="calf-staff-select" value={type ?? undefined} onChange={(v) => setType(v ?? null)} showSearch={{ optionFilterProp: 'label' }} options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }))} />
        </MoreFilters>
      </>}
    >
      {list.error ? <Alert type="error" showIcon title={errorText(list.error)} /> : list.isPending ? <Skeleton active /> : !list.data.recalls.length ? <Empty description="No recalls" /> : (
        <div className="ss-list ss-list-embedded"><DataTable opens={{ to: (r) => `/o/recall/${r.id}` }} rowKey="id" dataSource={list.data.recalls} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 900 }}
          columns={phoneCells<Recall>(tab === 'open' ? [member, due, why, person, tries, ...(mayEdit ? [actions] : [])] : [member, due, why, person, tries, outcome])} /></div>
      )}
      <RecordForm object="recall" open={adding || Boolean(editing && record.data)} record={editing ? (record.data as never) : undefined} title={editing ? 'Edit recall' : 'New recall'} onClose={() => { setAdding(false); setEditing(null); }} onSaved={() => { setAdding(false); setEditing(null); reload(); }} />
      {calling && <LogContact about={{ recall_id: calling.id }} name={calling.member_name} phone={calling.phone} safe={calling.safe_number} onClose={() => { setCalling(null); reload(); }} />}
      {booking && <FindOpenTime memberId={booking.member_id} typeId={booking.appointment_type_id} staffId={booking.staff_id} recallId={booking.id} onClose={() => { setBooking(null); reload(); }} />}
      {closing && <CloseRecall recall={closing} onClose={() => { setClosing(null); reload(); }} />}
    </CalList>
  );
}

function CloseRecall({ recall, onClose }: { recall: Recall; onClose: () => void }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true);
    try { await act('close_recall', { recall_id: recall.id, reason: v.reason, ...(v.note?.trim() ? { note: v.note.trim() } : {}) }); void message.success('Recall closed'); onClose(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Close recall" okText="Close recall" cancelText="Cancel" okButtonProps={{ loading: busy }} onCancel={onClose} onOk={() => void save()} width={480} destroyOnHidden>
      <Typography.Paragraph type="secondary">{recall.member_name} · {recall.reason}</Typography.Paragraph>
      <Form form={form} layout="vertical">
        <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select placeholder="Select reason" options={(picklist('recall_close_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="note" label="Comments"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
      </Form>
    </Modal>
  );
}
