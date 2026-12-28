// A plan's form worked by hand. What comes next on the band, the way from the blank to the plan's answer, and what was done, each step with its date, person, file and reference; at the right the blank it
// was made on, the plan's times and the earlier versions. SupportSync records the steps; it sends nothing, and the page says so where the sending is recorded. Precedents: CoverMyMeds (the state of one
// request and the next action), Stripe's event timeline.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Radio, Select, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { memberAddress, memberWay } from '../../lib/member-places';
import { useWayBack } from '../../lib/way-back';
import { Band, Finished, Path, Rows, type PathStep } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Nothing, Notice, Page, Panel, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText, fetchBytes, saveBytes } from '../documents/api';
import { ROUTES } from './api';
import { FileField, ProofFields } from './ProofFields';
import '../../styles/member-money.css';
import { handStatus, type HandFile, type HandForm, type HandStep } from './hand';

type Ask = HandStep | 'silent' | 'review' | 'correct' | 'cancel' | 'task';
const TITLE: Record<Ask, [string, string]> = { silent: ['Close without an answer', 'Close form'], attached: ['', ''], filled: ['Add the filled form', 'Save'], signed: ['Record the signature', 'Save'], sent: ['Record how it was sent', 'Record as sent'], receipt: ['Record the plan’s receipt', 'Save'], accepted: ['Record the plan’s answer', 'Save'], rejected: ['Record the plan’s answer', 'Save'], review: ['Send for review', 'Send for review'], correct: ['Correct this form', 'Start the correction'], cancel: ['Cancel this form', 'Cancel form'], task: ['Add task', 'Add task'] };
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
const open = async (id: string) => { const f = await fetchBytes(`/api/documents/${id}/content`); saveBytes(f.data, f.type, f.name); };

