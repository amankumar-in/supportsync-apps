// Payment batches: add up the checks, enter each one, and post when the entries equal the total. Precedent: payment batches in
// athenaCollector and Kareo, with a deposit slip to print.
import { DeleteOutlined, PlusOutlined, PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Form, Input, InputNumber, Modal, Progress, Radio, Select, Skeleton, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { phoneCells } from '../../lib/phoneTable';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { uploadFile } from '../documents/api';
import { useBillingRefresh } from './data';
import { RemitManual } from './RemitManual';
import { count, errorText, LoadError, Money, money, NothingHere, paths, today, usePhone, usePickLabel } from './shared';

interface Check { ok: boolean; entered: number; checks: number; problems: string[] }
interface Batch { id: string; number: string; name: string; status: 'open' | 'posted'; deposit_date: string; control_total: number; control_count: number | null; note: string | null; posted_at: string | null; posted_total: number | null; check?: Check }
interface Item { id: string; kind: 'payer' | 'member'; payer_id: string | null; payer_name: string | null; member_id: string | null; member_name: string | null; amount: number; method: string; reference: string | null; payment_date: string; note: string | null; document_id: string | null; remittance_id: string | null; remittance_number: string | null; receipt_id: string | null; posted_at: string | null }
interface Opened { batch: Batch; items: Item[]; check: Check }

export function PaymentBatches({ batchId, onOpen }: { batchId: string | null; onOpen: (id: string | null) => void }) {
  const { can } = useMeta();
  const [editing, setEditing] = useState<Batch | 'new' | null>(null);
  const list = useQuery({ queryKey: ['billing', 'payment-batches'], queryFn: () => act<{ batches: Batch[] }>('list_payment_batches', {}) });
  return (
    <div className="bl-stack">
      {can('billing.post') && <div className="bl-toolbar"><span className="ss-toolbar-spacer" /><Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>New batch</Button></div>}
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : (
        <DataTable opens={{ run: (b) => onOpen(b.id) }} className="bl-table" size="middle" rowKey="id" loading={list.isPending} dataSource={list.data?.batches ?? []} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No payment batches" /> }} pagination={{ pageSize: 25, hideOnSinglePage: true }}
          columns={phoneCells<Batch>([
            { title: 'Batch', key: 'n', render: (_, b: Batch) => <span><strong>{b.name}</strong><br /><Typography.Text type="secondary">{b.number}</Typography.Text></span> }, { title: 'Deposit date', key: 'd', render: (_, b: Batch) => formatDate(b.deposit_date) },
            { title: 'Control total', key: 'c', align: 'right' as const, render: (_, b: Batch) => <Money value={b.control_total} strong /> }, { title: 'Entered', key: 'e', align: 'right' as const, render: (_, b: Batch) => <Money value={b.check?.entered ?? b.posted_total ?? 0} /> },
            { title: 'Status', key: 's', render: (_, b: Batch) => (b.status === 'posted' ? <Tag color="green">Posted</Tag> : b.check?.ok ? <Tag color="blue">Ready to post</Tag> : <Tag color="gold">Open</Tag>) },
          ])} />
      )}
      {editing && <BatchForm batch={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(b) => { setEditing(null); void list.refetch(); onOpen(b.batch.id); }} />}
      {batchId && <BatchDrawer id={batchId} onClose={() => { onOpen(null); void list.refetch(); }} onEdit={(b) => setEditing(b)} />}
    </div>
  );
}

