// Staff › Time › Time off. Follows BambooHR time off: a person's requests and what they have taken this year, the requests
// waiting for a manager to decide, a calendar of who is out in the coming weeks, and every request for managers.
import { Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Typography } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Loading, addDays, useActions, usePick } from './helpers';
import { count, useWorkforce, useWorkforceRefresh } from './shared';
import { useSize } from '../../../ui/size';
import { States } from '../../../platform/Views';
import { DataTable } from '../../../platform/DataTable';
import { DATE_FORMATS } from '../../../lib/dates-input';
import { MyBalances, TeamBalances } from '../../time/Balances';
import { Icon } from '../../../ui/Icon';
import { toneOf } from '../../../ui/tone';
import { Choose } from '../../../ui/Choose';
import { Nothing, Notice, Status } from '../../../ui/Page';

interface Request { id: string; number: string | null; user_id: string; person: string; /** Empty for someone who may only know that the person is off. */ type: string | null; start_date: string; end_date: string; hours: number | null; reason: string | null; status: string; decided_by: string | null; decision_note: string | null; days: number; can_decide: boolean; /** Members’ appointments that stand on these days. */ appointments?: Array<{ id: string; at: string; title: string }>; /** Colleagues who are off or asked to be on these days. */ also_off?: Array<{ id: string; person: string; start_date: string; end_date: string; pending: boolean }> }
interface Overview { today: string; needsApproval: boolean; mine: Request[]; toDecide: Request[]; upcoming: Request[]; all: Request[]; takenThisYear: Record<string, number> }

const STATUS_COLOR: Record<string, string | undefined> = { pending: 'gold', approved: 'green', declined: 'red', cancelled: undefined };
const range = (r: Request) => (r.start_date === r.end_date ? formatDate(r.start_date) : `${formatDate(r.start_date)} to ${formatDate(r.end_date)}`);

/** Time off, a view of Time: its lists are states in the line above, kept in the address as `?state=`. */
export function TimeOff() {
  const [params, setParams] = useSearchParams();
  const { can } = useMeta();
  const refresh = useWorkforceRefresh();
  const data = useWorkforce<Overview>('time-off');
  const manage = can('workforce.manage') || can('scheduling.manage_others');
  // The button stands in the page's head (TimePage) and in an empty list, and asks by the address.
  const asking = params.get('ask') === '1'; const setAsking = (on: boolean) => setParams((now) => { const next = new URLSearchParams(now); if (on) next.set('ask', '1'); else next.delete('ask'); return next; }, { replace: true });
  const d = data.data; const phone = useSize() === 'phone';
  const states = [
    { value: 'mine', label: phone ? 'Mine' : 'My time off' },
    ...(d && (d.toDecide.length > 0 || manage) ? [{ value: 'decide', label: phone ? 'Pending' : 'Pending requests', count: d.toDecide.length }] : []),
    { value: 'calendar', label: phone ? 'Calendar' : 'Team calendar' },
    ...(manage || can('time.manage') || (d?.toDecide.length ?? 0) > 0 ? [{ value: 'balances', label: 'Balances' }] : []),
    ...(manage ? [{ value: 'all', label: phone ? 'All' : 'All requests' }] : []),
  ];
  const asked = params.get('state') ?? 'mine'; const state = states.some((x) => x.value === asked) ? asked : 'mine';
  return (
    <>
      <div className="ss-list-toolbar">
        <States value={state} options={states} go={(x) => { refresh(); setParams((now) => { const next = new URLSearchParams(now); if (x === 'mine') next.delete('state'); else next.set('state', x); return next; }, { replace: true }); }} />
      </div>
      {state === 'balances' ? <TeamBalances /> : state === 'decide' && d ? <Decide rows={d.toDecide} /> : <Loading query={data}>{(o) => (state === 'calendar' ? <TeamCalendar overview={o} /> : state === 'all' ? <AllRequests rows={o.all} /> : <Mine overview={o} onAsk={() => setAsking(true)} />)}</Loading>}
      {asking && <RequestDialog manage={can('workforce.manage')} needsApproval={d?.needsApproval ?? true} onClose={() => setAsking(false)} onDone={refresh} />}
    </>
  );
}

function StatusTag({ status }: { status: string }) {
  const pick = usePick();
  return <Status tone={toneOf(STATUS_COLOR[status])}>{pick('wf_time_off_status', status)}</Status>;
}

