// One member's account: what they owe and why, their payments, statements and refunds, with every step that can be taken from here.
// Precedent: the patient account in Tebra and athenahealth.
import { Button, Checkbox, Form, Input, Skeleton } from 'antd';
import { Fragment, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { useAsked } from '../../lib/asked';
import { formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { PlaceActions } from '../../platform/Places';
import { Band, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Facts, Figures, Fold, Head, MoreActions, Notice, Page, Panel, type Figure } from '../../ui/Page';
import { act } from '../cards/data';
import { MemberLink } from '../clinical/shared';
import { MemberFacts } from '../members/Head';
import { billingPost, useBilling } from './data';
import { AddCard, CardsBlock, ChargeCard, liveCards, livePlan, PayLink, StartPlan, usePaySetup } from './MemberCards';
import { BUCKETS, BUCKET_LABEL, CLASS_LABEL, type Account, type OwedLine, type Receipt, type Receipts, type SlidingFee, type Statements } from './memberData';
import { PaymentModal, ReceiptPanel, ReceiptTable } from './MemberPayment';
import { RefundDialog, RefundPanel, refundStep, RefundTable, RequestRefund, useRefunds, type RefundAsk } from './MemberRefunds';
import { Amount, openPaper, useDone } from './memberShared';
import { StatementPanel, StatementTable } from './MemberStatements';
import { Some, type MoneyAround } from './moneyParts';
import { count, FormDialog, LoadError, Money, money, NoAccess, paths, ReasonField, required } from './shared';
import { WriteOffModal } from './WriteOff';
import { EndSlidingFee, SetSlidingFee, SlidingFeeBlock, useFees } from './SlidingFee';
import '../../styles/member-money.css';

const BACK = { to: paths.memberAccounts, label: 'Member accounts' };
export const mayAccount = (can: (right: string) => boolean) => can('billing.post') || can('service_line.view');
/** The old address of an account. The account stands in the member's place Charges and payments; who may not open the member keeps the account on a page of its own. */
export function MemberAccountPage() {
  const { id } = useParams(); const { can } = useMeta(); const allowed = mayAccount(can); const member = useRecord('member', allowed && can('member.view') ? id : undefined);
  if (!allowed) return <Page><NoAccess what="see member accounts" /></Page>;
  if (member.data) return <Navigate replace to={memberAddress(String(id), 'charges')} />;
  if (member.isLoading) return <Page cards><Head title="Member account" back={BACK} /><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  return <MemberAccount id={id ?? ''} />;
}
/** One member's account: in the member's place Charges and payments, with the work with the plans `around` it, or as a page of its own. */
export function MemberAccount({ id, around, name }: { id: string; around?: MoneyAround; name?: string }) {
  const { can } = useMeta(); const allowed = mayAccount(can); const q = useBilling<Account>(['member-account', id], `/member-accounts/${id}`, { enabled: allowed && Boolean(id) });
  if (allowed && q.data) return <AccountView key={id} a={q.data} around={around} name={name ?? q.data.member.name} />;
  const account = !allowed ? null : q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load this account" /> : <Skeleton active paragraph={{ rows: 8 }} />;
  if (!around) return <Page cards><Head title="Member account" back={BACK} />{account}</Page>;
  if (around.frame) return <>{around.frame({ panels: account && <Panel title="The member’s account">{account}</Panel>, items: [], take: null, nothingOwed: null })}</>;
  if (allowed && !q.error) return account;
  return <div className="mm-stack plc-stack">{around.band}{around.figures.length > 0 && <Panel title="With the plans"><Figures label="With the plans" items={around.figures} /></Panel>}{around.open}{account && <Panel title="The member’s account">{account}</Panel>}{around.after}</div>;
}

type Ask = 'link' | 'charge' | 'card' | 'plan' | 'fee' | 'refund' | 'transfer' | 'superbill' | 'hold' | 'preview' | { credit: OwedLine } | { detach: OwedLine } | { writeOff: OwedLine } | { unwrite: OwedLine } | { endFee: SlidingFee } | { refundStep: RefundAsk };
function AccountView({ a, around, name }: { a: Account; around?: MoneyAround; name: string }) {
  const { can } = useMeta(); const id = a.member.id; const on = a.settings.on; const done = useDone(); const [ask, setAsk] = useState<Ask | null>(null); const close = () => setAsk(null); const [paying, closePay, pay] = useAsked('payment'); const [receipt, setReceipt] = useState<Receipt | null>(null); const [statement, setStatement] = useState<string | null>(null); const [refund, setRefund] = useState<string | null>(null);
  const receipts = useBilling<Receipts>(['receipts', 'member', id], `/receipts?member_id=${id}`, { enabled: on }); const statements = useBilling<Statements>(['statements', 'member', id], `/statements?member_id=${id}`, { enabled: on }); const refunds = useRefunds({ all: true, member_id: id }, on); const setup = usePaySetup(id, on).data; const fees = useFees(id, on).data;
  const owes = Math.max(0, a.balance); const credit = a.unapplied_credit; const cards = liveCards(setup); const plan = livePlan(setup); const online = Boolean(setup?.processor.connected && setup.can_take); const canPlan = online && cards.length > 0 && !plan && owes > 0.004; const has = (v: number) => v > 0.004;
  const waiting = (refunds.data?.refunds ?? []).filter((r) => r.status === 'requested' || r.status === 'approved'); const release = () => done(billingPost(`/member-accounts/${id}/statement-choices`, { hold: false }), 'Statements are no longer held');
  const stepsOf = (l: OwedLine) => [
    ...(a.can_take && has(credit) && has(l.owes) ? [{ key: 'c', label: 'Apply credit', onClick: () => setAsk({ credit: l }) }] : []), ...(a.can_take && has(l.paid_by_member) ? [{ key: 'd', label: 'Unapply payment', onClick: () => setAsk({ detach: l }) }] : []),
    ...(l.opening && has(l.owes) && can('billing.request_write_off') ? [{ key: 'w', label: 'Request write-off', onClick: () => setAsk({ writeOff: l }) }] : []), ...(l.opening?.write_off_id && can('billing.write_off') ? [{ key: 'v', label: 'Reverse write-off', onClick: () => setAsk({ unwrite: l }) }] : []),
  ];
  const items = [
    ...(online && has(owes) ? [{ key: 'l', label: 'Payment link', onClick: () => setAsk('link') }, ...(cards.length ? [{ key: 'c', label: 'Charge card', onClick: () => setAsk('charge') }] : [])] : []),
    ...(a.can_take && has(credit) ? [{ key: 't', label: 'Transfer credit', onClick: () => setAsk('transfer') }, { key: 'r', label: 'Refund credit', onClick: () => setAsk('refund') }] : []),
    { key: 'p', label: 'Preview statement', onClick: () => setAsk('preview') }, { key: 's', label: 'Superbill', onClick: () => setAsk('superbill') }, { key: 'e', label: 'Good faith estimate', onClick: () => openPaper(`/member-accounts/${id}/estimate/pdf`) }, ...(a.can_take && !a.member.statement_hold ? [{ key: 'h', label: 'Hold statements', onClick: () => setAsk('hold') }] : []),
  ];
  const mayPay = on && a.can_take && !(a.no_credit && !has(a.owes)); // Nothing is owed and no credit may be kept (Medi-Cal): the server refuses a payment, so none is offered.
  const linkButton = online && <Button onClick={() => setAsk('link')}>Payment link</Button>;
  const mine = waiting.map((r) => ({ r, step: refunds.data ? refundStep(r, refunds.data) : null })); const toDo = mine.find((x) => x.step); const others = mine.filter((x) => x !== toDo || around?.band);
  const refundAsk = (r: RefundAsk['refund'], step: 'decide' | 'pay') => setAsk({ refundStep: { kind: step, refund: r } });
  // One thing to do: first what the plans wait for, then a refund that waits for this person, then the money the member owes.
  const band = around?.band ?? (toDo?.step ? <Band mark={<Icon name="billing" size={24} />} title={toDo.step === 'pay' ? `Pay ${name} ${money(toDo.r.amount)} back` : `Decide on a refund of ${money(toDo.r.amount)}`} actions={<Button type="primary" onClick={() => refundAsk(toDo.r, toDo.step!)}>{toDo.step === 'pay' ? 'Record the refund' : 'Decide'}</Button>}>{toDo.r.reason}</Band>
    : mayPay && has(owes) && plan?.status !== 'active' ? <Band mark={<Icon name="billing" size={24} />} title={`${name} owes ${money(owes)}`} actions={<>{linkButton}<Button type="primary" onClick={pay}>Take a payment</Button></>}>{plan ? 'The payment plan is paused.' : 'Record what was paid, and the receipt is ready to print or send.'}</Band> : null);
  const actions = on && <><MoreActions items={items} />{mayPay && (around?.band || !band || toDo) && <Button type={band ? 'default' : 'primary'} onClick={pay}>Take a payment</Button>}</>;
  const openLines = a.lines.filter((l) => has(l.owes)); const settled = a.lines.filter((l) => !has(l.owes));
  const lineRow = (l: OwedLine): RowItem => {
    const does = stepsOf(l);
    return { key: l.id, day: l.service_date, past: !has(l.owes), to: l.opening ? undefined : `${paths.charges}?tab=all&charge=${l.id}`, end: money(l.owes), actions: does.length ? <MoreActions items={does} label={`More for ${l.number}`} /> : undefined,
      title: l.opening ? 'Balance from the old system' : l.self_pay ? CLASS_LABEL[l.financial_class ?? 'self_pay']?.split(' (')[0] ?? 'Self-pay' : 'What insurance left to pay', note: [l.number, l.code, l.opening && [l.opening.system, l.opening.reference].filter(Boolean).join(' '), `share ${money(l.share)}`, has(l.paid_by_member) && `paid ${money(l.paid_by_member)}`].filter(Boolean).join(', ') };
  };
  const nothing = !on ? `Nothing. Member billing is off, so ${name} gets no bill and no payment can be taken here.` : has(credit) ? `Nothing. ${name} has ${money(credit)} of credit.` : `${name} owes nothing.${a.no_credit ? ` ${a.no_credit}` : ''}`;
  const quiet = Boolean(around) && !on && a.lines.length === 0 && a.prior_balances.length === 0;
  const mainFigures: Figure[] = [...(around?.figures ?? []), ...(on || has(owes) ? [{ key: 'm', label: `${around ? name : 'Member'} owes`, value: money(owes) }] : [])];
  const notices = <Notice of={[
        ...others.map(({ r, step }) => ({ tone: 'info' as const, title: r.status === 'approved' ? `A refund of ${money(r.amount)} is to be paid` : `A refund of ${money(r.amount)} waits for ${step ? 'a decision' : 'a second person'}`, why: r.reason, action: step ? <Button size="small" onClick={() => refundAsk(r, step)}>{step === 'pay' ? 'Record the refund' : 'Decide'}</Button> : undefined })),
        plan?.status === 'paused' && { tone: 'warn', title: 'The payment plan is paused', why: 'The card failed more than once. Add a card that works, or resume the plan.' },
        a.member.statement_hold && { tone: 'info', title: 'Statements are held', why: a.member.statement_hold_reason ?? undefined, action: a.can_take && <Button size="small" onClick={() => void release()}>Release</Button> }]} />;
  const owesPanel = (
      <Panel title={`What ${name} owes`} count={openLines.length || undefined}>
        {openLines.length ? <Some label={`What ${name} owes`} items={openLines.map(lineRow)} /> : <p className="mm-line">{nothing}</p>}
        {!on && quiet && can('payer_contract.view') && <p className="mm-ways mm-after"><Link to={paths.setupAt('member')}>Member billing settings</Link></p>}
        {!on && !quiet && openLines.length > 0 && <p className="mm-line mm-after">Member billing is off, so no bill is sent and no payment can be taken here.</p>}
        {(BUCKETS.some((b) => b !== 'current' && has(a.aging[b])) || (has(credit) && openLines.length > 0) || has(a.refund_pending)) && <div className="mm-after"><Facts items={[...BUCKETS.filter((b) => b !== 'current' && has(a.aging[b])).map((b): [string, string] => [`Open for ${BUCKET_LABEL[b].charAt(0).toLowerCase()}${BUCKET_LABEL[b].slice(1)}`, money(a.aging[b])]), has(credit) && openLines.length > 0 && ['Credit', money(credit)], has(a.refund_pending) && ['Credit to be paid back', money(a.refund_pending)], has(credit) && openLines.length > 0 && ['Owes after the credit', <Money key="b" value={a.balance} strong />]]} /></div>}
        {settled.length > 0 && <Fold title="Paid or closed" summary={count(settled.length, 'charge')}><Rows label="Paid or closed" items={settled.map(lineRow)} /></Fold>}
        {a.not_billable.length > 0 && <Fold title="Not billed to the member" summary={count(a.not_billable.length, 'charge')}><Rows label="Not billed to the member" items={a.not_billable.map((x) => ({ key: x.id, title: `${x.number}, ${formatDate(x.service_date)}`, note: x.why, end: money(x.amount), to: `${paths.charges}?tab=all&charge=${x.id}` }))} /></Fold>}
      </Panel>
  );
  const priorPanel = a.prior_balances.length > 0 && <Panel title="From the old system" count={a.prior_balances.length}><Some label="From the old system" items={a.prior_balances.map((p) => ({ key: p.id, icon: 'history', tone: 'none', title: p.reference ?? p.number, note: [p.source_system ?? 'Prior system', p.service_date && formatDate(p.service_date)].filter(Boolean).join(', '), end: money(p.amount), to: `/o/legacy_open_item/${p.id}` }))} /></Panel>;
  const cardsPanel = setup?.processor.connected && <CardsBlock setup={setup} onAdd={() => setAsk('card')} onPlan={() => setAsk('plan')} canPlan={canPlan} />;
  const feePanel = !quiet && <SlidingFeeBlock memberId={id} name={name} onSet={() => setAsk('fee')} onEnd={(fee) => setAsk({ endFee: fee })} />;
  const receiptsPanel = on && (!around || receipts.error || Boolean(receipts.data?.receipts.length)) && <Panel title="Receipts" count={receipts.data?.receipts.length}>{receipts.error ? <LoadError error={receipts.error} onRetry={() => void receipts.refetch()} title="Could not load receipts" /> : <ReceiptTable own rows={receipts.data?.receipts ?? []} loading={receipts.isLoading} onOpen={setReceipt} empty="No receipts yet" />}</Panel>;
  const statementsPanel = on && (!around || statements.error || Boolean(statements.data?.statements.length)) && <Panel title="Statements" count={statements.data?.statements.length}>{statements.error ? <LoadError error={statements.error} onRetry={() => void statements.refetch()} title="Could not load statements" /> : <StatementTable own rows={statements.data?.statements ?? []} loading={statements.isLoading} onOpen={setStatement} empty="No statements yet" />}</Panel>;
  const refundsPanel = (refunds.data?.refunds.length ?? 0) > 0 && <Panel title="Refunds" count={refunds.data!.refunds.length}><RefundTable own rows={refunds.data!.refunds} onOpen={setRefund} empty="No refunds" /></Panel>;
  const body = (
    <div className={around ? 'mm-stack plc-stack' : 'mm-stack'}>
      {band}
      {notices}
      {mainFigures.length > 1 && <Panel title="In short"><Figures label="In short" items={mainFigures} /></Panel>}
      {around?.open}
      {owesPanel}
      {priorPanel}
      {cardsPanel}
      {feePanel}
      {receiptsPanel}
      {statementsPanel}
      {refundsPanel}
      {around?.after}
    </div>
  );
  const Frame = around ? Fragment : Page;
  // In a place with a layout of its own, only the cards that hold something are handed over.
  const owed = on || has(owes) || a.lines.length > 0;
  const panels = around?.frame && <>
    {band}{notices}
    {owed && owesPanel}{priorPanel}{cardsPanel}{feePanel}{receiptsPanel}{statementsPanel}{refundsPanel}
  </>;
  return (
    <Frame {...(around ? {} : { cards: true })}>
      {around?.frame ? around.frame({ panels, items: on ? items : [], take: on && mayPay ? pay : null, nothingOwed: a.no_credit && !has(owes) ? a.no_credit : null }) : <>
      {around ? <PlaceActions>{actions}</PlaceActions> : <Head tab="Member account" back={BACK} title={a.member.name} about={<span className="pg-who"><MemberLink id={id} name={a.member.number} /><MemberFacts id={id} /></span>} actions={actions} />}
      {body}
      </>}
      {receipt && <ReceiptPanel receipt={receipt} canTake={a.can_take} onClose={() => setReceipt(null)} />}{statement && <StatementPanel id={statement} onClose={() => setStatement(null)} />}{refunds.data && <RefundPanel refund={refunds.data.refunds.find((r) => r.id === refund) ?? null} rights={refunds.data} onClose={() => setRefund(null)} />}
      {paying && mayPay && <PaymentModal open memberId={id} memberName={a.member.name} onClose={closePay} onDone={setReceipt} />}{ask === 'link' && <PayLink memberId={id} owes={owes} test={Boolean(setup?.processor.test)} onClose={close} />}{ask === 'charge' && <ChargeCard memberId={id} cards={cards} owes={owes} onClose={close} />}
      {ask === 'card' && setup && <AddCard memberId={id} setup={setup} onClose={close} />}{ask === 'plan' && setup && <StartPlan memberId={id} setup={setup} owes={owes} onClose={close} />}{ask === 'fee' && fees && <SetSlidingFee memberId={id} onClose={close} />}{ask === 'refund' && <RequestRefund memberId={id} credit={credit} onClose={close} />}
      {ask === 'transfer' && <FormDialog<{ to_member_id: string; amount: number; reason: string }> title="Transfer credit" ok="Transfer credit" initial={{ amount: credit }} onClose={close} onSave={(v) => done(act('transfer_member_credit', { from_member_id: id, ...v }), 'Credit transferred')}><Form.Item name="to_member_id" label="To member" rules={[required('To member')]}><LookupInput object="member" /></Form.Item><Amount max={credit} /><Form.Item name="reason" label="Reason" extra="Shown on both accounts. Do not name the other member." rules={[required('Reason')]}><Input maxLength={150} /></Form.Item></FormDialog>}
      {ask === 'superbill' && <FormDialog<{ from: string; to: string }> title="Superbill" ok="Open superbill" about="Services the member paid for themselves, with codes, for their own insurer. Medi-Cal services and services billed to a plan are left out." onClose={close} onSave={async (v) => { if (v.from > v.to) throw new Error('The first day is after the last day.'); openPaper(`/member-accounts/${id}/superbill/pdf?from=${v.from}&to=${v.to}`); }}><div className="bl-form-row"><Form.Item name="from" label="Services from" rules={[required('Services from')]}><DateInput what="Services from" max="today" /></Form.Item><Form.Item name="to" label="Services to" rules={[required('Services to')]}><DateInput max="today" /></Form.Item></div></FormDialog>}
      {ask === 'preview' && <FormDialog<{ message?: string; reasons?: boolean }> title="Preview statement" ok="Open preview" about="Nothing is made or sent." onClose={close} onSave={async (v) => openPaper(`/member-accounts/${id}/statement-preview/pdf?${new URLSearchParams({ ...(v.message?.trim() ? { message: v.message.trim() } : {}), ...(v.reasons ? { reasons: '1' } : {}) })}`)}><Form.Item name="message" label="Message" extra="Leave blank to use the default message for the balance’s age."><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item><Form.Item name="reasons" valuePropName="checked"><Checkbox>Print the payer’s reason under each service</Checkbox></Form.Item></FormDialog>}
      {ask === 'hold' && <FormDialog<{ reason: string }> title="Hold statements" ok="Hold statements" about="No statement is made or sent for this member until the hold is released." onClose={close} onSave={(v) => done(billingPost(`/member-accounts/${id}/statement-choices`, { hold: true, reason: v.reason.trim() }), 'Statements are held')}><ReasonField /></FormDialog>}
      {typeof ask === 'object' && ask && 'credit' in ask && <FormDialog<{ amount: number }> title={`Apply credit to ${ask.credit.number}`} ok="Apply credit" initial={{ amount: Math.min(credit, ask.credit.owes) }} onClose={close} onSave={(v) => done(billingPost(`/member-accounts/${id}/apply-credit`, { line_id: ask.credit.id, amount: v.amount }), 'Credit applied')}><Amount max={Math.min(credit, ask.credit.owes)} /></FormDialog>}
      {typeof ask === 'object' && ask && 'detach' in ask && <FormDialog<{ amount: number; reason: string }> title={`Remove payment from ${ask.detach.number}`} ok="Unapply payment" about="The money stays on the account as credit." initial={{ amount: ask.detach.paid_by_member }} onClose={close} onSave={(v) => done(billingPost(`/charges/${ask.detach.id}/detach-payment`, { amount: v.amount, reason: v.reason.trim() }), 'Payment returned to credit')}><Amount max={ask.detach.paid_by_member} /><ReasonField /></FormDialog>}
      {typeof ask === 'object' && ask && 'writeOff' in ask && <WriteOffModal target={{ openingId: ask.writeOff.id, label: `opening balance ${ask.writeOff.number}`, balance: ask.writeOff.owes }} onClose={close} />}
      {typeof ask === 'object' && ask && 'unwrite' in ask && <FormDialog<{ reason: string }> title={`Reverse write-off of ${ask.unwrite.number}`} ok="Reverse write-off" about="The amount is owed again." onClose={close} onSave={(v) => done(billingPost(`/write-offs/${ask.unwrite.opening!.write_off_id}/reverse`, { reason: v.reason.trim() }), 'Write-off reversed')}><ReasonField /></FormDialog>}
      {typeof ask === 'object' && ask && 'endFee' in ask && <EndSlidingFee memberId={id} fee={ask.endFee} onClose={close} />}{typeof ask === 'object' && ask && 'refundStep' in ask && <RefundDialog ask={ask.refundStep} onClose={close} />}
    </Frame>
  );
}
