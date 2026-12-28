// Payment batches: add up the checks, enter each one, and post when the entries equal the total. Precedent: payment batches in
// athenaCollector and Kareo, with a deposit slip to print.
import { PaymentsFrame, States } from './PaymentsFrame';
import { historyItem } from '../../platform/FieldValue';
import { App, Button, Form, Input, InputNumber, Progress, Select, Skeleton, Upload } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { DatePicker } from '../../platform/pickers';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Nothing, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { uploadFile } from '../documents/api';
import { useBillingRefresh } from './data';
import { RemitManual } from './RemitManual';
import { count, errorText, FormDialog, FormError, LoadError, Money, money, MoreFilters, NoAccess, paths, required, usePickLabel } from './shared';
import { askedPayer, PayerFilter } from './payerFilter';

interface Check { ok: boolean; entered: number; checks: number; problems: string[] }
interface Batch { id: string; number: string; name: string; status: 'open' | 'posted'; deposit_date: string; control_total: number; control_count: number | null; note: string | null; posted_at: string | null; posted_total: number | null; check?: Check }
interface Item { id: string; kind: 'payer' | 'member'; payer_id: string | null; payer_name: string | null; member_id: string | null; member_name: string | null; amount: number; method: string; reference: string | null; payment_date: string; note: string | null; document_id: string | null; remittance_id: string | null; remittance_number: string | null; receipt_id: string | null; posted_at: string | null }
interface Opened { batch: Batch; items: Item[]; check: Check }
const day = (v: string) => String(v).slice(0, 10); const from = (i: Item) => (i.kind === 'payer' ? i.payer_name : i.member_name) ?? 'Not named';
const BatchTag = ({ b, ok }: { b: Batch; ok?: boolean }) => (b.status === 'posted' ? <Status tone="good">Posted</Status> : ok ? <Status tone="info">Ready to post</Status> : <Status tone="warn">Open</Status>);

export function PaymentBatchesPage() {
  const { can } = useMeta(); const allowed = can('payment_batch.view'); const navigate = useNavigate(); const [params] = useSearchParams(); const tab = params.get('tab') === 'posted' ? 'posted' : 'open'; const [text, setText] = useState(''); const [q, setQ] = useState(''); const [payer, setPayer] = useState<string>(); const [member, setMember] = useState<string>(); const [dates, setDates] = useState<[string, string]>(); const [adding, setAdding] = useState(false);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const input = { status: tab, ...(q ? { q } : {}), ...askedPayer(payer), ...(member ? { member_id: member } : {}), ...(dates ? { from: dates[0], to: dates[1] } : {}) };
  const list = useQuery({ queryKey: ['billing', 'payment-batches', input], queryFn: () => act<{ batches: Batch[] }>('list_payment_batches', input), enabled: allowed }); const rows = list.data?.batches ?? []; const on = [payer, member, dates].filter(Boolean).length;
  if (!allowed) return null;
  return (
    <PaymentsFrame actions={can('billing.post') && <Button type="primary" onClick={() => setAdding(true)}>New batch</Button>}>
      <div className="ss-list-toolbar">
        <States value={tab} options={[{ value: 'open', label: 'Open', count: tab === 'open' && !on && !q ? rows.length : 0 }, { value: 'posted', label: 'Posted' }]} />
        <Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Name, number or check" aria-label="Search batches" value={text} onChange={(e) => setText(e.target.value)} />
        <MoreFilters active={on}><PayerFilter value={payer} onChange={setPayer} /><LookupInput key={`m${member ?? ''}`} object="member" value={member} placeholder="Member" onChange={(v) => setMember((v as string | null) ?? undefined)} /><DatePicker.RangePicker aria-label="Deposit date" format={DATE_FORMATS} placeholder={['Deposited from', 'to']} value={dates ? [dayjs(dates[0]), dayjs(dates[1])] : null} onChange={(d) => setDates(d?.[0] && d[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : undefined)} /></MoreFilters>
        {(on > 0 || q) && <Button type="text" onClick={() => { setText(''); setQ(''); setPayer(undefined); setMember(undefined); setDates(undefined); }}>Clear</Button>}
      </div>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load payment batches" /> : (
        <DataTable<Batch> opens={{ to: (b) => paths.paymentBatch(b.id) }} rowKey="id" loading={list.isPending} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Control total', 'Entered', 'Deposit date', 'Status']} locale={{ emptyText: <Nothing sign={on || q ? 'search' : 'check'} title={on || q ? 'Nothing found' : tab === 'open' ? 'No open batches' : 'No posted batches'} /> }} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (t) => count(t, 'batch', 'batches') }} columns={[
          { title: 'Batch', key: 'n', render: (_, b) => <><b>{b.name}</b><span className="bl-under">{b.number}</span></> }, { title: 'Deposit date', key: 'd', render: (_, b) => <span className="ss-keep">{formatDate(b.deposit_date)}</span> }, { title: 'Status', key: 's', render: (_, b) => <BatchTag b={b} ok={b.check?.ok} /> },
          { title: tab === 'open' ? 'Entered' : 'Posted', key: 'e', align: 'right', render: (_, b) => <Money value={b.check?.entered ?? b.posted_total ?? 0} /> }, { title: 'Control total', key: 'c', align: 'right', render: (_, b) => <Money value={b.control_total} strong /> },
        ]} />
      )}
      {adding && <BatchForm onClose={() => setAdding(false)} onSaved={(b) => navigate(paths.paymentBatch(b.batch.id))} />}
    </PaymentsFrame>
  );
}

