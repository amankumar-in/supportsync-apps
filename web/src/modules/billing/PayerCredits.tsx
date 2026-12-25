// Payer money that is not on a charge yet: the list, and one amount with where it went. Precedent: unapplied insurance payments and refund requests in
// Tebra. Also the dialogs that hold money, move a takeback, post a negative payment and move a balance.
import { App, Button, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Cut, ListHead, Named, NewButton, ViewSwitch } from '../../ui/ListBar';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Columns, Facts, Head, MoreActions, Nothing, Notice, Page, Section, Side, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { useAlone, useBillingRefresh } from './data';
import { SecondPerson, useSecondPerson } from './SecondPerson';
import { count, FormDialog, LoadError, money, Money, MoreFilters, NoAccess, paths, ReasonField, required } from './shared';
import type { Charge, Claim } from './types';
import { PayerFilter, usePayers } from './payerFilter';

interface Move { id: string; kind: 'applied' | 'transferred' | 'refund'; amount: number; reason: string; status: 'done' | 'requested' | 'approved' | 'returned' | 'sent'; by: string; by_id: string; at: string; decided_by: string | null; decision_note: string | null; method: string | null; sent_on: string | null; proof: string | null; line_id: string | null; line: string | null; other: string | null }
interface Credit { id: string; number: string; payer_id: string; payer: string; amount: number; left_amount: number; received_on: string; kind: string; reference: string | null; comment: string; created_by_name: string; remittance_id: string | null; remittance: string | null; moves: Move[] }
interface Credits { credits: Credit[]; total: number; can_edit: boolean; me: string }
const KINDS = [{ value: 'overpaid', label: 'Paid too much' }, { value: 'advance', label: 'Paid in advance' }, { value: 'unidentified', label: 'Not identified' }, { value: 'other', label: 'Other' }]; const KIND: Record<string, string> = { ...Object.fromEntries(KINDS.map((k) => [k.value, k.label])), transfer: 'Moved from another payer' };
const HOW = [{ value: 'check', label: 'Check' }, { value: 'transfer', label: 'Bank transfer' }, { value: 'portal', label: 'Payer portal' }, { value: 'offset', label: 'Taken from the next payment' }];
const REFUND: Record<string, { text: string; tone: Tone }> = { requested: { text: 'Refund to approve', tone: 'warn' }, approved: { text: 'Refund to send', tone: 'warn' }, returned: { text: 'Refund returned', tone: 'none' }, sent: { text: 'Refunded', tone: 'good' } };
const RefundTag = ({ move }: { move?: Move }) => (move ? <Status tone={REFUND[move.status]?.tone ?? 'none'}>{REFUND[move.status]?.text ?? move.status}</Status> : null);
const has = (c: Credit) => c.left_amount > 0.004;

const Amount = ({ max, name = 'amount' }: { max?: number; name?: string }) => <Form.Item name={name} label="Amount" rules={[{ required: true, message: 'Amount is required.' }]} extra={max !== undefined ? `Up to ${money(max)}` : undefined}><InputNumber min={0.01} max={max} precision={2} prefix="$" className="ss-full" /></Form.Item>;
const ChargeField = ({ payerId, label = 'Charge' }: { payerId?: string | null; label?: string }) => <Form.Item name="charge_id" label={label} rules={[required(label)]}><LookupInput object="service_line" filters={[{ field: 'claim_id', op: 'is_not_empty' }, ...(payerId ? [{ field: 'payer_id', op: 'eq' as const, value: payerId }] : [])]} placeholder="Charge number or member" /></Form.Item>;
/** Runs a named action from a dialog, says it is done and brings every open screen up to date. */
function useStep() { const { message } = App.useApp(); const refresh = useBillingRefresh(); return async (name: string, input: Record<string, unknown>, said: string) => { const out = await act<Record<string, unknown>>(name, input); refresh(); message.success(said); return out; }; }

