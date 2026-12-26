// The health record on a member's chart as one page: problems, medications, allergies, vital signs, results, immunizations, history and stays under one
// another, with a line that jumps to each. Precedents: the chart of athenahealth and the Epic storyboard sections (one scroll, each part with its own add),
// and Epic's vitals flowsheet. A row opens the entry with its history.
import { App, Button, Segmented, Skeleton } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Section, Status } from '../../../ui/Page';
import { LabTrend } from '../../meds/LabTrend';
import { MedOrderDrawer } from '../../meds/MedOrderDrawer';
import { OrderDrawer } from '../../meds/OrderDrawer';
import { MemberRx } from '../../rx/MemberRx';
import { cPost, errorText, useChart, useRefreshClinical, type ChartView } from '../api';
import { LoadError, PickTag } from '../shared';
import { AddProblem } from './AddProblem';
import { EmptyPart, HealthEntry, NoneDialog, StopMedication, type EntryKind } from './HealthEntry';
import { HistoryTab } from './HistoryTab';
import { ImmunizationsTab } from './ImmunizationsTab';
import { ReconcileModal } from './Reconcile';
import { Vitals } from './Vitals';
import '../../../styles/health-record.css';

type Open = { kind: EntryKind; id: string } | null;
interface Part { key: string; label: string; count?: number; body: ReactNode; filled: boolean }

export function HealthRecordTab({ member }: { member: RecordRow }) {
  const memberId = String(member.id); const chart = useChart(memberId); const refresh = useRefreshClinical(); const { can } = useMeta(); const [params] = useSearchParams(); const wanted = params.get('section'); const loaded = Boolean(chart.data);
  const [form, setForm] = useState<{ object: string; record?: RecordRow; defaults?: Record<string, unknown> } | null>(null); const [open, setOpen] = useState<Open>(null); const [stopping, setStopping] = useState<RecordRow | null>(null);
  // A link from a task or a report names the part it is about.
  useEffect(() => { if (loaded && wanted) document.getElementById(`hr-${wanted === 'history' ? 'procedure' : wanted}`)?.scrollIntoView({ block: 'start' }); }, [loaded, wanted]);
  if (chart.error) return <LoadError error={chart.error} onRetry={() => void chart.refetch()} />; if (!chart.data) return <Skeleton active paragraph={{ rows: 12 }} />;
  const c = chart.data; const add = (object: string, defaults: Record<string, unknown> = {}) => setForm({ object, defaults: { member_id: memberId, ...defaults } });
  const entry = (kind: EntryKind) => (r: RecordRow) => setOpen({ kind, id: r.id }); const histories = (k: string) => c.histories.filter((h) => h.kind === k);
  const parts: Part[] = [
    { key: 'allergies', label: 'Allergies', count: c.allergies.list.length, filled: true, body: <Allergies chart={c} memberId={memberId} onAdd={() => add('allergy', { status: 'active' })} onOpen={entry('allergy')} onChanged={refresh} /> },
    { key: 'problems', label: 'Problems', count: c.problems.active.length, filled: c.problems.active.length + c.problems.resolved.length > 0, body: <Problems chart={c} memberId={memberId} onOpen={entry('diagnosis')} onChanged={refresh} /> },
    { key: 'medications', label: 'Medications', count: c.medications.active.length, filled: c.medications.active.length + c.medications.stopped.length > 0, body: <Medications chart={c} member={member} onAdd={() => add('medication', { status: 'active' })} onOpen={entry('medication')} onStop={setStopping} onChanged={refresh} /> },
    { key: 'vitals', label: 'Vital signs', filled: c.vitals.recent.length > 0, body: <Vitals chart={c} onAdd={() => add('vital_sign', { taken_at: new Date().toISOString() })} onEdit={(r) => setForm({ object: 'vital_sign', record: r })} /> },
    { key: 'labs', label: 'Lab results', count: c.labs.length, filled: c.labs.length > 0, body: <Labs rows={c.labs} chart={c} onChanged={refresh} member={member} onAdd={() => add('lab_result', { collected_on: agencyToday() })} onEdit={(r) => setForm({ object: 'lab_result', record: r })} /> },
    { key: 'immunizations', label: 'Immunizations', count: c.immunizations.length, filled: c.immunizations.length > 0, body: <ImmunizationsTab none={c.none} rows={c.immunizations} member={member} onChanged={refresh} /> },
    ...([['procedure', 'Surgeries'], ['family', 'Family history'], ['social', 'Social history']] as const).map(([k, label]): Part => ({ key: k, label, count: histories(k).length, filled: histories(k).length > 0, body: <HistoryTab none={c.none} kind={k} rows={histories(k)} memberId={memberId} onChanged={refresh} /> })),
    { key: 'stays', label: 'Hospital stays', count: c.transitions.length, filled: c.transitions.length > 0, body: <Stays chart={c} memberId={memberId} onChanged={refresh} onAdd={() => add('transition_event', { learned_on: agencyToday() })} /> },
  ];
  // The program decides which parts it uses; what has something in it is never left out.
  const shown = parts.filter((p) => !c.sections || c.sections.includes(p.key) || p.filled);
  // Allergies stand first. A part with nothing in it is one line (health-record.css), so the line of jumps names only what has entries, and only on a long page.
  const jumps = shown.filter((p) => (p.key === 'allergies' ? c.allergies.list.length > 0 : p.filled));
  return (
    <div className="hr">
      {jumps.length > 3 && <nav className="hr-jump" aria-label="Parts of the health record">{jumps.map((p) => <button key={p.key} type="button" onClick={() => document.getElementById(`hr-${p.key}`)?.scrollIntoView({ block: 'start' })}>{p.label}{p.count ? <span>{p.count}</span> : null}</button>)}</nav>}
      {shown.map((p) => <div key={p.key} id={`hr-${p.key}`} className="hr-part">{p.body}</div>)}
      {open && <HealthEntry kind={open.kind} id={open.id} onClose={() => setOpen(null)} onChanged={refresh} onEdit={(r) => { setOpen(null); setForm({ object: open.kind, record: r }); }}
        main={(r) => open.kind === 'medication' && can('medication.edit') && ['active', 'on_hold'].includes(String(r.status)) ? <Button danger onClick={() => { setOpen(null); setStopping(r); }}>Stop medication</Button> : null} />}
      {stopping && <StopMedication med={stopping} onClose={() => setStopping(null)} onDone={() => { setStopping(null); refresh(); }} />}
      {form && <RecordForm object={form.object} open record={form.record} defaults={form.defaults} onClose={() => setForm(null)} onSaved={() => { setForm(null); refresh(); }} />}
    </div>
  );
}

