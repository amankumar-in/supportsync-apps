// Staff › Time off. Follows BambooHR time off: a person's requests and what they have taken this year, the requests
// waiting for a manager to decide, a calendar of who is out in the coming weeks, and every request for managers.
import { PlusOutlined } from '@ant-design/icons';
import { Badge, Button, DatePicker, Form, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Space, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Loading, addDays, useActions, usePick } from './helpers';
import { count, StaffPageFrame, useWorkforce, useWorkforceRefresh } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { DATE_FORMATS } from '../../../lib/dates-input';

interface Request { id: string; number: string | null; user_id: string; person: string; type: string; start_date: string; end_date: string; hours: number | null; reason: string | null; status: string; decided_by: string | null; decision_note: string | null; days: number; can_decide: boolean }
interface Overview { today: string; needsApproval: boolean; mine: Request[]; toDecide: Request[]; upcoming: Request[]; all: Request[]; takenThisYear: Record<string, number> }

const STATUS_COLOR: Record<string, string | undefined> = { pending: 'gold', approved: 'green', declined: 'red', cancelled: undefined };
const range = (r: Request) => (r.start_date === r.end_date ? formatDate(r.start_date) : `${formatDate(r.start_date)} – ${formatDate(r.end_date)}`);

export function TimeOffPage() {
  const [params, setParams] = useSearchParams();
  const { can } = useMeta();
  const refresh = useWorkforceRefresh();
  const data = useWorkforce<Overview>('time-off');
  const tab = params.get('tab') ?? 'mine';
  const manage = can('workforce.manage') || can('scheduling.manage_others');
  const [asking, setAsking] = useState(false);
  const d = data.data;
  const items = [
    { key: 'mine', label: 'My time off', children: <Loading query={data}>{(o) => <Mine overview={o} />}</Loading> },
    ...(d && (d.toDecide.length > 0 || manage) ? [{ key: 'decide', label: <Badge count={d.toDecide.length} size="small" offset={[8, -2]}>Pending requests</Badge>, children: <Decide rows={d.toDecide} /> }] : []),
    { key: 'calendar', label: 'Team calendar', children: <Loading query={data}>{(o) => <TeamCalendar overview={o} />}</Loading> },
    ...(manage ? [{ key: 'all', label: 'All requests', children: <Loading query={data}>{(o) => <AllRequests rows={o.all} />}</Loading> }] : []),
  ];
  return (
    <StaffPageFrame title="Time off" actions={<Button type="primary" icon={<PlusOutlined />} onClick={() => setAsking(true)}>Request time off</Button>}>
      <Tabs activeKey={items.some((i) => i.key === tab) ? tab : 'mine'} onChange={(key) => { refresh(); setParams(key === 'mine' ? {} : { tab: key }, { replace: true }); }} items={items} />
      {asking && <RequestDialog manage={can('workforce.manage')} needsApproval={d?.needsApproval ?? true} onClose={() => setAsking(false)} onDone={refresh} />}
    </StaffPageFrame>
  );
}

function StatusTag({ status }: { status: string }) {
  const pick = usePick();
  return <Tag color={STATUS_COLOR[status]} variant="filled">{pick('wf_time_off_status', status)}</Tag>;
}

function Mine({ overview }: { overview: Overview }) {
  const pick = usePick();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const today = overview.today;
  const taken = Object.entries(overview.takenThisYear);
  const columns: ColumnsType<Request> = [
    { title: 'Request', dataIndex: 'number', responsive: ['lg'] },
    { title: 'Type', key: 't', render: (_, r) => pick('time_off_type', r.type) },
    { title: 'Dates', key: 'd', defaultSortOrder: 'descend', sorter: (a, b) => a.start_date.localeCompare(b.start_date), render: (_, r) => range(r) },
    { title: 'Days', dataIndex: 'days', align: 'right', render: (v, r) => (r.hours != null ? count(Number(r.hours), 'hour') : v) },
    { title: 'Status', key: 's', render: (_, r) => <StatusTag status={r.status} /> },
    { title: 'Decision', key: 'n', responsive: ['md'], render: (_, r) => [r.decided_by, r.decision_note].filter(Boolean).join(' · ') },
    { title: '', key: 'a', align: 'right', render: (_, r) => ((r.status === 'pending' || r.status === 'approved') && r.end_date >= today ? (
      <Popconfirm title="Cancel this request?" okText="Cancel request" cancelText="Keep" onConfirm={() => void act.save(() => api(`/api/workforce/time-off/${r.id}/cancel`, { json: {} }), 'Request cancelled').then((ok) => ok && refresh())}><Button size="small" type="link" danger>Cancel</Button></Popconfirm>
    ) : null) },
  ];
  return (
    <div className="wf-stack">
      <section className="wf-figures" aria-label="Days taken this year">
        {taken.length === 0 ? <div className="wf-figure"><span className="wf-figure-value">0</span><span className="wf-figure-label">Days taken this year</span></div> : taken.map(([type, n]) => <div key={type} className="wf-figure"><span className="wf-figure-value">{n}</span><span className="wf-figure-label">{pick('time_off_type', type)} days this year</span></div>)}
      </section>
      <DataTable<Request> opens={null} rowKey="id" size="middle" columns={columns} dataSource={overview.mine} pagination={false} locale={{ emptyText: 'No time off requests' }} scroll={{ x: 'max-content' }} />
    </div>
  );
}

