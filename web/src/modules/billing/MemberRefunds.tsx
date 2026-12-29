// Money given back to a member in cash, by check or by bank transfer: asked for from the member's credit, decided by a second person, paid and recorded.
// Precedent: patient refunds in Tebra and athenahealth. A card payment is refunded to the card, on the card payment itself.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Facts, MoreActions, Nothing, Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { listRefunds, type MemberRefund, type MemberRefunds } from './memberData';
import { Amount, useDone, type Filters } from './memberShared';
import { States } from './PaymentsFrame';
import { SecondPerson, useSecondPerson } from './SecondPerson';
import { count, FormDialog, LoadError, Money, money, paths, PickTag, ReasonField, required, usePickLabel } from './shared';

const METHODS = [{ value: 'check', label: 'Check' }, { value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank transfer' }];
const isOpen = (r: MemberRefund) => r.status === 'requested' || r.status === 'approved';
export const useRefunds = (input: { all?: boolean; member_id?: string }, on = true) => useQuery({ queryKey: ['billing', 'member-refunds', input], queryFn: () => listRefunds(input), enabled: on });

export function RefundsTab({ filters }: { filters: Filters }) {
  const all = filters.get('show') === 'all'; const q = useRefunds({ all }); const [open, setOpen] = useState<string | null>(null); const rows = q.data?.refunds ?? [];
  return (
    <>
      <States value={all ? 'all' : 'open'} go={(v) => filters.set({ show: v === 'all' ? 'all' : null })} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load refunds" /> : <RefundTable rows={rows} loading={q.isLoading} onOpen={setOpen} empty={all ? 'No refunds yet' : 'No open refunds'} />}
      {q.data && <RefundPanel refund={rows.find((r) => r.id === open) ?? null} rights={q.data} onClose={() => setOpen(null)} />}
    </>
  );
}
export function RefundTable({ rows, loading, onOpen, empty, own }: { rows: MemberRefund[]; loading?: boolean; onOpen: (id: string) => void; empty: string; /** On one member's account, so without the name. */ own?: boolean }) {
  return (
    <DataTable<MemberRefund> className="pg-rows" opens={{ run: (r) => onOpen(r.id) }} rowKey="id" loading={loading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Refund', 'Amount', 'Status']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'refund') }} locale={{ emptyText: <Nothing sign={own ? undefined : 'check'} title={empty} /> }} columns={[
      ...(own ? [] : [{ title: 'Member', key: 'm', render: (_: unknown, r: MemberRefund) => <b className="ss-keep">{r.member_name}</b> }]), { title: 'Refund', key: 'n', render: (_, r) => (own ? <b className="ss-keep">{r.number}</b> : r.number) }, { title: 'Reason', key: 'r', render: (_, r) => <span className="bl-needs">{r.reason}</span> },
      { title: 'Asked for', key: 'a', render: (_, r) => <span className="ss-keep">{formatDate(r.requested_on)}</span> }, { title: 'Status', key: 's', render: (_, r) => <PickTag list="member_refund_status" value={r.status} /> }, { title: 'Amount', key: 'd', align: 'right', render: (_, r) => <Money value={r.amount} strong /> },
    ]} />
  );
}

/** What this person can do with a refund now, for the panel and for the notice on the account. */
export const refundStep = (r: MemberRefund, rights: Pick<MemberRefunds, 'can_ask' | 'can_approve' | 'two_people'>): 'decide' | 'pay' | null => (r.status === 'approved' && rights.can_ask ? 'pay' : r.status === 'requested' && rights.can_approve && (!r.asked_by_me || !rights.two_people) ? 'decide' : null);
export type RefundAsk = { kind: 'decide' | 'pay' | 'withdraw'; refund: MemberRefund };
export function RefundPanel({ refund: r, rights, onClose }: { refund: MemberRefund | null; rights: MemberRefunds; onClose: () => void }) {
  const [ask, setAsk] = useState<RefundAsk | null>(null); const pick = usePickLabel(); const nobody = useSecondPerson('member_refund', Boolean(r?.asked_by_me) && r?.status === 'requested' && rights.two_people); if (!r) return null; const step = refundStep(r, rights); const waits = r.status === 'requested' && !step;
  return (
    <Drawer open size={640} onClose={onClose} title={<span className="bl-row">Refund {r.number}<PickTag list="member_refund_status" value={r.status} /></span>} extra={<div className="bl-row">{rights.can_ask && isOpen(r) && <MoreActions items={[{ key: 'w', label: 'Withdraw refund', onClick: () => setAsk({ kind: 'withdraw', refund: r }) }]} />}{step && <Button type="primary" onClick={() => setAsk({ kind: step, refund: r })}>{step === 'pay' ? 'Record refund' : 'Review refund'}</Button>}</div>}>
      <Notice of={[nobody, waits && !nobody && { tone: 'info', title: 'Waits for a second person', why: 'Somebody other than the requester who may approve write-offs and refunds, or an administrator, must approve.' }, r.status === 'approved' && { tone: 'info', title: `Pay ${r.member_name} ${money(r.amount)}`, why: 'Your agency pays the member. Then record how it was paid.' }]} />
      <Facts items={[['Member', <Link key="m" to={paths.memberAccount(r.member_id)}>{r.member_name}</Link>], ['Amount', <Money key="a" value={r.amount} strong />], ['Refund method', pick('member_refund_method', r.method)], ['Reason', r.reason], ['Requested by', `${r.asked_by ?? 'Unknown'}, ${formatDateTime(r.requested_on)}`],
        r.decided_by && [r.status === 'returned' ? 'Not approved by' : 'Approved by', r.decided_by], r.decision_note && ['Comment', r.decision_note], r.sent_on && ['Paid', `${formatDate(r.sent_on)}, ${r.proof ?? ''}`]]} />
      {ask && <RefundDialog ask={ask} onClose={() => setAsk(null)} />}
    </Drawer>
  );
}
export function RefundDialog({ ask: { kind, refund: r }, onClose }: { ask: RefundAsk; onClose: () => void }) {
  const done = useDone();
  if (kind === 'withdraw') return <FormDialog<{ reason: string }> title="Withdraw refund" ok="Withdraw" about={`${money(r.amount)} returned to the member’s credit`} onClose={onClose} onSave={(v) => done(act('withdraw_member_refund', { member_refund_id: r.id, reason: v.reason.trim() }), 'Refund withdrawn')}><ReasonField /></FormDialog>;
  if (kind === 'decide') return (
    <FormDialog<{ decision: string; note?: string }> title={`Decide refund of ${money(r.amount)}`} ok="Save decision" about={`${r.asked_by ?? 'A colleague'}: ${r.reason}`} onClose={onClose} onSave={(v) => done(act('decide_member_refund', { member_refund_id: r.id, approve: v.decision === 'yes', note: v.note?.trim() || null }), v.decision === 'yes' ? 'Refund approved' : 'Refund not approved')}>
      <Form.Item name="decision" label="Decision" rules={[required('Decision')]}><Choose options={[{ value: 'yes', label: 'Approve' }, { value: 'no', label: 'Deny' }]} /></Form.Item>
      <Form.Item noStyle dependencies={['decision']}>{(f) => (f.getFieldValue('decision') === 'no' ? <ReasonField name="note" /> : null)}</Form.Item>
    </FormDialog>
  );
  return (
    <FormDialog<Record<string, string>> title="Record refund" ok="Record refund" about={`${money(r.amount)} was paid to ${r.member_name}.`} initial={{ method: r.method, sent_on: agencyToday() }} onClose={onClose} onSave={(v) => done(act('record_member_refund', { member_refund_id: r.id, ...v }), 'Refund recorded')}>
      <Form.Item name="method" label="Refund method" rules={[required('Refund method')]}><Choose options={METHODS} /></Form.Item><Form.Item name="sent_on" label="Date paid" rules={[required('Date paid')]}><DateInput what="Date paid" max="today" /></Form.Item>
      <Form.Item noStyle dependencies={['method']}>{(f) => { const words = f.getFieldValue('method') === 'cash' ? 'Cash received by' : f.getFieldValue('method') === 'bank' ? 'Transfer number' : 'Check number'; return <Form.Item name="proof" label={words} rules={[required(words)]}><Input maxLength={300} /></Form.Item>; }}</Form.Item>
    </FormDialog>
  );
}
export function RequestRefund({ memberId, credit, onClose }: { memberId: string; credit: number; onClose: () => void }) {
  const done = useDone();
  return (
    <FormDialog<Record<string, unknown>> title="Refund credit" ok="Request refund" about="A second person approves it before the money goes back. A card payment is refunded to the card instead, under Card payments." initial={{ amount: credit, method: 'check' }} onClose={onClose} onSave={(v) => done(act('request_member_refund', { member_id: memberId, ...v }), 'Refund requested')}>
      <SecondPerson step="member_refund" /><Amount max={credit} /><Form.Item name="method" label="Refund method" rules={[required('Refund method')]}><Choose options={METHODS} /></Form.Item><ReasonField />
    </FormDialog>
  );
}
