// Month close: what is still open for a month, each with a link to where it is worked, then Close. Precedent: the close
// checklist in athenaCollector and the "close the books" screen in QuickBooks.
import { CheckCircleFilled, ExclamationCircleFilled, LockOutlined, UnlockOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Radio, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { BillingPage, errorText, LoadError, Money, NoAccess } from './shared';
import type { PeriodClose } from './types';

interface Month { period: string; status: 'open' | 'closed' | 'current'; closed_by: string | null; closed_at: string | null; reopen_reason: string | null }
const monthName = (p: string) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${p}-15T00:00:00Z`));
/** Where each open item is worked. */
const WHERE: Record<string, (p: PeriodClose) => string> = {
  notes_without_charge: () => '/billing/reports?tab=unbilled', held_charges: (p) => `/billing/charges?show=held&from=${p.from}&to=${p.to}`, ready_charges: (p) => `/billing/charges?show=ready&from=${p.from}&to=${p.to}`,
  draft_claims: () => '/billing/claims?status=draft', approved_not_sent: () => '/billing/claims?status=approved', rejected_claims: () => '/billing/claims?status=rejected', no_response: () => '/billing/claims?status=submitted',
  unposted_remittance_lines: () => '/billing/remittances?show=to-post', unreconciled_remittances: () => '/billing/remittances?show=unreconciled', open_follow_up: () => '/billing/follow-up', open_overpayments: () => '/billing/follow-up?view=overpayments', pending_write_offs: () => '/billing/follow-up?view=write-offs', open_payment_batches: () => '/billing/remittances?show=batches',
};
export const saveText = (name: string, text: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };

export function MonthClosePage() {
  const { can, personName } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [params, setParams] = useSearchParams();
  const months = useQuery({ queryKey: ['billing', 'months'], queryFn: () => act<{ months: Month[]; next_to_close: string | null; last_closed: string | null }>('list_billing_months', {}), enabled: can('reports.view') });
  const list = months.data?.months ?? [];
  const period = params.get('month') ?? months.data?.next_to_close ?? list.find((m) => m.status === 'open' && !list.some((x) => x.status === 'open' && x.period < m.period))?.period ?? list[0]?.period ?? null;
  const picked = list.find((m) => m.period === period);
  const check = useQuery({ queryKey: ['billing', 'month-check', period], queryFn: () => act<PeriodClose>('check_month_close', { period }), enabled: Boolean(period) });
  const [asking, setAsking] = useState<'close' | 'reopen' | 'export' | null>(null);
  const done = (text: string) => { void message.success(text); setAsking(null); void months.refetch(); void check.refetch(); refresh(); };
  if (!can('reports.view')) return <NoAccess what="see month close" />;
  const c = check.data;
  const mayClose = can('billing.close_period');
  const open = c?.items.filter((i) => !i.done) ?? [];
  return (
    <BillingPage title="Month close" actions={<>
      {picked?.status === 'closed' && can('data.export') && <Button onClick={() => setAsking('export')}>Export for accounting</Button>}
      {mayClose && picked?.status === 'closed' && period === months.data?.last_closed && <Button icon={<UnlockOutlined />} onClick={() => setAsking('reopen')}>Reopen</Button>}
      {mayClose && picked?.status === 'open' && <Button type="primary" icon={<LockOutlined />} disabled={!c} onClick={() => setAsking('close')}>Close {period ? monthName(period) : ''}</Button>}
    </>}>
      {months.error ? <LoadError error={months.error} onRetry={() => void months.refetch()} /> : months.isPending ? <Skeleton active /> : (
        <div className="bl-close">
          <ul className="bl-close-months" aria-label="Months">
            {list.map((m) => (
              <li key={m.period}><button type="button" className={m.period === period ? 'is-picked' : undefined} aria-current={m.period === period} onClick={() => setParams({ month: m.period }, { replace: true })}>
                <span>{monthName(m.period)}</span>{m.status === 'closed' ? <Tag icon={<LockOutlined />}>Closed</Tag> : m.status === 'current' ? <Tag color="blue">Current</Tag> : <Tag color="gold">Open</Tag>}
              </button></li>
            ))}
          </ul>
          <div className="bl-stack">
            {check.error ? <LoadError error={check.error} onRetry={() => void check.refetch()} /> : !c ? <Skeleton active /> : (
              <>
                <Typography.Title level={4} className="ss-flush">{monthName(c.period)}</Typography.Title>
                {c.status === 'closed' && <Alert type="info" showIcon icon={<LockOutlined />} title={`Closed by ${personName(c.closedBy) || 'someone'}${c.closedAt ? ` on ${formatDateTime(c.closedAt)}` : ''}`} description={c.acceptedExceptions ? `Accepted: ${c.acceptedExceptions}` : undefined} />}
                {picked?.reopen_reason && <Alert type="warning" showIcon title="Reopened" description={picked.reopen_reason} />}
                <DataTable opens={null} rowKey="key" size="middle" pagination={false} dataSource={c.items} columns={[
                  { title: 'Item', key: 'l', render: (_: unknown, i: PeriodClose['items'][number]) => <span className="bl-close-item">{i.done ? <CheckCircleFilled className="bl-close-ok" aria-label="Done" /> : <ExclamationCircleFilled className="bl-close-open" aria-label="Open" />}<span>{i.label}</span></span> },
                  { title: 'Open', key: 'n', align: 'right', width: 90, render: (_: unknown, i: PeriodClose['items'][number]) => (i.done ? 'None' : <strong>{i.count}</strong>) },
                  { title: '', key: 'a', width: 90, render: (_: unknown, i: PeriodClose['items'][number]) => (i.done || !WHERE[i.key] ? null : <Link to={WHERE[i.key]!(c)}>Open</Link>) },
                ]} />
                {c.totals && <dl className="bl-close-totals">{([['Charges', c.totals.charges], ['Payments', c.totals.payments], ['Adjustments', c.totals.adjustments], ['Write-offs', c.totals.writeOffs]] as Array<[string, number | undefined]>).map(([k, v]) => <div key={k}><dt>{k}</dt><dd><Money value={v ?? 0} strong /></dd></div>)}</dl>}
              </>
            )}
          </div>
        </div>
      )}
      {asking === 'close' && c && <WhyDialog title={`Close ${monthName(c.period)}`} okText="Close month" lead="Nothing can be posted with a date in this month after it is closed." label={open.length ? `Why ${open.length === 1 ? 'the open item is' : `the ${open.length} open items are`} accepted` : null} onClose={() => setAsking(null)} run={async (why) => { await act('close_billing_month', { period: c.period, ...(why ? { accepted_exceptions: why } : {}) }); done('Month closed'); }} />}
      {asking === 'reopen' && c && <WhyDialog title={`Reopen ${monthName(c.period)}`} okText="Reopen" label="Reason" onClose={() => setAsking(null)} run={async (why) => { await act('reopen_billing_month', { period: c.period, reason: why }); done('Month reopened'); }} />}
      {asking === 'export' && period && <ExportDialog period={period} onClose={() => setAsking(null)} />}
    </BillingPage>
  );
}

function WhyDialog({ title, okText, lead, label, run, onClose }: { title: string; okText: string; lead?: string; label: string | null; run: (why: string) => Promise<void>; onClose: () => void }) {
  const [form] = Form.useForm<{ why?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); try { await run(v.why?.trim() ?? ''); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={title} okText={okText} okButtonProps={{ loading: busy }} onOk={() => void go()} onCancel={onClose} width={480} destroyOnHidden>
      {lead && <Typography.Paragraph>{lead}</Typography.Paragraph>}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      {label && <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="why" label={label} rules={[{ required: true, whitespace: true, message: 'A reason is required.' }]}><Input.TextArea maxLength={2000} autoSize={{ minRows: 3, maxRows: 8 }} /></Form.Item></Form>}
      {!label && <Form form={form} />}
    </Modal>
  );
}

const ACCOUNTS: Array<[string, string]> = [['receivable', 'Accounts receivable'], ['revenue', 'Service revenue'], ['cash', 'Cash'], ['contractual', 'Contractual adjustments'], ['write_off', 'Write-offs'], ['other_adjustment', 'Other adjustments']];
function ExportDialog({ period, onClose }: { period: string; onClose: () => void }) {
  const { meta, can, refresh } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm<Record<string, string>>();
  const saved = ((meta.agency.settings as { billing?: { accounts?: Record<string, string> } }).billing?.accounts ?? {});
  const [format, setFormat] = useState<'totals' | 'journal'>('totals');
  const [busy, setBusy] = useState(false);
  const mayEdit = can('setup.agency');
  const go = async () => {
    setBusy(true);
    try {
      if (format === 'journal' && mayEdit) { const v = await form.validateFields(); await act('save_accounting_accounts', v); void refresh(); }
      const r = await act<{ file_name: string; csv: string }>('export_accounting', { period, format });
      saveText(r.file_name, r.csv); onClose();
    } catch (e) { if (e instanceof Error) void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Export ${monthName(period)} for accounting`} okText="Export" okButtonProps={{ loading: busy }} onOk={() => void go()} onCancel={onClose} width={520} destroyOnHidden>
      <Radio.Group className="bl-stack" value={format} onChange={(e) => setFormat(e.target.value)} options={[{ value: 'totals', label: 'Totals by payer and program' }, { value: 'journal', label: 'Journal entry for QuickBooks, Sage Intacct or another package' }]} />
      {format === 'journal' && <Form form={form} layout="vertical" className="ss-gap-top bl-close-accounts" requiredMark={false} initialValues={saved} disabled={!mayEdit}>{ACCOUNTS.map(([k, l]) => <Form.Item key={k} name={k} label={`${l} account`} rules={[{ required: true, whitespace: true, message: 'Account is required.' }]}><Input maxLength={60} /></Form.Item>)}</Form>}
    </Modal>
  );
}
