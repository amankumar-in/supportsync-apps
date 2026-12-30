// Admin › Consent forms: every form a member can be asked to sign with the approval of its wording, and which consents are asked of whom.
// Precedents: Epic's consent form library with its requirements by department, and Phrase's list of texts by language status.
import type { ColumnsType } from 'antd/es/table';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { findRecords } from '../../lib/lookup';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { PartTabs } from '../../platform/Views';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, Notice, Page, Section, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { cPatch, errorText, useClinicalSettings, useRefreshClinical, type ClinicalSettings } from '../clinical/api';
import { LoadError } from '../clinical/shared';
import { STATUS_TAG, useForms, type FormLanguage, type FormRow } from './data';
import { FormEditor } from './FormEditor';

function WordingTag({ form, language }: { form: FormRow; language: FormLanguage }) {
  const w = form.wording[language];
  if (form.state && language === 'english') return w.status === 'approved' ? <Status tone="info">State wording</Status> : <Status tone="warn">New edition</Status>;
  if (w.status !== 'missing' && w.blanks.length) return <Status tone="warn">{w.blanks.length === 1 ? '1 blank to fill' : `${w.blanks.length} blanks to fill`}</Status>;
  return <Status tone={STATUS_TAG[w.status].tone}>{STATUS_TAG[w.status].label}</Status>;
}

export function FormsPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const forms = useForms();
  const [params, setParams] = useSearchParams(); const edit = can('setup.customize'); const rules = edit && params.get('tab') === 'rules';
  const [creating, setCreating] = useState(false); const [busy, setBusy] = useState(false);
  const addStarters = async () => {
    setBusy(true);
    try { const { added } = await act<{ added: string[] }>('add_starter_consent_forms', {}); void message.success(added.length === 1 ? '1 form added' : `${added.length} forms added`); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Page cards parts className="is-setup">
      <Head title="Consent forms" save={edit && rules && <Button type="primary" htmlType="submit" form="cn-rules">Save</Button>} actions={!edit || rules ? undefined : <>
        {Boolean(forms.data?.starters.length) && <Button loading={busy} onClick={() => void addStarters()}>Add starter forms</Button>}
        <Button type="primary" icon={<Icon name="plus" />} onClick={() => setCreating(true)}>New consent form</Button>
      </>} />
      {edit && <PartTabs activeKey={rules ? 'rules' : 'forms'} onChange={(tab) => setParams({ tab }, { replace: true })} items={[{ key: 'forms', label: 'Forms' }, { key: 'rules', label: 'Who is asked for what' }]} />}
      {rules ? <Rules /> : <Forms query={forms} />}
      <FormEditor open={creating} view={null} onClose={() => setCreating(false)} onSaved={(key) => { setCreating(false); void navigate(`/admin/consent-forms/${key}`); }} />
    </Page>
  );
}

function Forms({ query }: { query: ReturnType<typeof useForms> }) {
  const phone = useSize() === 'phone'; const { option } = useMeta(); const said = (f: FormRow) => { const type = typeOf(f); return type === f.name || (f.number && type.includes(f.number)) ? null : type; }; const typeOf = (f: FormRow) => option('consent_type', f.consent_type)?.label ?? (f.key === 'ascmi_revocation' ? 'Revocation' : f.consent_type);
  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <DataTable<FormRow> opens={{ to: (f) => `/admin/consent-forms/${f.key}` }} rowKey="key" loading={query.isLoading} dataSource={query.data?.forms ?? []} pagination={false} scroll={{ x: 'max-content' }} cards={['English', 'Spanish']} locale={{ emptyText: 'No consent forms' }}
      columns={([
        { title: 'Form', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, f) => <><strong>{f.name}</strong>{(f.number || said(f)) && <Typography.Text type="secondary" className="cn-sub">{[said(f), f.number && `${f.number}, ${f.edition}`].filter(Boolean).join(' · ')}</Typography.Text>}</> },
        { title: 'English', key: 'english', render: (_, f) => <WordingTag form={f} language="english" /> },
        { title: 'Spanish', key: 'spanish', render: (_, f) => <WordingTag form={f} language="spanish" /> },
        { title: 'Consent ends after', key: 'months', render: (_, f) => (f.key === 'ascmi_revocation' ? '' : f.consent_type === 'release_of_information' ? 'Set on each release' : f.valid_months ? (f.valid_months === 12 ? '1 year' : `${f.valid_months} months`) : 'No end date') },
        { title: 'Status', key: 'active', render: (_, f) => (!f.active ? 'Not in use' : !f.ready ? 'Not ready' : f.wording.english.status === 'approved' ? 'In use' : 'For test members only') },
      ] as ColumnsType<FormRow>).filter((c) => !phone || ['Form', 'English', 'Spanish'].includes(String(c.title)))} />
  );
}

interface RuleLine { on: 'program' | 'payer' | 'county'; id?: string; types?: string[] }
interface Values { consentChecklist: string[]; rules?: RuleLine[]; consentReminderDays: number; housingConsentRequired: boolean; housing?: ClinicalSettings['housingCounties'] }
const ON = [{ value: 'program', label: 'Program' }, { value: 'payer', label: 'Health plan' }, { value: 'county', label: 'County' }] as const;
const YES_NO = [{ value: true as unknown as string, label: 'Needs permission' }, { value: false as unknown as string, label: 'No permission needed' }];

