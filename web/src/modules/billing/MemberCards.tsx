// Card and bank payments: the list of all of them, one payment with its refund, and for one member the cards on file and the payment plan.
// Precedent: online payments, cards on file and automatic plans in Tebra. No card number is ever typed here: a payment happens on the processor's page.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Select, Skeleton } from 'antd';
import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Rows } from '../../ui/Cards';
import { Facts, Fold, MoreActions, Nothing, Notice, Panel, Section } from '../../ui/Page';
import { billingPost, useAlone, useBilling } from './data';
import { FREQUENCY, type Card, type PayLog, type PayRow, type PaySetup, type Plan } from './memberData';
import { Amount, DateRange, PickFilter, SearchBox, Toolbar, useDone, type Filters } from './memberShared';
import { SecondPerson, useSecondPerson } from './SecondPerson';
import { copyText, count, errorText, FormDialog, FormError, LoadError, Money, money, paths, PickTag, ReasonField, ReasonModal, required, usePickLabel, type ReasonRequest } from './shared';

const KEYS = ['q', 'status', 'from', 'to'];
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ----- All card payments -----
export function PaymentLogTab({ filters }: { filters: Filters }) {
  const { picklist } = useMeta(); const pick = usePickLabel(); const [open, setOpen] = useState<string | null>(null); const asked = new URLSearchParams(); for (const k of KEYS) { const v = filters.get(k); if (v) asked.set(k, v); }
  const q = useBilling<PayLog>(['pay-log', asked.toString()], `/payments/log${asked.size ? `?${asked}` : ''}`, { keep: true }); const log = q.data;
  return (
    <>
      <Notice of={[log && !log.processor.connected && { tone: 'info', title: 'No card processor is connected', why: log.processor.detail }, log?.processor.test && { tone: 'warn', title: 'Test processor', why: 'It moves no money.' }]} />
      <Toolbar on={['status', 'from'].filter((k) => filters.get(k)).length} search={<SearchBox filters={filters} placeholder="Payment, reference or member" label="Search card payments" />}>
        <DateRange filters={filters} words="Started" label="Date of the payment" /><PickFilter filters={filters} name="status" label="Status" options={(picklist('pay_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
      </Toolbar>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load card payments" /> : <>
        {log && log.totals.all.count > 0 && <div className="bl-totals ss-gap-bottom"><Facts items={[['Paid', `${money(log.totals.succeeded.amount)}, ${count(log.totals.succeeded.count, 'payment')}`], ['Failed', `${money(log.totals.failed.amount)}, ${count(log.totals.failed.count, 'payment')}`]]} /></div>}
        <DataTable<PayRow> className="pg-rows" opens={{ run: (t) => setOpen(t.id) }} rowKey="id" loading={q.isLoading} dataSource={log?.transactions ?? []} scroll={{ x: 'max-content' }} cards={['Started', 'Amount', 'Status']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'payment') }} locale={{ emptyText: <Nothing sign="check" title={asked.size ? 'Nothing found' : 'No card payments yet'} /> }} columns={[
          { title: 'Member', key: 'm', render: (_, t) => <b className="ss-keep">{t.member_name}</b> }, { title: 'Payment', key: 'n', render: (_, t) => t.number }, { title: 'Started', key: 'd', render: (_, t) => <span className="ss-keep">{formatDateTime(t.started_at)}</span> }, { title: 'Paid from', key: 's', render: (_, t) => <>{pick('pay_source', t.source)}{t.method_label && <span className="bl-under">{t.method_label}</span>}</> },
          { title: 'Status', key: 'st', render: (_, t) => <><PickTag list="pay_status" value={t.status} />{t.refund_status === 'requested' && <span className="bl-under">Refund to approve</span>}{t.to_apply > 0.004 && <span className="bl-under">{money(t.to_apply)} not posted</span>}</> }, { title: 'Amount', key: 'a', align: 'right', render: (_, t) => <Money value={t.received || t.amount} strong muted={!t.received} /> },
        ]} />
      </>}
      {log && <PaymentPanel row={log.transactions.find((t) => t.id === open) ?? null} log={log} onClose={() => setOpen(null)} />}
    </>
  );
}

