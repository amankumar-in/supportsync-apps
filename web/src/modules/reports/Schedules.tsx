// Scheduled delivery: the dialog that sets a schedule up, the list of schedules with their run
// history, and the page a delivery notice links to.
import { ClockCircleOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, PauseCircleOutlined, PlayCircleOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Descriptions, Empty, Form, Grid, Input, InputNumber, List, Modal, Result, Segmented, Select, Skeleton, Space, Switch, Table, Tag, TimePicker, Tooltip, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDateTime, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PERIODS, useSavedReport, type RunRow, type Schedule, type ScheduleSpec } from './api';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS: Record<string, { color: string; label: string }> = { sent: { color: 'green', label: 'Delivered' }, skipped: { color: 'default', label: 'Nothing to send' }, failed: { color: 'red', label: 'Failed' }, running: { color: 'blue', label: 'Running' } };

interface FormValues {
  name?: string; frequency: ScheduleSpec['frequency']; time: dayjs.Dayjs; weekdaysOnly?: boolean; weekdays?: number[]; dayOfMonth?: number | 'last'; monthOfQuarter?: number; month?: number;
  format: 'pdf' | 'xlsx' | 'csv'; users: string[]; deliverInApp: boolean; deliverEmail: boolean; mode: 'always' | 'rows' | 'alert'; alertMeasure?: string; alertOp?: 'gt' | 'gte' | 'lt' | 'lte'; alertValue?: number; alertRepeat?: boolean; period?: string | null;
}

