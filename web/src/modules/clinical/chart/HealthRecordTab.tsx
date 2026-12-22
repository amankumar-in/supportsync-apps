// The health record on a member's chart: problems and diagnoses (ICD-10), medications with
// reconciliation, allergies, vital signs with trends, immunizations, lab results and hospital stays.
import { CheckOutlined, EllipsisOutlined, PlusOutlined, SwapOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, AutoComplete, Button, Card, Checkbox, Dropdown, Empty, Form, Input, Modal, Radio, Segmented, Select, Space, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { RecordForm } from '../../../platform/RecordForm';
import { cGet, cPost, errorText, useChart, useRefreshClinical, type ChartView } from '../api';
import { LabTrend } from '../../meds/LabTrend';
import { MedOrderDrawer } from '../../meds/MedOrderDrawer';
import { OrderDrawer } from '../../meds/OrderDrawer';
import { LoadError, PickTag } from '../shared';
import { HistoryTab } from './HistoryTab';
import { DataTable } from '../../../platform/DataTable';

type Section = 'problems' | 'medications' | 'allergies' | 'vitals' | 'immunizations' | 'labs' | 'stays' | 'history';

export function HealthRecordTab({ member }: { member: RecordRow }) {
  const memberId = String(member.id);
  const chart = useChart(memberId);
  const [section, setSection] = useState<Section>('problems');
  const [adding, setAdding] = useState<{ object: string; record?: RecordRow; defaults?: Record<string, unknown> } | null>(null);
  const refresh = useRefreshClinical();
  if (chart.isLoading) return <Card loading />;
  if (chart.error || !chart.data) return <LoadError error={chart.error} onRetry={() => void chart.refetch()} />;
  const c = chart.data;
  const add = (object: string, defaults: Record<string, unknown> = {}) => setAdding({ object, defaults: { member_id: memberId, ...defaults } });
  const edit = (object: string, record: RecordRow) => setAdding({ object, record });
  const count = (n: number) => (n ? ` (${n})` : '');
  return (
    <div className="cl-health">
      <Tabs
        activeKey={section} onChange={(k) => setSection(k as Section)} tabPlacement="start" className="cl-health-tabs"
        items={[
          { key: 'problems', label: `Problems${count(c.problems.active.length)}`, children: <Problems chart={c} memberId={memberId} onEdit={(r) => edit('diagnosis', r)} onChanged={refresh} /> },
          { key: 'medications', label: `Medications${count(c.medications.active.length)}`, children: <Medications chart={c} member={member} onAdd={() => add('medication', { status: 'active' })} onEdit={(r) => edit('medication', r)} onChanged={refresh} /> },
          { key: 'allergies', label: `Allergies${count(c.allergies.list.length)}`, children: <Allergies chart={c} memberId={memberId} onAdd={() => add('allergy', { status: 'active' })} onEdit={(r) => edit('allergy', r)} onChanged={refresh} /> },
          { key: 'vitals', label: 'Vitals', children: <Vitals chart={c} memberId={memberId} onAdd={() => add('vital_sign', { taken_at: new Date().toISOString() })} onEdit={(r) => edit('vital_sign', r)} /> },
          { key: 'immunizations', label: `Immunizations${count(c.immunizations.length)}`, children: <SimpleList rows={c.immunizations} empty="No immunizations" onAdd={() => add('immunization')} onEdit={(r) => edit('immunization', r)} columns={[['vaccine', 'Vaccine'], ['given_on', 'Date administered', 'date'], ['dose_number', 'Dose'], ['status', 'Status', 'immunization_status'], ['next_due', 'Next due', 'date']]} /> },
          { key: 'labs', label: `Lab results${count(c.labs.length)}`, children: <Labs rows={c.labs} member={member} onAdd={() => add('lab_result', { collected_on: agencyToday() })} onEdit={(r) => edit('lab_result', r)} /> },
          { key: 'history', label: `History${count(c.histories.length)}`, children: <HistoryTab rows={c.histories} memberId={memberId} onChanged={refresh} /> },
          { key: 'stays', label: `Hospital and ED${count(c.transitions.length)}`, children: <Stays chart={c} onAdd={() => add('transition_event', { learned_on: agencyToday() })} onEdit={(r) => edit('transition_event', r)} onChanged={refresh} /> },
        ]}
      />
      {adding && <RecordForm object={adding.object} open record={adding.record} defaults={adding.defaults} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); refresh(); }} />}
    </div>
  );
}

