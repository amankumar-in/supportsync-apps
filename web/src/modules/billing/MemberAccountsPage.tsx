// Member accounts: who owes the agency money, the receipts taken, and the day-end till count.
// Hidden while member billing is off. Follows the patient-payments screens of practice billing products:
// a balances worklist, a receipts register and a till reconciliation.
import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Descriptions, Drawer, Form, Input, InputNumber, Modal, Select, Space, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { TransferCreditButton } from './chargeExtras';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { BUCKETS, BUCKET_LABEL, CLASS_LABEL, type Account, type AccountRow, type Accounts, type Receipt, type Receipts, type Till } from './memberData';
import { CardSection, PaymentLogTab } from './MemberCards';
import { PaymentModal, ReceiptDrawer } from './MemberPayment';
import { printUrl, StatementsTab } from './MemberStatements';
import { BillingPage, count, errorText, Loaded, Money, NoAccess, NothingHere, paths, PickTag, ReasonModal, type ReasonRequest } from './shared';
import { DataTable } from '../../platform/DataTable';

type TabKey = 'accounts' | 'statements' | 'receipts' | 'cards' | 'till';

export function MemberAccountsPage() {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams();
  const [paying, setPaying] = useState<{ memberId?: string; name?: string } | null>(null);
  const allowed = can('billing.post') || can('service_line.view');
  const query = useBilling<Accounts>(['member-accounts'], '/member-accounts', { enabled: allowed });
  if (!allowed) return <BillingPage title="Member accounts"><NoAccess what="see member accounts" /></BillingPage>;
  const tab = (['accounts', 'statements', 'receipts', 'cards', 'till'] as TabKey[]).includes(params.get('tab') as TabKey) ? (params.get('tab') as TabKey) : 'accounts';
  const openMember = params.get('member');
  return (
    <BillingPage title="Member accounts" about="Medi-Cal members can’t be billed for covered services."
      actions={query.data?.on && query.data.can_take ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setPaying({})}>Take payment</Button> : undefined}>
      <Loaded query={query} rows={6} title="Could not load member accounts">
        {(data) => (!data.on ? (
          <Alert type="info" showIcon title="Member billing is off" description={data.can_set_up ? <>Turn on member billing in <Link to={`${paths.setup}?tab=member`}>Billing setup, under Member billing</Link>.</> : 'Ask an administrator to turn on member billing in Billing setup.'} />
        ) : (
          <>
            <Tabs activeKey={tab} onChange={(k) => setParams({ tab: k })} destroyOnHidden items={[
              { key: 'accounts', label: `Balances${data.accounts.length ? ` (${data.accounts.length})` : ''}`, children: <AccountsTab data={data} onOpen={(id) => setParams({ tab: 'accounts', member: id })} /> },
              { key: 'statements', label: 'Statements', children: <StatementsTab /> },
              { key: 'receipts', label: 'Receipts', children: <ReceiptsTab canTake={data.can_take} /> },
              { key: 'cards', label: 'Card payments', children: <PaymentLogTab /> },
              { key: 'till', label: 'Till', children: <TillTab canTake={data.can_take} /> },
            ]} />
            <AccountDrawer memberId={openMember} onClose={() => setParams({ tab })} onPay={(memberId, name) => setPaying({ memberId, name })} />
            <PaymentModal open={Boolean(paying)} onClose={() => setPaying(null)} memberId={paying?.memberId} memberName={paying?.name} />
          </>
        ))}
      </Loaded>
    </BillingPage>
  );
}

