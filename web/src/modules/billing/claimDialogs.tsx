// The dialogs of one claim: what staff sent themselves and what the payer answered, how the claim goes, its attachments, and its own details.
// A claim entered on a payer's website or mailed is followed as closely as an electronic one, with proof at each step.
import { App, Form, Input, Select } from 'antd';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useSaveRecord } from '../../lib/records';
import { DateInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { act } from '../cards/data';
import { FileField, ProofFields, type ProofFile } from '../planforms/ProofFields';
import { WAY_LABEL } from './claimShared';
import { billingPatch, billingPost, useBillingRefresh } from './data';
import { FormDialog, ReasonField, required } from './shared';
import type { Claim, ClaimAttachment, ClaimDetail } from './types';

type P = { claim: Claim; onClose: () => void };
const useDone = () => { const { message } = App.useApp(); const refresh = useBillingRefresh(); return (words: string) => { message.success(words); refresh(); }; };

export function RecordSubmissionDialog({ claim, way, onClose }: P & { way: string }) {
  const done = useDone(); const invoice = claim.form === 'invoice'; const first = invoice ? 'invoice' : way === 'paper' ? 'paper' : way === 'edi_837p' ? 'edi_837p' : 'portal';
  return (
    <FormDialog<{ route: string; sentAt: string; payerClaimNumber?: string; reference?: string; proof?: ProofFile }> title="Record submission" ok="Record submission" initial={{ route: first, sentAt: new Date().toISOString() }} onClose={onClose}
      onSave={async (v) => { await billingPost(`/claims/${claim.id}/record-submission`, { route: v.route, sentAt: new Date(v.sentAt).toISOString(), payerClaimNumber: v.payerClaimNumber?.trim() || null, confirmation: v.reference?.trim() || null, proofDocumentId: v.proof?.id ?? null }); done('Submission recorded'); }}>
      {invoice ? <Form.Item name="route" hidden><Input /></Form.Item> : <Form.Item name="route" label="Submission method" required><Choose options={[{ value: 'portal', label: 'Payer’s website' }, { value: 'paper', label: claim.form === '837i' ? 'Paper UB-04' : 'Paper CMS-1500' }, { value: 'edi_837p', label: 'Electronic, sent outside SupportSync' }]} /></Form.Item>}
      <Form.Item name="sentAt" label="Sent" rules={[{ required: true, message: 'Enter when it was sent.' }]}><DateInput what="Date submitted" max="today" showTime /></Form.Item>
      <Form.Item name="payerClaimNumber" label="Payer claim number"><Input maxLength={50} className="bl-mono" /></Form.Item>
      <ProofFields object="claim" record={claim.id} max={120} also="payerClaimNumber" />
    </FormDialog>
  );
}

/** The payer's answer to a claim that staff sent themselves. */
export function PayerAnswerDialog({ claim, onClose }: P) {
  const done = useDone();
  return (
    <FormDialog<{ answer?: 'accepted' | 'returned'; on: string; payer_claim_number?: string; reason?: string; proof?: ProofFile }> title="Record payer’s answer" ok="Record answer" initial={{ on: agencyToday(), payer_claim_number: claim.payer_claim_number ?? undefined }} onClose={onClose}
      onSave={async (v) => { const back = v.answer === 'returned'; await act('record_payer_answer', { claim_id: claim.id, answer: v.answer, on: v.on, payer_claim_number: v.payer_claim_number?.trim() || null, reason: back ? v.reason?.trim() : null, proof_document_id: v.proof?.id ?? null }); done(back ? 'Claim rejected, follow-up opened' : 'Answer recorded'); }}>
      {(form) => <>
        <Form.Item name="answer" label="What the payer did" rules={[{ required: true, message: 'Choose what the payer did.' }]}><Choose options={[{ value: 'accepted', label: 'Accepted', note: 'The payer has the claim and is processing it.' }, { value: 'returned', label: 'Rejected', note: 'The payer sent it back without processing it.' }]} /></Form.Item>
        <Form.Item name="on" label="Date of the answer" rules={[{ required: true, message: 'Enter the date of the answer.' }]}><DateInput what="Date of the answer" max="today" /></Form.Item>
        <Form.Item noStyle dependencies={['answer']}>{() => (form.getFieldValue('answer') === 'returned' ? <ReasonField label="Reason from the payer" /> : <Form.Item name="payer_claim_number" label="Payer claim number" rules={claim.payer_claim_number ? undefined : [required('Payer claim number')]}><Input maxLength={50} className="bl-mono" /></Form.Item>)}</Form.Item>
        <Form.Item name="proof" label="Letter or picture of the website"><FileField object="claim" record={claim.id} /></Form.Item>
      </>}
    </FormDialog>
  );
}

export function ChooseWayDialog({ claim, way, onClose }: P & { way: ClaimDetail['way'] }) {
  const done = useDone(); const { message } = App.useApp();
  return (
    <FormDialog<{ way: string; reason: string }> title="Choose how to send the claim" ok="Save" initial={{ way: claim.send_by ? way.way : 'usual' }} about={claim.status === 'approved' ? 'The claim is checked again. If it fails the new method’s checks, it returns to draft.' : undefined} onClose={onClose}
      onSave={async (v) => { const r = await act<{ passed: boolean }>('set_claim_way', { claim_id: claim.id, way: v.way, reason: v.reason.trim() }); if (!r.passed && claim.status === 'approved') message.warning('The claim is a draft again: it does not pass the checks for this way.'); done('Way of sending saved'); }}>
      <Form.Item name="way" label="Submission method" required><Choose options={[{ value: 'usual', label: 'Payer’s default method', note: 'Like the payer’s other claims.' }, { value: 'edi_837p', label: WAY_LABEL.edi_837p!, note: 'In a batch with others.' }, { value: 'portal', label: WAY_LABEL.portal!, note: 'Staff enter it and record the payer’s number.' }, { value: 'paper', label: WAY_LABEL.paper!, note: 'Printed and mailed by staff.' }]} /></Form.Item>
      <ReasonField />
    </FormDialog>
  );
}

const DELAY: Array<[string, string]> = [['1', 'Proof of eligibility unknown or unavailable'], ['3', 'Authorization delays'], ['4', 'Delay in certifying provider'], ['7', 'Third-party processing delay'], ['8', 'Delay in eligibility determination'], ['9', 'Original claim rejected or denied for a reason unrelated to the billing limitation rules'], ['10', 'Administration delay in the prior approval process'], ['11', 'Other'], ['15', 'Natural disaster']];
export const delayWords = (code: string | null) => (code ? DELAY.find(([v]) => v === code)?.[1] ?? code : null);
export function EditClaimDialog({ claim, focus, onClose }: P & { focus?: string }) {
  const { picklist } = useMeta(); const save = useSaveRecord('claim'); const done = useDone(); const canSwitch = claim.form !== 'invoice' && claim.frequency !== '7';
  return (
    <FormDialog<{ form: '837p' | '837i'; delay_reason?: string | null; notes?: string | null }> focus={focus} title="Edit claim" ok="Save claim" initial={{ form: (claim.form ?? '837p') as '837p' | '837i', delay_reason: claim.delay_reason, notes: claim.notes }} onClose={onClose}
      onSave={async (v) => { await save.mutateAsync({ id: claim.id, values: { delay_reason: v.delay_reason || null, notes: v.notes?.trim() || null } }); if (canSwitch && v.form !== claim.form) await billingPatch(`/claims/${claim.id}/facility`, { form: v.form }); done('Claim saved'); }}>
      {canSwitch && <Form.Item name="form" label="Billing type" required><Choose options={(picklist('claim_form')?.options ?? []).filter((o) => o.value !== 'invoice').map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
      <Form.Item name="delay_reason" label="Reason for late filing"><Select allowClear showSearch={searchBox(DELAY.length)} placeholder="Not late" options={DELAY.map(([value, label]) => ({ value, label }))} /></Form.Item>
      <Form.Item noStyle dependencies={['form']}>{({ getFieldValue }) => <Form.Item name="notes" label="Notes" extra={getFieldValue('form') === '837i' ? 'Printed in field 80 of the UB-04' : undefined}><Input.TextArea autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item>}</Form.Item>
    </FormDialog>
  );
}

/** What the payer said by phone or on its website about a claim in process. Kept in the claim's history. */
export function StatusCheckDialog({ claim, onClose }: P) {
  const done = useDone(); const words = { website: 'payer website', phone: 'phone', clearinghouse: 'clearinghouse' } as Record<string, string>;
  return (
    <FormDialog<{ source: string; status: string; detail?: string }> title="Record a status check" ok="Record status" initial={{ source: 'website' }} onClose={onClose}
      onSave={async (v) => { await api(`/api/o/claim/${claim.id}/activity`, { json: { type: v.source === 'phone' ? 'call' : 'note', subject: `Status check (${words[v.source]}): ${v.status}`, body: v.detail?.trim() || null } }); done('Status recorded'); }}>
      <Form.Item name="source" label="Where you checked" required><Choose options={[{ value: 'website', label: 'Payer’s website' }, { value: 'phone', label: 'Phone' }, { value: 'clearinghouse', label: 'Clearinghouse' }]} /></Form.Item>
      <Form.Item name="status" label="What the payer said" rules={[required('Response')]}><Select placeholder="Select" options={['Received, in process', 'Pending more information', 'Paid', 'Denied', 'Not on file', 'Other'].map((s) => ({ value: s, label: s }))} /></Form.Item>
      <Form.Item name="detail" label="Notes"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
    </FormDialog>
  );
}

// ----- Attachments -----
export const ATTACHMENT_KIND: Record<string, string> = { '03': 'Report justifying treatment', '04': 'Drugs administered', '05': 'Treatment diagnosis', '06': 'Initial assessment', '08': 'Plan of treatment', '09': 'Progress report', '11': 'Chemical analysis', AS: 'Admission summary', B4: 'Referral form', CT: 'Certification', DG: 'Diagnostic report', DS: 'Discharge summary', EB: 'Explanation of benefits', M1: 'Medical record attachment', OZ: 'Support data for claim', PN: 'Physical therapy notes', RB: 'Radiology films', RR: 'Radiology reports' };
export const ATTACHMENT_WAY: Record<string, string> = { BM: 'By mail', FX: 'By fax', EM: 'By email', EL: 'On the payer’s website', AA: 'Available on request' };
const options = (list: Record<string, string>) => Object.entries(list).map(([value, label]) => ({ value, label }));
export function AttachDialog({ claim, onClose }: P) {
  const done = useDone(); const kinds = options(ATTACHMENT_KIND);
  return (
    <FormDialog<{ file: ProofFile; kind: string; way: string }> title="Add attachment" ok="Add attachment" onClose={onClose} onSave={async (v) => { await act('attach_to_claim', { claim_id: claim.id, document_id: v.file.id, kind: v.kind, way: v.way }); done('Attachment added'); }}>
      <Form.Item name="file" label="File" rules={[{ required: true, message: 'Select a file.' }]}><FileField object="claim" record={claim.id} /></Form.Item>
      <Form.Item name="kind" label="What it is" rules={[{ required: true, message: 'Choose what the file is.' }]}><Select placeholder="Select" showSearch={searchBox(kinds.length)} options={kinds} /></Form.Item>
      <Form.Item name="way" label="Submission method" rules={[{ required: true, message: 'Submission method is required.' }]}><Select placeholder="Select" options={options(ATTACHMENT_WAY)} /></Form.Item>
    </FormDialog>
  );
}
export function AttachmentSentDialog({ claim, attachment, onClose }: P & { attachment: ClaimAttachment }) {
  const done = useDone();
  return (
    <FormDialog<{ on: string; reference?: string; proof?: ProofFile }> title="Record attachment sent" ok="Record as sent" about={attachment.name} initial={{ on: agencyToday() }} onClose={onClose}
      onSave={async (v) => { await act('record_attachment_sent', { attachment_id: attachment.id, on: v.on, reference: v.reference?.trim() || null, proof_document_id: v.proof?.id ?? null }); done(`Recorded as sent on ${formatDate(v.on)}`); }}>
      <Form.Item name="on" label="Sent on" rules={[{ required: true, message: 'Enter the date.' }]}><DateInput what="Sent on" max="today" /></Form.Item>
      <ProofFields object="claim" record={claim.id} />
    </FormDialog>
  );
}
