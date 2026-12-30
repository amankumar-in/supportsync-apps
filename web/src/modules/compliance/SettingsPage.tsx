// Compliance settings: who runs it, the periods the agency works to, and fees. A legal limit can be shortened here and
// never lengthened; a working value nobody has confirmed says so.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Skeleton, Switch, type FormInstance } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { FieldInput, UserInput } from '../../platform/FieldInput';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { PartTabs } from '../../platform/Views';
import { Icon } from '../../ui/Icon';
import { Head, Notice, Page, Section } from '../../ui/Page';
import { need } from '../programs/FormPanel';
import { IncidentTypes } from './IncidentTypes';
import '../../styles/compliance.css';

interface Data { part2_clause: { reference: string | null; signed_on: string | null; needed: boolean }; settings: Record<string, unknown> & { confirmed: string[] }; unconfirmed: string[]; confirmable: string[]; can_edit: boolean }
const NUMBERS: Array<{ title: string; rows: Array<[key: string, label: string, unit: string, source?: string]> }> = [
  { title: 'Grievances and appeals', rows: [['ack_days', 'Acknowledge within', 'days', 'From your health plan contract'], ['resolution_days', 'Resolve within', 'days', 'From your health plan contract'], ['expedited_hours', 'Resolve expedited within', 'hours', 'From your health plan contract']] },
  { title: 'Records requests', rows: [['inspect_business_days', 'Inspection within', 'working days', 'Legal limit: 5 (Health and Safety Code 123110)'], ['copies_days', 'Copies within', 'days', 'Legal limit: 15 (Health and Safety Code 123110)'], ['accounting_business_days', 'Accounting of disclosures within', 'working days', 'Legal limit: 60 days (45 CFR 164.528)'], ['amendment_days', 'Amendment decision within', 'days', 'Legal limit: 60 (45 CFR 164.526)']] },
  { title: 'Privacy incidents', rows: [['triage_hours_critical', 'Triage severity 1 within', 'hours'], ['triage_hours_other', 'Triage other severities within', 'working hours'], ['breach_days', 'Member notices within', 'days', 'Legal limit: 60 from discovery (45 CFR 164.404)'], ['review_business_days', 'Post-incident review within', 'working days']] },
  { title: 'Safety holds', rows: [['safety_review_days', 'Review every', 'days']] },
  { title: 'Access reviews', rows: [['access_review_months', 'Review who has access every', 'months']] },
  { title: 'Privacy signals', rows: [['signal_times', 'Restricted records opened in a day', 'times the usual number', 'Compared with the person’s own last 28 days.'], ['signal_opens', 'Only from', 'restricted records in a day'], ['signal_rows', 'Exported in a day', 'records or more'], ['signal_matches', 'Orders tried against restricted information', 'medications or more', 'Different medications for one member in a day.']] },
];