function BatchForm({ batch, onClose, onSaved }: { batch: Batch | null; onClose: () => void; onSaved: (b: Opened) => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true);
    try { onSaved(await act<Opened>('save_payment_batch', { ...(batch ? { batch_id: batch.id } : {}), name: v.name, deposit_date: v.deposit_date, control_total: v.control_total, control_count: v.control_count ?? null, note: v.note?.trim() || null })); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={batch ? 'Edit batch' : 'New payment batch'} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={480} zIndex={1100} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={batch ? { ...batch, deposit_date: String(batch.deposit_date).slice(0, 10), control_total: Number(batch.control_total) } : { deposit_date: today(), name: `Mail, ${formatDate(today())}` }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="deposit_date" label="Deposit date" rules={[{ required: true, message: 'Deposit date is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="control_total" label="Control total" extra="The sum of the checks, added up before entry." rules={[{ required: true, message: 'Control total is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item>
        <Form.Item name="control_count" label="Number of payments"><InputNumber min={1} max={2000} precision={0} className="ss-full" /></Form.Item>
        <Form.Item name="note" label="Comments"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
      </Form>
    </Modal>
  );
}

function BatchDrawer({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (b: Batch) => void }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const phone = usePhone();
  const refresh = useBillingRefresh();
  const method = usePickLabel();
  const q = useQuery({ queryKey: ['billing', 'payment-batch', id], queryFn: () => act<Opened>('get_payment_batch', { batch_id: id }) });
  const [adding, setAdding] = useState(false);
  const [claimsFor, setClaimsFor] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const d = q.data; const open = d?.batch.status === 'open' && can('billing.post');
  const post = () => modal.confirm({ title: `Post ${money(d!.check.entered)}?`, content: 'Posted payments reach the ledger. They are undone only by a reversal.', okText: 'Post batch', onOk: async () => { setBusy(true); try { await act('post_payment_batch', { batch_id: id }); void message.success('Batch posted'); refresh(); void q.refetch(); } catch (e) { void message.error(errorText(e), 8); void q.refetch(); } finally { setBusy(false); } } });
  const remove = (i: Item) => modal.confirm({ title: 'Remove this payment?', content: i.remittance_id ? 'The claims entered for it are removed too.' : undefined, okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { try { await act('remove_batch_payment', { item_id: i.id }); void q.refetch(); } catch (e) { void message.error(errorText(e)); } } });
  const total = Number(d?.batch.control_total ?? 0);
  const buttons = d && <span className="bl-row"><Button icon={<PrinterOutlined />} onClick={() => window.print()}>Deposit slip</Button>{open && <Button onClick={() => onEdit(d.batch)}>Edit</Button>}{open && <Button type="primary" disabled={!d.check.ok} loading={busy} onClick={post}>Post batch</Button>}</span>;
  if (claimsFor) return (
    <Drawer open onClose={() => setClaimsFor(null)} size={phone ? 'default' : 1080} rootClassName="bl-phone-drawer" title={`Claims paid by ${claimsFor.payer_name ?? 'payer'} · ${money(claimsFor.amount)}`} destroyOnHidden>
      <RemitManual onDone={() => { setClaimsFor(null); void q.refetch(); }} batchItem={{ id: claimsFor.id, payerId: claimsFor.payer_id!, paymentDate: String(claimsFor.payment_date).slice(0, 10), reference: claimsFor.reference ?? undefined, method: claimsFor.method, total: Number(claimsFor.amount) }} />
    </Drawer>
  );
  return (
    <Drawer open onClose={onClose} size={phone ? 'default' : 860} rootClassName="bl-phone-drawer" destroyOnHidden title={d ? `${d.batch.name} · ${d.batch.number}` : 'Payment batch'}
      extra={!phone && buttons}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : !d ? <Skeleton active /> : (
        <div className="bl-stack bl-batch">
          {phone && buttons}
          <div>
            <div className="bl-row-spread"><span>{money(d.check.entered)} of {money(total)}</span><span>{d.batch.control_count ? `${d.check.checks} of ${count(d.batch.control_count, 'payment')}` : count(d.check.checks, 'payment')}</span></div>
            <Progress percent={total ? Math.min(100, Math.round((d.check.entered / total) * 100)) : 0} showInfo={false} status={d.check.entered > total + 0.005 ? 'exception' : 'normal'} aria-label="Entered against the control total" />
          </div>
          {d.batch.status === 'posted' ? <Alert type="info" showIcon title={`Posted ${money(d.batch.posted_total ?? 0)}`} /> : d.items.length > 0 && d.check.problems.length > 0 && <Alert type="warning" showIcon title="Before posting" description={<ul className="bl-plain">{d.check.problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
          <DataTable opens={null} size="middle" rowKey="id" pagination={false} dataSource={d.items} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No payments" /> }} columns={phoneCells<Item>([
            { title: 'From', key: 'f', render: (_, i: Item) => <strong>{i.kind === 'payer' ? i.payer_name : i.member_name}</strong> }, { title: 'Method', key: 'm', render: (_, i: Item) => [method('payment_method', i.method) || i.method, i.reference].filter(Boolean).join(' ') },
            { title: 'Date', key: 'd', render: (_, i: Item) => formatDate(i.payment_date) }, { title: 'Amount', key: 'a', align: 'right' as const, render: (_, i: Item) => <Money value={i.amount} strong /> },
            { title: 'Claims', key: 'c', render: (_, i: Item) => (i.kind === 'member' ? <span className="bl-hint">Oldest charges first</span> : i.remittance_id ? <Link to={paths.remittance(i.remittance_id)}>{i.remittance_number}</Link> : open ? <Button size="small" type="primary" ghost onClick={() => setClaimsFor(i)}>Add claims</Button> : null) },
            { title: 'File', key: 's', render: (_, i: Item) => (i.document_id ? <Link to={`/o/document/${i.document_id}`} target="_blank">Scan</Link> : null) },
            ...(open ? [{ title: '', key: 'x', render: (_: unknown, i: Item) => (i.posted_at ? <Tag color="green">Posted</Tag> : <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Remove payment" onClick={() => remove(i)} />) }] : []),
          ])} />
          {open && <div><Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add payment</Button></div>}
          <DepositSlip opened={d} />
        </div>
      )}
      {adding && d && <AddPayment batch={d.batch} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void q.refetch(); }} />}
    </Drawer>
  );
}

function AddPayment({ batch, onClose, onSaved }: { batch: Batch; onClose: () => void; onSaved: () => void }) {
  const { picklist, meta, can } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const kind = (Form.useWatch('kind', form) as string | undefined) ?? 'payer';
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const billsMembers = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } }).billing?.memberBilling?.on);
  const upload = async (f: File) => { setBusy(true); try { const r = (await uploadFile('/api/documents/upload', f, { on_duplicate: 'keep_both', description: `Payment batch ${batch.number}` }, () => undefined).done).results?.[0]; if (!r?.document) throw new Error(r?.message ?? 'The file could not be added.'); setFile({ id: r.document.id, name: f.name }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true);
    try { await act('add_batch_payment', { batch_id: batch.id, kind, ...(kind === 'payer' ? { payer_id: v.payer_id } : { member_id: v.member_id }), amount: v.amount, method: v.method, payment_date: v.payment_date, ...(v.reference?.trim() ? { reference: v.reference.trim() } : {}), ...(v.note?.trim() ? { note: v.note.trim() } : {}), ...(file ? { document_id: file.id } : {}) }); onSaved(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Add payment" okText="Add" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={480} zIndex={1100} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ kind: 'payer', method: 'check', payment_date: String(batch.deposit_date).slice(0, 10) }}>
        <Form.Item name="kind" label="From" hidden={!billsMembers}><Radio.Group options={[{ value: 'payer', label: 'Payer' }, { value: 'member', label: 'Member' }]} /></Form.Item>
        {kind === 'payer' ? <Form.Item name="payer_id" label="Payer" rules={[{ required: true, message: 'Payer is required.' }]}><LookupInput object="payer" /></Form.Item> : <Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput object="member" /></Form.Item>}
        <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item>
        <Form.Item name="method" label="Payment method" rules={[{ required: true, message: 'Payment method is required.' }]}><Select options={(picklist('payment_method')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="reference" label="Check or transfer number"><Input maxLength={80} /></Form.Item>
        <Form.Item name="payment_date" label="Payment date" rules={[{ required: true, message: 'Payment date is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="note" label="Comments"><Input maxLength={500} /></Form.Item>
        {can('document.create') && (file ? <Typography.Text>{file.name} <Button size="small" type="link" onClick={() => setFile(null)}>Remove</Button></Typography.Text> : <Upload showUploadList={false} beforeUpload={(f) => { void upload(f); return false; }}><Button loading={busy}>Attach scan</Button></Upload>)}
      </Form>
    </Modal>
  );
}

/** Printed only: what goes to the bank with the checks. */
function DepositSlip({ opened: { batch, items } }: { opened: Opened }) {
  const { meta } = useMeta();
  const cash = items.filter((i) => i.method === 'cash'); const rest = items.filter((i) => i.method !== 'cash' && ['check', 'money_order', 'cashier_check'].includes(i.method));
  const sum = (l: Item[]) => l.reduce((s, i) => s + Number(i.amount), 0);
  return (
    <section className="bl-slip">
      <h1>Deposit slip</h1><p>{meta.agency.name}<br />{formatDate(batch.deposit_date)} · {batch.number}</p>
      <table><thead><tr><th>Check</th><th>From</th><th>Amount</th></tr></thead><tbody>{rest.map((i) => <tr key={i.id}><td>{i.reference ?? ''}</td><td>{i.kind === 'payer' ? i.payer_name : 'Member payment'}</td><td>{money(i.amount)}</td></tr>)}</tbody>
        <tfoot>{cash.length > 0 && <tr><td colSpan={2}>Cash</td><td>{money(sum(cash))}</td></tr>}<tr><td colSpan={2}>Checks ({rest.length})</td><td>{money(sum(rest))}</td></tr><tr><td colSpan={2}>Total deposit</td><td>{money(sum([...cash, ...rest]))}</td></tr></tfoot></table>
    </section>
  );
}
