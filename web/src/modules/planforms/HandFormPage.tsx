// A plan's form worked by hand. On the left what comes next and what happened, each step with its date, person, file and reference; on
// the right the blank it was made on, the plan's times and the earlier versions. SupportSync records the steps; it sends nothing, and the
// page says so where the sending is recorded. Precedents: CoverMyMeds (the state of one request and the next action), Stripe's event timeline.
import { OwnHead } from '../../platform/RecordOffers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Radio, Select, Skeleton, Timeline } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Lead, MoreActions, Nothing, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText, fetchBytes, saveBytes } from '../documents/api';
import { ROUTES } from './api';
import { FileField, ProofFields } from './ProofFields';
import { handStatus, type HandFile, type HandForm, type HandStep } from './hand';

type Ask = HandStep | 'silent' | 'review' | 'correct' | 'cancel' | 'task';
const TITLE: Record<Ask, [string, string]> = { silent: ['Close without an answer', 'Close form'], attached: ['', ''], filled: ['Add the filled form', 'Save'], signed: ['Record the signature', 'Save'], sent: ['Record how it was sent', 'Record as sent'], receipt: ['Record the plan’s receipt', 'Save'], accepted: ['Record the plan’s answer', 'Save'], rejected: ['Record the plan’s answer', 'Save'], review: ['Send for review', 'Send for review'], correct: ['Correct this form', 'Start the correction'], cancel: ['Cancel this form', 'Cancel form'], task: ['Add task', 'Add task'] };
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
const open = async (id: string) => { const f = await fetchBytes(`/api/documents/${id}/content`); saveBytes(f.data, f.type, f.name); };

