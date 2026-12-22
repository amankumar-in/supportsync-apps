// Taking a member's payment, and a receipt once it exists: give it to the member, change it or void it.
import { MailOutlined, MessageOutlined, PrinterOutlined, StopOutlined } from '@ant-design/icons';
import { Alert, App, Button, Descriptions, Drawer, Form, Input, InputNumber, Modal, Select, Space, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { agencyToday, formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { billingGet, useBilling, useBillingRefresh } from './data';
import { changeReceipt, giveReceipt, takePayment, voidReceipt, type Account, type Receipt } from './memberData';
import { errorText, Money, PickTag, ReasonModal, type ReasonRequest } from './shared';
import { DataTable } from '../../platform/DataTable';

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** New payment, or a change to a receipt not yet given to the member. */
export function PaymentModal({ open, onClose, memberId, memberName, receipt, onDone, eventId, paymentFor }: { open: boolean; onClose: () => void; memberId?: string | null; memberName?: string; receipt?: Receipt | null; onDone?: (r: Receipt) => void; /** The appointment the payment was taken at (check-in). */ eventId?: string | null; paymentFor?: string }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [byHand, setByHand] = useState(false);
  const [split, setSplit] = useState<Record<string, number>>({});
  const chosen = Form.useWatch('member_id', form) as string | undefined;
  const amount = Number(Form.useWatch('amount', form) ?? 0);
  const method = Form.useWatch('method', form) as string | undefined;
  const member = receipt?.member_id ?? chosen ?? memberId ?? null;
  const account = useBilling<Account>(['member-account', member ?? ''], member ? `/member-accounts/${member}` : null, { enabled: open && Boolean(member) });
  useEffect(() => {
    if (!open) return;
    form.resetFields(); setError(null); setSplit({});
    form.setFieldsValue(receipt ? { member_id: receipt.member_id, amount: receipt.amount, method: receipt.method, received_on: receipt.received_on, reference: receipt.reference ?? '', payment_for: receipt.payment_for, provider_id: receipt.provider_id, comment: receipt.comment ?? '' } : { member_id: memberId ?? undefined, method: 'cash', received_on: agencyToday(), payment_for: paymentFor });
    setByHand(false);
  }, [open, receipt, memberId, form, paymentFor]);
  // What this same receipt already put on a charge is given back before the new split, so it counts as still owed here.
  const lines = useMemo(() => (account.data?.lines ?? []).map((l) => ({ ...l, owes: round2(l.owes + (receipt?.applied?.find((a) => a.line_id === l.id)?.amount ?? 0)) })).filter((l) => l.owes > 0.005), [account.data, receipt]);
  const auto = useMemo(() => { let left = amount; const out: Record<string, number> = {}; for (const l of lines) { if (left <= 0.005) break; const take = round2(Math.min(left, l.owes)); out[l.id] = take; left = round2(left - take); } return out; }, [lines, amount]);
  const shown = byHand ? split : auto;
  const toCharges = round2(Object.values(shown).reduce((s, v) => s + (v || 0), 0));
  const credit = round2(amount - toCharges);
  const submit = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    if (credit < -0.005) { setError('The amounts applied to charges exceed the payment amount.'); return; }
    setBusy(true); setError(null);
    try {
      const body = { amount: v.amount, method: v.method, received_on: v.received_on, reference: v.reference || null, payment_for: v.payment_for ?? null, provider_id: v.provider_id ?? null, comment: v.comment || null, ...(byHand ? { apply: Object.entries(split).filter(([, a]) => a > 0).map(([line_id, a]) => ({ line_id, amount: a })) } : {}) };
      const saved = receipt ? await changeReceipt(receipt.id, body) : await takePayment({ member_id: member ?? v.member_id, ...(eventId ? { event_id: eventId } : {}), ...body });
      void message.success(receipt ? 'Receipt changed' : `Payment recorded · Receipt ${saved.number}`);
      refresh(); onDone?.(saved); onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onCancel={onClose} width={720} destroyOnHidden title={receipt ? `Edit receipt ${receipt.number}` : 'Take payment'} okText={receipt ? 'Save' : 'Record payment'} okButtonProps={{ loading: busy }} onOk={() => void submit()}>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false}>
        {!receipt && !memberId && <Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput object="member" /></Form.Item>}
        {(receipt || memberId) && <Typography.Paragraph><strong>{receipt?.member_name ?? memberName ?? account.data?.member.name}</strong>{account.data ? <> · Amount due {formatMoney(account.data.owes)}{account.data.unapplied_credit ? ` · Unapplied credit ${formatMoney(account.data.unapplied_credit)}` : ''}</> : null}</Typography.Paragraph>}
        <div className="bl-three">
          <Form.Item name="amount" label="Amount received" rules={[{ required: true, message: 'Amount received is required.' }, { type: 'number', min: 0.01, message: 'Enter an amount above zero.' }]}><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
          <Form.Item name="method" label="Payment method" rules={[{ required: true, message: 'Payment method is required.' }]}><Select options={[['cash', 'Cash'], ['check', 'Check'], ['money_order', 'Money order'], ['other', 'Other']].map(([value, label]) => ({ value, label }))} /></Form.Item>
          <Form.Item name="received_on" label="Date received" rules={[{ required: true, message: 'Date received is required.' }]}><DateInput /></Form.Item>
        </div>
        <div className="bl-three">
          <Form.Item name="reference" label={method === 'money_order' ? 'Money order number' : 'Check number'} rules={[{ required: method === 'check' || method === 'money_order', message: 'Enter the check or money order number.' }]}><Input maxLength={60} disabled={method === 'cash'} /></Form.Item>
          <Form.Item name="payment_for" label="Payment for"><PicklistInput picklist="receipt_for" /></Form.Item>
          <Form.Item name="provider_id" label="Provider"><UserInput /></Form.Item>
        </div>
        <Form.Item name="comment" label="Comments"><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={1000} /></Form.Item>
      </Form>
      {member && account.data && (lines.length ? (
        <section aria-label="Payment allocation">
          <div className="bl-split-head"><Typography.Text strong>Payment allocation</Typography.Text>{byHand ? <Button type="link" size="small" onClick={() => setByHand(false)}>Oldest charge first</Button> : <Button type="link" size="small" onClick={() => { setSplit(auto); setByHand(true); }}>Allocate manually</Button>}</div>
          <DataTable opens={null} size="small" rowKey="id" pagination={false} dataSource={lines} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Charge', render: (_, l) => <><span className="bl-code">{l.number}</span> {l.code ?? ''}</> },
              { title: 'Date of service', render: (_, l) => formatDate(l.service_date) },
              { title: 'Amount due', align: 'right', render: (_, l) => formatMoney(l.owes) },
              { title: 'Applied', align: 'right', width: 150, render: (_, l) => (byHand ? <InputNumber size="small" aria-label={`Amount toward ${l.number}`} prefix="$" min={0} max={l.owes} precision={2} value={split[l.id] ?? 0} onChange={(v) => setSplit((s) => ({ ...s, [l.id]: Number(v ?? 0) }))} /> : formatMoney(auto[l.id] ?? 0)) },
            ]} />
          <Typography.Paragraph type={credit < -0.005 ? 'danger' : 'secondary'} className="bl-split-foot">{credit < -0.005 ? `${formatMoney(-credit)} over the payment amount` : credit > 0.005 ? `Unapplied credit ${formatMoney(credit)}` : amount > 0 ? 'Fully applied to charges' : ''}</Typography.Paragraph>
        </section>
      ) : amount > 0 ? <Alert type="info" showIcon title="No amount due" description="The full payment is saved as unapplied credit." /> : null)}
    </Modal>
  );
}