export function HoldMoney({ onClose, payerId, remittanceId, max: left, line }: { onClose: () => void; payerId?: string | null; remittanceId?: string; max?: number; /** One line of a remittance: its whole payment is held. */ line?: { id: string; paid: number | string | null } }) {
  const step = useStep(); const max = line ? Number(line.paid) : left;
  return (
    <FormDialog<Record<string, unknown>> title="Hold as unapplied money" ok="Hold money" onClose={onClose} initial={{ payer_id: payerId ?? undefined, amount: max, kind: line ? 'unidentified' : max === undefined ? undefined : 'overpaid', received_on: agencyToday() }} onSave={(v) => step('hold_payer_money', { ...v, payer_id: payerId ?? v.payer_id, reference: v.reference || null, amount: line ? max : v.amount, remittance_id: remittanceId ?? null, remittance_line_id: line?.id ?? null }, 'Money held')} about={line ? `${money(max)}, the line’s full payment, is held as unapplied money.` : undefined}>
      {!payerId && <Form.Item name="payer_id" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" /></Form.Item>}
      <div className={line ? undefined : 'bl-form-row'}>{!line && <Amount max={max} />}<Form.Item name="received_on" label="Date received" rules={[required('Date received')]}><DateInput what="Date received" max="today" /></Form.Item></div>
      <Form.Item name="kind" label="Reason it isn’t applied to a charge" rules={[required('Reason it isn’t applied to a charge')]}><Select placeholder="Select" options={KINDS} /></Form.Item><Form.Item name="reference" label="Check or transfer number"><Input maxLength={120} /></Form.Item><ReasonField name="comment" label="Comment" />
    </FormDialog>
  );
}

const useCredits = (input: { all: boolean; credit_id?: string }, on = true) => useQuery({ queryKey: ['billing', 'payer-credits', input], queryFn: () => act<Credits>('list_payer_credits', input), enabled: on });
const openRefund = (c: Credit) => c.moves.filter((m) => m.kind === 'refund' && (m.status === 'requested' || m.status === 'approved')).at(-1);
export function UnappliedPage() {
  const { can } = useMeta(); const allowed = can('remittance.view'); const [params, setParams] = useSearchParams(); const tab = params.get('tab') === 'all' ? 'all' : 'open'; const payer = params.get('payer'); const [adding, setAdding] = useState(false); const q = useCredits({ all: tab === 'all' }, allowed); const payers = usePayers();
  const openCount = useCredits({ all: false }, allowed).data?.credits.length; const everyCount = useCredits({ all: true }, allowed).data?.credits.length;
  if (!allowed) return <Page><NoAccess what="see unapplied money" /></Page>;
  const all = q.data?.credits ?? []; const held = [...new Set(all.map((c) => c.payer_id))]; const wanted = payers.ids(payer); const rows = wanted ? all.filter((c) => wanted.includes(c.payer_id)) : all; const left = rows.reduce((s, c) => s + c.left_amount, 0);
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Unapplied money" view={<ViewSwitch value={tab} onChange={(t) => setParams(t === 'open' ? {} : { tab: t })} views={[{ key: 'open', name: 'Open', count: openCount }, { key: 'all', name: 'All amounts', count: everyCount }]} />} about={left > 0.004 ? `${money(left)} isn’t applied to a charge yet` : undefined} actions={q.data?.can_edit && <NewButton words="Hold money" onClick={() => setAdding(true)} />}>
        {(held.length > 1 || payer) && <MoreFilters active={payer ? 1 : 0}><PayerFilter value={payer} only={held} onChange={(v) => setParams({ ...(tab === 'all' ? { tab } : {}), ...(v ? { payer: v } : {}) })} /></MoreFilters>}
      </ListHead>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load unapplied money" /> : (
        <DataTable<Credit> opens={{ to: (c) => paths.unappliedItem(c.id) }} rowKey="id" loading={q.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Why', 'Refund', 'Received']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (t) => count(t, 'amount') }} locale={{ emptyText: <Nothing title={tab === 'open' ? 'All payer money is applied' : 'No unapplied money yet'} /> }} columns={[
          { title: 'Payer', key: 'p', render: (_, c) => <Named name={c.payer} number={c.number} /> }, { title: 'Why', key: 'w', className: 'ls-wide', render: (_, c) => <Cut>{KIND[c.kind] ?? c.kind}</Cut> },
          { title: 'Refund', key: 'r', render: (_, c) => openRefund(c) && <RefundTag move={openRefund(c)} /> }, { title: 'Check or transfer', key: 'f', render: (_, c) => c.reference ?? '' }, { title: 'Received', key: 'd', render: (_, c) => <span className="ss-keep">{formatDate(c.received_on)}</span> },
          { title: 'Received amount', key: 'a', align: 'right', render: (_, c) => <Money value={c.amount} /> }, { title: 'Not applied', key: 'l', align: 'right', render: (_, c) => <Money value={c.left_amount} strong /> },
        ]} />
      )}
      {adding && <HoldMoney onClose={() => { setAdding(false); void q.refetch(); }} />}
    </Page>
  );
}

