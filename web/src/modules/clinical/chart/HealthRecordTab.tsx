// The health record on a member's chart: problems and diagnoses (ICD-10), medications with
// reconciliation, allergies, vital signs with trends, immunizations, lab results and hospital stays.
import { CheckOutlined, PlusOutlined, SwapOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, AutoComplete, Button, Card, Checkbox, Empty, Form, Input, Modal, Radio, Segmented, Select, Space, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { RecordForm } from '../../../platform/RecordForm';
import { cGet, cPost, errorText, useChart, useRefreshClinical, type ChartView } from '../api';
import { LoadError, PickTag } from '../shared';

type Section = 'problems' | 'medications' | 'allergies' | 'vitals' | 'immunizations' | 'labs' | 'stays';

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
          { key: 'medications', label: `Medications${count(c.medications.active.length)}`, children: <Medications chart={c} memberId={memberId} onAdd={() => add('medication', { status: 'active' })} onEdit={(r) => edit('medication', r)} onChanged={refresh} /> },
          { key: 'allergies', label: `Allergies${count(c.allergies.list.length)}`, children: <Allergies chart={c} memberId={memberId} onAdd={() => add('allergy', { status: 'active' })} onEdit={(r) => edit('allergy', r)} onChanged={refresh} /> },
          { key: 'vitals', label: 'Vital signs', children: <Vitals chart={c} memberId={memberId} onAdd={() => add('vital_sign', { taken_at: new Date().toISOString() })} onEdit={(r) => edit('vital_sign', r)} /> },
          { key: 'immunizations', label: `Immunizations${count(c.immunizations.length)}`, children: <SimpleList rows={c.immunizations} empty="No immunizations recorded." onAdd={() => add('immunization')} onEdit={(r) => edit('immunization', r)} columns={[['vaccine', 'Vaccine'], ['given_on', 'Date', 'date'], ['dose_number', 'Dose'], ['status', 'Status', 'immunization_status'], ['next_due', 'Next due', 'date']]} /> },
          { key: 'labs', label: `Lab results${count(c.labs.length)}`, children: <SimpleList rows={c.labs} empty="No lab results recorded. Results are typed in by hand until a lab connection is set up." onAdd={() => add('lab_result', { collected_on: new Date().toISOString().slice(0, 10) })} onEdit={(r) => edit('lab_result', r)} columns={[['test_name', 'Test'], ['value', 'Result'], ['unit', 'Unit'], ['reference_range', 'Normal range'], ['flag', 'Flag', 'lab_flag'], ['collected_on', 'Collected', 'date']]} /> },
          { key: 'stays', label: `Hospital and ER${count(c.transitions.length)}`, children: <Stays chart={c} onAdd={() => add('transition_event', { learned_on: new Date().toISOString().slice(0, 10) })} onEdit={(r) => edit('transition_event', r)} onChanged={refresh} /> },
        ]}
      />
      {adding && <RecordForm object={adding.object} open record={adding.record} defaults={adding.defaults} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); refresh(); }} />}
    </div>
  );
}

function SectionHead({ title, extra, note }: { title: string; extra?: React.ReactNode; note?: React.ReactNode }) {
  return <div className="cl-section-head"><div><Typography.Title level={5} className="cl-section-title">{title}</Typography.Title>{note && <Typography.Text type="secondary" className="cl-muted">{note}</Typography.Text>}</div>{extra}</div>;
}