/** One receipt: what it says, where the money went, and what can still be done with it. */
export function ReceiptDrawer({ receipt, onClose, canTake }: { receipt: Receipt | null; onClose: () => void; canTake: boolean }) {
  const { message } = App.useApp();
  const { personName, meta } = useMeta();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [current, setCurrent] = useState<Receipt | null>(receipt);
  useEffect(() => setCurrent(receipt), [receipt]);
  const r = current;
  const give = async (how: 'print' | 'email' | 'text') => {
    if (!r) return;
    setBusy(how);
    try {
      const saved = await giveReceipt(r.id, how);
      setCurrent({ ...r, ...saved, member_name: r.member_name, member_number: r.member_number });
      refresh();
      if (how === 'print') { const { print } = await billingGet<{ print: string }>(`/receipts/${r.id}/text`); printReceipt(meta.agency.name, r, print); } else void message.success(how === 'text' ? 'Text queued for the member' : 'Email queued for the member');
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); }
  };
  return (
    <Drawer open={Boolean(r)} onClose={onClose} size={560} destroyOnHidden title={r ? `Receipt ${r.number}` : ''} extra={r && <PickTag list="receipt_status" value={r.status} />}>
      {r && (
        <div className="bl-stack">
          {r.status === 'voided' && <Alert type="warning" showIcon title={`Voided ${r.voided_at ? formatDateTime(r.voided_at) : ''}`} description={r.void_reason ?? undefined} />}
          <Descriptions size="small" column={2} items={[
            { key: 'm', label: 'Member', children: `${r.member_name}${r.member_number ? ` (${r.member_number})` : ''}` },
            { key: 'a', label: 'Amount', children: <Money value={r.amount} strong /> },
            { key: 'd', label: 'Date received', children: formatDate(r.received_on) },
            { key: 'h', label: 'Payment method', children: <><PickTag list="receipt_method" value={r.method} />{r.reference ? ` ${r.reference}` : ''}</> },
            { key: 'f', label: 'Payment for', children: r.payment_for ? <PickTag list="receipt_for" value={r.payment_for} /> : '—' },
            { key: 't', label: 'Received by', children: r.received_by ? personName(r.received_by) : '—' },
            ...(r.comment ? [{ key: 'c', label: 'Comments', span: 2, children: r.comment }] : []),
          ]} />
          <section aria-label="Payment allocation">
            <Typography.Title level={5}>Payment allocation</Typography.Title>
            <ul className="bl-ready-list">
              {(r.applied ?? []).map((a) => <li key={a.line_id}>{formatMoney(a.amount)} to charge <span className="bl-code">{a.number}</span></li>)}
              {r.unapplied > 0.005 && <li>{formatMoney(r.unapplied)} unapplied credit</li>}
              {!(r.applied ?? []).length && !(r.unapplied > 0.005) && <li>None: receipt voided</li>}
            </ul>
          </section>
          {(r.deliveries ?? []).length > 0 && (
            <section aria-label="Delivery history">
              <Typography.Title level={5}>Delivery history</Typography.Title>
              <ul className="bl-ready-list">{(r.deliveries ?? []).map((d) => <li key={d.at}>{d.how === 'print' ? 'Printed' : d.how === 'text' ? 'Texted' : 'Emailed'} · {formatDateTime(d.at)}{d.by_name ? ` · ${d.by_name}` : ''}</li>)}</ul>
            </section>
          )}
          {canTake && r.status !== 'voided' && (
            <>
              <Space wrap>
                <Button type="primary" icon={<PrinterOutlined />} loading={busy === 'print'} onClick={() => void give('print')}>Print</Button>
                <Button icon={<MessageOutlined />} loading={busy === 'text'} onClick={() => void give('text')}>Send text</Button>
                <Button icon={<MailOutlined />} loading={busy === 'email'} onClick={() => void give('email')}>Send email</Button>
                {r.status === 'open' && <Button onClick={() => setEditing(true)}>Edit</Button>}
                <Button danger icon={<StopOutlined />} onClick={() => setReason({ title: `Void receipt ${r.number}?`, okText: 'Void receipt', danger: true, about: 'Voiding reverses every ledger entry the receipt made. The receipt number is kept. To return money to the member, issue a refund instead.', onSubmit: async (why) => { const saved = await voidReceipt(r.id, why); setCurrent({ ...r, ...saved, member_name: r.member_name, member_number: r.member_number }); refresh(); void message.success('Receipt voided'); } })}>Void</Button>
              </Space>
              <Typography.Text type="secondary">{r.status === 'open' ? 'You can edit the receipt until it is printed or sent.' : 'The receipt was issued and can’t be edited.'}</Typography.Text>
            </>
          )}
          <PaymentModal open={editing} onClose={() => setEditing(false)} receipt={r} onDone={(saved) => setCurrent({ ...r, ...saved, member_name: r.member_name, member_number: r.member_number })} />
          <ReasonModal request={reason} onClose={() => setReason(null)} />
        </div>
      )}
    </Drawer>
  );
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Opens the receipt in a print window: the agency, the member's name, the amount and how it was paid. No service detail. */
function printReceipt(agency: string, r: Receipt, words: string) {
  const w = window.open('', '_blank', 'width=520,height=640');
  if (!w) return;
  const rows = [['Receipt', r.number], ['Date received', dayjs(r.received_on).format('MMM D, YYYY')], ['Received from', r.member_name], ['Amount', formatMoney(r.amount)], ['Payment method', `${r.method.replace('_', ' ')}${r.reference ? ` ${r.reference}` : ''}`]];
  w.document.write(`<!doctype html><title>${esc(r.number)}</title><body><h2>${esc(agency)}</h2><table>${rows.map(([k, v]) => `<tr><th align="left">${esc(k!)}</th><td>${esc(v!)}</td></tr>`).join('')}</table><p>${esc(words.split('\n\n').slice(1).join(' '))}</p></body>`);
  w.document.close(); w.focus(); w.print();
}

