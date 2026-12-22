// Transitions of care: hospital stays, releases from custody, housing and plan changes and other transitions, with the
// follow-up after each. A work queue: the counts sit on the filter, not in a row of tiles.
import { CheckOutlined, PlusOutlined, SettingOutlined } from '@ant-design/icons';
import { App, Button, Form, Modal, Segmented, Select, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { RecordForm } from '../../../platform/RecordForm';
import { cPost, errorText, useClinical, useRefreshClinical, useToday } from '../api';
import { Blank, Loadable, MemberLink, PageHead, PickTag } from '../shared';
import { TransitionDrawer } from './TransitionDrawer';
import { TransitionSettings } from './TransitionSettings';
import { DataTable } from '../../../platform/DataTable';

interface FollowUp { due_on: string | null; status: 'not_discharged' | 'due' | 'overdue' | 'done_in_time' | 'done_late'; days_left: number | null }
interface EventRow {
  id: string; number: string; type: string; facility: string | null; admit_date: string | null; discharge_date: string | null; follow_up_due: string | null; follow_up_done_on: string | null; acknowledged_at: string | null;
  readmission: boolean | null; owner_user_id: string | null; owner_name: string | null; medication_reconciliation_id: string | null; member_id: string; first_name: string | null; last_name: string | null; follow_up: FollowUp;
}
interface Worklist { followUpDays: number; events: EventRow[]; counts: { stillAdmitted: number; due: number; overdue: number; doneInTime: number; doneLate: number; notAcknowledged: number } }
type Filter = 'all' | FollowUp['status'] | 'not_acknowledged';
const STAYS = ['ed_visit', 'hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment'];
const HOW = ['Phone call', 'Home visit', 'Facility visit', 'Video', 'Office visit', 'Via family or caregiver', 'Other'];

function followUpTag(f: FollowUp) {
  switch (f.status) {
    case 'not_discharged': return <Tag variant="outlined">Admitted</Tag>;
    case 'overdue': return <Tag color="red" variant="outlined">Overdue by {Math.abs(f.days_left ?? 0)} day{Math.abs(f.days_left ?? 0) === 1 ? '' : 's'}</Tag>;
    case 'due': return <Tag color={(f.days_left ?? 9) <= 2 ? 'gold' : 'blue'} variant="outlined">{f.days_left === 0 ? 'Due today' : `${f.days_left} day${f.days_left === 1 ? '' : 's'} left`}</Tag>;
    case 'done_in_time': return <Tag color="green" variant="outlined">On time</Tag>;
    default: return <Tag color="orange" variant="outlined">Late</Tag>;
  }
}

export function TransitionsPage() {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const today = useToday();
  const [mine, setMine] = useState(false);
  const [days, setDays] = useState(30);
  const [filter, setFilter] = useState<Filter>('all');
  const [recording, setRecording] = useState<EventRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const query = useClinical<Worklist>(['transitions', mine, days], `/transitions/worklist?days=${days}${mine ? '&mine=1' : ''}`, { keep: true });
  const canEdit = can('transition_event.edit');

  const acknowledge = async (event: EventRow) => {
    try { await cPost(`/transitions/${event.id}/acknowledge`); message.success('Acknowledged'); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  const openRecord = (event: EventRow) => setRecording(event);
  const saveFollowUp = async () => {
    if (!recording) return;
    let values: { doneOn?: string; how?: string; pcpVisitOn?: string };
    try { values = await form.validateFields(); } catch { return; }
    setSaving(true);
    try {
      await cPost(`/transitions/${recording.id}/follow-up`, { doneOn: values.doneOn, how: values.how || null, ...(values.pcpVisitOn ? { pcpVisitOn: values.pcpVisitOn } : {}) });
      message.success('Follow-up recorded'); setRecording(null); refresh();
    } catch (e) { message.error(errorText(e, 'Could not save the follow-up.')); }
    finally { setSaving(false); }
  };

  const columns: ColumnsType<EventRow> = [
    { title: 'Member', key: 'member', fixed: 'left', render: (_, e) => <MemberLink id={e.member_id} name={[e.last_name, e.first_name].filter(Boolean).join(', ')} /> },
    { title: 'Type', dataIndex: 'type', render: (v: string, e) => <span><PickTag list="transition_type" value={v} />{e.readmission ? <Tag color="volcano" variant="outlined">Readmission</Tag> : null}</span> },
    { title: 'Facility', dataIndex: 'facility', render: (v: string | null, e) => <Button type="link" className="cl-link-button" onClick={() => setOpenId(e.id)}>{v || e.number}</Button> },
    { title: 'Admit date', dataIndex: 'admit_date', sorter: (a, b) => String(a.admit_date ?? '').localeCompare(String(b.admit_date ?? '')), render: (v: string | null) => formatDate(v) || <span className="ss-empty">—</span> },
    { title: 'Discharge date', dataIndex: 'discharge_date', render: (v: string | null, e) => formatDate(v) || <span className="ss-empty">{STAYS.includes(e.type) ? 'Admitted' : '—'}</span> },
    { title: 'Follow-up due', key: 'due', sorter: (a, b) => String(a.follow_up.due_on ?? '9').localeCompare(String(b.follow_up.due_on ?? '9')), render: (_, e) => <span className="cls-due">{e.follow_up.due_on ? formatDate(e.follow_up.due_on) : null} {followUpTag(e.follow_up)}</span> },
    { title: 'Follow-up completed', dataIndex: 'follow_up_done_on', render: (v: string | null) => formatDate(v) || <span className="ss-empty">—</span> },
    { title: 'Med reconciliation', dataIndex: 'medication_reconciliation_id', render: (v: string | null, e) => (v ? <Tag color="green" variant="outlined">Complete</Tag> : e.discharge_date ? <Tag variant="outlined">Pending</Tag> : <span className="ss-empty">—</span>) },
    { title: 'Owner', dataIndex: 'owner_name', render: (v: string | null) => v ?? <Tag color="gold" variant="outlined">Unassigned</Tag> },
    ...(canEdit ? [{
      title: 'Actions', key: 'actions', render: (_: unknown, e: EventRow) => (
        <span className="cl-row">
          {!e.acknowledged_at && <Button size="small" icon={<CheckOutlined />} onClick={() => void acknowledge(e)}>Acknowledge</Button>}
          {(e.discharge_date || !STAYS.includes(e.type)) && !e.follow_up_done_on && <Button size="small" type="primary" onClick={() => openRecord(e)}>Record follow-up</Button>}
        </span>
      ),
    }] : []),
  ];

  return (
    <div className="ss-page">
      <PageHead
        title="Transitions of care"
        extra={<span className="cl-row">{can('setup.customize') && <Button icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)}>Settings</Button>}{can('transition_event.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>Add transition</Button>}</span>}
      />
      <div className="cl-toolbar">
        <Segmented aria-label="Scope" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }]} />
        <Select aria-label="Completed follow-ups" className="cls-filter-wide" value={days} onChange={setDays} options={[{ value: 30, label: 'Completed in last 30 days' }, { value: 90, label: 'Completed in last 90 days' }, { value: 365, label: 'Completed in last year' }]} />
      </div>
      <Loadable query={query}>
        {(data) => {
          const events = data.events.filter((e) => filter === 'all' || (filter === 'not_acknowledged' ? !e.acknowledged_at : e.follow_up.status === filter));
          const n = (value: number) => (value ? ` (${value})` : '');
          return (
            <>
              <Segmented<Filter>
                aria-label="Status" className="ss-gap-bottom" value={filter} onChange={setFilter}
                options={[
                  { value: 'all', label: 'All' }, { value: 'overdue', label: `Follow-up overdue${n(data.counts.overdue)}` }, { value: 'due', label: `Follow-up due${n(data.counts.due)}` },
                  { value: 'not_acknowledged', label: `Unacknowledged${n(data.counts.notAcknowledged)}` }, { value: 'not_discharged', label: `Admitted${n(data.counts.stillAdmitted)}` },
                  { value: 'done_in_time', label: 'On time' }, { value: 'done_late', label: 'Late' },
                ]}
              />
              <div className="cl-table">
                <DataTable<EventRow> opens={{ run: (e) => setOpenId(e.id) }}
                  rowKey="id" size="middle" columns={columns} dataSource={events} scroll={{ x: 'max-content' }} showSorterTooltip={false}
                  pagination={events.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
                  locale={{ emptyText: <Blank>No transitions</Blank> }}
                />
              </div>
            </>
          );
        }}
      </Loadable>
      <Modal title="Record follow-up" open={Boolean(recording)} onCancel={() => setRecording(null)} okText="Save" confirmLoading={saving} onOk={() => void saveFollowUp()} destroyOnHidden>
        {recording && <Typography.Paragraph type="secondary">{[recording.last_name, recording.first_name].filter(Boolean).join(', ')} · {recording.facility ?? (STAYS.includes(recording.type) ? 'No facility' : 'Transition')} · {recording.discharge_date ? `Discharged ${formatDate(recording.discharge_date)}` : formatDate(recording.admit_date)} · Follow-up due {formatDate(recording.follow_up.due_on)}</Typography.Paragraph>}
        <Form form={form} layout="vertical" requiredMark="optional" preserve={false} initialValues={{ doneOn: today }}>
          <Form.Item name="doneOn" label="Follow-up date" rules={[{ required: true, message: 'Follow-up date is required.' }]}><DateInput /></Form.Item>
          <Form.Item name="how" label="Contact method"><Select allowClear placeholder="Select" options={HOW.map((h) => ({ value: h, label: h }))} /></Form.Item>
          <Form.Item name="pcpVisitOn" label="PCP visit date"><DateInput /></Form.Item>
        </Form>
      </Modal>
      <TransitionDrawer id={openId} onClose={() => setOpenId(null)} onFollowUp={() => { const e = query.data?.events.find((x) => x.id === openId); if (e) { setOpenId(null); openRecord(e); } }} />
      <TransitionSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <RecordForm object="transition_event" open={creating} onClose={() => setCreating(false)} onSaved={() => refresh()} title="Add transition" />
    </div>
  );
}