function PaymentPanel({ row: t, log, onClose }: { row: PayRow | null; log: PayLog; onClose: () => void }) {
  const done = useDone(); const pick = usePickLabel(); const { personName } = useMeta(); const [ask, setAsk] = useState<'refund' | 'decide' | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const alone = useAlone(); const nobody = useSecondPerson('card_refund', t?.refund_status === 'requested' && t.refund_requested_by === log.me && !alone); if (!t) return null;
  const waits = t.refund_status === 'requested'; const mine = t.refund_requested_by === log.me && !alone; const left = Math.round((t.amount - t.refunded_amount) * 100) / 100; const refundable = log.can_take && ['succeeded', 'partly_refunded'].includes(t.status) && !waits && left > 0.004; const toPost = log.can_take && t.to_apply > 0.004;
  const post = async () => { setBusy(true); setError(null); try { await done(billingPost(`/payments/${t.id}/post`), 'Payment posted'); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const main = log.can_approve && waits && !mine ? <Button type="primary" onClick={() => setAsk('decide')}>Review refund</Button> : toPost ? <Button type="primary" loading={busy} onClick={() => void post()}>Post payment</Button> : null;
  return (
    <Drawer open size={640} onClose={onClose} title={<span className="bl-row">Payment {t.number}<PickTag list="pay_status" value={t.status} /></span>} extra={<div className="bl-row">{refundable && <MoreActions items={[{ key: 'r', label: 'Refund to the card', onClick: () => setAsk('refund') }]} />}{main}</div>}>
      <Notice of={[error && { tone: 'bad', title: error }, t.post_problem && t.to_apply > 0.004 && { tone: 'warn', title: 'Not posted to the account', why: t.post_problem }, t.failure_reason && { tone: 'info', title: 'The payment did not go through', why: t.failure_reason }, nobody, waits && { tone: 'info', title: `A refund of ${money(t.refund_amount)} waits for ${mine ? 'a second person' : 'a decision'}`, why: t.refund_reason ?? undefined }]} />
      <Facts items={[['Member', <Link key="m" to={paths.memberAccount(t.member_id)}>{t.member_name}</Link>], ['Amount', <Money key="a" value={t.amount} strong />], t.received > 0 && ['Posted', money(t.posted)], ['Amount due at the time', money(t.amount_due)], ['Started', formatDateTime(t.started_at)], ['Paid from', pick('pay_source', t.source)], t.method_label && ['Card', t.method_label], t.processor_reference && ['Processor reference', t.processor_reference]]} />
      {t.refund_status && !waits && <Section title="Refund"><Facts items={[['Status', <PickTag key="s" list="refund_status" value={t.refund_status} />], ['Amount', money(t.refund_amount)], t.refund_reason && ['Reason', t.refund_reason], t.refund_requested_by && ['Requested by', personName(t.refund_requested_by)], t.refund_reference && ['Processor reference', t.refund_reference]]} /></Section>}
      {ask === 'refund' && <FormDialog<{ amount: number; reason: string }> title="Refund to the card" ok="Request refund" about="A second person must approve the refund." initial={{ amount: left }} onClose={() => setAsk(null)} onSave={(v) => done(billingPost(`/payments/${t.id}/refund`, { amount: v.amount, reason: v.reason.trim() }), 'Refund requested')}><SecondPerson step="card_refund" /><Amount max={left} /><ReasonField /></FormDialog>}
      {ask === 'decide' && <FormDialog<{ decision: string; note?: string }> title={`Decide refund of ${money(t.refund_amount)}`} ok="Save decision" about={t.refund_reason ?? undefined} onClose={() => setAsk(null)} onSave={(v) => done(billingPost(`/payments/${t.id}/refund/decide`, { approve: v.decision === 'yes', note: v.note?.trim() || null }), v.decision === 'yes' ? 'Refund approved' : 'Refund not approved')}>
        <Form.Item name="decision" label="Decision" rules={[required('Decision')]}><Choose options={[{ value: 'yes', label: 'Approve' }, { value: 'no', label: 'Deny' }]} /></Form.Item><Form.Item noStyle dependencies={['decision']}>{(f) => (f.getFieldValue('decision') === 'no' ? <ReasonField name="note" /> : null)}</Form.Item></FormDialog>}
    </Drawer>
  );
}

// ----- One member: cards on file and the plan -----
export const usePaySetup = (memberId: string, on: boolean) => useBilling<PaySetup>(['pay-setup', memberId], `/member-accounts/${memberId}/payment-setup`, { enabled: on });
export const livePlan = (s: PaySetup | undefined) => s?.plans.find((p) => p.status === 'active' || p.status === 'paused');
export const liveCards = (s: PaySetup | undefined) => s?.methods.filter((m) => m.status === 'active') ?? [];

export function CardsBlock({ setup: s, onAdd, onPlan, canPlan }: { setup: PaySetup; onAdd: () => void; onPlan: () => void; canPlan: boolean }) {
  const done = useDone(); const { message } = App.useApp(); const [reason, setReason] = useState<ReasonRequest | null>(null); const [busy, setBusy] = useState(false); const cards = liveCards(s); const plan = livePlan(s); const oldCards = s.methods.filter((m) => m.status !== 'active'); const oldPlans = s.plans.filter((p) => p !== plan);
  const resume = async (p: Plan) => { setBusy(true); try { await done(billingPost(`/payment-plans/${p.id}/resume`), 'Plan resumed'); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const remove = (m: Card) => setReason({ title: `Remove ${m.label}`, okText: 'Remove card', danger: true, about: 'The card can’t be charged again. A payment plan that uses it ends.', onSubmit: (why) => done(billingPost(`/payment-methods/${m.id}/remove`, { reason: why }), 'Card removed') });
  const stop = (p: Plan) => setReason({ title: `Stop ${p.number}`, okText: 'Stop plan', danger: true, about: 'No further payments will be taken. Payments already made are not refunded.', onSubmit: (why) => done(billingPost(`/payment-plans/${p.id}/end`, { reason: why }), 'Plan stopped') });
  const facts = (p: Plan): Array<[string, ReactNode] | false> => [['Payment', `${money(p.installment)} ${FREQUENCY[p.frequency] ?? ''}`], ['Paid', `${money(p.paid)} of ${money(p.total)}`], p.status === 'active' && (p.retry_on ? ['Retried', formatDate(p.retry_on)] : ['Next payment', p.next_due ? formatDate(p.next_due) : 'None']), Boolean(p.consent_how) && ['Consent', p.consent_how], Boolean(p.end_reason) && ['Ended', p.end_reason]];
  return (
    <>
      <Panel title="Cards on file" count={cards.length || undefined} extra={s.can_take && <Button size="small" onClick={onAdd}>Add card</Button>}>
        {cards.length ? <Rows label="Cards on file" items={cards.map((m) => ({ key: m.id, icon: 'billing', title: m.label, note: `Since ${formatDate(m.consent_at)}${m.consent_how ? `, ${m.consent_how}` : ''}`, actions: s.can_take && <Button size="small" type="text" danger onClick={() => remove(m)}>Remove</Button> }))} /> : <p className="mm-line">None. With a card on file a payment takes one press, and a payment plan can be set up.</p>}
        {oldCards.length > 0 && <Fold title="Removed" summary={`${oldCards.length}`}><Facts items={oldCards.map((m) => [m.label, [m.removed_at && formatDate(m.removed_at), m.removed_reason].filter(Boolean).join(', ')])} /></Fold>}
      </Panel>
      {(plan || oldPlans.length > 0 || canPlan) && <Panel title="Payment plan" extra={plan ? <PickTag list="plan_status" value={plan.status} /> : undefined}>
        {plan ? <Facts items={facts(plan)} /> : <p className="mm-line">None. A plan takes the same amount from the card on set days.</p>}
        {s.can_take && (plan ? <div className="mm-row mm-after">{plan.status === 'paused' && <Button loading={busy} onClick={() => void resume(plan)}>Resume the plan</Button>}<Button type="text" danger onClick={() => stop(plan)}>Stop the plan</Button></div> : canPlan ? <div className="mm-row mm-after"><Button onClick={onPlan}>Set up plan</Button></div> : null)}
        {oldPlans.length > 0 && <Fold title="Earlier plans" summary={`${oldPlans.length}`}>{oldPlans.map((p) => <Facts key={p.id} items={[['Plan', p.number], ...facts(p)]} />)}</Fold>}
      </Panel>}
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </>
  );
}

const Consented = ({ words, text }: { words: string; text: string }) => <><blockquote className="bl-quote" lang="en">{text}</blockquote><Form.Item name="consented" valuePropName="checked" rules={[{ validator: async (_, v) => { if (!v) throw new Error('The member’s consent is required.'); } }]}><Checkbox>{words}</Checkbox></Form.Item></>;
export function AddCard({ memberId, setup, onClose }: { memberId: string; setup: PaySetup; onClose: () => void }) {
  const done = useDone();
  return (
    <FormDialog<{ consented: boolean; consent_how: string; decline?: boolean }> title="Add card" ok="Add card" about={setup.processor.test ? 'Test mode. No money moves.' : 'The card number is entered on the processor’s page only.'} onClose={onClose} onSave={(v) => done(billingPost(`/member-accounts/${memberId}/methods`, { consented: Boolean(v.consented), consent_how: v.consent_how.trim(), decline: Boolean(v.decline) }), 'Card added')}>
      <Consented text={setup.consent.card} words="The member agreed" />
      <Form.Item name="consent_how" label="How the member agreed" rules={[required('How the member agreed')]}><Input maxLength={200} placeholder="In person, signed form or phone" /></Form.Item>
      {setup.processor.test && <Form.Item name="decline" valuePropName="checked"><Checkbox>Test card that declines</Checkbox></Form.Item>}
    </FormDialog>
  );
}
export function ChargeCard({ memberId, cards, owes, onClose }: { memberId: string; cards: Card[]; owes: number; onClose: () => void }) {
  const done = useDone(); const key = useRef(crypto.randomUUID()); // One dialog charges once, also when the answer is lost and it is pressed again.
  return (
    <FormDialog<{ method_id: string; amount: number }> title="Charge card" ok="Charge card" initial={{ method_id: cards[0]?.id, amount: owes }} onClose={onClose} onSave={async (v) => {
      await done(billingPost<{ status: string; failure_reason?: string }>('/payments/charge', { member_id: memberId, method_id: v.method_id, amount: v.amount, source: 'phone', key: key.current }).then((t) => { if (t.status !== 'succeeded') { key.current = crypto.randomUUID(); throw new Error(t.failure_reason ?? 'The card was declined.'); } return t; }), 'Card charged');
    }}>
      <Form.Item name="method_id" label="Card" rules={[required('Card')]}><Select options={cards.map((m) => ({ value: m.id, label: m.label }))} /></Form.Item><Amount max={owes} />
    </FormDialog>
  );
}
interface Course { text: string; payments: number; last: string }
export function StartPlan({ memberId, setup, owes, onClose }: { memberId: string; setup: PaySetup; owes: number; onClose: () => void }) {
  const done = useDone(); const cards = liveCards(setup); const { limits } = setup;
  return (
    <FormDialog<Record<string, unknown>> wide title="Set up payment plan" ok="Start plan" initial={{ method_id: cards[0]?.id, total: owes, frequency: 'monthly', start_date: agencyToday() }} onClose={onClose} onSave={(v) => done(billingPost(`/member-accounts/${memberId}/plans`, { ...v, consented: Boolean(v.consented) }), 'Payment plan started')}>
      {(form) => <>
        <Form.Item name="method_id" label="Card" rules={[required('Card')]}><Select options={cards.map((m) => ({ value: m.id, label: m.label }))} /></Form.Item>
        <div className="bl-form-row"><Amount name="total" label="Total" max={owes} extra={limits.min_total > 0 ? `From ${money(limits.min_total)} to ${money(owes)}` : `Up to ${money(owes)}`} /><Form.Item name="installment" label="Each payment" extra={`At least ${money(limits.min_payment)}`} rules={[{ required: true, message: 'Each payment is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item></div>
        <div className="bl-form-row"><Form.Item name="frequency" label="Frequency" rules={[required('Frequency')]}><Select options={Object.entries(FREQUENCY).map(([value, words]) => ({ value, label: sentence(words) }))} /></Form.Item><Form.Item name="start_date" label="First payment" rules={[required('First payment')]}><DateInput what="First payment" min="today" /></Form.Item></div>
        <Form.Item noStyle shouldUpdate>{() => <PlanWords v={form.getFieldsValue(true) as Record<string, unknown>} setup={setup} />}</Form.Item>
      </>}
    </FormDialog>
  );
}
function PlanWords({ v, setup }: { v: Record<string, unknown>; setup: PaySetup }) {
  const ready = Boolean(v.total && v.installment && v.frequency && v.start_date); const input = { total: v.total, installment: v.installment, frequency: v.frequency, start_date: v.start_date };
  const q = useQuery({ queryKey: ['billing', 'plan-words', input], queryFn: () => billingPost<Course>('/payment-plans/consent-text', input), enabled: ready, retry: false, placeholderData: (before) => before }); if (!ready) return null;
  if (q.error) return <FormError>{errorText(q.error)}</FormError>; if (!q.data) return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
  return <><p>{count(q.data.payments, 'payment')}, the last on {formatDate(q.data.last)}. A failed payment is tried again after {setup.retry_days.join(' and ')} {setup.retry_days.length === 1 && setup.retry_days[0] === 1 ? 'day' : 'days'}, then the plan pauses. At most {count(setup.limits.max_months, 'month')}.</p><Consented text={q.data.text} words="The member agreed to this schedule" /></>;
}

/** A link the member pays with: to copy or read out, or sent as a text. */
export function PayLink({ memberId, owes, test, onClose }: { memberId: string; owes: number; test: boolean; onClose: () => void }) {
  const done = useDone(); const { message } = App.useApp(); const stays = useRef(false); const [made, setMade] = useState<{ url: string; number: string } | null>(null);
  if (made) return (
    <Modal open title="Payment link" onCancel={onClose} footer={<Button type="primary" onClick={() => void copyText(made.url).then((ok) => { if (ok) message.success('Link copied'); else message.error('Could not copy. Select the link and copy it.'); })}>Copy link</Button>}>
      <p>{made.number}. The payment posts to the account automatically.{test ? ' Test mode. No money moves.' : ''}</p><Input readOnly value={made.url} aria-label="Payment link" onFocus={(e) => e.target.select()} />
    </Modal>
  );
  return (
    <FormDialog<{ amount: number; how: 'text' | 'copy' }> title="Payment link" ok="Create link" initial={{ amount: owes, how: 'text' }} onClose={() => { if (!stays.current) onClose(); }} onSave={async (v) => {
      if (v.how === 'text') { await done(billingPost<{ number: string; waits: string | null }>('/payments/text-link', { member_id: memberId, amount: v.amount }), (r) => `Text sent${r.waits ? `. ${r.waits}` : ''}`); return; }
      const link = await done(billingPost<{ url: string; number: string }>('/payments/start', { member_id: memberId, amount: v.amount, source: 'staff' }), 'Link created'); stays.current = true; setMade(link);
    }}>
      <Amount max={owes} /><Form.Item name="how" label="Give it to the member" rules={[required('Give it to the member')]}><Choose options={[{ value: 'text', label: 'Text link' }, { value: 'copy', label: 'Copy link' }]} /></Form.Item>
    </FormDialog>
  );
}
