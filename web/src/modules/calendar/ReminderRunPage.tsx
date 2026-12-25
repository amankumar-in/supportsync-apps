// Reminders: choose a day, see who will be reminded and what they will get, send, and follow the answers. Precedent: the
// appointment reminder list in athenaOne. The automatic reminders are set under Scheduling rules; this is the run by hand.
import { LeftOutlined, ReloadOutlined, RightOutlined, SendOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Empty, Popover, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useScheduleSets } from './ScheduleSets';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { errorText, fetchEvent, useCalContext, useRefreshCalendar } from './api';
import { CalHost, useCalHost } from './host';
import { notSentText } from './not-sent';
import { CalPage, DayPicker, StaffSelect, StatusTag } from './shared';
import { addDays, clock, dayOf, isDay, longDate, minuteOf, shortDate, today as todayIn } from './time';

interface Line {
  instance_id: string; member_id: string; member_name: string | null; start_at: string; status: string; agency_status: string | null; staff_name: string | null; appointment_type: string | null; state: string; why?: string; channel: 'sms' | 'email' | null; to: string | null;
  text: string | null; send_after: string | null; last_reminded_at: string | null; last_channel: string | null; delivery: string | null; answer: 'confirmed' | 'cancelled' | 'cannot_come' | 'waiting' | null; answered_at: string | null;
}
const ANSWER: Record<string, [string, string | undefined]> = { confirmed: ['Confirmed', 'green'], cancelled: ['Canceled', 'red'], cannot_come: ['Can’t come', 'red'], waiting: ['No answer yet', undefined] };
const DELIVERY: Record<string, string> = { queued: 'Waiting to send', sent: 'Sent', delivered: 'Delivered', failed: 'Failed', blocked: 'Blocked', cancelled: 'Canceled' };
const sameStaff = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const channelName = (c: string | null) => (c === 'sms' ? 'Text' : c === 'email' ? 'Email' : '');

export function ReminderRunPage() { return <CalHost><ReminderRun /></CalHost>; }

