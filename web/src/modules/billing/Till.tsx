// The till: the cash, checks and money orders one person took on a day, counted against the receipts. Precedent: day-end close in Tebra.
import { Button, Form, Input, InputNumber, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { Facts, Nothing, Notice, Section, Sums } from '../../ui/Page';
import { billingPost, useAlone, useBilling } from './data';
import type { Till } from './memberData';
import { useDone, type Filters } from './memberShared';
import { useSecondPerson } from './SecondPerson';
import { count, FormDialog, LoadError, Money, money, paths, ReasonModal, required, usePickLabel, type ReasonRequest } from './shared';

const over = (d: number) => (Math.abs(d) < 0.005 ? 'None' : `${money(Math.abs(d))} ${d > 0 ? 'over' : 'short'}`);
export function TillTab({ filters, canTake }: { filters: Filters; canTake: boolean }) {
  const done = useDone(); const pick = usePickLabel(); const { personName, meta } = useMeta(); const [closing, setClosing] = useState(false); const [reason, setReason] = useState<ReasonRequest | null>(null); const day = filters.get('day'); const user = filters.get('user');
  const asked = new URLSearchParams({ ...(day ? { day } : {}), ...(user ? { user_id: user } : {}) }); const q = useBilling<Till>(['till', asked.toString()], `/till${asked.size ? `?${asked}` : ''}`, { keep: true }); const t = q.data;
  const alone = useAlone(); const nobody = useSecondPerson('till', Boolean(t?.count) && t?.user_id === meta.user.id && t.can_reopen && !alone);
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the till" />; if (!t) return <Skeleton active paragraph={{ rows: 5 }} />;
  const c = t.count; const mustOther = Boolean(c) && t.user_id === meta.user.id && !alone; const reopen = () => setReason({ title: 'Reopen till', okText: 'Reopen till', about: 'Receipts for this day can be added or corrected again. Then count the till again.', onSubmit: (why) => done(billingPost(`/till/${c!.id}/reopen`, { reason: why }), 'Till reopened') });
  return (
    <>
      <div className="ss-list-toolbar"><div className="bl-filter"><DateInput value={t.day} max="today" onChange={(d) => filters.set({ day: (d as string | null) ?? null })} /></div>{t.can_choose && <div className="bl-filter"><UserInput value={t.user_id} onChange={(v) => filters.set({ user: (v as string | null) ?? null })} /></div>}
        {c ? t.can_reopen && !mustOther && <Button onClick={reopen}>Reopen till</Button> : null}</div>
      <Notice of={[nobody, !c && t.reopened.length > 0 && { tone: 'info', title: 'This till was reopened', why: t.reopened.map((r) => r.explanation).filter(Boolean).join(' ') || undefined }]} />
      <Sums of={[['Expected', money(t.expected_total), 'main'], ['Cash', money(t.expected.cash)], ['Checks', money(t.expected.check)], t.expected.money_order > 0 && ['Money orders', money(t.expected.money_order)]]} />
      {c && <Section title="Counted"><Facts items={[['Closed', `${formatDateTime(c.closed_at)}, ${c.number}`], ['Cash', money(c.counted_cash)], ['Checks', money(c.counted_check)], ['Money orders', money(c.counted_money_order)], ['Difference', over(c.difference)], c.explanation && ['Explanation', c.explanation]]} /></Section>}
      <Section title="Receipts" count={t.receipts.length} extra={!c && canTake && t.user_id === meta.user.id && <Button size="small" onClick={() => setClosing(true)}>Count and close</Button>}>
        <DataTable<Till['receipts'][number]> className="pg-rows" opens={{ to: (r) => (r.member ? paths.memberAccount(r.member.id) : ''), when: (r) => Boolean(r.member) }} rowKey="id" dataSource={t.receipts} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'receipt') }} scroll={{ x: 'max-content' }} cards={['Member', 'Payment method', 'Amount']} locale={{ emptyText: <Nothing title={`${personName(t.user_id)} took no cash, check or money order on ${formatDate(t.day)}`} /> }} columns={[
          { title: 'Receipt', key: 'n', render: (_, r) => <b>{r.number}</b> }, { title: 'Member', key: 'w', render: (_, r) => r.member?.name ?? 'Restricted' }, { title: 'Payment method', key: 'm', render: (_, r) => [pick('receipt_method', r.method), r.reference].filter(Boolean).join(' ') }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} strong /> },
        ]} />
      </Section>
      {t.refunds.length > 0 && <Section title="Change given"><Facts items={t.refunds.map((r) => [r.number, money(r.amount)])} /></Section>}
      {closing && <CloseTill till={t} onClose={() => setClosing(false)} />}<ReasonModal request={reason} onClose={() => setReason(null)} />
    </>
  );
}
interface Counted { cash?: number; check?: number; money_order?: number; explanation?: string }
function CloseTill({ till: t, onClose }: { till: Till; onClose: () => void }) {
  const done = useDone(); const amount = (name: keyof Counted, label: string) => <Form.Item name={name} label={label} rules={[{ required: true, message: `${label} is required.` }]}><InputNumber min={0} precision={2} prefix="$" className="ss-full" /></Form.Item>;
  const off = (v: Counted) => Math.round(((v.cash ?? 0) + (v.check ?? 0) + (v.money_order ?? 0) - t.expected_total) * 100) / 100;
  return (
    <FormDialog<Counted> title="Count and close" ok="Close till" about={`${formatDate(t.day)}. ${money(t.expected_total)} is expected.`} initial={{ check: t.expected.check ? undefined : 0, money_order: t.expected.money_order ? undefined : 0 }} onClose={onClose} onSave={(v) => done(billingPost('/till/close', { day: t.day, counted: { cash: v.cash ?? 0, check: v.check ?? 0, money_order: v.money_order ?? 0 }, explanation: v.explanation?.trim() || null }), 'Till closed')}>
      {amount('cash', 'Cash counted')}{amount('check', 'Checks counted')}{amount('money_order', 'Money orders counted')}
      <Form.Item noStyle shouldUpdate>{(f) => { const v = f.getFieldsValue(true) as Counted; if ([v.cash, v.check, v.money_order].some((x) => x === undefined || x === null) || Math.abs(off(v)) < 0.005) return null; return <Form.Item name="explanation" label={`Reason the till is ${over(off(v))}`} rules={[required('Explanation')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} /></Form.Item>; }}</Form.Item>
    </FormDialog>
  );
}
