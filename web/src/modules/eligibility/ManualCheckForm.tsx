// A check made by hand: what the payer's website, phone line, letter or file showed, with its evidence. The same panel records a correction.
import { App, Button, Drawer, Form, Input, InputNumber, Modal } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { FileField, type ProofFile } from '../planforms/ProofFields';
import { useEligibilityRefresh } from './data';
import { errorText } from './shared';
import type { Check, CheckResult, PayerOption } from './types';

/** Why there is no electronic check, and where what is missing is entered. */
export interface Refusal { text: string; setup?: { to: string; label: string; may: string } }
export const refusalOf = (error: ApiError): Refusal => ({ text: error.message, setup: error.details.setup as Refusal['setup'] });
interface Props { open: boolean; onClose: () => void; memberId: string; memberName?: string; coverageId?: string | null; payer?: PayerOption | null; serviceDate?: string | null; /** Why the payer cannot be asked electronically, as the server said it. */ why?: Refusal | null; /** The check this one corrects. */ corrects?: Check | null; onSaved: (result: CheckResult) => void }
const SOURCES = [{ value: 'portal', label: 'Payer’s website' }, { value: 'phone', label: 'Payer by phone' }, { value: 'state_line', label: 'State phone line' }, { value: 'letter', label: 'Letter from the plan' }, { value: 'plan_file', label: 'File from the plan' }, { value: 'other', label: 'Other' }];
const REQUIRED = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];

export function ManualCheckForm({ open, onClose, memberId, memberName, coverageId, payer, serviceDate, why, corrects, onSaved }: Props) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useEligibilityRefresh(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const result = Form.useWatch('result', form) as string | undefined; const portal = payer?.portalUrl && /^https?:\/\//.test(payer.portalUrl) ? payer.portalUrl : null;
  const submit = async ({ file, ...values }: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== null && v !== ''));
      const saved = await api<CheckResult>('/api/eligibility/manual', { json: { ...clean, ...(values.medicare ? { medicare: values.medicare === 'yes' } : {}), memberId, coverageId: coverageId ?? undefined, payerId: payer?.id ?? corrects?.payer_id ?? undefined, evidenceDocumentId: (file as ProofFile | undefined)?.id, correctsId: corrects?.id } });
      refresh(); message.success(corrects ? 'Correction recorded' : 'Check recorded'); onSaved(saved); onClose();
    } catch (error) { if (error instanceof ApiError && error.fields.length) form.setFields(error.fields.map((f) => ({ name: f.path, errors: [f.message] }))); setProblem(errorText(error, 'The check was not recorded.')); } finally { setBusy(false); }
  };
  const setup = why?.setup && can(why.setup.may) ? <Link to={why.setup.to} target="_blank"><Button size="small">{why.setup.label}</Button></Link> : undefined; const reason = why && !corrects ? { tone: 'warn' as const, title: 'No electronic check', why: why.text, action: setup } : null;
  if (!can('eligibility.evidence')) return <Modal open={open} title="Record a check made by hand" onCancel={onClose} footer={<Button onClick={onClose}>Close</Button>}><Notice of={[reason]} />Your role cannot record coverage by hand. Ask someone who checks eligibility to record what the payer showed.</Modal>;
  return (
    <Drawer title={corrects ? `Correct check ${corrects.number}` : 'Record a check made by hand'} open={open} onClose={onClose} size={640} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{corrects ? 'Record correction' : 'Record check'}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }, reason, !corrects && payer && { tone: 'info', title: `Look up ${memberName || 'the member'} with ${payer.name}`, why: payer.steps ? <>{payer.steps.lines.join(' ')} <small>{payer.steps.source}</small></> : portal ? undefined : 'The payer has no website on file.', action: portal ? <Button size="small" href={portal} target="_blank" rel="noreferrer noopener">Open website</Button> : undefined }]} />
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={{ serviceDate: corrects?.service_date?.slice(0, 10) ?? serviceDate ?? agencyToday(), checkedOn: agencyToday(), source: 'portal' }}>
        {corrects && <Form.Item name="correctionReason" label="What was wrong" rules={REQUIRED('What was wrong')}><Input maxLength={500} /></Form.Item>}
        <Form.Item name="result" label="Result" rules={[{ required: true, message: 'Result is required.' }]}><Choose options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'not_found', label: 'Member not found' }]} /></Form.Item>
        <div className="elig-two">
          <Form.Item name="serviceDate" label="Date asked about" rules={[{ required: true, message: 'Date asked about is required.' }]}><DateInput /></Form.Item><Form.Item name="checkedOn" label="Date checked" rules={[{ required: true, message: 'Date checked is required.' }]}><DateInput what="Date checked" max="today" /></Form.Item>
          <Form.Item required name="source" label="Source"><Choose options={SOURCES} /></Form.Item>
          {result === 'active' && <>
            <Form.Item name="planName" label="Plan"><Input maxLength={200} autoComplete="off" /></Form.Item><Form.Item name="coverageStart" label="Coverage start"><DateInput /></Form.Item><Form.Item name="coverageEnd" label="Coverage end"><DateInput /></Form.Item>
            <Form.Item name="managedCarePlan" label="Managed care plan"><Input maxLength={200} autoComplete="off" /></Form.Item><Form.Item name="primaryCareProvider" label="Primary care provider"><Input maxLength={200} autoComplete="off" /></Form.Item>
            <Form.Item name="aidCode" label="Medi-Cal aid code"><Input maxLength={4} autoComplete="off" /></Form.Item><Form.Item name="countyCode" label="County code"><Input maxLength={4} autoComplete="off" /></Form.Item>
            <Form.Item name="shareOfCost" label="Share of cost per month"><InputNumber className="ss-full" prefix="$" min={0} max={100000} precision={2} /></Form.Item><Form.Item name="medicare" label="Medicare"><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Form.Item>
            <Form.Item name="otherCoverage" label="Other health coverage" className="is-wide"><Input maxLength={500} autoComplete="off" placeholder="Several: put a semicolon between them" /></Form.Item>
          </>}
          {result === 'inactive' && <Form.Item name="coverageEnd" label="Coverage end"><DateInput /></Form.Item>}
        </div>
        <Form.Item name="evidenceNote" label="What you checked and the result" rules={[...REQUIRED('Source checked'), { min: 3, message: 'Write a few more words.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item>
        <Form.Item name="file" label="Screenshot or file"><FileField object="member" record={memberId} /></Form.Item><Form.Item name="evidenceReference" label="Confirmation number or link"><Input maxLength={500} autoComplete="off" /></Form.Item>
      </Form>
    </Drawer>
  );
}
