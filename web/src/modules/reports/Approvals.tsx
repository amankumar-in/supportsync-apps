// Requests to send a report outside the agency, and what was decided. A tab of Approvals.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { api } from '../../lib/api';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Facts, Nothing, Status } from '../../ui/Page';
import { Ask } from '../programs/Ask';
import type { Release } from './api';

const STATUS: Record<string, { label: string; tone: 'info' | 'good' | 'bad' | 'none' }> = { requested: { label: 'Waiting', tone: 'info' }, approved: { label: 'Approved', tone: 'good' }, declined: { label: 'Rejected', tone: 'bad' }, withdrawn: { label: 'Taken back', tone: 'none' } };
const State = ({ status }: { status: string }) => { const s = STATUS[status]; return s ? <Status tone={s.tone}>{s.label}</Status> : null; };

/** The old Reports, Outside-sharing approvals address (now Approvals, Reports). */
export function ApprovalsPage() { return <Navigate to="/approvals?tab=releases" replace />; }

export function ReportReleases() {
  const list = useQuery({ queryKey: ['reports', 'releases'], queryFn: () => api<{ releases: Release[]; canApprove: boolean; me: string }>('/api/reports/releases') });
  const [open, setOpen] = useState<Release | null>(null); const [asked, setAsked] = useState<{ release: Release; approve: boolean } | null>(null);
  if (list.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (list.error) return <Nothing title="The requests could not be loaded" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{list.error.message}</Nothing>;
  // The person who asked never decides: the server refuses it too.
  const mayDecide = (r: Release) => r.status === 'requested' && Boolean(list.data?.canApprove) && r.requested_by !== list.data?.me; const ask = (release: Release, approve: boolean) => { setOpen(null); setAsked({ release, approve }); };
  return (
    <>
      <DataTable<Release> opens={{ run: setOpen }} rowKey="id" dataSource={list.data?.releases ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['status', 'to', 'by']} locale={{ emptyText: <Nothing title="No requests to send a report outside" /> }} columns={[
        { title: 'Report', key: 'report', width: '26%', render: (_, r) => <b>{r.report_name}</b> }, { title: 'Recipient', key: 'to', render: (_, r) => r.recipient }, { title: 'Asked by', key: 'by', render: (_, r) => r.requested_by_name ?? 'Somebody who left' },
        { title: 'Asked', key: 'date', render: (_, r) => <span title={formatDateTime(r.requested_at)}>{formatDate(r.requested_at)}</span> }, { title: 'Status', key: 'status', render: (_, r) => <State status={r.status} /> },
        { title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_, r) => mayDecide(r) && <span className="wf-do"><Button onClick={() => ask(r, true)}>Approve</Button><Button onClick={() => ask(r, false)}>Reject</Button></span> },
      ]} />
      {open && <Drawer open size={640} title={open.report_name} onClose={() => setOpen(null)} footer={<div className="ss-drawer-footer">{mayDecide(open) ? <><Button onClick={() => setOpen(null)}>Cancel</Button><Button danger onClick={() => ask(open, false)}>Reject</Button><Button type="primary" onClick={() => ask(open, true)}>Approve</Button></> : <Button onClick={() => setOpen(null)}>Close</Button>}</div>}>
        <Facts items={[
          ['Status', <State key="s" status={open.status} />], ['Report', <Link key="r" to={`/reports/${open.report_id}`}>{open.report_name}</Link>], ['Recipient', open.recipient], ['Purpose', open.purpose], ['Hidden', `Numbers under ${open.threshold ?? 11}`],
          ['Asked by', `${open.requested_by_name ?? 'Somebody who left'}, ${formatDateTime(open.requested_at)}`], open.status === 'requested' && open.requested_by === list.data?.me && ['Decided by', 'Another person with the right to approve'],
          open.decided_at && ['Decided by', `${open.decided_by_name ?? 'Somebody who left'}, ${formatDateTime(open.decided_at)}`], open.decision_note && ['Comment', open.decision_note], open.status === 'approved' && ['Exported', `${count(open.export_count ?? 0, 'time')}${open.last_exported_at ? `, last on ${formatDateTime(open.last_exported_at)}` : ''}`],
        ]} />
      </Drawer>}
      {asked && <Ask title={asked.approve ? 'Approve request' : 'Reject request'} ok={asked.approve ? 'Approve' : 'Reject'} done={asked.approve ? 'Request approved' : 'Request rejected'} danger={!asked.approve} onClose={() => setAsked(null)} run={(v) => api(`/api/reports/releases/${asked.release.id}/decide`, { json: { approve: asked.approve, note: v.note?.trim() || null, expiresOn: v.expiresOn ?? null } })}>
        <p className="wfb-say"><b>{asked.release.report_name}</b><br />To {asked.release.recipient}{asked.approve && <><br />Only this version of the report is approved.</>}</p>
        <Form.Item name="note" label={asked.approve ? 'Comment' : 'Reason'} rules={asked.approve ? undefined : [{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item>
        {asked.approve && <Form.Item name="expiresOn" label="Approved until"><DateInput /></Form.Item>}
      </Ask>}
    </>
  );
}
