// One remittance: the payment, each claim and line in plain words, posting, lines waiting for a match,
// adjustments to the payment as a whole, the bank deposit and the file as received.
import { ArrowLeftOutlined, BankOutlined, CopyOutlined, PrinterOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Breadcrumb, Button, Card, DatePicker, Form, Input, InputNumber, Result, Skeleton, Statistic, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { billingPost, useBillingRefresh, useRemittance } from './data';
import { RemitLines, waitingCount } from './RemitLines';
import { depositWords, plbWords, sum } from './remitShared';
import { BillingPage, LoadError, Money, NoAccess, NothingHere, PickTag, copyText, count, errorText, label, money, paths, today, usePickLabel } from './shared';
import type { LedgerEntry, Remittance, RemittanceDetail } from './types';

function DepositCard({ remittance, canPost }: { remittance: Remittance; canPost: boolean }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm<{ date: string; amount: number; reference?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = Form.useWatch('amount', form);
  const words = depositWords(remittance);
  const typedVariance = amount === null || amount === undefined ? null : sum([amount, -Number(remittance.total_paid)]);
  const save = async (values: { date: string; amount: number; reference?: string }) => {
    setBusy(true); setError(null);
    try {
      const result = await billingPost<{ remittance: Remittance }>(`/remittances/${remittance.id}/deposit`, { date: values.date, amount: values.amount, reference: values.reference?.trim() || null });
      message.success(result.remittance.status === 'reconciled' ? 'Reconciled: the deposit equals the payment.' : 'Deposit saved.');
      refresh();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <div className="bl-stack bl-rem-deposit">
      <Alert type={words.tone} showIcon icon={<BankOutlined />} title={words.text} description={remittance.deposit_amount !== null && remittance.deposit_amount !== undefined ? `Deposit of ${money(remittance.deposit_amount)} on ${formatDate(remittance.deposit_date)}${remittance.deposit_reference ? `, reference ${remittance.deposit_reference}` : ''}. The remittance says ${money(remittance.total_paid)} was paid.` : `The remittance says ${money(remittance.total_paid)} was paid${remittance.payment_reference ? ` under ${remittance.payment_reference}` : ''}. Find that amount on the bank statement and record it here.`} />
      <Typography.Text type="secondary">SupportSync has no connection to your bank and never moves money. A person reads the bank statement and records the deposit.</Typography.Text>
      {canPost ? (
        <Form
          form={form} layout="vertical" requiredMark="optional" onFinish={(values) => void save(values)} className="bl-rem-deposit-form"
          initialValues={{ date: remittance.deposit_date ?? remittance.payment_date ?? today(), amount: remittance.deposit_amount ?? undefined, reference: remittance.deposit_reference ?? remittance.payment_reference ?? undefined }}
        >
          {error && <Alert type="error" showIcon className="ss-gap-bottom bl-rem-header-wide" title={error} />}
          <Form.Item name="date" label="Date on the bank statement" rules={[{ required: true, message: 'Enter the date.' }]} getValueProps={(v: string | undefined) => ({ value: v ? dayjs(v) : null })} normalize={(v: dayjs.Dayjs | null) => (v ? v.format('YYYY-MM-DD') : undefined)}>
            <DatePicker className="ss-full" format={{ format: 'MM/DD/YYYY', type: 'mask' }} />
          </Form.Item>
          <Form.Item
            name="amount" label="Amount the bank received" rules={[{ required: true, message: 'Enter the amount.' }]}
            extra={typedVariance === null ? undefined : typedVariance === 0 ? 'Equals the payment.' : typedVariance > 0 ? `${money(typedVariance)} more than the remittance says was paid.` : `${money(-typedVariance)} less than the remittance says was paid.`}
          >
            <InputNumber className="ss-full" precision={2} prefix="$" />
          </Form.Item>
          <Form.Item name="reference" label="Bank reference"><Input maxLength={80} placeholder="Trace or deposit number" /></Form.Item>
          <Form.Item className="bl-rem-header-wide"><Button type="primary" htmlType="submit" loading={busy}>{remittance.deposit_amount === null || remittance.deposit_amount === undefined ? 'Record the deposit' : 'Change the deposit'}</Button></Form.Item>
        </Form>
      ) : <Typography.Text type="secondary">Your role can see this but cannot record a deposit.</Typography.Text>}
    </div>
  );
}

function PaymentLevel({ detail }: { detail: RemittanceDetail }) {
  const pick = usePickLabel();
  const adjustments = detail.remittance.provider_adjustments ?? [];
  return (
    <div className="bl-stack">
      <div>
        <Typography.Title level={5} className="bl-section-title">Adjustments to the payment as a whole</Typography.Title>
        <Typography.Paragraph type="secondary">These change the amount of the check or transfer and are not tied to one claim. On the payer’s file a plus amount was taken out of the payment and a minus amount was added to it.</Typography.Paragraph>
        {!adjustments.length ? <NothingHere text="The payer made no adjustments to the payment as a whole." /> : (
          <div className="bl-stack-tight">
            {adjustments.map((a, i) => (
              <div className="bl-card-item" key={`${a.reason}-${a.reference}-${i}`}>
                <div className="bl-card-item-head">
                  <span><Typography.Text strong>{Number(a.amount) < 0 ? 'Added to the payment' : 'Taken out of the payment'}</Typography.Text> <Tooltip title={a.meaning ?? undefined}><Tag className="bl-code">{a.reason}</Tag></Tooltip></span>
                  <Money value={Math.abs(Number(a.amount))} strong />
                </div>
                <span>{plbWords(a.reason)}</span>
                <span className="bl-hint">{a.meaning ? `Official wording: ${a.meaning}. ` : ''}{a.reference ? `Payer’s reference ${a.reference}.` : ''}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div>
        <Typography.Title level={5} className="bl-section-title">Ledger entries not tied to a claim</Typography.Title>
        <Typography.Paragraph type="secondary">Interest, recoupments and other entries posted from this remittance. Entries for a claim are on the claim.</Typography.Paragraph>
        <Table<LedgerEntry>
          className="bl-table" size="small" rowKey="id" pagination={false} scroll={{ x: 'max-content' }} dataSource={detail.ledger}
          locale={{ emptyText: <NothingHere text="No entries of this kind." /> }}
          columns={[
            { title: 'Entry', dataIndex: 'number' },
            { title: 'Posted on', render: (_, e) => formatDate(e.posted_on) },
            { title: 'What', render: (_, e) => pick('billing_tx_type', e.type) },
            { title: 'Why', render: (_, e) => e.reason_text ?? e.reason_code ?? '—' },
            { title: 'Amount', align: 'right', render: (_, e) => <Money value={e.amount} strong /> },
            { title: 'Status', render: (_, e) => <PickTag list="billing_tx_status" value={e.status} /> },
          ]}
        />
      </div>
    </div>
  );
}

function OriginalFile({ id }: { id: string }) {
  const { message } = App.useApp();
  const record = useRecord('remittance', id);
  if (record.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (record.error) return <LoadError error={record.error} onRetry={() => void record.refetch()} title="Could not load the file" />;
  const raw = typeof record.data?.raw_835 === 'string' ? record.data.raw_835 : '';
  if (!raw) return <NothingHere text="The file as received is not available to your role." />;
  const pretty = raw.replace(/~\s*/g, '~\n').trim();
  return (
    <div className="bl-stack-tight">
      <div className="bl-row-spread">
        <Typography.Text type="secondary">The 835 exactly as the payer sent it, one segment per line. Fingerprint (SHA-256): <span className="bl-mono">{String(record.data?.file_sha256 ?? 'not recorded')}</span></Typography.Text>
        <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(raw).then((ok) => (ok ? message.success('Copied.') : message.error('Could not copy.')))}>Copy</Button>
      </div>
      <pre className="bl-pre" tabIndex={0} aria-label="Text of the 835">{pretty}</pre>
    </div>
  );
}

const TABS = ['lines', 'unmatched', 'payment', 'deposit', 'file'];

export function RemittancePage() {
  const { id } = useParams();
  const { can } = useMeta();
  const navigate = useNavigate();
  const pick = usePickLabel();
  const [params, setParams] = useSearchParams();
  const canView = can('remittance.view');
  const canPost = can('billing.post');
  const query = useRemittance(canView ? id : null);

  if (!canView) return <BillingPage title="Remittance"><NoAccess what="see remittances" /></BillingPage>;
  if (query.isLoading) return <BillingPage title="Remittance"><Skeleton active paragraph={{ rows: 10 }} /></BillingPage>;
  if (query.error || !query.data) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    return (
      <BillingPage title="Remittance">
        {missing
          ? <Result status="404" title="This remittance was not found" subTitle="It may have been removed, or the link may be wrong." extra={<Link to={paths.remittances}><Button type="primary">Back to remittances</Button></Link>} />
          : <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this remittance" />}
      </BillingPage>
    );
  }

  const detail = query.data;
  const r = detail.remittance;
  const waiting = waitingCount(detail.lines);
  const tab = TABS.includes(params.get('tab') ?? '') ? params.get('tab')! : 'lines';
  const setTab = (key: string) => setParams((current) => { const next = new URLSearchParams(current); if (key === 'lines') next.delete('tab'); else next.set('tab', key); return next; }, { replace: true });
  const plb = Number(r.provider_adjustment_total ?? 0);
  const claimsPaid = r.claims_paid ?? sum([...detail.lines, ...detail.unmatched].map((l) => l.paid));
  const badge = (text: string, n: number) => <span>{text} {n ? <Badge count={n} size="small" color="var(--ant-color-warning)" /> : null}</span>;

  return (
    <BillingPage
      title={<><Tooltip title="Back to remittances"><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back to remittances" className="bl-no-print" onClick={() => navigate(paths.remittances)} /></Tooltip> Remittance {r.number}</>}
      tag={<PickTag list="remit_status" value={r.status} fallback="New" />}
      about={`${label(r, 'payer_id', r.payer_name_on_file ?? 'Payer')} · ${pick('remit_source', r.source) || 'Remittance'}`}
      actions={<Button icon={<PrinterOutlined />} onClick={() => window.print()}>Print</Button>}
    >
      <Breadcrumb className="ss-breadcrumb bl-no-print" items={[{ title: <Link to={paths.remittances}>Remittances</Link> }, { title: r.number }]} />
      <div className="bl-rem-tiles">
        <Card size="small"><Statistic title="Payment" value={money(r.total_paid)} /><span className="bl-hint">{formatDate(r.payment_date)}{r.payment_method ? ` · ${pick('payment_method', r.payment_method)}` : ''}</span></Card>
        <Card size="small"><Statistic title="Paid on claims" value={money(claimsPaid)} /><span className="bl-hint">{count(detail.lines.length + detail.unmatched.length, 'line')}</span></Card>
        <Card size="small"><Statistic title="Adjustments to the whole payment" value={plb ? money(Math.abs(plb)) : 'None'} /><span className="bl-hint">{plb < 0 ? 'Added to the payment (for example interest)' : plb > 0 ? 'Taken out of the payment' : 'Not tied to a claim'}</span></Card>
        <Card size="small"><Statistic title="Posted" value={money(r.posted ?? 0)} /><span className="bl-hint">{waiting ? `${count(waiting, 'line')} waiting` : 'No line is waiting'}</span></Card>
        <Card size="small" className={Number(r.unposted ?? 0) ? 'bl-rem-tile-warn' : undefined}><Statistic title="Still to post" value={Number(r.unposted ?? 0) ? money(r.unposted) : 'Nothing'} /><span className="bl-hint">{detail.unmatched.length ? `${count(detail.unmatched.length, 'line')} not matched` : 'Every line is matched'}</span></Card>
      </div>
      <dl className="bl-kv bl-rem-facts">
        <dt>Check or trace number</dt><dd className="bl-code">{r.payment_reference ?? 'Not given'}</dd>
        <dt>Payer’s name on the file</dt><dd>{r.payer_name_on_file ?? '—'}</dd>
        <dt>Bank deposit</dt><dd>{r.deposit_amount === null || r.deposit_amount === undefined ? 'Not recorded yet' : `${money(r.deposit_amount)} on ${formatDate(r.deposit_date)}`}</dd>
        {r.notes && <><dt>Note</dt><dd>{r.notes}</dd></>}
        <dt>Added</dt><dd>{formatDateTime(r.created_at)}{r._labels?.created_by ? ` by ${r._labels.created_by}` : ''}</dd>
      </dl>
      {r.balanced === false && <Alert type="error" showIcon className="ss-gap-bottom" title="This payment does not add up" description="The payment is not equal to what was paid on its claims less the adjustments to the whole payment. Nothing was posted automatically. Check the lines against the payer’s remittance, then post the lines you accept." />}
      {(r.issues ?? []).length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={r.issues!.length === 1 ? 'One thing to check' : `${r.issues!.length} things to check`} description={<ul className="bl-rem-list">{r.issues!.map((issue) => <li key={issue}>{issue}</li>)}</ul>} />}
      {!canPost && <Alert type="info" showIcon className="ss-gap-bottom bl-no-print" title="You can read this remittance" description="Posting, matching and recording a deposit need the posting permission." />}
      <Tabs
        activeKey={tab} onChange={setTab}
        items={[
          { key: 'lines', label: badge('Claims and lines', waiting), children: <RemitLines remittance={r} lines={detail.lines} unmatched={detail.unmatched} canPost={canPost} only="matched" /> },
          { key: 'unmatched', label: badge('Waiting for a match', detail.unmatched.length), children: <RemitLines remittance={r} lines={detail.lines} unmatched={detail.unmatched} canPost={canPost} only="unmatched" /> },
          { key: 'payment', label: badge('Adjustments and interest', 0), children: <PaymentLevel detail={detail} /> },
          { key: 'deposit', label: <span>Bank deposit {r.status === 'reconciled' ? <Tag color="green" variant="filled">Reconciled</Tag> : r.status === 'variance' ? <Tag color="red" variant="filled">Does not match</Tag> : null}</span>, children: <DepositCard key={`${r.deposit_amount}-${r.deposit_date}`} remittance={r} canPost={canPost} /> },
          ...(detail.hasFile ? [{ key: 'file', label: 'File as received', children: <OriginalFile id={r.id} /> }] : []),
        ]}
      />
    </BillingPage>
  );
}
