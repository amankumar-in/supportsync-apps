// Staff › Time › Expenses. Follows BambooHR and Expensify: a person's own mileage and expenses with receipts, sent for approval one or many at
// a time; the approver's list; and the file of approved ones. Mileage starts from the person's own appointments.
import { CostCodeField, usualCode } from './CostCode';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Modal, Select, Upload } from 'antd';
import { DatePicker } from '../../platform/pickers';
import type { Dayjs } from 'dayjs';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyToday, formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput, PicklistInput } from '../../platform/FieldInput';
import { errorText, Loading, useActions, usePick } from '../workforce/people/helpers';
import { States } from '../../platform/Views';
import { Files } from './Reports';
import { StateTag } from './shared';
import { Reason } from './TimeCard';
import type { Expense, ExpensesView, FileRow, Trip } from './types';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Nothing, Notice, Facts } from '../../ui/Page';

const open = (e: Expense) => ['draft', 'returned'].includes(e.status);
/** Expenses, a view of Time: its lists are states in the line above, kept in the address as `?state=`. */
export function Expenses() {
  const [params, setParams] = useSearchParams(); const q = useQuery({ queryKey: ['time', 'expenses'], queryFn: () => api<ExpensesView>('/api/time/expenses') }); const v = q.data; const trip = params.get('trip'); const [edit, setEdit] = useState<Expense | 'new' | null>(trip ? 'new' : null); const [show, setShow] = useState<string | null>(null);
  const waiting = v?.team.filter((e) => e.status === 'submitted') ?? []; const all = [...(v?.mine ?? []), ...(v?.team ?? [])]; const shown = all.find((e) => e.id === show); const asked = params.get('state') ?? 'mine';
  const keep = (patch: Record<string, string | null>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, x] of Object.entries(patch)) { if (x) next.set(k, x); else next.delete(k); } return next; }, { replace: true });
  const close = () => { setEdit(null); if (trip) keep({ trip: null }); };
  const phone = useSize() === 'phone';
  const states = [{ value: 'mine', label: phone ? 'Mine' : 'My expenses' }, ...(v?.is_approver ? [{ value: 'approve', label: 'To approve', count: waiting.length }, { value: 'team', label: 'Team' }] : []), ...(v?.can_export ? [{ value: 'export', label: 'Exports' }] : [])];
  const state = states.some((x) => x.value === asked) ? asked : 'mine';
  // New expense stands in the page's head (TimePage) and asks by the address.
  const asks = params.get('new') === '1';
  useEffect(() => { if (asks) { setEdit('new'); keep({ new: null }); } });
  return (
    <>
      <div className="ss-list-toolbar">
        <States value={state} options={states} go={(x) => keep({ state: x === 'mine' ? null : x })} />
      </div>
      {state === 'export' ? <Exports /> : <Loading query={q}>{(d) => (state === 'approve' ? <List rows={waiting} who onOpen={(e) => setShow(e.id)} empty="No expenses to approve" /> : state === 'team' ? <List rows={d.team} who onOpen={(e) => setShow(e.id)} empty="No expenses" /> : <Mine rows={d.mine} onOpen={(e) => setShow(e.id)} />)}</Loading>}
      {edit && v && <ExpenseForm view={v} expense={edit === 'new' ? null : edit} trip={trip} onClose={close} />}
      {shown && v && !edit && <Detail view={v} expense={shown} onClose={() => setShow(null)} onEdit={() => { setShow(null); setEdit(shown); }} />}
    </>
  );
}
function List({ rows, who, onOpen, empty, chosen, onChoose }: { rows: Expense[]; who?: boolean; onOpen: (e: Expense) => void; empty: string; chosen?: string[]; onChoose?: (ids: string[]) => void }) {
  const pick = usePick();
  return (
    <DataTable<Expense> rowKey="id" size="middle" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} opens={{ run: onOpen }} locale={{ emptyText: empty }} cards={[]} scroll={{ x: 'max-content' }} rowSelection={onChoose ? { selectedRowKeys: chosen, onChange: (k) => onChoose(k as string[]), getCheckboxProps: (e) => ({ disabled: !open(e), 'aria-label': `Select ${e.number}` }) } : undefined} columns={[
      ...(who ? [{ title: 'Staff member', key: 'p', sorter: (a: Expense, b: Expense) => a.person.localeCompare(b.person), render: (_: unknown, e: Expense) => <strong>{e.person}</strong> }] : []), { title: 'Purpose', key: 'd', render: (_, e) => (who ? e.description : <strong>{e.description}</strong>) }, { title: 'Date', key: 'w', sorter: (a, b) => a.date.localeCompare(b.date), render: (_, e) => formatDate(e.date) },
      { title: 'Type', key: 't', render: (_, e) => (e.type === 'mileage' ? `${pick('staff_expense_type', e.type)} · ${e.miles} miles` : pick('staff_expense_type', e.type)) }, { title: 'Amount', key: 'a', align: 'right', sorter: (a, b) => a.amount - b.amount, render: (_, e) => formatMoney(e.amount) }, { title: 'Funding source', dataIndex: 'funding_source', responsive: ['lg'] }, { title: '', key: 'r', render: (_, e) => (e.receipt_name ? <Icon name="file" label="Has a receipt" /> : null) }, { title: 'Status', key: 's', render: (_, e) => <StateTag list="staff_expense_status" value={e.status} /> },
    ]} />
  );
}
function Mine({ rows, onOpen }: { rows: Expense[]; onOpen: (e: Expense) => void }) {
  const [chosen, setChosen] = useState<string[]>([]); const [, setParams] = useSearchParams(); const act = useActions(); const sum = rows.filter((r) => chosen.includes(r.id)).reduce((n, r) => n + r.amount, 0);
  if (!rows.length) return <Nothing sign="billing" title="No expenses" action={<Button type="primary" icon={<Icon name="plus" />} onClick={() => setParams((now) => { const next = new URLSearchParams(now); next.set('new', '1'); return next; }, { replace: true })}>New expense</Button>}>Add mileage or a purchase with its receipt, and submit it for approval.</Nothing>;
  return (
    <div className="tm-stack l-flex l-col l-g16 l-min0">
      {chosen.length > 0 && <div className="cp-bar"><span>{chosen.length} selected · {formatMoney(sum)}</span><Button type="primary" onClick={() => void act.save(() => api('/api/time/expenses/submit', { json: { ids: chosen } }), 'Submitted for approval').then((ok) => ok && setChosen([]))}>Submit for approval</Button></div>}
      <List rows={rows} onOpen={onOpen} empty="No expenses" chosen={chosen} onChoose={setChosen} />
    </div>
  );
}
function Detail({ view, expense: e, onClose, onEdit }: { view: ExpensesView; expense: Expense; onClose: () => void; onEdit: () => void }) {
  const pick = usePick(); const act = useActions(); const { modal } = App.useApp(); const mine = view.mine.some((x) => x.id === e.id); const [deny, setDeny] = useState(false); const decide = !mine && e.status === 'submitted';
  const run = (path: string, json: unknown, done: string) => void act.save(() => api(`/api/time/expenses/${path}`, { json }), done);
  const remove = () => modal.confirm({ title: `Delete ${e.number}?`, content: 'This cannot be undone.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => act.save(() => api(`/api/time/expenses/${e.id}`, { method: 'DELETE' }), 'Expense deleted').then((ok) => { if (ok) onClose(); }) });
  return (
    <Drawer open size={640} onClose={onClose} title={<span className="tm-tags">{e.number}<StateTag list="staff_expense_status" value={e.status} /></span>} footer={(mine && e.status !== 'approved') || decide ? (
      <div className="ss-drawer-footer">
        {mine && open(e) && <><Button danger onClick={remove}>Delete</Button><Button onClick={onEdit}>Edit</Button><Button type="primary" onClick={() => run('submit', { ids: [e.id] }, 'Submitted for approval')}>Submit</Button></>}
        {mine && e.status === 'submitted' && <Button onClick={() => run(`${e.id}/withdraw`, {}, 'Expense withdrawn')}>Withdraw</Button>}
        {decide && <><Button onClick={() => setDeny(true)}>Return</Button><Button type="primary" onClick={() => run(`${e.id}/decide`, { approve: true }, 'Expense approved')}>Approve</Button></>}
      </div>
    ) : null}>
      <div className="tm-stack l-flex l-col l-g16 l-min0">
        {e.status === 'returned' && e.decision_note && <Notice of={[{ tone: 'warn', title: `Returned by ${e.decided_by}`, why: e.decision_note }]} />}
        {e.same_as && e.status !== 'approved' && <Notice of={[{ tone: 'warn', title: 'Possibly entered twice', why: `${e.same_as} has the same receipt, or the same date, type and amount.` }]} />}
        <Facts items={[
          ['Staff member', e.person] as [string, ReactNode], ['Purpose', e.description] as [string, ReactNode], ['Date', formatDate(e.date)] as [string, ReactNode], ['Type', pick('staff_expense_type', e.type)] as [string, ReactNode],
          ...(e.type === 'mileage' ? [['Route', `${e.from_place} to ${e.to_place}`] as [string, ReactNode], ['Miles', `${e.miles} at $${e.rate} a mile`] as [string, ReactNode]] : []), ['Amount', <strong>{formatMoney(e.amount)}</strong>] as [string, ReactNode], ['Funding source', [e.funding_source, e.program, pick('wf_cost_code', e.cost_code)].filter(Boolean).join(' · ')] as [string, ReactNode],
          ...(e.receipt_name ? [['Receipt', <Button type="link" size="small" icon={<Icon name="file" />} onClick={() => void act.download(`/api/time/expenses/${e.id}/receipt`)}>{e.receipt_name}</Button>] as [string, ReactNode]] : e.type === 'mileage' ? [] : [['Receipt', 'None'] as [string, ReactNode]]),
          ...(e.submitted_at ? [['Submitted', formatDateTime(e.submitted_at)] as [string, ReactNode]] : []), ...(e.status === 'approved' ? [['Approved', `${e.decided_by}, ${formatDateTime(e.decided_at)}`] as [string, ReactNode]] : []), ...(e.grant_expense_id ? [['Grant budget', 'Posted'] as [string, ReactNode]] : []), ...(e.exported_at ? [['Exported', formatDateTime(e.exported_at)] as [string, ReactNode]] : []),
        ]} />
      </div>
      {deny && <Reason title="Return this expense" ok="Return" label="Comments" onClose={() => setDeny(false)} send={(note) => api(`/api/time/expenses/${e.id}/decide`, { json: { approve: false, note } })} />}
    </Drawer>
  );
}

function ExpenseForm({ view, expense, trip, onClose }: { view: ExpensesView; expense: Expense | null; trip: string | null; onClose: () => void }) {
  const { modal } = App.useApp(); const act = useActions(); const pick = usePick(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [file, setFile] = useState<File | null>(null); const [saved, setSaved] = useState<string | null>(expense?.id ?? null);
  const type = Form.useWatch('type', form) as string | undefined; const miles = Form.useWatch('miles', form) as number | undefined; const date = Form.useWatch('date', form) as string | undefined; const mileage = type === 'mileage';
  const trips = useQuery({ queryKey: ['time', 'trips'], queryFn: () => api<{ trips: Trip[] }>('/api/time/expenses/trips'), enabled: !expense }); const list = trips.data?.trips ?? []; const [filled, setFilled] = useState<string | null>(null);
  const words = (t: Trip) => `${formatDateTime(t.start_at)} · ${t.place ?? pick('event_location_type', t.location_type)}`;
  const fill = (id: string | undefined) => { const t = list.find((x) => x.id === id); form.setFieldsValue({ calendar_event_id: id }); if (t) form.setFieldsValue({ type: 'mileage', date: t.date, to_place: t.place ?? pick('event_location_type', t.location_type), description: form.getFieldValue('description') || 'Appointment', program_id: t.program_id ?? undefined, funding_source_id: t.funding_source_id ?? form.getFieldValue('funding_source_id') }); };
  if (trip && filled !== trip && list.length) { setFilled(trip); queueMicrotask(() => fill(trip)); }
  const rate = date ? [...view.rates].filter((r) => r.from <= date).sort((a, b) => b.from.localeCompare(a.from))[0]?.rate ?? null : null; const sources = view.sources.filter((s) => s.active || s.id === expense?.funding_source_id);
  const save = async (submit: boolean) => {
    const v = await form.validateFields().catch(() => null) as Record<string, unknown> | null; if (!v) return; setBusy(true); setProblem(null);
    let draft = false;
    try {
      const json = { type: v.type, date: v.date, description: v.description, from_place: mileage ? v.from_place : null, to_place: mileage ? v.to_place : null, miles: mileage ? v.miles : null, amount: mileage ? null : v.amount, funding_source_id: v.funding_source_id, program_id: v.program_id ?? null, cost_code: v.cost_code ?? null, calendar_event_id: v.calendar_event_id ?? null };
      const r = saved ? await api<Expense>(`/api/time/expenses/${saved}`, { method: 'PUT', json }) : await api<Expense>('/api/time/expenses', { json }); setSaved(r.id); draft = true;
      if (file) { const body = new FormData(); body.append('file', file); await api(`/api/time/expenses/${r.id}/receipt`, { method: 'POST', body }); setFile(null); }
      if (submit) await api('/api/time/expenses/submit', { json: { ids: [r.id] } });
      void act.message.success(submit ? 'Submitted for approval' : 'Expense saved'); onClose();
    } catch (e) { setProblem(draft ? `Saved as a draft. ${errorText(e)}` : errorText(e)); } finally { setBusy(false); }
  };
  const leave = () => { if (form.isFieldsTouched() || file) modal.confirm({ title: 'Discard your changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  return (
    <Drawer open size={640} className="ss-form-drawer" title={expense ? `Edit ${expense.number}` : 'New expense'} onClose={leave} footer={<div className="ss-drawer-footer"><Button onClick={leave}>Cancel</Button><Button data-saves loading={busy} onClick={() => void save(false)}>Save draft</Button><Button type="primary" loading={busy} onClick={() => void save(true)}>Submit</Button></div>}>
      <Form form={form} layout="vertical" initialValues={expense ? { ...expense, program_id: expense.program_id ?? undefined } : { type: 'mileage', date: agencyToday(), funding_source_id: view.mine[0]?.funding_source_id, program_id: view.mine[0]?.program_id ?? undefined, cost_code: usualCode(view.cost_defaults, sources.find((s) => s.id === view.mine[0]?.funding_source_id), view.mine[0]?.program_id) }} onValuesChange={(c: { funding_source_id?: string; program_id?: string }) => { if ('funding_source_id' in c || 'program_id' in c) form.setFieldValue('cost_code', usualCode(view.cost_defaults, sources.find((s) => s.id === form.getFieldValue('funding_source_id')), form.getFieldValue('program_id') as string | undefined)); }}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form.Item name="type" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><PicklistInput picklist="staff_expense_type" /></Form.Item>
        {!expense && mileage && list.length > 0 && <Form.Item name="calendar_event_id" label="Appointment"><Select allowClear showSearch optionFilterProp="label" onChange={fill} options={list.map((t) => ({ value: t.id, label: words(t) }))} /></Form.Item>}
        {(expense || !mileage || !list.length) && <Form.Item name="calendar_event_id" hidden><Input /></Form.Item>}
        <Form.Item name="date" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput what="Date" max="today" /></Form.Item>
        <Form.Item name="description" label="Purpose" extra="Leave out member names." rules={[{ required: true, whitespace: true, message: 'Purpose is required.' }]}><Input maxLength={300} /></Form.Item>
        {mileage ? <>
          <div className="cp-two"><Form.Item name="from_place" label="From" rules={[{ required: true, whitespace: true, message: 'From is required.' }]}><Input maxLength={200} /></Form.Item><Form.Item name="to_place" label="To" rules={[{ required: true, whitespace: true, message: 'To is required.' }]}><Input maxLength={200} /></Form.Item></div>
          <Form.Item name="miles" label="Miles" extra={date ? (rate === null ? 'No mileage rate is set for this date. A time card manager adds it in Time card settings.' : miles ? `${formatMoney(miles * rate)} at $${rate} a mile` : `$${rate} a mile`) : undefined} rules={[{ required: true, message: 'Miles are required.' }]}><InputNumber min={0.1} max={2000} step={0.1} precision={1} className="ss-full" /></Form.Item>
        </> : <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0.01} max={100000} precision={2} prefix="$" className="ss-full" /></Form.Item>}
        <Form.Item name="funding_source_id" label="Funding source" rules={[{ required: true, message: 'Funding source is required.' }]}><Select showSearch optionFilterProp="label" options={sources.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
        <div className="cp-two"><Form.Item name="program_id" label="Program"><Select allowClear showSearch optionFilterProp="label" options={view.programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item><CostCodeField codes={view.cost_codes} current={expense?.cost_code} /></div>
        <Form.Item label="Receipt" required={!mileage}><Upload accept=".pdf,image/*" maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)} fileList={file ? [{ uid: '1', name: file.name }] : expense?.receipt_name ? [{ uid: '0', name: expense.receipt_name }] : []} showUploadList={{ showRemoveIcon: Boolean(file) }}><Button icon={<Icon name="upload" />}>{expense?.receipt_name || file ? 'Replace file' : 'Choose file'}</Button></Upload></Form.Item>
      </Form>
    </Drawer>
  );
}
function Exports() {
  const act = useActions(); const q = useQuery({ queryKey: ['time', 'expense-files'], queryFn: () => api<{ files: FileRow[] }>('/api/time/expenses/files') }); const [ask, setAsk] = useState(false); const [form] = Form.useForm(); const [problem, setProblem] = useState<string | null>(null);
  const make = async (v: { dates: [Dayjs, Dayjs] }) => { setProblem(null); try { const r = await api<{ id: string }>('/api/time/expenses/files', { json: { from: v.dates[0].format('YYYY-MM-DD'), to: v.dates[1].format('YYYY-MM-DD') } }); setAsk(false); await act.download(`/api/time/files/${r.id}`); } catch (e) { setProblem(errorText(e)); } };
  return (
    <div className="tm-stack l-flex l-col l-g16 l-min0">
      <div className="cp-bar"><span /><Button icon={<Icon name="download" />} onClick={() => setAsk(true)}>Export approved expenses</Button></div><Loading query={q}>{(d) => <Files files={d.files} title="Expense files" />}</Loading>
      {ask && <Modal open title="Export approved expenses" okText="Export" onCancel={() => setAsk(false)} onOk={() => form.submit()} destroyOnHidden><Form form={form} layout="vertical" onFinish={(v) => void make(v as never)}><Notice of={[problem && { tone: 'bad', title: problem }]} /><Form.Item name="dates" label="Expense dates" rules={[{ required: true, message: 'Expense dates are required.' }]}><DatePicker.RangePicker format={DATE_FORMATS} className="ss-full" /></Form.Item></Form></Modal>}
    </div>
  );
}
