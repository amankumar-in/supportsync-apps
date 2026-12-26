// Approvals: everything that waits for a decision, in one place. Requests about records come from the agency's approval processes; scheduling requests and report releases have a tab of their own.
import { PageSwitch } from '../../../shell/PageSwitch';
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Dropdown, Skeleton, Tabs } from 'antd';
import { lazy, Suspense } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { recordPath } from '../../../platform/FieldValue';
import { Icon } from '../../../ui/Icon';
import { Count, Facts, Head, MoreActions, Nothing, Notice, Page, Section } from '../../../ui/Page';
import type { ApprovalRequest } from '../types';
import { currentStep, DecideButtons, RequestStatus, RequestSteps, useApprovalActions, waitingOn, type ApprovalActions } from './common';

type Scope = 'to_me' | 'mine' | 'all';
type Tab = 'to_me' | 'mine' | 'history' | 'scheduling' | 'releases';
const SchedulingRequests = lazy(() => import('../../calendar/RequestsPage').then((m) => ({ default: m.SchedulingRequests })));
const ReportReleases = lazy(() => import('../../reports/Approvals').then((m) => ({ default: m.ReportReleases })));
const useRequests = (scope: Scope, enabled = true) => useQuery({ queryKey: ['approvals', 'requests', scope], queryFn: () => api<{ requests: ApprovalRequest[] }>(`/api/approvals/requests?scope=${scope}`).then((r) => r.requests), enabled });
const failed = (title: string, error: unknown, again: () => void) => <Nothing title={title} action={<Button onClick={again}>Try again</Button>}>{error instanceof Error ? error.message : null}</Nothing>;

function RequestPanel({ id, onClose, actions }: { id: string; onClose: () => void; actions: ApprovalActions }) {
  const { object: getObject, field } = useMeta();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['approvals', 'request', id], queryFn: () => api<{ request: ApprovalRequest; process: { name: string }; canDecide: boolean }>(`/api/approvals/requests/${id}`) });
  const r = data && { ...data.request, process_name: data.process.name }; const more = r ? actions.menu(r) : [];
  return (
    <Drawer open size={640} title={data?.process.name ?? 'Approval request'} onClose={onClose}
      extra={more.length > 0 && <Dropdown trigger={['click']} menu={{ items: more }}><Button type="text" icon={<Icon name="more" />} aria-label="More actions" /></Dropdown>}
      footer={<div className="ss-drawer-footer">{r && data?.canDecide ? <><Button onClick={onClose}>Cancel</Button><Button danger onClick={() => actions.ask('reject', r)}>Reject</Button><Button type="primary" onClick={() => actions.ask('approve', r)}>Approve</Button></> : <Button onClick={onClose}>Close</Button>}</div>}>
      {isLoading ? <Skeleton active /> : error || !r ? failed('The request could not be loaded', error, () => void refetch()) : <>
        <Facts items={[
          ['Status', <RequestStatus key="s" status={r.status} />], [getObject(r.object)?.label ?? 'Record', <Link key="r" to={recordPath(r.object, r.record_id)}>{r.record_label ?? 'Record'}</Link>], ['Asked by', r.submitted_by_name],
          r.lock_fields.length > 0 && [r.status === 'pending' ? 'Locked until decided' : 'Was locked', r.lock_fields.includes('*') ? 'The whole record' : r.lock_fields.map((key) => field(r.object, key)?.label ?? 'A field that no longer exists').join(', ')],
        ]} />
        <Section title="Steps" className="wfb-gap"><RequestSteps request={r} /></Section>
      </>}
    </Drawer>
  );
}

