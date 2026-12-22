// Approvals: one place for everything waiting on a decision. Record approvals (from approval rules), scheduling requests
// (online booking requests and time off) and report release requests.
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Drawer, Empty, Grid, Result, Skeleton, Space, Tabs, Tooltip, Typography } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime, fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { recordPath } from '../../../platform/FieldValue';
import { Facts } from '../runtime/common';
import type { ApprovalRequest } from '../types';
import { ApprovalChain, currentStep, DecisionModal, iCanDecide, RequestStatusTag, SIGNATURE_NOTE, useApprovalsRefresh } from './common';
import { DataTable, useRowOpens, type RowOpens } from '../../../platform/DataTable';

/** A request opens in the details panel, as a table row and as a phone card. */
const requestOpens = (set: (p: Record<string, string | undefined>) => void): RowOpens<ApprovalRequest> => ({ run: (r) => set({ request: r.id }) });

type Scope = 'to_me' | 'mine' | 'all';
type Tab = 'to_me' | 'mine' | 'history' | 'scheduling' | 'releases';
const SchedulingRequests = lazy(() => import('../../calendar/RequestsPage').then((m) => ({ default: m.SchedulingRequests })));
const ReportReleases = lazy(() => import('../../reports/Approvals').then((m) => ({ default: m.ReportReleases })));
const useRequests = (scope: Scope, enabled = true) => useQuery({ queryKey: ['approvals', 'requests', scope], queryFn: () => api<{ requests: ApprovalRequest[] }>(`/api/approvals/requests?scope=${scope}`).then((r) => r.requests), enabled });

function RequestDrawer({ id, onClose, onDecide, onRecall }: { id: string | null; onClose: () => void; onDecide: (request: ApprovalRequest, decision: 'approve' | 'reject') => void; onRecall: (request: ApprovalRequest) => void }) {
  const { meta, object: getObject, field } = useMeta();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['approvals', 'request', id], queryFn: () => api<{ request: ApprovalRequest; process: { id: string; key: string; name: string }; canDecide: boolean }>(`/api/approvals/requests/${id}`), enabled: Boolean(id) });
  const request = data?.request;
  return (
    <Drawer open={Boolean(id)} onClose={onClose} size="large" destroyOnHidden title={data ? `${data.process.name}: ${request?.record_label ?? ''}` : 'Approval request'}
      footer={request && request.status === 'pending' && (data?.canDecide || request.submitted_by === meta.user.id) ? (
        <div className="ss-drawer-footer">
          {request.submitted_by === meta.user.id && <Button onClick={() => onRecall(request)}>Recall</Button>}
          {data?.canDecide && <Button danger onClick={() => onDecide({ ...request, process_name: data.process.name }, 'reject')}>Reject</Button>}
          {data?.canDecide && <Button type="primary" onClick={() => onDecide({ ...request, process_name: data.process.name }, 'approve')}>Approve</Button>}
        </div>
      ) : null}
    >
      {isLoading ? <Skeleton active /> : error || !request ? <Result status="warning" title="Could not load request" subTitle={error instanceof Error ? error.message : undefined} extra={<Button onClick={() => void refetch()}>Retry</Button>} /> : (
        <>
          <Facts
            items={[
              { key: 'status', label: 'Status', children: <RequestStatusTag status={request.status} /> },
              { key: 'record', label: getObject(request.object)?.label ?? 'Record', children: <Link to={recordPath(request.object, request.record_id)}>{request.record_label ?? 'Open record'}</Link> },
              { key: 'by', label: 'Submitted by', children: request.submitted_by_name },
              { key: 'at', label: 'Submitted', children: formatDateTime(request.submitted_at) },
              ...(request.completed_at ? [{ key: 'done', label: 'Completed', children: formatDateTime(request.completed_at) }] : []),
              ...(request.lock_fields.length ? [{ key: 'lock', label: 'Locked fields', children: request.lock_fields.includes('*') ? 'Entire record' : request.lock_fields.map((key) => field(request.object, key)?.label ?? key).join(', ') }] : []),
            ]}
          />
          <Typography.Title level={5} className="wf-drawer-heading">Approval steps</Typography.Title>
          <ApprovalChain request={request} />
          <Alert type="info" showIcon title={SIGNATURE_NOTE} />
        </>
      )}
    </Drawer>
  );
}