function AccountsTab({ data, onOpen }: { data: Accounts; onOpen: (memberId: string) => void }) {
  const [bucket, setBucket] = useState<string | undefined>();
  const rows = data.accounts.filter((a) => !bucket || a.bucket === bucket);
  return (
    <Card size="small" title={`Amount due ${formatMoney(data.totals.owes)}${data.totals.unapplied ? ` · Unapplied credit ${formatMoney(data.totals.unapplied)}` : ''}`}
      extra={<Select allowClear className="bl-route-payer" placeholder="Aging" aria-label="Aging" value={bucket} onChange={setBucket} options={BUCKETS.map((b) => ({ value: b, label: BUCKET_LABEL[b] }))} />}>
      {rows.length ? (
        <DataTable opens={{ run: (a) => onOpen(a.member_id), to: (a) => `${paths.memberAccounts}?tab=accounts&member=${a.member_id}` }} size="small" rowKey="member_id" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50 } : false} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Member', render: (_, a) => <><Link to={`${paths.memberAccounts}?tab=accounts&member=${a.member_id}`} className="ss-row-link">{a.name}</Link> <Typography.Text type="secondary">{a.number}</Typography.Text>{a.statement_hold && <Tag variant="filled" className="bl-tag-gap">Statements held</Tag>}</>, sorter: (x, y) => x.name.localeCompare(y.name) },
            { title: 'Amount due', align: 'right', render: (_, a) => <Money value={a.owes} strong />, sorter: (x, y) => x.owes - y.owes, defaultSortOrder: 'descend' },
            ...(rows.some((r) => r.prior_total) ? [{ title: 'Prior system balance', key: 'prior', align: 'right' as const, render: (_: unknown, a: AccountRow) => (a.prior_total ? <Money value={a.prior_total} /> : '') }] : []),
            { title: 'Unapplied credit', align: 'right', render: (_, a) => (a.unapplied_credit ? <Money value={a.unapplied_credit} /> : '') },
            { title: 'Charges', align: 'right', dataIndex: 'charges' },
            { title: 'Oldest charge', render: (_, a) => (a.charges ? `${count(a.oldest_days, 'day')} (${BUCKET_LABEL[a.bucket]})` : ''), sorter: (x, y) => x.oldest_days - y.oldest_days },
          ]} />
      ) : <NothingHere text={bucket ? 'No members in that aging bucket' : 'No member balances'} />}
    </Card>
  );
}

