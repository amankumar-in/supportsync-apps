// Admin setup for screening and assessment: what the agency decides for itself. Nothing here has a value until someone writes it. A risk formula counts flags and
// answers that are picked by name; what is stored is the flag, or form.question=answer, as the server reads it. Precedent: Epic's rule builder (pick the
// question and the answer, never its code).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Modal, Select, type FormInstance } from 'antd';
import { useState, type ReactNode } from 'react';
import { PartTabs } from '../../../platform/Views';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { FieldValue } from '../../../platform/FieldValue';
import { RecordForm } from '../../../platform/RecordForm';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Head, Notice, Page, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { cPatch, errorText, useClinical, useClinicalSettings, useRefreshClinical, type ClinicalSettings } from '../api';
import { WhichAssessment } from '../interview/WhichAssessment';
import { Loadable } from '../shared';
import '../../../styles/assessment.css';

interface Named { key: string; name: string }
interface SetupView {
  roles: Named[]; instruments: Named[];
  forms?: Array<Named & { questions: Array<{ key: string; label: string; options: Array<{ value: string; label: string }> }> }>;
  flags?: Array<{ flag: string; label: string; forms: string[] }>;
}
type Formula = NonNullable<ClinicalSettings['riskFormula']>;
const KINDS = [{ value: 'ed_visits', label: 'Emergency visits in 12 months' }, { value: 'admissions', label: 'Hospital stays in 12 months' }, { value: 'flag', label: 'Flag on a completed form' }, { value: 'answer', label: 'Answer on a completed form' }];
const TABS = [{ key: 'screening', label: 'Screening' }, { key: 'templates', label: 'Assessment templates' }, { key: 'rules', label: 'Documentation rules' }, { key: 'destinations', label: 'Destination contacts' }, { key: 'risk', label: 'Risk level' }];

const ADD: Record<string, [string, string]> = { templates: ['assessment_template', 'Add template'], rules: ['documentation_rule', 'Add rule'], destinations: ['destination_contact', 'Add contact'] };

export function ScreeningSetupPage() {
  const [params, setParams] = useSearchParams();
  const { can } = useMeta(); const tabs = can('release.own_assessment') ? [{ key: 'which', label: 'Comprehensive assessment' }, ...TABS] : TABS;
  const tab = tabs.some((t) => t.key === params.get('tab')) ? params.get('tab')! : tabs[0]!.key;
  const settings = useClinicalSettings();
  const setup = useClinical<SetupView>(['screening-setup'], '/screening-setup');
  const [screening] = Form.useForm<ClinicalSettings>(); const [risk] = Form.useForm<Formula>();
  const [adding, setAdding] = useState(false); const [saving, setSaving] = useState(false); const [dirty, setDirty] = useState(false); const typed = () => setDirty(true);
  const { message } = App.useApp(); const refresh = useRefreshClinical();
  const save = async (patch: Partial<ClinicalSettings>) => { setSaving(true); try { await cPatch('/settings', patch); setDirty(false); refresh(); void message.success('Settings saved'); } catch (e) { void message.error(errorText(e)); } finally { setSaving(false); } };
  const action: ReactNode = tab === 'which' ? null : tab === 'screening' || tab === 'risk'
    ? dirty && can('setup.customize') && <Button type="primary" loading={saving} disabled={!settings.data || !setup.data} onClick={() => (tab === 'risk' ? risk : screening).submit()}>{tab === 'risk' ? 'Save formula' : 'Save settings'}</Button>
    : can(`${ADD[tab]![0]}.create`) && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>{ADD[tab]![1]}</Button>;
  return (
    <Page cards parts>
      <Head title="Screening and assessment" actions={action || undefined} />
      <PartTabs activeKey={tab} onChange={(key) => { setAdding(false); setDirty(false); setParams({ tab: key }, { replace: true }); }} items={tabs} />
      {tab === 'which' ? <WhichAssessment /> : tab === 'templates' ? <Records object="assessment_template" adding={adding} onAdded={() => setAdding(false)} empty="No assessment templates" columns={[['program_id', 'Program'], ['form_id', 'Assessment form'], ['reassess_months', 'Reassessment (months)'], ['source_label', 'Schedule source']]} />
        : tab === 'rules' ? <DocumentationRules adding={adding} onAdded={() => setAdding(false)} />
        : tab === 'destinations' ? <Destinations adding={adding} onAdded={() => setAdding(false)} />
          : <Loadable query={settings}>{(s) => <Loadable query={setup}>{(d) => (tab === 'risk' ? <Risk form={risk} settings={s.settings} setup={d} onSave={save} onTyped={typed} /> : <Screening form={screening} settings={s.settings} setup={d} onSave={save} onTyped={typed} />)}</Loadable>}</Loadable>}
    </Page>
  );
}