export function HandFormPage({ id }: { id: string }) {
  const client = useQueryClient(); const navigate = useNavigate(); const { message } = App.useApp(); const { option, picklist } = useMeta(); const key = ['plan-form', id]; const q = useQuery({ queryKey: key, queryFn: () => act<HandForm>('get_plan_form_by_hand', { form_id: id }) });
  const [ask, setAsk] = useState<Ask | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm(); const v = q.data; const [done, setDone] = useState<'sent' | 'accepted' | 'review' | null>(null);
  const way = useWayBack(v?.referral && (!v.member || v.kind === 'referral') ? { to: `/referrals/${v.referral.id}`, label: 'Referral' } : v?.member ? memberWay(v.member.id, v.member.name, 'authorization') : { to: '/o/plan_form', label: 'Plan forms' });
  if (q.isLoading) return <Page cards><Panel><Skeleton active paragraph={{ rows: 10 }} /></Panel></Page>; if (!v) return <Page cards><Head title="Plan form" back={way} /><Panel><Nothing title="The form did not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Panel></Page>;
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
      else client.setQueryData(key, await act('record_plan_form_step', { form_id: id, step: x.answer ?? ask, on: x.on, document_id: file('document'), proof_document_id: file('proof'), signer_name: x.signer_name ?? null, signer_credential: x.signer_credential ?? null, signed_how: x.signed_how ?? null, via: x.via ?? null, reference: x.reference ?? null, rejection_reason: x.rejection_reason ?? null, note: x.note ?? null, due_on: x.due_on ?? null }));
      setAsk(null); const now = ask === 'sent' || ask === 'review' ? ask : x.answer === 'accepted' ? 'accepted' : null; if (now) setDone(now); else void message.success('Saved');
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const plan = v.payer.name; const lead: ReactNode = (() => {
    const go = (a: Ask, words: string) => (v.can_edit ? <Button type="primary" onClick={() => start(a)}>{words}</Button> : null);
    const band = (icon: IconName, title: string, words?: ReactNode, actions?: ReactNode, calm = !actions) => <Band calm={calm} mark={<Icon name={icon} size={24} />} title={title} actions={actions}>{words}</Band>;
    if (v.answer?.value === 'accepted') return band('ok', `${plan} accepted this form`, [formatDate(v.answer.on), v.answer.reference].filter(Boolean).join(', '));
    if (v.status === 'rejected') { const newer = v.versions.find((x) => x.version > v.version && x.status !== 'cancelled'); return band('error', `${plan} rejected this form`, <>{formatDate(v.answer!.on)}. {v.answer!.note}</>, newer ? <Link to={`/plan-forms/${newer.id}`}><Button type="primary">Open version {newer.version}</Button></Link> : go('correct', 'Correct and send again')); }
    if (v.answer?.value === 'no_answer') return band('error', `${plan} did not answer`, <>Closed {formatDate(v.answer.on)}. {v.answer.note}</>, go('correct', 'Send again'));
    if (v.status === 'cancelled' || v.status === 'superseded') return null;
    if (waitsForReview) return v.review?.status === 'pending' ? band('clock', 'A second person reviews it', `Asked by ${v.review.asked_by}`) : band('assessment', v.review?.status === 'returned' ? 'It came back from the review' : 'Ask a second person to review it', v.review?.status === 'returned' ? v.review.comment : 'An assessment is reviewed before it is signed.', go('review', 'Send for review'));
    if (last?.step === 'attached') return band('edit', 'Fill in the plan’s blank form', 'Print it or fill it in on your computer, and then add it here.', <><Button icon={<Icon name="download" />} onClick={() => void blank()}>Download blank form</Button>{go('filled', 'Add filled form')}</>, !v.can_edit);
    if (last?.step === 'filled') return band('signature', 'Get it signed', 'Then add the signed form here.', go('signed', 'Add signed form'));
    if (last?.step === 'signed') return band('send', `Send it to ${plan} yourself`, 'SupportSync does not send this form. Record here how it went.', <>{v.payer.portal && <Button href={v.payer.portal} target="_blank" rel="noreferrer">Open the plan’s website</Button>}{go('sent', 'Record as sent')}</>, !v.can_edit);
    const answer = v.can_edit && <Button data-saves onClick={() => start('accepted')}>Record answer</Button>;
    if (last?.step === 'sent') return band(v.due.receipt_late ? 'late' : 'clock', v.due.receipt_late ? 'The plan has not confirmed that it came' : 'Waiting for the plan’s receipt', v.due.receipt ? `${v.due.receipt_late ? 'It was due' : 'Due'} ${formatDate(v.due.receipt)}.${v.due.receipt_late ? ' Call the plan.' : ''}` : 'No due date', <>{answer}{go('receipt', 'Record receipt')}</>, !v.due.receipt_late);
    return band(v.due.answer_late ? 'late' : 'clock', v.due.answer_late ? 'The plan’s answer is late' : 'Waiting for the plan’s answer', v.due.answer ? `${v.due.answer_late ? 'It was due' : 'Due'} ${formatDate(v.due.answer)}.${v.due.answer_late ? ' Call the plan.' : ''}` : 'No due date', go('accepted', 'Record answer'), !v.due.answer_late);
  })();
  // The way from the blank to the plan's answer. A step that was taken says when and by whom.
  const took = (k: HandStep) => v.steps.find((s) => s.step === k); const said = (k: HandStep) => { const s = took(k); return s ? [formatDate(s.on), s.by].join(', ') : undefined; };
  const steps = [
    { key: 'filled', title: 'Fill in the form', done: Boolean(took('filled')), note: said('filled') }, ...(v.kind === 'assessment' ? [{ key: 'review', title: 'A second person reviews it', done: v.review?.status === 'approved', note: v.review?.status === 'approved' ? v.review.by ?? undefined : undefined }] : []),
    { key: 'signed', title: 'Get it signed', done: Boolean(took('signed')), note: said('signed') }, { key: 'sent', title: 'Send it to the plan', done: Boolean(took('sent')), note: said('sent') }, { key: 'receipt', title: 'The plan confirms that it came', done: Boolean(took('receipt') ?? v.answer), note: said('receipt') },
    { key: 'answer', title: 'The plan answers', done: Boolean(v.answer), note: v.answer ? `${status.label}, ${formatDate(v.answer.on)}` : undefined },
  ]; const at = steps.findIndex((s) => !s.done); const way2: PathStep[] = steps.map((s, i) => ({ key: s.key, title: s.title, note: s.note, state: s.done ? 'done' : i === at ? 'now' : 'todo' }));
  const times = (days: number | null) => (days ? `${days} days${v.due.confirmed ? '' : ' (Not confirmed)'}` : 'Not set'); const items = [...(v.can_edit && v.status !== 'cancelled' ? [{ key: 'task', label: 'Add task', onClick: () => start('task') }] : []), ...(v.can_edit && ['finalized', 'sent', 'acknowledged'].includes(v.status) ? [{ key: 'correct', label: 'Correct this form', onClick: () => start('correct') }] : []), ...(v.can_edit && ['sent', 'acknowledged'].includes(v.status) && !v.answer ? [{ key: 'silent', label: 'Close without an answer', onClick: () => start('silent') }] : []), ...(v.can_edit && v.status === 'draft' ? [{ key: 'cancel', label: 'Cancel form', danger: true, onClick: () => start('cancel') }] : [])];
  if (done) return (
    <Page cards>
      <Head tab={`Plan form ${v.number}`} back={way} title={v.title} status={<Status tone={status.tone}>{status.label}</Status>} />
      <Finished title={done === 'sent' ? 'Recorded as sent' : done === 'review' ? 'Sent for review' : `${plan} accepted the form`}
        next={<Band calm mark={<Icon name={done === 'accepted' ? 'seal' : 'clock'} size={24} />} title={done === 'sent' ? 'Next: the plan’s receipt' : done === 'review' ? 'Next: the review' : 'Next: the authorization'} actions={v.member && !way.to.startsWith('/referrals/') ? <Link to={memberAddress(v.member.id, 'authorization')}><Button type="primary">Go to Authorization</Button></Link> : <Link to={way.to}><Button type="primary">Go to {way.label}</Button></Link>}>{done === 'sent' ? (v.due.receipt ? `Due ${formatDate(v.due.receipt)}. Record it when the plan confirms.` : 'Record it when the plan confirms that the form came.') : done === 'review' ? 'The reviewer gets it on their list. After the approval it is signed.' : 'Record the plan’s decision there when it comes.'}</Band>}
        others={[...(v.ask_authorization ? [{ key: 'auth', icon: 'seal' as const, title: 'Record the authorization request', note: 'This form carried it. The date and number are filled in.', ...(v.ask_authorization === 'case' && v.member ? { to: `${memberAddress(v.member.id, 'authorization')}&add=authorization` } : { onClick: () => setDone(null) }) }] : [])]}
        back={<Button type="link" onClick={() => setDone(null)}>Back to the form</Button>} />
    </Page>
  );
  return (
    <Page cards>
      <Head tab={`Plan form ${v.number}`} back={way} title={v.title} status={<Status tone={status.tone}>{status.label}</Status>} about={<>{[v.number, `Version ${v.version}`, plan].filter(Boolean).join(' · ')}{v.member && <> · <Link to={memberAddress(v.member.id, 'authorization')}>{v.member.name}</Link></>}</>} actions={<MoreActions items={items} />} />
      <Columns side={<>
        <Panel title="Blank form" extra={<Button size="small" type="text" icon={<Icon name="download" label="Download blank form" />} onClick={() => void blank()} />}><Facts items={[['Edition', v.blank.edition], v.blank.number && ['Form number', v.blank.number], ['Type', v.kind_label], ['Source', /^https?:/.test(v.blank.source) ? <a href={v.blank.source} target="_blank" rel="noreferrer">{new URL(v.blank.source).host}</a> : v.blank.source]]} /></Panel>
        {v.authorization && <Panel title="Authorization"><Facts items={[['Request', <Link key="a" to={`/o/authorization/${v.authorization.id}`}>{v.authorization.number}</Link>], ['Status', option('auth_status', v.authorization.status)?.label ?? v.authorization.status]]} /></Panel>}
        <Panel title="The plan’s times"><Facts items={[['Receipt', times(v.due.days.receipt)], ['Answer', times(v.due.days.answer)], v.due.confirmed && ['Source', v.due.confirmed]]} /></Panel>
        {v.versions.length > 1 && <Panel title="Versions"><Rows items={v.versions.map((x) => ({ key: x.id, title: `Version ${x.version}`, end: handStatus(x).label, next: x.id === v.id, ...(x.id === v.id ? {} : { to: `/plan-forms/${x.id}` }) }))} /></Panel>}
        {v.tasks.length > 0 && <Panel title="Tasks"><Rows items={v.tasks.map((t) => ({ key: t.id, title: t.subject, to: `/tasks?task=${t.id}`, note: t.assignee, end: t.done ? 'Done' : t.due && (t.due < agencyToday() ? `Overdue, ${formatDate(t.due)}` : `Due ${formatDate(t.due)}`), late: !t.done && Boolean(t.due && t.due < agencyToday()) }))} /></Panel>}
      </>}>
        {lead}
        <Notice of={[v.blank.newer && v.status === 'draft' && { tone: 'warn', title: 'A newer edition is on file', why: 'The plan may refuse this one. Cancel it and start again on the new edition.' }, v.ask_authorization && v.member && { tone: 'warn', title: 'The authorization request is not recorded yet', action: v.ask_authorization === 'case' ? <Link to={`${memberAddress(v.member.id, 'authorization')}&add=authorization`}><Button data-saves size="small">Record authorization request</Button></Link> : <Button data-saves size="small" loading={busy} onClick={() => { setBusy(true); act('record_authorization_from_plan_form', { form_id: id }).then((r) => { client.setQueryData(key, r); void message.success('Authorization request recorded'); }).catch((e) => message.error(errorText(e))).finally(() => setBusy(false)); }}>Record authorization request</Button> }]} />
        {v.status !== 'cancelled' && v.status !== 'superseded' && <Panel title="From the blank form to the answer" extra={<Status tone="none">{steps.filter((s) => s.done).length} of {steps.length} done</Status>}><Path label="Steps of this form" items={way2} /></Panel>}
        <Panel title="What was done">
          {v.correction && <p className="mm-line">Corrects {v.versions.find((x) => x.id === v.correction!.of)?.number ?? 'an earlier version'}: {v.correction.reason}</p>}
          <Rows label="What was done" items={[...v.steps].reverse().map((s, n) => ({ key: `${s.step}-${n}`, day: s.on, past: n > 0, title: s.label, note: <>{[`${formatDate(s.on)}, ${s.by}`, s.via && ROUTES.find((r) => r.value === s.via)?.label, s.reference, s.note].filter(Boolean).join(' · ')}</>, end: s.step === 'signed' && v.signed ? <Status tone={v.signed.unchanged ? 'good' : 'bad'}>{v.signed.unchanged ? 'File unchanged' : 'File does not match'}</Status> : undefined,
            actions: s.document || s.proof ? [s.document, s.proof].filter((d): d is HandFile => Boolean(d)).map((d) => <Button key={d.id} type="text" size="small" icon={<Icon name="file" />} title={d.name} onClick={() => void open(d.id).catch((e) => message.error(errorText(e)))}>{d === s.proof ? 'Proof' : 'File'}</Button>) : undefined }))} />
          <p className="mm-line mm-after">{v.notice}</p>
        </Panel>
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
