// Approval requests about records, from the agency's approval processes. What waits for this person stands in the one list of Tasks (tasks/Waiting.tsx); this file gives Tasks its views
// "Asked by me" and "Finished", and the panel of one request.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Dropdown, Skeleton } from 'antd';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { recordPath } from '../../../platform/FieldValue';
import { Icon } from '../../../ui/Icon';
import { Facts, Nothing, Section } from '../../../ui/Page';
import { Clear } from '../../tasks/Clear';
import type { ApprovalRequest } from '../types';
import { currentStep, DecideButtons, RequestStatus, RequestSteps, waitingOn, type ApprovalActions } from './common';

type Scope = 'to_me' | 'mine' | 'all';
export const useRequests = (scope: Scope, enabled = true) => useQuery({ queryKey: ['approvals', 'requests', scope], queryFn: () => api<{ requests: ApprovalRequest[] }>(`/api/approvals/requests?scope=${scope}`).then((r) => r.requests), enabled });
const failed = (title: string, error: unknown, again: () => void) => <Nothing title={title} action={<Button onClick={again}>Try again</Button>}>{error instanceof Error ? error.message : null}</Nothing>;

export function RequestPanel({ id, onClose, actions }: { id: string; onClose: () => void; actions: ApprovalActions }) {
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
  if (!rows.length) return <Clear title={NONE[tab]!} />;
  return (
    <DataTable<ApprovalRequest> className="pg-rows" opens={{ run: (r) => open(r.id) }} rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['status', 'by', 'date']} columns={[
      { title: 'Record', key: 'record', width: '26%', render: (_, r) => <><b>{r.record_label ?? 'Record'}</b><br /><span className="l-quiet l-plain">{getObject(r.object)?.label}</span></> },
      { title: 'Approval', key: 'process', render: (_, r) => <>{r.process_name}{r.steps.length > 1 && r.status === 'pending' && <><br /><span className="l-quiet l-plain">Step {r.current_step + 1} of {r.steps.length}: {currentStep(r)?.label}</span></>}</> },
      { title: 'Asked by', key: 'by', render: (_, r) => r.submitted_by_name },
      { title: tab === 'history' ? 'Finished' : 'Asked', key: 'date', render: (_, r) => <span title={formatDateTime(tab === 'history' ? r.completed_at : r.submitted_at)}>{formatDate(tab === 'history' ? r.completed_at : r.submitted_at)}</span> },
      tab === 'to_me' ? { title: 'Comment', key: 'status', render: (_, r) => r.comment ?? <span className="l-quiet l-plain">None</span> } : { title: tab === 'mine' ? 'Waits for' : 'Result', key: 'status', render: (_, r) => (tab === 'mine' ? waitingOn(r).map((id) => personName(id)).join(', ') : <RequestStatus status={r.status} />) },
      ...(tab === 'history' ? [] : [{ title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_: unknown, r: ApprovalRequest) => <DecideButtons request={r} actions={actions} /> }]),
    ]} />
  );
}


/** A view of Tasks: the open requests this person asked for, or the finished ones (all of the agency's for who sets up approvals). */
export function RequestList({ which, onOpen, actions }: { which: 'mine' | 'history'; onOpen: (id: string) => void; actions: ApprovalActions }) {
  const admin = useMeta().can('setup.customize'); const all = which === 'history' && admin;
  const mine = useRequests('mine', !all); const every = useRequests('all', all);
  return <Requests tab={which} query={all ? every : mine} open={onOpen} actions={actions} />;
}
