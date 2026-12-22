// Card and bank payments: the online payment log, and for one member the ways to pay by card, the cards on file and
// the automatic payment plan. No card number is ever typed into SupportSync: a payment happens on the processor's page.
import { CopyOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Form, Input, InputNumber, Modal, Select, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { agencyToday, formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { billingPost, useBilling, useBillingRefresh } from './data';
import type { Account, PayLog, PayRow, PaySetup } from './memberData';
import { copyText, errorText, Loaded, Money, NothingHere, PickTag, ReasonModal, type ReasonRequest } from './shared';
import { DataTable } from '../../platform/DataTable';

const FREQUENCY: Record<string, string> = { weekly: 'every week', biweekly: 'every two weeks', monthly: 'every month' };

export function PaymentLogTab() {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [text, setText] = useState(''); const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refund, setRefund] = useState<PayRow | null>(null);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const search = new URLSearchParams(); if (q) search.set('q', q); if (status) search.set('status', status); if (from) search.set('from', from); if (to) search.set('to', to);
  const query = useBilling<PayLog>(['pay-log', search.toString()], `/payments/log${search.size ? `?${search}` : ''}`, { keep: true });
  const run = async (key: string, work: () => Promise<unknown>, done: string) => { setBusy(key); try { await work(); refresh(); void message.success(done); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  return (
    <Loaded query={query} rows={6} title="Could not load payment log">
      {(log) => (
        <div className="bl-stack">
          <Alert type={log.processor.test ? 'warning' : 'info'} showIcon title={`Card processor: ${log.processor.label}`} description={log.processor.detail} />
          <Card size="small" title="Card and bank payments">
            <div className="bl-filter-row">
              <Input.Search allowClear className="bl-filter-grow" placeholder="Payment number, processor reference, or member" aria-label="Search payments" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />
              <Select allowClear placeholder="Status" aria-label="Status" className="bl-route-payer" value={status} onChange={setStatus} options={[['pending', 'Pending'], ['succeeded', 'Paid'], ['failed', 'Failed'], ['partly_refunded', 'Partly refunded'], ['refunded', 'Refunded']].map(([value, label]) => ({ value, label }))} />
              <label className="bl-code-on">From <DateInput value={from ?? undefined} onChange={(d) => setFrom((d as string | null) ?? null)} /></label>
              <label className="bl-code-on">To <DateInput value={to ?? undefined} onChange={(d) => setTo((d as string | null) ?? null)} /></label>
            </div>
            <Typography.Paragraph type="secondary">All: {log.totals.all.count.toLocaleString()} ({formatMoney(log.totals.all.amount)}) · Paid: {log.totals.succeeded.count.toLocaleString()} ({formatMoney(log.totals.succeeded.amount)}) · Failed: {log.totals.failed.count.toLocaleString()} ({formatMoney(log.totals.failed.amount)})</Typography.Paragraph>
            {log.transactions.length ? (
              <DataTable<PayRow> opens={null} size="small" rowKey="id" dataSource={log.transactions} pagination={log.transactions.length > 50 ? { pageSize: 50 } : false} scroll={{ x: 'max-content' }}
                expandable={{ rowExpandable: (t) => Boolean(t.failure_reason || t.post_problem || t.refund_status), expandedRowRender: (t) => (
                  <ul className="bl-ready-list">
                    {t.failure_reason && <li>{t.failure_reason}</li>}
                    {t.post_problem && <li>Not posted: {t.post_problem}</li>}
                    {t.refund_status && <li>Refund {formatMoney(t.refund_amount)} · <PickTag list="refund_status" value={t.refund_status} /> {t.refund_reason}{t.refund_reference ? ` · Processor reference ${t.refund_reference}` : ''}</li>}
                  </ul>
                ) }}
                columns={[
                  { title: 'Date and time', render: (_, t) => formatDateTime(t.started_at) },
                  { title: 'Payment', render: (_, t) => <span className="bl-code">{t.number}</span> },
                  { title: 'Member', dataIndex: 'member_name' },
                  { title: 'Source', render: (_, t) => <PickTag list="pay_source" value={t.source} /> },
                  { title: 'Amount due', align: 'right', render: (_, t) => formatMoney(t.amount_due) },
                  { title: 'Received', align: 'right', render: (_, t) => (t.received ? <Money value={t.received} strong /> : <Typography.Text type="secondary">{formatMoney(t.amount)} requested</Typography.Text>) },
                  { title: 'Posted', align: 'right', render: (_, t) => formatMoney(t.posted) },
                  { title: 'Unapplied', align: 'right', render: (_, t) => (t.to_apply ? <Tag color="orange" variant="filled">{formatMoney(t.to_apply)}</Tag> : formatMoney(0)) },
                  { title: 'Transaction number', render: (_, t) => <>{t.processor_reference ?? ''}{t.method_label ? <Typography.Text type="secondary"> {t.method_label}</Typography.Text> : null}</> },
                  { title: 'Status', render: (_, t) => <><PickTag list="pay_status" value={t.status} />{t.refunded_amount ? <Typography.Text type="secondary"> {formatMoney(t.refunded_amount)} refunded</Typography.Text> : null}</> },
                  { title: '', render: (_, t) => (
                    <Space size={4} wrap>
                      {log.can_take && t.to_apply > 0 && <Button size="small" loading={busy === `p${t.id}`} onClick={() => void run(`p${t.id}`, () => billingPost(`/payments/${t.id}/post`), 'Payment posted')}>Post payment</Button>}
                      {log.can_take && ['succeeded', 'partly_refunded'].includes(t.status) && t.refund_status !== 'requested' && <Button size="small" onClick={() => setRefund(t)}>Refund</Button>}
                      {log.can_approve && t.refund_status === 'requested' && (t.refund_requested_by === log.me ? <Typography.Text type="secondary">Pending second approver</Typography.Text> : (
                        <>
                          <Button size="small" type="primary" loading={busy === `a${t.id}`} onClick={() => void run(`a${t.id}`, () => billingPost(`/payments/${t.id}/refund/decide`, { approve: true }), 'Refund approved')}>Approve refund</Button>
                          <Button size="small" onClick={() => setReason({ title: 'Deny refund?', okText: 'Deny refund', onSubmit: async (why) => { await billingPost(`/payments/${t.id}/refund/decide`, { approve: false, note: why }); refresh(); } })}>Deny refund</Button>
                        </>
                      ))}
                    </Space>
                  ) },
                ]} />
            ) : <NothingHere text={search.size ? 'No matching payments' : 'No card or bank payments'} />}
          </Card>
          <RefundModal row={refund} onClose={() => setRefund(null)} />
          <ReasonModal request={reason} onClose={() => setReason(null)} />
        </div>
      )}
    </Loaded>
  );
}

function RefundModal({ row, onClose }: { row: PayRow | null; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = row ? Math.round((row.amount - row.refunded_amount) * 100) / 100 : 0;
  const submit = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v || !row) return;
    setBusy(true); setError(null);
    try { await billingPost(`/payments/${row.id}/refund`, { amount: v.amount, reason: v.reason }); refresh(); void message.success('Refund requested. A second person must approve it.'); onClose(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(row)} onCancel={onClose} destroyOnHidden title={row ? `Refund ${row.number}` : ''} okText="Request refund" okButtonProps={{ loading: busy }} onOk={() => void submit()} afterOpenChange={(o) => { if (o) { setError(null); form.setFieldsValue({ amount: left, reason: '' }); } }}>
      <Typography.Paragraph type="secondary">A second person must approve the refund. Maximum refund: {formatMoney(left)}.</Typography.Paragraph>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="amount" label="Refund amount" rules={[{ required: true, message: 'Refund amount is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} max={left} precision={2} /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}

/** In a member's account: pay by card, cards on file and the payment plan. */
export function CardSection({ account }: { account: Account }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const memberId = account.member.id;
  const query = useBilling<PaySetup>(['pay-setup', memberId], `/member-accounts/${memberId}/payment-setup`);
  const [busy, setBusy] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; test: boolean; number: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const run = async (key: string, work: () => Promise<unknown>, done?: string) => { setBusy(key); try { await work(); refresh(); if (done) void message.success(done); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  return (
    <section aria-label="Card payments">
      <Typography.Title level={5}>Card payments</Typography.Title>
      <Loaded query={query} rows={2} title="Could not load card payments">
        {(setup) => {
          if (!setup.processor.connected) return <Typography.Text type="secondary">{setup.processor.detail}</Typography.Text>;
          const active = setup.methods.filter((m) => m.status === 'active');
          const plan = setup.plans.find((p) => ['active', 'paused'].includes(p.status));
          const owes = Math.max(0, account.balance);
          return (
            <div className="bl-stack-tight">
              {setup.processor.test && <Alert type="warning" showIcon title="Test processor" description="The test processor moves no money." />}
              {setup.can_take && (
                <Space wrap>
                  <Button disabled={!owes} loading={busy === 'link'} onClick={() => void run('link', async () => { const made = await billingPost<{ url: string; test: boolean; number: string }>('/payments/start', { member_id: memberId, amount: owes, source: 'staff' }); setLink(made); })}>Create payment link</Button>
                  <Button disabled={!owes} loading={busy === 'text'} onClick={() => void run('text', () => billingPost('/payments/text-link', { member_id: memberId }), 'Payment link texted')}>Text payment link</Button>
                  {active.length > 0 && <Button disabled={!owes} loading={busy === 'charge'} onClick={() => void run('charge', async () => { const t = await billingPost<{ status: string; failure_reason?: string }>('/payments/charge', { member_id: memberId, method_id: active[0]!.id, amount: owes, source: 'phone' }); if (t.status !== 'succeeded') throw new Error(t.failure_reason ?? 'The card was declined.'); }, 'Card on file charged')}>Charge {active[0]!.label} {formatMoney(owes)}</Button>}
                  <Button onClick={() => setAdding(true)}>Add card on file</Button>
                  {active.length > 0 && !plan && <Button disabled={!owes} onClick={() => setPlanning(true)}>Set up payment plan</Button>}
                </Space>
              )}
              {setup.methods.length > 0 && (
                <ul className="bl-ready-list">
                  {setup.methods.map((m) => (
                    <li key={m.id}>{m.label} · {m.status === 'active' ? <>On file since {formatDate(m.consent_at)} · Consent: {m.consent_how}</> : <>Removed {m.removed_at ? formatDate(m.removed_at) : ''}{m.removed_reason ? ` · ${m.removed_reason}` : ''}</>}
                      {m.status === 'active' && setup.can_take && <Button type="link" size="small" onClick={() => setReason({ title: `Remove ${m.label}?`, okText: 'Remove card', about: 'The card can’t be charged again, and any payment plan that uses it ends.', onSubmit: async (why) => { await billingPost(`/payment-methods/${m.id}/remove`, { reason: why }); refresh(); } })}>Remove</Button>}
                    </li>
                  ))}
                </ul>
              )}
              {setup.plans.map((p) => (
                <Alert key={p.id} type={p.status === 'paused' ? 'warning' : 'info'} showIcon
                  title={<>{p.number} · {formatMoney(p.installment)} {FREQUENCY[p.frequency] ?? p.frequency} · {formatMoney(p.paid)} of {formatMoney(p.total)} paid <PickTag list="plan_status" value={p.status} /></>}
                  description={<>{p.status === 'active' && (p.retry_on ? `Failed payments: ${p.failed_tries} · Next retry: ${formatDate(p.retry_on)}` : `Next payment: ${p.next_due ? formatDate(p.next_due) : ''}`)}{p.status === 'paused' && 'Paused after failed retries. Resume the plan when the card is fixed.'}{p.end_reason && ['completed', 'cancelled'].includes(p.status) ? p.end_reason : ''}
                    {setup.can_take && ['active', 'paused'].includes(p.status) && <> <Button type="link" size="small" onClick={() => setReason({ title: `Stop ${p.number}?`, okText: 'Stop plan', onSubmit: async (why) => { await billingPost(`/payment-plans/${p.id}/end`, { reason: why }); refresh(); } })}>Stop plan</Button></>}
                    {setup.can_take && p.status === 'paused' && <Button type="link" size="small" loading={busy === 'resume'} onClick={() => void run('resume', () => billingPost(`/payment-plans/${p.id}/resume`), 'Plan resumed')}>Resume plan</Button>}</>} />
              ))}
              <Modal open={Boolean(link)} onCancel={() => setLink(null)} footer={<Button onClick={() => setLink(null)}>Close</Button>} title={`Payment link ${link?.number ?? ''}`} destroyOnHidden>
                <Typography.Paragraph>The payment posts to the account after the processor confirms it.</Typography.Paragraph>
                <Input readOnly value={link?.url ?? ''} aria-label="Payment link" addonAfter={<Button type="text" size="small" icon={<CopyOutlined />} aria-label="Copy link" onClick={() => void copyText(link?.url ?? '').then((ok) => ok && message.success('Copied'))} />} />
                <Space className="bl-gap-top"><Button type="primary" href={link?.url} target="_blank" rel="noreferrer">Open payment page</Button></Space>
              </Modal>
              <AddCardModal open={adding} onClose={() => setAdding(false)} memberId={memberId} setup={setup} />
              <PlanModal open={planning} onClose={() => setPlanning(false)} memberId={memberId} methods={active} owes={owes} retryDays={setup.retry_days} />
              <ReasonModal request={reason} onClose={() => setReason(null)} />
            </div>
          );
        }}
      </Loaded>
    </section>
  );
}

function AddCardModal({ open, onClose, memberId, setup }: { open: boolean; onClose: () => void; memberId: string; setup: PaySetup }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true); setError(null);
    try { await billingPost(`/member-accounts/${memberId}/methods`, { consented: Boolean(v.consented), consent_how: v.consent_how, decline: Boolean(v.decline) }); refresh(); void message.success('Card added on file'); onClose(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onCancel={onClose} destroyOnHidden title="Add card on file" okText="Add card on file" okButtonProps={{ loading: busy }} onOk={() => void submit()} afterOpenChange={(o) => { if (o) { setError(null); form.resetFields(); } }}>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      {setup.processor.test ? <Alert type="warning" showIcon className="ss-gap-bottom" title="Test processor" description="The test processor moves no money." /> : <Alert type="info" showIcon className="ss-gap-bottom" title="Card numbers are entered on the processor’s page only" />}
      <Typography.Paragraph>Consent statement</Typography.Paragraph>
      <blockquote className="bl-quote">{setup.consent.card}</blockquote>
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="consented" valuePropName="checked" rules={[{ validator: async (_, v) => { if (!v) throw new Error('Member consent is required.'); } }]}><Checkbox>Member consented</Checkbox></Form.Item>
        <Form.Item name="consent_how" label="Consent method" rules={[{ required: true, whitespace: true, message: 'Consent method is required.' }]}><Input maxLength={200} placeholder="In person, signed form, or phone" /></Form.Item>
        {setup.processor.test && <Form.Item name="decline" valuePropName="checked"><Checkbox>Test card that declines</Checkbox></Form.Item>}
      </Form>
    </Modal>
  );
}

function PlanModal({ open, onClose, memberId, methods, owes, retryDays }: { open: boolean; onClose: () => void; memberId: string; methods: PaySetup['methods']; owes: number; retryDays: number[] }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [words, setWords] = useState('');
  const total = Form.useWatch('total', form) as number | undefined; const installment = Form.useWatch('installment', form) as number | undefined;
  const frequency = Form.useWatch('frequency', form) as string | undefined; const start = Form.useWatch('start_date', form) as string | undefined;
  useEffect(() => {
    if (!open || !total || !installment || !frequency || !start) return;
    let live = true;
    billingPost<{ text: string }>('/payment-plans/consent-text', { total, installment, frequency, start_date: start }).then((r) => { if (live) setWords(r.text); }).catch(() => { if (live) setWords(''); });
    return () => { live = false; };
  }, [open, total, installment, frequency, start]);
  const count = total && installment ? Math.ceil(total / installment) : 0;
  const submit = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true); setError(null);
    try { await billingPost(`/member-accounts/${memberId}/plans`, { method_id: v.method_id, total: v.total, installment: v.installment, frequency: v.frequency, start_date: v.start_date, consented: Boolean(v.consented) }); refresh(); void message.success('Payment plan started'); onClose(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onCancel={onClose} width={640} destroyOnHidden title="Set up payment plan" okText="Start plan" okButtonProps={{ loading: busy }} onOk={() => void submit()} afterOpenChange={(o) => { if (o) { setError(null); setWords(''); form.setFieldsValue({ method_id: methods[0]?.id, total: owes, installment: undefined, frequency: 'monthly', start_date: agencyToday(), consented: false }); } }}>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="method_id" label="Card on file" rules={[{ required: true }]}><Select options={methods.map((m) => ({ value: m.id, label: m.label }))} /></Form.Item>
        <div className="bl-two">
          <Form.Item name="total" label="Total" extra={`Amount due ${formatMoney(owes)}`} rules={[{ required: true, message: 'Total is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} max={owes} precision={2} /></Form.Item>
          <Form.Item name="installment" label="Installment amount" rules={[{ required: true, message: 'Installment amount is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} precision={2} /></Form.Item>
          <Form.Item name="frequency" label="Frequency" rules={[{ required: true }]}><Select options={Object.entries(FREQUENCY).map(([value, label]) => ({ value, label: label.charAt(0).toUpperCase() + label.slice(1) }))} /></Form.Item>
          <Form.Item name="start_date" label="First payment date" rules={[{ required: true, message: 'First payment date is required.' }]}><DateInput /></Form.Item>
        </div>
        {count > 0 && <Typography.Paragraph type="secondary">{count} payment{count === 1 ? '' : 's'}. A failed payment is retried after {retryDays.join(' and ')} {retryDays.length === 1 && retryDays[0] === 1 ? 'day' : 'days'}, then the plan pauses.</Typography.Paragraph>}
        {words && <><Typography.Paragraph>Consent statement</Typography.Paragraph><blockquote className="bl-quote">{words}</blockquote></>}
        <Form.Item name="consented" valuePropName="checked" rules={[{ validator: async (_, v) => { if (!v) throw new Error('Member consent is required.'); } }]}><Checkbox>Member consented to this schedule</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}