function Mine({ overview, onAsk }: { overview: Overview; onAsk: () => void }) {
  const pick = usePick();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const today = overview.today;
  const columns: ColumnsType<Request> = [
    { title: 'Type', key: 't', render: (_, r) => <strong>{pick('time_off_type', r.type)}</strong> },
    { title: 'Dates', key: 'd', defaultSortOrder: 'descend', sorter: (a, b) => a.start_date.localeCompare(b.start_date), render: (_, r) => range(r) },
    { title: 'Days', dataIndex: 'days', align: 'right', render: (v, r) => (r.hours != null ? count(Number(r.hours), 'hour') : v) },
    { title: 'Status', key: 's', render: (_, r) => <StatusTag status={r.status} /> },
    { title: 'Decision', key: 'n', responsive: ['md'], render: (_, r) => [r.decided_by, r.decision_note].filter(Boolean).join(' · ') },
    { title: '', key: 'a', align: 'right', render: (_, r) => ((r.status === 'pending' || r.status === 'approved') && r.end_date >= today ? (
      <Popconfirm title="Cancel this request?" okText="Cancel request" cancelText="Keep" onConfirm={() => void act.save(() => api(`/api/workforce/time-off/${r.id}/cancel`, { json: {} }), 'Request canceled').then((ok) => ok && refresh())}><Button size="small">Cancel request</Button></Popconfirm>
    ) : null) },
  ];
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <MyBalances />
      <DataTable<Request> opens={null} rowKey="id" size="middle" columns={columns} dataSource={overview.mine} pagination={false} locale={{ emptyText: <Nothing sign="calendar" title="No time off requests" action={<Button type="primary" icon={<Icon name="plus" />} onClick={onAsk}>Request time off</Button>}>Ask for the days you will be away. You see here what was decided.</Nothing> }} cards={[]} scroll={{ x: 'max-content' }} />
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
        {manage && <Form.Item name="userId" required label="Staff member"><Select showSearch optionFilterProp="label" options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
        <Form.Item name="type" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><Select options={(picklist('time_off_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="dates" label="Dates" rules={[{ required: true, message: 'Dates are required.' }]}><DatePicker.RangePicker className="ss-full" format={DATE_FORMATS} disabledDate={(d) => d.isBefore(dayjs(agencyToday()).subtract(30, 'day'), 'day')} /></Form.Item>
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
  const [visits, setVisits] = useState<Request | null>(null);
  const [form] = Form.useForm<{ note: string }>();
  const decide = (row: Request, approve: boolean, note?: string) => act.save(() => api(`/api/workforce/time-off/${row.id}/decide`, { json: { approve, note } }), approve ? 'Request approved' : 'Request denied').then((ok) => { if (ok) refresh(); return ok; });
  return (
    <>
      <DataTable<Request> opens={null} rowKey="id" size="middle" dataSource={rows} pagination={false} locale={{ emptyText: 'No pending requests' }} cards={[]} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Staff member', key: 'p', sorter: (a, b) => a.person.localeCompare(b.person), render: (_, r) => <strong>{r.person}</strong> },
          { title: 'Type', key: 't', render: (_, r) => pick('time_off_type', r.type) },
          { title: 'Dates', key: 'd', defaultSortOrder: 'ascend', sorter: (a, b) => a.start_date.localeCompare(b.start_date), render: (_, r) => range(r) },
          { title: 'Days', dataIndex: 'days', align: 'right' },
          { title: 'Appointments', key: 'v', render: (_, r) => (r.appointments?.length ? <Button size="small" type="link" onClick={() => setVisits(r)}>{count(r.appointments.length, 'appointment')}</Button> : null) }, { title: 'Also off', key: 'o', render: (_, r) => (r.also_off?.length ? <span className="tm-entries">{r.also_off.map((x) => <span key={x.id}>{x.person}{x.pending ? ' (asked)' : ''}</span>)}</span> : null) }, { title: 'Reason', dataIndex: 'reason' },
          { title: 'Actions', key: 'a', render: (_, r) => (
            <Space wrap size={4}>
              <Button data-saves size="small" onClick={() => { form.resetFields(); setDeciding({ row: r, approve: true }); }}>Approve</Button>
              <Button size="small" onClick={() => { form.resetFields(); setDeciding({ row: r, approve: false }); }}>Deny</Button>
            </Space>
          ) },
        ]} />
      <Modal open={Boolean(visits)} title={visits ? `Appointments of ${visits.person}` : ''} footer={<Button onClick={() => setVisits(null)}>Close</Button>} onCancel={() => setVisits(null)}>{visits && <Visits list={visits.appointments ?? []} />}</Modal>
      <Modal open={Boolean(deciding)} title={deciding?.approve ? 'Approve time off' : 'Deny time off'} okText={deciding?.approve ? 'Approve' : 'Deny'} okButtonProps={{ danger: deciding?.approve === false }} onCancel={() => setDeciding(null)} destroyOnHidden
        onOk={() => void form.validateFields().then(async (v) => { if (await decide(deciding!.row, deciding!.approve, v.note?.trim() || undefined)) setDeciding(null); }).catch(() => null)}>
        <p>{deciding?.row.person}, {deciding ? range(deciding.row) : ''}</p>
{deciding && <Notice of={[
          (deciding.row.also_off?.length ?? 0) > 0 && { tone: 'info', title: `Also off: ${deciding.row.also_off!.map((x) => x.person).join(', ')}` },
          deciding.approve && (deciding.row.appointments?.length ?? 0) > 0 && { tone: 'info', title: `${count(deciding.row.appointments!.length, 'appointment')} on these days`, why: 'Approving creates a task to reschedule.', details: <Visits list={deciding.row.appointments!} /> },
        ]} />}
        <Form form={form} layout="vertical"><Form.Item name="note" label="Comments" rules={deciding?.approve ? [] : [{ required: true, whitespace: true, message: 'Comments are required.' }]}><Input.TextArea rows={3} maxLength={600} /></Form.Item></Form>
      </Modal>
    </>
  );
}

const Visits = ({ list }: { list: Array<{ id: string; at: string; title: string }> }) => <ul className="l-list l-grid l-g8">{list.map((v) => <li key={v.id}><Link to={`/calendar?event=${encodeURIComponent(v.id)}`} target="_blank">{formatDateTime(v.at)}</Link> {v.title}</li>)}</ul>;

function TeamCalendar({ overview }: { overview: Overview }) {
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
    <div className="wf-stack l-flex l-col l-g16">
      <div><Choose view label="Weeks" value={String(weeks)} onChange={(v) => setWeeks(Number(v))} options={[{ value: '2', label: '2 weeks' }, { value: '6', label: '6 weeks' }, { value: '12', label: '12 weeks' }]} /></div>
      {days.length === 0 ? <Typography.Text type="secondary">No time off in the next {count(weeks, 'week')}</Typography.Text> : (
        <ul className="l-list l-flex l-col l-g6">
          {days.map((d) => (
            <li key={d.day} className={`wf-agenda-day${d.day === overview.today ? ' wf-agenda-today' : ''}`}>
              <span className="l-medium">{dayjs(d.day).format('ddd, MMM D')}</span>
              <span className="wf-agenda-people l-flex l-wrap l-g4 l-min0">{d.people.map((p) => <Status key={p.id} tone="none">{p.person}{p.hours != null ? `, ${count(Number(p.hours), 'hour')}` : ''}</Status>)}</span>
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
    <div className="wf-stack l-flex l-col l-g16">
      <div className="wf-filters">
        <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} />
        <Select allowClear placeholder="Status" aria-label="Status" value={status} onChange={setStatus} options={(picklist('wf_time_off_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Select allowClear placeholder="Type" aria-label="Type" value={type} onChange={setType} options={(picklist('time_off_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
      </div>
      <DataTable<Request> opens={null} rowKey="id" size="middle" dataSource={shown} pagination={shown.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No time off requests' }} cards={[]} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Staff member', key: 'p', sorter: (a, b) => a.person.localeCompare(b.person), render: (_, r) => <strong>{r.person}</strong> },
          { title: 'Type', key: 't', render: (_, r) => pick('time_off_type', r.type) },
          { title: 'Dates', key: 'd', defaultSortOrder: 'descend', sorter: (a, b) => a.start_date.localeCompare(b.start_date), render: (_, r) => range(r) },
          { title: 'Days', dataIndex: 'days', align: 'right' },
          { title: 'Status', key: 's', render: (_, r) => <StatusTag status={r.status} /> },
          { title: 'Decision', key: 'n', responsive: ['md'], render: (_, r) => [r.decided_by, r.decision_note].filter(Boolean).join(' · ') },
        ]} />
    </div>
  );
}
