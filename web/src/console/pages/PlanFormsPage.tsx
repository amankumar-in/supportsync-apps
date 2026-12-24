// Console › Plan forms: every health plan's and state form with its edition, whether its boxes are mapped, and when somebody last looked for a newer one. Precedent: DocuSign's template list,
// with REDCap's draft and production states.
import { Alert, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Tabs, Upload } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Page, Status, type Tone } from '../../ui/Page';
import { capi, errorText, useConsole, useOperator } from '../api';
import { PageHead, QueryState } from '../bits';
import { PlanFormRules } from './PlanFormRules';

export interface FormRow {
  id: string; set_key: string; form_key: string; for_referrer: 'contracted' | 'other' | null; for_counties: string[] | null; for_service: string | null; for_product: string | null; plan_id: string | null; plan: string | null; program: string; program_name: string; kind: string; title: string; number: string | null; edition: string | null; language: string; url: string | null; landing_page: string | null; channel: string | null; needs_auth: boolean; age_min: number | null; age_max: number | null; signed: boolean; requirement: string | null; requirement_source: string | null; flatten: boolean; provenance: string | null;
  sha256: string; pages: number; box_count: number; status: 'staged' | 'active' | 'retired' | 'rejected'; built_in: boolean; watch: 'automatic' | 'person'; visit_days: number; retrieved_on: string | null; visited_on: string | null; visited_by_name: string | null; added_at: string; added_by_name: string | null; active_at: string | null; active_by_name: string | null; retired_at: string | null; retired_reason: string | null;
  map: { version: number; status: string; decided: number } | null; last_check: { kind: string; at: string; summary: string } | null; visit_due: string | null; visit_late: boolean;
}
export interface FormList { forms: FormRow[]; kinds: Record<string, string>; plans: Array<{ value: string; label: string }>; programs: Array<{ value: string; label: string }>; counties: Array<{ value: string; label: string }>; products: Array<{ value: string; label: string }>; services: Array<{ value: string; label: string; program: string }> }
export const REFERRER = { contracted: 'Under contract with the plan', other: 'No contract with the plan' };
export function stateOf(f: Pick<FormRow, 'status' | 'map' | 'box_count' | 'visit_late'>): { label: string; tone: Tone } {
  if (f.status === 'retired') return { label: 'Retired', tone: 'none' }; if (f.status === 'active') return f.map && f.map.status !== 'active' ? { label: 'In use, new map in work', tone: 'info' } : { label: 'In use', tone: 'good' };
  if (!f.map) return { label: 'No boxes, by hand only', tone: 'none' }; return f.map.status === 'review' ? { label: 'Waiting for approval', tone: 'info' } : { label: `${f.map.decided} of ${f.box_count} boxes decided`, tone: 'warn' };
}
const TABS = [['active', 'In use'], ['work', 'In work'], ['check', 'Check due'], ['retired', 'Retired']] as const;

