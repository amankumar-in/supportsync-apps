// What the approvals list, the notice on a record and the setup of approvals share: the state of a request, its steps, and the dialogs to decide, hand on or take back.
import { App, Button, Dropdown, Form, Input, Select, type MenuProps } from 'antd';
import { useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import type { ApprovalRequest } from '../types';

export const REQUEST_STATUS = {
  pending: { label: 'Waiting', tone: 'info' }, approved: { label: 'Approved', tone: 'good' }, rejected: { label: 'Rejected', tone: 'bad' }, recalled: { label: 'Taken back', tone: 'none' },
} as const;
export const RequestStatus = ({ status }: { status: ApprovalRequest['status'] }) => { const s = REQUEST_STATUS[status]; return s ? <Status tone={s.tone}>{s.label}</Status> : null; };

export const currentStep = (request: ApprovalRequest) => request.steps[request.current_step];
/** The people who still have to answer the open step. */
export const waitingOn = (request: ApprovalRequest) => { const step = currentStep(request); return request.status === 'pending' && step ? step.approverIds.filter((id) => !step.decisions.some((d) => d.by === id)) : []; };
export const iCanDecide = (request: ApprovalRequest, userId: string) => waitingOn(request).includes(userId);

type Kind = 'approve' | 'reject' | 'reassign' | 'recall';
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function Question({ kind, request, onClose }: { kind: Kind; request: ApprovalRequest; onClose: () => void }) {
  const { meta, personName } = useMeta(); const waiting = waitingOn(request); const mine = waiting.includes(meta.user.id);
  const about = <p className="wfb-say"><b>{request.process_name}</b><br />{request.record_label}{request.comment && (kind === 'approve' || kind === 'reject') && <><br />{request.submitted_by_name}: {request.comment}</>}</p>;
  if (kind === 'approve' || kind === 'reject') {
    const no = kind === 'reject';
    return <Ask title={no ? 'Reject request' : 'Approve request'} ok={no ? 'Reject' : 'Approve'} done={no ? 'Request rejected' : 'Request approved'} danger={no} onClose={onClose} run={(v) => api(`/api/approvals/requests/${request.id}/${kind}`, { json: { comment: text(v.comment) } })}>
      {about}<Form.Item name="comment" label={no ? 'Reason' : 'Comment'} rules={no ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : undefined}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={2000} /></Form.Item>
    </Ask>;
  }
  if (kind === 'recall') return <Ask title="Take back request" ok="Take back" done="Request taken back" onClose={onClose} run={() => api(`/api/approvals/requests/${request.id}/recall`, { json: {} })}>{about}<p className="wfb-say">Nobody is asked any more, and the record can be changed again.</p></Ask>;
  return <Ask title="Reassign request" ok="Reassign" done="Request reassigned" onClose={onClose} initial={{ from: mine ? meta.user.id : waiting.length === 1 ? waiting[0] : undefined }} run={(v) => act('reassign_approval', { request_id: request.id, to: v.to, from: v.from ?? waiting[0], reason: text(v.reason) })}>
    {about}
    {waiting.length > 1 && meta.permissions.includes('setup.customize') && <Form.Item name="from" label="In place of" rules={[{ required: true, message: 'In place of is required.' }]}><Select placeholder="Person" options={waiting.map((id) => ({ value: id, label: personName(id) }))} /></Form.Item>}
    <Form.Item name="to" label="New approver" rules={[{ required: true, message: 'New approver is required.' }]}><UserInput /></Form.Item>
    <Form.Item noStyle dependencies={['from']}>{({ getFieldValue }) => <Form.Item name="reason" label="Reason" rules={(getFieldValue('from') ?? waiting[0]) !== meta.user.id ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : undefined}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>}</Form.Item>
  </Ask>;
}

export interface ApprovalActions { ask: (kind: Kind, request: ApprovalRequest) => void; element: ReactNode; menu: (request: ApprovalRequest) => NonNullable<MenuProps['items']> }
/** One set of dialogs for a whole screen: render `element` once. `before` closes what the dialog must not stand on. */
export function useApprovalActions(before?: () => void): ApprovalActions {
  const { meta, can } = useMeta(); const [asked, setAsked] = useState<{ kind: Kind; request: ApprovalRequest } | null>(null);
  const ask = (kind: Kind, request: ApprovalRequest) => { before?.(); setAsked({ kind, request }); };
  return {
    ask, element: asked && <Question key={asked.request.id + asked.kind} {...asked} onClose={() => setAsked(null)} />,
    menu: (r) => (r.status !== 'pending' ? [] : [
      ...(iCanDecide(r, meta.user.id) || can('setup.customize') ? [{ key: 'reassign', label: 'Reassign', onClick: () => ask('reassign', r) }] : []),
      ...(r.submitted_by === meta.user.id || can('setup.customize') ? [{ key: 'recall', label: 'Take back', onClick: () => ask('recall', r) }] : []),
    ]),
  };
}
/** The quiet buttons of one request in a list or a notice. */
export function DecideButtons({ request, actions }: { request: ApprovalRequest; actions: ApprovalActions }) {
  const { meta } = useMeta(); const items = actions.menu(request);
  return <span className="wf-do">
    {iCanDecide(request, meta.user.id) && <><Button data-saves onClick={() => actions.ask('approve', request)}>Approve</Button><Button onClick={() => actions.ask('reject', request)}>Reject</Button></>}
    {items.length > 0 && <Dropdown trigger={['click']} menu={{ items }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${request.process_name ?? 'request'}, ${request.record_label ?? ''}`} /></Dropdown>}
  </span>;
}

/** Who was asked, step by step, and what each person said. */
export function RequestSteps({ request }: { request: ApprovalRequest }) {
  const { personName } = useMeta(); const waiting = waitingOn(request).map((id) => personName(id)).join(', ');
  return (
    <ul className="wf-events l-list l-grid l-g12">
      <li><b>Asked</b>{request.comment && <div>{request.comment}</div>}<small>{request.submitted_by_name}, {formatDateTime(request.submitted_at)}</small></li>
      {request.steps.map((step) => {
        const open = request.status === 'pending' && step.status === 'pending';
        return <li key={step.index}><b>{step.label}</b>{' '}{open ? <Status tone="info">Waiting</Status> : step.status === 'approved' ? <Status tone="good">Approved</Status> : step.status === 'rejected' ? <Status tone="bad">Rejected</Status> : <span className="l-quiet l-plain">Not asked{request.status === 'pending' ? ' yet' : ''}</span>}
          {step.decisions.map((d, i) => <div key={i}>{d.comment && <div>{d.comment}</div>}<small>{step.approverIds.length > 1 || step.decisions.length > 1 ? `${d.decision.startsWith('approve') ? 'Approved' : 'Rejected'} by ` : ''}{d.byName}, {formatDateTime(d.at)}</small></div>)}
          {open && waiting && <small>{step.require === 'all' && step.approverIds.length > 1 ? 'Everybody has to approve: ' : ''}{waiting}</small>}
        </li>;
      })}
      {request.status === 'recalled' && <li><b>Taken back</b>{request.completed_at && <small>{formatDateTime(request.completed_at)}</small>}</li>}
    </ul>
  );
}
export const useFailed = () => { const { message } = App.useApp(); return (e: unknown) => void message.error(e instanceof Error ? e.message : 'This could not be saved. Try again.'); };
