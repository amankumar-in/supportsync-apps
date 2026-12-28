// Taking a member's payment, and a receipt once it exists: give it to the member, change it or void it.
// Precedent: patient payments and receipts in Tebra: the amount goes to the oldest charge first, and a person can place it otherwise.
import { Button, Drawer, Form, Input, InputNumber, type FormInstance } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Facts, MoreActions, Nothing, Notice, Section } from '../../ui/Page';
import { useBilling } from './data';
import { changeReceipt, giveReceipt, HOW_LABEL, takePayment, voidReceipt, type Account, type OwedLine, type Receipt, type Receipts } from './memberData';
import { DateRange, openPaper, PickFilter, SearchBox, Toolbar, useDone, type Filters } from './memberShared';
import { count, errorText, FormDialog, FormError, LoadError, Money, money, paths, PickTag, ReasonModal, required, usePickLabel, type ReasonRequest } from './shared';

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const METHODS = [{ value: 'cash', label: 'Cash' }, { value: 'check', label: 'Check' }, { value: 'money_order', label: 'Money order' }, { value: 'other', label: 'Other' }];
interface PayForm { member_id?: string; amount: number; method: string; received_on: string; reference?: string; payment_for?: string | null; provider_id?: string | null; comment?: string }

/** New payment, or a change to a receipt not yet given to the member. */
export function PaymentModal({ open, onClose, memberId, memberName, receipt, onDone, eventId, paymentFor }: { open: boolean; onClose: () => void; memberId?: string | null; memberName?: string; receipt?: Receipt | null; onDone?: (r: Receipt) => void; /** The appointment the payment was taken at (check-in). */ eventId?: string | null; paymentFor?: string }) {
  const done = useDone(); const [split, setSplit] = useState<Record<string, number> | null>(null); if (!open) return null; const close = () => { setSplit(null); onClose(); };
  return (
    <FormDialog<PayForm> wide title={receipt ? `Edit ${receipt.number}` : 'Take payment'} ok={receipt ? 'Save receipt' : 'Record payment'} about={receipt?.member_name ?? memberName} onClose={close}
      initial={receipt ? { member_id: receipt.member_id, amount: receipt.amount, method: receipt.method, received_on: receipt.received_on, reference: receipt.reference ?? undefined, payment_for: receipt.payment_for, provider_id: receipt.provider_id, comment: receipt.comment ?? undefined } : { member_id: memberId ?? undefined, received_on: agencyToday(), payment_for: paymentFor }}
      onSave={async (v) => {
        if (split && round2(Object.values(split).reduce((s, a) => s + a, 0)) > v.amount + 0.005) throw new Error('The amount applied to charges is more than the amount received.');
        const body = { amount: v.amount, method: v.method, received_on: v.received_on, reference: (v.method !== 'cash' && v.reference?.trim()) || null, payment_for: v.payment_for ?? null, provider_id: v.provider_id ?? null, comment: v.comment?.trim() || null, ...(split ? { apply: Object.entries(split).filter(([, a]) => a > 0).map(([line_id, amount]) => ({ line_id, amount })) } : {}) };
        const saved = await done(receipt ? changeReceipt(receipt.id, body) : takePayment({ member_id: memberId ?? v.member_id, ...(eventId ? { event_id: eventId } : {}), ...body }), (r) => (receipt ? 'Receipt saved' : `Payment recorded, receipt ${r.number}`)); onDone?.(saved);
      }}>
      {(form) => <>
        {!receipt && !memberId && <Form.Item name="member_id" label="Member" rules={[required('Member')]}><LookupInput object="member" /></Form.Item>}
        <div className="bl-form-row"><Form.Item name="amount" label="Amount received" rules={[{ required: true, message: 'Amount received is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} precision={2} /></Form.Item><Form.Item name="received_on" label="Date received" rules={[required('Date received')]}><DateInput what="Date received" max="today" /></Form.Item></div>
        <Form.Item name="method" label="Payment method" rules={[required('Payment method')]}><Choose options={METHODS} /></Form.Item>
        <Form.Item noStyle dependencies={['method']}>{(f) => { const m = f.getFieldValue('method') as string | undefined; if (!m || m === 'cash') return null; const words = m === 'money_order' ? 'Money order number' : m === 'check' ? 'Check number' : 'Reference'; return <Form.Item name="reference" label={words} rules={m === 'other' ? undefined : [required(words)]}><Input maxLength={60} /></Form.Item>; }}</Form.Item>
        <div className="bl-form-row"><Form.Item name="payment_for" label="Payment for"><PicklistInput picklist="receipt_for" /></Form.Item><Form.Item name="provider_id" label="Provider"><UserInput /></Form.Item></div>
        <Form.Item name="comment" label="Comment"><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={1000} /></Form.Item>
        <Allocation form={form} receipt={receipt ?? null} split={split} onSplit={setSplit} />
      </>}
    </FormDialog>
  );
}
/** Where the money goes: the oldest charge first, as the server does it, or placed by hand. */
function Allocation({ form, receipt, split, onSplit }: { form: FormInstance<PayForm>; receipt: Receipt | null; split: Record<string, number> | null; onSplit: (s: Record<string, number> | null) => void }) {
  const member = Form.useWatch('member_id', { form, preserve: true }) as string | undefined; const amount = Number(Form.useWatch('amount', form) ?? 0);
  const account = useBilling<Account>(['member-account', member ?? ''], member ? `/member-accounts/${member}` : null, { enabled: Boolean(member) });
  // What this same receipt already put on a charge is given back before the new split, so it counts as still owed here.
  const lines = useMemo(() => (account.data?.lines ?? []).map((l) => ({ ...l, owes: round2(l.owes + (receipt?.applied?.find((a) => a.line_id === l.id)?.amount ?? 0)) })).filter((l) => l.owes > 0.005), [account.data, receipt]);
  const auto = useMemo(() => { let left = amount; const out: Record<string, number> = {}; for (const l of lines) { if (left <= 0.005) break; const take = round2(Math.min(left, l.owes)); out[l.id] = take; left = round2(left - take); } return out; }, [lines, amount]);
  if (!member) return null; if (account.error) return <FormError>{errorText(account.error)}</FormError>; if (!account.data) return null;
  if (!lines.length) return account.data.no_credit ? <Notice of={[{ tone: 'bad', title: 'No payment can be taken from this member', why: `Nothing is owed. ${account.data.no_credit}` }]} /> : <p className="bl-under">Nothing is owed. The payment is kept as credit.</p>;
  const shown = split ?? auto; const credit = round2(amount - Object.values(shown).reduce((s, v) => s + (v || 0), 0));
  return (
    <Section title="Applied to charges" extra={split ? <Button size="small" type="text" onClick={() => onSplit(null)}>Oldest charge first</Button> : <Button size="small" type="text" onClick={() => onSplit(auto)}>Apply manually</Button>}>
      <DataTable<OwedLine> opens={null} size="small" rowKey="id" pagination={false} dataSource={lines} scroll={{ x: 'max-content' }} cards={['Service', 'Balance due', 'Applies to']} columns={[
        { title: 'Charge', key: 'c', render: (_, l) => <><b>{l.number}</b>{l.opening && <span className="bl-under">Opening balance</span>}</> }, { title: 'Service', key: 's', render: (_, l) => <span className="ss-keep">{formatDate(l.service_date)}</span> }, { title: 'Balance due', key: 'o', align: 'right', render: (_, l) => money(l.owes) },
        { title: 'Applies to', key: 'p', align: 'right', render: (_, l) => (split ? <InputNumber size="small" aria-label={`Amount for ${l.number}`} prefix="$" min={0} max={l.owes} precision={2} data-wrong="empty" value={split[l.id] ?? 0} onChange={(v) => onSplit({ ...split, [l.id]: Number(v ?? 0) })} /> : money(auto[l.id] ?? 0)) },
      ]} />
      {credit < -0.005 ? <FormError>{money(-credit)} more is applied to charges than was received.</FormError> : credit > 0.005 ? (account.data.no_credit ? <FormError>{money(credit)} is more than is owed. {account.data.no_credit}</FormError> : <p className="bl-under">{money(credit)} is kept as credit.</p>) : null}
    </Section>
  );
}

/** One receipt: what it says, where the money went, and what can still be done with it. */
export function ReceiptPanel({ receipt, onClose, canTake }: { receipt: Receipt; onClose: () => void; canTake: boolean }) {
  const { personName } = useMeta(); const done = useDone(); const pick = usePickLabel(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [editing, setEditing] = useState(false); const [reason, setReason] = useState<ReasonRequest | null>(null); const [r, setR] = useState(receipt);
  const keep = (saved: Receipt) => setR({ ...r, ...saved, member_name: r.member_name, member_number: r.member_number });
  const give = async (how: 'print' | 'email' | 'text') => {
    setBusy(true); setError(null);
    try { keep(await done(giveReceipt(r.id, how), (x) => { const waits = x.deliveries?.at(-1)?.waits; return how === 'print' ? 'Receipt printed' : `${how === 'text' ? 'Text' : 'Email'} sent${waits ? `. ${waits}` : ''}`; })); if (how === 'print') openPaper(`/receipts/${r.id}/pdf`); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const voidIt = () => setReason({ title: `Void ${r.number}`, okText: 'Void receipt', danger: true, about: 'Use for a receipt created by mistake. The payment is removed from the account and the receipt number is kept. To return money, record a refund.', onSubmit: async (why) => keep(await done(voidReceipt(r.id, why), 'Receipt voided')) });
  return (
    <Drawer open size={640} onClose={onClose} title={<span className="bl-row">Receipt {r.number}<PickTag list="receipt_status" value={r.status} /></span>} extra={canTake && r.status !== 'voided' && <div className="bl-row"><MoreActions items={[{ key: 't', label: 'Send by text', disabled: busy, onClick: () => void give('text') }, { key: 'e', label: 'Send by email', disabled: busy, onClick: () => void give('email') }, ...(r.status === 'open' ? [{ key: 'c', label: 'Edit receipt', onClick: () => setEditing(true) }] : []), { type: 'divider' as const }, { key: 'v', label: 'Void receipt', danger: true, onClick: voidIt }]} /><Button type="primary" loading={busy} onClick={() => void give('print')}>Print</Button></div>}>
      <Notice of={[error && { tone: 'bad', title: error }, r.status === 'voided' && { tone: 'info', title: `Voided${r.voided_at ? ` ${formatDateTime(r.voided_at)}` : ''}`, why: r.void_reason }]} />
      <Facts items={[['Member', <Link key="m" to={paths.memberAccount(r.member_id)}>{r.member_name}</Link>], ['Amount', <Money key="a" value={r.amount} strong />], ['Date received', formatDate(r.received_on)], ['Payment method', [pick('receipt_method', r.method), r.reference].filter(Boolean).join(' ')], r.payment_for && ['Payment for', pick('receipt_for', r.payment_for)], ['Received by', r.received_by ? personName(r.received_by) : 'Paid online'], r.provider_id && ['Provider', personName(r.provider_id)], r.comment && ['Comment', r.comment]]} />
      {r.status !== 'voided' && <Section title="Payment allocation"><Facts items={[...(r.applied ?? []).map((a): [ReactNode, ReactNode] => [a.number.startsWith('TX-') ? `Opening balance ${a.number}` : <Link key={a.line_id} to={`${paths.charges}?tab=all&charge=${a.line_id}`}>{a.number}</Link>, money(a.amount)]), r.unapplied > 0.005 && ['Credit', money(r.unapplied)]]} /></Section>}
      {(r.deliveries ?? []).length > 0 && <Section title="Given to the member"><Facts items={(r.deliveries ?? []).map((d) => [HOW_LABEL[d.how] ?? d.how, `${formatDateTime(d.at)}${d.by_name ? `, ${d.by_name}` : ''}`])} /></Section>}
      {editing && <PaymentModal open onClose={() => setEditing(false)} receipt={r} memberId={r.member_id} onDone={keep} />}
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </Drawer>
  );
}
export function ReceiptTable({ rows, loading, onOpen, own, empty }: { rows: Receipt[]; loading?: boolean; onOpen: (r: Receipt) => void; own?: boolean; empty: string }) {
  const { personName } = useMeta(); const pick = usePickLabel();
  return (
    <DataTable<Receipt> className="pg-rows" opens={{ run: onOpen }} rowKey="id" loading={loading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Receipt', 'Received', 'Amount', 'Status']} pagination={{ pageSize: own ? 10 : 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'receipt') }} locale={{ emptyText: <Nothing sign={own ? undefined : 'check'} title={empty} /> }} columns={[
      ...(own ? [] : [{ title: 'Member', key: 'm', render: (_: unknown, r: Receipt) => <b className="ss-keep">{r.member_name}</b> }]), { title: 'Receipt', key: 'n', render: (_, r) => (own ? <b className="ss-keep">{r.number}</b> : r.number) }, { title: 'Received', key: 'd', render: (_, r) => <span className="ss-keep">{formatDate(r.received_on)}</span> }, { title: 'Payment method', key: 'h', render: (_, r) => [pick('receipt_method', r.method), r.reference].filter(Boolean).join(' ') },
      ...(own ? [] : [{ title: 'Received by', key: 'b', render: (_: unknown, r: Receipt) => (r.received_by ? personName(r.received_by) : 'Paid online') }]), { title: 'Status', key: 's', render: (_, r) => <PickTag list="receipt_status" value={r.status} /> }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} strong muted={r.status === 'voided'} /> },
    ]} />
  );
}

export function ReceiptsTab({ filters, canTake }: { filters: Filters; canTake: boolean }) {
  const [open, setOpen] = useState<Receipt | null>(null); const { picklist } = useMeta(); const asked = new URLSearchParams(); for (const k of ['q', 'status', 'method', 'from', 'to']) { const v = filters.get(k); if (v) asked.set(k, v); }
  const q = useBilling<Receipts>(['receipts', asked.toString()], `/receipts${asked.size ? `?${asked}` : ''}`, { keep: true }); const options = (list: string) => (picklist(list)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  return (
    <>
      <Toolbar on={['status', 'method', 'from'].filter((k) => filters.get(k)).length} search={<SearchBox filters={filters} placeholder="Receipt, check or member" label="Search receipts" />}>
        <DateRange filters={filters} words="Received" label="Date received" /><PickFilter filters={filters} name="method" label="Payment method" options={options('receipt_method')} /><PickFilter filters={filters} name="status" label="Status" options={options('receipt_status')} />
      </Toolbar>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load receipts" /> : <>
        {q.data && q.data.count > 0 && <div className="bl-totals ss-gap-bottom"><Facts items={[['Receipts', formatNumber(q.data.count)], ['Total received', money(q.data.total)]]} /></div>}
        <ReceiptTable rows={q.data?.receipts ?? []} loading={q.isLoading} onOpen={setOpen} empty={asked.size ? 'Nothing found' : 'No receipts yet'} />
      </>}
      {open && <ReceiptPanel receipt={open} onClose={() => setOpen(null)} canTake={canTake} />}
    </>
  );
}
