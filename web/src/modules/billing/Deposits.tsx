// Bank deposits: credits from the bank statement, matched to the remittances they pay.
// Import the bank's file (CSV); matches by trace number are made at once, then a unique amount within five days;
// the rest wait here for a person to choose the remittance, or to mark them as not a payer payment.
import { CloudUploadOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, InputNumber, Modal, Segmented, Select, Space, Table, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { billingPost, useAll, useBillingRefresh } from './data';
import { count, errorText, label, LoadError, Money, NothingHere, paths, PickTag, readFileText, today, usePhone } from './shared';
import type { Remittance } from './types';

type Show = 'unmatched' | 'matched' | 'all';

export function DepositsTab() {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const [show, setShow] = useState<Show>('unmatched');
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [matching, setMatching] = useState<RecordRow | null>(null);
  const canPost = can('billing.post');
  const list = useRecords('bank_deposit', { filters: show === 'all' ? [] : show === 'matched' ? [{ field: 'status', op: 'in', value: ['matched', 'not_payer'] }] : [{ field: 'status', op: 'eq', value: 'unmatched' }], sort: [{ field: 'deposit_date', dir: 'desc' }], page, pageSize: 25 });
  const rows = (list.data?.records ?? []) as RecordRow[];
  const undo = (d: RecordRow) => modal.confirm({
    title: 'Undo this match?', okText: 'Undo', content: 'The remittance loses its deposit and goes back to waiting for one. The deposit waits here again.',
    onOk: async () => { try { await billingPost(`/deposits/${d.id}/unmatch`); refresh(); message.success('Match undone.'); } catch (e) { message.error(errorText(e)); } },
  });
  return (
    <div className="bl-stack">
      <div className="bl-row-spread">
        <Segmented value={show} onChange={(v) => { setShow(v as Show); setPage(1); }} options={[{ value: 'unmatched', label: 'Waiting for a match' }, { value: 'matched', label: 'Matched' }, { value: 'all', label: 'All' }]} aria-label="Which deposits" />
        {canPost && <Space wrap><Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Enter a deposit</Button><Button type="primary" icon={<CloudUploadOutlined />} onClick={() => setImporting(true)}>Import the bank file</Button></Space>}
      </div>
      <Typography.Text type="secondary">Import the bank statement as a CSV file. A credit whose description carries a remittance’s trace number is matched at once; otherwise a single remittance with the same amount paid within five days is matched. Everything else waits here. Matching records the deposit on the remittance, which reconciles when the amounts agree.</Typography.Text>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : (
        <Table
          className="bl-table" size="middle" rowKey="id" loading={list.isLoading} dataSource={rows} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <NothingHere text={show === 'unmatched' ? 'No deposits are waiting for a match.' : 'No bank deposits yet. Import the bank file to start.'} /> }}
          pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => count(t, 'deposit') }}
          columns={[
            { title: 'Date', key: 'd', render: (_, r) => <span className="bl-nowrap">{formatDate(r.deposit_date)}</span> },
            { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} strong /> },
            ...(phone ? [] : [{ title: 'Bank description', key: 'desc', render: (_: unknown, r: RecordRow) => <span className="bl-wrap">{String(r.description ?? '')}</span> }, { title: 'Reference', key: 'ref', render: (_: unknown, r: RecordRow) => (r.reference ? <span className="bl-code">{String(r.reference)}</span> : '—') }]),
            { title: 'Match', key: 's', render: (_, r) => <PickTag list="bank_deposit_status" value={r.status} /> },
            { title: 'Remittance', key: 'rem', render: (_, r) => (r.remittance_id ? <Link to={paths.remittance(String(r.remittance_id))}>{label(r, 'remittance_id', 'Open')}</Link> : <span className="bl-hint">{String(r.match_note ?? '')}</span>) },
            ...(canPost ? [{ title: '', key: 'act', render: (_: unknown, r: RecordRow) => (r.status === 'unmatched' ? <Button size="small" type="primary" ghost onClick={() => setMatching(r)}>Match</Button> : <Button size="small" icon={<UndoOutlined />} onClick={() => undo(r)}>Undo</Button>) }] : []),
          ]}
        />
      )}
      <ImportModal open={importing} onClose={() => setImporting(false)} />
      <AddModal open={adding} onClose={() => setAdding(false)} />
      <MatchModal deposit={matching} onClose={() => setMatching(null)} />
    </div>
  );
}