export function PlanFormsPage() {
  const query = useConsole<FormList>(['plan-forms'], '/api/console/plan-forms'); const may = useOperator().data?.keys.includes('forms.map') ?? false; const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'active'; const plan = params.get('plan'); const [adding, setAdding] = useState(false);
  const put = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  if (tab === 'rules') return <PlanFormRules onTab={(k) => put('tab', k)} />;
  return (
    <Page>
      <PageHead title="Plan forms" actions={may ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add form</Button> : undefined} />
      <QueryState query={query}>{(d) => {
        const all = d.forms.filter((f) => !plan || (plan === 'state' ? !f.plan_id : f.plan_id === plan)); const lists: Record<string, FormRow[]> = { active: all.filter((f) => f.status === 'active'), work: all.filter((f) => f.status === 'staged' || (f.status === 'active' && f.map && f.map.status !== 'active')), check: all.filter((f) => f.visit_late || (f.status === 'active' && f.last_check?.kind === 'person_needed')), retired: all.filter((f) => f.status === 'retired') };
        return <>
          <Tabs activeKey={tab} onChange={(k) => put('tab', k)} items={[...TABS.map(([key, label]) => ({ key: key as string, label: `${label} (${lists[key]!.length})` })), { key: 'rules', label: 'Selection rules' }]} tabBarExtraContent={<Select aria-label="Health plan" allowClear placeholder="All plans" className="pc-filter" value={plan ?? undefined} onChange={(v) => put('plan', v ?? null)} showSearch={searchBox(d.plans.length)} options={[{ value: 'state', label: 'State of California' }, ...d.plans]} />} />
          <DataTable<FormRow> rowKey="id" size="middle" dataSource={lists[tab] ?? []} opens={{ to: (f) => `/console/plan-forms/${f.id}` }} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No forms' }} cards={['Plan', 'Status']} columns={[
            { title: 'Form', render: (_, f) => <><strong>{f.title}</strong><div><small>{[d.kinds[f.kind] ?? f.kind, f.language.replace('; ', ' and '), f.number].filter(Boolean).join(' · ')}</small></div></> }, { title: 'Plan', render: (_, f) => f.plan ?? 'State' }, { title: 'Program', dataIndex: 'program_name' }, { title: 'Status', render: (_, f) => { const s = stateOf(f); return <Status tone={s.tone}>{s.label}</Status>; } },
            { title: tab === 'retired' ? 'Retired' : 'Last checked', render: (_, f) => (tab === 'retired' ? <>{formatDate(f.retired_at)}<div><small>{f.retired_reason}</small></div></> : <>{formatDate(f.visited_on ?? f.retrieved_on)}{f.last_check?.kind === 'person_needed' && <div><small>{f.last_check.summary}</small></div>}</>) }, ...(tab === 'retired' ? [] : [{ title: 'Next check', render: (_: unknown, f: FormRow) => (f.visit_due ? (f.visit_late ? <Status tone="bad">Due {formatDate(f.visit_due)}</Status> : formatDate(f.visit_due)) : null) }]),
          ]} />
          {adding && <FormDrawer list={d} onClose={() => setAdding(false)} onDone={(id) => navigate(`/console/plan-forms/${id}`)} />}
        </>;
      }}</QueryState>
    </Page>
  );
}