/** Which consents every member is asked for, what a program, plan or county adds, and the county rules for housing information. */
function Rules() {
  const q = useClinicalSettings();
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  return q.data ? <RulesForm settings={q.data.settings} /> : <Skeleton active />;
}
function RulesForm({ settings: s }: { settings: ClinicalSettings }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const refresh = useRefreshClinical(); const [form] = Form.useForm<Values>(); const lines = Form.useWatch('rules', form); const [problem, setProblem] = useState<string | null>(null);
  const programs = useQuery({ queryKey: ['lookup', 'program', ''], queryFn: () => findRecords('program', {}) }).data?.options ?? [];
  const payers = useQuery({ queryKey: ['lookup', 'payer', 'all'], queryFn: () => findRecords('payer', { limit: 100 }) }).data?.options ?? [];
  const counties = (picklist('county_ca')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const types = (picklist('consent_type')?.options ?? []).filter((o) => o.active !== false && !o.value.startsWith('ascmi') && !['release_of_information', 'part2_own'].includes(o.value)).map((o) => ({ value: o.value, label: o.label }));
  const choices = (on?: string) => (on === 'county' ? counties : (on === 'payer' ? payers : programs).map((x) => ({ value: x.id, label: x.name })));
  const save = async (v: Values) => {
    setProblem(null);
    try {
      await cPatch('/settings', { consentChecklist: v.consentChecklist ?? [], consentReminderDays: v.consentReminderDays, housingConsentRequired: v.housingConsentRequired, housingCounties: v.housing ?? [],
        consentRules: (v.rules ?? []).map((r) => ({ types: r.types ?? [], program_id: r.on === 'program' ? r.id : null, payer_id: r.on === 'payer' ? r.id : null, county: r.on === 'county' ? r.id : null })) });
      refresh(); void message.success('Saved');
    } catch (e) { setProblem(errorText(e)); }
  };
  const initial: Values = { consentChecklist: s.consentChecklist, consentReminderDays: s.consentReminderDays, housingConsentRequired: s.housingConsentRequired, housing: s.housingCounties, rules: s.consentRules.map((r) => ({ types: r.types, on: r.program_id ? 'program' : r.payer_id ? 'payer' : 'county', id: r.program_id ?? r.payer_id ?? r.county ?? undefined })) };
  return (
    <Form<Values> id="cn-rules" form={form} layout="vertical" initialValues={initial} onFinish={(v) => void save(v)} scrollToFirstError>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Section title="Every member">
        <div className="pg-asks">
          <Form.Item name="consentChecklist" label="Consents and notices" extra="The state’s sharing form (ASCMI) is always offered."><Select mode="multiple" showSearch={searchBox(types.length)} options={types} /></Form.Item>
          <Form.Item name="consentReminderDays" label="Remind staff before a consent ends" rules={[{ required: true, message: 'Number of days is required.' }]}><InputNumber min={1} max={180} suffix="days" /></Form.Item>
        </div>
      </Section>
      <Section title="By program, health plan or county">
        <p className="l-quiet">Members of one program, plan or county can be asked for more than every member.</p>
        <Form.List name="rules">{(fields, { add, remove }) => (
          <div className="cn-rules l-grid l-g8">
            {fields.map((f) => (
              <div key={f.key}>
                <Form.Item name={[f.name, 'on']} label="Members of a"><Choose options={[...ON]} onChange={() => form.setFieldValue(['rules', f.name, 'id'], undefined)} /></Form.Item>
                <Form.Item name={[f.name, 'id']} label={ON.find((o) => o.value === lines?.[f.name]?.on)?.label ?? 'Program'} rules={[{ required: true, message: 'Choose one.' }]}><Select showSearch={searchBox(choices(lines?.[f.name]?.on).length)} options={choices(lines?.[f.name]?.on)} /></Form.Item>
                <Form.Item name={[f.name, 'types']} label="Are also asked for" rules={[{ required: true, message: 'Choose at least one consent.' }]}><Select mode="multiple" showSearch={searchBox(types.length)} options={types} /></Form.Item>
                <Button type="text" icon={<Icon name="close" />} aria-label="Remove this line" onClick={() => remove(f.name)} />
              </div>
            ))}
            <div><Button icon={<Icon name="plus" />} onClick={() => add({ on: 'program' })}>Add line</Button></div>
          </div>
        )}</Form.List>
      </Section>
      <Section title="Housing information">
        <p>Does the member have to permit sharing it? The answer is in the privacy notice of the county’s Continuum of Care.</p>
        <div className="pg-asks"><Form.Item name="housingConsentRequired" label="Counties not listed below"><Choose options={YES_NO} /></Form.Item></div>
        <Form.List name="housing">{(fields, { add, remove }) => (
          <div className="cn-rules l-grid l-g8">
            {fields.map((f) => (
              <div key={f.key}>
                <Form.Item name={[f.name, 'county']} label="County" rules={[{ required: true, message: 'County is required.' }]}><Select showSearch={searchBox(counties.length)} options={counties} /></Form.Item>
                <Form.Item name={[f.name, 'required']} label="Rule"><Choose options={YES_NO} /></Form.Item>
                <Form.Item name={[f.name, 'source']} label="Where you read it" rules={[{ required: true, whitespace: true, message: 'Source is required.' }]}><Input maxLength={300} placeholder="Notice and its date" /></Form.Item>
                <Button type="text" icon={<Icon name="close" />} aria-label="Remove this county" onClick={() => remove(f.name)} />
              </div>
            ))}
            <div><Button icon={<Icon name="plus" />} onClick={() => add({ required: true })}>Add county</Button></div>
          </div>
        )}</Form.List>
      </Section>
    </Form>
  );
}