function AccountDrawer({ memberId, onClose, onPay }: { memberId: string | null; onClose: () => void; onPay: (memberId: string, name: string) => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const query = useBilling<Account>(['member-account', memberId ?? ''], memberId ? `/member-accounts/${memberId}` : null, { enabled: Boolean(memberId) });
  const receipts = useBilling<Receipts>(['receipts', 'member', memberId ?? ''], memberId ? `/receipts?member_id=${memberId}` : null, { enabled: Boolean(memberId) });
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [bill, setBill] = useState(false);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const choices = async (a: Account, body: Record<string, unknown>) => { setBusy('hold'); try { await billingPost(`/member-accounts/${a.member.id}/statement-choices`, body); refresh(); void message.success('Saved'); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const putCredit = async (a: Account, lineId: string, owes: number) => {
    setBusy(lineId);
    try { await billingPost(`/member-accounts/${a.member.id}/apply-credit`, { line_id: lineId, amount: Math.min(owes, a.unapplied_credit) }); refresh(); void message.success('Credit applied'); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); }
  };
  return (
    <Drawer open={Boolean(memberId)} onClose={onClose} size="large" destroyOnHidden title={query.data ? `${query.data.member.name} · ${query.data.member.number}` : 'Member account'}
      extra={query.data?.can_take && <Button type="primary" onClick={() => onPay(query.data!.member.id, query.data!.member.name)}>Take payment</Button>}>
      <Loaded query={query} rows={6} title="Could not load this account">
        {(a) => (
          <div className="bl-stack">
            <Descriptions size="small" column={3} items={[
              { key: 'o', label: 'Amount due', children: <Money value={a.owes} strong /> }, { key: 'c', label: 'Unapplied credit', children: <Money value={a.unapplied_credit} /> }, { key: 'b', label: 'Balance', children: <Money value={a.balance} strong /> },
              ...BUCKETS.filter((b) => a.aging[b]).map((b) => ({ key: b, label: BUCKET_LABEL[b], children: <Money value={a.aging[b]} /> })),
            ]} />
            <Space wrap>
              <Link to={paths.record('member', a.member.id)}>Open member record</Link>
              <a href={printUrl({ preview: a.member.id })} target="_blank" rel="noreferrer">Preview statement</a>
              <Button size="small" onClick={() => setBill(true)}>Superbill</Button>
              {a.can_take && a.unapplied_credit > 0.005 && <TransferCreditButton memberId={a.member.id} credit={a.unapplied_credit} />}
              {a.can_take && (a.member.statement_hold
                ? <Button size="small" loading={busy === 'hold'} onClick={() => void choices(a, { hold: false })}>Release statement hold</Button>
                : <Button size="small" onClick={() => setReason({ title: 'Hold statements?', okText: 'Hold statements', about: 'No statement is created or sent for this member until you release the hold.', onSubmit: async (why) => { await billingPost(`/member-accounts/${a.member.id}/statement-choices`, { hold: true, reason: why }); refresh(); void message.success('Statements are held'); } })}>Hold statements</Button>)}
            </Space>
            {a.member.statement_hold && <Alert type="warning" showIcon title="Statements held" description={a.member.statement_hold_reason ?? undefined} />}
            <SuperbillDates open={bill} onClose={() => setBill(false)} memberId={a.member.id} />
            <ReasonModal request={reason} onClose={() => setReason(null)} />
            {a.prior_balances.length > 0 && <section aria-label="Prior system balance">
              <Typography.Title level={5}>Prior system balance</Typography.Title>
              <DataTable<Account['prior_balances'][number]> rowKey="id" size="small" pagination={false} opens={{ to: (p) => `/o/legacy_open_item/${p.id}` }} dataSource={a.prior_balances} columns={[{ title: 'Entry', render: (_, p) => <strong>Opening balance from {p.source_system ?? 'the prior system'}</strong> }, { title: 'Reference', render: (_, p) => p.reference ?? p.number }, { title: 'Date', render: (_, p) => formatDate(p.service_date) }, { title: 'Amount', align: 'right', render: (_, p) => <Money value={p.amount} /> }]} />
            </section>}
            <section aria-label="Charges">
              <Typography.Title level={5}>Open charges</Typography.Title>
              {a.lines.length ? (
                <DataTable opens={null} size="small" rowKey="id" dataSource={a.lines} pagination={false} scroll={{ x: 'max-content' }}
                  columns={[
                    { title: 'Charge', render: (_, l) => <><span className="bl-code">{l.number}</span> {l.code ?? ''}</> },
                    { title: 'Date of service', render: (_, l) => formatDate(l.service_date) },
                    { title: 'Type', render: (_, l) => (l.self_pay ? CLASS_LABEL[l.financial_class ?? 'self_pay']?.split(' (')[0] : 'Member’s share') },
                    { title: 'Member responsibility', align: 'right', render: (_, l) => formatMoney(l.share) },
                    { title: 'Paid', align: 'right', render: (_, l) => formatMoney(l.paid_by_member) },
                    { title: 'Amount due', align: 'right', render: (_, l) => <Money value={l.owes} strong /> },
                    { title: '', render: (_, l) => (a.can_take && a.unapplied_credit > 0.005 && l.owes > 0.005 ? <Button size="small" loading={busy === l.id} onClick={() => void putCredit(a, l.id, l.owes)}>Apply credit</Button> : null) },
                  ]} />
              ) : <Typography.Text type="secondary">No open charges</Typography.Text>}
            </section>
            {a.not_billable.length > 0 && (
              <Alert type="info" showIcon title="Not billable to member" description={<ul className="bl-ready-list">{a.not_billable.map((x) => <li key={x.id}><span className="bl-code">{x.number}</span> {formatDate(x.service_date)}, {formatMoney(x.amount)}: {x.why}</li>)}</ul>} />
            )}
            <CardSection account={a} />
            <section aria-label="Receipts">
              <Typography.Title level={5}>Receipts</Typography.Title>
              <Loaded query={receipts} rows={2}>
                {(list) => (list.receipts.length ? <ReceiptTable rows={list.receipts} onOpen={setReceipt} compact /> : <Typography.Text type="secondary">No receipts</Typography.Text>)}
              </Loaded>
            </section>
            <ReceiptDrawer receipt={receipt} onClose={() => setReceipt(null)} canTake={a.can_take} />
          </div>
        )}
      </Loaded>
    </Drawer>
  );
}

function ReceiptTable({ rows, onOpen, compact }: { rows: Receipt[]; onOpen: (r: Receipt) => void; compact?: boolean }) {
  const { personName } = useMeta();
  return (
    <DataTable opens={{ run: (r) => onOpen(r) }} size="small" rowKey="id" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50 } : false} scroll={{ x: 'max-content' }}
      columns={[
        { title: 'Receipt', render: (_, r) => <span className="bl-code">{r.number}</span> },
        { title: 'Date received', render: (_, r) => formatDate(r.received_on) },
        ...(compact ? [] : [{ title: 'Member', render: (_: unknown, r: Receipt) => r.member_name }]),
        { title: 'Amount', align: 'right' as const, render: (_, r) => <Money value={r.amount} muted={r.status === 'voided'} /> },
        { title: 'Payment method', render: (_, r) => <><PickTag list="receipt_method" value={r.method} />{r.reference ? ` ${r.reference}` : ''}</> },
        { title: 'Status', render: (_, r) => <PickTag list="receipt_status" value={r.status} /> },
        ...(compact ? [] : [{ title: 'Received by', render: (_: unknown, r: Receipt) => (r.received_by ? personName(r.received_by) : '') }]),
      ]} />
  );
}