// ----- Problems and diagnoses -----
function Problems({ chart, memberId, onEdit, onChanged }: { chart: ChartView; memberId: string; onEdit: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [show, setShow] = useState<'active' | 'resolved'>('active');
  const [adding, setAdding] = useState(false);
  const rows = show === 'active' ? chart.problems.active : chart.problems.resolved;
  const resolve = async (r: RecordRow) => { try { await api(`/api/o/diagnosis/${r.id}`, { method: 'PATCH', json: { status: 'resolved', resolved_date: new Date().toISOString().slice(0, 10) } }); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  const makePrimary = async (r: RecordRow) => { try { await api(`/api/o/diagnosis/${r.id}`, { method: 'PATCH', json: { is_primary: true } }); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <SectionHead title="Problems and diagnoses" note={chart.icd10.fullSetLoaded ? `ICD-10 code set ${chart.icd10.release ?? ''} loaded.` : chart.icd10.message}
        extra={<Space><Segmented size="small" value={show} onChange={(v) => setShow(v as 'active' | 'resolved')} options={[{ value: 'active', label: `Active (${chart.problems.active.length})` }, { value: 'resolved', label: `Resolved (${chart.problems.resolved.length})` }]} />{can('diagnosis.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add</Button>}</Space>} />
      <Table size="small" rowKey="id" dataSource={rows} pagination={false} locale={{ emptyText: show === 'active' ? 'No active problems recorded.' : 'Nothing resolved.' }} scroll={{ x: 720 }}
        columns={[
          { title: 'Code', key: 'c', width: 100, render: (_, r: RecordRow) => <strong className="ss-num">{String(r.code ?? '')}</strong> },
          { title: 'Problem', key: 'd', render: (_, r: RecordRow) => <Space size={4} wrap><a onClick={() => onEdit(r)}>{String(r.description ?? '')}</a>{Boolean(r.is_primary) && <Tag color="blue">Primary</Tag>}{Boolean(r.sensitive) && <Tag>Restricted</Tag>}</Space> },
          { title: 'Type', key: 'k', render: (_, r: RecordRow) => <PickTag list="diagnosis_kind" value={r.kind} /> },
          { title: 'Since', key: 'o', render: (_, r: RecordRow) => formatDate(r.onset_date ?? r.diagnosed_on) },
          { title: 'Source', key: 's', render: (_, r: RecordRow) => <PickTag list="med_source" value={r.source} /> },
          { title: '', key: 'a', width: 180, render: (_, r: RecordRow) => (show === 'active' && can('diagnosis.edit') ? <Space>{!r.is_primary && <Button size="small" type="text" onClick={() => void makePrimary(r)}>Make primary</Button>}<Button size="small" icon={<CheckOutlined />} onClick={() => void resolve(r)}>Resolved</Button></Space> : null) },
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
    <Modal open title="Add a problem or diagnosis" okText="Add" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} destroyOnHidden width={560}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ kind: 'diagnosis', source: 'member' }}>
        <Form.Item label="Find by code or words">
          <AutoComplete
            options={(results.data?.results ?? []).map((r) => ({ value: r.code, label: <span><strong>{r.code}</strong> {r.description}{!r.billable && <Tag className="cl-tag-inline">Not billable</Tag>}</span>, description: r.description }))}
            onSearch={setTerm} onSelect={(code, option) => form.setFieldsValue({ code, description: (option as { description: string }).description })} placeholder="For example: F33.1 or depression" aria-label="Find a diagnosis"
            notFoundContent={term.length >= 2 ? (results.isFetching ? 'Searching…' : 'No matching codes. Type the code and description below.') : null}
          />
          {results.data?.source === 'starter' && <Typography.Text type="secondary" className="cl-muted">Only the starter list of codes is loaded. An administrator can import the full ICD-10 set.</Typography.Text>}
        </Form.Item>
        <Space.Compact className="ss-full">
          <Form.Item name="code" label="Code" rules={[{ pattern: /^[A-TV-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/i, message: 'That does not look like an ICD-10 code.' }]} className="cl-code-input"><Input maxLength={10} /></Form.Item>
          <Form.Item name="description" label="Description" rules={[{ required: true, message: 'Describe the problem.' }]} className="cl-grow"><Input maxLength={300} /></Form.Item>
        </Space.Compact>
        <Space wrap>
          <Form.Item name="kind" label="Type"><Select className="cl-filter" options={(picklist('diagnosis_kind')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name="onset_date" label="Started"><Input type="date" /></Form.Item>
          <Form.Item name="source" label="Source"><Select className="cl-filter" options={(picklist('med_source')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        </Space>
        <Form.Item name="is_primary" valuePropName="checked"><Checkbox>Primary diagnosis</Checkbox></Form.Item>
        <Form.Item name="sensitive" valuePropName="checked" extra="Only people allowed to see restricted records will see it (for example substance use treatment under 42 CFR Part 2)."><Checkbox>Restricted</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}

// ----- Medications -----
function Medications({ chart, memberId, onAdd, onEdit, onChanged }: { chart: ChartView; memberId: string; onAdd: () => void; onEdit: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [show, setShow] = useState<'active' | 'stopped'>('active');
  const [recon, setRecon] = useState<RecordRow | null>(null);
  const rows = show === 'active' ? chart.medications.active : chart.medications.stopped;
  const startRecon = async () => { try { const r = await cPost<{ reconciliation: RecordRow }>('/medication-reconciliations', { memberId }); setRecon(r.reconciliation); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <SectionHead title="Medications" note="What the member takes, as reported or verified. Prescribing happens in the prescriber's system."
        extra={<Space><Segmented size="small" value={show} onChange={(v) => setShow(v as 'active' | 'stopped')} options={[{ value: 'active', label: `Taking (${chart.medications.active.length})` }, { value: 'stopped', label: `Stopped (${chart.medications.stopped.length})` }]} />{can('medication_reconciliation.create') && <Button icon={<SwapOutlined />} onClick={() => void startRecon()}>Review medications</Button>}{can('medication.create') && <Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add</Button>}</Space>} />
      <Table size="small" rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 820 }} locale={{ emptyText: show === 'active' ? 'No medications recorded.' : 'None stopped.' }}
        columns={[
          { title: 'Medication', key: 'n', render: (_, r: RecordRow) => <Space size={4} wrap><a onClick={() => onEdit(r)}>{String(r.name ?? '')}</a>{Boolean(r.controlled) && <Tag color="orange">Controlled</Tag>}{Boolean(r.as_needed) && <Tag>As needed</Tag>}</Space> },
          { title: 'Dose and how often', key: 'd', render: (_, r: RecordRow) => [r.dose, r.frequency].filter(Boolean).join(', ') },
          { title: 'For', dataIndex: 'indication' },
          { title: 'Prescriber', dataIndex: 'prescriber' },
          { title: 'Taking as prescribed?', key: 'ad', render: (_, r: RecordRow) => <PickTag list="med_adherence" value={r.adherence} /> },
          { title: show === 'active' ? 'Last checked' : 'Stopped', key: 'v', render: (_, r: RecordRow) => formatDate(show === 'active' ? r.last_verified_on : r.stop_date) },
        ]} />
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
      void message.success(r.needsPrescriber ? 'Saved. A task was made to tell the prescriber about the changes.' : 'Medication review saved');
      onDone();
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Review medications with the member" width={820} okText="Save review" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <Typography.Paragraph type="secondary">Go through each medication with the member and any bottles or discharge papers. Changes here are what the member reports; only a prescriber changes a prescription.</Typography.Paragraph>
      <Table size="small" rowKey={(_, i) => String(i)} dataSource={items} pagination={false} scroll={{ x: 720 }}
        columns={[
          { title: 'Medication', key: 'n', render: (_, it: Item, i) => (it.medication_id ? <strong>{it.name}</strong> : <Input size="small" value={it.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Medication name" aria-label="New medication" />) },
          { title: 'What is happening', key: 'a', render: (_, it: Item, i) => <Select size="small" value={it.action} onChange={(action) => set(i, { action })} className="cl-filter" options={[{ value: 'continue', label: 'Still taking as listed' }, { value: 'change', label: 'Taking differently' }, { value: 'stop', label: 'No longer taking' }, { value: 'new', label: 'New medication' }, { value: 'clarify', label: 'Unsure, needs checking' }]} aria-label="What is happening" /> },
          { title: 'New dose / how often', key: 'd', render: (_, it: Item, i) => (['change', 'new'].includes(it.action) ? <Space.Compact><Input size="small" placeholder="Dose" value={it.new_dose} onChange={(e) => set(i, { new_dose: e.target.value })} /><Input size="small" placeholder="How often" value={it.new_frequency} onChange={(e) => set(i, { new_frequency: e.target.value })} /></Space.Compact> : null) },
          { title: 'Note', key: 'no', render: (_, it: Item, i) => <Input size="small" value={it.note} onChange={(e) => set(i, { note: e.target.value })} aria-label="Note" /> },
        ]} />
      <Button className="ss-gap-top" icon={<PlusOutlined />} onClick={() => setItems([...items, { name: '', action: 'new' }])}>Add a medication the member takes</Button>
      <Space orientation="vertical" className="ss-gap-top">
        <Checkbox.Group value={sources} onChange={(v) => setSources(v as string[])} options={[{ value: 'member', label: 'Member told us' }, { value: 'family', label: 'Family or helper' }, { value: 'bottle', label: 'Saw the bottles' }, { value: 'discharge_summary', label: 'Discharge papers' }, { value: 'pharmacy', label: 'Pharmacy list' }, { value: 'prescriber', label: 'Prescriber' }]} />
        <Checkbox checked={hasList} onChange={(e) => setHasList(e.target.checked)}>The member has an up-to-date list</Checkbox>
        <Checkbox checked={notified} onChange={(e) => setNotified(e.target.checked)}>The prescriber has already been told about the differences</Checkbox>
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
      <SectionHead title="Allergies" extra={can('allergy.create') ? <Space>{!chart.allergies.list.length && !chart.allergies.noKnownAllergies && <Button onClick={() => void nka()}>Record "no known allergies"</Button>}<Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add</Button></Space> : null} />
      {chart.allergies.noKnownAllergies && !chart.allergies.list.length ? <Alert type="success" showIcon title="No known allergies, as recorded." /> : !chart.allergies.recorded ? <Alert type="warning" showIcon title="Allergies have not been asked about yet." /> : (
        <Table size="small" rowKey="id" dataSource={chart.allergies.list} pagination={false}
          columns={[
            { title: 'Allergic to', key: 'a', render: (_, r: RecordRow) => <a onClick={() => onEdit(r)}>{String(r.allergen ?? '')}</a> },
            { title: 'Type', key: 't', render: (_, r: RecordRow) => <PickTag list="allergy_type" value={r.type} /> },
            { title: 'Reaction', dataIndex: 'reaction' },
            { title: 'Severity', key: 's', render: (_, r: RecordRow) => <PickTag list="allergy_severity" value={r.severity} /> },
            { title: 'Since', key: 'o', render: (_, r: RecordRow) => formatDate(r.onset_date) },
          ]} />
      )}
    </>
  );
}

// ----- Vital signs -----
const VITALS: Array<[string, string, string?]> = [['weight_lb', 'Weight', 'lb'], ['bmi', 'BMI'], ['systolic', 'Blood pressure'], ['pulse', 'Pulse', '/min'], ['oxygen_saturation', 'Oxygen', '%'], ['temperature_f', 'Temperature', '°F'], ['glucose', 'Blood sugar', 'mg/dL'], ['a1c', 'A1c', '%'], ['pain', 'Pain', '/10']];
function Vitals({ chart, onAdd, onEdit }: { chart: ChartView; memberId: string; onAdd: () => void; onEdit: (r: RecordRow) => void }) {
  const { can } = useMeta();
  const [metric, setMetric] = useState('weight_lb');
  const latest = chart.vitals.latest;
  const series = useMemo(() => chart.vitals.recent.filter((v) => v[metric] !== null && v[metric] !== undefined).slice().reverse(), [chart.vitals.recent, metric]);
  const max = Math.max(1, ...series.map((v) => Number(v[metric])));
  const value = (v: RecordRow, key: string) => (key === 'systolic' ? (v.systolic ? `${v.systolic}/${v.diastolic ?? '?'}` : null) : v[key] ?? null);
  return (
    <>
      <SectionHead title="Vital signs" note={latest ? `Latest: ${formatDateTime(latest.taken_at)}` : undefined} extra={can('vital_sign.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add a reading</Button> : null} />
      {!latest ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No readings yet." /> : (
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
          <Table size="small" rowKey="id" className="ss-gap-top" dataSource={chart.vitals.recent} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 760 }} onRow={(r) => ({ onDoubleClick: () => onEdit(r) })}
            columns={[{ title: 'Taken', key: 't', render: (_, r: RecordRow) => <a onClick={() => onEdit(r)}>{formatDateTime(r.taken_at)}</a> }, ...VITALS.map(([key, label]) => ({ title: label, key, render: (_: unknown, r: RecordRow) => { const v = value(r, key); return v === null ? '' : String(v); } }))]} />
        </>
      )}
    </>
  );
}

// ----- Hospital and ER stays -----
function Stays({ chart, onAdd, onEdit, onChanged }: { chart: ChartView; onAdd: () => void; onEdit: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [follow, setFollow] = useState<RecordRow | null>(null);
  const [how, setHow] = useState('phone');
  const done = async () => { if (!follow) return; try { await cPost(`/transitions/${follow.id}/follow-up`, { doneOn: new Date().toISOString().slice(0, 10), how }); setFollow(null); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <SectionHead title="Hospital, ER and facility stays" note="A discharge starts the follow-up clock and a medication review." extra={<Space><Button onClick={() => navigate('/clinical/hospital-follow-ups')}>All follow-ups</Button>{can('transition_event.create') && <Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Record a stay</Button>}</Space>} />
      <Table size="small" rowKey="id" dataSource={chart.transitions} pagination={false} scroll={{ x: 820 }} locale={{ emptyText: 'No stays recorded.' }}
        columns={[
          { title: 'What', key: 't', render: (_, r: RecordRow) => <Space size={4} wrap><a onClick={() => onEdit(r)}><PickTag list="transition_type" value={r.type} /></a>{Boolean(r.readmission) && <Tag color="red">Readmission</Tag>}</Space> },
          { title: 'Where', dataIndex: 'facility' },
          { title: 'In', key: 'a', render: (_, r: RecordRow) => formatDate(r.admit_date) },
          { title: 'Out', key: 'd', render: (_, r: RecordRow) => formatDate(r.discharge_date) },
          { title: 'Follow-up', key: 'f', render: (_, r: RecordRow) => (r.follow_up_done_on ? <Tag color="green">Done {formatDate(r.follow_up_done_on)}</Tag> : r.follow_up_due ? <Tag color={String(r.follow_up_due) < new Date().toISOString().slice(0, 10) ? 'red' : 'gold'}>Due {formatDate(r.follow_up_due)}</Tag> : null) },
          { title: '', key: 'x', render: (_, r: RecordRow) => (!r.follow_up_done_on && r.discharge_date && can('transition_event.edit') ? <Button size="small" onClick={() => setFollow(r)}>Follow-up done</Button> : null) },
        ]} />
      <Modal open={Boolean(follow)} title="Record the follow-up" okText="Save" onOk={() => void done()} onCancel={() => setFollow(null)} destroyOnHidden>
        <Radio.Group value={how} onChange={(e) => setHow(e.target.value)} className="cl-stack-radio">
          <Radio value="phone">By phone</Radio><Radio value="in_person">In person</Radio><Radio value="video">By video</Radio>
        </Radio.Group>
      </Modal>
    </>
  );
}

// ----- A plain list for immunizations and labs -----
function SimpleList({ rows, columns, empty, onAdd, onEdit }: { rows: RecordRow[]; columns: Array<[string, string, string?]>; empty: string; onAdd: () => void; onEdit: (r: RecordRow) => void }) {
  return (
    <>
      <SectionHead title="" extra={<Button type="primary" icon={<PlusOutlined />} onClick={onAdd}>Add</Button>} />
      <Table size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} locale={{ emptyText: empty }} scroll={{ x: 720 }} onRow={(r) => ({ onDoubleClick: () => onEdit(r) })}
        columns={columns.map(([key, title, kind], i) => ({ title, key, render: (_: unknown, r: RecordRow) => { const v = r[key]; const shown = kind === 'date' ? formatDate(v) : kind ? <PickTag list={kind} value={v} /> : String(v ?? ''); return i === 0 ? <a onClick={() => onEdit(r)}>{shown}</a> : shown; } }))} />
    </>
  );
}