// ----- Problems -----
function Problems({ chart, memberId, onOpen, onChanged }: { chart: ChartView; memberId: string; onOpen: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const [show, setShow] = useState<'active' | 'resolved'>('active'); const [adding, setAdding] = useState(false); const { active, resolved } = chart.problems; const rows = show === 'active' ? active : resolved; const may = can('diagnosis.edit');
  const set = async (r: RecordRow, patch: Record<string, unknown>, done: string) => { try { await api(`/api/o/diagnosis/${r.id}`, { method: 'PATCH', json: patch }); void message.success(done); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Section title="Problems" extra={<span className="hr-acts">{resolved.length > 0 && <Segmented value={show} onChange={(v) => setShow(v as 'active' | 'resolved')} options={[{ value: 'active', label: `Active (${active.length})` }, { value: 'resolved', label: `Resolved (${resolved.length})` }]} />}{can('diagnosis.create') && <Button icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add problem</Button>}</span>}>
      {!rows.length ? show === 'active' && !resolved.length ? <EmptyPart part="problems" none={chart.none} memberId={memberId} may={can('diagnosis.create')} onChanged={onChanged} /> : <p className="hr-none">{show === 'active' ? 'No active problems' : 'No resolved problems'}</p> : <DataTable<RecordRow> opens={{ run: onOpen }} rowKey="id" dataSource={rows} pagination={false} cards={['Code', 'Onset']}
        columns={[
          { title: 'Problem', key: 'd', render: (_, r) => <span className="hr-title is-row"><b>{String(r.description ?? '')}</b>{Boolean(r.is_primary) && <Status tone="info">Primary</Status>}{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}</span> },
          { title: 'Code', key: 'c', render: (_, r) => String(r.code ?? '') }, { title: 'Type', key: 'k', render: (_, r) => <PickTag list="diagnosis_kind" value={r.kind} /> },
          { title: show === 'active' ? 'Onset' : 'Resolved', key: 'o', render: (_, r) => formatDate(show === 'active' ? r.onset_date ?? r.diagnosed_on : r.resolved_date) },
          ...(may ? [{ title: '', key: 'a', align: 'right' as const, render: (_: unknown, r: RecordRow) => <MoreActions label={`Actions for ${String(r.description ?? 'this problem')}`} items={show === 'active' ? [...(r.is_primary ? [] : [{ key: 'p', label: 'Make primary', onClick: () => void set(r, { is_primary: true }, 'Primary problem changed') }]), { key: 'r', label: 'Mark resolved', onClick: () => void set(r, { status: 'resolved', resolved_date: agencyToday() }, 'Problem resolved') }] : [{ key: 'b', label: 'Mark active again', onClick: () => void set(r, { status: 'active', resolved_date: null }, 'Problem active again') }]} /> }] : []),
        ]} />}
      {adding && <AddProblem memberId={memberId} release={chart.icd10.release} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChanged(); }} />}
    </Section>
  );
}