function ReceiptsTab({ canTake }: { canTake: boolean }) {
  const [text, setText] = useState(''); const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>(); const [method, setMethod] = useState<string | undefined>();
  const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const search = new URLSearchParams(); if (q) search.set('q', q); if (status) search.set('status', status); if (method) search.set('method', method); if (from) search.set('from', from); if (to) search.set('to', to);
  const query = useBilling<Receipts>(['receipts', search.toString()], `/receipts${search.size ? `?${search}` : ''}`, { keep: true });
  return (
    <Card size="small" title="Receipts">
      <div className="bl-filter-row">
        <Input.Search allowClear className="bl-filter-grow" placeholder="Receipt number, check number, or member" aria-label="Search receipts" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />
        <Select allowClear placeholder="Status" aria-label="Status" className="bl-route-payer" value={status} onChange={setStatus} options={[['open', 'Open'], ['issued', 'Issued'], ['voided', 'Voided']].map(([value, label]) => ({ value, label }))} />
        <Select allowClear placeholder="Payment method" aria-label="Payment method" className="bl-route-payer" value={method} onChange={setMethod} options={[['cash', 'Cash'], ['check', 'Check'], ['money_order', 'Money order'], ['card', 'Card'], ['bank', 'Bank transfer'], ['other', 'Other']].map(([value, label]) => ({ value, label }))} />
        <label className="bl-code-on">From <DateInput value={from ?? undefined} onChange={(d) => setFrom((d as string | null) ?? null)} /></label>
        <label className="bl-code-on">To <DateInput value={to ?? undefined} onChange={(d) => setTo((d as string | null) ?? null)} /></label>
      </div>
      <Loaded query={query} rows={5} title="Could not load receipts">
        {(list) => (list.receipts.length ? (
          <>
            <Typography.Paragraph type="secondary">{list.count.toLocaleString()} receipt{list.count === 1 ? '' : 's'} · {formatMoney(list.total)} total · Voided receipts excluded</Typography.Paragraph>
            <ReceiptTable rows={list.receipts} onOpen={setReceipt} />
          </>
        ) : <NothingHere text={search.size ? 'No matching receipts' : 'No receipts'} />)}
      </Loaded>
      <ReceiptDrawer receipt={receipt} onClose={() => setReceipt(null)} canTake={canTake} />
    </Card>
  );
}

