// Every question a plan form asks: finish it, what was sent, what the plan said, and what a reviewer or supervisor decides. One dialog is open at a time; each says what happens.
import { Part2Notice } from '../clinical/consents/Part2Notice';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Form, Input, Modal, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { agencyToday, count, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Facts } from '../../ui/Page';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { act } from '../cards/data';
import { errorText, fetchBytes } from '../documents/api';
import { acknowledgeForm, cancelForm, clearFormHold, correctForm, decideFormReview, finalizeForm, getStatement, requestFormReview, ROUTES, sendForm, type PlanFormView } from './api';
import { FileField, ProofFields, type ProofFile } from './ProofFields';

export type Ask = 'finalize' | 'send' | 'receipt' | 'answer' | 'correct' | 'cancel' | 'review' | 'return' | 'other_way' | 'request' | 'billing' | { hold: string } | { conflict: string };
const TIED: Record<string, string> = { SUD_PART2: 'substance use disorder treatment information', HOUSING: 'housing information' };
const FACT: Record<string, string> = { 'member.cin': 'Medi-Cal ID', 'member.dob': 'Date of birth' };
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }]; const pick = (label: string) => [{ required: true, message: `${label} is required.` }];
interface Props { v: PlanFormView; ask: Ask; unanswered: number; /** Shows the questions without an answer. */ see: () => void; onClose: () => void; onDone: (next: PlanFormView | null, words: string, go?: string) => void }