// ----- Medications -----
function Medications({ chart, member, onAdd, onOpen, onStop, onChanged }: { chart: ChartView; member: RecordRow; onAdd: () => void; onOpen: (r: RecordRow) => void; onStop: (r: RecordRow) => void; onChanged: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const memberId = String(member.id); const [show, setShow] = useState<'active' | 'stopped'>('active'); const [review, setReview] = useState<RecordRow | null>(null); const [ordering, setOrdering] = useState<string | null>(null); const [none, setNone] = useState(false);
  const { active, stopped } = chart.medications; const now = show === 'active'; const rows = now ? active : stopped; const any = (key: string) => rows.some((r) => r[key]); const said = chart.medications.none; const may = can('medication.edit'); const orders = can('feature.medications') && can('med_order.create'); const reviews = can('medication_reconciliation.create');
  const start = async () => { try { setReview((await cPost<{ reconciliation: RecordRow }>('/medication-reconciliations', { memberId })).reconciliation); } catch (e) { void message.error(errorText(e)); } };
  const items = [...(reviews && active.length ? [{ key: 'rec', label: 'Reconcile medications', onClick: () => void start() }] : []), ...(reviews && !active.length ? [{ key: 'none', label: 'Record no medications', onClick: () => setNone(true) }] : [])];
  return (
    <>
      <Section title="Medications" extra={<span className="hr-acts">{stopped.length > 0 && <Segmented value={show} onChange={(v) => setShow(v as 'active' | 'stopped')} options={[{ value: 'active', label: `Active (${active.length})` }, { value: 'stopped', label: `Stopped (${stopped.length})` }]} />}<MoreActions items={items} />{can('medication.create') && <Button icon={<Icon name="plus" />} onClick={onAdd}>Add medication</Button>}</span>}>
        {now && said ? <p className="hr-said"><b>Takes no medication</b><span>Recorded by {said.by}, {formatDate(said.on)}</span></p> : !rows.length ? <p className={now ? 'hr-said is-open' : 'hr-none'}>{now ? <><Icon name="warning" /><b>Medications not recorded</b></> : 'No stopped medications'}</p> : (
          <DataTable<RecordRow> opens={{ run: onOpen }} rowKey="id" dataSource={rows} pagination={false} cards={now ? ['Dose', 'For'] : ['Stopped', 'Reason']}
            columns={[
              { title: 'Medication', key: 'n', render: (_, r) => <><b>{String(r.name ?? '')}</b>{r.status === 'on_hold' && <Status tone="warn">On hold</Status>}{Boolean(r.controlled) && <Status tone="none">Controlled</Status>}{r.obtained === 'otc' && <Status tone="none">Over the counter</Status>}{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}{Boolean(r.allergy_warning) && <Status tone="bad">Allergy on the chart</Status>}{!r.allergy_warning && Boolean(r.override_reason) && <Status tone="warn">Entered despite a warning</Status>}</> },
              { title: 'Dose', key: 'd', render: (_, r) => [r.dose, r.frequency, r.as_needed && !/needed|prn/i.test(String(r.frequency ?? '')) ? 'as needed' : null].filter(Boolean).map(String).join(', ') },
              ...(now ? [
                ...(any('indication') ? [{ title: 'For', key: 'i', render: (_: unknown, r: RecordRow) => String(r.indication ?? '') }] : []), { title: 'Prescriber', key: 'p', render: (_: unknown, r: RecordRow) => String(r.prescriber || 'Not recorded') },
                ...(rows.some((m) => m.long_acting) ? [{ title: 'Next injection', key: 'inj', render: (_: unknown, r: RecordRow) => formatDate(r.injection_next_on) }] : []),
                ...(any('adherence') ? [{ title: 'Adherence', key: 'ad', render: (_: unknown, r: RecordRow) => <PickTag list="med_adherence" value={r.adherence} /> }] : []), { title: 'Last checked', key: 'v', render: (_: unknown, r: RecordRow) => formatDate(r.last_verified_on) || 'Not recorded' },
              ] : [{ title: 'Stopped', key: 's', render: (_: unknown, r: RecordRow) => formatDate(r.stop_date) }, { title: 'Reason', key: 'w', render: (_: unknown, r: RecordRow) => String(r.stop_reason ?? '') }]),
              ...(now && (may || orders) ? [{ title: '', key: 'a', align: 'right' as const, render: (_: unknown, r: RecordRow) => <MoreActions label={`Actions for ${String(r.name ?? 'this medication')}`} items={[...(orders ? [{ key: 'o', label: 'New medication order', onClick: () => setOrdering(r.id) }] : []), ...(may ? [{ key: 's', label: 'Stop medication', onClick: () => onStop(r) }] : [])]} /> }] : []),
            ]} />
        )}
      </Section>
      <MemberRx member={member} medications={active} />
      {ordering && <MedOrderDrawer member={{ id: memberId, name: String(member._name ?? '') }} from={ordering} onClose={() => setOrdering(null)} onSaved={(r) => navigate(`/medications/orders/${r.id}`)} />}
      {review && <ReconcileModal reconciliation={review} meds={active} onClose={() => setReview(null)} onDone={() => { setReview(null); onChanged(); }} />}
      {none && <NoneDialog kind="medications" memberId={memberId} onClose={() => setNone(false)} onDone={() => { setNone(false); onChanged(); }} />}
    </>
  );
}

// ----- Allergies -----
function Allergies({ chart, memberId, onAdd, onOpen, onChanged }: { chart: ChartView; memberId: string; onAdd: () => void; onOpen: (r: RecordRow) => void; onChanged: () => void }) {
  const { can, personName } = useMeta(); const [none, setNone] = useState(false); const a = chart.allergies; const may = can('allergy.create');
  return (
    <Section title="Allergies" extra={may && <span className="hr-acts">{!a.list.length && <Button onClick={() => setNone(true)}>{a.noKnownAllergies ? 'Review again' : 'No known allergies'}</Button>}<Button icon={<Icon name="plus" />} onClick={onAdd}>Add allergy</Button></span>}>
      {!a.list.length ? <p className={`hr-said${a.noKnownAllergies ? '' : ' is-open'}`}>{a.noKnownAllergies ? <><b>No known allergies</b>{a.reviewed && <span>{a.reviewed.by ? `Recorded by ${personName(a.reviewed.by)}, ` : ''}{formatDate(a.reviewed.on)}</span>}</> : <><Icon name="warning" /><b>Allergies not recorded</b></>}</p> : (
        <DataTable<RecordRow> opens={{ run: onOpen }} rowKey="id" dataSource={a.list} pagination={false} cards={['Reaction', 'Severity']} columns={[
          { title: 'Allergy', key: 'a', render: (_, r) => <><b>{String(r.allergen ?? '')}</b>{r.severity ? <span className="hr-worst">{r.severity === 'life_threatening' ? <Status tone="bad">Life-threatening</Status> : <PickTag list="allergy_severity" value={r.severity} />}</span> : null}</> }, { title: 'Reaction', key: 'r', render: (_, r) => String(r.reaction ?? '') }, { title: 'Severity', key: 's', render: (_, r) => <PickTag list="allergy_severity" value={r.severity} /> },
          { title: 'Type', key: 't', render: (_, r) => <PickTag list="allergy_type" value={r.type} /> }, { title: 'Onset', key: 'o', render: (_, r) => formatDate(r.onset_date) },
        ]} />
      )}
      {a.byHand && <p className="hr-none">{a.byHand}</p>}
      {none && <NoneDialog kind="allergies" memberId={memberId} onClose={() => setNone(false)} onDone={() => { setNone(false); onChanged(); }} />}
    </Section>
  );
}

// ----- Lab results: one that answers an order opens the order, where it is reviewed and corrected -----
function Labs({ rows, chart, member, onAdd, onEdit, onChanged }: { rows: RecordRow[]; chart: ChartView; onChanged: () => void; member: RecordRow; onAdd: () => void; onEdit: (r: RecordRow) => void }) {
  const { can } = useMeta(); const navigate = useNavigate(); const [trend, setTrend] = useState<string | null>(null); const [ordering, setOrdering] = useState(false);
  return (
    <Section title="Lab results" extra={<span className="hr-acts"><MoreActions items={can('lab_result.create') ? [{ key: 'out', label: 'Add outside result', onClick: onAdd }] : []} />{can('clinical_order.create') && <Button icon={<Icon name="plus" />} onClick={() => setOrdering(true)}>New order</Button>}</span>}>
      {!rows.length ? <EmptyPart part="labs" none={chart.none} memberId={String(member.id)} may={can('lab_result.create')} onChanged={onChanged} /> : <DataTable<RecordRow> opens={{ run: (r) => (r.order_id ? navigate(`/orders/${String(r.order_id)}`) : onEdit(r)) }} rowKey="id" dataSource={rows} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Result', 'Flag']} columns={[
        { title: 'Test', key: 't', render: (_, r) => <b>{String(r.test_name ?? '')}</b> }, { title: 'Result', key: 'v', render: (_, r) => [r.value, r.unit].filter(Boolean).map(String).join(' ') }, { title: 'Flag', key: 'f', render: (_, r) => <PickTag list="lab_flag" value={r.flag} /> },
        { title: 'Reference range', key: 'rr', render: (_, r) => String(r.reference_range ?? '') }, { title: 'Collected', key: 'c', render: (_, r) => formatDate(r.collected_on) }, { title: 'Review', key: 'r', render: (_, r) => <PickTag list="result_review" value={r.review} /> },
        { title: '', key: 'a', align: 'right', render: (_, r) => <MoreActions label={`Actions for ${String(r.test_name)}`} items={[{ key: 'trend', label: 'Show over time', onClick: () => setTrend(String(r.test_name)) }]} /> },
      ]} />}
      {trend && <LabTrend memberId={String(member.id)} test={trend} onClose={() => setTrend(null)} />}
      {ordering && <OrderDrawer member={{ id: String(member.id), name: String(member._name ?? '') }} start={{ type: 'lab' }} onClose={() => setOrdering(false)} onSaved={(r) => navigate(`/orders/${r.id}`)} />}
    </Section>
  );
}

