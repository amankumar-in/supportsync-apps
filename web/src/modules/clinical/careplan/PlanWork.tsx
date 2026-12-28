// What hangs on a care plan and opens from it: rating an objective, the member's summary, and flexible funds (modules/clinical/plan-work.ts).
import { Button, Dropdown, Form, Input, InputNumber, Modal, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatDateTime, formatMoney } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput, PicklistInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Status, type Tone } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { usePickLabel } from '../shared';
import { OBJECTIVE_STATUS, type FundRow, type GoalRow, type PlanView } from './data';

type Run = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;

export function RateModal({ goal, index, run, onClose }: { goal: GoalRow; index: number; run: Run; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const o = goal.objectives?.[index];
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); if (await run(() => act('rate_objective', { goal_id: goal.id, objective: index, status: v.status, value: v.value || null, note: v.note || null }), 'Rating saved')) onClose(); setBusy(false); };
  return (
    <Modal open onCancel={onClose} title="Rate objective" okText="Save rating" confirmLoading={busy} onOk={() => void save()}>
      <p className="pl-about-it"><b>{o?.text}</b>{(o?.baseline || o?.target) && <span>{[o.baseline && `Baseline ${o.baseline}`, o.target && `Target ${o.target}`, o.measure && `Measured by ${o.measure}`].filter(Boolean).join('. ')}</span>}</p>
      <Form form={form} layout="vertical" initialValues={{ status: o?.status ?? 'not_started' }}>
        <Form.Item name="status" label="Progress" rules={[{ required: true, message: 'Progress is required.' }]}><Choose options={OBJECTIVE_STATUS} /></Form.Item>
        <Form.Item name="value" label="Measured today"><Input maxLength={200} placeholder={o?.target ? `Target: ${o.target}` : undefined} /></Form.Item>
        <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function SummaryModal({ view, run, onClose }: { view: PlanView; run: Run; onClose: () => void }) {
  const [language, setLanguage] = useState<'en' | 'es'>(view.head.language === 'spanish' ? 'es' : 'en'); const [text, setText] = useState<Partial<Record<'en' | 'es', string>>>({}); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['plan-summary', view.plan.id, language, view.plan.updated_at], queryFn: () => act<{ text: string; left_out: number }>('propose_plan_summary', { care_plan_id: view.plan.id, language }) }); const words = text[language] ?? q.data?.text ?? '';
  const send = async () => { if (words.trim().length < 10) { setProblem('Text is required.'); return; } setBusy(true); if (await run(() => act('send_plan_summary', { care_plan_id: view.plan.id, language, text: words.trim() }), 'Sent to the member website')) onClose(); setBusy(false); };
  return (
    <Modal open onCancel={onClose} width={640} title="Send summary to the member" okText="Send" okButtonProps={{ disabled: !q.data }} confirmLoading={busy} onOk={() => void send()}>
      <Form layout="vertical">
        <Form.Item label="Language"><Choose value={language} onChange={(v) => setLanguage(v)} options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} /></Form.Item>
        <Form.Item required label="What the member reads" htmlFor="pl-summary" validateStatus={problem ? 'error' : undefined} help={problem ?? (language === 'es' ? 'Only the headings are in Spanish. Write the goals and actions in Spanish before you send it.' : undefined)}>
          {q.isLoading ? <Skeleton active /> : q.error ? <span className="pl-open">{errorText(q.error)} <Button size="small" onClick={() => void q.refetch()}>Try again</Button></span> : <Input.TextArea id="pl-summary" lang={language} value={words} maxLength={2000} showCount autoSize={{ minRows: 8, maxRows: 18 }} onChange={(e) => { setText({ ...text, [language]: e.target.value }); setProblem(null); }} />}
        </Form.Item>
      </Form>
      {Boolean(q.data?.left_out) && <p className="pl-none">{q.data!.left_out === 1 ? '1 goal is left out of the member’s copy.' : `${q.data!.left_out} goals are left out of the member’s copy.`}</p>}
    </Modal>
  );
}

// ---------- Flexible funds ----------

