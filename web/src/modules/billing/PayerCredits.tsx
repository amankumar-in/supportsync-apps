// Payer money that is not on a charge yet: what is left of each amount, and where it goes. Precedent: unapplied insurance payments and refund
// requests in Tebra. Also the dialogs that move a takeback, post a negative payment and move a balance.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Form, Input, InputNumber, Modal, Radio, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { ApiError } from '../../lib/api';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { errorText, LoadError, money, Money, NothingHere, paths } from './shared';
import type { Charge, Claim } from './types';

interface Move { id: string; kind: 'applied' | 'transferred' | 'refund'; amount: number; reason: string; status: 'done' | 'requested' | 'approved' | 'returned' | 'sent'; by: string; by_id: string; at: string; decided_by: string | null; decision_note: string | null; method: string | null; sent_on: string | null; proof: string | null; line_id: string | null; line: string | null; other: string | null }
interface Credit { id: string; number: string; payer_id: string; payer: string; amount: number; left_amount: number; received_on: string; kind: string; reference: string | null; comment: string; created_by_name: string; remittance_id: string | null; remittance: string | null; moves: Move[] }
const KINDS = [{ value: 'overpaid', label: 'Paid too much' }, { value: 'advance', label: 'Paid in advance' }, { value: 'unidentified', label: 'Not identified' }, { value: 'other', label: 'Other' }]; const KIND: Record<string, string> = { ...Object.fromEntries(KINDS.map((k) => [k.value, k.label])), transfer: 'Moved from another payer' };
const HOW = [{ value: 'check', label: 'Check' }, { value: 'transfer', label: 'Bank transfer' }, { value: 'portal', label: 'Payer portal' }, { value: 'offset', label: 'Taken from the next payment' }];
const STATUS: Record<string, { text: string; color: string }> = { requested: { text: 'Waiting for approval', color: 'gold' }, approved: { text: 'Approved, not sent', color: 'blue' }, returned: { text: 'Returned', color: 'default' }, sent: { text: 'Sent', color: 'green' } };

