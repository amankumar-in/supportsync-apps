// Statements: who is due one and who is not and why, the list of what was made, and one statement with the ways it can go out.
// Precedent: statement runs with a preview of who is skipped, in Tebra and athenahealth.
import { FaxNumber } from '../documents/files/FaxNumber';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Facts, Fold, MoreActions, Nothing, Notice, Section } from '../../ui/Page';
import { billingPost, useBilling } from './data';
import { BUCKETS, BUCKET_LABEL, HOW_LABEL, type RunResult, type StatementContent, type StatementRow, type Statements, type StatementView } from './memberData';
import { DateRange, openPaper, PickFilter, SearchBox, Toolbar, useDone, type Filters } from './memberShared';
import { count, errorText, FormDialog, FormError, LoadError, Money, money, paths, PickTag, ReasonModal, required, saveText, type ReasonRequest } from './shared';

const KEYS = ['q', 'status', 'from', 'to', 'min', 'max'];
export function StatementsTab({ filters }: { filters: Filters }) {
  const done = useDone(); const { message } = App.useApp(); const { picklist } = useMeta(); const [selected, setSelected] = useState<string[]>([]); const [open, setOpen] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [left, setLeft] = useState<Array<{ number: string; reason: string }>>([]);
  const asked = new URLSearchParams(); for (const k of KEYS) { const v = filters.get(k); if (v) asked.set(k, v); }
  const q = useBilling<Statements>(['statements', asked.toString()], `/statements${asked.size ? `?${asked}` : ''}`, { keep: true }); const send = Boolean(q.data?.can_send);
  const amount = (key: string, name: string) => <InputNumber key={key} className="ss-full" precision={2} prefix="$" min={0} placeholder={name} aria-label={name} value={filters.get(key) === null ? null : Number(filters.get(key))} onChange={(v) => filters.set({ [key]: v === null ? null : String(v) })} />;
  const mail = async () => {
    setBusy(true); setLeft([]);
    try { const f = await done(billingPost<{ file_name: string; csv: string; included: number; left_out: Array<{ number: string; reason: string }> }>('/statements/mail-file', { ids: selected }), (r) => `${count(r.included, 'statement')} in the mail file`); if (f.included) saveText(f.file_name, f.csv); setLeft(f.left_out); setSelected([]); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <Notice of={[left.length > 0 && { tone: 'warn', title: `${count(left.length, 'statement')} left out of the mail file`, why: left.map((x) => `${x.number}: ${x.reason}`).join(' '), action: <Button size="small" onClick={() => setLeft([])}>Close</Button> }]} />
      <Toolbar on={['status', 'from'].filter((k) => filters.get(k)).length} restOn={['min', 'max'].filter((k) => filters.get(k)).length} search={<SearchBox filters={filters} placeholder="Statement or member" label="Search statements" />} rest={[amount('min', 'Balance from'), amount('max', 'Balance to')]}>
        <DateRange filters={filters} words="Dated" label="Statement date" /><PickFilter filters={filters} name="status" label="Status" options={(picklist('statement_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
      </Toolbar>
      {selected.length > 0 && <div className="bl-row ss-gap-bottom"><b>{selected.length} selected</b><Button loading={busy} onClick={() => void mail()}>Create mail file</Button><Button type="text" onClick={() => setSelected([])}>Clear</Button></div>}
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load statements" /> : <StatementTable rows={q.data?.statements ?? []} loading={q.isLoading} onOpen={setOpen} empty={asked.size ? 'Nothing found' : 'No statements yet'} selection={send ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]), getCheckboxProps: (s) => ({ disabled: s.status === 'cancelled' || s.statement_hold }) } : undefined} />}
      {open && <StatementPanel id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
export function StatementTable({ rows, loading, onOpen, empty, own, selection }: { rows: StatementRow[]; loading?: boolean; onOpen: (id: string) => void; empty: string; own?: boolean; selection?: Parameters<typeof DataTable<StatementRow>>[0]['rowSelection'] }) {
  return (
    <DataTable<StatementRow> className="pg-rows" opens={{ run: (s) => onOpen(s.id) }} rowKey="id" loading={loading} dataSource={rows} rowSelection={selection} scroll={{ x: 'max-content' }} cards={['Balance', 'Status', 'Date']} pagination={{ pageSize: own ? 10 : 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'statement') }} locale={{ emptyText: <Nothing sign={own ? undefined : 'check'} title={empty} /> }} columns={[
      ...(own ? [] : [{ title: 'Member', key: 'm', render: (_: unknown, s: StatementRow) => <><b className="ss-keep">{s.member_name}</b>{s.statement_hold && <span className="bl-under">Statements held</span>}</> }]), { title: 'Statement', key: 'n', render: (_, s) => (own ? <b className="ss-keep">{s.number}</b> : s.number) }, { title: 'Date', key: 'd', render: (_, s) => <span className="ss-keep">{formatDate(s.statement_date)}</span> },
      ...(rows.some((s) => s.deliveries.length) ? [{ title: 'Sent', key: 'w', render: (_: unknown, s: StatementRow) => [...new Set(s.deliveries.map((d) => HOW_LABEL[d.how] ?? d.how))].join(', ') || null }] : []), { title: 'Status', key: 's', render: (_, s) => <PickTag list="statement_status" value={s.status} /> }, { title: 'Balance', key: 'b', align: 'right', render: (_, s) => <Money value={s.balance} strong muted={s.status === 'cancelled'} /> },
    ]} />
  );
}

/** Makes the statements that are due: first who gets one and who does not, then the button with their number. */
export function CreateStatements({ onClose }: { onClose: () => void }) {
  const done = useDone(); const [form] = Form.useForm<{ mode: 'age' | 'custom'; message?: string; reasons?: boolean }>(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const check = useQuery({ queryKey: ['billing', 'statement-run'], queryFn: () => billingPost<RunResult>('/statements/run', {}) }); const r = check.data;
  const make = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); try { await done(billingPost<RunResult>('/statements/run', { message: v.mode === 'custom' ? v.message!.trim() : null, reasons: Boolean(v.reasons), make: true }), (x) => `${count(x.due.length, 'statement')} made`); onClose(); } catch (e) { setError(errorText(e)); setBusy(false); } };
  const preview = (id: string) => { const v = form.getFieldsValue(true) as { mode: string; message?: string; reasons?: boolean }; openPaper(`/member-accounts/${id}/statement-preview/pdf?${new URLSearchParams({ ...(v.mode === 'custom' && v.message?.trim() ? { message: v.message.trim() } : {}), ...(v.reasons ? { reasons: '1' } : {}) })}`); };
  return (
    <Drawer open size={960} title="Make statements" onClose={onClose} footer={<div className="bl-dialog-foot"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!r?.due.length} onClick={() => void make()}>{r?.due.length ? `Create ${count(r.due.length, 'statement')}` : 'Make statements'}</Button></div>}>
      <Form form={form} layout="vertical" initialValues={{ mode: 'age', reasons: false }}>
        <Form.Item name="mode" label="Message" rules={[required('Message')]}><Choose options={[{ value: 'age', label: 'By age of the balance' }, { value: 'custom', label: 'One message for all' }]} /></Form.Item>
        <Form.Item noStyle dependencies={['mode']}>{(f) => (f.getFieldValue('mode') === 'custom' ? <Form.Item name="message" label="Message" rules={[required('Message')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item> : null)}</Form.Item>
        <Form.Item name="reasons" valuePropName="checked"><Checkbox>Print the payer’s reason under each service</Checkbox></Form.Item>
      </Form>
      {check.error ? <LoadError error={check.error} onRetry={() => void check.refetch()} title="Couldn’t determine who is due a statement" /> : !r ? <Skeleton active paragraph={{ rows: 5 }} /> : <>
        <Section title="Due" count={r.due.length} extra={r.due.length > 0 && <b>{money(r.total)}</b>}>
          <DataTable opens={null} rowKey="member_id" dataSource={r.due} scroll={{ x: 'max-content' }} cards={['Balance', 'Oldest charge']} pagination={{ pageSize: 20, hideOnSinglePage: true }} locale={{ emptyText: <Nothing title="No statements due">A statement is due every {count(r.cycle_days, 'day')}, from a balance of {money(r.minimum_balance)}.</Nothing> }} columns={[
            { title: 'Member', key: 'm', render: (_, d) => <><b>{d.name}</b>{!d.mailable && <span className="bl-under">No mailing address</span>}</> }, { title: 'Oldest charge', key: 'o', render: (_, d) => count(d.oldest_days, 'day') }, { title: 'Last statement', key: 'l', render: (_, d) => (d.last_sent ? formatDate(d.last_sent) : 'None') }, { title: 'Balance', key: 'b', align: 'right', render: (_, d) => <Money value={d.balance} strong /> }, { title: '', key: 'do', render: (_, d) => <Button size="small" onClick={() => preview(d.member_id)}>Preview</Button> },
          ]} />
        </Section>
        {r.skipped.length > 0 && <Fold title="Not due" summary={count(r.skipped.length, 'member')}><Facts items={r.skipped.map((s) => [s.name, s.reason])} /></Fold>}
      </>}
      <FormError>{error}</FormError>
    </Drawer>
  );
}

export function StatementPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const done = useDone(); const q = useBilling<StatementView>(['statement', id], `/statements/${id}`); const s = q.data; const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [fax, setFax] = useState(false); const [reason, setReason] = useState<ReasonRequest | null>(null);
  const deliver = (how: string, more: Record<string, unknown> = {}) => done(billingPost<{ deliveries?: StatementView['deliveries'] }>(`/statements/${id}/deliver`, { how, ...more }), (r) => `${({ print: 'Statement printed', portal: 'On the member website', email: 'Email sent', fax: s?.fax_connected ? 'Fax sent' : 'Fax recorded' } as Record<string, string>)[how]}${how === 'email' && r.deliveries?.at(-1)?.note ? `. ${r.deliveries.at(-1)!.note}` : ''}`);
  const send = async (how: string) => { setBusy(true); setError(null); try { await deliver(how); if (how === 'print') openPaper(`/statements/${id}/pdf`); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const live = s && s.status !== 'cancelled';
  return (
    <Drawer open size={960} onClose={onClose} title={s ? <span className="bl-row">Statement {s.number}<PickTag list="statement_status" value={s.status} /></span> : 'Statement'} extra={live && (s.can_send
      ? <div className="bl-row"><MoreActions items={[{ key: 'w', label: 'Put on the member website', disabled: busy, onClick: () => void send('portal') }, { key: 'e', label: 'Tell the member by email', disabled: busy, onClick: () => void send('email') }, { key: 'f', label: s.fax_connected ? 'Send by fax' : 'Record a fax', onClick: () => setFax(true) }, ...(s.status === 'ready' ? [{ type: 'divider' as const }, { key: 'c', label: 'Cancel statement', danger: true, onClick: () => setReason({ title: `Cancel ${s.number}`, okText: 'Cancel statement', danger: true, onSubmit: (why) => done(billingPost(`/statements/${id}/cancel`, { reason: why }), 'Statement canceled') }) }] : [])]} /><Button type="primary" loading={busy} onClick={() => void send('print')}>Print</Button></div>
      : <Button data-saves onClick={() => openPaper(`/statements/${id}/pdf`)}>Save as PDF</Button>)}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load this statement" /> : !s ? <Skeleton active paragraph={{ rows: 8 }} /> : <>
        <Notice of={[error && { tone: 'bad', title: error }, live && !s.content.mail_to && { tone: 'warn', title: s.content.mail_note ?? 'No mailing address on file' }]} />
        <Facts items={[['Member', <Link key="m" to={paths.memberAccount(s.member_id)}>{s.content.member.name}</Link>], ['Statement date', formatDate(s.statement_date)], ['Amount due', <Money key="a" value={Math.max(0, s.content.balance)} strong />], s.content.credit > 0 && ['Credit', money(s.content.credit)], s.content.mail_to && ['Mailed to', s.content.mail_to.lines.filter(Boolean).join(', ')], s.content.message && ['Message', s.content.message]]} />
        <Content c={s.content} />
        {s.deliveries.length > 0 && <Section title="Sent"><Facts items={s.deliveries.map((d) => [HOW_LABEL[d.how] ?? d.how, [formatDateTime(d.at), d.by_name, d.note].filter(Boolean).join(', ')])} /></Section>}
      </>}
      {fax && <FormDialog<{ fax: string }> title={s?.fax_connected ? 'Send by fax' : 'Record a fax'} ok={s?.fax_connected ? 'Send fax' : 'Record fax'} about={s?.fax_connected ? undefined : 'No fax service is connected. Print the statement and fax it yourself, then record the number here.'} onClose={() => setFax(false)} onSave={(v) => deliver('fax', { fax: v.fax })}><Form.Item name="fax" label="Fax number" rules={[required('Fax number')]}>{s?.fax_connected ? <FaxNumber /> : <Input inputMode="tel" maxLength={30} />}</Form.Item></FormDialog>}
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </Drawer>
  );
}
function Content({ c }: { c: StatementContent }) {
  return (
    <>
      <Section title="Services">
        <DataTable opens={null} rowKey="number" pagination={false} dataSource={c.charges} scroll={{ x: 'max-content' }} cards={['Date', 'Member owes']} locale={{ emptyText: <Nothing title="No services" /> }} columns={[
          { title: 'Service', key: 's', render: (_, l) => <span className="bl-needs"><b>{l.description}</b>{l.reasons.map((r) => <span key={r} className="bl-under">{r}</span>)}</span> }, { title: 'Date', key: 'd', render: (_, l) => <span className="ss-keep">{formatDate(l.service_date)}</span> }, { title: 'Charge', key: 'c', align: 'right', render: (_, l) => money(l.charge) }, { title: 'Plan paid or adjusted', key: 'p', align: 'right', render: (_, l) => money(l.plan_paid + l.adjusted) }, { title: 'Member paid', key: 'm', align: 'right', render: (_, l) => money(l.you_paid) }, { title: 'Member owes', key: 'o', align: 'right', render: (_, l) => <Money value={l.you_owe} strong /> },
        ]} />
      </Section>
      {c.payments.length > 0 && <Section title="Payments"><Facts items={c.payments.map((p) => [`${formatDate(p.date)}, ${p.description}`, money(p.amount)])} /></Section>}
      {BUCKETS.some((b) => c.aging[b]) && <Section title="Age of the balance"><Facts items={BUCKETS.filter((b) => c.aging[b]).map((b) => [BUCKET_LABEL[b], money(c.aging[b])])} /></Section>}
    </>
  );
}
