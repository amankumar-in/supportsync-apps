// One remittance: its lines with what posting would write, lines without a charge, adjustments of the payment as a whole, for a roster the months the
// payer left out, and the file as received. The payment, its deposit and what is left stand beside it.
import { OwnHead } from '../../platform/RecordOffers';
import { App, Button, Form, Input, InputNumber, Skeleton, Tabs } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { RecordHistory } from '../../platform/RecordPage';
import { Columns, Count, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Side } from '../../ui/Page';
import { act } from '../cards/data';
import { billingPost, useBillingRefresh, useRemittance } from './data';
import { HoldMoney } from './PayerCredits';
import { OpenLines, RemitLines, waitingCount } from './RemitLines';
import { NotPaidTable, type NotPaid } from './RemitRoster';
import { depositOff, isOpenDifference, isWaiting, plbWords, sum } from './remitShared';
import { entryReason } from './Ledger';
import { copyText, count, FormDialog, label, LoadError, Money, money, NoAccess, paths, PickTag, required, saveText, usePickLabel } from './shared';
import type { LedgerEntry, Remittance, RemittanceDetail } from './types';

const BACK = { to: paths.remittances, label: 'Remittances' }; const TABS = ['lines', 'unmatched', 'not-paid', 'payment', 'file'];
export function RemittancePage() {
  const { id } = useParams(); const { can } = useMeta(); const allowed = can('remittance.view'); const query = useRemittance(allowed ? id : null);
  if (!allowed) return <Page><NoAccess what="see remittances" /></Page>;
  if (query.error) return <Page><Head title="Remittance" back={BACK} />{query.error instanceof ApiError && query.error.status === 404 ? <Nothing title="This remittance does not exist" /> : <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this remittance" />}</Page>;
  if (!query.data) return <Page><Head title="Remittance" back={BACK} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  return <Detail key={query.data.remittance.id} d={query.data} />;
}

interface PostResult { posted: number; unmatched: number; held: number; denials: number; underpayments: number }
function Detail({ d }: { d: RemittanceDetail }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const pick = usePickLabel(); const [params, setParams] = useSearchParams(); const [ask, setAsk] = useState<'hold' | 'deposit' | null>(null); const [posting, setPosting] = useState<string[] | 'all' | null>(null);
  const r = d.remittance; const canPost = can('billing.post'); const waiting = waitingCount(d.lines); const held = d.lines.filter((l) => isWaiting(l) && d.proposals[l.id]?.held); const unsaid = held.filter(isOpenDifference); const ready = waiting - held.length; const left = Number(r.unposted ?? 0); const off = depositOff(r); const plb = Number(r.provider_adjustment_total ?? 0);
  const roster = r.source === 'roster'; const months = useQuery({ queryKey: ['billing', 'roster-not-paid', r.id], queryFn: () => act<{ members: NotPaid[] }>('list_roster_not_paid', { remittance_id: r.id }), enabled: roster });
  const asked = params.get('tab') ?? ''; const tab = TABS.includes(asked) ? asked : 'lines'; const setTab = (t: string) => setParams(t === 'lines' ? {} : { tab: t }, { replace: true });
  const extra = left > 0.004 && !waiting && !d.unmatched.length; const adjusts = (r.provider_adjustments ?? []).length + d.ledger.length;
  const mine = posting === 'all' ? d.lines.filter((l) => isWaiting(l) && !d.proposals[l.id]?.held) : d.lines.filter((l) => posting?.includes(l.id)); const opens = mine.filter((l) => d.proposals[l.id]?.opens).length;
  const post = async (v: { on: string }) => {
    const out = await billingPost<PostResult>(`/remittances/${r.id}/post`, { ...(posting === 'all' ? {} : { lineIds: posting }), postingDate: v.on }); refresh(); const work = out.denials + out.underpayments;
    message[out.held || out.unmatched ? 'warning' : 'success'](`${out.posted ? `${count(out.posted, 'line')} posted` : 'Nothing posted'}${work ? `, ${work} sent to Denials and follow-up` : ''}${out.held ? `, ${out.held} waiting for a correction` : ''}${out.unmatched ? `, ${out.unmatched} without a charge` : ''}`, 6);
  };
  return (
    <Page>
      <OwnHead of="remittance" id={r.id} tab="Remittance" back={BACK} title={`Remittance ${r.number}`} status={<PickTag list="remit_status" value={r.status} fallback="New" />} about={<span><Money value={r.total_paid} /> from {label(r, 'payer_id', r.payer_name_on_file ?? 'the payer')}, {formatDate(r.payment_date)}</span>}
        actions={<><MoreActions items={[...(canPost ? [{ key: 'dep', label: off === null ? 'Record deposit' : 'Change deposit', onClick: () => setAsk('deposit') }] : []), ...(canPost && left > 0.004 && r.payer_id ? [{ key: 'hold', label: 'Hold as unapplied money', onClick: () => setAsk('hold') }] : []), { key: 'print', label: 'Print', onClick: () => window.print() }]} />{canPost && ready > 0 && <Button type="primary" onClick={() => setPosting('all')}>Post {count(ready, 'line')}</Button>}</>} />
      <Notice of={[
        d.fileMissing && { tone: 'bad', title: 'The payer’s file is missing', why: 'It is no longer in the file store. Ask SupportSync support to restore it.' },
        r.balanced === false && { tone: 'bad', title: r.source === '835' ? 'The payer’s figures don’t add up' : 'A line needs a correction', why: r.source === '835' ? 'The payment total doesn’t equal claims paid less adjustments. Ask the payer for a corrected remittance.' : 'Lines marked as posting errors wait until they are corrected.', details: (r.issues ?? []).length > 0 && <ul className="bl-plain">{r.issues!.map((x) => <li key={x}>{x}</li>)}</ul> },
        r.balanced !== false && unsaid.length === 0 && (r.issues ?? []).length > 0 && waiting > 0 && { tone: 'warn', title: count(r.issues!.length, 'note') + ' on the payer’s file', details: <ul className="bl-plain">{r.issues!.map((x) => <li key={x}>{x}</li>)}</ul> },
        unsaid.length > 0 && { tone: 'warn', title: `${count(unsaid.length, 'line')} with a difference`, why: 'Enter the difference reason to post the line.' },
        d.unmatched.length > 0 && { tone: 'warn', title: `${count(d.unmatched.length, 'line')} without a charge`, why: `${money(sum(d.unmatched.map((l) => l.paid)))} is on hold until the lines are matched.`, action: tab !== 'unmatched' && <Button size="small" onClick={() => setTab('unmatched')}>Match lines</Button> },
        extra && { tone: 'warn', title: `${money(left)} of the payment is on no claim`, why: 'Hold it as unapplied money until you know what it’s for.', action: canPost && r.payer_id && <Button size="small" onClick={() => setAsk('hold')}>Hold money</Button> },
        off !== null && off !== 0 && { tone: 'warn', title: `The deposit is ${money(Math.abs(off))} ${off > 0 ? 'more' : 'less'} than the remittance`, why: 'Check the bank statement and the check number.' },
      ]} />
      <Columns side={<>
        <Side title="Payment"><Facts items={[['Paid', <Money key="p" value={r.total_paid} strong />], ['On claims', money(r.claims_paid ?? sum([...d.lines, ...d.unmatched].map((l) => l.paid)))], plb !== 0 && [plb < 0 ? 'Added by the payer' : 'Kept by the payer', money(Math.abs(plb))], ['Posted', money(r.posted ?? 0)], ['Not posted', Math.abs(left) > 0.004 ? money(left) : 'Nothing'], [pick('payment_method', r.payment_method) || 'Reference', r.payment_reference ?? 'No number'], ['Payment date', formatDate(r.payment_date)], r.issued_on ? ['Remittance date', formatDate(r.issued_on as string)] : false, ['Source', pick('remit_source', r.source)], r.payer_name_on_file && r.payer_name_on_file !== label(r, 'payer_id', '') && ['Payer’s name on it', r.payer_name_on_file], ['Added', `${formatDateTime(r.created_at)}${r._labels?.created_by ? `, ${r._labels.created_by}` : ''}`]]} /></Side>
        <Side title="Bank deposit" extra={canPost && <Button size="small" type="text" onClick={() => setAsk('deposit')}>{off === null ? 'Record' : 'Change'}</Button>}>{off === null ? <p className="bl-under">No deposit yet</p> : <Facts items={[['Amount', money(r.deposit_amount)], ['Date', formatDate(r.deposit_date)], r.deposit_reference && ['Reference', r.deposit_reference]]} />}</Side>
        {r.notes && <Side title="Notes"><p className="ss-longtext">{r.notes}</p></Side>}
      </>}>
        <Tabs className="ss-view-tabs" activeKey={tab} onChange={setTab} items={[
          { key: 'lines', label: <>Lines{waiting ? <Count n={waiting} /> : null}</>, children: <><RemitLines remittance={r} lines={d.lines} proposals={d.proposals} canPost={canPost} onPost={setPosting} />{d.hidden > 0 && <p className="bl-under">{count(d.hidden, 'line')} outside your caseload.</p>}</> },
          { key: 'unmatched', label: <>Without a charge{d.unmatched.length ? <Count n={d.unmatched.length} /> : null}</>, children: <OpenLines lines={d.unmatched} payerId={r.payer_id} canPost={canPost} /> },
          ...(roster ? [{ key: 'not-paid', label: <>Caseload not paid{months.data?.members.length ? <Count n={months.data.members.length} /> : null}</>, children: months.error ? <LoadError error={months.error} onRetry={() => void months.refetch()} /> : !months.data ? <Skeleton active /> : months.data.members.length ? <NotPaidTable rows={months.data.members} /> : <Nothing title="Every month on the caseload is paid" /> }] : []),
          ...(adjusts || r.source === '835' ? [{ key: 'payment', label: 'Adjustments of the payment', children: <PaymentLevel d={d} /> }] : []),
          ...(d.hasFile ? [{ key: 'file', label: 'File', children: <OriginalFile r={r} /> }] : []),
        ]} />
        <Folds><Fold title="Change history"><RecordHistory object="remittance" id={r.id} /></Fold></Folds>
      </Columns>
      {ask === 'hold' && <HoldMoney payerId={r.payer_id} remittanceId={r.id} max={left} onClose={() => setAsk(null)} />}
      {ask === 'deposit' && <DepositDialog r={r} onClose={() => setAsk(null)} />}
      {posting && <FormDialog<{ on: string }> title={`Post ${count(mine.length, 'line')}`} ok="Post" about={`${money(sum(mine.map((l) => l.paid)))} posts to the ledger${opens ? `, and ${count(opens, 'line')} ${opens === 1 ? 'opens' : 'open'} a follow-up item` : ''}. Only a reversal can undo it.`} initial={{ on: agencyToday() }} onClose={() => setPosting(null)} onSave={post}><Form.Item name="on" label="Posting date" rules={[required('Posting date')]}><DateInput what="Posting date" max="today" /></Form.Item></FormDialog>}
    </Page>
  );
}

function DepositDialog({ r, onClose }: { r: Remittance; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const first = depositOff(r) === null;
  return (
    <FormDialog<{ date: string; amount: number; reference?: string }> title={first ? 'Record deposit' : 'Change deposit'} ok={first ? 'Record deposit' : 'Save'} onClose={onClose} initial={{ date: r.deposit_date ?? r.payment_date ?? agencyToday(), amount: Number(r.deposit_amount ?? r.total_paid), reference: r.deposit_reference ?? r.payment_reference ?? undefined }}
      onSave={async (v) => { const out = await billingPost<{ remittance: Remittance }>(`/remittances/${r.id}/deposit`, { date: v.date, amount: v.amount, reference: v.reference?.trim() || null }); refresh(); message.success(out.remittance.status === 'reconciled' ? 'Remittance reconciled' : 'Deposit saved'); }}>
      <Form.Item name="date" label="Deposit date" rules={[required('Deposit date')]}><DateInput what="Deposit date" max="today" /></Form.Item>
      <Form.Item noStyle dependencies={['amount']}>{(f) => { const v = f.getFieldValue('amount') as number | null | undefined; const off = v === null || v === undefined ? null : sum([v, -Number(r.total_paid)]); return <Form.Item name="amount" label="Amount in the bank" rules={[{ required: true, message: 'Amount in the bank is required.' }]} extra={off === null ? undefined : off === 0 ? 'Same as the remittance' : `${money(Math.abs(off))} ${off > 0 ? 'more' : 'less'} than the remittance`}><InputNumber className="ss-full" precision={2} prefix="$" /></Form.Item>; }}</Form.Item>
      <Form.Item name="reference" label="Reference"><Input maxLength={80} placeholder="Trace or deposit number" /></Form.Item>
    </FormDialog>
  );
}

function PaymentLevel({ d }: { d: RemittanceDetail }) {
  const pick = usePickLabel(); const list = d.remittance.provider_adjustments ?? []; if (!list.length && !d.ledger.length) return <Nothing title="No adjustments of the payment" />;
  return (
    <>
      {list.length > 0 && <DataTable opens={null} rowKey={(a) => `${a.reason}-${a.reference}-${a.amount}`} dataSource={list} pagination={false} scroll={{ x: 'max-content' }} cards={['Effect', 'Amount']} columns={[{ title: 'Reason', key: 'r', render: (_, a) => <><b>{plbWords(a.reason)}</b><span className="bl-under"><span className="bl-code">{a.reason}</span> {a.meaning ?? ''}</span></> }, { title: 'Effect', key: 'e', render: (_, a) => (Number(a.amount) < 0 ? 'Added to the payment' : 'Taken from the payment') }, { title: 'Payer reference', key: 'f', render: (_, a) => a.reference ?? 'None' }, { title: 'Amount', key: 'a', align: 'right', render: (_, a) => <Money value={Math.abs(Number(a.amount))} strong /> }]} />}
      {d.ledger.length > 0 && <DataTable<LedgerEntry> className="ss-gap-top" opens={null} rowKey="id" dataSource={d.ledger} pagination={false} scroll={{ x: 'max-content' }} cards={['Type', 'Amount']} columns={[{ title: 'Ledger entry', key: 'n', render: (_, e) => <b className="ss-keep">{e.number}</b> }, { title: 'Type', key: 't', render: (_, e) => pick('billing_tx_type', e.type) }, { title: 'Posted', key: 'p', render: (_, e) => formatDate(e.posted_on) }, { title: 'Reason', key: 'r', render: (_, e) => <span className="bl-needs">{entryReason({ ...e, reference: null }, pick)}</span> }, { title: 'Amount', key: 'a', align: 'right', render: (_, e) => <Money value={e.amount} strong /> }]} />}
    </>
  );
}

function OriginalFile({ r }: { r: Remittance }) {
  const { message } = App.useApp(); const record = useRecord('remittance', r.id); if (record.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (record.error) return <LoadError error={record.error} onRetry={() => void record.refetch()} title="Could not load the file" />;
  const raw = typeof record.data?.raw_835 === 'string' ? record.data.raw_835 : ''; if (!raw) return <Nothing title="Your role cannot see this file" />;
  return (
    <div className="bl-stack-tight">
      <div className="bl-row bl-no-print"><Button onClick={() => void copyText(raw).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button><Button onClick={() => saveText(`${r.number}.835`, raw)}>Download</Button></div>
      <pre className="bl-pre" tabIndex={0} aria-label="Text of the 835">{raw.replace(/~\s*/g, '~\n').trim()}</pre>
      <span className="bl-under">SHA-256 {String(record.data?.file_sha256 ?? 'not recorded')}</span>
    </div>
  );
}
