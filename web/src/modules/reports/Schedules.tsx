// Scheduled reports, what was delivered, and the page a delivery notice opens. Everybody gets a copy made with their own access.
// Precedent: Salesforce's subscriptions list and Looker's schedule history.
import { App, Button, Skeleton } from 'antd';
import { States } from '../../platform/Views';
import { ReportsFrame, reportsView, Sheet } from './Frame';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { api, download } from '../../lib/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Facts, Head, MoreActions, Nothing, Notice, Page, Status, type Tone } from '../../ui/Page';
import { PERIODS, useReportsHome, type CopyStatus, type RunRow, type Schedule } from './api';
import { count } from './format';
import { ScheduleDrawer } from './ScheduleForm';

const STATUS: Record<CopyStatus, [Tone, string]> = { sent: ['good', 'Delivered'], skipped: ['none', 'Skipped'], no_access: ['warn', 'No access'], failed: ['bad', 'Failed'], running: ['info', 'Running'] };
const RunStatus = ({ of }: { of: CopyStatus }) => <Status tone={STATUS[of][0]}>{STATUS[of][1]}</Status>;
const targetPath = (kind: string, id: string) => (kind === 'dashboard' ? `/dashboards/${id}` : `/reports/${id}`);

export function SchedulesPage() {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const { meta } = useMeta(); const home = useReportsHome();
  const [params] = useSearchParams(); const tab = params.get('tab') === 'runs' ? 'runs' : 'schedules'; const [editing, setEditing] = useState<Schedule | null>(null);
  const list = useQuery({ queryKey: ['reports', 'schedules'], queryFn: () => api<{ schedules: Schedule[]; canBuild: boolean }>('/api/reports/schedules') });
  const runs = useQuery({ queryKey: ['reports', 'runs'], queryFn: () => api<{ runs: RunRow[] }>('/api/reports/runs'), enabled: tab === 'runs' });
  const run = async (work: () => Promise<unknown>, done: string) => { try { await work(); void message.success(done); } catch (error) { void message.error((error as Error).message); } finally { await client.invalidateQueries({ queryKey: ['reports'] }); } };
  const roleName = (key: string) => home.data?.roles.find((r) => r.key === key)?.name ?? key; const personName = (id: string) => meta.people.find((p) => p.id === id)?.name ?? 'Former staff member';
  const goesTo = (s: Schedule) => { const people = s.recipients.users ?? []; const roles = s.recipients.roles ?? []; return [...roles.map((r) => `Everyone: ${roleName(r)}`), ...(people.length > 2 ? [`${people.length} people`] : people.map(personName))].join(', ') || s.owner_name || ''; };
  const gone = (s: Schedule) => meta.people.find((p) => p.id === s.owner_id)?.status !== 'active';
  const actions = (s: Schedule) => (s.mine && list.data?.canBuild ? [
    { key: 'run', label: 'Run now', onClick: () => void run(async () => { const r = await api<{ status: string; message: string | null }>(`/api/reports/schedules/${s.id}/run-now`, { json: {} }); if (r.status === 'failed') throw new Error(r.message ?? 'The schedule did not run.'); }, 'Schedule ran') },
    { key: 'pause', label: s.paused ? 'Resume' : 'Pause', onClick: () => void run(() => api(`/api/reports/schedules/${s.id}`, { method: 'PATCH', json: { paused: !s.paused } }), s.paused ? 'Schedule resumed' : 'Schedule paused') },
    ...(s.owner_id !== meta.user.id ? [{ key: 'take', label: 'Take over', onClick: () => void run(() => act('take_over_report_schedule', { id: s.id }), 'You now own this schedule') }] : []),
    { key: 'open', label: `Open ${s.target_kind}`, onClick: () => navigate(targetPath(s.target_kind, s.target_id)) },
    { type: 'divider' as const },
    { key: 'delete', label: 'Delete', danger: true, onClick: () => modal.confirm({ title: `Delete the schedule ${s.name}?`, content: 'Its run history stays.', okText: 'Delete schedule', okButtonProps: { danger: true }, onOk: () => run(() => api(`/api/reports/schedules/${s.id}`, { method: 'DELETE' }), 'Schedule deleted') }) },
  ] : [{ key: 'open', label: `Open ${s.target_kind}`, onClick: () => navigate(targetPath(s.target_kind, s.target_id)) }]);

  const query = tab === 'runs' ? runs : list; const rows = list.data?.schedules ?? [];
  return (
    <ReportsFrame>
      <div className="ss-list-toolbar"><States value={tab} options={[{ value: 'schedules', label: 'Schedules', count: rows.length }, { value: 'runs', label: 'Run history' }]} /></div>
      {query.error ? <Nothing title="Could not load the schedules" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{(query.error as Error).message}</Nothing> : !query.data ? <Skeleton active paragraph={{ rows: 6 }} /> : tab === 'schedules' ? (!rows.length ? <Sheet><Nothing title="No schedules" action={<Button type="link" className="l-p0" onClick={() => navigate(reportsView('library'))}>Choose a report</Button>}>To send a report on a schedule, open it and choose Schedule under More actions.</Nothing></Sheet> :
        <Sheet><DataTable<Schedule> rowKey="id" dataSource={rows} opens={{ run: (s) => (s.mine && list.data?.canBuild ? setEditing(s) : navigate(targetPath(s.target_kind, s.target_id))) }} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Schedule', 'Next run', 'Recipients']} locale={{ emptyText: 'No schedules' }}
          columns={[
            { title: 'Name', key: 'name', render: (_, s) => <div className="rp-name"><b>{s.name}</b>{s.paused && <Status tone="none">Paused</Status>}{s.last_status === 'failed' && <Status tone="bad">Last run failed</Status>}{s.dropped.length > 0 && <Status tone="warn">{s.dropped.length} without access</Status>}{s.target_name && !s.name.startsWith(s.target_name.slice(0, 20)) && <small>{s.target_name}</small>}</div> },
            { title: 'Schedule', key: 'when', width: 260, render: (_, s) => s.description },
            { title: 'Next run', key: 'next', width: 190, render: (_, s) => (s.paused || !s.next_run_at ? '' : formatDateTime(s.next_run_at)) },
            { title: 'Recipients', key: 'to', width: 240, render: (_, s) => goesTo(s) },
            { title: 'Owner', key: 'owner', width: 170, render: (_, s) => <>{s.owner_name}{gone(s) && <> <Status tone="bad">Left</Status></>}</> },
            { title: '', key: 'actions', width: 56, align: 'right', render: (_, s) => <MoreActions label={`More actions for ${s.name}`} items={actions(s)} /> },
          ]} /></Sheet>
      ) : (
        <Sheet><DataTable<RunRow> rowKey="id" dataSource={runs.data!.runs} opens={{ to: (r) => `/reports/runs/${r.id}` }} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Status', 'Run']} locale={{ emptyText: 'Nothing has been delivered yet' }}
          columns={[
            { title: 'Report', key: 'name', render: (_, r) => <Link to={`/reports/runs/${r.id}`} className="ss-row-link">{r.target_name ?? r.schedule_name ?? 'Report'}</Link> },
            { title: 'Run', key: 'at', width: 200, render: (_, r) => formatDateTime(r.started_at) },
            { title: 'Status', key: 'status', width: 130, render: (_, r) => <RunStatus of={r.status} /> },
            { title: 'Delivered to', key: 'to', width: 140, render: (_, r) => (r.mine ? (r.sent_count ? count(r.sent_count, 'person', 'people') : '') : r.status === 'sent' ? 'You' : '') },
            { title: 'Details', key: 'message', render: (_, r) => r.message },
            { title: 'Started by', key: 'by', width: 160, render: (_, r) => r.triggered_by_name },
          ]} /></Sheet>
      )}
      {editing && <ScheduleDrawer open target={{ kind: editing.target_kind, id: editing.target_id, name: editing.target_name ?? editing.name }} schedule={editing} onClose={() => setEditing(null)} />}
    </ReportsFrame>
  );
}