function RequestDialog({ manage, needsApproval, onClose, onDone }: { manage: boolean; needsApproval: boolean; onClose: () => void; onDone: () => void }) {
  const { meta, picklist } = useMeta();
  const act = useActions();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const dates = Form.useWatch('dates', form) as [dayjs.Dayjs, dayjs.Dayjs] | undefined;
  const oneDay = Boolean(dates && dates[0] && dates[1] && dates[0].isSame(dates[1], 'day'));
  return (
    <Modal open title="Request time off" okText={needsApproval ? 'Submit request' : 'Save'} confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => {
        setBusy(true);
        const ok = await act.save(() => api('/api/workforce/time-off', { json: { type: v.type, startDate: v.dates[0].format('YYYY-MM-DD'), endDate: v.dates[1].format('YYYY-MM-DD'), hours: oneDay ? v.hours ?? undefined : undefined, reason: v.reason?.trim() || undefined, userId: v.userId && v.userId !== meta.user.id ? v.userId : undefined } }), v.userId && v.userId !== meta.user.id ? 'Time off added' : needsApproval ? 'Request submitted for approval' : 'Time off added');
        setBusy(false);
        if (ok) { onDone(); onClose(); }
      }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ userId: meta.user.id }}>
        {manage && <Form.Item name="userId" label="Staff member"><Select showSearch optionFilterProp="label" options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
        <Form.Item name="type" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><Select options={(picklist('time_off_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="dates" label="Dates" rules={[{ required: true, message: 'Dates is required.' }]}><DatePicker.RangePicker format={DATE_FORMATS} disabledDate={(d) => d.isBefore(dayjs(agencyToday()).subtract(30, 'day'), 'day')} /></Form.Item>
        {oneDay && <Form.Item name="hours" label="Hours"><InputNumber min={0.25} max={24} step={0.25} /></Form.Item>}
        <Form.Item name="reason" label="Reason"><Input.TextArea rows={2} maxLength={600} /></Form.Item>
      </Form>
    </Modal>
  );
}

function Decide({ rows }: { rows: Request[] }) {
  const pick = usePick();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const [deciding, setDeciding] = useState<{ row: Request; approve: boolean } | null>(null);
  const [form] = Form.useForm<{ note: string }>();
  const decide = (row: Request, approve: boolean, note?: string) => act.save(() => api(`/api/workforce/time-off/${row.id}/decide`, { json: { approve, note } }), approve ? 'Request approved' : 'Request denied').then((ok) => { if (ok) refresh(); return ok; });
  return (
    <>
      <DataTable<Request> opens={null} rowKey="id" size="middle" dataSource={rows} pagination={false} locale={{ emptyText: 'No pending requests' }} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Staff member', dataIndex: 'person', sorter: (a, b) => a.person.localeCompare(b.person) },
          { title: 'Type', key: 't', render: (_, r) => pick('time_off_type', r.type) },
          { title: 'Dates', key: 'd', defaultSortOrder: 'ascend', sorter: (a, b) => a.start_date.localeCompare(b.start_date), render: (_, r) => range(r) },
          { title: 'Days', dataIndex: 'days', align: 'right' },
          { title: 'Reason', dataIndex: 'reason', responsive: ['md'] },
          { title: 'Actions', key: 'a', render: (_, r) => (
            <Space wrap size={4}>
              <Button size="small" type="primary" onClick={() => { form.resetFields(); setDeciding({ row: r, approve: true }); }}>Approve</Button>
              <Button size="small" danger onClick={() => { form.resetFields(); setDeciding({ row: r, approve: false }); }}>Deny</Button>
            </Space>
          ) },
        ]} />
      <Modal open={Boolean(deciding)} title={deciding?.approve ? 'Approve time off' : 'Deny time off'} okText={deciding?.approve ? 'Approve' : 'Deny'} okButtonProps={{ danger: deciding?.approve === false }} onCancel={() => setDeciding(null)} destroyOnHidden
        onOk={() => void form.validateFields().then(async (v) => { if (await decide(deciding!.row, deciding!.approve, v.note?.trim() || undefined)) setDeciding(null); }).catch(() => null)}>
        <Typography.Paragraph>{deciding?.row.person} · {deciding ? range(deciding.row) : ''}</Typography.Paragraph>
        <Form form={form} layout="vertical"><Form.Item name="note" label="Comments" rules={deciding?.approve ? [] : [{ required: true, whitespace: true, message: 'Comments is required.' }]}><Input.TextArea rows={3} maxLength={600} /></Form.Item></Form>
      </Modal>
    </>
  );
}