export function ScheduleDialog({ open, target, schedule, onClose }: { open: boolean; target: { kind: 'report' | 'dashboard'; id: string; name: string; isPack?: boolean; outside?: boolean }; schedule?: Schedule | null; onClose: (saved: boolean) => void }) {
  const { message } = App.useApp();
  const { meta } = useMeta();
  const client = useQueryClient();
  const [form] = Form.useForm<FormValues>();
  const values = Form.useWatch([], form) as FormValues | undefined;
  const report = useSavedReport(open && target.kind === 'report' ? target.id : undefined);
  const [saving, setSaving] = useState(false);
  const measures = target.kind === 'report' && !target.isPack ? report.data?.definition.measures ?? [] : [];

  const spec = (v: FormValues): ScheduleSpec => ({
    frequency: v.frequency, time: (v.time ?? dayjs('07:00', 'HH:mm')).format('HH:mm'), weekdaysOnly: v.frequency === 'daily' ? Boolean(v.weekdaysOnly) : undefined, weekdays: v.frequency === 'weekly' ? (v.weekdays?.length ? v.weekdays : [1]) : undefined,
    dayOfMonth: ['monthly', 'quarterly', 'annually'].includes(v.frequency) ? v.dayOfMonth ?? 1 : undefined, monthOfQuarter: v.frequency === 'quarterly' ? v.monthOfQuarter ?? 1 : undefined, month: v.frequency === 'annually' ? v.month ?? 1 : undefined,
  });
  const currentSpec = values?.frequency ? spec(values) : null;
  const preview = useQuery({
    queryKey: ['reports', 'schedule-preview', currentSpec],
    queryFn: () => api<{ description: string; timezone: string; runs: string[] }>('/api/reports/schedules/preview', { json: { spec: currentSpec } }),
    enabled: open && Boolean(currentSpec),
  });

  useEffect(() => {
    if (!open) return;
    const s = schedule;
    form.setFieldsValue({
      name: s?.name ?? target.name, frequency: s?.spec.frequency ?? 'monthly', time: dayjs(s?.spec.time ?? '07:00', 'HH:mm'), weekdaysOnly: s?.spec.weekdaysOnly ?? false, weekdays: s?.spec.weekdays ?? [1], dayOfMonth: s?.spec.dayOfMonth ?? 1,
      monthOfQuarter: s?.spec.monthOfQuarter ?? 1, month: s?.spec.month ?? 1, format: target.isPack || target.kind === 'dashboard' ? 'pdf' : s?.format ?? 'pdf', users: s?.recipients.users?.length ? s.recipients.users : [meta.user.id],
      deliverInApp: s?.deliver_in_app ?? true, deliverEmail: s?.deliver_email ?? false, mode: s?.alert ? 'alert' : s?.only_if_rows ? 'rows' : 'always', alertMeasure: s?.alert?.measure, alertOp: s?.alert?.op ?? 'gt', alertValue: s?.alert?.value,
      alertRepeat: s?.alert?.repeat ?? false, period: typeof s?.filters?.date === 'string' ? s.filters.date : s ? null : 'last_month',
    });
  }, [open, schedule, form, target, meta.user.id]);

  const submit = async (v: FormValues) => {
    setSaving(true);
    try {
      const body = {
        name: v.name?.trim() || target.name, targetKind: target.kind, targetId: target.id, spec: spec(v), format: v.format, recipients: { users: v.users ?? [] }, deliverInApp: v.deliverInApp, deliverEmail: v.deliverEmail, onlyIfRows: v.mode === 'rows',
        alert: v.mode === 'alert' && v.alertMeasure ? { measure: v.alertMeasure, op: v.alertOp ?? 'gt', value: v.alertValue ?? 0, repeat: Boolean(v.alertRepeat) } : null, filters: v.period ? { date: v.period } : null,
      };
      if (schedule) await api(`/api/reports/schedules/${schedule.id}`, { method: 'PATCH', json: body });
      else await api('/api/reports/schedules', { json: body });
      message.success(schedule ? 'Schedule saved' : 'Schedule set up');
      await client.invalidateQueries({ queryKey: ['reports', 'schedules'] });
      onClose(true);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const dayOptions = [...Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: `Day ${i + 1}` })), { value: 29, label: 'Day 29 (or the last day)' }, { value: 30, label: 'Day 30 (or the last day)' }, { value: 31, label: 'Day 31 (or the last day)' }, { value: 'last' as const, label: 'The last day of the month' }];
  return (
    <Modal open={open} title={schedule ? 'Change schedule' : `Send “${target.name}” on a schedule`} onCancel={() => onClose(false)} onOk={() => form.submit()} okText={schedule ? 'Save schedule' : 'Set up schedule'} confirmLoading={saving} destroyOnHidden width={680}>
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
        <Form.Item name="name" label="Name"><Input maxLength={120} /></Form.Item>
        <Form.Item name="frequency" label="How often"><Segmented block options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }, { value: 'annually', label: 'Annually' }]} /></Form.Item>
        <Space wrap size="large" align="start">
          {values?.frequency === 'daily' && <Form.Item name="weekdaysOnly" valuePropName="checked" label="Days"><Checkbox>Weekdays only</Checkbox></Form.Item>}
          {values?.frequency === 'weekly' && <Form.Item name="weekdays" label="On" rules={[{ required: true, message: 'Choose at least one day.' }]}><Select mode="multiple" className="ss-sched-days" options={DAYS.map((label, value) => ({ value, label }))} /></Form.Item>}
          {values?.frequency === 'annually' && <Form.Item name="month" label="Month"><Select className="ss-sched-select" options={MONTHS.map((label, i) => ({ value: i + 1, label }))} /></Form.Item>}
          {values?.frequency === 'quarterly' && <Form.Item name="monthOfQuarter" label="Month of the quarter"><Select className="ss-sched-select" options={[{ value: 1, label: 'First month' }, { value: 2, label: 'Second month' }, { value: 3, label: 'Third month' }]} /></Form.Item>}
          {['monthly', 'quarterly', 'annually'].includes(values?.frequency ?? '') && <Form.Item name="dayOfMonth" label="Day"><Select className="ss-sched-select" options={dayOptions} /></Form.Item>}
          <Form.Item name="time" label="At" rules={[{ required: true, message: 'Choose a time.' }]}><TimePicker use12Hours format="h:mm A" minuteStep={15} needConfirm={false} allowClear={false} /></Form.Item>
        </Space>
        {preview.data && <Alert className="ss-gap-bottom" type="info" showIcon icon={<ClockCircleOutlined />} title={`${preview.data.description}, ${preview.data.timezone.replace(/_/g, ' ')} time`} description={`Next: ${preview.data.runs.map((run) => formatDateTime(run)).join(' · ')}`} />}
        <Form.Item name="period" label="Period the report covers" help="Applied to the report’s date each time it runs, so a monthly report always covers the month before.">
          <Select allowClear placeholder="As saved in the report" options={PERIODS} showSearch={{ optionFilterProp: 'label' }} />
        </Form.Item>
        {target.kind === 'report' && !target.isPack && <Form.Item name="format" label="File"><Segmented options={[{ value: 'pdf', label: 'PDF' }, { value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} /></Form.Item>}
        <Form.Item name="users" label="Send to" rules={[{ required: true, message: 'Choose at least one person.' }]} help="People in this agency. Each person needs permission to open reports.">
          <Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} />
        </Form.Item>
        <Space size="large" wrap>
          <Form.Item name="deliverInApp" valuePropName="checked" label="In the app"><Switch /></Form.Item>
          <Form.Item name="deliverEmail" valuePropName="checked" label="By email" tooltip="The email says the report is ready and links to it. It never contains member information."><Switch disabled={target.outside} /></Form.Item>
        </Space>
        {target.kind === 'report' && !target.isPack && (
          <>
            <Form.Item name="mode" label="When to send"><Segmented options={[{ value: 'always', label: 'Every time' }, { value: 'rows', label: 'Only if there are records' }, { value: 'alert', label: 'Only when a number crosses a line' }]} /></Form.Item>
            {values?.mode === 'alert' && (
              <Space wrap align="start">
                <Form.Item name="alertMeasure" label="Measure" rules={[{ required: true, message: 'Choose a measure.' }]}><Select className="ss-sched-measure" placeholder="Choose a measure" options={measures.map((m) => ({ value: m.id, label: m.label?.trim() || (m.fn === 'count' ? 'Number of records' : m.id) }))} /></Form.Item>
                <Form.Item name="alertOp" label="Is"><Select className="ss-sched-select" options={[{ value: 'gt', label: 'more than' }, { value: 'gte', label: 'at least' }, { value: 'lt', label: 'less than' }, { value: 'lte', label: 'at most' }]} /></Form.Item>
                <Form.Item name="alertValue" label="Value" rules={[{ required: true, message: 'Enter a number.' }]}><InputNumber /></Form.Item>
                <Form.Item name="alertRepeat" valuePropName="checked" label="Repeat"><Checkbox>Send every time, not only when it first crosses</Checkbox></Form.Item>
              </Space>
            )}
          </>
        )}
        <Typography.Text type="secondary">The report runs with your access: recipients see what you would see. Each delivered file is kept under Schedules for download.</Typography.Text>
      </Form>
    </Modal>
  );
}

