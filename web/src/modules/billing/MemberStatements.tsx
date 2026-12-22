// Statements: the run (who is due, who is not and why), the register, and one statement with the ways it can go out.
import { FileDoneOutlined, MailOutlined, PrinterOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Drawer, Input, InputNumber, Modal, Radio, Select, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { HOW_LABEL, type RunResult, type StatementRow, type Statements, type StatementView } from './memberData';
import { StatementDoc } from './MemberPrintPage';
import { count, errorText, Loaded, Money, NothingHere, PickTag, ReasonModal, saveText, type ReasonRequest } from './shared';
import { DataTable } from '../../platform/DataTable';

export const printUrl = (query: Record<string, string>) => `/billing/member-accounts/print?${new URLSearchParams(query)}`;

export function StatementsTab() {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [text, setText] = useState(''); const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  const [min, setMin] = useState<number | null>(null); const [max, setMax] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const search = new URLSearchParams(); if (q) search.set('q', q); if (status) search.set('status', status); if (from) search.set('from', from); if (to) search.set('to', to); if (min !== null) search.set('min', String(min)); if (max !== null) search.set('max', String(max));
  const query = useBilling<Statements>(['statements', search.toString()], `/statements${search.size ? `?${search}` : ''}`, { keep: true });
  const mail = async () => {
    setBusy(true);
    try {
      const file = await billingPost<{ file_name: string; csv: string; included: number; left_out: Array<{ number: string; reason: string }> }>('/statements/mail-file', { ids: selected });
      if (file.included) saveText(file.file_name, file.csv);
      refresh(); setSelected([]);
      void message[file.left_out.length ? 'warning' : 'success'](`Mail file created · ${file.included} statement${file.included === 1 ? '' : 's'}${file.left_out.length ? ` · Excluded: ${file.left_out.map((x) => `${x.number} (${x.reason})`).join(', ')}` : ''}`, file.left_out.length ? 10 : 4);
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Card size="small" title="Statements" extra={query.data?.can_send && <Button type="primary" icon={<FileDoneOutlined />} onClick={() => setRunning(true)}>Run statements</Button>}>
      <div className="bl-filter-row">
        <Input.Search allowClear className="bl-filter-grow" placeholder="Statement number, member name, or member ID" aria-label="Search statements" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />
        <Select allowClear placeholder="Status" aria-label="Status" className="bl-route-payer" value={status} onChange={setStatus} options={[['ready', 'Ready'], ['sent', 'Sent'], ['cancelled', 'Cancelled']].map(([value, label]) => ({ value, label }))} />
        <label className="bl-code-on">From <DateInput value={from ?? undefined} onChange={(d) => setFrom((d as string | null) ?? null)} /></label>
        <label className="bl-code-on">To <DateInput value={to ?? undefined} onChange={(d) => setTo((d as string | null) ?? null)} /></label>
        <InputNumber className="bl-money-filter" aria-label="Minimum balance" placeholder="Minimum balance" prefix="$" min={0} value={min} onChange={(v) => setMin(v === null ? null : Number(v))} />
        <InputNumber className="bl-money-filter" aria-label="Maximum balance" placeholder="Maximum balance" prefix="$" min={0} value={max} onChange={(v) => setMax(v === null ? null : Number(v))} />
      </div>
      <Loaded query={query} rows={5} title="Could not load statements">
        {(list) => (list.statements.length ? (
          <>
            {list.can_send && selected.length > 0 && <Space className="ss-gap-bottom"><Typography.Text>{selected.length} selected</Typography.Text><Button icon={<MailOutlined />} loading={busy} onClick={() => void mail()}>Create mail file</Button></Space>}
            <DataTable<StatementRow> opens={{ run: (s) => setOpen(s.id) }} size="small" rowKey="id" dataSource={list.statements} pagination={list.statements.length > 50 ? { pageSize: 50 } : false} scroll={{ x: 'max-content' }}
              rowSelection={list.can_send ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]), getCheckboxProps: (s) => ({ disabled: s.status === 'cancelled' }) } : undefined}
              columns={[
                { title: 'Statement', render: (_, s) => <Button type="link" className="bl-link-cell" onClick={() => setOpen(s.id)}><span className="bl-code">{s.number}</span></Button> },
                { title: 'Statement date', render: (_, s) => formatDate(s.statement_date) },
                { title: 'Member', render: (_, s) => <>{s.member_name} <Typography.Text type="secondary">{s.member_number}</Typography.Text>{s.statement_hold && <Tag variant="filled" className="bl-tag-gap">Statements held</Tag>}</> },
                { title: 'Balance', align: 'right', render: (_, s) => <Money value={s.balance} muted={s.status === 'cancelled'} /> },
                { title: 'Status', render: (_, s) => <PickTag list="statement_status" value={s.status} /> },
                { title: 'Delivery method', render: (_, s) => [...new Set(s.deliveries.map((d) => HOW_LABEL[d.how] ?? d.how))].join(', ') },
                { title: 'Last statement', render: (_, s) => (s.last_sent ? `${formatDate(s.last_sent)} · ${s.total_sent} sent` : 'None') },
              ]} />
          </>
        ) : <NothingHere text={search.size ? 'No matching statements' : 'No statements'}>{!search.size && list.can_send ? <Button onClick={() => setRunning(true)}>Run statements</Button> : null}</NothingHere>)}
      </Loaded>
      <RunModal open={running} onClose={() => setRunning(false)} />
      <StatementDrawer id={open} onClose={() => setOpen(null)} />
    </Card>
  );
}

function RunModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [mode, setMode] = useState<'age' | 'custom'>('age');
  const [custom, setCustom] = useState('');
  const [reasons, setReasons] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = { message: mode === 'custom' ? custom.trim() || null : null, reasons };
  const check = async () => { setBusy(true); setError(null); try { setResult(await billingPost<RunResult>('/statements/run', body)); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const make = async () => {
    setBusy(true); setError(null);
    try { const done = await billingPost<RunResult>('/statements/run', { ...body, make: true }); void message.success(`${done.due.length} statement${done.due.length === 1 ? '' : 's'} created`); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onCancel={onClose} width={760} destroyOnHidden title="Run statements" afterOpenChange={(o) => { if (o) { setResult(null); setError(null); setMode('age'); setCustom(''); setReasons(false); void check(); } }}
      footer={[<Button key="c" onClick={onClose}>Cancel</Button>, <Button key="p" loading={busy && !result} onClick={() => void check()}>Refresh</Button>, <Button key="m" type="primary" disabled={!result?.due.length || (mode === 'custom' && !custom.trim())} loading={busy && Boolean(result)} onClick={() => void make()}>Create {result?.due.length ?? 0} statement{result?.due.length === 1 ? '' : 's'}</Button>]}>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <div className="bl-stack">
        <div>
          <Typography.Text strong>Statement message</Typography.Text>
          <Radio.Group className="bl-check-col" value={mode} onChange={(e) => setMode(e.target.value)} options={[{ value: 'age', label: 'Agency messages by aging bucket' }, { value: 'custom', label: 'Custom message' }]} />
          {mode === 'custom' && <Input.TextArea aria-label="Custom message" className="bl-gap-top" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} value={custom} onChange={(e) => setCustom(e.target.value)} />}
        </div>
        <Checkbox checked={reasons} onChange={(e) => setReasons(e.target.checked)}>Print the payer’s reason under each service</Checkbox>
        {result && (
          <>
            <Typography.Text>{result.due.length ? <>Due: <strong>{result.due.length}</strong> member{result.due.length === 1 ? '' : 's'} · {formatMoney(result.total)}</> : 'No statements due'} · Cycle: {count(result.cycle_days, 'day')} · Minimum balance: {formatMoney(result.minimum_balance)}</Typography.Text>
            {result.due.length > 0 && (
              <DataTable opens={null} size="small" rowKey="member_id" dataSource={result.due} pagination={false} scroll={{ x: 'max-content', y: 220 }}
                columns={[
                  { title: 'Member', dataIndex: 'name' }, { title: 'Balance', align: 'right', render: (_, d) => formatMoney(d.balance) }, { title: 'Oldest charge', render: (_, d) => count(d.oldest_days, 'day') },
                  { title: 'Last statement', render: (_, d) => (d.last_sent ? formatDate(d.last_sent) : 'None') }, { title: 'Mailable', render: (_, d) => (d.mailable ? 'Yes' : <Tag color="orange" variant="filled">No mailing address</Tag>) },
                  { title: '', render: (_, d) => <a href={printUrl({ preview: d.member_id, ...(body.message ? { message: body.message } : {}), ...(reasons ? { reasons: '1' } : {}) })} target="_blank" rel="noreferrer">Preview</a> },
                ]} />
            )}
            {result.skipped.length > 0 && (
              <section aria-label="Not due">
                <Typography.Text strong>Skipped</Typography.Text>
                <ul className="bl-ready-list">{result.skipped.map((s) => <li key={s.member_id}>{s.name}: {s.reason}</li>)}</ul>
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function StatementDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const query = useBilling<StatementView>(['statement', id ?? ''], id ? `/statements/${id}` : null, { enabled: Boolean(id) });
  const [busy, setBusy] = useState<string | null>(null);
  const [fax, setFax] = useState<string | null>(null);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const send = async (how: string, extra: Record<string, unknown> = {}) => {
    setBusy(how);
    try {
      await billingPost(`/statements/${id}/deliver`, { how, ...extra }); refresh();
      if (how === 'print') window.open(printUrl({ statement: id! }), '_blank', 'noopener');
      else void message.success(how === 'email' ? 'Email queued' : how === 'portal' ? 'Published to member portal' : how === 'fax' ? 'Fax recorded' : 'Recorded');
      setFax(null);
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); }
  };
  return (
    <Drawer open={Boolean(id)} onClose={onClose} size="large" destroyOnHidden title={query.data ? `Statement ${query.data.number}` : 'Statement'} extra={query.data && <PickTag list="statement_status" value={query.data.status} />}>
      <Loaded query={query} rows={8} title="Could not load this statement">
        {(s) => (
          <div className="bl-stack">
            {s.can_send && s.status !== 'cancelled' && (
              <Space wrap>
                <Button type="primary" icon={<PrinterOutlined />} loading={busy === 'print'} onClick={() => void send('print')}>Print</Button>
                <Button loading={busy === 'portal'} onClick={() => void send('portal')}>Publish to portal</Button>
                <Button loading={busy === 'email'} onClick={() => void send('email')}>Send email notice</Button>
                <Button onClick={() => setFax('')}>Fax</Button>
                {s.status === 'ready' && <Button danger onClick={() => setReason({ title: `Cancel statement ${s.number}?`, okText: 'Cancel statement', danger: true, onSubmit: async (why) => { await billingPost(`/statements/${id}/cancel`, { reason: why }); refresh(); void message.success('Statement cancelled'); } })}>Cancel statement</Button>}
              </Space>
            )}
            {s.deliveries.length > 0 && <ul className="bl-ready-list">{s.deliveries.map((d) => <li key={d.at}>{HOW_LABEL[d.how] ?? d.how} · {formatDateTime(d.at)}{d.by_name ? ` · ${d.by_name}` : ''}{d.note ? ` · ${d.note}` : ''}</li>)}</ul>}
            <StatementDoc c={s.content} number={s.number} />
            <Modal open={fax !== null} onCancel={() => setFax(null)} title="Fax statement" okText="Record fax" okButtonProps={{ loading: busy === 'fax' }} onOk={() => void send('fax', { fax })} destroyOnHidden>
              <Typography.Paragraph type="secondary">No fax service is connected. Print the statement, fax it from the office fax, then record it here.</Typography.Paragraph>
              <label htmlFor="bl-fax">Fax number</label>
              <Input id="bl-fax" value={fax ?? ''} onChange={(e) => setFax(e.target.value)} maxLength={30} />
            </Modal>
            <ReasonModal request={reason} onClose={() => setReason(null)} />
          </div>
        )}
      </Loaded>
    </Drawer>
  );
}