const BACK = { to: paths.unapplied, label: 'Unapplied money' };
export function UnappliedItemPage() {
  const { id } = useParams(); const { can } = useMeta(); const allowed = can('remittance.view'); const q = useCredits({ all: true, credit_id: id }, allowed && Boolean(id)); const c = q.data?.credits[0];
  if (!allowed) return <Page><NoAccess what="see unapplied money" /></Page>;
  if (q.error) return <Page><Head title="Unapplied money" back={BACK} /><LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load this amount" /></Page>;
  if (!q.data) return <Page><Head title="Unapplied money" back={BACK} /><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  return c ? <Item c={c} edit={q.data.can_edit} me={q.data.me} /> : <Page><Head title="Unapplied money" back={BACK} /><Nothing title="This amount does not exist" /></Page>;
}

type Ask = 'apply' | 'transfer' | 'refund' | 'decide' | 'sent';
function Item({ c, edit, me }: { c: Credit; edit: boolean; me: string }) {
  const step = useStep(); const [ask, setAsk] = useState<Ask | null>(null); const close = () => setAsk(null); const refund = openRefund(c); const alone = useAlone(); const mine = refund?.by_id === me && !alone; const nobody = useSecondPerson('payer_refund', Boolean(mine) && refund?.status === 'requested');
  const main = !edit ? null : refund?.status === 'approved' ? <Button type="primary" onClick={() => setAsk('sent')}>Record refund</Button> : refund && !mine ? <Button type="primary" onClick={() => setAsk('decide')}>Review refund</Button> : has(c) ? <Button type="primary" onClick={() => setAsk('apply')}>Apply to charge</Button> : null;
  const more = edit ? [...(has(c) && refund && !(refund.status === 'requested' && mine) ? [{ key: 'a', label: 'Apply to charge', onClick: () => setAsk('apply') }] : []), ...(has(c) ? [{ key: 't', label: 'Move to another payer', onClick: () => setAsk('transfer') }, { key: 'r', label: 'Request refund', onClick: () => setAsk('refund') }] : []), ...(refund?.status === 'requested' && mine ? [{ key: 'w', label: 'Withdraw refund request', onClick: () => setAsk('decide') }] : [])] : [];
  return (
    <Page>
      <Head tab="Unapplied money" back={BACK} title={c.number} status={refund ? <RefundTag move={refund} /> : has(c) ? <Status tone="warn">Open</Status> : <Status tone="good">Done</Status>} about={has(c) ? `${money(c.left_amount)} of ${money(c.amount)} from ${c.payer} is unapplied` : `${money(c.amount)} from ${c.payer}`} actions={<>{more.length > 0 && <MoreActions items={more} />}{main}</>} />
      <Notice of={[nobody, refund?.status === 'requested' && { tone: 'info', title: mine ? `Your refund of ${money(refund.amount)} is pending second approval` : `${refund.by} asks for a refund of ${money(refund.amount)}`, why: mine ? 'Someone else who posts payments approves it.' : refund.reason }, refund?.status === 'approved' && { tone: 'info', title: `The refund of ${money(refund.amount)} is approved`, why: 'Your agency sends the money. Then record how it was sent.' }]} />
      <Columns side={<Side title="Amounts"><Facts items={[['Not applied', <Money key="l" value={c.left_amount} strong />], ['Received', `${money(c.amount)}, ${formatDate(c.received_on)}`], ['Why', KIND[c.kind] ?? c.kind], ['Check or transfer', c.reference ?? 'No number'], c.remittance_id && ['Remittance', <Link key="r" to={paths.remittance(c.remittance_id)}>{c.remittance}</Link>], ['Held by', c.created_by_name]]} /></Side>}>
        <Section title="Comment"><p className="ss-longtext">{c.comment}</p></Section>
        <Section title="Where it went">
          {!c.moves.length ? <Nothing title="Nothing applied yet" /> : <DataTable<Move> opens={null} rowKey="id" pagination={false} scroll={{ x: 'max-content' }} dataSource={c.moves} cards={['Amount', 'Reason', 'By']} columns={[
            { title: 'Step', key: 's', render: (_, m) => (m.kind === 'applied' ? <>Applied to <Link to={`${paths.charges}?tab=all&charge=${m.line_id}`}>{m.line}</Link></> : m.kind === 'transferred' ? `Moved to ${m.other ?? 'another payer'}` : <RefundTag move={m} />) },
            { title: 'Reason', key: 'r', render: (_, m) => <span className="bl-needs">{m.reason}{m.decided_by && <span className="bl-under">{m.status === 'returned' ? 'Returned' : 'Approved'} by {m.decided_by}{m.decision_note ? `: ${m.decision_note}` : ''}</span>}{m.sent_on && <span className="bl-under">{HOW.find((h) => h.value === m.method)?.label} {m.proof}, {formatDate(m.sent_on)}</span>}</span> },
            { title: 'By', key: 'b', render: (_, m) => <>{m.by}<span className="bl-under">{formatDateTime(m.at)}</span></> }, { title: 'Amount', key: 'a', align: 'right', render: (_, m) => <Money value={m.amount} strong /> },
          ]} />}
        </Section>
      </Columns>
      {ask === 'apply' && <FormDialog<Record<string, unknown>> title="Apply to a charge" ok="Apply" onClose={close} onSave={(v) => step('apply_payer_credit', { credit_id: c.id, ...v }, 'Posted to the charge')}><ChargeField payerId={c.payer_id} /><Amount max={c.left_amount} /><ReasonField /></FormDialog>}
      {ask === 'transfer' && <FormDialog<Record<string, unknown>> title="Move to another payer" ok="Move" initial={{ amount: c.left_amount }} onClose={close} onSave={(v) => step('transfer_payer_credit', { credit_id: c.id, ...v }, 'Moved to the other payer')}><Form.Item name="to_payer_id" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" /></Form.Item><Amount max={c.left_amount} /><ReasonField /></FormDialog>}
      {ask === 'refund' && <FormDialog<Record<string, unknown>> title="Request refund" ok="Request refund" about="A second person must approve the refund." initial={{ amount: c.left_amount }} onClose={close} onSave={(v) => step('request_payer_refund', { credit_id: c.id, ...v }, 'Refund requested')}><SecondPerson step="payer_refund" /><Amount max={c.left_amount} /><ReasonField /></FormDialog>}
      {ask === 'decide' && refund && (mine
        ? <FormDialog<{ note: string }> title="Withdraw refund request" ok="Withdraw" about={`${money(refund.amount)} goes back to unapplied money.`} onClose={close} onSave={(v) => step('decide_payer_refund', { refund_id: refund.id, approve: false, note: v.note.trim() }, 'Refund request withdrawn')}><ReasonField name="note" /></FormDialog>
        : <FormDialog<{ decision: string; note?: string }> title={`Refund of ${money(refund.amount)}`} ok="Save decision" about={`${refund.by}: ${refund.reason}`} onClose={close} onSave={(v) => step('decide_payer_refund', { refund_id: refund.id, approve: v.decision === 'yes', note: v.note?.trim() || null }, v.decision === 'yes' ? 'Refund approved' : 'Refund returned')}>
          <Form.Item name="decision" label="Decision" rules={[required('Decision')]}><Choose options={[{ value: 'yes', label: 'Approve' }, { value: 'no', label: 'Return' }]} /></Form.Item><Form.Item noStyle dependencies={['decision']}>{(f) => (f.getFieldValue('decision') === 'no' ? <ReasonField name="note" /> : null)}</Form.Item></FormDialog>)}
      {ask === 'sent' && refund && <FormDialog<Record<string, unknown>> title="Record refund" ok="Record refund" about={`${money(refund.amount)} went back to ${c.payer}.`} initial={{ sent_on: agencyToday() }} onClose={close} onSave={(v) => step('record_payer_refund', { refund_id: refund.id, ...v }, 'Refund recorded')}><Form.Item name="method" label="Submission method" rules={[required('Submission method')]}><Select placeholder="Select" options={HOW} /></Form.Item><Form.Item name="sent_on" label="Date sent" rules={[required('Date sent')]}><DateInput what="Date sent" max="today" /></Form.Item><Form.Item name="proof" label="Check or confirmation number" rules={[required('Check or confirmation number')]}><Input maxLength={300} /></Form.Item></FormDialog>}
    </Page>
  );
}

/** A takeback the payer put on the wrong charge. */
export function MoveTakeback({ line, payerId, onClose }: { line: { id: string; paid: number | string | null }; payerId: string | null; onClose: () => void }) {
  const step = useStep(); const max = Math.abs(Number(line.paid ?? 0));
  return <FormDialog<Record<string, unknown>> title="Move takeback" ok="Move" initial={{ amount: max }} onClose={onClose} onSave={(v) => step('move_payer_takeback', { remittance_line_id: line.id, ...v }, 'Takeback moved')}><ChargeField payerId={payerId} label="Charge" /><Amount max={max} /><ReasonField /></FormDialog>;
}

/** Takes back part of what was posted, charge by charge, with the first payment beside it. */
export function NegativePayment({ claim, lines, onClose }: { claim: Claim; lines: Charge[]; onClose: () => void }) {
  const step = useStep(); const paid = lines.filter((l) => Number(l.paid ?? 0) > 0);
  return (
    <FormDialog<{ amounts?: Record<string, number | null>; reference?: string; reason: string }> title="Post negative payment" ok="Post" disabled={!paid.length} onClose={onClose} onSave={async (v) => {
      const list = Object.entries(v.amounts ?? {}).filter(([, a]) => Number(a) > 0).map(([charge_id, amount]) => ({ charge_id, amount: Number(amount) })); if (!list.length) throw new Error('Enter an amount for at least one charge.');
      try { await step('post_negative_payment', { claim_id: claim.id, lines: list, reference: v.reference || null, reason: v.reason }, 'Negative payment posted'); }
      catch (e) { const f = e instanceof ApiError ? e.fields[0] : undefined; const at = f && /^lines\.(\d+)\./.exec(f.path); if (at) throw new Error(`${paid.find((l) => l.id === list[Number(at[1])]?.charge_id)?.number ?? 'Charge'}: ${f.message}`); throw e; }
    }}>
      {!paid.length ? <Nothing title="No payments on this claim" /> : <>{paid.map((l) => <Form.Item key={l.id} name={['amounts', l.id]} label={`${l.number}, ${formatDate(l.service_date)}`} extra={`${money(l.paid)} paid`}><InputNumber min={0} max={Number(l.paid)} precision={2} prefix="−$" className="ss-full" /></Form.Item>)}<Form.Item name="reference" label="Payer reference"><Input maxLength={120} /></Form.Item><ReasonField /></>}
    </FormDialog>
  );
}

export function MoveBalance({ charges, onClose }: { charges: Charge[]; onClose: () => void }) {
  const step = useStep(); const owed = charges.filter((l) => Number(l.balance ?? 0) > 0.004);
  return (
    <FormDialog<Record<string, unknown>> title="Move balance" ok="Move" disabled={!owed.length} initial={{ to: 'next_payer', charge_id: owed.length === 1 ? owed[0]!.id : undefined }} onClose={onClose} onSave={(v) => step('transfer_charge_balance', { ...v, amount: v.amount ?? null }, v.to === 'member' ? 'Balance moved to the member' : 'Claim to the next payer started')}>
      {!owed.length ? <Nothing title="No balance on this claim" /> : <>
        <Form.Item name="to" label="Move to" rules={[required('Move to')]}><Choose options={[{ value: 'next_payer', label: 'Next payer' }, { value: 'member', label: 'Member' }]} /></Form.Item>
        <Form.Item name="charge_id" label="Charge" rules={[required('Charge')]}><Select placeholder="Select" options={owed.map((l) => ({ value: l.id, label: `${l.number}, ${formatDate(l.service_date)}, ${money(l.balance)}` }))} /></Form.Item>
        <Form.Item noStyle dependencies={['to']}>{(f) => (f.getFieldValue('to') === 'member' ? <Form.Item name="amount" label="Amount" extra="Leave blank to move the whole balance."><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item> : null)}</Form.Item><ReasonField />
      </>}
    </FormDialog>
  );
}