export function FormDialog({ v, ask, unanswered, see, onClose, onDone }: Props) {
  const { picklist } = useMeta(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [print, setPrint] = useState<string | null>(null); const statement = useQuery({ queryKey: ['plan-form-statement'], queryFn: getStatement, staleTime: Infinity, enabled: ask === 'finalize' });
  const signedHere = v.signing?.status === 'completed' && v.signing.current && v.signing.documentId ? v.signing : null; const upload = v.form.hasSignature || v.path === 'copy'; const plan = v.plan.name; const kind = typeof ask === 'string' ? ask : 'hold' in ask ? 'hold' : 'conflict';
  const TITLE: Record<string, [string, string]> = { finalize: ['Finalize form', 'Finalize'], send: ['Record submission', 'Record submission'], receipt: ['Record receipt', 'Record receipt'], answer: ['Record the plan’s answer', 'Record answer'], correct: ['Correct form', 'Start correction'], cancel: ['Cancel draft', 'Cancel draft'], review: ['Submit for review', 'Submit for review'], return: ['Return form', 'Return form'], other_way: ['Approve another submission method', 'Approve'], request: ['Record a request from the plan', 'Record request'], billing: ['Record billing readiness', 'Record billing readiness'], hold: ['Clear hold', 'Clear hold'], conflict: ['Decide which record is right', 'Save decision'] };
  const save = async (x: Record<string, unknown>) => {
    const s = (k: string) => (typeof x[k] === 'string' && (x[k] as string).trim() ? (x[k] as string).trim() : null); const file = (k: string) => (x[k] as ProofFile | undefined)?.id ?? null; const id = v.id; setBusy(true); setProblem(null);
    try {
      if (kind === 'finalize') onDone(await finalizeForm(id, { statement: x.statement === true, signedDocumentId: file('signed') ?? (upload ? signedHere?.documentId ?? null : null), signedHow: s('signedHow'), signerName: s('signerName'), signerCredential: s('signerCredential'), signedOn: s('signedOn'), acceptMissing: x.acceptMissing === true || (v.form.consent ? true : undefined), consent: v.form.consent ? { signedOn: s('signedOn')!, signers: (x.signers as string[]) ?? [], signerName: s('signerName') ?? '', signerRelationship: s('signerRelationship'), legalRepAuthority: x.legalRepAuthority === true, byHand: x.byHand as Record<string, string> } : undefined }), v.form.consent ? 'Form finalized and consent recorded' : 'Form finalized');
      else if (kind === 'send') onDone(await sendForm(id, { via: String(x.via), reference: s('reference'), sentAt: s('sentAt'), proofDocumentId: file('proof'), portalUser: s('portalUser'), categories: (x.categories as string[]) ?? [], part2Notice: x.part2 === true, editionReason: s('editionReason') }), 'Submission recorded');
      else if (kind === 'receipt') onDone(await acknowledgeForm(id, { reference: s('reference')!, at: s('at') }), 'Receipt recorded');
      else if (kind === 'answer') onDone(await act('record_plan_form_answer', { form_id: id, answer: x.answer, on: x.on, reference: s('reference'), rejection_reason: s('rejection_reason'), note: s('note') }), 'Answer recorded');
      else if (kind === 'correct') { const r = await correctForm(id, s('reason')!); onDone(null, 'Correction started', `/plan-forms/${r.id}`); }
      else if (kind === 'cancel') { await cancelForm(id, s('reason')!); onDone(null, 'Draft canceled', 'back'); }
      else if (kind === 'review') onDone(await requestFormReview(id, s('reviewerId'), s('unansweredReason')), 'Submitted for review');
      else if (kind === 'return') onDone(await decideFormReview(id, 'returned', s('comment')), 'Form returned');
      else if (kind === 'other_way') onDone(await act('approve_plan_form_other_way', { form_id: id, via: x.via, reason: s('reason') }), 'Approved');
      else if (kind === 'billing') onDone(await act('record_billing_readiness', { form_id: id, status: x.billing, note: s('note') }), 'Billing readiness recorded');
      else if (kind === 'request') { await act('record_plan_document_request', { document_id: file('request'), checklist: s('asked'), due_date: s('dueOn') ?? undefined }); onDone(null, 'Request recorded, task added'); }
      else if (typeof ask === 'object' && 'hold' in ask) onDone(await clearFormHold(ask.hold, s('how')!), 'Hold cleared');
      else if (typeof ask === 'object' && 'conflict' in ask) onDone(await act('resolve_plan_form_conflict', { form_id: id, fact: ask.conflict, keep: x.keep, basis: s('basis') }), 'Decision saved');
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  // The file that is read is the file that becomes final: its fingerprint shows it.
  const preview = async () => { try { const f = await fetchBytes(`/api/plan-forms/${v.id}/pdf`); setPrint([...new Uint8Array(await crypto.subtle.digest('SHA-256', f.data))].map((b) => b.toString(16).padStart(2, '0')).join('')); window.open(URL.createObjectURL(new Blob([f.data], { type: 'application/pdf' })), '_blank', 'noopener'); } catch (e) { setProblem(errorText(e)); } };
  const [title, ok] = TITLE[kind]!; const users = v.route?.users ?? [];
  return (
    <Modal open className={['review', 'return', 'cancel', 'hold', 'other_way'].includes(kind) ? 'ss-drop' : undefined} title={title} okText={ok} okButtonProps={{ danger: kind === 'cancel' }} cancelText={kind === 'cancel' ? 'Keep draft' : 'Cancel'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} width={kind === 'finalize' ? 640 : 480} destroyOnHidden>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <Form form={form} className="ss-gap-top" layout="vertical" preserve={false} onFinish={(x) => void save(x as Record<string, unknown>)} initialValues={{ via: v.exception?.via ?? v.route?.via ?? 'portal', sentAt: dayjs().toISOString(), at: dayjs().toISOString(), on: agencyToday(), portalUser: users.length === 1 ? users[0] : undefined, signedOn: signedHere?.signedOn ?? undefined, signerName: signedHere?.signers ?? undefined, signedHow: 'Signed on paper; scanned copy attached' }}>
        {kind === 'finalize' && <>
          <p>A final form cannot be changed. A correction makes version {v.version + 1}.</p>
          {/* What a person checks before the last step, in one place. */}
          <Facts items={[
            ['Missing items', v.todo.length ? count(v.todo.length, 'item') : 'None'], ...(v.suggestions.length ? [['Suggestions not used', String(v.suggestions.length)] as [string, string]] : []),
            ['Form edition', v.newer ? `A newer edition is on file (${v.newer.number})` : 'Current'],
            ['Holds', v.holds.length ? count(v.holds.length, 'hold') : 'None'],
            ...(v.form.hasSignature ? [['Electronic signature', v.esign ? 'Accepted by the plan' : 'Not confirmed by the plan'] as [string, string]] : []),
            ['How it is sent', v.route ? `${v.route.label}, ${v.route.reference ? `plan confirmation ${v.route.reference}` : 'not confirmed by the plan'}` : 'Not confirmed by the plan'],
          ]} />
          <p><Button type="link" onClick={() => void preview()}>Preview the form</Button>{print && <small>This is the exact file: {print.slice(0, 16)}</small>}</p>
          {upload && (signedHere ? <p>Signed electronically by {signedHere.signers}. That copy is used.</p> : <Form.Item name="signed" label={v.form.hasSignature ? 'Signed copy' : `${plan}’s form, completed`} rules={[{ required: true, message: `${v.form.hasSignature ? 'Signed copy' : 'Completed form'} is required.` }]}><FileField object="plan_form" record={v.id} /></Form.Item>)}
          {v.form.hasSignature && !signedHere && !v.form.consent && <><Form.Item name="signedHow" label="Signature method" rules={pick('Signature method')}><Select options={['Signed on paper; scanned copy attached', 'Signed electronically outside SupportSync; signed file attached'].map((value) => ({ value, label: value }))} /></Form.Item><Form.Item name="signerName" label="Signed by" rules={need('Signed by')}><Input maxLength={200} /></Form.Item><Form.Item name="signerCredential" label={v.form.kind === 'assessment' ? 'Credential' : 'Credential or relationship to member'} rules={need(v.form.kind === 'assessment' ? 'Credential' : 'Credential or relationship')}><Input maxLength={80} /></Form.Item><Form.Item name="signedOn" label="Date signed" rules={pick('Date signed')}><DateInput what="Date signed" max="today" /></Form.Item></>}
          {v.form.hasSignature && signedHere && v.form.kind === 'assessment' && <Form.Item name="signerCredential" label="Signer’s credential" rules={need('Credential')}><Input maxLength={80} /></Form.Item>}
          {upload && v.todo.length > 0 && !v.form.consent && <Form.Item name="acceptMissing" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error('Complete what is missing, or confirm that it was completed by hand.'))) }]}><Checkbox>{v.todo.length === 1 ? 'The missing item was' : `The ${v.todo.length} missing items were`} completed by hand on this copy</Checkbox></Form.Item>}
          {v.form.consent && <>
            <p>The member’s answers are taken from the boxes on this form and must match the signed copy.</p>
            <Form.Item name="signedOn" label="Date signed" rules={pick('Date signed')}><DateInput what="Date signed" max="today" /></Form.Item>
            <Form.Item name="signers" label="Signed by" rules={pick('Signed by')}><Checkbox.Group options={[{ value: 'member', label: 'The member' }, { value: 'representative', label: 'Parent, guardian, or legal representative' }]} /></Form.Item>
            <Form.Item name="signerName" label="Signer’s name" rules={need('Signer’s name')}><Input maxLength={200} /></Form.Item>
            <Form.Item noStyle shouldUpdate={(a, b) => a.signers !== b.signers}>{({ getFieldValue }) => ((getFieldValue('signers') as string[] | undefined)?.includes('representative') ? <><Form.Item name="signerRelationship" label="Relationship to member" rules={pick('Relationship to member')}><Select showSearch={searchBox((picklist('relationship')?.options ?? []).length)} options={(picklist('relationship')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item><Form.Item name="legalRepAuthority" valuePropName="checked"><Checkbox>Legal authority to sign is on file</Checkbox></Form.Item></> : null)}</Form.Item>
            {v.form.consent.tied.map((p) => <Form.Item key={p} name={['byHand', p]} label={`Marked manually: ${TIED[p] ?? p}`} rules={pick('This answer')}><Radio.Group options={[{ value: 'Yes', label: 'Yes' }, { value: 'No / Does not apply to me', label: 'No or does not apply' }]} /></Form.Item>)}
          </>}
          <Form.Item name="statement" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error('Confirm the statement.'))) }]}><Checkbox>{statement.data?.statement}</Checkbox></Form.Item>
        </>}
        {kind === 'send' && <>
          <p>SupportSync does not send this form. Record here how you sent it.</p>
          <Form.Item name="via" label="Sent by" rules={pick('Sent by')}><Select options={ROUTES} /></Form.Item>
          <Form.Item noStyle dependencies={['via']}>{({ getFieldValue }) => (getFieldValue('via') === 'portal' && users.length > 0 ? <Form.Item name="portalUser" label="Uploaded by" rules={pick('Uploaded by')}><Choose options={users.map((u) => ({ value: u, label: u }))} /></Form.Item> : null)}</Form.Item>
          <Form.Item name="sentAt" label="Date and time sent" rules={pick('Date and time sent')}><DateInput what="Date and time sent" showTime max="today" /></Form.Item>
          <ProofFields object="plan_form" record={v.id} />
          {v.member && <Form.Item name="categories" label="It also contains"><Checkbox.Group options={[{ value: 'mental_health', label: 'Mental health information' }, { value: 'sud_part2', label: 'Substance use treatment records (42 CFR Part 2)' }, { value: 'hiv', label: 'HIV test results' }]} /></Form.Item>}
          {v.member && <Form.Item noStyle dependencies={['categories']}>{({ getFieldValue }) => ((getFieldValue('categories') as string[] | undefined)?.includes('sud_part2') ? <Form.Item name="part2" valuePropName="value" rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Confirm that the notice page goes with the form.'))) }]}><Part2Notice memberId={v.member!.id} recipientName={plan} purpose="care_coordination" /></Form.Item> : null)}</Form.Item>}
          {v.newer && !v.newer.sameFile && <Form.Item name="editionReason" label="Reason for sending the earlier edition" rules={need('Reason')}><Input.TextArea rows={2} maxLength={500} /></Form.Item>}
        </>}
        {kind === 'receipt' && <><Form.Item name="reference" label="Confirmation number, or who confirmed it" rules={need('Confirmation')}><Input maxLength={200} /></Form.Item><Form.Item name="at" label="Received" rules={pick('Date')}><DateInput what="Received" showTime max="today" /></Form.Item></>}
        {kind === 'billing' && <><Form.Item name="billing" label="Billing readiness" rules={pick('Billing readiness')}><Choose options={[{ value: 'ready', label: 'Ready' }, { value: 'not_ready', label: 'Not ready' }]} /></Form.Item><Form.Item noStyle dependencies={['billing']}>{({ getFieldValue }) => <Form.Item name="note" label={getFieldValue('billing') === 'not_ready' ? 'What is missing' : 'Comments'} rules={getFieldValue('billing') === 'not_ready' ? [{ required: true, whitespace: true, message: 'Missing information is required.' }] : []}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>}</Form.Item></>}
        {kind === 'answer' && <><Form.Item name="answer" label={`${plan}’s answer`} rules={pick('Answer')}><Choose options={[{ value: 'accepted', label: 'Accepted' }, { value: 'rejected', label: 'Rejected' }]} /></Form.Item><Form.Item noStyle dependencies={['answer']}>{({ getFieldValue }) => <>{getFieldValue('answer') === 'rejected' && <Form.Item name="rejection_reason" label="Rejection reason" rules={[{ required: true, message: 'Rejection reason is required.' }]}><Select options={picklist('plan_form_rejection')?.options.filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })) ?? []} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}<Form.Item name="note" label={getFieldValue('answer') === 'rejected' ? 'The plan’s reason' : 'Comments'} rules={getFieldValue('answer') === 'rejected' ? need('The plan’s reason') : []}><Input.TextArea rows={3} maxLength={2000} /></Form.Item></>}</Form.Item><Form.Item name="reference" label="Reference"><Input maxLength={200} /></Form.Item><Form.Item name="on" label="Date of the answer" rules={pick('Date')}><DateInput what="Date of the answer" max="today" /></Form.Item></>}
        {kind === 'review' && <>{unanswered > 0 && <><p>{unanswered === 1 ? '1 question has no answer.' : `${unanswered} questions have no answer.`} <Button className="pf-see" type="link" onClick={see}>See {unanswered === 1 ? 'it' : 'them'}</Button></p><Form.Item name="unansweredReason" label="Why they are unanswered" rules={need('A reason')}><Input.TextArea rows={3} maxLength={1000} placeholder="For example: the member did not want to answer" /></Form.Item></>}<Form.Item name="reviewerId" label="Reviewer" extra="If left blank, your supervisor will review it."><UserInput reviewers={{ episode: v.episode?.id }} /></Form.Item></>}
        {kind === 'return' && <Form.Item name="comment" label="What needs to change" rules={need('What needs to change')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>}
        {kind === 'correct' && <><p>Version {v.version} stays as it is. Version {v.version + 1} starts with the same answers.</p><Form.Item name="reason" label="What is corrected and why" rules={need('Reason')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item></>}
        {kind === 'cancel' && <Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>}
        {kind === 'other_way' && <><Form.Item name="via" label="Way" rules={pick('Way')}><Select options={ROUTES.filter((r) => r.value !== v.route?.via)} /></Form.Item><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea rows={2} maxLength={500} /></Form.Item></>}
        {kind === 'request' && <><Form.Item name="request" label="The plan’s request" rules={pick('The plan’s request')}><FileField object="plan_form" record={v.id} /></Form.Item><Form.Item name="asked" label="Required documents, one per line" rules={need('Documents')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item><Form.Item name="dueOn" label="Due date"><DateInput /></Form.Item></>}
        {kind === 'hold' && typeof ask === 'object' && 'hold' in ask && <><p>{v.holds.find((h) => h.id === ask.hold)?.reason}</p><Form.Item name="how" label="Resolution" rules={need('Resolution')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item></>}
        {kind === 'conflict' && typeof ask === 'object' && 'conflict' in ask && <><p>{v.todo.find((t) => t.fact === ask.conflict)?.message}</p><Form.Item name="keep" label={`Right ${FACT[ask.conflict]?.toLowerCase() ?? 'value'}`} rules={pick('Your decision')}><Choose options={[{ value: 'member', label: 'Member record' }, { value: 'referral', label: 'Referral', disabled: ask.conflict === 'member.cin' }]} /></Form.Item><Form.Item name="basis" label="Verification method" rules={need('Verification method')}><Input maxLength={500} placeholder="ID card seen" /></Form.Item></>}
      </Form>
      {kind === 'send' && v.exception && <p>Another way approved by {v.exception.by_name} on {formatDate(v.exception.at)}.</p>}
    </Modal>
  );
}
