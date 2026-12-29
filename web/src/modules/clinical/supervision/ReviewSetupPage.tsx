// Admin, Review and trainees: who reviews what and what they check, the Trainee role, and the clinical settings somebody has to confirm.
// Precedents: approval processes in Salesforce Setup, and the policy attestation list of a compliance product.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton, Switch } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../../platform/Views';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { findRecords } from '../../../lib/lookup';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { UserInput } from '../../../platform/FieldInput';
import { Rows } from '../../../ui/Cards';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Head, Notice, Page, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { cPatch, errorText, useClinicalSettings, useRefreshClinical } from '../api';
import { LoadError } from '../shared';
import '../../../styles/setup.css';
import '../../../styles/supervision.css';

interface Line { type: string; program_id?: string | null; who: 'person' | 'role'; user_id?: string | null; role_id?: string | null }
interface Values { reviewers: Array<Omit<Line, 'who'>>; reviewChecklists: Record<string, string[]>; traineesOn: boolean | null; traineeDisclosure: string }
interface Setting { key: string; label: string; value: string; source: string; state: 'confirmed' | 'product' | 'open'; confirmed: { by: string; on: string } | null; who_id: string | null; who: string | null }
const TABS = [{ key: 'review', label: 'Review' }, { key: 'trainees', label: 'Trainees' }, { key: 'settings', label: 'Clinical settings' }];

export function ReviewSetupPage() {
  const [params, setParams] = useSearchParams(); const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab')! : 'review'; const q = useClinicalSettings(); const { can } = useMeta(); const [naming, setNaming] = useState(false); const [dirty, setDirty] = useState(false);
  const view = q.data as unknown as { settings: Values; trainees_on: boolean } | undefined; const admin = can('setup.customize');
  const tabs = admin ? TABS : TABS.slice(2);
  return (
    <Page cards parts>
      <Head title="Review and trainees" actions={!admin ? undefined : tab === 'settings' ? <Button type="primary" onClick={() => setNaming(true)}>Name who confirms</Button> : dirty && <Button type="primary" htmlType="submit" form={`rv-${tab}`}>Save</Button>} />
      <PartTabs activeKey={admin ? tab : 'settings'} onChange={(key) => { setDirty(false); setParams({ tab: key }, { replace: true }); }} items={tabs} />
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : !view ? <Skeleton active /> : !admin || tab === 'settings' ? <Settings naming={naming} onNamed={() => setNaming(false)} /> : tab === 'review' ? <Review values={view.settings} onDirty={setDirty} /> : <Trainees values={view.settings} on={view.trainees_on} onDirty={setDirty} />}
    </Page>
  );
}
function useSave(onDirty: (on: boolean) => void) { const { message } = App.useApp(); const refresh = useRefreshClinical(); const [problem, setProblem] = useState<string | null>(null); return { problem, save: async (body: Record<string, unknown>) => { setProblem(null); try { await cPatch('/settings', body); onDirty(false); refresh(); void message.success('Saved'); } catch (e) { setProblem(errorText(e)); } } }; }