const NONE: Record<string, string> = { to_me: 'No requests for you', mine: 'No open requests', history: 'No finished requests' };
function Requests({ tab, query, open, actions }: { tab: 'to_me' | 'mine' | 'history'; query: ReturnType<typeof useRequests>; open: (id: string) => void; actions: ApprovalActions }) {
  const { object: getObject, personName } = useMeta();
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (query.error) return failed('The approvals could not be loaded', query.error, () => void query.refetch());
  const rows = (query.data ?? []).filter((r) => (tab === 'mine' ? r.status === 'pending' : tab === 'history' ? r.status !== 'pending' : true));
  return (
    <DataTable<ApprovalRequest> opens={{ run: (r) => open(r.id) }} rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['status', 'by', 'date']} locale={{ emptyText: <Nothing title={NONE[tab]} /> }} columns={[
      { title: 'Record', key: 'record', width: '26%', render: (_, r) => <><b>{r.record_label ?? 'Record'}</b><br /><span className="wfb-quiet">{getObject(r.object)?.label}</span></> },
      { title: 'Approval', key: 'process', render: (_, r) => <>{r.process_name}{r.steps.length > 1 && r.status === 'pending' && <><br /><span className="wfb-quiet">Step {r.current_step + 1} of {r.steps.length}: {currentStep(r)?.label}</span></>}</> },
      { title: 'Asked by', key: 'by', render: (_, r) => r.submitted_by_name },
      { title: tab === 'history' ? 'Finished' : 'Asked', key: 'date', render: (_, r) => <span title={formatDateTime(tab === 'history' ? r.completed_at : r.submitted_at)}>{formatDate(tab === 'history' ? r.completed_at : r.submitted_at)}</span> },
      tab === 'to_me' ? { title: 'Comment', key: 'status', render: (_, r) => r.comment ?? <span className="wfb-quiet">None</span> } : { title: tab === 'mine' ? 'Waits for' : 'Result', key: 'status', render: (_, r) => (tab === 'mine' ? waitingOn(r).map((id) => personName(id)).join(', ') : <RequestStatus status={r.status} />) },
      ...(tab === 'history' ? [] : [{ title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_: unknown, r: ApprovalRequest) => <DecideButtons request={r} actions={actions} /> }]),
    ]} />
  );
}

export function ApprovalsInbox() {
  const { can } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const admin = can('setup.customize');
  const allowed: Tab[] = ['to_me', 'mine', 'history', ...(can('calendar_event.view') ? ['scheduling' as const] : []), ...(can('reports.view') ? ['releases' as const] : [])];
  // Requests that wait under another tab are counted on it, and the page opens where something waits.
  const waits = useQuery({ queryKey: ['home', 'waiting'], queryFn: () => act<{ lines: Array<{ key: string; count: number }> }>('get_waiting_work', {}), staleTime: 60_000 }); const waiting = (...keys: string[]) => (waits.data?.lines ?? []).filter((l) => keys.includes(l.key)).reduce((n, l) => n + l.count, 0);
  const first = useRequests('to_me'); const lands: Tab = !params.get('tab') && first.data?.length === 0 && allowed.includes('scheduling') && waiting('booking', 'time_off') > 0 ? 'scheduling' : 'to_me';
  const tab = (allowed.includes(params.get('tab') as Tab) ? params.get('tab') : lands) as Tab; const openId = params.get('request');
  const set = (patch: Record<string, string | null>) => setParams((p) => { for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); } return p; }, { replace: true });
  const actions = useApprovalActions(() => { if (openId) set({ request: null }); });
  const toMe = useRequests('to_me'); const mine = useRequests('mine', tab === 'mine' || (tab === 'history' && !admin)); const all = useRequests('all', tab === 'history' && admin); const open = (id: string) => set({ request: id });
  const loading = <Skeleton active paragraph={{ rows: 6 }} />;
  return (
    <Page>
      <Head title="Approvals" about={<PageSwitch />} actions={admin && <MoreActions items={[{ key: 'setup', label: 'Set up approvals', onClick: () => void navigate('/setup/approvals') }]} />} />
      {/* Notes, care plans and closures are approved in Supervision, where their content shows: say so here, or "For me 0" reads as nothing to approve. */}
      <Notice of={[waiting('reviews') > 0 && { tone: 'info', title: `For your review in Supervision: ${waiting('reviews')}`, action: <Button size="small" onClick={() => void navigate('/supervision')}>Open Supervision</Button> }]} />
      <Tabs className="ss-view-tabs" destroyOnHidden activeKey={tab} onChange={(key) => set({ tab: key, list: null })} items={[
        { key: 'to_me', label: <>For me{toMe.data ? <Count n={toMe.data.length} /> : null}</>, children: <Requests tab="to_me" query={toMe} open={open} actions={actions} /> },
        { key: 'mine', label: 'Asked by me', children: <Requests tab="mine" query={mine} open={open} actions={actions} /> },
        { key: 'history', label: 'Finished', children: <Requests tab="history" query={admin ? all : mine} open={open} actions={actions} /> },
        ...(allowed.includes('scheduling') ? [{ key: 'scheduling', label: <>Scheduling{waiting('booking', 'time_off') > 0 ? <Count n={waiting('booking', 'time_off')} /> : null}</>, children: <Suspense fallback={loading}><SchedulingRequests /></Suspense> }] : []),
        ...(allowed.includes('releases') ? [{ key: 'releases', label: 'Reports', children: <Suspense fallback={loading}><ReportReleases /></Suspense> }] : []),
      ]} />
      {openId && <RequestPanel id={openId} onClose={() => set({ request: null })} actions={actions} />}
      {actions.element}
    </Page>
  );
}