function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [result, setResult] = useState<{ read: number; added: number; skipped: number; matched: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => { setResult(null); setError(null); onClose(); };
  const send = async (file: File) => {
    setBusy(true); setError(null);
    try { const r = await billingPost<{ read: number; added: number; skipped: number; matched: number }>('/deposits/import', { content: await readFileText(file), fileName: file.name }); setResult(r); refresh(); message.success('Bank file imported.'); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Import the bank file" footer={<Button onClick={close}>Close</Button>} onCancel={close} destroyOnHidden>
      <div className="bl-stack">
        <Typography.Paragraph type="secondary">Export transactions from the bank as CSV. The file needs a date column and an amount (or credit) column; a description and reference help matching. Only credits are read. Rows already imported are skipped.</Typography.Paragraph>
        {error && <Alert type="error" showIcon title={error} />}
        {result ? <Alert type="success" showIcon title={`${count(result.added, 'deposit')} added, ${result.matched} matched to remittances`} description={`${count(result.read, 'credit')} read; ${count(result.skipped, 'row')} already imported.`} /> : (
          <Upload.Dragger accept=".csv,text/csv" maxCount={1} showUploadList={false} disabled={busy} beforeUpload={(f) => { void send(f); return false; }}>
            <p className="ant-upload-drag-icon"><CloudUploadOutlined /></p>
            <p>{busy ? 'Reading…' : 'Drop the bank’s CSV file here, or click to choose it'}</p>
          </Upload.Dragger>
        )}
      </div>
    </Modal>
  );
}

function AddModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form] = Form.useForm<{ date: string; amount: number; description?: string; reference?: string }>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try { const r = await billingPost<{ matched: number }>('/deposits', v); refresh(); message.success(r.matched ? 'Saved and matched to its remittance.' : 'Saved. It is waiting for a match.'); form.resetFields(); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Enter a deposit" okText="Save" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ date: today() }}>
        <Form.Item name="date" label="Date on the bank statement" rules={[{ required: true }]}><DateInput /></Form.Item>
        <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Enter the amount.' }]}><InputNumber min={0.01} step={0.01} prefix="$" className="ss-full" /></Form.Item>
        <Form.Item name="description" label="Bank description"><Input maxLength={250} /></Form.Item>
        <Form.Item name="reference" label="Trace or reference number"><Input maxLength={80} /></Form.Item>
      </Form>
    </Modal>
  );
}

function MatchModal({ deposit, onClose }: { deposit: RecordRow | null; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [choice, setChoice] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const open = useAll<Remittance>('remittance', { filters: [{ field: 'deposit_amount', op: 'is_empty' }], sort: [{ field: 'payment_date', dir: 'desc' }] }, Boolean(deposit));
  const amount = Number(deposit?.amount ?? 0);
  const options = (open.data ?? []).map((r) => ({ value: r.id, label: `${r.number} · ${label(r, 'payer_id', '')} · ${formatDate(r.payment_date)} · $${Number(r.total_paid).toFixed(2)}${Math.abs(Number(r.total_paid) - amount) < 0.005 ? ' · same amount' : ''}`, same: Math.abs(Number(r.total_paid) - amount) < 0.005 }))
    .sort((a, b) => Number(b.same) - Number(a.same));
  const act = async (body: { remittanceId?: string; notPayer?: boolean }) => {
    if (!deposit) return;
    setBusy(true);
    try { await billingPost(`/deposits/${deposit.id}/match`, body); refresh(); message.success(body.notPayer ? 'Marked as not a payer payment.' : 'Matched.'); setChoice(undefined); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal
      open={Boolean(deposit)} title={deposit ? `Match the deposit of $${amount.toFixed(2)} on ${formatDate(deposit.deposit_date)}` : ''} onCancel={() => { setChoice(undefined); onClose(); }} destroyOnHidden
      footer={<Space><Button onClick={() => void act({ notPayer: true })} disabled={busy}>Not a payer payment</Button><Button type="primary" disabled={!choice} loading={busy} onClick={() => void act({ remittanceId: choice })}>Match</Button></Space>}
    >
      <div className="bl-stack">
        {deposit?.description ? <Typography.Text type="secondary">Bank description: {String(deposit.description)}</Typography.Text> : null}
        <Select showSearch={{ optionFilterProp: 'label' }} className="ss-full" placeholder="Choose the remittance this deposit pays" loading={open.isLoading} value={choice} onChange={setChoice} options={options.map(({ value, label: l }) => ({ value, label: l }))} notFoundContent="No remittance is waiting for a deposit" aria-label="Remittance" />
        {choice && Math.abs(Number(open.data?.find((r) => r.id === choice)?.total_paid ?? 0) - amount) >= 0.005 && <Alert type="warning" showIcon title="The amounts differ. The remittance will show the difference until it is explained." />}
      </div>
    </Modal>
  );
}