/** Runs a named action from a form: the field that is wrong shows the server's sentence. */
function useStep(done: () => void) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const run = async (name: string, input: Record<string, unknown>, said: string, fail?: (fields: Array<{ path: string; message: string }>) => void) => {
    setBusy(true); setProblem(null); try { await act(name, input); void message.success(said); refresh(); done(); } catch (e) { if (e instanceof ApiError && e.fields.length && fail) fail(e.fields); else setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return { busy, problem, run, clear: () => setProblem(null) };
}
const Amount = ({ max }: { max?: number }) => <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]} extra={max !== undefined ? `Up to ${money(max)}` : undefined}><InputNumber min={0.01} max={max} precision={2} prefix="$" className="ss-full" /></Form.Item>;
const Why = ({ label = 'Reason' }: { label?: string }) => <Form.Item name="reason" label={label} rules={[{ required: true, whitespace: true, min: 3, message: `${label} is required.` }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>;
const chargesOf = (field: string, value: string) => [{ field, op: 'eq' as const, value }];

export function HoldMoney({ open, onClose, payerId, remittanceId, max }: { open: boolean; onClose: () => void; payerId?: string | null; remittanceId?: string; max?: number }) {
  const [form] = Form.useForm(); const step = useStep(onClose);
  return (
    <Modal open={open} title="Record unapplied money" okText="Save" confirmLoading={step.busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {step.problem && <Alert type="error" showIcon className="ss-gap-bottom" title={step.problem} />}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ payer_id: payerId ?? undefined, amount: max, kind: 'overpaid' }} preserve={false} onFinish={(v) => void step.run('hold_payer_money', { ...v, reference: v.reference || null, remittance_id: remittanceId ?? null }, 'Unapplied money recorded', (f) => form.setFields(f.map((x) => ({ name: x.path, errors: [x.message] }))))}>
        {!payerId && <Form.Item name="payer_id" label="Payer" rules={[{ required: true, message: 'Payer is required.' }]}><LookupInput object="payer" /></Form.Item>}
        {payerId && <Form.Item name="payer_id" hidden><Input /></Form.Item>}
        <Amount max={max} /><Form.Item name="received_on" label="Date received" rules={[{ required: true, message: 'Date received is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="kind" label="Why it is not on a charge"><Select options={KINDS} /></Form.Item><Form.Item name="reference" label="Check or transfer number (optional)"><Input maxLength={120} /></Form.Item>
        <Form.Item name="comment" label="Comment" rules={[{ required: true, whitespace: true, min: 3, message: 'Comment is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}

type Task = { kind: 'apply' | 'transfer' | 'refund'; credit: Credit } | { kind: 'decide' | 'sent'; credit: Credit; move: Move };
export function PayerCredits() {
  const [all, setAll] = useState(false); const [adding, setAdding] = useState(false); const [openId, setOpenId] = useState<string | null>(null); const [task, setTask] = useState<Task | null>(null); const [form] = Form.useForm(); const approve = Form.useWatch('approve', form);
  const q = useQuery({ queryKey: ['billing', 'payer-credits', all], queryFn: () => act<{ credits: Credit[]; total: number; can_edit: boolean; me: string }>('list_payer_credits', { all }) }); const step = useStep(() => { setTask(null); void q.refetch(); });
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Unapplied money could not be loaded" />;
  const rows = q.data?.credits ?? []; const open = rows.find((c) => c.id === openId) ?? null; const edit = q.data?.can_edit ?? false; const start = (t: Task) => { form.resetFields(); step.clear(); setTask(t); };
  const submit = (v: Record<string, unknown>) => {
    if (!task) return; const fail = (f: Array<{ path: string; message: string }>) => form.setFields(f.map((x) => ({ name: x.path, errors: [x.message] })));
    if (task.kind === 'apply') void step.run('apply_payer_credit', { credit_id: task.credit.id, ...v }, 'Posted to the charge', fail);
    if (task.kind === 'transfer') void step.run('transfer_payer_credit', { credit_id: task.credit.id, ...v }, 'Moved to the other payer', fail);
    if (task.kind === 'refund') void step.run('request_payer_refund', { credit_id: task.credit.id, ...v }, 'Sent to a second person for approval', fail);
    if (task.kind === 'decide') void step.run('decide_payer_refund', { refund_id: task.move.id, approve: v.approve, note: v.note || null }, v.approve ? 'Refund approved' : 'Refund returned', fail);
    if (task.kind === 'sent') void step.run('record_payer_refund', { refund_id: task.move.id, ...v }, 'Refund recorded', fail);
  };
  const title = !task ? '' : { apply: 'Apply to a charge', transfer: 'Move to another payer', refund: 'Request refund', decide: 'Decide refund', sent: 'Record refund sent' }[task.kind];
  return (
    <>
      <div className="bl-row-spread ss-gap-bottom"><Radio.Group optionType="button" value={all} onChange={(e) => setAll(e.target.value)} options={[{ value: false, label: 'Open' }, { value: true, label: 'All' }]} /><Space>{rows.length > 0 && <span>Not applied: <strong>{money(q.data?.total ?? 0)}</strong></span>}{edit && <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Record money</Button>}</Space></div>
      <DataTable<Credit> opens={{ run: (c) => setOpenId(c.id) }} className="bl-table" size="middle" rowKey="id" loading={q.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <NothingHere text="No unapplied money" /> }} columns={[
        { title: 'Number', dataIndex: 'number', render: (v: string) => <strong>{v}</strong> }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Received', dataIndex: 'received_on', render: (v: string) => formatDate(v) }, { title: 'Type', dataIndex: 'kind', render: (v: string) => KIND[v] ?? v }, { title: 'Reference', dataIndex: 'reference', render: (v: string | null) => v ?? '—' },
        { title: 'Amount', dataIndex: 'amount', align: 'right', render: (v: number) => <Money value={v} /> }, { title: 'Not applied', dataIndex: 'left_amount', align: 'right', render: (v: number) => <Money value={v} strong /> },
        { title: 'Refund', key: 'refund', render: (_, c) => { const m = c.moves.filter((x) => x.kind === 'refund' && x.status !== 'returned').at(-1); return m ? <Tag variant="filled" color={STATUS[m.status]?.color}>{STATUS[m.status]?.text}</Tag> : '—'; } },
      ]} />
      <HoldMoney open={adding} onClose={() => { setAdding(false); void q.refetch(); }} />
      <Drawer open={Boolean(open)} size={560} title={open ? `${open.number} · ${open.payer}` : ''} onClose={() => setOpenId(null)}>
        {open && <>
          {edit && open.left_amount > 0.004 && <div className="ss-gap-bottom"><Space wrap><Button type="primary" onClick={() => start({ kind: 'apply', credit: open })}>Apply to charge</Button><Button onClick={() => start({ kind: 'transfer', credit: open })}>Move</Button><Button onClick={() => start({ kind: 'refund', credit: open })}>Request refund</Button></Space></div>}
          <dl className="bl-credit-facts"><dt>Not applied</dt><dd><strong>{money(open.left_amount)}</strong> of {money(open.amount)}</dd><dt>Received</dt><dd>{formatDate(open.received_on)}{open.reference ? ` · ${open.reference}` : ''}</dd><dt>Type</dt><dd>{KIND[open.kind] ?? open.kind}</dd>{open.remittance_id && <><dt>Remittance</dt><dd><Link to={paths.remittance(open.remittance_id)}>{open.remittance}</Link></dd></>}<dt>Comment</dt><dd>{open.comment}</dd><dt>Recorded by</dt><dd>{open.created_by_name}</dd></dl>
          <Typography.Title level={5}>History</Typography.Title>
          {!open.moves.length ? <Typography.Text type="secondary">Nothing applied yet</Typography.Text> : <ul className="bl-credit-moves">{open.moves.map((m) => (
            <li key={m.id}><div><strong>{money(m.amount)}</strong> {m.kind === 'applied' ? <>applied to <Link to={`${paths.charges}?charge=${m.line_id}`}>{m.line}</Link></> : m.kind === 'transferred' ? `moved to ${m.other}` : 'refund'} {m.kind === 'refund' && <Tag variant="filled" color={STATUS[m.status]?.color}>{STATUS[m.status]?.text}</Tag>}<br />
              <Typography.Text type="secondary">{m.by} · {formatDateTime(m.at)} · {m.reason}{m.decided_by ? ` · ${m.status === 'returned' ? 'Returned' : 'Approved'} by ${m.decided_by}${m.decision_note ? `: ${m.decision_note}` : ''}` : ''}{m.sent_on ? ` · ${HOW.find((h) => h.value === m.method)?.label} ${m.proof}, ${formatDate(m.sent_on)}` : ''}</Typography.Text></div>
              {edit && m.status === 'requested' && <Button size="small" onClick={() => start({ kind: 'decide', credit: open, move: m })}>Decide</Button>}{edit && m.status === 'approved' && <Button size="small" onClick={() => start({ kind: 'sent', credit: open, move: m })}>Record as sent</Button>}</li>
          ))}</ul>}
        </>}
      </Drawer>
      <Modal open={Boolean(task)} title={title} okText={task?.kind === 'refund' ? 'Request approval' : 'Save'} confirmLoading={step.busy} onCancel={() => setTask(null)} onOk={() => form.submit()} destroyOnHidden>
        {step.problem && <Alert type="error" showIcon className="ss-gap-bottom" title={step.problem} />}
        <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={submit}>
          {task?.kind === 'apply' && <><Form.Item name="charge_id" label="Charge" rules={[{ required: true, message: 'Charge is required.' }]}><LookupInput object="service_line" filters={chargesOf('payer_id', task.credit.payer_id)} placeholder="Charge number" /></Form.Item><Amount max={task.credit.left_amount} /><Why /></>}
          {task?.kind === 'transfer' && <><Form.Item name="to_payer_id" label="Payer" rules={[{ required: true, message: 'Payer is required.' }]}><LookupInput object="payer" /></Form.Item><Amount max={task.credit.left_amount} /><Why /></>}
          {task?.kind === 'refund' && <><Amount max={task.credit.left_amount} /><Why /></>}
          {task?.kind === 'decide' && <><p>{money(task.move.amount)} to {task.credit.payer}. {task.move.by}: {task.move.reason}</p><Form.Item name="approve" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group options={[{ value: true, label: 'Approve', disabled: task.move.by_id === q.data?.me }, { value: false, label: 'Return' }]} /></Form.Item>{task.move.by_id === q.data?.me && <Typography.Paragraph type="secondary">Someone else approves a refund you asked for.</Typography.Paragraph>}{approve === false && <Form.Item name="note" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>}</>}
          {task?.kind === 'sent' && <><Form.Item name="method" label="Method" rules={[{ required: true, message: 'Method is required.' }]}><Select options={HOW} /></Form.Item><Form.Item name="sent_on" label="Date sent" rules={[{ required: true, message: 'Date sent is required.' }]}><DateInput /></Form.Item><Form.Item name="proof" label="Reference" rules={[{ required: true, whitespace: true, min: 2, message: 'Reference is required.' }]}><Input maxLength={300} placeholder="Check or confirmation number" /></Form.Item></>}
        </Form>
      </Modal>
    </>
  );
}

/** A takeback the payer put on the wrong charge. */
export function MoveTakeback({ line, payerId, onClose }: { line: { id: string; paid: number | string | null } | null; payerId: string | null; onClose: () => void }) {
  const [form] = Form.useForm(); const step = useStep(onClose); const max = Math.abs(Number(line?.paid ?? 0));
  return (
    <Modal open={Boolean(line)} title="Move takeback" okText="Move" confirmLoading={step.busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {step.problem && <Alert type="error" showIcon className="ss-gap-bottom" title={step.problem} />}
      <Form form={form} layout="vertical" requiredMark={false} preserve={false} initialValues={{ amount: max }} onFinish={(v) => line && void step.run('move_payer_takeback', { remittance_line_id: line.id, ...v }, 'Takeback moved', (f) => form.setFields(f.map((x) => ({ name: x.path, errors: [x.message] }))))}>
        <Form.Item name="charge_id" label="Charge it belongs to" rules={[{ required: true, message: 'Charge is required.' }]}><LookupInput object="service_line" filters={payerId ? chargesOf('payer_id', payerId) : undefined} placeholder="Charge number" /></Form.Item><Amount max={max} /><Why />
      </Form>
    </Modal>
  );
}

/** Takes back part of what was posted, charge by charge, with the first payment beside it. */
export function NegativePayment({ claim, lines, open, onClose }: { claim: Claim; lines: Charge[]; open: boolean; onClose: () => void }) {
  const [form] = Form.useForm(); const step = useStep(onClose); const paid = lines.filter((l) => Number(l.paid ?? 0) > 0);
  const save = (v: { amounts?: Record<string, number | null>; reference?: string; reason: string }) => { const list = Object.entries(v.amounts ?? {}).filter(([, a]) => Number(a) > 0).map(([charge_id, amount]) => ({ charge_id, amount: Number(amount) })); if (!list.length) { form.setFields([{ name: ['amounts', paid[0]?.id ?? ''], errors: ['Enter an amount for at least one charge.'] }]); return; } void step.run('post_negative_payment', { claim_id: claim.id, lines: list, reference: v.reference || null, reason: v.reason }, 'Negative payment posted', (f) => form.setFields(f.map((x) => { const m = /^lines\.(\d+)\./.exec(x.path); return { name: m ? ['amounts', list[Number(m[1])]!.charge_id] : x.path, errors: [x.message] }; }))); };
  return (
    <Modal open={open} title="Post negative payment" okText="Post" confirmLoading={step.busy} okButtonProps={{ disabled: !paid.length }} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {step.problem && <Alert type="error" showIcon className="ss-gap-bottom" title={step.problem} />}
      {!paid.length ? <Typography.Text type="secondary">No payments on this claim</Typography.Text> : <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={save}>
        {paid.map((l) => <Form.Item key={l.id} name={['amounts', l.id]} label={`${l.number} · ${formatDate(l.service_date)} · paid ${money(l.paid)}`}><InputNumber min={0} max={Number(l.paid)} precision={2} prefix="−$" className="ss-full" /></Form.Item>)}
        <Form.Item name="reference" label="Payer reference (optional)"><Input maxLength={120} /></Form.Item><Why />
      </Form>}
    </Modal>
  );
}

export function MoveBalance({ charges, open, onClose }: { charges: Charge[]; open: boolean; onClose: () => void }) {
  const [form] = Form.useForm(); const step = useStep(onClose); const to = Form.useWatch('to', form); const owed = charges.filter((l) => Number(l.balance ?? 0) > 0.004);
  return (
    <Modal open={open} title="Move balance" okText="Move" confirmLoading={step.busy} okButtonProps={{ disabled: !owed.length }} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {step.problem && <Alert type="error" showIcon className="ss-gap-bottom" title={step.problem} />}
      {!owed.length ? <Typography.Text type="secondary">No balance on this claim</Typography.Text> : <Form form={form} layout="vertical" requiredMark={false} preserve={false} initialValues={{ to: 'next_payer', charge_id: owed.length === 1 ? owed[0]!.id : undefined }} onFinish={(v) => void step.run('transfer_charge_balance', { ...v, amount: v.amount ?? null }, v.to === 'member' ? 'Balance moved to the member' : 'Claim to the next payer started', (f) => form.setFields(f.map((x) => ({ name: x.path, errors: [x.message] }))))}>
        <Form.Item name="to" label="Move to"><Radio.Group options={[{ value: 'next_payer', label: 'Next payer' }, { value: 'member', label: 'Member' }]} /></Form.Item>
        <Form.Item name="charge_id" label="Charge" rules={[{ required: true, message: 'Charge is required.' }]}><Select options={owed.map((l) => ({ value: l.id, label: `${l.number} · ${formatDate(l.service_date)} · ${money(l.balance)}` }))} /></Form.Item>
        {to === 'member' && <Form.Item name="amount" label="Amount (optional)" extra="Leave empty to move the whole balance."><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item>}<Why />
      </Form>}
    </Modal>
  );
}
