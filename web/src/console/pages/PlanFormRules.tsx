// Console › Plan forms › Selection rules: which form each plan asks for at each step, by when, and where that is written. A rule from research is proposed until somebody approves it.
// Precedent: CoverMyMeds' list of plan requirements with the source beside each one.
import { Alert, App, Button, Checkbox, Drawer, Dropdown, Form, Input, InputNumber, Modal, Select, Tabs } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Page, Status, type Tone } from '../../ui/Page';
import { capi, errorText, useConsole, useOperator } from '../api';
import { PageHead, QueryState } from '../bits';
import type { FormList } from './PlanFormsPage';

interface Rule {
  id: string; code: string; plan_id: string; plan: string; program: string; kind: string; form_key: string | null; form_name: string | null; requirement: 'required' | 'optional' | 'conditional'; source: string; age_min: number | null; age_max: number | null; referrer: string | null;
  due_days: number | null; due_from: string | null; every_renewal: boolean; notice_days: number | null; note: string | null; reconfirm: boolean; status: 'proposed' | 'approved' | 'retired'; approved_at: string | null; approved_by_name: string | null;
}
interface Rules { rules: Rule[]; dueFrom: Array<{ value: string; label: string }> }
const NEED = { required: 'Required', optional: 'Optional', conditional: 'When it applies' }; const STATE: Record<Rule['status'], [string, Tone]> = { proposed: ['Proposed', 'warn'], approved: ['Approved', 'good'], retired: ['Retired', 'none'] };
const must = (label: string) => [{ required: true, message: `${label} is required.` }];
const ages = (r: Rule) => (r.age_min !== null && r.age_max !== null ? `Age ${r.age_min} to ${r.age_max}` : r.age_min !== null ? `Age ${r.age_min} and older` : r.age_max !== null ? `Under ${r.age_max + 1}` : null);

export function PlanFormRules({ onTab }: { onTab: (key: string) => void }) {
  const query = useConsole<Rules>(['plan-form-rules'], '/api/console/plan-forms/rules'); const list = useConsole<FormList>(['plan-forms'], '/api/console/plan-forms'); const keys = useOperator().data?.keys; const map = keys?.includes('forms.map') ?? false; const approve = keys?.includes('forms.approve') ?? false;
  const { message, modal } = App.useApp(); const [edit, setEdit] = useState<Rule | 'new' | null>(null); const [plan, setPlan] = useState<string | null>(null);
  const kinds = list.data?.kinds ?? {}; const programs = new Map((list.data?.programs ?? []).map((p) => [p.value, p.label]));
  const step = async (r: Rule, what: 'approve' | 'retire', words: string) => { try { await capi(`/api/console/plan-forms/rules/${r.id}/${what}`, { method: 'POST', json: {} }); void message.success(words); await query.refetch(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Page>
      <PageHead title="Plan forms" actions={map ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setEdit('new')}>Add rule</Button> : undefined} />
      <Tabs activeKey="rules" onChange={onTab} items={[{ key: 'active', label: 'In use' }, { key: 'work', label: 'In work' }, { key: 'check', label: 'Check due' }, { key: 'retired', label: 'Retired' }, { key: 'rules', label: 'Selection rules' }]}
        tabBarExtraContent={<Select aria-label="Health plan" allowClear placeholder="All plans" className="pc-filter" value={plan ?? undefined} onChange={(v) => setPlan(v ?? null)} showSearch={searchBox((list.data?.plans ?? []).length)} options={list.data?.plans ?? []} />} />
      <QueryState query={query}>{(d) => <DataTable<Rule> rowKey="id" size="middle" dataSource={d.rules.filter((r) => !plan || r.plan_id === plan)} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No rules' }} opens={map ? { run: (r) => { if (r.status !== 'retired') setEdit(r); } } : null} cards={['Plan', 'Status']} columns={[
        { title: 'Form', render: (_, r) => <><strong>{r.form_name ?? list.data?.forms.find((f) => f.form_key.replace(/-(EN|ES|ENES)$/, '') === r.form_key)?.title ?? r.form_key}</strong><div><small>{[kinds[r.kind] ?? r.kind, ages(r), r.referrer === 'ecm_provider' ? 'Referrer is an ECM provider' : r.referrer === 'other' ? 'Referrer is not an ECM provider' : null].filter(Boolean).join(' · ')}</small></div></> },
        { title: 'Plan', render: (_, r) => <>{r.plan}<div><small>{programs.get(r.program) ?? r.program}</small></div></> }, { title: 'Needed', render: (_, r) => NEED[r.requirement] },
        { title: 'When', render: (_, r) => [r.due_days !== null && `${r.due_days} days from ${d.dueFrom.find((x) => x.value === r.due_from)?.label ?? r.due_from}${r.every_renewal ? ', and with each reauthorization' : ''}`, r.notice_days !== null && `${r.notice_days} days before services end`].filter(Boolean).join('; ') || <span className="ss-empty">Not published</span> },
        { title: 'Source', render: (_, r) => <>{r.source}{r.note && <div><small>{r.note}</small></div>}</> },
        { title: 'Status', render: (_, r) => <><Status tone={STATE[r.status][1]}>{STATE[r.status][0]}</Status>{r.approved_by_name && <div><small>{r.approved_by_name}, {formatDate(r.approved_at)}</small></div>}</> },
        { title: '', key: 'do', align: 'right', render: (_, r) => (r.status === 'retired' || !approve ? null : <>{r.status === 'proposed' && <Button data-saves size="small" onClick={() => void step(r, 'approve', 'Rule approved')}>Approve</Button>}<Dropdown trigger={['click']} menu={{ items: [{ key: 'retire', danger: true, label: 'Retire', onClick: () => void modal.confirm({ title: 'Retire this rule?', content: 'Agencies no longer see this form as needed because of it.', okText: 'Retire rule', okButtonProps: { danger: true }, onOk: () => step(r, 'retire', 'Rule retired') }) }] }}><Button size="small" type="text" icon={<Icon name="more" label="More actions" />} /></Dropdown></>) },
      ]} />}</QueryState>
      {edit && list.data && <RuleDrawer of={edit === 'new' ? null : edit} list={list.data} dueFrom={query.data?.dueFrom ?? []} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void message.success('Rule saved'); void query.refetch(); }} />}
    </Page>
  );
}