function ReminderRun() {
  const { tz, format, boot } = useCalContext();
  const { option, can } = useMeta();
  const { message, modal } = App.useApp();
  const host = useCalHost();
  const refresh = useRefreshCalendar();
  const [params, setParams] = useSearchParams();
  const today = todayIn(tz);
  const asked = params.get('date'); const date = isDay(asked) ? asked! : addDays(today, 1);
  const setDate = (d: string) => { setChosen(null); setParams({ date: d }, { replace: true }); };
  const [staff, setStaff] = useState<string[]>([]);
  const [site, setSite] = useState<string | undefined>();
  const [types, setTypes] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>(['scheduled']);
  const [channel, setChannel] = useState<'any' | 'sms' | 'email'>('any');
  const [template, setTemplate] = useState<string | undefined>();
  const [again, setAgain] = useState(false);
  /** Null means every member who can be reminded. */
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [sending, setSending] = useState(false);
  const criteria = { date, staff_ids: staff, ...(site ? { site_id: site } : {}), appointment_type_ids: types, statuses, channels: channel === 'any' ? ['sms', 'email'] : [channel], ...(template ? { template_id: template } : {}), include_reminded: again };
  const list = useQuery({ queryKey: ['cal', 'reminder-run', criteria], queryFn: () => act<{ ready: number; lines: Line[] }>('list_reminder_run', criteria), refetchInterval: 60_000 });
  const templates = useQuery({ queryKey: ['records', 'message_template', 'reminder-run'], enabled: can('message_template.view'), queryFn: () => listRecords('message_template', { pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] }) });
  const usable = useMemo(() => (templates.data?.records ?? []).filter((t) => t.approved === true && t.active !== false && t.purpose === 'operational' && ['any', 'sms', 'email'].includes(String(t.channel))), [templates.data]);
  const shared = useScheduleSets();
  const sets = (shared.data?.sets ?? []).filter((x) => x.staff_ids.length > 0);
  const lines = list.data?.lines ?? [];
  const ready = lines.filter((l) => l.state === 'ready' || l.state === 'staff_assisted').map((l) => l.instance_id);
  const picked = chosen === null ? ready : chosen.filter((id) => ready.includes(id));
  const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setChosen(null); };
  const send = async () => {
    setSending(true);
    try {
      const r = await act<{ sent: number; not_sent: number; tasks: number }>('send_reminder_run', { ...criteria, instance_ids: picked });
      if (r.sent) void message.success(`${r.sent} ${r.sent === 1 ? 'reminder' : 'reminders'} sent`);
      if (r.tasks) void message.info(`${r.tasks} ${r.tasks === 1 ? 'task' : 'tasks'} to notify a member`);
      if (r.not_sent) void message.warning(`${r.not_sent} not sent. The list shows why.`);
      setChosen(null); refresh(); void list.refetch();
    } catch (e) { void message.error(errorText(e)); } finally { setSending(false); }
  };
  const confirm = () => modal.confirm({ title: `Send ${picked.length} ${picked.length === 1 ? 'reminder' : 'reminders'}?`, content: `For appointments on ${longDate(date)}`, okText: 'Send', onOk: send });
  const open = async (l: Line) => { try { host.showEvent((await fetchEvent(l.instance_id)).event); } catch (e) { void message.error(errorText(e)); } };
  const answered = (key: string) => lines.filter((l) => l.answer === key).length;
  const columns = [
    { title: 'Time', key: 'time', width: 95, render: (_: unknown, l: Line) => clock(minuteOf(l.start_at, tz), format) },
    { title: 'Member', key: 'member', width: 160, render: (_: unknown, l: Line) => <Link to={`/o/member/${l.member_id}`}>{l.member_name ?? 'Member'}</Link> },
    { title: 'Appointment', key: 'type', width: 160, render: (_: unknown, l: Line) => <span className="calf-time"><span>{l.appointment_type ?? 'Appointment'}</span><span className="calf-time-date">{l.staff_name}</span></span> },
    { title: 'Status', key: 'status', width: 115, render: (_: unknown, l: Line) => <StatusTag status={l.status} own={l.agency_status} /> },
    { title: 'Send to', key: 'to', width: 165, render: (_: unknown, l: Line) => (l.state === 'ready'
      ? <span className="calf-time"><span>{channelName(l.channel)} · {l.to}</span>{l.send_after && <span className="calf-time-date">Sends after quiet hours, {clock(minuteOf(l.send_after, tz), format)}</span>}</span>
      : l.state === 'already_reminded' ? <Typography.Text type="secondary">Already reminded</Typography.Text> : <Typography.Text type="secondary">{notSentText(l.state, l.why)}</Typography.Text>) },
    { title: 'Message', key: 'text', width: 150, render: (_: unknown, l: Line) => (l.text ? <Popover trigger="click" content={<div className="cal-run-text">{l.text}</div>}><button type="button" className="calf-linklike cal-run-peek">{l.text}</button></Popover> : null) },
    { title: 'Last reminder', key: 'last', width: 140, render: (_: unknown, l: Line) => (l.last_reminded_at ? <span className="calf-time"><span>{shortDate(dayOf(l.last_reminded_at, tz))}, {clock(minuteOf(l.last_reminded_at, tz), format)}</span><span className="calf-time-date">{[channelName(l.last_channel), l.delivery ? DELIVERY[l.delivery] ?? l.delivery : null].filter(Boolean).join(' · ')}</span></span> : null) },
    { title: 'Answer', key: 'answer', width: 110, render: (_: unknown, l: Line) => (l.answer ? <Tag color={ANSWER[l.answer]![1]}>{ANSWER[l.answer]![0]}</Tag> : null) },
  ];
  return (
    <CalPage title="Reminders" subtitle={longDate(date)} wide extra={<>
      <Space.Compact>
        <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => setDate(addDays(date, -1))} />
        <Button onClick={() => setDate(addDays(today, 1))} disabled={date === addDays(today, 1)}>Tomorrow</Button>
        <Button icon={<RightOutlined />} aria-label="Next day" onClick={() => setDate(addDays(date, 1))} />
      </Space.Compact>
      <DayPicker ariaLabel="Day" value={date} onChange={(d) => d && setDate(d)} />
      <Button icon={<ReloadOutlined />} aria-label="Refresh" loading={list.isFetching} onClick={() => void list.refetch()} />
      <Button type="primary" icon={<SendOutlined />} disabled={!picked.length || date < today} loading={sending} onClick={confirm}>Send{picked.length ? ` ${picked.length} ${picked.length === 1 ? 'reminder' : 'reminders'}` : ''}</Button>
    </>}>
      <div className="calf-toolbar cal-run-filters">
        {sets.length > 0 && <Select allowClear className="cal-search-filter" placeholder="Schedule set" aria-label="Schedule set" value={sets.find((x) => sameStaff(x.staff_ids, staff))?.name} onChange={(name) => pick(setStaff)(sets.find((x) => x.name === name)?.staff_ids ?? [])} options={sets.map((x) => ({ value: x.name, label: x.name }))} />}
        <StaffSelect multiple className="calf-staff-select" placeholder="All staff" ariaLabel="Staff" value={staff} onChange={pick(setStaff) as never} />
        {(boot?.sites ?? []).length > 0 && <Select allowClear className="cal-search-filter" placeholder="All sites" aria-label="Site" value={site} onChange={pick(setSite)} options={boot!.sites.map((s) => ({ value: s.id, label: s.name }))} />}
        <Select mode="multiple" maxTagCount="responsive" allowClear className="calf-status-select" placeholder="All types" aria-label="Appointment type" showSearch={{ optionFilterProp: 'label' }} value={types} onChange={pick(setTypes)} options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }))} />
        <Select mode="multiple" className="calf-status-select" aria-label="Status" value={statuses} onChange={(v) => { if (v.length) pick(setStatuses)(v); }} options={['requested', 'scheduled', 'confirmed'].map((s) => ({ value: s, label: option('appointment_status', s)?.label ?? s }))} />
        <Select className="cal-search-filter" aria-label="Channel" value={channel} onChange={pick(setChannel)} options={[{ value: 'any', label: 'Text or email' }, { value: 'sms', label: 'Text' }, { value: 'email', label: 'Email' }]} />
        {usable.length > 0 && <Select allowClear className="calf-status-select" placeholder="Standard reminder" aria-label="Message template" showSearch={{ optionFilterProp: 'label' }} value={template} onChange={pick(setTemplate)} options={usable.map((t) => ({ value: t.id, label: String(t.name) }))} />}
        <Checkbox checked={again} onChange={(e) => pick(setAgain)(e.target.checked)}>Include already reminded</Checkbox>
      </div>
      {list.error ? <Alert type="error" showIcon title="Could not load reminders" description={errorText(list.error)} action={<Button onClick={() => void list.refetch()}>Retry</Button>} /> : list.isPending ? <Skeleton active paragraph={{ rows: 8 }} /> : !lines.length ? <Empty description={`No appointments on ${longDate(date)}`} /> : (
        <>
          <Typography.Paragraph type="secondary">{[`${lines.length} ${lines.length === 1 ? 'appointment' : 'appointments'}`, `${ready.length} to remind`, answered('confirmed') && `${answered('confirmed')} confirmed`, answered('waiting') && `${answered('waiting')} not answered`, answered('cancelled') + answered('cannot_come') && `${answered('cancelled') + answered('cannot_come')} can’t come`].filter(Boolean).join(' · ')}</Typography.Paragraph>
          <DataTable<Line> rowKey="instance_id" size="middle" dataSource={lines} columns={columns} pagination={lines.length > 100 ? { pageSize: 100, showSizeChanger: false } : false} opens={{ run: (l) => void open(l) }} scroll={{ x: 1090 }}
            rowSelection={{ selectedRowKeys: picked, onChange: (keys) => setChosen(keys as string[]), getCheckboxProps: (l) => ({ disabled: l.state !== 'ready' && l.state !== 'staff_assisted' }) }} />
        </>
      )}
    </CalPage>
  );
}