function TeamCalendar({ overview }: { overview: Overview }) {
  const pick = usePick();
  const [weeks, setWeeks] = useState(6);
  const days = useMemo(() => {
    const out: Array<{ day: string; people: Request[] }> = [];
    for (let i = 0; i < weeks * 7; i += 1) {
      const day = addDays(overview.today, i);
      const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const people = overview.upcoming.filter((r) => r.start_date <= day && r.end_date >= day);
      if (people.length) out.push({ day, people });
    }
    return out;
  }, [overview, weeks]);
  return (
    <div className="wf-stack">
      <Segmented value={weeks} onChange={(v) => setWeeks(Number(v))} options={[{ value: 2, label: '2 weeks' }, { value: 6, label: '6 weeks' }, { value: 12, label: '12 weeks' }]} />
      {days.length === 0 ? <Typography.Text type="secondary">No time off in the next {count(weeks, 'week')}</Typography.Text> : (
        <ul className="wf-agenda">
          {days.map((d) => (
            <li key={d.day} className={`wf-agenda-day${d.day === overview.today ? ' wf-agenda-today' : ''}`}>
              <span className="wf-agenda-date">{dayjs(d.day).format('ddd, MMM D')}</span>
              <span className="wf-agenda-people">{d.people.map((p) => <Tag key={p.id} variant="filled">{p.person} · {pick('time_off_type', p.type)}{p.hours != null ? ` · ${count(Number(p.hours), 'hour')}` : ''}</Tag>)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AllRequests({ rows }: { rows: Request[] }) {
  const pick = usePick();
  const { picklist } = useMeta();
  const [status, setStatus] = useState<string>();
  const [type, setType] = useState<string>();
  const [q, setQ] = useState('');
  const shown = rows.filter((r) => (!status || r.status === status) && (!type || r.type === type) && (!q.trim() || r.person.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <div className="wf-stack">
      <div className="wf-filters">
        <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} />
        <Select allowClear placeholder="Status" aria-label="Status" value={status} onChange={setStatus} options={(picklist('wf_time_off_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Select allowClear placeholder="Type" aria-label="Type" value={type} onChange={setType} options={(picklist('time_off_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
      </div>
      <DataTable<Request> opens={null} rowKey="id" size="middle" dataSource={shown} pagination={shown.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No time off requests' }} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Staff member', dataIndex: 'person', sorter: (a, b) => a.person.localeCompare(b.person) },
          { title: 'Type', key: 't', render: (_, r) => pick('time_off_type', r.type) },
          { title: 'Dates', key: 'd', defaultSortOrder: 'descend', sorter: (a, b) => a.start_date.localeCompare(b.start_date), render: (_, r) => range(r) },
          { title: 'Days', dataIndex: 'days', align: 'right' },
          { title: 'Status', key: 's', render: (_, r) => <StatusTag status={r.status} /> },
          { title: 'Decision', key: 'n', responsive: ['md'], render: (_, r) => [r.decided_by, r.decision_note].filter(Boolean).join(' · ') },
        ]} />
    </div>
  );
}
