// Admin › Staff › Time card settings: the switch and pay periods, the overtime and meal period rules, who uses the clock, payroll codes
// and mileage rates. A rule the agency has not checked against its own source says "Not confirmed".
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Radio, Select, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams, Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { errorText, Loading, useActions } from '../workforce/people/helpers';
import '../../styles/time.css';
import '../../styles/compliance.css';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';
import { Notice, Status, Head, Nothing, Page } from '../../ui/Page';

interface Settings {
  on: boolean; period: string; period_start: string | null; week_start: number; overtime: string; meals: string; max_hours: number; staff_edit: boolean; day_hours: number; holidays: boolean; late_minutes: number | null; codes: Record<string, string>; export_layout: string; expenses: boolean;
  mileage: Array<{ from: string; rate: number }>; confirmed: Record<string, { by_name: string; at: string; source: string }>;
}
interface Person { user_id: string; name: string; title: string | null; supervisor_id: string | null; clock: boolean; exempt: boolean; payroll_id: string | null; waiver_first_on: string | null; waiver_second_on: string | null }
interface View { settings: Settings | null; confirmable: Record<string, string>; kinds: Array<{ key: string; label: string }>; people: Person[] }
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function SettingsPage() {
  const q = useQuery({ queryKey: ['time', 'settings'], queryFn: () => api<View>('/api/time/settings') }); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'general';
  return (
    <Page cards sheet>
      <Head title="Time card settings" />
      <Loading query={q}>{(v) => (v.settings ? <Tabs activeKey={tab} onChange={(k) => setParams(k === 'general' ? {} : { tab: k }, { replace: true })} items={[
        { key: 'general', label: 'General', children: <General key={JSON.stringify(v.settings)} s={v.settings} nobody={!v.people.some((p) => p.clock)} /> }, { key: 'rules', label: 'Overtime and meal periods', children: <Rules key={JSON.stringify(v.settings)} s={v.settings} /> }, { key: 'staff', label: 'Staff', children: <People rows={v.people} /> },
        { key: 'payroll', label: 'Payroll codes', children: <Codes key={JSON.stringify(v.settings)} s={v.settings} kinds={v.kinds} /> }, { key: 'expenses', label: 'Mileage and expenses', children: <Mileage s={v.settings} /> },
      ]} /> : <Nothing title="Your role cannot change time card settings" />)}</Loading>
    </Page>
  );
}
function useSave() {
  const { refresh } = useMeta(); const act = useActions(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  return { busy, problem, save: async (patch: object, done = 'Settings saved') => { setBusy(true); setProblem(null); try { await api('/api/time/settings', { method: 'PATCH', json: patch }); await refresh(); void act.message.success(done); return true; } catch (e) { setProblem(errorText(e)); return false; } finally { setBusy(false); } } };
}
function General({ s, nobody }: { s: Settings; /** No person’s clock is turned on. */ nobody: boolean }) {
  const [form] = Form.useForm(); const { modal } = App.useApp(); const { busy, problem, save } = useSave(); const period = Form.useWatch('period', form) as string | undefined; const counted = ['weekly', 'biweekly'].includes(period ?? s.period);
  const send = (v: Partial<Settings>) => { const done = v.on === s.on ? 'Settings saved' : v.on ? (nobody ? 'Saved. Choose who uses the time clock on the Staff tab.' : 'Time clock is on') : 'Time clock is off'; const patch = { ...v, period_start: v.period_start ?? null, late_minutes: v.late_minutes ?? null }; if (s.on && !v.on) modal.confirm({ title: 'Turn off the time clock?', content: 'Its screens are hidden. Time cards stay on file.', okText: 'Turn off', onOk: () => save(patch, done) }); else void save(patch, done); };
  return (
    <Form form={form} layout="vertical" className="cp-settings" initialValues={s} onFinish={(v) => send(v as Partial<Settings>)}>
      <Notice of={[problem && { tone: 'bad', title: problem }, s.on && nobody && { tone: 'warn', title: 'On for nobody yet', why: <>Each person’s clock is turned on by itself. <Link to="?tab=staff">Choose people</Link></> }]} />
      <Form.Item name="on" valuePropName="checked"><Checkbox>Staff clock in and out</Checkbox></Form.Item>
      <div className="cp-two">
        <Form.Item name="period" required label="Pay period"><Select options={[{ value: 'weekly', label: 'Every week' }, { value: 'biweekly', label: 'Every 2 weeks' }, { value: 'semimonthly', label: '1st to 15th and 16th to month end' }, { value: 'monthly', label: 'Every month' }]} /></Form.Item>
        {counted && <Form.Item name="period_start" label="Start date of any pay period" dependencies={['on']} rules={[({ getFieldValue }) => ({ required: Boolean(getFieldValue('on')), message: 'Pay period start date is required.' })]}><DateInput /></Form.Item>}
        <Form.Item name="week_start" required label="Workweek starts on"><Select options={WEEK.map((d, i) => ({ value: i, label: d }))} /></Form.Item>
        <Form.Item name="max_hours" required label="Longest shift" extra="After that, clocking out asks when the shift ended."><InputNumber min={8} max={24} suffix="hours" className="ss-full" /></Form.Item>
        <Form.Item name="late_minutes" label="Clock-in is late after"><InputNumber min={0} max={240} suffix="minutes" className="ss-full" /></Form.Item>
        <Form.Item name="day_hours" required label="Hours in a day of time off"><InputNumber min={1} max={24} step={0.5} suffix="hours" className="ss-full" /></Form.Item>
      </div>
      <Form.Item name="staff_edit" valuePropName="checked"><Checkbox>Staff correct their own time without asking an approver</Checkbox></Form.Item>
      <Form.Item name="holidays" valuePropName="checked"><Checkbox>Agency holidays are paid</Checkbox></Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>Save</Button>
    </Form>
  );
}
function Confirmation({ s, name, label }: { s: Settings; name: string; label: string }) {
  const c = s.confirmed[name]; const [ask, setAsk] = useState(false); const [form] = Form.useForm(); const { busy, problem, save } = useSave();
  return (
    <div className="tm-confirm">
      {c ? <><Status tone="good">Confirmed</Status><span>{c.source} · {c.by_name}, {formatDate(c.at)}</span></> : <><Status tone="warn">Not confirmed</Status><Button data-saves size="small" onClick={() => setAsk(true)}>Confirm</Button></>}
      {ask && <Modal open title={`Confirm: ${label}`} okText="Confirm" confirmLoading={busy} onCancel={() => setAsk(false)} onOk={() => form.submit()} destroyOnHidden><Form form={form} layout="vertical" onFinish={(v: { source: string }) => void save({ confirm: { key: name, source: v.source } }, 'Confirmed').then((ok) => ok && setAsk(false))}><Notice of={[problem && { tone: 'bad', title: problem }]} /><Form.Item name="source" label="Who or what confirms it" rules={[{ required: true, min: 3, message: 'Confirmed by' }]}><Input maxLength={300} placeholder="Employment counsel, December 2026" /></Form.Item></Form></Modal>}
    </div>
  );
}
function Rules({ s }: { s: Settings }) {
  const [form] = Form.useForm(); const { busy, problem, save } = useSave();
  return (
    <Form form={form} layout="vertical" className="cp-settings" initialValues={s} onFinish={(v) => void save(v as Partial<Settings>)}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form.Item name="overtime" required label="Overtime"><Radio.Group className="tm-choices" options={[
        { value: 'california', label: 'California: over 8 hours a day, over 40 a week, and the first 8 on the seventh day in a row of a workweek. Double time over 12 a day and over 8 on that seventh day.' }, { value: 'federal', label: 'Federal: over 40 hours a week' }, { value: 'none', label: 'Don’t calculate overtime' }]} /></Form.Item>
      <Confirmation s={s} name="overtime" label="Overtime rule" />
      <Form.Item name="meals" required label="Meal periods" className="ss-gap-top"><Radio.Group className="tm-choices" options={[{ value: 'california', label: 'California: 30 minutes, started by the end of the fifth hour of work, and a second by the end of the tenth' }, { value: 'none', label: 'Do not check meal periods' }]} /></Form.Item>
      <Confirmation s={s} name="meals" label="Meal period rule" />
      <Button type="primary" htmlType="submit" loading={busy} className="ss-gap-top">Save</Button>
    </Form>
  );
}
function People({ rows }: { rows: Person[] }) {
  const { personName } = useMeta(); const act = useActions(); const [chosen, setChosen] = useState<string[]>([]); const [q, setQ] = useState(''); const [edit, setEdit] = useState<Person | null>(null); const shown = rows.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const turn = (clock: boolean) => void act.save(() => api('/api/time/people', { method: 'PUT', json: { user_ids: chosen, clock } }), clock ? 'Time clock turned on' : 'Time clock turned off').then((ok) => ok && setChosen([]));
  return (
    <div className="tm-stack l-flex l-col l-g16 l-min0">
      <div className="cp-bar"><Input.Search allowClear className="tm-filter" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} /><div className="tm-actions"><Button disabled={!chosen.length} onClick={() => turn(false)}>Turn clock off</Button><Button type="primary" disabled={!chosen.length} onClick={() => turn(true)}>Turn clock on</Button></div></div>
      <DataTable<Person> rowKey="user_id" size="middle" dataSource={shown} pagination={shown.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} opens={{ run: setEdit }} rowSelection={{ selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (p) => ({ 'aria-label': `Select ${p.name}` }) }} locale={{ emptyText: 'No staff' }} cards={[]} scroll={{ x: 'max-content' }} columns={[
        { title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, p) => <strong>{p.name}</strong> }, { title: 'Job title', dataIndex: 'title' }, { title: 'Time clock', key: 'c', render: (_, p) => <Status tone={toneOf(p.clock ? 'green' : undefined)}>{p.clock ? 'On' : 'Off'}</Status> }, { title: 'Overtime', key: 'e', render: (_, p) => (p.exempt ? 'Exempt' : 'Nonexempt') },
        { title: 'Payroll ID', dataIndex: 'payroll_id' }, { title: 'Supervisor', key: 's', render: (_, p) => (p.supervisor_id ? personName(p.supervisor_id) : '') }, { title: 'Meal waivers', key: 'w', render: (_, p) => [p.waiver_first_on && 'First', p.waiver_second_on && 'Second'].filter(Boolean).join(', ') },
      ]} />
      {edit && <PersonDialog p={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
function PersonDialog({ p, onClose }: { p: Person; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = (v: Partial<Person>) => { setBusy(true); setProblem(null); api('/api/time/people', { method: 'PUT', json: { user_ids: [p.user_id], clock: v.clock, exempt: v.exempt, payroll_id: v.payroll_id?.trim() || null, waiver_first_on: v.waiver_first_on ?? null, waiver_second_on: v.waiver_second_on ?? null } }).then(onClose, (e: unknown) => { setProblem(errorText(e)); setBusy(false); }); };
  return (
    <Modal open title={p.name} okText="Save" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={p} onFinish={(v) => save(v as Partial<Person>)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form.Item name="clock" valuePropName="checked"><Checkbox>Clocks in and out</Checkbox></Form.Item><Form.Item name="exempt" valuePropName="checked"><Checkbox>Exempt from overtime and meal period rules</Checkbox></Form.Item>
        <Form.Item name="payroll_id" label="Payroll ID"><Input maxLength={40} /></Form.Item>
        <div className="cp-two"><Form.Item name="waiver_first_on" label="First meal waiver, date agreed"><DateInput /></Form.Item><Form.Item name="waiver_second_on" label="Second meal waiver, date agreed"><DateInput /></Form.Item></div>
      </Form>
    </Modal>
  );
}
function Codes({ s, kinds }: { s: Settings; kinds: View['kinds'] }) {
  const [form] = Form.useForm(); const { busy, problem, save } = useSave();
  return (
    <Form form={form} layout="vertical" className="cp-settings" initialValues={{ export_layout: s.export_layout, codes: s.codes }} onFinish={(v: { export_layout: string; codes: Record<string, string | undefined> }) => void save({ export_layout: v.export_layout, codes: Object.fromEntries(Object.entries(v.codes ?? {}).filter(([, c]) => c?.trim())) })}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form.Item name="export_layout" required label="Payroll file"><Radio.Group className="tm-choices" options={[{ value: 'by_kind', label: 'One row per person and type of hours' }, { value: 'by_person', label: 'One row per person, with a column for each type of hours' }]} /></Form.Item>
      <Typography.Title level={5}>Codes in your payroll system</Typography.Title>
      <div className="cp-two">{kinds.map((k) => <Form.Item key={k.key} name={['codes', k.key]} label={k.label}><Input maxLength={40} placeholder={k.label} /></Form.Item>)}</div>
      <Button type="primary" htmlType="submit" loading={busy}>Save</Button>
    </Form>
  );
}
function Mileage({ s }: { s: Settings }) {
  const [add, setAdd] = useState(false); const [form] = Form.useForm(); const { busy, problem, save } = useSave();
  return (
    <div className="tm-stack l-flex l-col l-g16 l-min0 cp-settings">
      <Checkbox checked={s.expenses} disabled={busy} onChange={(e) => void save({ expenses: e.target.checked }, e.target.checked ? 'Expenses are on' : 'Expenses are off')}>Staff enter mileage and expenses</Checkbox>
      <div className="cp-bar"><Typography.Title level={5} className="tm-flat">Mileage rates</Typography.Title><Button icon={<Icon name="plus" />} onClick={() => setAdd(true)}>Add rate</Button></div>
      <Notice of={[problem && !add && { tone: 'bad', title: problem }]} />
      <DataTable<{ from: string; rate: number }> opens={null} rowKey="from" size="middle" pagination={false} dataSource={s.mileage} locale={{ emptyText: 'No mileage rates' }} columns={[{ title: 'From', key: 'f', render: (_, m) => <strong>{formatDate(m.from)}</strong> }, { title: 'Rate per mile', key: 'r', render: (_, m) => `$${m.rate}` }, { title: '', key: 'x', align: 'right', render: (_, m) => <Button type="text" size="small" icon={<Icon name="trash" />} aria-label="Remove rate" onClick={() => void save({ mileage: s.mileage.filter((x) => x.from !== m.from) }, 'Rate removed')} /> }]} />
      {s.mileage.length > 0 && <Confirmation s={s} name="mileage" label="Mileage rate" />}
      {add && <Modal open title="Add mileage rate" okText="Add" confirmLoading={busy} onCancel={() => setAdd(false)} onOk={() => form.submit()} destroyOnHidden><Form form={form} layout="vertical" onFinish={(v: { from: string; rate: number }) => void save({ mileage: [...s.mileage, v] }, 'Rate added').then((ok) => ok && setAdd(false))}><Notice of={[problem && { tone: 'bad', title: problem }]} /><Form.Item name="from" label="From" rules={[{ required: true, message: 'From is required.' }]}><DateInput /></Form.Item><Form.Item name="rate" label="Rate per mile" rules={[{ required: true, message: 'Rate per mile is required.' }]}><InputNumber min={0.001} max={10} step={0.005} prefix="$" className="ss-full" /></Form.Item></Form></Modal>}
    </div>
  );
}