function RunHistory({ scheduleId }: { scheduleId?: string }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const runs = useQuery({ queryKey: ['reports', 'runs', scheduleId ?? 'all'], queryFn: () => api<{ runs: RunRow[] }>(`/api/reports/runs${scheduleId ? `?scheduleId=${scheduleId}` : ''}`) });
  if (runs.isLoading) return <Skeleton active />;
  if (runs.error) return <Alert type="error" showIcon title={(runs.error as Error).message} />;
  return (
    <Table
      size="small" rowKey="id" dataSource={runs.data?.runs ?? []} scroll={{ x: 'max-content' }} pagination={{ pageSize: 20, hideOnSinglePage: true }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing has run yet" /> }}
      columns={[
        { title: 'When', dataIndex: 'started_at', render: (value: string) => <Tooltip title={formatDateTime(value)}>{fromNow(value)}</Tooltip> },
        { title: 'What', dataIndex: 'target_name', render: (value: string | null, row) => <Link to={`/reports/runs/${row.id}`}>{value ?? 'Report'}</Link> },
        { title: 'Result', dataIndex: 'status', render: (value: string) => <Tag color={STATUS[value]?.color}>{STATUS[value]?.label ?? value}</Tag> },
        { title: 'Details', dataIndex: 'message', render: (value: string | null, row) => value ?? (row.delivered.length ? `Sent to ${row.delivered.length} ${row.delivered.length === 1 ? 'place' : 'places'}` : '') },
        { title: 'Started by', dataIndex: 'triggered_by_name' },
        { title: 'File', key: 'file', render: (_: unknown, row) => (row.file_name && can('data.export') ? <Button size="small" icon={<DownloadOutlined />} onClick={() => void download(`/api/reports/runs/${row.id}/file`).catch((error: Error) => message.error(error.message))}>{row.file_format?.toUpperCase()}</Button> : null) },
      ]}
    />
  );
}

export function SchedulesPage() {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const screens = Grid.useBreakpoint();
  const { meta } = useMeta();
  const list = useQuery({ queryKey: ['reports', 'schedules'], queryFn: () => api<{ schedules: Schedule[]; timezone: string; canBuild: boolean }>('/api/reports/schedules') });
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (id: string, run: () => Promise<unknown>, done: string) => {
    setBusy(id);
    try { await run(); message.success(done); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { message.error((error as Error).message); } finally { setBusy(null); }
  };
  const mine = (s: Schedule) => s.owner_id === meta.user.id || meta.permissions.includes('setup.roles');
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Scheduled reports</Typography.Title>
          <Typography.Text type="secondary">Reports and dashboards sent on a timetable, and every delivery so far. To add one, open a report or dashboard and choose Schedule.</Typography.Text>
        </div>
        <Link to="/reports"><Button>Back to reports</Button></Link>
      </header>
      <Card size="small" title="Schedules" className="ss-gap-bottom">
        {list.isLoading ? <Skeleton active /> : list.error ? <Alert type="error" showIcon title={(list.error as Error).message} /> : !list.data?.schedules.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No schedules yet" /> : (
          <List
            dataSource={list.data.schedules}
            renderItem={(s) => (
              <List.Item
                actions={mine(s) && list.data.canBuild ? [
                  <Tooltip key="run" title="Run now"><Button size="small" icon={<ThunderboltOutlined />} loading={busy === s.id} onClick={() => void act(s.id, () => api(`/api/reports/schedules/${s.id}/run-now`, { json: {} }), 'Ran the schedule. See the history below.')} aria-label={`Run ${s.name} now`}>{screens.md ? 'Run now' : null}</Button></Tooltip>,
                  <Tooltip key="pause" title={s.paused ? 'Resume' : 'Pause'}><Button size="small" icon={s.paused ? <PlayCircleOutlined /> : <PauseCircleOutlined />} onClick={() => void act(s.id, () => api(`/api/reports/schedules/${s.id}`, { method: 'PATCH', json: { paused: !s.paused } }), s.paused ? 'Schedule resumed' : 'Schedule paused')} aria-label={s.paused ? `Resume ${s.name}` : `Pause ${s.name}`} /></Tooltip>,
                  <Tooltip key="edit" title="Change"><Button size="small" icon={<EditOutlined />} onClick={() => setEditing(s)} aria-label={`Change ${s.name}`} /></Tooltip>,
                  <Tooltip key="delete" title="Delete"><Button size="small" danger icon={<DeleteOutlined />} onClick={() => modal.confirm({ title: `Delete the schedule “${s.name}”?`, content: 'Its past deliveries stay in the history.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => act(s.id, () => api(`/api/reports/schedules/${s.id}`, { method: 'DELETE' }), 'Schedule deleted') })} aria-label={`Delete ${s.name}`} /></Tooltip>,
                ] : undefined}
              >
                <List.Item.Meta
                  title={<Space wrap><Link to={s.target_kind === 'dashboard' ? `/dashboards/${s.target_id}` : `/reports/${s.target_id}`}>{s.name}</Link>{s.paused && <Tag>Paused</Tag>}{s.alert && <Tag color="gold">Alert</Tag>}{s.only_if_rows && <Tag>Only if there are records</Tag>}{s.last_status && <Tag color={STATUS[s.last_status]?.color}>Last: {STATUS[s.last_status]?.label ?? s.last_status}</Tag>}</Space>}
                  description={`${s.description} (${s.timezone.replace(/_/g, ' ')}) · ${s.format.toUpperCase()} · to ${(s.recipients.users ?? []).length || 1} ${(s.recipients.users ?? []).length > 1 ? 'people' : 'person'}${s.deliver_email ? ' in the app and by email' : ' in the app'} · set up by ${s.owner_name ?? 'someone'}${s.paused ? '' : s.next_run_at ? ` · next ${formatDateTime(s.next_run_at)}` : ''}`}
                />
              </List.Item>
            )}
          />
        )}
      </Card>
      <Card size="small" title="Run history"><RunHistory /></Card>
      {editing && <ScheduleDialog open target={{ kind: editing.target_kind, id: editing.target_id, name: editing.target_name ?? editing.name }} schedule={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function RunPage() {
  const { id } = useParams();
  const { message } = App.useApp();
  const { can } = useMeta();
  const run = useQuery({ queryKey: ['reports', 'run-row', id], queryFn: () => api<RunRow>(`/api/reports/runs/${id}`), retry: false });
  if (run.isLoading) return <div className="ss-page"><Skeleton active /></div>;
  if (run.error || !run.data) return <div className="ss-page"><Result status="404" title="This delivery is not available" subTitle="It may have been sent to someone else." extra={<Link to="/reports"><Button type="primary">Back to reports</Button></Link>} /></div>;
  const row = run.data;
  const link = row.target_id ? (row.target_kind === 'dashboard' ? `/dashboards/${row.target_id}` : `/reports/${row.target_id}`) : null;
  return (
    <div className="ss-page ss-narrow-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">{row.target_name ?? 'Report'}</Typography.Title><Link to="/reports/schedules"><Button>All schedules</Button></Link></header>
      <Card>
        <Descriptions column={1} size="small" items={[
          { key: 'status', label: 'Result', children: <Tag color={STATUS[row.status]?.color}>{STATUS[row.status]?.label ?? row.status}</Tag> },
          { key: 'when', label: 'Ran', children: formatDateTime(row.started_at) },
          ...(row.message ? [{ key: 'message', label: 'Details', children: row.message }] : []),
          ...(row.delivered.length ? [{ key: 'to', label: 'Sent to', children: row.delivered.map((d) => `${d.to} (${d.how})`).join(', ') }] : []),
          { key: 'by', label: 'Started by', children: row.triggered_by_name ?? 'Schedule' },
        ]} />
        <Space wrap className="ss-gap-top">
          {row.file_name && can('data.export') && <Button type="primary" icon={<DownloadOutlined />} onClick={() => void download(`/api/reports/runs/${row.id}/file`).catch((error: Error) => message.error(error.message))}>Download {row.file_name}</Button>}
          {link && <Link to={link}><Button>Open it live</Button></Link>}
        </Space>
      </Card>
    </div>
  );
}
