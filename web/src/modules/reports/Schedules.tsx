// Scheduled delivery: the dialog that sets a schedule up, the list of schedules with their run
// history, and the page a delivery notice links to.
import { ClockCircleOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, PauseCircleOutlined, PlayCircleOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Descriptions, Empty, Form, Grid, Input, InputNumber, List, Modal, Result, Segmented, Select, Skeleton, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { TimePicker } from '../../platform/pickers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDateTime, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PERIODS, useSavedReport, type RunRow, type Schedule, type ScheduleSpec } from './api';
import { DataTable } from '../../platform/DataTable';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS: Record<string, { color: string; label: string }> = { sent: { color: 'green', label: 'Delivered' }, skipped: { color: 'default', label: 'Skipped' }, failed: { color: 'red', label: 'Failed' }, running: { color: 'blue', label: 'Running' } };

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
      message.success(schedule ? 'Schedule saved' : 'Schedule created');
      await client.invalidateQueries({ queryKey: ['reports', 'schedules'] });
      onClose(true);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const dayOptions = [...Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: `Day ${i + 1}` })), { value: 29, label: 'Day 29 (or last day)' }, { value: 30, label: 'Day 30 (or last day)' }, { value: 31, label: 'Day 31 (or last day)' }, { value: 'last' as const, label: 'Last day of month' }];
  return (
    <Modal open={open} title={schedule ? 'Edit schedule' : `Schedule “${target.name}”`} onCancel={() => onClose(false)} onOk={() => form.submit()} okText={schedule ? 'Save' : 'Create'} confirmLoading={saving} destroyOnHidden width={680}>
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
        <Form.Item name="name" label="Name"><Input maxLength={120} /></Form.Item>
        <Form.Item name="frequency" label="Frequency"><Segmented block options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }, { value: 'annually', label: 'Annually' }]} /></Form.Item>
        <Space wrap size="large" align="start">
          {values?.frequency === 'daily' && <Form.Item name="weekdaysOnly" valuePropName="checked" label="Days"><Checkbox>Weekdays only</Checkbox></Form.Item>}
          {values?.frequency === 'weekly' && <Form.Item name="weekdays" label="Days of week" rules={[{ required: true, message: 'Days of week is required.' }]}><Select mode="multiple" className="ss-sched-days" options={DAYS.map((label, value) => ({ value, label }))} /></Form.Item>}
          {values?.frequency === 'annually' && <Form.Item name="month" label="Month"><Select className="ss-sched-select" options={MONTHS.map((label, i) => ({ value: i + 1, label }))} /></Form.Item>}
          {values?.frequency === 'quarterly' && <Form.Item name="monthOfQuarter" label="Month of the quarter"><Select className="ss-sched-select" options={[{ value: 1, label: 'First month' }, { value: 2, label: 'Second month' }, { value: 3, label: 'Third month' }]} /></Form.Item>}
          {['monthly', 'quarterly', 'annually'].includes(values?.frequency ?? '') && <Form.Item name="dayOfMonth" label="Day"><Select className="ss-sched-select" options={dayOptions} /></Form.Item>}
          <Form.Item name="time" label="Time" rules={[{ required: true, message: 'Time is required.' }]}><TimePicker use12Hours format="h:mm A" minuteStep={15} needConfirm={false} allowClear={false} /></Form.Item>
        </Space>
        {preview.data && <Alert className="ss-gap-bottom" type="info" showIcon icon={<ClockCircleOutlined />} title={`${preview.data.description}, ${preview.data.timezone.replace(/_/g, ' ')} time`} description={`Next: ${preview.data.runs.map((run) => formatDateTime(run)).join(' · ')}`} />}
        <Form.Item name="period" label="Period">
          <Select allowClear placeholder="Report default" options={PERIODS} showSearch={{ optionFilterProp: 'label' }} />
        </Form.Item>
        {target.kind === 'report' && !target.isPack && <Form.Item name="format" label="Format"><Segmented options={[{ value: 'pdf', label: 'PDF' }, { value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} /></Form.Item>}
        <Form.Item name="users" label="Recipients" rules={[{ required: true, message: 'Recipients are required.' }]}>
          <Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} />
        </Form.Item>
        <Space size="large" wrap>
          <Form.Item name="deliverInApp" valuePropName="checked" label="In-app notification"><Switch /></Form.Item>
          <Form.Item name="deliverEmail" valuePropName="checked" label="Email" tooltip="Email contains a link only, never member information."><Switch disabled={target.outside} /></Form.Item>
        </Space>
        {target.kind === 'report' && !target.isPack && (
          <>
            <Form.Item name="mode" label="Send when"><Segmented options={[{ value: 'always', label: 'Always' }, { value: 'rows', label: 'If there are results' }, { value: 'alert', label: 'On threshold' }]} /></Form.Item>
            {values?.mode === 'alert' && (
              <Space wrap align="start">
                <Form.Item name="alertMeasure" label="Measure" rules={[{ required: true, message: 'Measure is required.' }]}><Select className="ss-sched-measure" placeholder="Select measure" options={measures.map((m) => ({ value: m.id, label: m.label?.trim() || (m.fn === 'count' ? 'Record count' : m.id) }))} /></Form.Item>
                <Form.Item name="alertOp" label="Condition"><Select className="ss-sched-select" options={[{ value: 'gt', label: 'Greater than' }, { value: 'gte', label: 'Greater than or equal to' }, { value: 'lt', label: 'Less than' }, { value: 'lte', label: 'Less than or equal to' }]} /></Form.Item>
                <Form.Item name="alertValue" label="Value" rules={[{ required: true, message: 'Value is required.' }]}><InputNumber /></Form.Item>
                <Form.Item name="alertRepeat" valuePropName="checked" label="Repeat"><Checkbox>Send every run</Checkbox></Form.Item>
              </Space>
            )}
          </>
        )}
        <Typography.Text type="secondary">The report runs with your access. Recipients see the same data.</Typography.Text>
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
    <DataTable opens={{ to: (row) => `/reports/runs/${row.id}` }}
      size="small" rowKey="id" dataSource={runs.data?.runs ?? []} scroll={{ x: 'max-content' }} pagination={{ pageSize: 20, hideOnSinglePage: true }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No runs" /> }}
      columns={[
        { title: 'Date and time', dataIndex: 'started_at', render: (value: string) => <Tooltip title={formatDateTime(value)}>{fromNow(value)}</Tooltip> },
        { title: 'Report', dataIndex: 'target_name', render: (value: string | null, row) => <Link to={`/reports/runs/${row.id}`} className="ss-row-link">{value ?? 'Report'}</Link> },
        { title: 'Status', dataIndex: 'status', render: (value: string) => <Tag color={STATUS[value]?.color}>{STATUS[value]?.label ?? value}</Tag> },
        { title: 'Details', dataIndex: 'message', render: (value: string | null, row) => value ?? (row.delivered.length ? `Delivered to ${row.delivered.length} ${row.delivered.length === 1 ? 'recipient' : 'recipients'}` : '') },
        { title: 'Run by', dataIndex: 'triggered_by_name' },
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
        </div>
        <Link to="/reports"><Button>Back to reports</Button></Link>
      </header>
      <Card size="small" title="Schedules" className="ss-gap-bottom">
        {list.isLoading ? <Skeleton active /> : list.error ? <Alert type="error" showIcon title={(list.error as Error).message} /> : !list.data?.schedules.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No schedules" /> : (
          <List
            dataSource={list.data.schedules}
            renderItem={(s) => (
              <List.Item
                actions={mine(s) && list.data.canBuild ? [
                  <Tooltip key="run" title="Run now"><Button size="small" icon={<ThunderboltOutlined />} loading={busy === s.id} onClick={() => void act(s.id, () => api(`/api/reports/schedules/${s.id}/run-now`, { json: {} }), 'Schedule ran')} aria-label={`Run ${s.name} now`}>{screens.md ? 'Run now' : null}</Button></Tooltip>,
                  <Tooltip key="pause" title={s.paused ? 'Resume' : 'Pause'}><Button size="small" icon={s.paused ? <PlayCircleOutlined /> : <PauseCircleOutlined />} onClick={() => void act(s.id, () => api(`/api/reports/schedules/${s.id}`, { method: 'PATCH', json: { paused: !s.paused } }), s.paused ? 'Schedule resumed' : 'Schedule paused')} aria-label={s.paused ? `Resume ${s.name}` : `Pause ${s.name}`} /></Tooltip>,
                  <Tooltip key="edit" title="Edit"><Button size="small" icon={<EditOutlined />} onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`} /></Tooltip>,
                  <Tooltip key="delete" title="Delete"><Button size="small" danger icon={<DeleteOutlined />} onClick={() => modal.confirm({ title: `Delete schedule “${s.name}”?`, content: 'Past runs stay in run history.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => act(s.id, () => api(`/api/reports/schedules/${s.id}`, { method: 'DELETE' }), 'Schedule deleted') })} aria-label={`Delete ${s.name}`} /></Tooltip>,
                ] : undefined}
              >
                <List.Item.Meta
                  title={<Space wrap><Link to={s.target_kind === 'dashboard' ? `/dashboards/${s.target_id}` : `/reports/${s.target_id}`}>{s.name}</Link>{s.paused && <Tag>Paused</Tag>}{s.alert && <Tag color="gold">Alert</Tag>}{s.only_if_rows && <Tag>If there are results</Tag>}{s.last_status && <Tag color={STATUS[s.last_status]?.color}>Last: {STATUS[s.last_status]?.label ?? s.last_status}</Tag>}</Space>}
                  description={`${s.description} (${s.timezone.replace(/_/g, ' ')}) · ${s.format.toUpperCase()} · ${(s.recipients.users ?? []).length || 1} ${(s.recipients.users ?? []).length > 1 ? 'recipients' : 'recipient'} · ${s.deliver_email ? 'In-app and email' : 'In-app'} · Created by ${s.owner_name ?? 'Unknown'}${s.paused ? '' : s.next_run_at ? ` · Next run ${formatDateTime(s.next_run_at)}` : ''}`}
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
  if (run.error || !run.data) return <div className="ss-page"><Result status="404" title="Delivery not available" extra={<Link to="/reports"><Button type="primary">Back to reports</Button></Link>} /></div>;
  const row = run.data;
  const link = row.target_id ? (row.target_kind === 'dashboard' ? `/dashboards/${row.target_id}` : `/reports/${row.target_id}`) : null;
  return (
    <div className="ss-page ss-narrow-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">{row.target_name ?? 'Report'}</Typography.Title><Link to="/reports/schedules"><Button>All schedules</Button></Link></header>
      <Card>
        <Descriptions column={1} size="small" items={[
          { key: 'status', label: 'Status', children: <Tag color={STATUS[row.status]?.color}>{STATUS[row.status]?.label ?? row.status}</Tag> },
          { key: 'when', label: 'Run at', children: formatDateTime(row.started_at) },
          ...(row.message ? [{ key: 'message', label: 'Details', children: row.message }] : []),
          ...(row.delivered.length ? [{ key: 'to', label: 'Delivered to', children: row.delivered.map((d) => `${d.to} (${d.how})`).join(', ') }] : []),
          { key: 'by', label: 'Run by', children: row.triggered_by_name ?? 'Schedule' },
        ]} />
        <Space wrap className="ss-gap-top">
          {row.file_name && can('data.export') && <Button type="primary" icon={<DownloadOutlined />} onClick={() => void download(`/api/reports/runs/${row.id}/file`).catch((error: Error) => message.error(error.message))}>Download {row.file_name}</Button>}
          {link && <Link to={link}><Button>Open report</Button></Link>}
        </Space>
      </Card>
    </div>
  );
}