function Review({ values, onDirty }: { values: Values; onDirty: (on: boolean) => void }) {
  const { picklist } = useMeta(); const { problem, save } = useSave(onDirty); const [form] = Form.useForm();
  const programs = useQuery({ queryKey: ['lookup', 'program', ''], queryFn: () => findRecords('program', {}) }).data?.options ?? [];
  const roles = (useQuery({ queryKey: ['setup-roles'], queryFn: () => api<{ roles: Array<{ id: string; key: string; name: string; permissions?: string[] }> }>('/api/setup/roles') }).data?.roles ?? []).filter((r) => r.permissions?.includes('notes.cosign'));
  const types = (picklist('review_item_type')?.options ?? []).filter((o) => o.active !== false); const options = types.map((o) => ({ value: o.value, label: o.label })); const lines = Form.useWatch('reviewers', form) as Line[] | undefined;
  const [added, setAdded] = useState<string[]>([]); const [fresh, setFresh] = useState<string | null>(null); const written = types.filter((t) => added.includes(t.value) || values.reviewChecklists[t.value]?.length);
  const finish = (v: { reviewers?: Line[]; checks: Record<string, string> }) => save({
    reviewers: (v.reviewers ?? []).map((r) => ({ type: r.type, program_id: r.program_id ?? null, user_id: r.who === 'role' ? null : r.user_id, role_id: r.who === 'role' ? r.role_id : null })),
    reviewChecklists: Object.fromEntries(Object.entries(v.checks ?? {}).map(([k, text]) => [k, (text ?? '').split('\n').map((x) => x.trim()).filter(Boolean)]).filter(([, l]) => l!.length)),
  });
  return (
    <Form form={form} id="rv-review" layout="vertical" onValuesChange={() => onDirty(true)} onFinish={(v) => void finish(v)} scrollToFirstError initialValues={{ reviewers: values.reviewers.map((r) => ({ ...r, who: r.role_id ? 'role' : 'person' })), checks: Object.fromEntries(types.map((t) => [t.value, (values.reviewChecklists[t.value] ?? []).join('\n')])) }}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Section title="Reviewers" extra={<Link to="/setup/lists?list=review_item_type">Review types</Link>}>
        <p>The author’s supervisor reviews, unless you name somebody here. A trainee’s work always goes to their supervisor.</p>
        <Form.List name="reviewers">{(fields, { add, remove }) => (<div className="sv-rows l-grid l-g8">{fields.map((f) => (
          <div key={f.key}>
            <Form.Item name={[f.name, 'type']} label="Review type" rules={[{ required: true, message: 'Review type is required.' }]}><Select showSearch={searchBox(options.length)} options={options} /></Form.Item>
            <Form.Item name={[f.name, 'program_id']} label="Program"><Select allowClear placeholder="Every program" showSearch={searchBox(programs.length)} options={programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
            <Form.Item label="Reviewer" required>
              <Form.Item name={[f.name, 'who']} noStyle><Choose options={[{ value: 'person', label: 'Person' }, { value: 'role', label: 'Role' }]} /></Form.Item>
              {lines?.[f.name]?.who === 'role' ? <Form.Item name={[f.name, 'role_id']} noStyle rules={[{ required: true, message: 'Role is required.' }]}><Select aria-label="Role" className="ss-full" placeholder="Role" options={roles.map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>
                : <Form.Item name={[f.name, 'user_id']} noStyle rules={[{ required: true, message: 'Reviewer is required.' }]}><UserInput /></Form.Item>}
            </Form.Item>
            <Button type="text" icon={<Icon name="close" />} aria-label="Remove this line" onClick={() => remove(f.name)} />
          </div>))}
          <div className="sv-add"><Button icon={<Icon name="plus" />} onClick={() => add({ who: 'person' })}>Add reviewer</Button></div></div>)}</Form.List>
      </Section>
      <Section title="Checklists">
        <p>The reviewer ticks every line before approving.</p>
        {written.length > 0 && <div className="pg-asks is-all-optional">{written.map((t) => <Form.Item key={t.value} name={['checks', t.value]} label={t.label} extra="One thing to check on each line."><Input.TextArea autoFocus={t.value === fresh} autoSize={{ minRows: 3, maxRows: 12 }} maxLength={4000} /></Form.Item>)}</div>}
        {written.length < types.length && <Rows label="Without a checklist" items={types.filter((t) => !written.includes(t)).map((t) => ({ key: t.value, title: t.label, end: <Button type="link" className="st-link" aria-label={`Add checklist: ${t.label}`} onClick={() => { setAdded((a) => [...a, t.value]); setFresh(t.value); }}>Add checklist</Button> }))} />}
      </Section>
    </Form>
  );
}

function Trainees({ values, on, onDirty }: { values: Values; on: boolean; onDirty: (on: boolean) => void }) {
  const { problem, save } = useSave(onDirty);
  return (
    <Form id="rv-trainees" layout="vertical" className="pg-asks" onValuesChange={() => onDirty(true)} initialValues={{ traineesOn: on, traineeDisclosure: values.traineeDisclosure }} onFinish={(v) => void save({ traineesOn: v.traineesOn, traineeDisclosure: v.traineeDisclosure ?? '' })}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form.Item name="traineesOn" label="We have trainees" valuePropName="checked" extra="Lets you give staff the Trainee role."><Switch aria-label="We have trainees" /></Form.Item>
      <Section title="What the Trainee role can’t do">
        <ul className="cls-plain"><li>A supervisor co-signs every note and reviews every form. This can’t be turned off.</li><li>No printing, downloading or exporting.</li><li>No approving, signing plan forms or marking eligibility.</li><li>No new notes, forms or care plans without a supervisor on file.</li><li>No opening members with a safety hold, unless somebody who can lift the hold lets that trainee in.</li></ul>
      </Section>
      <Form.Item name="traineeDisclosure" label="What trainees tell members about their status" extra="Use the wording from your lawyer. Trainees see it when they start a note or a form."><Input.TextArea rows={4} maxLength={2000} /></Form.Item>
    </Form>
  );
}

function Settings({ naming, onNamed }: { naming: boolean; onNamed: () => void }) {
  const { can, meta } = useMeta(); const q = useQuery({ queryKey: ['clinical', 'setting-marks'], queryFn: () => act<{ settings: Setting[] }>('list_clinical_settings', {}) }); const [confirming, setConfirming] = useState<Setting | null>(null);
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  const rows = q.data?.settings ?? []; const mine = (s: Setting) => (s.who_id ? s.who_id === meta.user.id : can('setup.customize'));
  return (
    <>
      <p>What differs by health plan is confirmed on the program’s Rules tab.</p>
      <DataTable<Setting> className="pg-rows" rowKey="key" loading={q.isLoading} pagination={false} dataSource={rows} opens={{ run: (s) => { if (mine(s) && s.state !== 'confirmed') setConfirming(s); } }} scroll={{ x: 'max-content' }} cards={['Value', 'Status', 'Confirms']} columns={[
        { title: 'Setting', key: 's', render: (_, s) => <div className="nt-name"><strong>{s.label}</strong><span>{s.source}</span></div> },
        { title: 'Value', dataIndex: 'value' },
        { title: 'Status', key: 'state', render: (_, s) => (s.state === 'confirmed' ? <Status tone="good">Confirmed {formatDate(s.confirmed!.on)}</Status> : s.state === 'product' ? <Status tone="none">Has a source</Status> : <Status tone="warn">Not confirmed</Status>) },
        { title: 'Confirms', key: 'who', render: (_, s) => s.confirmed?.by ?? s.who ?? 'Nobody named' },
        { title: '', key: 'do', align: 'right', render: (_, s) => mine(s) && s.state !== 'confirmed' && <Button data-saves size="small" onClick={() => setConfirming(s)}>Confirm</Button> },
      ]} />
      {confirming && <Ask title="Confirm this setting" ok="Confirm" done="Setting confirmed" onClose={() => setConfirming(null)} run={(v) => act('confirm_clinical_setting', { key: confirming.key, source: v.source })}>
        <p><b>{confirming.label}</b><br />{confirming.value}</p>
        <Form.Item name="source" label="Source" extra="The document and page, or who decided it and when." rules={[{ required: true, whitespace: true, message: 'Source is required.' }]}><Input.TextArea rows={2} maxLength={300} /></Form.Item>
      </Ask>}
      {naming && <Ask title="Name who confirms" ok="Save" done="Saved. They have a task." onClose={onNamed} initial={{ keys: rows.filter((s) => s.state === 'open' && !s.who_id).map((s) => s.key) }} run={(v) => act('set_setting_confirmer', { keys: v.keys, user_id: v.user_id })}>
        <Form.Item name="user_id" label="Person" rules={[{ required: true, message: 'Person is required.' }]}><UserInput /></Form.Item>
        <Form.Item name="keys" label="Settings" rules={[{ required: true, message: 'Choose at least one setting.' }]}><Select mode="multiple" showSearch={searchBox(rows.length)} maxTagCount={3} options={rows.map((s) => ({ value: s.key, label: s.label }))} /></Form.Item>
      </Ask>}
    </>
  );
}