function BatchForm({ batch, onClose, onSaved }: { batch?: Batch; onClose: () => void; onSaved: (b: Opened) => void }) {
  return (
    <FormDialog<{ name: string; deposit_date: string; control_total: number; control_count?: number | null; note?: string }> title={batch ? 'Edit batch' : 'New payment batch'} ok={batch ? 'Save' : 'Start batch'} onClose={onClose} initial={batch ? { name: batch.name, deposit_date: day(batch.deposit_date), control_total: Number(batch.control_total), control_count: batch.control_count, note: batch.note ?? '' } : { deposit_date: agencyToday(), name: `Mail, ${formatDate(agencyToday())}` }}
      onSave={async (v) => onSaved(await act<Opened>('save_payment_batch', { ...(batch ? { batch_id: batch.id } : {}), name: v.name, deposit_date: v.deposit_date, control_total: v.control_total, control_count: v.control_count ?? null, note: v.note?.trim() || null }))}>
      <Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={120} /></Form.Item><Form.Item name="deposit_date" label="Deposit date" rules={[required('Deposit date')]}><DateInput /></Form.Item>
      <div className="bl-form-row"><Form.Item name="control_total" label="Control total" extra="The sum of the checks, added up before entry" rules={[{ required: true, message: 'Control total is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item><Form.Item name="control_count" label="Number of payments"><InputNumber min={1} max={2000} precision={0} className="ss-full" /></Form.Item></div>
      <Form.Item name="note" label="Notes"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
    </FormDialog>
  );
}

const BACK = { to: paths.paymentBatches, label: 'Payment batches' };
export function PaymentBatchPage() {
  const { id } = useParams(); const { can } = useMeta(); const allowed = can('payment_batch.view'); const q = useQuery({ queryKey: ['billing', 'payment-batch', id], queryFn: () => act<Opened>('get_payment_batch', { batch_id: id }), enabled: allowed && Boolean(id) });
  if (!allowed) return <Page><NoAccess what="see payment batches" /></Page>;
  if (q.error) return <Page><Head title="Payment batch" back={BACK} /><LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load this batch" /></Page>;
  return q.data ? <Detail d={q.data} /> : <Page><Head title="Payment batch" back={BACK} /><Skeleton active paragraph={{ rows: 8 }} /></Page>;
}

function Detail({ d }: { d: Opened }) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const method = usePickLabel(); const [params, setParams] = useSearchParams(); const [ask, setAsk] = useState<'add' | 'edit' | null>(null); const [busy, setBusy] = useState(false);
  const { batch, items, check } = d; const open = batch.status === 'open' && can('billing.post'); const total = Number(batch.control_total); const claimsFor = open ? items.find((i) => i.id === params.get('claims') && !i.remittance_id && i.kind === 'payer') : undefined;
  // Every payment is in, and one still has no claims: that is the next thing to do.
  const even = items.length > 0 && Math.abs(total - check.entered) < 0.005; const bare = open && even ? items.find((i) => i.kind === 'payer' && !i.remittance_id && !i.posted_at) : undefined;
  const post = () => modal.confirm({ title: `Post ${money(check.entered)}?`, content: 'The payments go to the ledger. Only a reversal can undo it.', okText: 'Post batch', onOk: async () => { setBusy(true); try { await act('post_payment_batch', { batch_id: batch.id }); message.success('Batch posted'); } catch (e) { message.error(errorText(e), 8); } finally { setBusy(false); refresh(); } } });
  const remove = (i: Item) => modal.confirm({ title: `Remove ${money(i.amount)} from ${from(i)}?`, content: i.remittance_id ? 'The claims entered for it are removed too.' : undefined, okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { try { await act('remove_batch_payment', { item_id: i.id }); refresh(); } catch (e) { message.error(errorText(e)); } } });
  if (claimsFor) return (
    <Page cards parts>
      <Head tab="Payment batch" back={{ to: paths.paymentBatch(batch.id), label: batch.name }} title={`${money(claimsFor.amount)} from ${from(claimsFor)}`} about={[method('payment_method', claimsFor.method), claimsFor.reference, formatDate(claimsFor.payment_date)].filter(Boolean).join(', ')} />
      <RemitManual onCancel={() => setParams({})} onSaved={() => { message.success('Claims saved'); setParams({}); }} batchItem={{ id: claimsFor.id, payerId: claimsFor.payer_id!, paymentDate: day(claimsFor.payment_date), reference: claimsFor.reference ?? undefined, method: claimsFor.method, total: Number(claimsFor.amount) }} />
    </Page>
  );
  return (
    <Page cards parts>
      <Head tab="Payment batch" back={BACK} title={batch.name} status={<BatchTag b={batch} ok={check.ok} />} about={`${batch.number}, deposit of ${formatDate(batch.deposit_date)}`} actions={<><MoreActions items={[{ key: 'p', label: 'Print deposit slip', onClick: () => window.print() }, historyItem('payment_batch', batch.id), ...(open ? [{ key: 'e', label: 'Edit batch', onClick: () => setAsk('edit') }] : [])]} />{open && (check.ok ? <Button type="primary" loading={busy} onClick={post}>Post batch</Button> : bare ? <Button type="primary" onClick={() => setParams({ claims: bare.id })}>Add claims</Button> : <Button type="primary" onClick={() => setAsk('add')}>Add payment</Button>)}</>} />
      <Notice of={[batch.status === 'open' && items.length > 0 && check.problems.length > 0 && { tone: 'warn', title: check.problems.length === 1 ? check.problems[0]! : `${count(check.problems.length, 'thing')} to finish before posting`, why: check.problems.length > 1 && <span className="bl-lines">{check.problems.map((p) => <span key={p}>{p}</span>)}</span> }]} />
      <Columns side={<Side title="Control"><Progress percent={total ? Math.min(100, Math.round((check.entered / total) * 100)) : 0} showInfo={false} status={check.entered > total + 0.005 ? 'exception' : even ? 'success' : 'normal'} aria-label="Entered against the control total" /><Facts items={[['Entered', <Money key="e" value={check.entered} strong />], ['Control total', money(total)], Math.abs(total - check.entered) > 0.004 && [check.entered < total ? 'Remaining to enter' : 'Over by', money(Math.abs(total - check.entered))], ['Payments', batch.control_count ? `${check.checks} of ${batch.control_count}` : String(check.checks)], even && batch.status === 'open' && ['Difference', <Status key="b" tone="good">Balanced</Status>], batch.status === 'posted' && ['Posted', `${money(batch.posted_total ?? 0)}${batch.posted_at ? `, ${formatDateTime(batch.posted_at)}` : ''}`], batch.note && ['Notes', batch.note]]} /></Side>}>
        <Section title="Payments" count={items.length || undefined} extra={open && (check.ok || bare) && <Button size="small" onClick={() => setAsk('add')}>Add payment</Button>}>
          <DataTable<Item> opens={{ to: (i) => (i.remittance_id ? paths.remittance(i.remittance_id) : null) }} rowKey="id" pagination={false} dataSource={items} scroll={{ x: 'max-content' }} cards={['Amount', 'Payment', 'Applied to']} locale={{ emptyText: <Nothing title="No payments yet" /> }} columns={[
            { title: 'From', key: 'f', render: (_, i) => <><b>{from(i)}</b>{i.note && <span className="bl-under">{i.note}</span>}</> }, { title: 'Payment', key: 'm', render: (_, i) => <>{[method('payment_method', i.method) || i.method, i.reference].filter(Boolean).join(' ')}<span className="bl-under">{formatDate(i.payment_date)}{i.document_id && <>, <Link to={paths.record('document', i.document_id)}>scan</Link></>}</span></> },
            { title: 'Applied to', key: 'c', render: (_, i) => (i.kind === 'member' ? 'The oldest charges first' : i.remittance_id ? i.remittance_number : open ? <Button type="link" size="small" className="bl-link-flat" onClick={() => setParams({ claims: i.id })}>Add claims</Button> : 'No claims') }, { title: 'Amount', key: 'a', align: 'right', render: (_, i) => <Money value={i.amount} strong /> },
            ...(open ? [{ title: '', key: 'x', render: (_: unknown, i: Item) => (i.posted_at ? <Status tone="good">Posted</Status> : <MoreActions label={`Steps for ${from(i)}`} items={[{ key: 'r', label: 'Remove', danger: true, onClick: () => remove(i) }]} />) }] : []),
          ]} />
        </Section>
      </Columns>
      <DepositSlip opened={d} />
      {ask === 'edit' && <BatchForm batch={batch} onClose={() => setAsk(null)} onSaved={() => { refresh(); message.success('Batch saved'); }} />}
      {ask === 'add' && <AddPayment batch={batch} onClose={() => setAsk(null)} onSaved={refresh} />}
    </Page>
  );
}

function AddPayment({ batch, onClose, onSaved }: { batch: Batch; onClose: () => void; onSaved: () => void }) {
  const { picklist, meta, can } = useMeta(); const [file, setFile] = useState<{ id: string; name: string } | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const billsMembers = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } }).billing?.memberBilling?.on);
  const upload = async (f: File) => { setBusy(true); setProblem(null); try { const r = (await uploadFile('/api/documents/upload', f, { on_duplicate: 'keep_both', description: `Payment batch ${batch.number}` }, () => undefined).done).results?.[0]; if (!r?.document) throw new Error(r?.message ?? 'The file could not be added.'); setFile({ id: r.document.id, name: f.name }); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <FormDialog<{ kind: 'payer' | 'member'; payer_id?: string; member_id?: string; amount: number; method: string; payment_date: string; reference?: string; note?: string }> title="Add payment" ok="Add payment" disabled={busy} initial={{ kind: 'payer', method: 'check', payment_date: day(batch.deposit_date) }} onClose={onClose}
      onSave={async (v) => { const kind = v.kind ?? 'payer'; await act('add_batch_payment', { batch_id: batch.id, kind, ...(kind === 'payer' ? { payer_id: v.payer_id } : { member_id: v.member_id }), amount: v.amount, method: v.method, payment_date: v.payment_date, ...(v.reference?.trim() ? { reference: v.reference.trim() } : {}), ...(v.note?.trim() ? { note: v.note.trim() } : {}), ...(file ? { document_id: file.id } : {}) }); onSaved(); }}>
      {billsMembers && <Form.Item name="kind" label="From" rules={[required('From')]}><Choose options={[{ value: 'payer', label: 'Payer' }, { value: 'member', label: 'Member' }]} /></Form.Item>}
      <Form.Item noStyle dependencies={['kind']}>{(f) => (f.getFieldValue('kind') === 'member' ? <Form.Item name="member_id" label="Member" rules={[required('Member')]}><LookupInput object="member" /></Form.Item> : <Form.Item name="payer_id" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" /></Form.Item>)}</Form.Item>
      <div className="bl-form-row"><Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item><Form.Item name="payment_date" label="Payment date" rules={[required('Payment date')]}><DateInput what="Payment date" max="today" /></Form.Item></div>
      <Form.Item name="method" label="Payment method" rules={[required('Payment method')]}><Select options={(picklist('payment_method')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
      <Form.Item noStyle dependencies={['method']}>{(f) => <Form.Item name="reference" label="Check or transfer number" rules={f.getFieldValue('method') === 'check' ? [required('Check or transfer number')] : undefined}><Input maxLength={80} /></Form.Item>}</Form.Item><Form.Item name="note" label="Notes"><Input maxLength={500} /></Form.Item>
      {can('document.create') && <Form.Item label="Scan">{file ? <span>{file.name} <Button size="small" type="text" onClick={() => setFile(null)}>Remove</Button></span> : <Upload showUploadList={false} accept="application/pdf,image/*" beforeUpload={(f) => { void upload(f); return false; }}><Button loading={busy}>Attach scan</Button></Upload>}<FormError>{problem}</FormError></Form.Item>}
    </FormDialog>
  );
}

/** Printed only: what goes to the bank with the checks. */
function DepositSlip({ opened: { batch, items } }: { opened: Opened }) {
  const { meta } = useMeta(); const cash = items.filter((i) => i.method === 'cash'); const rest = items.filter((i) => ['check', 'money_order', 'cashier_check'].includes(i.method)); const sum = (l: Item[]) => l.reduce((s, i) => s + Number(i.amount), 0);
  return (
    <section className="bl-slip">
      <h1>Deposit slip</h1><p>{meta.agency.name}<br />{formatDate(batch.deposit_date)}, {batch.number}</p>
      <table><thead><tr><th>Check</th><th>From</th><th>Amount</th></tr></thead><tbody>{rest.map((i) => <tr key={i.id}><td>{i.reference ?? ''}</td><td>{i.kind === 'payer' ? i.payer_name : 'Member payment'}</td><td>{money(i.amount)}</td></tr>)}</tbody>
        <tfoot>{cash.length > 0 && <tr><td colSpan={2}>Cash</td><td>{money(sum(cash))}</td></tr>}<tr><td colSpan={2}>Checks ({rest.length})</td><td>{money(sum(rest))}</td></tr><tr><td colSpan={2}>Total deposit</td><td>{money(sum([...cash, ...rest]))}</td></tr></tfoot></table>
    </section>
  );
}