/** Adds a form or its next edition, or changes the details of one. */
export function FormDrawer({ list, of, edition, onClose, onDone }: { list: Pick<FormList, 'kinds' | 'plans' | 'programs' | 'counties' | 'products' | 'services'>; of?: FormRow; edition?: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const [form] = Form.useForm(); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const changing = Boolean(of) && !edition;
  const save = async (x: Record<string, unknown>) => {
    if (!changing && !file) { setProblem('PDF is required.'); return; } setBusy(true); setProblem(null); const meta = { ...x, plan_id: of ? of.plan_id : x.plan_id === 'state' ? null : x.plan_id, needs_auth: x.needs_auth === true, signed: x.signed === true, flatten: x.flatten === true, ...(edition && of ? { replaces: of.id } : {}) };
    try { if (changing) { await capi(`/api/console/plan-forms/${of!.id}`, { method: 'PATCH', json: meta }); onDone(of!.id); } else { const body = new FormData(); body.set('meta', JSON.stringify(meta)); body.set('file', file!); onDone((await capi<{ id: string }>('/api/console/plan-forms', { method: 'POST', body })).id); } } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const need = (label: string) => [{ required: true, message: `${label} is required.` }]; const program = Form.useWatch('program', form) as string | undefined; const services = list.services.filter((s) => s.program === (program ?? of?.program ?? 'ecm'));
  return (
    <Drawer open size={640} title={changing ? 'Edit details' : edition ? `Add new edition of ${of!.title}` : 'Add form'} onClose={onClose} extra={<><Button onClick={onClose}>Cancel</Button> <Button type="primary" loading={busy} onClick={() => form.submit()}>{changing ? 'Save details' : 'Add form'}</Button></>}>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <Form form={form} layout="vertical" onFinish={(x) => void save(x as Record<string, unknown>)} initialValues={of ? { ...of, plan_id: of.plan_id ?? 'state', ...(edition ? { number: null, edition: null, provenance: null } : {}) } : { language: 'English', watch: 'person', visit_days: 90, program: 'ecm' }}>
        {!changing && <Form.Item label="PDF, exactly as published" required><Upload accept="application/pdf" maxCount={1} showUploadList={false} beforeUpload={(f) => { setFile(f); if (!form.getFieldValue('title')) form.setFieldValue('title', f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')); return false; }}><Button icon={<Icon name="upload" />}>{file?.name ?? 'Select PDF'}</Button></Upload></Form.Item>}
        <Form.Item name="plan_id" label="Published by" rules={need('Publisher')}><Select disabled={Boolean(of)} showSearch={searchBox(24)} options={[{ value: 'state', label: 'State of California' }, ...list.plans]} /></Form.Item>
        <Form.Item name="title" label="Form name, as printed" rules={need('Form name')}><Input maxLength={200} /></Form.Item>
        <div className="pc-two"><Form.Item name="kind" label="Type" rules={need('Type')}><Select options={Object.entries(list.kinds).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="program" label="Program" rules={need('Program')}><Select showSearch={searchBox(list.programs.length)} options={list.programs} /></Form.Item><Form.Item name="number" label="Printed number"><Input maxLength={80} /></Form.Item><Form.Item name="edition" label="Printed edition"><Input maxLength={80} /></Form.Item><Form.Item name="language" label="Language" rules={need('Language')}><Input maxLength={60} /></Form.Item></div>
        <Form.Item name="url" label="Address of the file"><Input maxLength={500} placeholder="https://" /></Form.Item><Form.Item name="landing_page" label="Page that links it"><Input maxLength={500} placeholder="https://" /></Form.Item><Form.Item name="provenance" label="Where it came from, if there is no address"><Input maxLength={400} /></Form.Item>
        <Form.Item name="channel" label="How the plan wants it sent, as published"><Input.TextArea rows={2} maxLength={400} /></Form.Item>
        <Form.Item name="requirement" label="Does the plan ask for it?"><Choose options={[{ value: 'required', label: 'Always' }, { value: 'conditional', label: 'When it applies' }, { value: 'optional', label: 'Optional' }]} /></Form.Item><Form.Item name="requirement_source" label="Where that is written"><Input maxLength={300} /></Form.Item>
        <div className="pc-two"><Form.Item name="age_min" label="Youngest age"><InputNumber min={0} max={120} className="ss-full" /></Form.Item><Form.Item name="age_max" label="Oldest age"><InputNumber min={0} max={200} className="ss-full" /></Form.Item>
          <Form.Item name="for_referrer" label="Referrer"><Select allowClear placeholder="Any" options={Object.entries(REFERRER).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="for_product" label="Product line"><Select allowClear placeholder="Any" showSearch={searchBox(list.products.length)} options={list.products} /></Form.Item></div>
        <Form.Item name="for_counties" label="Counties"><Select mode="multiple" allowClear placeholder="Any" optionFilterProp="label" options={list.counties} /></Form.Item>
        {services.length > 1 && <Form.Item name="for_service" label="Service"><Select allowClear placeholder="Any" showSearch={searchBox(services.length)} options={services} /></Form.Item>}
        <Form.Item name="needs_auth" valuePropName="checked"><Checkbox>Needs an approved authorization first</Checkbox></Form.Item><Form.Item name="signed" valuePropName="checked"><Checkbox>Signed by hand, even without a signature box</Checkbox></Form.Item><Form.Item name="flatten" valuePropName="checked"><Checkbox>The plan wants copies without fillable boxes</Checkbox></Form.Item>
        <Form.Item name="watch" label="Looking for new editions" required><Choose options={[{ value: 'person', label: 'A person looks' }, { value: 'automatic', label: 'Check by address' }]} /></Form.Item><Form.Item name="visit_days" label="Every (days)"><InputNumber min={30} max={366} /></Form.Item>
      </Form>
    </Drawer>
  );
}