function RuleDrawer({ of, list, dueFrom, onClose, onDone }: { of: Rule | null; list: FormList; dueFrom: Rules['dueFrom']; onClose: () => void; onDone: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (x: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await capi(`/api/console/plan-forms/rules${of ? `/${of.id}` : ''}`, { method: of ? 'PUT' : 'POST', json: { ...x, every_renewal: x.every_renewal === true, reconfirm: x.reconfirm === true } }); onDone(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const close = () => { if (!form.isFieldsTouched()) onClose(); else Modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); };
  return (
    <Drawer open size={560} title={of ? 'Edit rule' : 'Add rule'} onClose={close} extra={<><Button onClick={close}>Cancel</Button> <Button type="primary" loading={busy} onClick={() => form.submit()}>Save rule</Button></>}>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}{of?.status === 'approved' && <Alert type="warning" showIcon className="ss-gap-bottom" title="A changed rule needs a new approval" />}
      <Form form={form} layout="vertical" onFinish={(x) => void save(x as Record<string, unknown>)} initialValues={of ?? { program: 'ecm', requirement: 'required', reconfirm: true }}>
        <Form.Item name="plan_id" label="Health plan" rules={must('Health plan')}><Select showSearch={searchBox(list.plans.length)} options={list.plans} /></Form.Item>
        <div className="pc-two"><Form.Item name="program" label="Program" rules={must('Program')}><Select showSearch={searchBox(list.programs.length)} options={list.programs} /></Form.Item><Form.Item name="kind" label="Step" rules={must('Step')}><Select options={Object.entries(list.kinds).map(([value, label]) => ({ value, label }))} /></Form.Item></div>
        <Form.Item name="form_key" label="Form on file"><Select allowClear showSearch={searchBox(20)} options={[...new Map(list.forms.filter((f) => f.status !== 'retired').map((f) => [f.form_key.replace(/-(EN|ES|ENES)$/, ''), f])).entries()].map(([value, f]) => ({ value, label: `${f.title}, ${f.plan ?? 'State'}` }))} /></Form.Item>
        <Form.Item noStyle dependencies={['form_key']}>{({ getFieldValue }) => (getFieldValue('form_key') ? null : <Form.Item name="form_name" label="Form name, as printed" rules={must('Form name')}><Input maxLength={200} /></Form.Item>)}</Form.Item>
        <Form.Item name="requirement" label="Needed" rules={must('Needed')}><Choose options={Object.entries(NEED).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <div className="pc-two"><Form.Item name="age_min" label="Youngest age"><InputNumber min={0} max={120} className="ss-full" /></Form.Item><Form.Item name="age_max" label="Oldest age"><InputNumber min={0} max={120} className="ss-full" /></Form.Item></div>
        <Form.Item name="referrer" label="Referrer"><Select allowClear placeholder="Anybody" options={[{ value: 'ecm_provider', label: 'ECM provider' }, { value: 'other', label: 'Not an ECM provider' }]} /></Form.Item>
        <div className="pc-two"><Form.Item name="due_days" label="Due within (days)"><InputNumber min={1} max={730} className="ss-full" /></Form.Item><Form.Item name="due_from" label="Counted from"><Select allowClear options={dueFrom} /></Form.Item></div>
        <Form.Item name="every_renewal" valuePropName="checked"><Checkbox>Due again with each reauthorization</Checkbox></Form.Item>
        <Form.Item name="notice_days" label="Days before services end"><InputNumber min={0} max={120} /></Form.Item>
        <Form.Item name="source" label="Source" rules={must('Source')}><Input maxLength={300} placeholder="Provider manual, section 4.2" /></Form.Item>
        <Form.Item name="note" label="Comments"><Input.TextArea rows={2} maxLength={400} /></Form.Item>
        <Form.Item name="reconfirm" valuePropName="checked"><Checkbox>Ask the plan again when a contract starts</Checkbox></Form.Item>
      </Form>
    </Drawer>
  );
}
