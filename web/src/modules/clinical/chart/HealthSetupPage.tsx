// Admin, Health record: which parts each program uses, the normal ranges of vital signs with their source, and the material handed to members.
// Precedent: the chart preferences and patient education setup of athenahealth.
import { App, Button, Checkbox, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { PartTabs } from '../../../platform/Views';
import { RecordForm } from '../../../platform/RecordForm';
import { Icon } from '../../../ui/Icon';
import { Head, Nothing, Notice, Page, Section, Status } from '../../../ui/Page';
import { cPatch, errorText, useClinical, useRefreshClinical, type VitalRange } from '../api';
import { LoadError } from '../shared';
import { useSize } from '../../../ui/size';
import '../../../styles/health-record.css';

const PARTS: Array<[string, string]> = [['problems', 'Problems'], ['medications', 'Medications'], ['allergies', 'Allergies'], ['vitals', 'Vital signs'], ['labs', 'Lab results'], ['immunizations', 'Immunizations'], ['procedure', 'Surgeries and procedures'], ['family', 'Family history'], ['social', 'Social history'], ['stays', 'Hospital, ED and facility stays']];
const VITAL: Record<string, string> = { systolic: 'Blood pressure, upper (mm Hg)', diastolic: 'Blood pressure, lower (mm Hg)', pulse: 'Pulse (per minute)', respirations: 'Respirations (per minute)', temperature_f: 'Temperature (°F)', oxygen_saturation: 'Oxygen saturation (%)' };
interface Settings { settings: { healthSections: Record<string, string[]>; vitalRanges: VitalRange[] | null }; vitalRanges: VitalRange[] }
const TABS = [{ key: 'parts', label: 'Sections by program' }, { key: 'ranges', label: 'Normal ranges' }, { key: 'material', label: 'Education material' }];

export function HealthSetupPage() {
  const [params, setParams] = useSearchParams(); const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab')! : 'parts'; const q = useClinical<Settings>(['settings', 'health'], '/settings'); const [adding, setAdding] = useState(false); const { can } = useMeta();
  return (
    <Page cards parts className="is-setup">
      <Head title="Health record" actions={tab === 'material' && can('education_material.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add material</Button>} save={tab !== 'material' && <Button type="primary" htmlType="submit" form={`hr-${tab}`}>{tab === 'parts' ? 'Save' : 'Confirm ranges'}</Button>} />
      <PartTabs activeKey={tab} onChange={(key) => setParams({ tab: key }, { replace: true })} items={TABS} />
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Skeleton active /> : tab === 'parts' ? <Parts saved={q.data.settings.healthSections ?? {}} /> : tab === 'ranges' ? <Ranges key={q.data.settings.vitalRanges ? 'own' : 'shipped'} rows={q.data.vitalRanges} own={Boolean(q.data.settings.vitalRanges)} /> : <Material adding={adding} onAdd={() => setAdding(true)} onAdded={() => setAdding(false)} />}
    </Page>
  );
}
function useSave() { const { message } = App.useApp(); const refresh = useRefreshClinical(); return async (body: Record<string, unknown>, done: string) => { try { await cPatch('/settings', body); refresh(); void message.success(done); } catch (e) { void message.error(errorText(e)); } }; }

function Parts({ saved }: { saved: Record<string, string[]> }) {
  const programs = useRecords('program', { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }); const [now, setNow] = useState(saved); const save = useSave(); const every = PARTS.map(([k]) => k);
  const phone = useSize() === 'phone'; const list = programs.data?.records ?? []; const beside = !phone && list.length > 0 && list.length < 7;
  const set = (id: string, keys: string[]) => setNow((was) => { const next = { ...was }; if (keys.length === every.length) delete next[id]; else next[id] = keys; return next; });
  return (
    <form id="hr-parts" onSubmit={(e) => { e.preventDefault(); void save({ healthSections: now }, 'Sections saved'); }}>
      <Section title="Parts of the health record">
        <p className="hr-hint">Members in two programs see the sections of both. Sections with data are always shown.</p>
        {programs.isLoading ? <Skeleton active /> : !programs.data?.records.length ? <Nothing title="No programs" /> : beside ? <DataTable<{ key: string; label: string }> className="hr-grid" tableLayout="fixed" rowKey="key" opens={null} pagination={false} dataSource={PARTS.map(([key, label]) => ({ key, label }))} columns={[{ title: 'Section', key: 'l', render: (_, p) => <b>{p.label}</b> }, ...list.map((p) => ({ title: String(p.name), key: p.id, render: (_: unknown, part: { key: string; label: string }) => { const on = now[p.id] ?? every; return <Checkbox checked={on.includes(part.key)} aria-label={`${part.label}, ${String(p.name)}`} onChange={(e) => set(p.id, e.target.checked ? every.filter((k) => k === part.key || on.includes(k)) : on.filter((k) => k !== part.key))} />; } }))]} /> : <ul className="hr-programs l-list">{programs.data.records.map((p) => <li key={p.id}>
          <b id={`hr-${p.id}`}>{String(p.name)}</b><Checkbox.Group className="hr-parts" aria-labelledby={`hr-${p.id}`} value={now[p.id] ?? every} onChange={(v) => set(p.id, v as string[])} options={PARTS.map(([value, label]) => ({ value, label }))} />
        </li>)}</ul>}
      </Section>
    </form>
  );
}

const age = (m: number) => (m < 12 ? { n: m, unit: 1 } : { n: m / 12, unit: 12 });
interface Row { vital: string; from_n: number; from_u: number; to_n?: number | null; to_u: number; low?: number | null; high?: number | null; source: string }
function Ranges({ rows, own }: { rows: VitalRange[]; own: boolean }) {
  const save = useSave(); const [form] = Form.useForm<{ rows: Row[] }>(); const { modal } = App.useApp();
  const start = rows.map((r): Row => { const a = age(r.from); const b = r.to === null ? null : age(r.to); return { vital: r.vital, from_n: a.n, from_u: a.unit, to_n: b?.n ?? null, to_u: b?.unit ?? 12, low: r.low, high: r.high, source: r.source }; });
  const units = [{ value: 1, label: 'months' }, { value: 12, label: 'years' }];
  return (
    <Form form={form} id="hr-ranges" layout="vertical" requiredMark={false} initialValues={{ rows: start }} onFinish={(v) => void save({ vitalRanges: v.rows.map((r) => ({ vital: r.vital, from: Math.round(r.from_n * r.from_u), to: r.to_n == null ? null : Math.round(r.to_n * r.to_u), low: r.low ?? null, high: r.high ?? null, source: r.source })) }, 'Ranges confirmed')} scrollToFirstError>
      <Notice of={[!own && { tone: 'warn', title: 'A clinician has to confirm these ranges', why: 'They are published values. Check them, change what your agency does differently, then confirm.' }]} />
      <Section title="Normal ranges"><Form.List name="rows">{(fields, { add, remove }) => <>
        <ul className="hr-ranges">{fields.map(({ key, name }) => (
          <li key={key}>
            <Form.Item name={[name, 'vital']} label="Measurement"><Select options={Object.entries(VITAL).map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item label="Age from"><span className="hr-age"><Form.Item noStyle name={[name, 'from_n']} rules={[{ required: true, message: 'Age is required.' }]}><InputNumber min={0} max={125} aria-label="Age from" /></Form.Item><Form.Item noStyle name={[name, 'from_u']}><Select options={units} aria-label="Unit" /></Form.Item></span></Form.Item>
            <Form.Item label="Up to"><span className="hr-age"><Form.Item noStyle name={[name, 'to_n']}><InputNumber min={0} max={125} placeholder="No end" aria-label="Age up to" /></Form.Item><Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue(['rows', name, 'to_n']) == null ? null : <Form.Item noStyle name={[name, 'to_u']}><Select options={units} aria-label="Unit" /></Form.Item>}</Form.Item></span></Form.Item>
            <Form.Item name={[name, 'low']} label="Lowest"><InputNumber min={0} max={400} /></Form.Item><Form.Item name={[name, 'high']} label="Highest"><InputNumber min={0} max={400} /></Form.Item>
            <Form.Item name={[name, 'source']} label="Source" rules={[{ required: true, whitespace: true, message: 'Source is required.' }]}><Input.TextArea maxLength={300} autoSize={{ minRows: 1, maxRows: 4 }} data-own-mic /></Form.Item>
            <Button type="text" icon={<Icon name="trash" />} aria-label="Remove range" onClick={() => remove(name)} />
          </li>
        ))}</ul>
        <div className="hr-acts is-start"><Button icon={<Icon name="plus" />} onClick={() => add({ vital: 'oxygen_saturation', from_n: 0, from_u: 12, to_u: 12, source: '' })}>Add range</Button>{own && <Button onClick={() => modal.confirm({ title: 'Go back to the published ranges?', content: 'Your agency’s own list is removed.', okText: 'Go back', onOk: () => save({ vitalRanges: null }, 'Published ranges in use') })}>Use the published ranges</Button>}</div>
      </>}</Form.List></Section>
    </Form>
  );
}

function Material({ adding, onAdd, onAdded }: { adding: boolean; onAdd: () => void; onAdded: () => void }) {
  const { can, option, personName } = useMeta(); const [editing, setEditing] = useState<RecordRow | null>(null); const q = useRecords('education_material', { pageSize: 200 }); const close = () => { setEditing(null); onAdded(); };
  return (
    <>
      <DataTable<RecordRow> rowKey="id" loading={q.isLoading} opens={can('education_material.edit') ? { run: setEditing } : null} dataSource={q.data?.records ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="note" title="No agency materials" action={can('education_material.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={onAdd}>Add material</Button>}>Staff still see MedlinePlus pages.</Nothing> }} cards={['Language', 'Review']} columns={[
        { title: 'Title', key: 't', render: (_, r) => <b>{String(r.title)}</b> }, { title: 'Language', key: 'l', render: (_, r) => option('language', r.language)?.label ?? '' },
        { title: 'For', key: 'f', render: (_, r) => [...((r.codes ?? []) as string[]), ...((r.medications ?? []) as string[])].join(', ') },
        { title: 'Review', key: 'r', render: (_, r) => (r.active === false ? <Status tone="none">Not in use</Status> : r.reviewed_on ? `${personName(r.reviewed_by)}, ${formatDate(r.reviewed_on)}` : <Status tone="warn">Not reviewed, not offered</Status>) },
      ]} />
      {(editing || adding) && <RecordForm object="education_material" open record={editing ?? undefined} onClose={close} onSaved={() => { close(); void q.refetch(); }} />}
    </>
  );
}
