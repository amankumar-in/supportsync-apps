// What the plan is asked and what it answers about one referral, in both directions: its authorization decision, status inquiries and notices.
// Precedent: the case timeline of Unite Us. What is late is the plan's step, with its source; it is never shown as a deadline of the agency.
import { Button, Form, Input } from 'antd';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Fold, Folds, MoreActions, Section, Status, type Tone } from '../../../ui/Page';
import { FormDialog, required } from '../../billing/shared';
import { act } from '../../cards/data';
import { FileField, ProofLink, type ProofFile } from '../../planforms/ProofFields';
import { useRefreshClinical } from '../api';
import { usePickLabel } from '../shared';
import type { PlanDuty, PlanLine } from './data';
import '../../../styles/referrals.css';

const METHODS = [{ value: 'phone', label: 'Phone' }, { value: 'secure_email', label: 'Secure email' }, { value: 'plan_portal', label: 'Plan portal' }, { value: 'fax', label: 'Fax' }, { value: 'mail', label: 'Mail' }, { value: 'in_person', label: 'In person' }];
const methodOf = (v: string | null) => METHODS.find((m) => m.value === v)?.label ?? '';
export type PlanAsk = 'answer' | 'inquiry' | 'notice' | { inquiry: PlanLine };
const DUTY: Record<PlanDuty['state'], [Tone, string]> = { done: ['good', 'Received'], waiting: ['none', 'Expected'], overdue: ['warn', 'Overdue at the plan'], later: ['none', 'After closing'] };

export function PlanSteps({ duties, lines, confirmed, notice, onAsk, title = 'Health plan’s decision' }: { duties: PlanDuty[]; lines: PlanLine[]; confirmed: boolean; notice?: { how: string | null; confirmed: boolean } | null; onAsk?: (ask: PlanAsk) => void; title?: string }) {
  const label = usePickLabel(); const source = duties[0]?.source;
  return (
    <Section title={title} extra={onAsk && <span className="bl-row"><MoreActions label="Record contact with the plan" items={[{ key: 'i', label: 'Record inquiry', onClick: () => onAsk('inquiry') }, { key: 'n', label: 'Record notice', onClick: () => onAsk('notice') }]}><Button data-saves onClick={() => onAsk('answer')}>Record plan’s decision</Button></MoreActions></span>}>
      {duties.length > 0 && <ul className="cr-lines">{duties.map((d) => <li key={d.key}><div><b>{d.label}</b><small>{d.note}</small></div><span className="cr-when">{d.due && d.state !== 'done' && <b>{`Due from the plan ${formatDate(d.due)}${d.due === agencyToday() ? ', today' : ''}`}</b>}</span>{d.state === 'waiting' && d.due ? d.due === agencyToday() && <Status tone="warn">Due today</Status> : <Status tone={DUTY[d.state][0]}>{DUTY[d.state][1]}</Status>}</li>)}</ul>}
      {lines.length > 0 && <ul className="cr-lines">{lines.map((l) => (
        <li key={l.id}>
          <div><b>{l.kind === 'authorization' ? label('plan_auth_status', l.status) : l.kind === 'inquiry' ? 'Status inquiry' : l.notice_kind === 'closure' ? 'Closure notice' : l.notice_kind === 'member_decision' ? 'Member told of the decision' : 'Authorization notice'}</b>
            <small>{[l.closure_reason && label('referral_loop_closure', l.closure_reason), l.source, methodOf(l.method), l.note, l.kind === 'authorization' && l.received_on && l.received_on !== l.on_date && `received ${formatDate(l.received_on)}`, l.kind === 'authorization' && `recorded by ${l.by_name}`].filter(Boolean).join(', ')}</small>
            {l.answer && <small>Answer {formatDate(l.answered_on)}: {l.answer}</small>}</div>
          <span className="cr-when">{formatDate(l.on_date)}</span>
          {l.document_id && <ProofLink id={l.document_id} label="File" />}{l.kind === 'inquiry' && !l.answered_on && onAsk && <Button data-saves size="small" onClick={() => onAsk({ inquiry: l })}>Record answer</Button>}
        </li>
      ))}</ul>}
      {source && <Folds><Fold title="About this rule" summary="Source"><p className="cr-source">Source: {source}. {confirmed ? 'Business days follow the plan’s own holiday list.' : 'Business days follow the agency’s calendar. The plan’s holidays are not confirmed.'}{notice && !notice.confirmed && ' How the plan sends closure notices is not confirmed.'}{notice?.confirmed && notice.how && ` Closure notices come by ${notice.how}.`}</p></Fold></Folds>}
    </Section>
  );
}