export function HandFormPage({ id }: { id: string }) {
  const client = useQueryClient(); const navigate = useNavigate(); const { message } = App.useApp(); const { option, picklist } = useMeta(); const key = ['plan-form', id]; const q = useQuery({ queryKey: key, queryFn: () => act<HandForm>('get_plan_form_by_hand', { form_id: id }) });
  const [ask, setAsk] = useState<Ask | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm(); const v = q.data;
  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>; if (!v) return <Page><Nothing title="The form did not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Page>;
  const start = (a: Ask) => { form.resetFields(); setProblem(null); setAsk(a); }; const last = v.steps.at(-1); const waitsForReview = v.kind === 'assessment' && last?.step === 'filled' && v.review?.status !== 'approved'; const status = handStatus({ status: v.status, answer: v.answer?.value });
  const blank = async () => { try { const f = await fetchBytes(`/api/plan-forms/own-blanks/${v.blank.id}/file`); saveBytes(f.data, f.type, f.name); } catch (e) { void message.error(errorText(e)); } };
  const save = async (x: Record<string, unknown>) => {
    setBusy(true); setProblem(null); const file = (n: string) => (x[n] as HandFile | undefined)?.id ?? null;
    try {
      if (ask === 'correct') { const r = await act<{ id: string }>('correct_plan_form_by_hand', { form_id: id, reason: x.reason }); setAsk(null); navigate(`/plan-forms/${r.id}`); return; }
      if (ask === 'cancel') { await act('cancel_plan_form_by_hand', { form_id: id, reason: x.reason }); await q.refetch(); }
      else if (ask === 'silent') client.setQueryData(key, await act('close_plan_form_without_answer', { form_id: id, note: x.note }));
      else if (ask === 'review') client.setQueryData(key, await act('request_plan_form_review_by_hand', { form_id: id, reviewer_id: x.reviewer_id ?? null }));
      else if (ask === 'task') client.setQueryData(key, await act('add_plan_form_task', { form_id: id, subject: x.subject, due_on: x.due_on ?? null, assignee_id: x.assignee_id ?? null }));
      else client.setQueryData(key, await act('record_plan_form_step', { form_id: id, step: x.answer ?? ask, on: x.on, document_id: file('document'), proof_document_id: file('proof'), signer_name: x.signer_name ?? null, signed_how: x.signed_how ?? null, via: x.via ?? null, reference: x.reference ?? null, rejection_reason: x.rejection_reason ?? null, note: x.note ?? null, due_on: x.due_on ?? null }));
      setAsk(null); void message.success('Saved');
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const lead = (() => {
    const go = (a: Ask, words: string) => (v.can_edit ? <Button type="primary" onClick={() => start(a)}>{words}</Button> : null);
    if (v.answer?.value === 'accepted') return <Lead icon="ok" tone="good" title={`${v.payer.name} accepted this form on ${formatDate(v.answer.on)}`}>{v.answer.reference}</Lead>;
    if (v.status === 'rejected') { const newer = v.versions.find((x) => x.version > v.version && x.status !== 'cancelled'); return <Lead icon="error" tone="bad" title={`${v.payer.name} rejected this form on ${formatDate(v.answer!.on)}`} actions={newer ? <Link to={`/plan-forms/${newer.id}`}><Button>Open version {newer.version}</Button></Link> : go('correct', 'Correct and send again')}>{v.answer!.note}</Lead>; }
    if (v.answer?.value === 'no_answer') return <Lead icon="error" title={`${v.payer.name} did not answer. Closed ${formatDate(v.answer.on)}`} actions={go('correct', 'Send again')}>{v.answer.note}</Lead>;
    if (v.status === 'cancelled' || v.status === 'superseded') return null;
    if (waitsForReview) return v.review?.status === 'pending' ? <Lead icon="clock" title="Waiting for review">Asked by {v.review.asked_by}</Lead> : <Lead icon="next" tone="here" title="Send it to a second person for review" actions={go('review', 'Send for review')}>{v.review?.status === 'returned' ? `Returned: ${v.review.comment ?? ''}` : null}</Lead>;
    if (last?.step === 'attached') return <Lead icon="next" tone="here" title="Fill in the plan’s blank form" actions={<><Button icon={<Icon name="download" />} onClick={() => void blank()}>Download blank form</Button>{go('filled', 'Add filled form')}</>}>Print it or fill it in on your computer, and then add it here.</Lead>;
    if (last?.step === 'filled') return <Lead icon="signature" tone="here" title="Get signature" actions={go('signed', 'Add signed form')} />;
    if (last?.step === 'signed') return <Lead icon="send" tone="here" title={`Send it to ${v.payer.name} yourself`} actions={<>{v.payer.portal && <Button href={v.payer.portal} target="_blank" rel="noreferrer">Open provider portal</Button>}{go('sent', 'Record as sent')}</>}>SupportSync does not send this form.</Lead>;
    if (last?.step === 'sent') return <Lead icon={v.due.receipt_late ? 'late' : 'clock'} tone={v.due.receipt_late ? 'bad' : undefined} title={v.due.receipt_late ? `The plan’s receipt was due ${formatDate(v.due.receipt)}` : 'Waiting for the plan’s receipt'} actions={<>{v.can_edit && <Button data-saves onClick={() => start('accepted')}>Record answer</Button>}{go('receipt', 'Record receipt')}</>}>{!v.due.receipt_late && (v.due.receipt ? `Due ${formatDate(v.due.receipt)}` : 'No due date')}</Lead>;
    return <Lead icon={v.due.answer_late ? 'late' : 'clock'} tone={v.due.answer_late ? 'bad' : undefined} title={v.due.answer_late ? `The plan’s answer was due ${formatDate(v.due.answer)}` : 'Waiting for the plan’s answer'} actions={go('accepted', 'Record answer')}>{!v.due.answer_late && (v.due.answer ? `Due ${formatDate(v.due.answer)}` : 'No due date')}</Lead>;
  })();
  const times = (days: number | null) => (days ? `${days} days${v.due.confirmed ? '' : ' (Not confirmed)'}` : 'Not set'); const items = [...(v.can_edit && v.status !== 'cancelled' ? [{ key: 'task', label: 'Add task', onClick: () => start('task') }] : []), ...(v.can_edit && ['finalized', 'sent', 'acknowledged'].includes(v.status) ? [{ key: 'correct', label: 'Correct this form', onClick: () => start('correct') }] : []), ...(v.can_edit && ['sent', 'acknowledged'].includes(v.status) && !v.answer ? [{ key: 'silent', label: 'Close without an answer', onClick: () => start('silent') }] : []), ...(v.can_edit && v.status === 'draft' ? [{ key: 'cancel', label: 'Cancel form', danger: true, onClick: () => start('cancel') }] : [])];
  return (
    <Page>
      <OwnHead of="plan_form" id={id} tab={`Plan form ${v.number}`} back={v.referral ? { to: `/referrals/${v.referral.id}`, label: 'Referral' } : v.member ? { to: `/o/member/${v.member.id}`, label: 'Member' } : { to: '/o/plan_form', label: 'Plan forms' }} title={v.title} status={<Status tone={status.tone}>{status.label}</Status>} about={[v.number, `Version ${v.version}`, v.payer.name, v.member?.name].filter(Boolean).join(' · ')} actions={<MoreActions items={items} />} />
      <Columns side={<>
        <Side title="Blank form" extra={<Button size="small" type="text" icon={<Icon name="download" label="Download blank form" />} onClick={() => void blank()} />}><Facts items={[['Edition', v.blank.edition], v.blank.number && ['Form number', v.blank.number], ['Type', v.kind_label], ['Source', /^https?:/.test(v.blank.source) ? <a href={v.blank.source} target="_blank" rel="noreferrer">{new URL(v.blank.source).host}</a> : v.blank.source]]} /></Side>
        {v.authorization && <Side title="Authorization"><Facts items={[['Request', <Link key="a" to={`/o/authorization/${v.authorization.id}`}>{v.authorization.number}</Link>], ['Status', option('auth_status', v.authorization.status)?.label ?? v.authorization.status]]} /></Side>}
        <Side title="The plan’s times"><Facts items={[['Receipt', times(v.due.days.receipt)], ['Answer', times(v.due.days.answer)], v.due.confirmed && ['Source', v.due.confirmed]]} /></Side>
        {v.versions.length > 1 && <Side title="Versions"><Facts items={v.versions.map((x) => [x.id === v.id ? `Version ${x.version}` : <Link key={x.id} to={`/plan-forms/${x.id}`}>Version {x.version}</Link>, handStatus(x).label])} /></Side>}
        {v.tasks.length > 0 && <Side title="Tasks">{v.tasks.map((t) => <div key={t.id}><Link to={`/tasks?task=${t.id}`}>{t.subject}</Link><div><small>{t.done ? 'Done' : [t.due && (t.due < agencyToday() ? `Overdue, ${formatDate(t.due)}` : `Due ${formatDate(t.due)}`), t.assignee].filter(Boolean).join(' · ')}</small></div></div>)}</Side>}
      </>}>
        {lead}
        <Notice of={[v.blank.newer && v.status === 'draft' && { tone: 'warn', title: 'A newer edition is on file', why: 'The plan may refuse this one. Cancel it and start again on the new edition.' }, v.ask_authorization && v.member && { tone: 'warn', title: 'The authorization request is not recorded yet', action: v.ask_authorization === 'case' ? <Link to={`/o/member/${v.member.id}?tab=case#authorization`}><Button data-saves size="small">Record authorization request</Button></Link> : <Button data-saves size="small" loading={busy} onClick={() => { setBusy(true); act('record_authorization_from_plan_form', { form_id: id }).then((r) => { client.setQueryData(key, r); void message.success('Authorization request recorded'); }).catch((e) => message.error(errorText(e))).finally(() => setBusy(false)); }}>Record authorization request</Button> }]} />
        {v.correction && <p>Corrects {v.versions.find((x) => x.id === v.correction!.of)?.number ?? 'an earlier version'}: {v.correction.reason}</p>}
        <Section title="Steps"><p><Status tone="warn">{v.notice}</Status></p><Timeline items={[...v.steps].reverse().map((s, n) => ({ key: `${s.step}-${n}`, color: n > 0 ? 'gray' : s.step === 'accepted' ? 'green' : s.step === 'rejected' ? 'red' : 'gray', content: <><strong>{s.label}</strong><div>{[formatDate(s.on), s.by].join(' · ')}</div>{(s.via || s.reference || s.note) && <div>{[s.via && ROUTES.find((r) => r.value === s.via)?.label, s.reference, s.note].filter(Boolean).join(' · ')}</div>}{[s.document, s.proof].filter((d): d is HandFile => Boolean(d)).map((d) => <div key={d.id}><Button type="link" size="small" icon={<Icon name="file" />} onClick={() => void open(d.id).catch((e) => message.error(errorText(e)))}>{d.name}</Button></div>)}{s.step === 'signed' && v.signed && (v.signed.unchanged ? <Status tone="good">File unchanged since it was signed</Status> : <Status tone="bad">File does not match the signed copy</Status>)}</> }))} /></Section>
      </Columns>
      <Modal open={ask !== null} title={ask ? TITLE[ask][0] : ''} okText={ask ? TITLE[ask][1] : ''} okButtonProps={{ danger: ask === 'cancel' }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsk(null)} destroyOnHidden>
        {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
        <Form form={form} layout="vertical" preserve={false} initialValues={{ on: agencyToday(), via: v.payer.route ?? undefined }} onFinish={(x) => void save(x as Record<string, unknown>)}>
          {(ask === 'filled' || ask === 'signed') && <Form.Item name="document" label={ask === 'filled' ? 'Filled form' : 'Signed form'} rules={[{ required: true, message: `${ask === 'filled' ? 'Filled form' : 'Signed form'} is required.` }]}><FileField object="plan_form" record={id} /></Form.Item>}
          {ask === 'signed' && <><Form.Item name="signer_name" label="Signed by" rules={need('Signed by')}><Input maxLength={160} /></Form.Item><Form.Item name="signer_credential" label="Credential or relationship to member" rules={need('Credential or relationship')}><Input maxLength={80} placeholder="RN, parent, member" /></Form.Item><Form.Item name="signed_how" label="How it was signed" rules={need('How it was signed')}><Input maxLength={160} placeholder="Wet signature" /></Form.Item></>}
          {ask === 'sent' && <><Form.Item name="via" label="Sent by" rules={[{ required: true, message: 'Sent by is required.' }]}><Select options={ROUTES} /></Form.Item><ProofFields object="plan_form" record={id} /></>}
          {ask === 'receipt' && <><Form.Item name="reference" label="Plan confirmation method"><Input maxLength={200} placeholder="Number, or who confirmed it" /></Form.Item><Form.Item name="proof" label="File"><FileField object="plan_form" record={id} /></Form.Item></>}
          {ask === 'accepted' && <><Form.Item name="answer" label="Plan’s answer" rules={[{ required: true, message: 'Plan’s answer is required.' }]}><Radio.Group options={[{ value: 'accepted', label: 'Accepted' }, { value: 'rejected', label: 'Rejected' }]} /></Form.Item><Form.Item noStyle dependencies={['answer']}>{({ getFieldValue }) => <>{getFieldValue('answer') === 'rejected' && <Form.Item name="rejection_reason" label="Rejection reason" rules={[{ required: true, message: 'Rejection reason is required.' }]}><Select options={picklist('plan_form_rejection')?.options.filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })) ?? []} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}<Form.Item name="note" label={getFieldValue('answer') === 'rejected' ? 'Plan’s reason' : 'Comments'} rules={getFieldValue('answer') === 'rejected' ? need('Plan’s reason') : []}><Input.TextArea rows={3} maxLength={2000} /></Form.Item></>}</Form.Item><Form.Item name="reference" label="Reference"><Input maxLength={200} /></Form.Item><Form.Item name="proof" label="Letter or file"><FileField object="plan_form" record={id} /></Form.Item></>}
          {ask !== null && ['filled', 'signed', 'sent', 'receipt', 'accepted'].includes(ask) && <Form.Item name="on" label={{ filled: 'Date filled', signed: 'Date signed', sent: 'Date sent', receipt: 'Date received by the plan', accepted: 'Date of the answer' }[ask as 'filled']} rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>}
          {(ask === 'sent' && !v.due.days.receipt || ask === 'receipt' && !v.due.days.answer) && <Form.Item name="due_on" label={ask === 'sent' ? 'Receipt due' : 'Answer due'} extra="No response time is set for this plan."><DateInput /></Form.Item>}
          {ask === 'silent' && <Form.Item name="note" label="Attempts to reach the plan" rules={need('Attempts to reach the plan')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>}
          {ask === 'review' && <Form.Item name="reviewer_id" label="Reviewer"><UserInput reviewers={{ episode: v.episode?.id }} /></Form.Item>}
          {(ask === 'correct' || ask === 'cancel') && <Form.Item name="reason" label={ask === 'correct' ? 'What is corrected and why' : 'Reason'} rules={need(ask === 'correct' ? 'What is corrected and why' : 'Reason')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>}
          {ask === 'task' && <><Form.Item name="subject" label="Task" rules={need('Task')}><Input maxLength={200} /></Form.Item><Form.Item name="due_on" label="Due date"><DateInput /></Form.Item><Form.Item name="assignee_id" label="Assigned to"><UserInput /></Form.Item></>}
        </Form>
      </Modal>
    </Page>
  );
}