function TillTab({ canTake }: { canTake: boolean }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [day, setDay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const query = useBilling<Till>(['till', day ?? ''], `/till${day ? `?day=${day}` : ''}`);
  const cash = Number(Form.useWatch('cash', form) ?? 0); const check = Number(Form.useWatch('check', form) ?? 0); const order = Number(Form.useWatch('money_order', form) ?? 0);
  return (
    <Loaded query={query} rows={5} title="Could not load till">
      {(till) => {
        const difference = Math.round((cash + check + order - till.expected_total) * 100) / 100;
        const close = async () => {
          const v = await form.validateFields().catch(() => null);
    if (!v) return;
          setBusy(true);
          try { await billingPost('/till/close', { day: till.day, counted: { cash: v.cash ?? 0, check: v.check ?? 0, money_order: v.money_order ?? 0 }, explanation: v.explanation || null }); refresh(); void message.success('Till closed'); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
        };
        return (
          <div className="bl-stack">
            <Card size="small" title={`Till · ${formatDate(till.day)}`} extra={<label className="bl-code-on">Date <DateInput value={till.day} onChange={(d) => setDay((d as string | null) ?? null)} /></label>}>
              <Descriptions size="small" column={4} items={[
                { key: 'c', label: 'Cash', children: <Money value={till.expected.cash} /> }, { key: 'k', label: 'Checks', children: <Money value={till.expected.check} /> },
                { key: 'm', label: 'Money orders', children: <Money value={till.expected.money_order} /> }, { key: 't', label: 'Expected total', children: <Money value={till.expected_total} strong /> },
              ]} />
              {till.receipts.length ? (
                <DataTable opens={null} size="small" rowKey="id" className="bl-gap-top" dataSource={till.receipts} pagination={false} scroll={{ x: 'max-content' }}
                  columns={[{ title: 'Receipt', render: (_, r) => <span className="bl-code">{r.number}</span> }, { title: 'Payment method', render: (_, r) => <><PickTag list="receipt_method" value={r.method} />{r.reference ? ` ${r.reference}` : ''}</> }, { title: 'Amount', align: 'right', render: (_, r) => formatMoney(r.amount) }]} />
              ) : <Typography.Paragraph type="secondary" className="bl-gap-top">No cash, check, or money order receipts</Typography.Paragraph>}
            </Card>
            {till.count ? (
              <Card size="small" title={`Closed ${formatDateTime(till.count.closed_at)} · ${till.count.number}`} extra={till.can_reopen && <Button size="small" onClick={() => setReason({ title: 'Reopen till?', okText: 'Reopen', about: 'Reopening lets you add or correct receipts for this date. You must count and close the till again. The person who closed the till can’t reopen it.', onSubmit: async (why) => { await billingPost(`/till/${till.count!.id}/reopen`, { reason: why }); refresh(); void message.success('Till reopened'); } })}>Reopen</Button>}>
                <Descriptions size="small" column={4} items={[
                  { key: 'c', label: 'Cash counted', children: <Money value={till.count.counted_cash} /> }, { key: 'k', label: 'Checks counted', children: <Money value={till.count.counted_check} /> },
                  { key: 'm', label: 'Money orders counted', children: <Money value={till.count.counted_money_order} /> },
                  { key: 'd', label: 'Difference', children: till.count.difference ? <Tag color="orange" variant="filled">{formatMoney(Math.abs(till.count.difference))} {till.count.difference > 0 ? 'over' : 'short'}</Tag> : 'None' },
                  ...(till.count.explanation ? [{ key: 'e', label: 'Explanation', span: 4, children: till.count.explanation }] : []),
                ]} />
              </Card>
            ) : canTake ? (
              <Card size="small" title="Close till">
                {till.reopened.length > 0 && <Alert type="info" showIcon className="ss-gap-bottom" title="Till reopened" description={till.reopened.map((r) => `${r.number}: ${r.explanation ?? ''}`).join(' ')} />}
                <Form form={form} layout="vertical" requiredMark={false} initialValues={{ cash: 0, check: 0, money_order: 0 }}>
                  <div className="bl-three">
                    <Form.Item name="cash" label="Cash counted"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
                    <Form.Item name="check" label="Checks counted"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
                    <Form.Item name="money_order" label="Money orders counted"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
                  </div>
                  <Typography.Paragraph>{difference === 0 ? 'Difference: None' : <>Difference: <strong>{formatMoney(Math.abs(difference))} {difference > 0 ? 'over' : 'short'}</strong></>}</Typography.Paragraph>
                  {difference !== 0 && <Form.Item name="explanation" label="Difference explanation" rules={[{ required: true, whitespace: true, message: 'Difference explanation is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} /></Form.Item>}
                  <Space><Button type="primary" loading={busy} onClick={() => void close()}>Close till</Button></Space>
                </Form>
              </Card>
            ) : null}
            <ReasonModal request={reason} onClose={() => setReason(null)} />
          </div>
        );
      }}
    </Loaded>
  );
}

function SuperbillDates({ open, onClose, memberId }: { open: boolean; onClose: () => void; memberId: string }) {
  const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  return (
    <Modal open={open} onCancel={onClose} destroyOnHidden title="Superbill" okText="Open superbill" okButtonProps={{ disabled: !from || !to || from > to }} onOk={() => { window.open(printUrl({ superbill: memberId, from: from!, to: to! }), '_blank', 'noopener'); onClose(); }}>
      <Typography.Paragraph type="secondary">Medi-Cal services and services billed to a plan are left off the superbill.</Typography.Paragraph>
      <div className="bl-two">
        <label>Date of service from<DateInput value={from ?? undefined} onChange={(d) => setFrom((d as string | null) ?? null)} /></label>
        <label>Date of service through<DateInput value={to ?? undefined} onChange={(d) => setTo((d as string | null) ?? null)} /></label>
      </div>
    </Modal>
  );
}