export function PlanDialog({ ask, object, id, onClose, onSaved }: { ask: PlanAsk; object: 'referral' | 'referral_out'; id: string; onClose: () => void; onSaved?: () => void }) {
  const refresh = useRefreshClinical(); const { picklist } = useMeta(); const today = agencyToday(); const save = async (name: string, input: object) => { await act(name, { object, referral_id: id, ...input }); refresh(); onSaved?.(); };
  const file = <Form.Item name="file" label="Letter or notice"><FileField object={object} record={id} /></Form.Item>;
  if (typeof ask === 'object') return (
    <FormDialog<{ answer: string; on: string }> title="Record answer" ok="Save answer" about={`Asked ${formatDate(ask.inquiry.on_date)} by ${ask.inquiry.source ?? ask.inquiry.by_name}.`} initial={{ on: today }} onClose={onClose} onSave={async (v) => { await act('record_plan_inquiry_answer', { inquiry_id: ask.inquiry.id, ...v }); refresh(); onSaved?.(); }}>
      <Form.Item name="answer" label="Answer" rules={[required('Answer')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item><Form.Item name="on" label="Date of the answer" rules={[required('Date of the answer')]}><DateInput what="Date of the answer" max="today" /></Form.Item>
    </FormDialog>
  );
  if (ask === 'inquiry') return (
    <FormDialog<Record<string, string>> title="Record inquiry" ok="Save inquiry" initial={{ on: today }} onClose={onClose} onSave={(v) => save('record_plan_inquiry', { ...v, note: v.note?.trim() || null })}>
      <Form.Item name="on" label="Date asked" rules={[required('Date asked')]}><DateInput what="Date asked" max="today" /></Form.Item><Form.Item name="method" label="Method" rules={[required('Method')]}><Choose options={METHODS} /></Form.Item><Form.Item name="asked_by" label="Requested by (if not you)"><Input maxLength={200} /></Form.Item><Form.Item name="note" label="Comments"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
    </FormDialog>
  );
  if (ask === 'notice') return (
    <FormDialog<Record<string, unknown>> title="Record notice" ok="Save notice" initial={{ on: today }} onClose={onClose} onSave={({ file: f, ...v }) => save('record_plan_notice', { ...v, document_id: (f as ProofFile | undefined)?.id ?? null })}>
      <Form.Item name="notice" label="Notice about" rules={[required('Notice')]}><Choose options={[{ value: 'authorization', label: 'Authorization decision' }, { value: 'member_decision', label: 'Decision told to the member' }, { value: 'closure', label: 'Closure' }]} /></Form.Item>
      <Form.Item noStyle dependencies={['notice']}>{(f) => (f.getFieldValue('notice') === 'closure' ? <Form.Item name="closure_reason" label="Reason the plan gave"><Choose options={(picklist('referral_loop_closure')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item> : null)}</Form.Item>
      <Form.Item name="on" label="Date received" rules={[required('Date received')]}><DateInput what="Date received" max="today" /></Form.Item><Form.Item name="method" label="Method" rules={[required('Method')]}><Choose options={METHODS} /></Form.Item>{file}<Form.Item name="note" label="Comments"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
    </FormDialog>
  );
  return (
    <FormDialog<Record<string, unknown>> title="Record decision" ok="Save decision" initial={{ received_on: today }} onClose={onClose} onSave={({ file: f, ...v }) => save('record_plan_authorization_status', { ...v, document_id: (f as ProofFile | undefined)?.id ?? null })}>
      <Form.Item name="status" label="Authorization status" rules={[required('Authorization status')]}><Choose options={(picklist('plan_auth_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label, ...(o.value === 'denied' ? { note: 'Closes the referral with the reason Authorization Denied.' } : { note: '' }) }))} /></Form.Item>
      <Form.Item noStyle dependencies={['status']}>{(f) => { const s = f.getFieldValue('status') as string; return <>{['approved', 'denied'].includes(s) && <Form.Item name="decision_on" label="Decision date" rules={[required('Decision date')]}><DateInput what="Decision date" max="today" /></Form.Item>}{s === 'denied' && <Form.Item name="denial_reason" label="Reason the plan gave"><Input maxLength={500} /></Form.Item>}</>; }}</Form.Item>
      <Form.Item name="received_on" label="Date received" rules={[required('Date received')]}><DateInput what="Date received" max="today" /></Form.Item><Form.Item name="source" label="Source" rules={[required('Source')]}><Input maxLength={200} placeholder="Letter, portal, or name of the person at the plan" /></Form.Item>{file}
    </FormDialog>
  );
}