const TABS = [{ key: 'settings', label: 'Settings' }, { key: 'incidents', label: 'Incident types' }, { key: 'plans', label: 'Health plan requirements' }];
/** Fills the list of health plan requirements with what the plans publish. */
export function PublishedTerms() {
  const { message } = App.useApp(); const client = useQueryClient(); const { can } = useMeta(); const [busy, setBusy] = useState(false); if (!can('compliance.manage')) return null;
  const published = async () => { setBusy(true); try { const r = await api<{ added: number }>('/api/compliance/plan-requirements/published', { json: {} }); await client.invalidateQueries({ queryKey: ['records'] }); void message.success(r.added ? `${r.added} added. Enter the contract reference to confirm them.` : 'Nothing to add. Published terms are on file, or none are known for your health plans.'); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Could not add them. Try again.'); } finally { setBusy(false); } };
  return <Button type="primary" loading={busy} onClick={() => void published()}>Add published terms</Button>;
}

export function SettingsPage() {
  const [params, setParams] = useSearchParams(); const tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'settings'; const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const { can } = useMeta();
  return (
    <Page cards parts className="is-setup">
      <Head title="Compliance settings" tab="Compliance settings" save={can('compliance.manage') && tab === 'settings' && <Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button>} />
      <PartTabs activeKey={tab} onChange={(key) => setParams(key === 'settings' ? {} : { tab: key }, { replace: true })} destroyOnHidden items={TABS.map((t) => ({ ...t, children: t.key === 'incidents' ? <IncidentTypes /> : t.key === 'plans' ? <section className="pg-sheet"><ObjectListPage object="plan_requirement" embedded empty={{ sign: 'shield', says: 'What each health plan asks for in incidents, grievances and quality. Add the published terms, or write your own.' }} /></section> : <General form={form} setBusy={setBusy} /> }))} />
    </Page>
  );
}

function General({ form, setBusy }: { form: FormInstance; setBusy: (v: boolean) => void }) {
  const client = useQueryClient(); const { message } = App.useApp(); const [problem, setProblem] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['compliance', 'settings'], queryFn: () => api<Data>('/api/compliance/settings') });
  const confirmed = (Form.useWatch('confirmed', form) as string[] | undefined) ?? q.data?.settings.confirmed ?? [];
  if (!q.data) return <Skeleton active />;
  const d = q.data;
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await api('/api/compliance/settings', { method: 'PUT', json: { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])), confirmed: v.confirmed ?? [] } }); await client.invalidateQueries({ queryKey: ['compliance'] }); void message.success('Compliance settings saved'); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } finally { setBusy(false); }
  };
  return (
      <Form form={form} layout="vertical" initialValues={d.settings} disabled={!d.can_edit} onFinish={(v) => void save(v as Record<string, unknown>)} className="pg-asks">
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Section title="People"><Form.Item name="privacy_officer_id" label="Privacy officer"><UserInput /></Form.Item><Form.Item name="backup_officer_id" label="Backup" extra="Handles items about the privacy officer."><UserInput /></Form.Item></Section>
        <Section title="Incident contacts">
        <Form.List name="incident_contacts">{(rows, { add, remove }) => (<>
          {rows.map((row) => <div key={row.key} className="cp-contact-row">
            <Form.Item name={[row.name, 'role']} label="Role" rules={need('Role')}><Input maxLength={80} placeholder="Security contact" /></Form.Item><Form.Item name={[row.name, 'name']} label="Name" rules={need('Name')}><Input maxLength={120} /></Form.Item>
            <Form.Item name={[row.name, 'phone']} label="Phone" rules={need('Phone')}><FieldInput field={{ key: 'phone', label: 'Phone', type: 'phone' }} /></Form.Item><Form.Item name={[row.name, 'email']} label="Email" rules={[{ type: 'email', message: 'Enter a valid email.' }]}><Input maxLength={200} /></Form.Item>
            <Button onClick={() => remove(row.name)} aria-label="Remove contact" icon={<Icon name="close" />} />
          </div>)}
          <Button type="link" className="st-link" onClick={() => add({})}>Add contact</Button>
        </>)}</Form.List></Section>
        <Section title="Substance use treatment records"><Form.Item name="confirmed" noStyle><Checkbox.Group className="cp-hidden" /></Form.Item>
        <Form.Item name="part2_mode" label="Part 2 mode" valuePropName="checked" extra={<>For agencies with a treatment program under 42 CFR Part 2. Turns on the Substance use treatment (Part 2) tag. Notifications never name such treatment, and texts and emails to members say only that there is a new notification. To send texts, set the <Link to="/setup/messaging">name used in discreet notifications</Link>.
          <div>Service organization clause with SupportSync: {d.part2_clause.reference ? `${d.part2_clause.reference}, signed ${formatDate(d.part2_clause.signed_on)}` : `not on file${d.part2_clause.needed ? '. Ask SupportSync to record it before you turn the mode on' : ''}`}</div></>}><Switch disabled={!d.can_edit || (d.part2_clause.needed && !d.part2_clause.reference && d.settings.part2_mode !== true)} /></Form.Item>
        <Form.Item name="part2_notice" label="Notice sent with Part 2 records" extra="Paste the wording from your attorney. If this is empty, the short statement of 42 CFR 2.32 is sent."><Input.TextArea autoSize={{ minRows: 2 }} maxLength={4000} /></Form.Item>
        <Form.Item name="part2_notice_by" label="Wording supplied by"><Input maxLength={200} /></Form.Item></Section>
        {NUMBERS.map((g) => (
          <Section key={g.title} title={g.title}>
              {g.rows.map(([key, label, unit, source]) => (
                <Form.Item key={key} name={key} label={label} extra={<>{source}{d.confirmable.includes(key) && <div><Checkbox checked={confirmed.includes(key)} onChange={(e) => form.setFieldValue('confirmed', e.target.checked ? [...confirmed, key] : confirmed.filter((k) => k !== key))}>We checked this number against the contract or law</Checkbox></div>}</>}>
                  <InputNumber min={1} max={key === 'signal_rows' ? 100_000 : 1000} suffix={unit} className="ss-full" />
                </Form.Item>
              ))}
            {g.title === 'Grievances and appeals' && <Form.Item name="plan_escalation_text" label="How to reach the health plan" extra="Added to grievance letters."><Input.TextArea autoSize={{ minRows: 2 }} maxLength={4000} /></Form.Item>}
            {g.title === 'Records requests' && <>
              <Form.Item name="accounting_leaves_out_tpo" label="List only the disclosures that the law requires" extra="Leaves out treatment, payment and health care operations, what went to the member, and what the member authorized (45 CFR 164.528(a)(1))." valuePropName="checked"><Switch /></Form.Item>
              <Form.Item name="fee_per_page" label="Copy fee per page"><InputNumber min={0} precision={2} prefix="$" className="ss-full" /></Form.Item><Form.Item name="fee_cap" label="Highest fee per request"><InputNumber min={0} precision={2} prefix="$" className="ss-full" /></Form.Item>
              <Form.Item name="fee_source" label="Fee source" extra="The law or policy that allows the fee."><Input maxLength={300} /></Form.Item>
              <Form.Item name="info_blocking_applies" label="Information-blocking rules apply to the agency" extra="Then a reviewer can name the exception when a record is withheld (45 CFR part 171)." valuePropName="checked"><Switch /></Form.Item>
            </>}
          </Section>
        ))}
      </Form>
  );
}
