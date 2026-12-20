// Pieces shared by the approvals inbox, the banner on a record and approval setup.
import { CheckCircleOutlined, ClockCircleOutlined, CloseCircleOutlined, MinusCircleOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Input, Modal, Tag, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useInvalidateRecords } from '../../../lib/records';
import type { ApprovalRequest } from '../types';

export const REQUEST_STATUS: Record<ApprovalRequest['status'], { label: string; color: string }> = {
  pending: { label: 'Waiting for approval', color: 'gold' }, approved: { label: 'Approved', color: 'green' }, rejected: { label: 'Rejected', color: 'red' }, recalled: { label: 'Taken back', color: 'default' },
};
export function RequestStatusTag({ status }: { status: ApprovalRequest['status'] }) {
  const s = REQUEST_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color === 'default' ? undefined : s.color} variant="filled">{s.label}</Tag>;
}

export const SIGNATURE_NOTE = 'An approval records that someone agreed. It is never a signature on a plan form.';

export function useApprovalsRefresh() {
  const client = useQueryClient();
  const invalidate = useInvalidateRecords();
  return () => {
    void client.invalidateQueries({ queryKey: ['approvals'] });
    void client.invalidateQueries({ queryKey: ['workflow'] });
    void client.invalidateQueries({ queryKey: ['notifications'] });
    invalidate();
  };
}

export const currentStep = (request: ApprovalRequest) => request.steps[request.current_step];
export const iCanDecide = (request: ApprovalRequest, userId: string) => request.status === 'pending' && Boolean(currentStep(request)?.approverIds.includes(userId));

/** Approve or reject, with a comment. A comment is required to reject. */
export function DecisionModal({ request, decision, onClose }: { request: ApprovalRequest | null; decision: 'approve' | 'reject'; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useApprovalsRefresh();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!request) return;
    setBusy(true);
    try {
      await api(`/api/approvals/requests/${request.id}/${decision}`, { json: { comment: comment.trim() || null } });
      message.success(decision === 'approve' ? 'Approved' : 'Rejected');
      setComment('');
      refresh();
      onClose();
    } catch (error) { message.error(error instanceof Error ? error.message : 'Could not save your decision.'); } finally { setBusy(false); }
  };
  return (
    <Modal
      open={Boolean(request)} destroyOnHidden onCancel={onClose} onOk={() => void submit()} confirmLoading={busy}
      title={request ? `${decision === 'approve' ? 'Approve' : 'Reject'}: ${request.process_name ?? 'request'} for ${request.record_label ?? 'this record'}` : ''}
      okText={decision === 'approve' ? 'Approve' : 'Reject'} okButtonProps={{ danger: decision === 'reject', disabled: decision === 'reject' && comment.trim().length < 2 }}
    >
      {request?.comment && <Alert type="info" className="ss-gap-bottom" title={`${request.submitted_by_name} wrote`} description={request.comment} />}
      <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={decision === 'approve' ? 'Comment (optional)' : 'Say what needs to change (required)'} aria-label="Comment" autoFocus />
      <Typography.Paragraph type="secondary" className="wf-approval-note">{SIGNATURE_NOTE}</Typography.Paragraph>
    </Modal>
  );
}

/** The chain of approval steps with who was asked and what each person decided. */
export function ApprovalChain({ request }: { request: ApprovalRequest }) {
  const { personName } = useMeta();
  return (
    <Timeline
      className="wf-chain"
      items={[
        { key: 'sent', icon: <CheckCircleOutlined />, content: <div><Typography.Text strong>Sent for approval</Typography.Text><div className="wf-event-meta">{request.submitted_by_name} · {formatDateTime(request.submitted_at)}</div>{request.comment && <div className="ss-longtext">{request.comment}</div>}</div> },
        ...request.steps.map((step) => {
          const status = step.status;
          const icon = status === 'approved' ? <CheckCircleOutlined className="wf-ok" /> : status === 'rejected' ? <CloseCircleOutlined className="wf-bad" /> : status === 'pending' && request.status === 'pending' ? <ClockCircleOutlined className="wf-wait" /> : <MinusCircleOutlined />;
          const waiting = step.approverIds.filter((id) => !step.decisions.some((d) => d.by === id));
          return {
            key: `s${step.index}`, icon,
            content: (
              <div>
                <Typography.Text strong>{step.label}</Typography.Text>{' '}
                <Typography.Text type="secondary">{status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : status === 'pending' && request.status === 'pending' ? (step.require === 'all' ? 'Everyone asked must approve' : 'Waiting for one of the people asked') : request.status === 'recalled' ? 'Taken back' : 'Not reached yet'}</Typography.Text>
                {step.decisions.map((d, index) => (
                  <div key={index} className="wf-decision"><Tag color={d.decision === 'approve' || d.decision === 'approved' ? 'green' : 'red'} variant="filled">{d.decision === 'approve' || d.decision === 'approved' ? 'Approved' : 'Rejected'}</Tag>{d.byName} · {formatDateTime(d.at)}{d.comment && <div className="ss-longtext">{d.comment}</div>}</div>
                ))}
                {status === 'pending' && request.status === 'pending' && waiting.length > 0 && <div className="wf-event-meta">Asked: {waiting.map((id) => personName(id)).join(', ')}</div>}
              </div>
            ),
          };
        }),
        ...(request.status === 'recalled' ? [{ key: 'recalled', icon: <MinusCircleOutlined />, content: <div><Typography.Text strong>Taken back by {request.submitted_by_name}</Typography.Text>{request.completed_at && <div className="wf-event-meta">{formatDateTime(request.completed_at)}</div>}</div> }] : []),
      ]}
    />
  );
}
