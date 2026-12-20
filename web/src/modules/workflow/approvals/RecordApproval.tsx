// On every record page: a "Submit for approval" button when the record type has an approval process, and a banner showing where a request stands.
import { AuditOutlined, DownOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Input, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import type { ApprovalProcess, ApprovalRequest } from '../types';
import { currentStep, DecisionModal, iCanDecide, SIGNATURE_NOTE, useApprovalsRefresh } from './common';

/** Approval processes for one record type. Asked once per type and kept; a failure simply means "none". */
function useProcesses(object: string) {
  return useQuery({
    queryKey: ['approvals', 'processes', object],
    queryFn: () => api<{ processes: ApprovalProcess[] }>(`/api/approvals/processes?object=${encodeURIComponent(object)}`).then((r) => r.processes.filter((p) => p.enabled !== false)).catch(() => [] as ApprovalProcess[]),
    staleTime: 10 * 60_000, retry: false,
  });
}
function useRequests(object: string, recordId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['approvals', 'record', object, recordId],
    queryFn: () => api<{ requests: ApprovalRequest[] }>(`/api/approvals/requests?object=${encodeURIComponent(object)}&recordId=${recordId}`).then((r) => r.requests).catch(() => [] as ApprovalRequest[]),
    enabled, retry: false,
  });
}

export function SubmitForApprovalButton({ object, record }: { object: string; record: RecordRow }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useApprovalsRefresh();
  const processes = useProcesses(object);
  const has = Boolean(processes.data?.length);
  const requests = useRequests(object, record.id, has);
  const [chosen, setChosen] = useState<ApprovalProcess | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  if (!has || !can(`${object}.edit`) || !requests.data) return null;
  const pending = new Set(requests.data.filter((r) => r.status === 'pending').map((r) => r.process_id));
  const open = processes.data!.filter((p) => !pending.has(p.id));
  if (!open.length) return null;
  const submit = async () => {
    if (!chosen) return;
    setBusy(true);
    try {
      await api('/api/approvals/requests', { json: { process: chosen.id, recordId: record.id, comment: comment.trim() || null } });
      message.success('Sent for approval');
      setChosen(null); setComment('');
      refresh();
    } catch (error) { message.error(error instanceof Error ? error.message : 'Could not send this for approval.'); } finally { setBusy(false); }
  };
  return (
    <>
      {open.length === 1
        ? <Button icon={<AuditOutlined />} onClick={() => setChosen(open[0]!)}>Submit for approval</Button>
        : <Dropdown trigger={['click']} menu={{ items: open.map((p) => ({ key: p.id, label: p.name, onClick: () => setChosen(p) })) }}><Button icon={<AuditOutlined />}>Submit for approval <DownOutlined /></Button></Dropdown>}
      <Modal open={Boolean(chosen)} title={chosen ? `Submit for approval: ${chosen.name}` : ''} okText="Send for approval" onCancel={() => setChosen(null)} onOk={() => void submit()} confirmLoading={busy} destroyOnHidden>
        {chosen?.description && <Typography.Paragraph>{chosen.description}</Typography.Paragraph>}
        <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a note for the approver (optional)" aria-label="Note for the approver" />
        <Typography.Paragraph type="secondary" className="wf-approval-note">While it waits, the fields under review cannot be changed. You can take the request back at any time. {SIGNATURE_NOTE}</Typography.Paragraph>
      </Modal>
    </>
  );
}

export function RecordApprovalBanner({ object, record }: { object: string; record: RecordRow }) {
  const { meta, personName, field } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useApprovalsRefresh();
  const processes = useProcesses(object);
  const requests = useRequests(object, record.id, Boolean(processes.data?.length));
  const [deciding, setDeciding] = useState<{ request: ApprovalRequest; decision: 'approve' | 'reject' } | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  if (!processes.data?.length || !requests.data?.length) return null;
  const pending = requests.data.filter((r) => r.status === 'pending');
  // The latest finished request per process is shown once, until a newer request replaces it.
  const latestDone = processes.data.map((p) => requests.data!.find((r) => r.process_id === p.id)).filter((r): r is ApprovalRequest => Boolean(r) && r!.status !== 'pending' && r!.status !== 'recalled' && !hidden.includes(r!.id));
  const recall = (request: ApprovalRequest) => modal.confirm({
    title: 'Take this request back?', content: 'The approver is no longer asked, and the record can be changed again.', okText: 'Take back',
    onOk: async () => {
      try { await api(`/api/approvals/requests/${request.id}/recall`, { json: {} }); message.success('Request taken back'); refresh(); }
      catch (error) { message.error(error instanceof Error ? error.message : 'Could not take the request back.'); }
    },
  });
  const locked = (request: ApprovalRequest) => (request.lock_fields.includes('*') ? 'The whole record is locked while it waits.' : request.lock_fields.length ? `Locked while it waits: ${request.lock_fields.map((key) => field(object, key)?.label ?? key).join(', ')}.` : '');
  return (
    <div className="wf-approval-banners">
      {pending.map((request) => {
        const step = currentStep(request);
        const mine = iCanDecide(request, meta.user.id);
        return (
          <Alert
            key={request.id} type="warning" showIcon icon={<AuditOutlined />}
            title={`Waiting for approval: ${request.process_name ?? 'approval'}${request.steps.length > 1 && step ? ` (step ${request.current_step + 1} of ${request.steps.length}: ${step.label})` : ''}`}
            description={<>Sent by {request.submitted_by_name} on {formatDateTime(request.submitted_at)}. {step?.approverIds.length ? `Asked: ${step.approverIds.map((id) => personName(id)).join(', ')}. ` : ''}{locked(request)} <Link to={`/approvals?request=${request.id}`}>See the request</Link></>}
            action={(
              <Space wrap>
                {mine && <Button size="small" type="primary" onClick={() => setDeciding({ request, decision: 'approve' })}>Approve</Button>}
                {mine && <Button size="small" danger onClick={() => setDeciding({ request, decision: 'reject' })}>Reject</Button>}
                {request.submitted_by === meta.user.id && <Button size="small" onClick={() => recall(request)}>Take back</Button>}
              </Space>
            )}
          />
        );
      })}
      {latestDone.map((request) => {
        const last = request.steps.flatMap((s) => s.decisions).at(-1);
        return (
          <Alert
            key={request.id} type={request.status === 'approved' ? 'success' : 'error'} showIcon closable={{ onClose: () => setHidden((ids) => [...ids, request.id]) }}
            title={`${request.process_name ?? 'Approval'}: ${request.status === 'approved' ? 'approved' : 'rejected'}${last ? ` by ${last.byName}` : ''}${request.completed_at ? ` on ${formatDateTime(request.completed_at)}` : ''}`}
            description={<>{last?.comment ? <span className="ss-longtext">“{last.comment}” </span> : null}{request.status === 'approved' ? SIGNATURE_NOTE : 'Make the changes asked for, then submit it again.'} <Link to={`/approvals?request=${request.id}`}>See the request</Link></>}
          />
        );
      })}
      <DecisionModal request={deciding?.request ?? null} decision={deciding?.decision ?? 'approve'} onClose={() => setDeciding(null)} />
    </div>
  );
}
