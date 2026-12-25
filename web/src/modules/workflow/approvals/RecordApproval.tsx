// On every record page: "Submit for approval" when its record type has an approval, and one notice while a request waits or after it was rejected.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { Icon } from '../../../ui/Icon';
import { Notice } from '../../../ui/Page';
import { Ask } from '../../programs/Ask';
import type { ApprovalProcess, ApprovalRequest } from '../types';
import { currentStep, DecideButtons, useApprovalActions, waitingOn } from './common';

export const useProcesses = (object: string, enabled = true) => useQuery({ queryKey: ['approvals', 'processes', object], enabled, staleTime: 10 * 60_000, queryFn: () => api<{ processes: ApprovalProcess[] }>(`/api/approvals/processes?object=${encodeURIComponent(object)}`).then((r) => r.processes.filter((p) => p.enabled !== false)) });
const useRequests = (object: string, recordId: string, enabled: boolean) => useQuery({ queryKey: ['approvals', 'record', object, recordId], enabled, queryFn: () => api<{ requests: ApprovalRequest[] }>(`/api/approvals/requests?object=${encodeURIComponent(object)}&recordId=${recordId}`).then((r) => r.requests) });

export function SubmitForApprovalButton({ object, record }: { object: string; record: RecordRow }) {
  const { can, field } = useMeta(); const processes = useProcesses(object); const has = Boolean(processes.data?.length); const requests = useRequests(object, record.id, has); const [chosen, setChosen] = useState<ApprovalProcess | null>(null);
  if (!has || !can(`${object}.edit`) || !requests.data) return null;
  const pending = new Set(requests.data.filter((r) => r.status === 'pending').map((r) => r.process_id)); const open = processes.data!.filter((p) => !pending.has(p.id)); if (!open.length) return null;
  const locks = (p: ApprovalProcess) => { const f = p.locks ?? []; return !f.length ? null : f.includes('*') ? 'The record cannot be changed until it is decided.' : `Until it is decided, these cannot be changed: ${f.map((k) => field(object, k)?.label ?? 'a removed field').join(', ')}.`; };
  return (
    <>
      {/* With one approval the button says what is asked for: "Submit for approval" on a new case did not say that it meant its closure. */}
      {open.length === 1 ? <Button onClick={() => setChosen(open[0]!)}>Ask for approval: {open[0]!.name}</Button> : <Dropdown trigger={['click']} menu={{ items: open.map((p) => ({ key: p.id, label: p.name, onClick: () => setChosen(p) })) }}><Button data-saves>Submit for approval <Icon name="down" size={12} /></Button></Dropdown>}
      {chosen && <Ask title="Submit for approval" ok="Submit" done="Submitted for approval" onClose={() => setChosen(null)} run={(v) => api('/api/approvals/requests', { json: { process: chosen.id, recordId: record.id, comment: typeof v.comment === 'string' ? v.comment.trim() || null : null } })}>
        <p className="wfb-say"><b>{chosen.name}</b>{locks(chosen) && <><br />{locks(chosen)}</>}</p>
        <Form.Item name="comment" label="Comment for the approver"><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={2000} /></Form.Item>
      </Ask>}
    </>
  );
}

export function RecordApprovalBanner({ object, record }: { object: string; record: RecordRow }) {
  const { personName } = useMeta(); const processes = useProcesses(object); const requests = useRequests(object, record.id, Boolean(processes.data?.length)); const actions = useApprovalActions();
  if (requests.error) return <Notice of={[{ tone: 'warn', title: 'Approvals of this record could not be loaded', action: <Button onClick={() => void requests.refetch()}>Try again</Button> }]} />;
  if (!requests.data?.length) return null;
  // The newest request of each approval speaks; an approved one is in the history and needs nothing.
  const newest = requests.data.filter((r, i, all) => all.findIndex((x) => x.process_id === r.process_id) === i);
  return <>
    <Notice of={newest.map((r) => {
      const last = r.steps.flatMap((s) => s.decisions).at(-1); const details = <Link to={`/approvals?request=${r.id}`}>See request</Link>;
      if (r.status === 'pending') return { tone: 'info' as const, title: `Waits for approval: ${r.process_name ?? ''}${r.steps.length > 1 ? `, ${currentStep(r)?.label ?? ''}` : ''}`, why: <>{waitingOn(r).map((id) => personName(id)).join(', ')} {waitingOn(r).length === 1 ? 'was' : 'were'} asked by {r.submitted_by_name} on {formatDate(r.submitted_at)}. {details}</>, action: <DecideButtons request={r} actions={actions} /> };
      return r.status === 'rejected' && { tone: 'warn' as const, title: `Rejected: ${r.process_name ?? ''}`, why: <>{last?.comment ? `${last.byName}: ${last.comment} ` : `${last?.byName ?? ''} `}{details}</> };
    })} />
    {actions.element}
  </>;
}
