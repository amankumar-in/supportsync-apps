// Member accounts: who owes the agency money, the receipts taken, and the day-end till count.
// Hidden while member billing is off. Follows the patient-payments screens of practice billing products:
// a balances worklist, a receipts register and a till reconciliation.
import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Descriptions, Drawer, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { BUCKETS, BUCKET_LABEL, CLASS_LABEL, type Account, type Accounts, type Receipt, type Receipts, type Till } from './memberData';
import { CardSection, PaymentLogTab } from './MemberCards';
import { PaymentModal, ReceiptDrawer } from './MemberPayment';
import { printUrl, StatementsTab } from './MemberStatements';
import { BillingPage, errorText, Loaded, Money, NoAccess, NothingHere, paths, PickTag, ReasonModal, type ReasonRequest } from './shared';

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
    <BillingPage title="Member accounts" about="What members owe the agency, the payments taken, and the day’s till. A Medi-Cal member is never billed for a covered service."
      actions={query.data?.on && query.data.can_take ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setPaying({})}>Take a payment</Button> : undefined}>
      <Loaded query={query} rows={6} title="Could not load member accounts">
        {(data) => (!data.on ? (
          <Alert type="info" showIcon title="Member billing is off" description={<>Nothing is billed to members and no payment can be taken. {data.can_set_up ? <>An administrator switches it on, and chooses what may be billed, in <Link to={`${paths.setup}?tab=member`}>Billing setup, under Member billing</Link>.</> : 'An administrator switches it on in Billing setup.'}</>} />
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
    <Card size="small" title={`Members owe ${formatMoney(data.totals.owes)}${data.totals.unapplied ? ` · ${formatMoney(data.totals.unapplied)} held as credit` : ''}`}
      extra={<Select allowClear className="bl-route-payer" placeholder="Any age" aria-label="Age of the oldest charge" value={bucket} onChange={setBucket} options={BUCKETS.map((b) => ({ value: b, label: BUCKET_LABEL[b] }))} />}>
      {rows.length ? (
        <Table size="small" rowKey="member_id" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50 } : false} scroll={{ x: 'max-content' }} onRow={(a) => ({ onClick: () => onOpen(a.member_id) })} rowClassName={() => 'bl-row-click'}
          columns={[
            { title: 'Member', render: (_, a) => <>{a.name} <Typography.Text type="secondary">{a.number}</Typography.Text>{a.statement_hold && <Tag variant="filled" className="bl-tag-gap">Statements held</Tag>}</>, sorter: (x, y) => x.name.localeCompare(y.name) },
            { title: 'Owes', align: 'right', render: (_, a) => <Money value={a.owes} strong />, sorter: (x, y) => x.owes - y.owes, defaultSortOrder: 'descend' },
            { title: 'Credit', align: 'right', render: (_, a) => (a.unapplied_credit ? <Money value={a.unapplied_credit} /> : '') },
            { title: 'Charges', align: 'right', dataIndex: 'charges' },
            { title: 'Oldest charge', render: (_, a) => (a.charges ? `${a.oldest_days} days (${BUCKET_LABEL[a.bucket]})` : ''), sorter: (x, y) => x.oldest_days - y.oldest_days },
          ]} />
      ) : <NothingHere text={bucket ? 'No member has a balance of that age' : 'No member owes anything'} />}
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
      extra={query.data?.can_take && <Button type="primary" onClick={() => onPay(query.data!.member.id, query.data!.member.name)}>Take a payment</Button>}>
      <Loaded query={query} rows={6} title="Could not load this account">
        {(a) => (
          <div className="bl-stack">
            <Descriptions size="small" column={3} items={[
              { key: 'o', label: 'Owes', children: <Money value={a.owes} strong /> }, { key: 'c', label: 'Credit not applied', children: <Money value={a.unapplied_credit} /> }, { key: 'b', label: 'Balance', children: <Money value={a.balance} strong /> },
              ...BUCKETS.filter((b) => a.aging[b]).map((b) => ({ key: b, label: BUCKET_LABEL[b], children: <Money value={a.aging[b]} /> })),
            ]} />
            <Space wrap>
              <Link to={paths.record('member', a.member.id)}>Open the member’s record</Link>
              <a href={printUrl({ preview: a.member.id })} target="_blank" rel="noreferrer">Preview a statement</a>
              <Button size="small" onClick={() => setBill(true)}>Superbill</Button>
              {a.can_take && (a.member.statement_hold
                ? <Button size="small" loading={busy === 'hold'} onClick={() => void choices(a, { hold: false })}>Take the statement hold off</Button>
                : <Button size="small" onClick={() => setReason({ title: 'Hold statements for this member?', okText: 'Hold statements', about: 'No statement is made or sent for this member until the hold is taken off, for example for confidentiality or safety.', onSubmit: async (why) => { await billingPost(`/member-accounts/${a.member.id}/statement-choices`, { hold: true, reason: why }); refresh(); void message.success('Statements are held'); } })}>Hold statements</Button>)}
            </Space>
            {a.member.statement_hold && <Alert type="warning" showIcon title="Statements are held for this member" description={a.member.statement_hold_reason ?? undefined} />}
            <SuperbillDates open={bill} onClose={() => setBill(false)} memberId={a.member.id} />
            <ReasonModal request={reason} onClose={() => setReason(null)} />
            <section aria-label="Charges">
              <Typography.Title level={5}>Charges the member owes on</Typography.Title>
              {a.lines.length ? (
                <Table size="small" rowKey="id" dataSource={a.lines} pagination={false} scroll={{ x: 'max-content' }}
                  columns={[
                    { title: 'Charge', render: (_, l) => <><span className="bl-code">{l.number}</span> {l.code ?? ''}</> },
                    { title: 'Date of service', render: (_, l) => formatDate(l.service_date) },
                    { title: 'Kind', render: (_, l) => (l.self_pay ? CLASS_LABEL[l.financial_class ?? 'self_pay']?.split(' (')[0] : 'Member’s share') },
                    { title: 'Member’s share', align: 'right', render: (_, l) => formatMoney(l.share) },
                    { title: 'Paid', align: 'right', render: (_, l) => formatMoney(l.paid_by_member) },
                    { title: 'Owes', align: 'right', render: (_, l) => <Money value={l.owes} strong /> },
                    { title: '', render: (_, l) => (a.can_take && a.unapplied_credit > 0.005 && l.owes > 0.005 ? <Button size="small" loading={busy === l.id} onClick={() => void putCredit(a, l.id, l.owes)}>Use credit</Button> : null) },
                  ]} />
              ) : <Typography.Text type="secondary">Nothing is owed.</Typography.Text>}
            </section>
            {a.not_billable.length > 0 && (
              <Alert type="info" showIcon title="Not billed to the member" description={<ul className="bl-ready-list">{a.not_billable.map((x) => <li key={x.id}><span className="bl-code">{x.number}</span> {formatDate(x.service_date)}, {formatMoney(x.amount)}: {x.why}</li>)}</ul>} />
            )}
            <CardSection account={a} />
            <section aria-label="Receipts">
              <Typography.Title level={5}>Receipts</Typography.Title>
              <Loaded query={receipts} rows={2}>
                {(list) => (list.receipts.length ? <ReceiptTable rows={list.receipts} onOpen={setReceipt} compact /> : <Typography.Text type="secondary">No payment has been taken from this member.</Typography.Text>)}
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
    <Table size="small" rowKey="id" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50 } : false} scroll={{ x: 'max-content' }} onRow={(r) => ({ onClick: () => onOpen(r) })} rowClassName={() => 'bl-row-click'}
      columns={[
        { title: 'Receipt', render: (_, r) => <span className="bl-code">{r.number}</span> },
        { title: 'Date', render: (_, r) => formatDate(r.received_on) },
        ...(compact ? [] : [{ title: 'Member', render: (_: unknown, r: Receipt) => r.member_name }]),
        { title: 'Amount', align: 'right' as const, render: (_, r) => <Money value={r.amount} muted={r.status === 'voided'} /> },
        { title: 'Paid by', render: (_, r) => <><PickTag list="receipt_method" value={r.method} />{r.reference ? ` ${r.reference}` : ''}</> },
        { title: 'Status', render: (_, r) => <PickTag list="receipt_status" value={r.status} /> },
        ...(compact ? [] : [{ title: 'Taken by', render: (_: unknown, r: Receipt) => (r.received_by ? personName(r.received_by) : '') }]),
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
        <Input.Search allowClear className="bl-filter-grow" placeholder="Receipt number, check number or member name" aria-label="Search receipts" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />
        <Select allowClear placeholder="Any status" aria-label="Status" className="bl-route-payer" value={status} onChange={setStatus} options={[['open', 'Not yet given to the member'], ['issued', 'Given to the member'], ['voided', 'Voided']].map(([value, label]) => ({ value, label }))} />
        <Select allowClear placeholder="Any way of paying" aria-label="Paid by" className="bl-route-payer" value={method} onChange={setMethod} options={[['cash', 'Cash'], ['check', 'Check'], ['money_order', 'Money order'], ['card', 'Card'], ['bank', 'Bank transfer'], ['other', 'Other']].map(([value, label]) => ({ value, label }))} />
        <label className="bl-code-on">From <DateInput value={from ?? undefined} onChange={(d) => setFrom((d as string | null) ?? null)} /></label>
        <label className="bl-code-on">To <DateInput value={to ?? undefined} onChange={(d) => setTo((d as string | null) ?? null)} /></label>
      </div>
      <Loaded query={query} rows={5} title="Could not load receipts">
        {(list) => (list.receipts.length ? (
          <>
            <Typography.Paragraph type="secondary">{list.count.toLocaleString()} receipt{list.count === 1 ? '' : 's'} standing, {formatMoney(list.total)} in all. Voided receipts are listed and not counted.</Typography.Paragraph>
            <ReceiptTable rows={list.receipts} onOpen={setReceipt} />
          </>
        ) : <NothingHere text={search.size ? 'No receipt matches' : 'No payment has been taken yet'} />)}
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
    <Loaded query={query} rows={5} title="Could not load the till">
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
            <Card size="small" title={`Your till for ${formatDate(till.day)}`} extra={<label className="bl-code-on">Day <DateInput value={till.day} onChange={(d) => setDay((d as string | null) ?? null)} /></label>}>
              <Descriptions size="small" column={4} items={[
                { key: 'c', label: 'Cash', children: <Money value={till.expected.cash} /> }, { key: 'k', label: 'Checks', children: <Money value={till.expected.check} /> },
                { key: 'm', label: 'Money orders', children: <Money value={till.expected.money_order} /> }, { key: 't', label: 'Receipts say', children: <Money value={till.expected_total} strong /> },
              ]} />
              {till.receipts.length ? (
                <Table size="small" rowKey="id" className="bl-gap-top" dataSource={till.receipts} pagination={false} scroll={{ x: 'max-content' }}
                  columns={[{ title: 'Receipt', render: (_, r) => <span className="bl-code">{r.number}</span> }, { title: 'Paid by', render: (_, r) => <><PickTag list="receipt_method" value={r.method} />{r.reference ? ` ${r.reference}` : ''}</> }, { title: 'Amount', align: 'right', render: (_, r) => formatMoney(r.amount) }]} />
              ) : <Typography.Paragraph type="secondary" className="bl-gap-top">You took no cash, check or money order on this day.</Typography.Paragraph>}
            </Card>
            {till.count ? (
              <Card size="small" title={`Closed ${formatDateTime(till.count.closed_at)} · ${till.count.number}`} extra={till.can_reopen && <Button size="small" onClick={() => setReason({ title: 'Reopen this till?', okText: 'Reopen', about: 'A closed till takes no more cash, checks or money orders for its day. Reopen it to add or correct a receipt; it is then counted and closed again. The person who counted it cannot reopen it.', onSubmit: async (why) => { await billingPost(`/till/${till.count!.id}/reopen`, { reason: why }); refresh(); void message.success('Till reopened'); } })}>Reopen</Button>}>
                <Descriptions size="small" column={4} items={[
                  { key: 'c', label: 'Cash counted', children: <Money value={till.count.counted_cash} /> }, { key: 'k', label: 'Checks counted', children: <Money value={till.count.counted_check} /> },
                  { key: 'm', label: 'Money orders counted', children: <Money value={till.count.counted_money_order} /> },
                  { key: 'd', label: 'Difference', children: till.count.difference ? <Tag color="orange" variant="filled">{formatMoney(Math.abs(till.count.difference))} {till.count.difference > 0 ? 'over' : 'short'}</Tag> : 'None' },
                  ...(till.count.explanation ? [{ key: 'e', label: 'Explanation', span: 4, children: till.count.explanation }] : []),
                ]} />
              </Card>
            ) : canTake ? (
              <Card size="small" title="Count the till and close the day">
                {till.reopened.length > 0 && <Alert type="info" showIcon className="ss-gap-bottom" title="This till was closed and reopened" description={till.reopened.map((r) => `${r.number}: ${r.explanation ?? ''}`).join(' ')} />}
                <Form form={form} layout="vertical" requiredMark={false} initialValues={{ cash: 0, check: 0, money_order: 0 }}>
                  <div className="bl-three">
                    <Form.Item name="cash" label="Cash counted"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
                    <Form.Item name="check" label="Checks counted"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
                    <Form.Item name="money_order" label="Money orders counted"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
                  </div>
                  <Typography.Paragraph>{difference === 0 ? 'The count matches the receipts.' : <>The count is <strong>{formatMoney(Math.abs(difference))} {difference > 0 ? 'over' : 'short of'}</strong> what the receipts say.</>}</Typography.Paragraph>
                  {difference !== 0 && <Form.Item name="explanation" label="Explain the difference" rules={[{ required: true, whitespace: true, message: 'Explain the difference before closing' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} /></Form.Item>}
                  <Space><Button type="primary" loading={busy} onClick={() => void close()}>Close the till</Button></Space>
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
    <Modal open={open} onCancel={onClose} destroyOnHidden title="Superbill" okText="Open the superbill" okButtonProps={{ disabled: !from || !to || from > to }} onOk={() => { window.open(printUrl({ superbill: memberId, from: from!, to: to! }), '_blank', 'noopener'); onClose(); }}>
      <Typography.Paragraph type="secondary">An itemized record of the services the member paid for themselves, with the codes a health plan asks for. Services billed to a plan and any Medi-Cal service are left off.</Typography.Paragraph>
      <div className="bl-two">
        <label>Services from<DateInput value={from ?? undefined} onChange={(d) => setFrom((d as string | null) ?? null)} /></label>
        <label>Through<DateInput value={to ?? undefined} onChange={(d) => setTo((d as string | null) ?? null)} /></label>
      </div>
    </Modal>
  );
}