const TONE: Record<string, Tone> = { requested: 'warn', approved: 'info', paid: 'good', declined: 'none' };
export function FundRequest({ view, run, onClose }: { view: PlanView; run: Run; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const open = view.goals.filter((g) => !['met', 'discontinued'].includes(g.status));
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); if (await run(() => act('request_flex_funds', { care_plan_id: view.plan.id, goal_id: v.goal_id ?? null, category: v.category, amount: v.amount, vendor: v.vendor, purpose: v.purpose || null }), 'Request sent')) onClose(); setBusy(false); };
  return (
    <Modal open onCancel={onClose} title="Request flexible funds" okText="Send request" confirmLoading={busy} onOk={() => void save()}>
      <Form form={form} layout="vertical" initialValues={{ goal_id: open.length === 1 ? open[0]!.id : undefined }}>
        <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0.01} max={1_000_000} precision={2} prefix="$" className="ss-full" /></Form.Item>
        <Form.Item name="vendor" label="Vendor" rules={[{ required: true, whitespace: true, message: 'Vendor is required.' }]}><Input maxLength={200} autoComplete="off" /></Form.Item>
        <Form.Item name="category" label="Category" rules={[{ required: true, message: 'Category is required.' }]}><PicklistInput picklist="flex_fund_category" /></Form.Item>
        {view.goals.length > 0 && <Form.Item name="goal_id" label="Goal"><Select allowClear placeholder="Select" showSearch={searchBox(view.goals.length)} options={view.goals.map((g, i) => ({ value: g.id, label: `${view.levels.goal.label} ${i + 1}. ${g.goal}` }))} /></Form.Item>}
        <Form.Item name="purpose" label="Purpose"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
      </Form>
    </Modal>
  );
}
function Decide({ fund, how, run, onClose }: { fund: FundRow; how: 'approved' | 'declined'; run: Run; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const label = usePickLabel();
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); if (await run(() => act('decide_flex_funds', { id: fund.id, decision: how, note: v.note || null }), how === 'approved' ? 'Approved' : 'Declined')) onClose(); setBusy(false); };
  return (
    <Modal open onCancel={onClose} title={how === 'approved' ? 'Approve flexible funds' : 'Decline flexible funds'} okText={how === 'approved' ? `Approve ${formatMoney(fund.amount)}` : 'Decline'} okButtonProps={{ danger: how === 'declined' }} confirmLoading={busy} onOk={() => void save()}>
      <p className="pl-about-it"><b>{formatMoney(fund.amount)} to {fund.vendor}</b><span>{[label('flex_fund_category', fund.category), fund.purpose].filter(Boolean).join('. ')}</span></p>
      <Form form={form} layout="vertical"><Form.Item name="note" label={how === 'approved' ? 'Note' : 'Reason'} rules={how === 'declined' ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Form>
    </Modal>
  );
}
function Paid({ fund, memberId, run, onClose }: { fund: FundRow; memberId: string; run: Run; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); if (await run(() => act('pay_flex_funds', { id: fund.id, paid_on: v.paid_on, receipt_id: v.receipt_id ?? null }), 'Marked paid')) onClose(); setBusy(false); };
  return (
    <Modal open onCancel={onClose} title="Mark paid" okText="Mark paid" confirmLoading={busy} onOk={() => void save()}>
      <p className="pl-about-it"><b>{formatMoney(fund.amount)} to {fund.vendor}</b></p>
      <Form form={form} layout="vertical" initialValues={{ paid_on: agencyToday() }}>
        <Form.Item name="paid_on" label="Date paid" rules={[{ required: true, message: 'Date paid is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="receipt_id" label="Receipt" extra={<Link to={`/o/member/${memberId}?tab=documents&add=file`}>Upload the receipt to the member’s documents</Link>}><LookupInput object="document" filters={[{ field: 'member_id', op: 'eq', value: memberId }]} /></Form.Item>
      </Form>
    </Modal>
  );
}
/** Each request for flexible funds in words, what this person may do about it, and the windows for that. The paper and the member's Care plan place show the same. */
export function useFunds({ view, run }: { view: PlanView; run: Run }) {
  const { can, meta, personName } = useMeta(); const label = usePickLabel(); const [open, setOpen] = useState<{ fund: FundRow; what: 'approved' | 'declined' | 'paid' } | null>(null);
  const lines = view.funds.map((f) => {
    const decide = f.status === 'requested' && can('notes.approve_funds') && f.requested_by !== meta.user.id; const pay = f.status === 'approved' && can('flex_fund.edit');
    return {
      id: f.id, title: `${formatMoney(f.amount)} to ${f.vendor}`, about: [label('flex_fund_category', f.category), f.purpose].filter(Boolean).join('. '), status: <Status tone={TONE[f.status] ?? 'none'}>{label('flex_fund_status', f.status)}</Status>, note: f.decision_note, receipt: f.receipt_id,
      who: f.status === 'requested' ? `Requested by ${personName(f.requested_by)} on ${formatDate(f.requested_on)}` : f.status === 'paid' ? `Approved by ${f.approver_name}, paid ${formatDate(f.paid_on)}` : `${f.status === 'approved' ? 'Approved' : 'Declined'} by ${f.approver_name} on ${formatDateTime(f.approved_at)}`,
      acts: decide ? <><Button data-saves size="small" onClick={() => setOpen({ fund: f, what: 'approved' })}>Approve</Button><Dropdown trigger={['click']} menu={{ items: [{ key: 'd', label: 'Decline', danger: true, onClick: () => setOpen({ fund: f, what: 'declined' }) }] }}><Button type="text" size="small" className="pl-more" icon={<Icon name="more" />} aria-label={`More actions for ${f.number}`} /></Dropdown></> : pay ? <Button size="small" onClick={() => setOpen({ fund: f, what: 'paid' })}>Mark paid</Button> : null,
    };
  });
  const dialog = open && (open.what === 'paid' ? <Paid fund={open.fund} memberId={view.plan.member_id} run={run} onClose={() => setOpen(null)} /> : <Decide fund={open.fund} how={open.what} run={run} onClose={() => setOpen(null)} />);
  return { lines, dialog };
}
/** On the paper only when there is an entry: most plans have none. A new one starts from the page's More menu. */
export function Funds({ view, run }: { view: PlanView; run: Run }) {
  const { lines, dialog } = useFunds({ view, run }); if (!lines.length) return null;
  return (
    <section>
      <h2>Flexible funds</h2>
      <ul className="pl-funds">{lines.map((f) => (
        <li key={f.id}>
          <div><b>{f.title}</b><span>{f.about}</span></div>
          <div>{f.status}<span>{f.who}</span>{f.note && <span>{f.note}</span>}{f.receipt && <Link to={`/o/document/${f.receipt}`}>Receipt</Link>}</div>
          <div className="pl-do">{f.acts}</div>
        </li>))}</ul>
      {dialog}
    </section>
  );
}