function Screening({ form, settings, setup, onSave, onTyped }: { onTyped: () => void; form: FormInstance<ClinicalSettings>; settings: ClinicalSettings; setup: SetupView; onSave: (patch: Partial<ClinicalSettings>) => void }) {
  const { meta, can } = useMeta();
  const roles = setup.roles.map((r) => ({ value: r.key, label: r.name }));
  return (
    <Form form={form} layout="vertical" disabled={!can('setup.customize')} initialValues={settings} onValuesChange={onTyped} onFinish={(v: ClinicalSettings) => onSave({ crisisProtocol: v.crisisProtocol ?? '', crisisPhone: v.crisisPhone?.trim() || null, flagTaskRoles: Object.fromEntries(Object.entries(v.flagTaskRoles ?? {}).filter(([, role]) => role)), under21AssessmentReminderDays: v.under21AssessmentReminderDays ?? null, assessmentFormDeciderId: v.assessmentFormDeciderId || null })}>
      {!settings.crisisProtocol?.trim() && <Notice of={[{ tone: 'warn', title: 'No crisis protocol is recorded', why: 'When a member reports thoughts of self-harm, staff are shown only the 988 and 911 numbers. Write the steps your agency follows and who to call.' }]} />}
      <Section title="Crisis and age"><div className="pg-asks">
      <Form.Item name="crisisProtocol" label="Crisis protocol" extra="Shown when a screening stops for an emergency or a member reports thoughts of self-harm."><Input.TextArea maxLength={4000} autoSize={{ minRows: 4, maxRows: 14 }} /></Form.Item>
      <Form.Item name="crisisPhone" label="Crisis line of your agency" extra="Shown to a member beside 988 and 911 when a message or answer may mean danger. Only a number that is answered day and night."><Input className="rs-phone" maxLength={30} /></Form.Item>
      <Form.Item name="under21AssessmentReminderDays" label="Reminder for a member under 21 (days after the authorization decision)" extra="A reminder, not a deadline."><InputNumber min={1} max={365} precision={0} /></Form.Item>
      <Form.Item name="assessmentFormDeciderId" label="Who decides the form when a member turns 21"><Select allowClear showSearch={searchBox(meta.people.length)} placeholder="Supervisor" options={meta.people.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
      </div></Section>
      <Section title="Role for a flagged answer">
      <DataTable<Named> className="pg-rows" rowKey="key" size="small" opens={null} pagination={false} dataSource={setup.instruments} locale={{ emptyText: 'No screening tools' }}
        columns={[
          { title: 'Tool', key: 't', render: (_, i) => <strong>{i.name}</strong> },
          { title: 'Role', key: 'r', width: '16rem', render: (_, i) => <Form.Item noStyle name={['flagTaskRoles', i.key]}><Select className="ss-full" allowClear placeholder="Per form instructions" aria-label={`Role for ${i.name}`} showSearch={searchBox(roles.length)} options={roles} /></Form.Item> },
        ]} />
      </Section>
    </Form>
  );
}

/** What a flag or answer input counts, picked by name. The value is the flag, or `form.question=answer`. */
function Match({ kind, value, onChange, setup }: { kind: 'flag' | 'answer'; value?: string | null; onChange?: (value: string | undefined) => void; setup: SetupView }) {
  const parts = /^([a-z0-9_]+)\.([a-z0-9_]+)=(.*)$/.exec(value ?? '');
  const [formKey, setFormKey] = useState(parts?.[1]); const [question, setQuestion] = useState(parts?.[2]);
  const flags = setup.flags ?? []; const forms = setup.forms ?? [];
  // What was saved before stays readable, also when its form is no longer published.
  const kept = (list: Array<{ value: string; label: string }>, held: string | undefined) => (held && !list.some((o) => o.value === held) ? [...list, { value: held, label: `${held} (not in a published form)` }] : list);
  if (kind === 'flag') {
    const options = kept(flags.map((f) => ({ value: f.flag, label: `${f.label} (${f.forms.join(', ')})` })), value ?? undefined);
    return <Select showSearch={searchBox(options.length)} placeholder="Select flag" aria-label="Flag" popupMatchSelectWidth={false} value={value || undefined} onChange={onChange} options={options} />;
  }
  const form = forms.find((f) => f.key === formKey); const q = form?.questions.find((x) => x.key === question); const answer = parts && parts[2] === question ? parts[3] : undefined;
  return (
    <div className="rs-match">
      <Select showSearch={searchBox(forms.length)} placeholder="Select form" aria-label="Form" popupMatchSelectWidth={false} value={formKey} onChange={(v) => { setFormKey(v); setQuestion(undefined); onChange?.(undefined); }} options={kept(forms.map((f) => ({ value: f.key, label: f.name })), formKey)} />
      <Select showSearch={searchBox(form?.questions.length ?? 0)} placeholder="Select question" aria-label="Question" popupMatchSelectWidth={false} disabled={!formKey} value={question} onChange={(v) => { setQuestion(v); onChange?.(undefined); }} options={kept((form?.questions ?? []).map((x) => ({ value: x.key, label: x.label })), question)} />
      <Select placeholder="Select answer" aria-label="Answer" popupMatchSelectWidth={false} disabled={!question} value={answer} onChange={(v) => onChange?.(`${formKey}.${question}=${v}`)} options={kept(q?.options ?? [], answer)} />
    </div>
  );
}

function Risk({ form, settings, setup, onSave, onTyped }: { onTyped: () => void; form: FormInstance<Formula>; settings: ClinicalSettings; setup: SetupView; onSave: (patch: Partial<ClinicalSettings>) => void }) {
  const { can } = useMeta(); const may = can('setup.customize');
  return (
    <Form form={form} layout="vertical" disabled={!may} onValuesChange={onTyped} initialValues={settings.riskFormula ?? { inputs: [], levels: [] }} onFinish={(v: Formula) => onSave({ riskFormula: v.inputs?.length && v.levels?.length ? v : null })}>
      {!settings.riskFormula && <p className="rs-quiet">Not confirmed: no formula is set up, so no risk level is computed.</p>}
      <Section title="Inputs">
      <Form.List name="inputs">{(fields, { add, remove }) => <>
        {fields.map((f) => (
          <div key={f.key} className="rs-row is-input">
            <Form.Item name={[f.name, 'label']} label="Input" rules={[{ required: true, message: 'Input is required.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item name={[f.name, 'kind']} label="Source" rules={[{ required: true, message: 'Source is required.' }]}><Select options={KINDS} onChange={() => form.setFieldValue(['inputs', f.name, 'match'], undefined)} /></Form.Item>
            <Form.Item noStyle shouldUpdate={(a: Formula, b: Formula) => a.inputs?.[f.name]?.kind !== b.inputs?.[f.name]?.kind}>{() => {
              const kind = form.getFieldValue(['inputs', f.name, 'kind']) as string | undefined;
              return kind === 'flag' || kind === 'answer'
                ? <Form.Item key={kind} className="rs-counts" name={[f.name, 'match']} label={kind === 'flag' ? 'Flag' : 'Form, question, and answer'} rules={[{ required: true, message: `${kind === 'flag' ? 'Flag' : 'Answer'} is required.` }]}><Match kind={kind} setup={setup} /></Form.Item>
                : <span className="rs-counts" />;
            }}</Form.Item>
            <Form.Item name={[f.name, 'points']} label="Points" rules={[{ required: true, message: 'Points is required.' }]}><InputNumber min={-100} max={100} precision={0} /></Form.Item>
            {may && <Button type="text" aria-label="Remove input" icon={<Icon name="close" />} onClick={() => remove(f.name)} />}
          </div>
        ))}
        {may && <Button icon={<Icon name="plus" />} onClick={() => add({ points: 1 })}>Add input</Button>}
      </>}</Form.List>
      </Section>
      <Section title="Levels">
      <Form.List name="levels">{(fields, { add, remove }) => <>
        {fields.map((f) => (
          <div key={f.key} className="rs-row is-level">
            <Form.Item name={[f.name, 'label']} label="Level" rules={[{ required: true, message: 'Level is required.' }]}><Input maxLength={60} /></Form.Item>
            <Form.Item name={[f.name, 'min']} label="From points" rules={[{ required: true, message: 'From points is required.' }]}><InputNumber precision={0} /></Form.Item>
            {may && <Button type="text" aria-label="Remove level" icon={<Icon name="close" />} onClick={() => remove(f.name)} />}
          </div>
        ))}
        {may && <Button icon={<Icon name="plus" />} onClick={() => add()}>Add level</Button>}
      </>}</Form.List></Section>
    </Form>
  );
}

function Records({ object, adding, onAdded, empty, columns, extra, state = 'Verification' }: { state?: string; object: string; adding: boolean; onAdded: () => void; empty: string; columns: Array<[string, string]>; extra?: (row: RecordRow) => ReactNode }) {
  const { can, field } = useMeta();
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const q = useQuery({ queryKey: ['records', object, 'setup'], queryFn: () => listRecords(object, { pageSize: 100 }) });
  // A value reads as it does on its record: the list's label, the name of what it points to, a phone number.
  const shown = (r: RecordRow, key: string) => { const known = field(object, key); return r[key] === null || r[key] === undefined || r[key] === '' ? '' : known ? <FieldValue field={known} record={r} compact /> : String(r[key]); };
  const close = () => { setEditing(null); onAdded(); };
  return (
    <>
      <DataTable className="pg-rows" opens={can(`${object}.edit`) ? { run: (r: RecordRow) => setEditing(r) } : null} rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: empty }}
        columns={[...columns.map(([key, title], i) => ({ title, key, render: (_: unknown, r: RecordRow) => (i === 0 ? <strong>{shown(r, key)}</strong> : shown(r, key)) })), ...(extra ? [{ title: state, key: 'verify', render: (_: unknown, r: RecordRow) => extra(r) }] : [])]} />
      {(editing || adding) && <RecordForm object={object} open record={editing ?? undefined} onClose={close} onSaved={() => { close(); void q.refetch(); }} />}
    </>
  );
}

/** What a health plan or program asks for, by when and signed by whom. Nothing is due by a rule before somebody read its source and confirmed it. */
function DocumentationRules({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const invalidate = useInvalidateRecords(); const [confirming, setConfirming] = useState<RecordRow | null>(null); const [source, setSource] = useState('');
  const confirm = async () => { try { await act('confirm_documentation_rule', { rule_id: confirming!.id, source }); invalidate('documentation_rule'); setConfirming(null); void message.success('Rule confirmed'); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <Records object="documentation_rule" state="Status" adding={adding} onAdded={onAdded} empty="No documentation rules" columns={[['name', 'Rule'], ['what', 'Document'], ['payer_id', 'Health plan'], ['program_id', 'Program'], ['first_days', 'First due (days)'], ['every_days', 'Every (days)'], ['source_label', 'Source']]}
        extra={(r) => (r.confirmed_on ? <Status tone="good">Confirmed {formatDate(String(r.confirmed_on))}</Status> : can('setup.customize') ? <Button data-saves size="small" onClick={() => { setSource(String(r.source_label ?? '')); setConfirming(r); }}>Confirm</Button> : <Status tone="warn">Not confirmed</Status>)} />
      <Modal open={Boolean(confirming)} title={`Confirm ${String(confirming?.name ?? '')}`} okText="Confirm rule" okButtonProps={{ disabled: source.trim().length < 3 }} onCancel={() => setConfirming(null)} onOk={() => void confirm()} destroyOnHidden>
        <p>Documents become due by this rule for every open case it covers.</p>
        <label htmlFor="rs-rule-source">Source</label>
        <Input id="rs-rule-source" maxLength={250} value={source} onChange={(e) => setSource(e.target.value)} />
      </Modal>
    </>
  );
}

function Destinations({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const invalidate = useInvalidateRecords();
  const [verifying, setVerifying] = useState<string | null>(null);
  const [source, setSource] = useState('');
  const verify = async () => { try { await act('mark_destination_contact_verified', { contact_id: verifying, source }); invalidate('destination_contact'); setVerifying(null); void message.success('Contact verified'); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <Records object="destination_contact" adding={adding} onAdded={onAdded} empty="No destination contacts" columns={[['name', 'Plan name'], ['kind', 'Delivery system'], ['phone', 'Phone'], ['fax', 'Fax']]}
        extra={(r) => (r.verified_on ? <Status tone="good">Verified {formatDate(String(r.verified_on))}</Status> : can('destination_contact.edit') ? <Button size="small" onClick={() => { setSource(''); setVerifying(r.id); }}>Verify</Button> : <Status tone="warn">Not verified</Status>)} />
      <Modal open={Boolean(verifying)} title="Verify contact" okText="Verify contact" okButtonProps={{ disabled: source.trim().length < 3 }} onCancel={() => setVerifying(null)} onOk={() => void verify()} destroyOnHidden>
        <label htmlFor="rs-source">Verification source</label>
        <Input id="rs-source" value={source} onChange={(e) => setSource(e.target.value)} maxLength={250} />
      </Modal>
    </>
  );
}