export function RunPage() {
  const { id } = useParams(); const { message } = App.useApp(); const { can } = useMeta(); const back = { to: reportsView('schedules', 'tab=runs'), label: 'Scheduled reports' };
  const run = useQuery({ queryKey: ['reports', 'run-row', id], queryFn: () => api<RunRow>(`/api/reports/runs/${id}`), retry: false }); const r = run.data;
  if (!r) return <Page open className="rp-page"><Head title="Report" back={back} />{run.error ? <Nothing title="Could not open this delivery" action={<Button onClick={() => void run.refetch()}>Try again</Button>}>{(run.error as Error).message}</Nothing> : <Skeleton active paragraph={{ rows: 5 }} />}</Page>;
  const period = typeof r.filters?.date === 'string' ? PERIODS.find((p) => p.value === r.filters!.date)?.label : null; const file = r.file_name && can('data.export');
  return (
    <Page open className="rp-page">
      <Head title={r.target_name ?? 'Report'} tab="Delivered report" status={<RunStatus of={r.status} />} back={back} actions={<>
        {r.target_id && <Link to={targetPath(r.target_kind, r.target_id)}><Button type={file ? 'default' : 'primary'}>Open {r.target_kind}</Button></Link>}
        {file && <Button type="primary" icon={<Icon name="download" />} onClick={() => void download(`/api/reports/runs/${r.id}/file`).catch((error: Error) => void message.error(error.message))}>Download {r.file_format === 'xlsx' ? 'Excel' : r.file_format?.toUpperCase()}</Button>}
      </>} />
      <Notice of={[r.message && r.status !== 'sent' && { tone: r.status === 'failed' ? 'bad' : 'info', title: r.message }, r.message && r.status === 'sent' && !r.mine && { tone: 'warn', title: r.message }]} />
      <Sheet><Facts items={[['Run', formatDateTime(r.started_at)], period && ['Period', period], r.row_count !== null && ['Rows', formatNumber(r.row_count)], ['Started by', r.triggered_by_name ?? 'Schedule']]} /></Sheet>
      {r.mine && (r.copies?.length ?? 0) > 0 && (
        <Sheet title="Recipients" count={r.copies!.length}>
          <DataTable rowKey="user_id" dataSource={r.copies} opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Status', 'Details']}
            columns={[
              { title: 'Name', key: 'name', render: (_, c) => <b>{c.user_name}</b> }, { title: 'Status', key: 'status', width: 140, render: (_, c) => <RunStatus of={c.status} /> },
              { title: 'Sent by', key: 'via', width: 220, render: (_, c) => c.via.map((x) => (x === 'app' ? 'Notification' : 'Email')).join(', ') }, { title: 'Details', key: 'why', render: (_, c) => c.message },
            ]} />
        </Sheet>
      )}
    </Page>
  );
}