export function ApprovalsInbox() {
  const { meta, can, object: getObject } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useApprovalsRefresh();
  const screens = Grid.useBreakpoint();
  const cardOpens = useRowOpens<ApprovalRequest>();
  const [urlParams, setUrlParams] = useSearchParams();
  const admin = can('setup.customize');
  const allowed: Tab[] = ['to_me', 'mine', 'history', ...(can('calendar_event.view') ? ['scheduling' as const] : []), ...(can('reports.view') ? ['releases' as const] : [])];
  const tab = (allowed.includes(urlParams.get('tab') as Tab) ? urlParams.get('tab') : 'to_me') as Tab;
  const openId = urlParams.get('request');
  const toMe = useRequests('to_me');
  const mine = useRequests('mine', tab === 'mine' || tab === 'history');
  const all = useRequests('all', tab === 'history' && admin);
  const [deciding, setDeciding] = useState<{ request: ApprovalRequest; decision: 'approve' | 'reject' } | null>(null);
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(urlParams);
    for (const [key, value] of Object.entries(patch)) { if (!value) next.delete(key); else next.set(key, value); }
    setUrlParams(next, { replace: true });
  };
  const recall = (request: ApprovalRequest) => modal.confirm({
    title: 'Recall request?', content: 'Approvers are no longer asked, and the record can be edited again.', okText: 'Recall',
    onOk: async () => {
      try { await api(`/api/approvals/requests/${request.id}/recall`, { json: {} }); message.success('Request recalled'); refresh(); }
      catch (error) { message.error(error instanceof Error ? error.message : 'Could not recall request.'); }
    },
  });

  const query = tab === 'to_me' ? toMe : tab === 'mine' ? mine : admin ? all : mine;
  const rows = (query.data ?? []).filter((r) => (tab === 'mine' ? r.status === 'pending' : tab === 'history' ? r.status !== 'pending' : true));
  const emptyText = tab === 'to_me' ? 'No pending approvals' : tab === 'mine' ? 'No pending requests' : 'No completed requests';
  const waitingOn = (r: ApprovalRequest) => { const step = currentStep(r); return r.status === 'pending' && step ? step.approverIds.map((id) => meta.people.find((p) => p.id === id)?.name ?? 'Unknown').join(', ') : ''; };
  const actions = (r: ApprovalRequest) => (
    <Space wrap size={6}>
      {iCanDecide(r, meta.user.id) && <Button size="small" type="primary" onClick={() => setDeciding({ request: r, decision: 'approve' })}>Approve</Button>}
      {iCanDecide(r, meta.user.id) && <Button size="small" danger onClick={() => setDeciding({ request: r, decision: 'reject' })}>Reject</Button>}
      {r.status === 'pending' && r.submitted_by === meta.user.id && <Button size="small" onClick={() => recall(r)}>Recall</Button>}
      <Button size="small" type="link" onClick={() => set({ request: r.id })}>Details</Button>
    </Space>
  );
  const lastDecision = (r: ApprovalRequest) => r.steps.flatMap((s) => s.decisions).at(-1);

  const body = query.isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : query.error ? (
    <Empty description={query.error instanceof Error ? query.error.message : 'Could not load approvals.'}><Button onClick={() => void query.refetch()}>Retry</Button></Empty>
  ) : rows.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} /> : screens.md ? (
    <DataTable<ApprovalRequest> opens={requestOpens(set)}
      rowKey="id" dataSource={rows} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }}
      columns={[
        { title: 'Record', key: 'record', width: 200, render: (_, r) => <><Link to={recordPath(r.object, r.record_id)}>{r.record_label ?? 'Open record'}</Link><div><Typography.Text type="secondary">{getObject(r.object)?.label ?? r.object}</Typography.Text></div></> },
        { title: 'Approval', key: 'process', width: 220, render: (_, r) => <>{r.process_name}{r.steps.length > 1 && r.status === 'pending' && <div><Typography.Text type="secondary">Step {r.current_step + 1} of {r.steps.length}: {currentStep(r)?.label}</Typography.Text></div>}</> },
        { title: 'Submitted by', key: 'by', width: 190, render: (_, r) => <>{r.submitted_by_name}<div><Tooltip title={formatDateTime(r.submitted_at)}><Typography.Text type="secondary" tabIndex={0}>{fromNow(r.submitted_at)}</Typography.Text></Tooltip></div></> },
        { title: 'Status', key: 'status', width: 220, render: (_, r) => { const d = lastDecision(r); return <><RequestStatusTag status={r.status} />{r.status === 'pending' ? <div><Typography.Text type="secondary">Approvers: {waitingOn(r)}</Typography.Text></div> : d ? <div><Typography.Text type="secondary">{d.byName}{d.comment ? `: ${d.comment}` : ''}</Typography.Text></div> : null}</>; } },
        { title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_, r) => actions(r) },
      ]}
    />
  ) : (
    <div className="wf-step-cards">
      {rows.map((r) => (
        <article key={r.id} {...cardOpens(r, requestOpens(set))} className="wf-step-card ss-opens">
          <div className="wf-step-card-meta"><RequestStatusTag status={r.status} /><Typography.Text type="secondary">{fromNow(r.submitted_at)}</Typography.Text></div>
          <Typography.Text strong>{r.process_name}</Typography.Text>
          <dl className="wf-step-facts">
            <div><dt>{getObject(r.object)?.label ?? 'Record'}</dt><dd><Link to={recordPath(r.object, r.record_id)}>{r.record_label ?? 'Open record'}</Link></dd></div>
            <div><dt>Submitted by</dt><dd>{r.submitted_by_name}</dd></div>
            {r.status === 'pending' && <div><dt>Approvers</dt><dd>{waitingOn(r)}</dd></div>}
          </dl>
          {actions(r)}
        </article>
      ))}
    </div>
  );

  return (
    <div className="ss-page wf-approvals">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Approvals</Typography.Title>
        </div>
        <Space>
          {admin && <Link to="/setup/approvals"><Button>Approval processes</Button></Link>}
          <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={refresh} /></Tooltip>
        </Space>
      </header>
      <Tabs
        activeKey={tab} onChange={(key) => set({ tab: key === 'to_me' ? undefined : key })}
        items={[
          { key: 'to_me', label: <span>Pending my approval <Badge count={toMe.data?.length ?? 0} size="small" /></span> },
          { key: 'mine', label: 'Submitted by me' },
          { key: 'history', label: 'History' },
          ...(allowed.includes('scheduling') ? [{ key: 'scheduling', label: 'Scheduling requests' }] : []),
          ...(allowed.includes('releases') ? [{ key: 'releases', label: 'Report releases' }] : []),
        ]}
      />
            {tab === 'scheduling' ? <Suspense fallback={<Skeleton active />}><SchedulingRequests /></Suspense>
        : tab === 'releases' ? <Suspense fallback={<Skeleton active />}><ReportReleases /></Suspense>
        : body}
      <RequestDrawer id={openId} onClose={() => set({ request: undefined })} onDecide={(request, decision) => setDeciding({ request, decision })} onRecall={recall} />
      <DecisionModal request={deciding?.request ?? null} decision={deciding?.decision ?? 'approve'} onClose={() => setDeciding(null)} />
    </div>
  );
}
