// Foster care settings: the license that turns it on, the limits the agency works to, and its own requirements. A limit from
// the state's standards can be shortened here and never lengthened. Layout after Stripe's settings: one title, its parts beside it,
// each group of fields a card of its own.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, InputNumber, Skeleton } from 'antd';
import { PartsFrame } from '../../platform/PartsFrame';
import { useUnsavedView, useViews, type ViewDef } from '../../platform/Views';
import { listRecords } from '../../lib/records';
import { RecordForm } from '../../platform/RecordForm';
import { NewButton } from '../../ui/ListBar';
import { Nothing, Page, Section } from '../../ui/Page';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Ask } from '../compliance/types';

interface Data { settings: Record<string, unknown> & { on: boolean; confirmed_by_name: string | null; confirmed_at: string | null }; law: Record<string, number>; can_edit: boolean; can_rates: boolean }
const LICENSE: Ask[] = [{ key: 'license_number', label: 'License number', type: 'text', required: true }, { key: 'license_name', label: 'Name on the license', type: 'text', required: true }, { key: 'license_from', label: 'License effective date', type: 'date', required: true }, { key: 'licensing_office', label: 'Licensing office', type: 'text' }];

export function SettingsPage() {
  const { refresh } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [dialog, setDialog] = useState<Dialog | null>(null); const [changed, setChanged] = useState(false); const [adding, setAdding] = useState<string | null>(null); useUnsavedView(changed);
  const q = useQuery({ queryKey: ['foster', 'settings'], queryFn: () => api<Data>('/api/foster/settings') });
  const views: Array<ViewDef<'general' | 'requirements' | 'rates'>> = [{ key: 'general', label: 'General' }, { key: 'requirements', label: 'Agency requirements' }, ...(q.data?.can_rates ? [{ key: 'rates' as const, label: 'Rates' }] : [])];
  const { view } = useViews(views, 'tab'); const object = view === 'requirements' ? 'foster_rule' : view === 'rates' ? 'foster_rate' : null;
  const some = useQuery({ queryKey: ['foster', 'some', object], enabled: Boolean(object && q.data?.settings.on), queryFn: () => listRecords(object!, { pageSize: 1 }) });
  if (!q.data) return <Page cards><Skeleton active /></Page>; const d = q.data; const s = d.settings;
  const save = async (v: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await api('/api/foster/settings', { method: 'PUT', json: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])) }); void message.success('Foster care settings saved'); setChanged(false); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } finally { setBusy(false); } };
  const turnOn = () => setDialog({ label: 'Turn on foster care', asks: [...LICENSE.map((a) => ({ ...a, initial: s[a.key] })), { key: 'confirmed', label: 'I confirm that this agency holds this foster family agency license', type: 'boolean', required: true }], run: async (v) => { await api('/api/foster/settings/on', { json: { ...v, licensing_office: v.licensing_office ?? null, confirmed: v.confirmed === true } }); await refresh(); void message.success('Foster care is on'); } });
  const turnOff = () => modal.confirm({ title: 'Turn off foster care?', content: 'Its screens are hidden. Records stay on file.', okText: 'Turn off', onOk: () => api('/api/foster/settings/off', { json: {} }).then(async () => { await refresh(); }, (e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.')) });
  const number = (key: string, label: string, unit: string, extra?: string, optional = false) => <Form.Item name={key} label={label} extra={extra} rules={optional ? [] : [{ required: true, message: `${label} is required.` }]}><InputNumber min={1} max={1000} suffix={unit} className="ss-full" /></Form.Item>;
  const law = (key: string, unit: string, word = 'Highest allowed') => `${word}: ${d.law[key]}${unit}`;
  const general = (
    <Form component={false} form={form} layout="vertical" requiredMark="optional" initialValues={s} disabled={!d.can_edit} onValuesChange={() => setChanged(true)} onFinish={(v) => void save(v as Record<string, unknown>)}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Section title="License"><div className="cp-two">
        <Form.Item name="license_number" label="License number" rules={[{ required: true, message: 'License number is required.' }]}><Input maxLength={60} /></Form.Item><Form.Item name="license_name" label="Name on the license" rules={[{ required: true, message: 'Name on the license is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="license_from" label="License effective date"><DateInput /></Form.Item><Form.Item name="licensing_office" label="Licensing office"><Input maxLength={200} /></Form.Item>
      </div>{s.confirmed_by_name && <p className="cp-quiet">Confirmed by {s.confirmed_by_name}, {formatDate(s.confirmed_at)}</p>}</Section>
      <Section title="Staff"><div className="cp-two"><Form.Item name="supervisor_id" label="Foster care supervisor"><UserInput /></Form.Item>{number('children_per_worker', 'Children per social worker', 'children', law('children_per_worker', ''))}</div></Section>
      <Section title="Deadlines"><div className="cp-two">{number('intake_days', 'Complete intake within', 'days', law('intake_days', ' days'))}{number('plan_update_months', 'Update the needs and services plan every', 'months', law('plan_update_months', ' months'))}{number('first_aid_days', 'CPR and first aid within', 'days', law('first_aid_days', ' days after approval'))}</div></Section>
      <Section title="Training"><div className="cp-two">{number('preapproval_hours', 'Before approval', 'hours', law('preapproval_hours', ' hours', 'Lowest allowed'))}{number('annual_hours', 'Each year', 'hours', law('annual_hours', ' hours', 'Lowest allowed'))}</div></Section>
      <Section title="Visits"><div className="cp-two">{number('child_visit_days', 'Visit each child every', 'days', undefined, true)}{number('home_visit_days', 'Visit each home every', 'days', undefined, true)}<Form.Item name="visit_source" label="Source" extra="Source of the visit frequency (rule or contract). Visit tasks aren’t created without it."><Input maxLength={300} /></Form.Item></div></Section>
    </Form>
  );
  if (!s.on) return (
    <PartsFrame title="Foster care settings" className="cp-page">
      <Nothing sign="members" title="Foster care is off" action={d.can_edit && <Button type="primary" onClick={turnOn}>Turn on</Button>}>Turn it on only if your agency holds a foster family agency license.</Nothing>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </PartsFrame>
  );
  const any = Boolean(some.data?.total); const add = object && d.can_edit ? () => setAdding(object) : null; const word = object === 'foster_rate' ? 'New rate' : 'New requirement';
  const actions = view === 'general' ? (d.can_edit ? <><Button onClick={turnOff}>Turn off</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></> : null) : any && add ? <NewButton words={word} onClick={add} /> : null;
  return (
    <PartsFrame title="Foster care settings" by="tab" views={views} className="cp-page pg-rows" actions={actions} bare={view === 'general'}>
      {view === 'general' ? general : <ObjectListPage key={view} object={object!} embedded openCreated noCreate empty={{ says: object === 'foster_rate' ? 'What a county pays and what a family receives, by day or month.' : 'A rule of the agency’s own is asked of homes or placements beside the state’s.', action: add ? <Button type="primary" onClick={add}>{word}</Button> : undefined }} />}
      {adding && <RecordForm object={adding} open onClose={() => setAdding(null)} onSaved={() => setAdding(null)} />}
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </PartsFrame>
  );
}