// ----- Hospital, emergency and facility stays -----
function Stays({ chart, memberId, onAdd, onChanged }: { chart: ChartView; memberId: string; onChanged: () => void; onAdd: () => void }) {
  const { can } = useMeta(); const navigate = useNavigate(); const today = agencyToday();
  return (
    <Section title="Hospital, ED and facility stays" extra={<span className="hr-acts"><MoreActions items={[{ key: 'all', label: 'All follow-ups', onClick: () => navigate('/clinical/hospital-follow-ups') }]} />{can('transition_event.create') && <Button icon={<Icon name="plus" />} onClick={onAdd}>Add stay</Button>}</span>}>
      {!chart.transitions.length ? <EmptyPart part="stays" none={chart.none} memberId={memberId} may={can('transition_event.create')} onChanged={onChanged} /> : <DataTable<RecordRow> opens={{ to: (r) => `/clinical/hospital-follow-ups/${r.id}` }} rowKey="id" dataSource={chart.transitions} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Facility', 'Follow-up']} columns={[
        { title: 'Stay', key: 't', render: (_, r) => <><b><StayType value={r.type} /></b>{Boolean(r.readmission) && <Status tone="bad">Readmission</Status>}</> }, { title: 'Facility', key: 'f', render: (_, r) => String(r.facility ?? '') },
        { title: 'Admitted', key: 'a', render: (_, r) => formatDate(r.admit_date) }, { title: 'Discharged', key: 'd', render: (_, r) => formatDate(r.discharge_date) },
        { title: 'Follow-up', key: 'u', render: (_, r) => (r.follow_up_done_on ? <Status tone="good">Done {formatDate(r.follow_up_done_on)}</Status> : r.follow_up_due ? <Status tone={String(r.follow_up_due) < today ? 'bad' : 'warn'}>Due {formatDate(r.follow_up_due)}</Status> : null) },
      ]} />}
    </Section>
  );
}
function StayType({ value }: { value: unknown }) { const { option } = useMeta(); return <>{option('transition_type', value)?.label ?? String(value ?? '')}</>; }