function SectionHead({ title, extra, note }: { title: string; extra?: React.ReactNode; note?: React.ReactNode }) {
  return <div className="cl-section-head"><div><Typography.Title level={5} className="cl-section-title">{title}</Typography.Title>{note && <Typography.Text type="secondary" className="cl-muted">{note}</Typography.Text>}</div>{extra}</div>;
}

// ----- Problem list -----
function Problems({ chart, memberId, onEdit, onChanged }: { chart: ChartView; memberId: string; onEdit: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [show, setShow] = useState<'active' | 'resolved'>('active');
  const [adding, setAdding] = useState(false);
  const rows = show === 'active' ? chart.problems.active : chart.problems.resolved;
  const resolve = async (r: RecordRow) => { try { await api(`/api/o/diagnosis/${r.id}`, { method: 'PATCH', json: { status: 'resolved', resolved_date: agencyToday() } }); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  const makePrimary = async (r: RecordRow) => { try { await api(`/api/o/diagnosis/${r.id}`, { method: 'PATCH', json: { is_primary: true } }); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <SectionHead title="Problem list" note={chart.icd10.fullSetLoaded ? `ICD-10 ${chart.icd10.release ?? ''}` : chart.icd10.message}
        extra={<Space><Segmented size="small" value={show} onChange={(v) => setShow(v as 'active' | 'resolved')} options={[{ value: 'active', label: `Active (${chart.problems.active.length})` }, { value: 'resolved', label: `Resolved (${chart.problems.resolved.length})` }]} />{can('diagnosis.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add</Button>}</Space>} />
      <DataTable opens={{ run: onEdit }} size="small" rowKey="id" dataSource={rows} pagination={false} locale={{ emptyText: show === 'active' ? 'No active problems' : 'No resolved problems' }} scroll={{ x: 720 }}
        columns={[
          { title: 'Diagnosis code', key: 'c', width: 100, render: (_, r: RecordRow) => <strong className="ss-num">{String(r.code ?? '')}</strong> },
          { title: 'Problem', key: 'd', render: (_, r: RecordRow) => <Space size={4} wrap><Button type="link" className="cl-link-button" onClick={() => onEdit(r)}>{String(r.description ?? '')}</Button>{Boolean(r.is_primary) && <Tag color="blue">Primary</Tag>}{Boolean(r.sensitive) && <Tag>Restricted</Tag>}</Space> },
          { title: 'Type', key: 'k', render: (_, r: RecordRow) => <PickTag list="diagnosis_kind" value={r.kind} /> },
          { title: 'Onset', key: 'o', render: (_, r: RecordRow) => formatDate(r.onset_date ?? r.diagnosed_on) },
          { title: 'Source', key: 's', render: (_, r: RecordRow) => <PickTag list="med_source" value={r.source} /> },
          { title: '', key: 'a', width: 180, render: (_, r: RecordRow) => (show === 'active' && can('diagnosis.edit') ? <Space>{!r.is_primary && <Button size="small" type="text" onClick={() => void makePrimary(r)}>Make primary</Button>}<Button size="small" icon={<CheckOutlined />} onClick={() => void resolve(r)}>Resolve</Button></Space> : null) },
        ]} />
      {adding && <AddProblem memberId={memberId} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChanged(); }} />}
    </>
  );
}

function AddProblem({ memberId, onClose, onSaved }: { memberId: string; onClose: () => void; onSaved: () => void }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [term, setTerm] = useState('');
  const [busy, setBusy] = useState(false);
  const results = useQuery({ queryKey: ['clinical', 'icd10', term], queryFn: () => cGet<{ results: Array<{ code: string; description: string; billable: boolean }>; source: string }>(`/icd10?q=${encodeURIComponent(term)}&limit=20`), enabled: term.trim().length >= 2 });
  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try { await api('/api/o/diagnosis', { json: { member_id: memberId, status: 'active', ...v } }); onSaved(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Add problem" okText="Add problem" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} destroyOnHidden width={560}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ kind: 'diagnosis', source: 'member' }}>
        <Form.Item label="Search diagnosis">
          <AutoComplete
            options={(results.data?.results ?? []).map((r) => ({ value: r.code, label: <span><strong>{r.code}</strong> {r.description}{!r.billable && <Tag className="cl-tag-inline">Not billable</Tag>}</span>, description: r.description }))}
            onSearch={setTerm} onSelect={(code, option) => form.setFieldsValue({ code, description: (option as { description: string }).description })} placeholder="Code or description" aria-label="Search diagnosis"
            notFoundContent={term.length >= 2 ? (results.isFetching ? 'Searching…' : 'No matching codes') : null}
          />
          {results.data?.source === 'starter' && <Typography.Text type="secondary" className="cl-muted">Starter code list only. An administrator can import the full ICD-10 set.</Typography.Text>}
        </Form.Item>
        <Space.Compact className="ss-full">
          <Form.Item name="code" label="Diagnosis code" rules={[{ pattern: /^[A-TV-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/i, message: 'Enter a valid ICD-10 code.' }]} className="cl-code-input"><Input maxLength={10} /></Form.Item>
          <Form.Item name="description" label="Description" rules={[{ required: true, message: 'Description is required.' }]} className="cl-grow"><Input maxLength={300} /></Form.Item>
        </Space.Compact>
        <Space wrap>
          <Form.Item name="kind" label="Type"><Select className="cl-filter" options={(picklist('diagnosis_kind')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name="onset_date" label="Onset date"><Input type="date" /></Form.Item>
          <Form.Item name="source" label="Source"><Select className="cl-filter" options={(picklist('med_source')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        </Space>
        <Form.Item name="is_primary" valuePropName="checked"><Checkbox>Primary diagnosis</Checkbox></Form.Item>
        <Form.Item name="sensitive" valuePropName="checked" extra="Visible only to staff with access to restricted records, such as 42 CFR Part 2."><Checkbox>Restricted</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}

// ----- Medications -----
function Medications({ chart, member, onAdd, onEdit, onChanged }: { chart: ChartView; member: RecordRow; onAdd: () => void; onEdit: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta(); const memberId = String(member.id); const navigate = useNavigate(); const [ordering, setOrdering] = useState<string | null>(null);
  const { message } = App.useApp();
  const [show, setShow] = useState<'active' | 'stopped'>('active');
  const [recon, setRecon] = useState<RecordRow | null>(null);
  const rows = show === 'active' ? chart.medications.active : chart.medications.stopped;
  const startRecon = async () => { try { const r = await cPost<{ reconciliation: RecordRow }>('/medication-reconciliations', { memberId }); setRecon(r.reconciliation); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <SectionHead title="Medications"
        extra={<Space><Segmented size="small" value={show} onChange={(v) => setShow(v as 'active' | 'stopped')} options={[{ value: 'active', label: `Active (${chart.medications.active.length})` }, { value: 'stopped', label: `Stopped (${chart.medications.stopped.length})` }]} />{can('medication_reconciliation.create') && <Button icon={<SwapOutlined />} onClick={() => void startRecon()}>Reconcile medications</Button>}{can('medication.create') && <Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add</Button>}</Space>} />
      <DataTable opens={{ run: onEdit }} size="small" rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 820 }} locale={{ emptyText: show === 'active' ? 'No active medications' : 'No stopped medications' }}
        columns={[
          { title: 'Medication', key: 'n', fixed: 'left' as const, width: 170, render: (_, r: RecordRow) => <Space size={4} wrap><Button type="link" className="cl-link-button" onClick={() => onEdit(r)}>{String(r.name ?? '')}</Button>{Boolean(r.controlled) && <Tag color="orange">Controlled</Tag>}{Boolean(r.as_needed) && <Tag>As needed</Tag>}</Space> },
          { title: 'Dose and frequency', key: 'd', render: (_, r: RecordRow) => [r.dose, r.frequency].filter(Boolean).join(', ') },
          { title: 'Indication', dataIndex: 'indication' },
          { title: 'Prescriber', dataIndex: 'prescriber' },
          { title: 'Adherence', key: 'ad', render: (_, r: RecordRow) => <PickTag list="med_adherence" value={r.adherence} /> },
          { title: show === 'active' ? 'Last verified' : 'Stopped', key: 'v', render: (_, r: RecordRow) => formatDate(show === 'active' ? r.last_verified_on : r.stop_date) },
          ...(show === 'active' && can('feature.medications') && can('med_order.create') ? [{ title: '', key: 'more', width: 48, fixed: 'right' as const, render: (_: unknown, r: RecordRow) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'order', label: 'New medication order' }], onClick: () => setOrdering(String(r.id)) }}><Button type="text" icon={<EllipsisOutlined />} aria-label={`Actions for ${String(r.name)}`} /></Dropdown> }] : []),
        ]} />
      {ordering && <MedOrderDrawer member={{ id: memberId, name: String(member._name ?? '') }} from={ordering} onClose={() => setOrdering(null)} onSaved={(r) => navigate(`/medications/orders/${r.id}`)} />}
      {recon && <ReconcileModal reconciliation={recon} meds={chart.medications.active} onClose={() => setRecon(null)} onDone={() => { setRecon(null); onChanged(); }} />}
    </>
  );
}

function ReconcileModal({ reconciliation, meds, onClose, onDone }: { reconciliation: RecordRow; meds: RecordRow[]; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp();
  type Item = { medication_id?: string; name: string; action: 'continue' | 'change' | 'stop' | 'new' | 'clarify'; new_dose?: string; new_frequency?: string; note?: string };
  const [items, setItems] = useState<Item[]>(meds.map((m) => ({ medication_id: String(m.id), name: String(m.name ?? ''), action: 'continue' })));
  const [sources, setSources] = useState<string[]>(['member']);
  const [hasList, setHasList] = useState(false);
  const [notified, setNotified] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = async () => {
    setBusy(true);
    try {
      const r = await cPost<{ needsPrescriber: boolean }>(`/medication-reconciliations/${reconciliation.id}/complete`, { items, sources, memberHasList: hasList, prescriberNotified: notified });
      void message.success(r.needsPrescriber ? 'Saved. A task was created to notify the prescriber.' : 'Reconciliation saved');
      onDone();
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Medication reconciliation" width={820} okText="Save reconciliation" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <DataTable opens={null} size="small" rowKey={(_, i) => String(i)} dataSource={items} pagination={false} scroll={{ x: 720 }}
        columns={[
          { title: 'Medication', key: 'n', fixed: 'left' as const, width: 170, render: (_, it: Item, i) => (it.medication_id ? <strong>{it.name}</strong> : <Input size="small" value={it.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Medication" aria-label="New medication" />) },
          { title: 'Action', key: 'a', render: (_, it: Item, i) => <Select size="small" value={it.action} onChange={(action) => set(i, { action })} className="cl-filter" options={[{ value: 'continue', label: 'Continue' }, { value: 'change', label: 'Change' }, { value: 'stop', label: 'Stop' }, { value: 'new', label: 'New' }, { value: 'clarify', label: 'Needs clarification' }]} aria-label="Action" /> },
          { title: 'New dose and frequency', key: 'd', render: (_, it: Item, i) => (['change', 'new'].includes(it.action) ? <Space.Compact><Input size="small" placeholder="Dose" value={it.new_dose} onChange={(e) => set(i, { new_dose: e.target.value })} /><Input size="small" placeholder="Frequency" value={it.new_frequency} onChange={(e) => set(i, { new_frequency: e.target.value })} /></Space.Compact> : null) },
          { title: 'Note', key: 'no', render: (_, it: Item, i) => <Input size="small" value={it.note} onChange={(e) => set(i, { note: e.target.value })} aria-label="Note" /> },
        ]} />
      <Button className="ss-gap-top" icon={<PlusOutlined />} onClick={() => setItems([...items, { name: '', action: 'new' }])}>Add medication</Button>
      <Space orientation="vertical" className="ss-gap-top">
        <Checkbox.Group value={sources} onChange={(v) => setSources(v as string[])} options={[{ value: 'member', label: 'Member report' }, { value: 'family', label: 'Family or caregiver' }, { value: 'bottle', label: 'Medication bottles' }, { value: 'discharge_summary', label: 'Discharge summary' }, { value: 'pharmacy', label: 'Pharmacy list' }, { value: 'prescriber', label: 'Prescriber' }]} />
        <Checkbox checked={hasList} onChange={(e) => setHasList(e.target.checked)}>Member has a current medication list</Checkbox>
        <Checkbox checked={notified} onChange={(e) => setNotified(e.target.checked)}>Prescriber notified of discrepancies</Checkbox>
      </Space>
    </Modal>
  );
}

// ----- Allergies -----
function Allergies({ chart, memberId, onAdd, onEdit, onChanged }: { chart: ChartView; memberId: string; onAdd: () => void; onEdit: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const nka = async () => { try { await api('/api/o/allergy', { json: { member_id: memberId, no_known_allergies: true, allergen: 'No known allergies', status: 'active', source: 'member' } }); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <SectionHead title="Allergies" extra={can('allergy.create') ? <Space>{!chart.allergies.list.length && !chart.allergies.noKnownAllergies && <Button onClick={() => void nka()}>Record no known allergies</Button>}<Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add</Button></Space> : null} />
      {chart.allergies.noKnownAllergies && !chart.allergies.list.length ? <Alert type="success" showIcon title="No known allergies" /> : !chart.allergies.recorded ? <Alert type="warning" showIcon title="Allergies not recorded" /> : (
        <DataTable opens={{ run: onEdit }} size="small" rowKey="id" dataSource={chart.allergies.list} pagination={false}
          columns={[
            { title: 'Allergen', key: 'a', render: (_, r: RecordRow) => <Button type="link" className="cl-link-button" onClick={() => onEdit(r)}>{String(r.allergen ?? '')}</Button> },
            { title: 'Type', key: 't', render: (_, r: RecordRow) => <PickTag list="allergy_type" value={r.type} /> },
            { title: 'Reaction', dataIndex: 'reaction' },
            { title: 'Severity', key: 's', render: (_, r: RecordRow) => <PickTag list="allergy_severity" value={r.severity} /> },
            { title: 'Onset', key: 'o', render: (_, r: RecordRow) => formatDate(r.onset_date) },
          ]} />
      )}
    </>
  );
}

// ----- Vitals -----
const VITALS: Array<[string, string, string?]> = [['weight_lb', 'Weight', 'lb'], ['bmi', 'BMI'], ['systolic', 'Blood pressure'], ['pulse', 'Pulse', '/min'], ['oxygen_saturation', 'SpO2', '%'], ['temperature_f', 'Temperature', '°F'], ['glucose', 'Glucose', 'mg/dL'], ['a1c', 'A1c', '%'], ['pain', 'Pain score', '/10']];
function Vitals({ chart, onAdd, onEdit }: { chart: ChartView; memberId: string; onAdd: () => void; onEdit: (r: RecordRow) => void }) {
  const { can } = useMeta();
  const [metric, setMetric] = useState('weight_lb');
  const latest = chart.vitals.latest;
  const series = useMemo(() => chart.vitals.recent.filter((v) => v[metric] !== null && v[metric] !== undefined).slice().reverse(), [chart.vitals.recent, metric]);
  const max = Math.max(1, ...series.map((v) => Number(v[metric])));
  const value = (v: RecordRow, key: string) => (key === 'systolic' ? (v.systolic ? `${v.systolic}/${v.diastolic ?? '?'}` : null) : v[key] ?? null);
  return (
    <>
      <SectionHead title="Vitals" note={latest ? `Latest: ${formatDateTime(latest.taken_at)}` : undefined} extra={can('vital_sign.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add vitals</Button> : null} />
      {!latest ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No vitals" /> : (
        <>
          <div className="cl-vitals">
            {VITALS.map(([key, label, unit]) => { const v = value(latest, key); return (
              <button type="button" key={key} className={`cl-vital${metric === key ? ' is-on' : ''}`} onClick={() => setMetric(key)} aria-pressed={metric === key}>
                <span className="cl-vital-label">{label}</span><span className="cl-vital-value ss-num">{v === null ? '—' : String(v)}{v !== null && unit ? <small> {unit}</small> : null}</span>
              </button>
            ); })}
          </div>
          {series.length > 1 && (
            <div className="cl-trend cl-trend-wide" role="img" aria-label={`${VITALS.find((x) => x[0] === metric)?.[1]} over time`}>
              {series.map((v) => <Tooltip key={String(v.id)} title={`${formatDate(v.taken_at)}: ${value(v, metric)}`}><div className="cl-trend-bar"><span className={`cl-trend-fill cl-h-${Math.round((Number(v[metric]) / max) * 10)}`} /><span className="cl-trend-value">{String(value(v, metric))}</span></div></Tooltip>)}
            </div>
          )}
          <DataTable opens={{ run: onEdit }} size="small" rowKey="id" className="ss-gap-top" dataSource={chart.vitals.recent} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 760 }}
            columns={[{ title: 'Taken', key: 't', render: (_, r: RecordRow) => <Button type="link" className="cl-link-button" onClick={() => onEdit(r)}>{formatDateTime(r.taken_at)}</Button> }, ...VITALS.map(([key, label]) => ({ title: label, key, render: (_: unknown, r: RecordRow) => { const v = value(r, key); return v === null ? '' : String(v); } }))]} />
        </>
      )}
    </>
  );
}

// ----- Hospital and ED stays -----
function Stays({ chart, onAdd, onEdit, onChanged }: { chart: ChartView; onAdd: () => void; onEdit: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [follow, setFollow] = useState<RecordRow | null>(null);
  const [how, setHow] = useState('phone');
  const done = async () => { if (!follow) return; try { await cPost(`/transitions/${follow.id}/follow-up`, { doneOn: agencyToday(), how }); setFollow(null); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <SectionHead title="Hospital, ED, and facility stays" extra={<Space><Button onClick={() => navigate('/clinical/hospital-follow-ups')}>All follow-ups</Button>{can('transition_event.create') && <Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add stay</Button>}</Space>} />
      <DataTable opens={{ run: onEdit }} size="small" rowKey="id" dataSource={chart.transitions} pagination={false} scroll={{ x: 820 }} locale={{ emptyText: 'No stays' }}
        columns={[
          { title: 'Type', key: 't', render: (_, r: RecordRow) => <Space size={4} wrap><Button type="link" className="cl-link-button" onClick={() => onEdit(r)}><PickTag list="transition_type" value={r.type} /></Button>{Boolean(r.readmission) && <Tag color="red">Readmission</Tag>}</Space> },
          { title: 'Facility', dataIndex: 'facility' },
          { title: 'Admit date', key: 'a', render: (_, r: RecordRow) => formatDate(r.admit_date) },
          { title: 'Discharge date', key: 'd', render: (_, r: RecordRow) => formatDate(r.discharge_date) },
          { title: 'Follow-up', key: 'f', render: (_, r: RecordRow) => (r.follow_up_done_on ? <Tag color="green">Done {formatDate(r.follow_up_done_on)}</Tag> : r.follow_up_due ? <Tag color={String(r.follow_up_due) < agencyToday() ? 'red' : 'gold'}>Due {formatDate(r.follow_up_due)}</Tag> : null) },
          { title: '', key: 'x', render: (_, r: RecordRow) => (!r.follow_up_done_on && r.discharge_date && can('transition_event.edit') ? <Button size="small" onClick={() => setFollow(r)}>Record follow-up</Button> : null) },
        ]} />
      <Modal open={Boolean(follow)} title="Record follow-up" okText="Save" onOk={() => void done()} onCancel={() => setFollow(null)} destroyOnHidden>
        <Radio.Group value={how} onChange={(e) => setHow(e.target.value)} className="cl-stack-radio">
          <Radio value="phone">Phone</Radio><Radio value="in_person">In person</Radio><Radio value="video">Video</Radio>
        </Radio.Group>
      </Modal>
    </>
  );
}

// ----- Lab results -----
/** A result that answers an order opens that order, where it is reviewed and corrected. One typed in from outside opens to edit. */
function Labs({ rows, member, onAdd, onEdit }: { rows: RecordRow[]; member: RecordRow; onAdd: () => void; onEdit: (r: RecordRow) => void }) {
  const { can } = useMeta(); const navigate = useNavigate(); const [trend, setTrend] = useState<string | null>(null); const [ordering, setOrdering] = useState(false);
  return (
    <>
      <SectionHead title="Lab results" extra={<Space>{can('lab_result.create') && <Button icon={<PlusOutlined />} onClick={onAdd}>Add outside result</Button>}{can('clinical_order.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOrdering(true)}>New order</Button>}</Space>} />
      <DataTable opens={{ run: (r: RecordRow) => (r.order_id ? navigate(`/orders/${String(r.order_id)}`) : onEdit(r)) }} size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} locale={{ emptyText: 'No lab results' }} scroll={{ x: 760 }}
        columns={[
          { title: 'Test', key: 't', fixed: 'left' as const, width: 150, render: (_: unknown, r: RecordRow) => <strong>{String(r.test_name ?? '')}</strong> },
          { title: 'Result', key: 'v', render: (_: unknown, r: RecordRow) => [r.value, r.unit].filter(Boolean).join(' ') },
          { title: 'Flag', key: 'f', render: (_: unknown, r: RecordRow) => <PickTag list="lab_flag" value={r.flag} /> },
          { title: 'Reference range', dataIndex: 'reference_range' },
          { title: 'Collected', key: 'c', render: (_: unknown, r: RecordRow) => formatDate(r.collected_on) },
          { title: 'Review', key: 'r', render: (_: unknown, r: RecordRow) => <PickTag list="result_review" value={r.review} /> },
          { title: '', key: 'more', width: 48, fixed: 'right' as const, render: (_: unknown, r: RecordRow) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'trend', label: 'View trend' }], onClick: () => setTrend(String(r.test_name)) }}><Button type="text" icon={<EllipsisOutlined />} aria-label={`Actions for ${String(r.test_name)}`} /></Dropdown> },
        ]} />
      {trend && <LabTrend memberId={String(member.id)} test={trend} onClose={() => setTrend(null)} />}
      {ordering && <OrderDrawer member={{ id: String(member.id), name: String(member._name ?? '') }} start={{ type: 'lab' }} onClose={() => setOrdering(false)} onSaved={(r) => navigate(`/orders/${r.id}`)} />}
    </>
  );
}

// ----- Immunizations -----
function SimpleList({ rows, columns, empty, onAdd, onEdit }: { rows: RecordRow[]; columns: Array<[string, string, string?]>; empty: string; onAdd: () => void; onEdit: (r: RecordRow) => void }) {
  return (
    <>
      <SectionHead title="" extra={<Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add</Button>} />
      <DataTable opens={{ run: onEdit }} size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} locale={{ emptyText: empty }} scroll={{ x: 720 }}
        columns={columns.map(([key, title, kind], i) => ({ title, key, render: (_: unknown, r: RecordRow) => { const v = r[key]; const shown = kind === 'date' ? formatDate(v) : kind ? <PickTag list={kind} value={v} /> : String(v ?? ''); return i === 0 ? <Button type="link" className="cl-link-button" onClick={() => onEdit(r)}>{shown}</Button> : shown; } }))} />
    </>
  );
}
