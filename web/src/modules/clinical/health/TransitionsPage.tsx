// Hospital follow-ups: emergency visits, hospital stays and other transitions, with the follow-up after each.
import { CheckOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Form, Modal, Segmented, Select, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { RecordForm } from '../../../platform/RecordForm';
import { cPost, errorText, useClinical, useRefreshClinical, useToday } from '../api';
import { Blank, Loadable, MemberLink, PageHead, PickTag, StatTile } from '../shared';

interface FollowUp { due_on: string | null; status: 'not_discharged' | 'due' | 'overdue' | 'done_in_time' | 'done_late'; days_left: number | null }
interface EventRow {
  id: string; number: string; type: string; facility: string | null; admit_date: string | null; discharge_date: string | null; follow_up_due: string | null; follow_up_done_on: string | null; acknowledged_at: string | null;
  readmission: boolean | null; owner_user_id: string | null; owner_name: string | null; medication_reconciliation_id: string | null; member_id: string; first_name: string | null; last_name: string | null; follow_up: FollowUp;
}
interface Worklist { followUpDays: number; events: EventRow[]; counts: { stillAdmitted: number; due: number; overdue: number; doneInTime: number; doneLate: number; notAcknowledged: number } }
type Filter = 'all' | FollowUp['status'] | 'not_acknowledged';
const HOW = ['Phone call', 'Home visit', 'Visit at the facility', 'Video', 'Office visit', 'Through a family member or helper', 'Other'];

function followUpTag(f: FollowUp) {
  switch (f.status) {
    case 'not_discharged': return <Tag variant="outlined">Still there</Tag>;
    case 'overdue': return <Tag color="red" variant="outlined">Overdue by {Math.abs(f.days_left ?? 0)} day{Math.abs(f.days_left ?? 0) === 1 ? '' : 's'}</Tag>;
    case 'due': return <Tag color={(f.days_left ?? 9) <= 2 ? 'gold' : 'blue'} variant="outlined">{f.days_left === 0 ? 'Due today' : `${f.days_left} day${f.days_left === 1 ? '' : 's'} left`}</Tag>;
    case 'done_in_time': return <Tag color="green" variant="outlined">Done in time</Tag>;
    default: return <Tag color="orange" variant="outlined">Done late</Tag>;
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
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const query = useClinical<Worklist>(['transitions', mine, days], `/transitions/worklist?days=${days}${mine ? '&mine=1' : ''}`, { keep: true });
  const canEdit = can('transition_event.edit');

  const acknowledge = async (event: EventRow) => {
    try { await cPost(`/transitions/${event.id}/acknowledge`); message.success('Marked as seen'); refresh(); }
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
    } catch (e) { message.error(errorText(e, 'The follow-up could not be saved.')); }
    finally { setSaving(false); }
  };

  const columns: ColumnsType<EventRow> = [
    { title: 'Member', key: 'member', fixed: 'left', render: (_, e) => <MemberLink id={e.member_id} name={[e.last_name, e.first_name].filter(Boolean).join(', ')} /> },
    { title: 'Event', dataIndex: 'type', render: (v: string, e) => <span><PickTag list="transition_type" value={v} />{e.readmission ? <Tooltip title="Back in hospital within 30 days of an earlier stay"><Tag color="volcano" variant="outlined">Readmission</Tag></Tooltip> : null}</span> },
    { title: 'Facility', dataIndex: 'facility', render: (v: string | null, e) => <Link to={`/o/transition_event/${e.id}`}>{v || e.number}</Link> },
    { title: 'Admitted or arrived', dataIndex: 'admit_date', sorter: (a, b) => String(a.admit_date ?? '').localeCompare(String(b.admit_date ?? '')), render: (v: string | null) => formatDate(v) || <span className="ss-empty">—</span> },
    { title: 'Discharged or left', dataIndex: 'discharge_date', render: (v: string | null) => formatDate(v) || <span className="ss-empty">Not yet</span> },
    { title: 'Follow-up due', key: 'due', sorter: (a, b) => String(a.follow_up.due_on ?? '9').localeCompare(String(b.follow_up.due_on ?? '9')), render: (_, e) => <span className="cls-due">{e.follow_up.due_on ? formatDate(e.follow_up.due_on) : null} {followUpTag(e.follow_up)}</span> },
    { title: 'Follow-up done', dataIndex: 'follow_up_done_on', render: (v: string | null) => formatDate(v) || <span className="ss-empty">—</span> },
    { title: 'Medication review', dataIndex: 'medication_reconciliation_id', render: (v: string | null, e) => (v ? <Tag color="green" variant="outlined">Done</Tag> : e.discharge_date ? <Tag variant="outlined">Not done</Tag> : <span className="ss-empty">—</span>) },
    { title: 'Owner', dataIndex: 'owner_name', render: (v: string | null) => v ?? <Tag color="gold" variant="outlined">No owner</Tag> },
    ...(canEdit ? [{
      title: 'Actions', key: 'actions', render: (_: unknown, e: EventRow) => (
        <span className="cl-row">
          {!e.acknowledged_at && <Button size="small" icon={<CheckOutlined />} onClick={() => void acknowledge(e)}>Mark as seen</Button>}
          {e.discharge_date && !e.follow_up_done_on && <Button size="small" type="primary" onClick={() => openRecord(e)}>Record follow-up</Button>}
        </span>
      ),
    }] : []),
  ];

  return (
    <div className="ss-page">
      <PageHead
        title="Hospital follow-ups" sub="Emergency visits, hospital stays and other moves between settings, and the follow-up after each."
        extra={can('transition_event.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>Record a hospital stay or transition</Button> : undefined}
      />
      <div className="cl-toolbar">
        <Segmented aria-label="Whose events" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'Everyone’s' }, { value: 'mine', label: 'Mine' }]} />
        <Select aria-label="How far back finished follow-ups are shown" className="cls-filter-wide" value={days} onChange={setDays} options={[{ value: 30, label: 'Finished in the last 30 days' }, { value: 90, label: 'Finished in the last 90 days' }, { value: 365, label: 'Finished in the last year' }]} />
      </div>
      <Loadable query={query}>
        {(data) => {
          const events = data.events.filter((e) => filter === 'all' || (filter === 'not_acknowledged' ? !e.acknowledged_at : e.follow_up.status === filter));
          const tile = (key: Filter, label: string, value: number, tone?: 'good' | 'warn' | 'bad') => <StatTile label={label} value={value} tone={value ? tone : undefined} active={filter === key} onClick={() => setFilter(filter === key ? 'all' : key)} />;
          return (
            <>
              <div className="cl-tiles">
                {tile('overdue', 'Follow-up overdue', data.counts.overdue, 'bad')}
                {tile('due', 'Follow-up due', data.counts.due, 'warn')}
                {tile('not_discharged', 'Still in the hospital', data.counts.stillAdmitted)}
                {tile('not_acknowledged', 'Not seen yet', data.counts.notAcknowledged, 'warn')}
                {tile('done_in_time', 'Done in time', data.counts.doneInTime, 'good')}
                {tile('done_late', 'Done late', data.counts.doneLate)}
              </div>
              <Typography.Paragraph type="secondary" className="cl-small">Follow-up is due {data.followUpDays} days after discharge. This is your agency’s setting, not a confirmed plan rule.</Typography.Paragraph>
              <div className="cl-table">
                <Table<EventRow>
                  rowKey="id" size="middle" columns={columns} dataSource={events} scroll={{ x: 'max-content' }} showSorterTooltip={false}
                  pagination={events.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
                  locale={{ emptyText: <Blank>{filter === 'all' ? 'No hospital stays or transitions need follow-up.' : 'Nothing matches this filter.'}</Blank> }}
                />
              </div>
            </>
          );
        }}
      </Loadable>
      <Modal title="Record the follow-up" open={Boolean(recording)} onCancel={() => setRecording(null)} okText="Save" confirmLoading={saving} onOk={() => void saveFollowUp()} destroyOnHidden>
        {recording && <Typography.Paragraph type="secondary">{[recording.last_name, recording.first_name].filter(Boolean).join(', ')}: {recording.facility ?? 'facility not named'}, discharged {formatDate(recording.discharge_date)}. Follow-up was due {formatDate(recording.follow_up.due_on)}.</Typography.Paragraph>}
        <Form form={form} layout="vertical" requiredMark="optional" preserve={false} initialValues={{ doneOn: today }}>
          <Form.Item name="doneOn" label="Date the follow-up was done" rules={[{ required: true, message: 'Enter the date.' }]}><DateInput /></Form.Item>
          <Form.Item name="how" label="How"><Select allowClear placeholder="Choose" options={HOW.map((h) => ({ value: h, label: h }))} /></Form.Item>
          <Form.Item name="pcpVisitOn" label="Doctor’s visit after discharge" extra="Leave empty if there has not been one yet."><DateInput /></Form.Item>
          <Typography.Text type="secondary">Write what happened in a note on the member’s chart. This screen records only that the follow-up was done and when.</Typography.Text>
        </Form>
      </Modal>
      <RecordForm object="transition_event" open={creating} onClose={() => setCreating(false)} onSaved={() => refresh()} title="Record a hospital stay or transition" />
    </div>
  );
}
