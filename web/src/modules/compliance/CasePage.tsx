// One page for a grievance, incident report, privacy incident or records request: where it stands, who must hear by when, what is known, and the
// next step as the one solid button. A legal hold and a line of the retention schedule are worked the same way.
// Precedent: the case file in RLDatix and Symplr (work on the left, deadlines, people and history on the right)
// and MRO's release-of-information worklist for the records list.
import { AfterOutage } from '../../platform/AfterOutage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Skeleton, Tabs } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { belongsTo } from '../../lib/belongs';
import { useSeen } from '../../lib/recent';
import { api, ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { setPageTitle } from '../../lib/title';
import type { FieldDef } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { RecordForm } from '../../platform/RecordForm';
import { RecordHistory } from '../../platform/RecordPage';
import { Columns, Count, Facts, Head, MoreActions, Nothing, Notice, Page, Section, Side, Stages, Status, type Situation } from '../../ui/Page';
import { RecordFiles } from '../documents/files/RecordFiles';
import { MemberFacts } from '../members/Head';
import { AffectedMembers } from './AffectedMembers';
import { Due, FactSection, hasValue, StatusOf, TestData } from './CaseFacts';
import { EvidenceList, noticeName, PrivacyFacts, type StepButton } from './PrivacyCase';
import { AuditCharts } from './ChartAudits';
import { OutsideReports } from './OutsideReports';
import { ProgramParts } from './ProgramParts';
import { RequestItems } from './RequestItems';
import { RequestPapers } from './RequestPapers';
import { StepDialog, type Dialog } from './StepDialog';
import { PATHS, type CaseDetail, type Level, type OpenStep, type Register, type StepLine } from './types';
import '../../styles/compliance.css';

const SLUG: Record<string, Register> = { grievances: 'grievance', incidents: 'incident_report', privacy: 'privacy_incident', records: 'records_request', plans: 'corrective_plan', audits: 'chart_audit', holds: 'legal_hold', retention: 'retention_rule' };
/** The list this item came from. */
const listOf = (slug: string | undefined) => (['holds', 'retention', 'plans', 'audits'].includes(slug ?? '') ? `/compliance?view=program&tab=${slug}` : `/compliance?tab=${slug}`);
/** Each deadline, and the field that shows it was met. */
const DATES: Record<string, Array<[string, string]>> = {
  grievance: [['send_by', 'plan_filed_on'], ['appeal_by', 'plan_filed_on'], ['continue_by', 'continue_asked_on'], ['ack_due', 'acknowledged_on'], ['resolution_due', 'resolved_on'], ['hearing_by', 'next_level']],
  corrective_plan: [['due_on', 'closed_on']], chart_audit: [['due_on', 'completed_on']],
  privacy_incident: [['triage_due', 'triaged_at'], ['review_due', 'reviewed_on']],
  records_request: [['due_on', 'completed_on'], ['outer_due_on', 'completed_on']],
};
/** The parts written by steps, the latest work first. A part with nothing in it is not shown. */
const PARTS: Record<string, Array<{ label: string; fields: string[] }>> = {
  grievance: [
    { label: 'Decision', fields: ['outcome', 'resolved_on', 'resolved_by', 'plan_decision_id', 'notified_on', 'notified_method', 'resolution'] }, { label: 'Agency’s findings', fields: ['findings'] },
    { label: 'Sent to the health plan', fields: ['plan_filed_on', 'plan_filer', 'plan_method', 'plan_reference', 'plan_proof_id', 'consent_on', 'consent_file_id'] }, { label: 'Acknowledgment', fields: ['acknowledged_on', 'ack_method', 'ack_by'] },
  ],
  incident_report: [
    { label: 'Compliance review', fields: ['closed_on', 'compliance_note'] }, { label: 'Supervisor review', fields: ['supervisor_id', 'supervisor_at', 'supervisor_note'] },
  ],
  corrective_plan: [{ label: 'Result', fields: ['closed_on', 'closed_by', 'close_note'] }], chart_audit: [{ label: 'Result', fields: ['completed_on', 'score', 'summary'] }],
  records_request: [
    { label: 'Answer', fields: ['limit_decision', 'limit_since', 'limit_reason', 'limit_lifted_until', 'limit_lifted_reason', 'limit_ended_on', 'limit_end_how', 'limit_end_note'] }, { label: 'Second review', fields: ['second_review_on', 'second_reviewer', 'second_decision'] }, { label: 'Release', fields: ['delivery', 'released_at', 'released_by', 'packet_id', 'fee', 'fee_basis', 'disclosure_id', 'member_note'] }, { label: 'Denial', fields: ['denial_ground', 'denial_reason'] },
    { label: 'Correction', fields: ['amendment_decision', 'amendment_ground', 'amend_document_id', 'amend_attach', 'amendment_reason', 'disagreement_on', 'disagreement', 'rebuttal'] }, { label: 'Extension', fields: ['extended_on', 'extension_reason'] }, { label: 'Authority', fields: ['consent_id', 'legal_basis', 'basis_by'] }, { label: 'Papers', fields: ['written_request_id', 'benefits_proof_id'] },
  ],
};
const LATE: Record<string, string> = { due_on: 'The answer is late', outer_due_on: 'The legal limit has passed', send_by: 'It has not gone to the health plan', appeal_by: 'The time to appeal has passed', continue_by: 'The time to ask that services continue has passed', hearing_by: 'The time to ask for a state hearing has passed' };
/** Steps with a place of their own on the page, which stay out of the menu. */
const PLACED = new Set(['outside', 'containment', 'sessions', 'integration', 'evidence', 'delay_end']);

/** The stages this item goes through. One that ended another way, such as a withdrawn request, shows its status only. */
function stagesOf(object: string, r: Record<string, unknown>, all: Array<{ value: string; label: string }>, value: string) {
  if (['legal_hold', 'retention_rule', 'corrective_plan', 'chart_audit'].includes(object)) return null;
  let out = all;
  if (object === 'privacy_incident') {
    if (r.false_alarm === true || r.category === 'attempt_no_access') return null;
    const safe = r.phi_involved === 'no'; out = all.filter((o) => !(safe && ['assessment', 'notices'].includes(o.value)) && !(o.value === 'notices' && r.decision && r.decision !== 'breach'));
  }
  // The health plan's way and the agency's own way pass through different stages.
  if (object === 'grievance') { if (r.outcome === 'withdrawn') return null; const plan = r.handled_by === 'plan'; const beyond = value === 'next_level' || ((r.levels as unknown[] | null)?.length ?? 0) > 1; out = all.filter((o) => (plan ? !['acknowledged', 'under_review'].includes(o.value) && (o.value !== 'next_level' || beyond) : !['with_plan', 'next_level'].includes(o.value))); }
  if (object === 'incident_report') { out = all.filter((o) => o.value !== 'returned'); if (value === 'returned') value = 'draft'; }
  if (object === 'records_request') { if (['denied', 'withdrawn'].includes(value) || ['amendment', 'accounting', 'limit'].includes(String(r.kind))) return null; out = all.filter((o) => !['denied', 'withdrawn'].includes(o.value)); }
  const at = out.findIndex((o) => o.value === value); if (at < 0) return null;
  return { items: out.map((o) => ({ key: o.value, label: o.label })), at: at === out.length - 1 ? out.length : at };
}

export function CasePage() {
  const { slug, id } = useParams(); const object = SLUG[slug ?? '']; const [params, setParams] = useSearchParams();
  const navigate = useNavigate(); const client = useQueryClient(); const { message } = App.useApp();
  const { object: getObject, option, picklist, meta, can } = useMeta(); useSeen(object, id);
  const [dialog, setDialog] = useState<Dialog | null>(null); const [editing, setEditing] = useState(false); const [adding, setAdding] = useState(false); const [planning, setPlanning] = useState(false); const [allSteps, setAllSteps] = useState(false); const [busy, setBusy] = useState<string | null>(null);
  const key = ['compliance', 'case', object, id];
  const q = useQuery({ queryKey: key, queryFn: () => api<CaseDetail>(`/api/compliance/case/${object}/${id}`), enabled: Boolean(object && id) });
  const def = object ? getObject(object) : undefined; const d = q.data; const r = d?.record; const number = r?.number ? String(r.number) : '';
  useEffect(() => { if (def) setPageTitle([def.label, number].filter(Boolean).join(' ')); }, [def, number]);

  if (object && def && q.isLoading) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!object || !def || !d || !r) {
    const failed = q.error && !(q.error instanceof ApiError && [400, 403, 404].includes(q.error.status));
    return <Page><Head title={def?.label ?? 'Compliance'} back={{ to: '/compliance', label: 'Compliance' }} />{failed ? <Nothing title="This page could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : <Nothing title={`${def?.label ?? 'Page'} not found`} action={<Link to="/compliance"><Button>Compliance</Button></Link>}>It may have been removed, or your role cannot open it.</Nothing>}</Page>;
  }

  const reload = () => client.invalidateQueries({ queryKey: ['compliance'] });
  const save = async (step: OpenStep, values: Record<string, unknown>) => {
    const done = await api<{ go: string | null; detail: CaseDetail | null }>(`/api/compliance/case/${object}/${id}/${step.key}`, { json: values });
    if (done.detail) client.setQueryData(key, done.detail);
    void reload(); void message.success(`${step.label}: saved`);
    if (done.go) navigate(done.go); else if (!done.detail) navigate('/compliance');
  };
  const start = (step: OpenStep, label = step.label, initial: Record<string, unknown> = {}) => {
    // A step that asks nothing and warns of nothing is done at once: an empty question helps nobody.
    if (!step.asks.length && !step.warning && !step.danger) { setBusy(step.key); void save(step, {}).catch((e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Could not save. Try again.')).finally(() => setBusy(null)); return; }
    setDialog({ ...step, label, record: { object, id: r.id }, asks: step.asks.map((a) => (a.key in initial ? { ...a, initial: initial[a.key] } : a)), run: (values) => save(step, values) });
  };
  const next = d.steps.find((s) => s.primary && !s.danger); const privacy = object === 'privacy_incident';
  // Of the notices still to send, the one due first is the next step; the review waits in the menu.
  const waiting = privacy && r.decision === 'breach' && (d.affected ?? []).some((a) => !a.sent_on);
  const firstOut = privacy && d.steps.some((s) => s.key === 'outside') ? (d.outside ?? []).filter((n) => !n.sent_on && n.required && n.due).sort((a, b) => a.due!.localeCompare(b.due!))[0] : undefined;
  const outFirst = firstOut && (!waiting || !r.notice_due || firstOut.due! <= String(r.notice_due).slice(0, 10)) && ['notices', 'review'].includes(String(r.stage)) || (firstOut && firstOut.due! < agencyToday()) ? firstOut : undefined;
  const unsent = waiting && !outFirst; const main = unsent || outFirst ? undefined : next;
  const step: StepButton = (k, label, initial) => { const s = d.steps.find((x) => x.key === k); return s && s !== main ? <Button size="small" onClick={() => start(s, label, initial)}>{label ?? s.label}</Button> : null; };
  const others = d.steps.filter((s) => s !== main && !(privacy && PLACED.has(s.key)));
  const field = (k: string): FieldDef | undefined => def.fields.find((f) => f.key === k); const filled = (k: string) => hasValue(r, k);
  const stageKey = privacy ? 'stage' : 'status'; const list = field(stageKey)?.picklist ?? ''; const closed = Boolean(option(list, r[stageKey])?.closed);
  const stages = stagesOf(object, r, picklist(list)?.options ?? [], String(r[stageKey]));
  const editable = object === 'incident_report' ? ['draft', 'returned'].includes(String(r.status)) : object === 'retention_rule' || object === 'chart_audit' ? false : object === 'corrective_plan' ? !closed && d.manages : object === 'legal_hold' ? !closed && can('compliance.legal_hold') : !closed;
  const today = agencyToday(); const now = new Date().toISOString(); const levels = object === 'grievance' ? (r.levels as Level[] | null) ?? [] : [];
  const dates = (DATES[object] ?? []).filter(([due]) => filled(due)).map(([due, met]) => ({ f: field(due)!, on: String(r[due]), met: closed || filled(met) || r.outcome === 'withdrawn' || (met === 'next_level' && levels.length > 1) })).filter((x, _i, all) => !(x.f.key === 'outer_due_on' && all[0]?.on === x.on));
  const late = dates.filter((x) => !x.met && (x.f.type === 'datetime' ? x.on < now : x.on.slice(0, 10) < today));
  const reports = closed ? [] : (d.reports ?? []).filter((x) => x.needed && !x.made_at && x.due); const person = field('assigned_to') ?? (object === 'corrective_plan' || object === 'chart_audit' ? field('assignee_id') : undefined); const lines = [...((r.steps as StepLine[] | null) ?? [])].reverse(); const addenda = (r.addenda as Array<{ at: string; by_name: string; text: string }> | null) ?? [];
  const link = { grievance: 'grievance_id', incident_report: 'incident_report_id', privacy_incident: 'privacy_incident_id', corrective_plan: 'plan_id', chart_audit: 'chart_audit_id' }[object as string]; const planLink = object === 'corrective_plan' ? undefined : link;
  const memberId = r.member_id ? String(r.member_id) : null; const setTab = (k: string) => setParams(k === 'details' ? {} : { tab: k }, { replace: true });

  // A limit on sharing: whom it is about, in force or not. That is what everybody who opens it wants to know.
  const limit = object === 'records_request' && r.kind === 'limit'; const limited = limit ? r._labels?.limit_organization_id ?? r._labels?.limit_contact_id ?? r._labels?.limit_payer_id ?? (r.limit_name ? String(r.limit_name) : null) : null; const holds = limit && r.limit_decision === 'agreed' && !r.limit_ended_on; const aside = holds && r.limit_lifted_until && String(r.limit_lifted_until) > now;
  const kinds = ((r.limit_kinds as string[] | null) ?? []).map((k) => option('disclosure_category', k)?.label ?? k); const care = [r.limit_care_from && `from ${formatDate(r.limit_care_from)}`, r.limit_care_to && `to ${formatDate(r.limit_care_to)}`].filter(Boolean).join(' ');
  // What is in the way, said once: late notices by name, everything else by its deadline.
  const overdue = privacy && !closed ? (d.outside ?? []).filter((n) => !n.sent_on && n.required && n.due && (n.at ? n.at < now : n.due < today)) : [];
  const membersLate = privacy && r.decision === 'breach' && !closed && Boolean(r.notice_due) && String(r.notice_due).slice(0, 10) < today && (d.affected ?? []).some((a) => !a.sent_on); const pausedUntil = d.clocks?.find((c) => c.paused_until)?.paused_until;
  const situations: Array<Situation | false | null | undefined> = [
    privacy && r.ongoing === true && !closed && { tone: 'bad', title: 'Information is still exposed', why: 'Record what stopped it as soon as it is contained.' },
    membersLate && { tone: 'bad', title: 'Member notices are late', why: `They were due ${formatDate(r.notice_due)}.` },
    ...overdue.map((n): Situation => ({ tone: 'bad', title: `Notice to ${noticeName(n, option('privacy_notice_to', n.to)?.label)} is late`, why: `It was due ${n.at ? formatDateTime(n.at) : formatDate(n.due)}.` })),
    ...reports.filter((x) => x.due! < now).map((x): Situation => ({ tone: 'bad', title: `The report to ${x.to ?? 'the agency that takes mandated reports'} is late`, why: `It was due ${formatDateTime(x.due)}.` })),
    // A records request has our own date and the limit in the law: only the one that matters most is said.
    ...(object === 'records_request' ? late.slice(-1) : late).filter((x) => !(d.problem && ['appeal_by', 'resolution_due'].includes(x.f.key))).map((x): Situation => ({ tone: 'bad', title: LATE[x.f.key] ?? `${x.f.label.replace(/ due$| date$/i, '')} is late`, why: `It was due ${x.f.type === 'datetime' ? formatDateTime(x.on) : formatDate(x.on)}.` })),
    d.license?.problem && (d.items ?? []).some((i) => i.asked_by && !i.decided_at && i.reviewer_id === meta.user.id) ? { tone: 'bad', title: 'You cannot decide on these records now', why: d.license.problem } : null,
    d.problem ? { tone: 'warn', title: d.problem } : null,
    holds ? { tone: 'info', title: `Do not share with ${limited ?? 'this recipient'}`, why: `${r.limit_who === 'health_plan' ? (care ? `Care ${care}` : 'All care') : kinds.length ? kinds.join(', ') : 'Everything'}. Since ${formatDate(r.limit_since)}.` } : null,
    aside ? { tone: 'warn', title: `Allowed for an emergency until ${formatDateTime(r.limit_lifted_until)}`, why: String(r.limit_lifted_reason ?? '') } : null,
    r.status === 'returned' && r.return_reason ? { tone: 'warn', title: 'Returned for changes', why: String(r.return_reason) } : null,
    pausedUntil ? { tone: 'info', title: `Notices are paused until ${formatDate(pausedUntil)}`, why: 'Law enforcement asked for a delay.' } : null,
  ];

  const actions: ReactNode = (
    <Section title="Corrective actions" count={d.linked.actions.length} extra={d.manages && !closed && <Button size="small" onClick={() => setAdding(true)}>Add corrective action</Button>}>
      {d.linked.actions.length === 0 ? <p className="cp-quiet">No corrective actions</p> : <DataTable rowKey="id" pagination={false} dataSource={d.linked.actions} opens={{ to: (a) => recordPath('corrective_action', a.id) }} cards={['Due date', 'Status']} columns={[
        { title: 'Corrective action', dataIndex: 'action', render: (v: string) => <strong>{v}</strong> }, { title: 'Assigned to', dataIndex: 'assignee' },
        { title: 'Due date', dataIndex: 'due_on', render: (v: string | null, a) => <Due on={v} done={a.status !== 'open'} /> }, { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusOf list="corrective_status" value={v} /> },
      ]} />}
    </Section>
  );
  const plans: ReactNode = d.linked.plans.length > 0 && (
    <Section title="Corrective action plans" count={d.linked.plans.length}><DataTable rowKey="id" pagination={false} dataSource={d.linked.plans} opens={{ to: (a) => `${PATHS.corrective_plan}/${a.id}` }} cards={['Due date', 'Status']} columns={[
      { title: 'Plan', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Person in charge', dataIndex: 'assignee' }, { title: 'Due date', dataIndex: 'due_on', render: (v: string | null, a) => <Due on={v} done={a.status !== 'open'} /> }, { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusOf list="corrective_plan_status" value={v} /> },
    ]} /></Section>
  );
  const of = { def, record: r }; const part = (p: { label: string; fields: string[] }) => <FactSection key={p.label} title={p.label} {...of} fields={p.fields} />;
  const details = (
    <>
      {limit && part(PARTS.records_request![0]!)}
      {privacy ? <PrivacyFacts detail={d} def={def} step={step} toMembers={() => setTab('affected')} /> : <>
        {object === 'records_request' ? <FactSection title="Request" {...of} fields={['kind', 'received_on', 'requester', ...def.sections.flatMap((s) => s.fields)].filter((k, i, all) => all.indexOf(k) === i && k !== 'member_id' && !(k === 'format' && r.kind !== 'copies') && !(k === 'limit_who' && limited))} /> : def.sections.map((s) => <FactSection key={s.key} title={s.label} {...of} fields={s.fields.filter((k) => k !== 'member_id')} />)}
        {object === 'records_request' && <RequestPapers record={r} />}
        {levels.length > 1 && <Section title="Appeal levels"><DataTable rowKey={(l) => `${l.level}${l.filed_on}`} pagination={false} dataSource={levels} opens={null} cards={['Asked for', 'Decided', 'Outcome']} columns={[
          { title: 'Level', dataIndex: 'level', render: (v: string) => <strong>{option('appeal_level', v)?.label ?? v}</strong> }, { title: 'Asked for', dataIndex: 'filed_on', render: formatDate }, { title: 'Reference', dataIndex: 'reference' },
          { title: 'Decided', dataIndex: 'decided_on', render: (v: string | null) => (v ? formatDate(v) : 'Not yet') }, { title: 'Outcome', dataIndex: 'outcome', render: (v: string | null) => <StatusOf list="grievance_outcome" value={v} /> },
        ]} /></Section>}
        {(PARTS[object] ?? []).filter((p) => !(p.label === 'Release' && ['amendment', 'limit'].includes(String(r.kind))) && !(limit && p.label === 'Answer')).map(part)}
      </>}
      {object === 'incident_report' && <OutsideReports detail={d} step={step} />}
      {(object === 'legal_hold' || object === 'retention_rule') && <ProgramParts object={object} detail={d} />}
      {addenda.length > 0 && <Section title="Addenda" count={addenda.length}>{addenda.map((a) => <div key={a.at} className="cp-text"><h3>{a.by_name}, {formatDateTime(a.at)}</h3><p>{a.text}</p></div>)}</Section>}
      {object === 'grievance' && d.linked.appeals.length > 0 && <Section title="Appeals" count={d.linked.appeals.length}><DataTable rowKey="id" pagination={false} dataSource={d.linked.appeals} opens={{ to: (a) => `${PATHS.grievance}/${a.id}` }} columns={[
        { title: 'Appeal', dataIndex: 'number', render: (v: string) => <strong>{v}</strong> }, { title: 'Received', dataIndex: 'received_on', render: formatDate }, { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusOf list="grievance_status" value={v} /> },
      ]} /></Section>}
      {link && (d.linked.actions.length > 0 || (d.manages && !closed)) && actions}
      {plans}
    </>
  );
  const tabs = [
    ...(object === 'chart_audit' ? [{ key: 'charts', label: 'Charts', children: <AuditCharts id={r.id} /> }] : []),
    ...(object === 'records_request' && d.items?.length ? [{ key: 'items', label: <>Records<Count n={d.items.length} /></>, children: <RequestItems detail={d} onDone={reload} /> }] : []),
    { key: 'details', label: 'Details', children: details },
    ...(privacy && d.manages && r.category !== 'attempt_no_access' ? [{ key: 'affected', label: <>Members affected<Count n={d.affected?.length ?? 0} /></>, children: <AffectedMembers detail={d} onDone={reload} /> }, { key: 'evidence', label: 'Evidence', children: <EvidenceList detail={d} step={step} /> }] : []),
    { key: 'files', label: 'Files', children: <RecordFiles object={object} id={r.id} label={number || String(r.record_kind ?? '')} /> },
    { key: 'history', label: 'History', children: <RecordHistory object={object} id={r.id} /> },
  ];
  const tab = tabs.some((t) => t.key === params.get('tab')) ? params.get('tab')! : tabs[0]!.key;
  const menu = [
    ...(editable ? [{ key: 'edit', label: 'Edit', onClick: () => setEditing(true) }] : []), ...(planLink && d.manages && r.status !== 'draft' ? [{ key: 'plan', label: 'Start corrective action plan', onClick: () => setPlanning(true) }] : []), ...others.filter((s) => !s.danger).map((s) => ({ key: s.key, label: s.label, onClick: () => start(s) })),
    ...(others.some((s) => s.danger) ? [{ type: 'divider' as const }, ...others.filter((s) => s.danger).map((s) => ({ key: s.key, label: s.label, danger: true, onClick: () => start(s) }))] : []),
  ];
  const kind = object === 'grievance' && r.kind === 'appeal' ? 'Appeal' : limit ? 'Limit on sharing' : def.label; const title = object === 'retention_rule' ? String(r.record_kind) : object === 'legal_hold' ? String(r.matter) : object === 'corrective_plan' || object === 'chart_audit' ? String(r.name) : `${kind} ${number}`;
  return (
    <Page cards sheet>
      <Head title={title} back={belongsTo(r, can) ?? { to: listOf(slug), label: def.plural }}
        status={<>{limit && r.limit_decision ? (r.limit_ended_on ? <Status tone="none">Ended</Status> : <StatusOf list="limit_decision" value={r.limit_decision} />) : <StatusOf list={list} value={r[stageKey]} />}{r.priority === 'expedited' && !closed && <> <Status tone="bad">Expedited</Status></>}{r.practice === true && <> <Status tone="info">Practice</Status></>} <AfterOutage object={object} record={r} /> <TestData /></>}
        about={memberId ? <span className="pg-who"><Link to={recordPath('member', memberId)}>{r._labels?.member_id ?? 'Member'}</Link><MemberFacts id={memberId} /></span> : ['legal_hold', 'corrective_plan'].includes(object) ? <span>{number}</span> : object === 'chart_audit' ? <span>{[number, `${r.reviewed ?? 0} of ${r.charts ?? 0} charts reviewed`, r.score !== null && r.score !== undefined && `${r.score}% met`].filter(Boolean).join(', ')}</span> : object === 'retention_rule' ? <span>{String(r.includes ?? '')}</span> : privacy ? <span>{[option('privacy_category', r.category)?.label, r.severity && `Severity ${option('privacy_severity', r.severity)?.label}`].filter(Boolean).join(', ')}</span> : undefined}
        actions={<><MoreActions items={menu} />{main && <Button type="primary" loading={busy === main.key} onClick={() => start(main)}>{main.label}</Button>}{outFirst && <Button type="primary" onClick={() => start(d.steps.find((s) => s.key === 'outside')!, 'Record outside notice', { line: outFirst.key })}>Record notice to {noticeName(outFirst, option('privacy_notice_to', outFirst.to)?.label)}</Button>}{unsent && !closed && tab !== 'affected' && <Button type="primary" onClick={() => setTab('affected')}>Record member notices</Button>}</>} />
      <Notice of={situations} />
      <Columns side={<>
        {(dates.some((x) => !x.met) || reports.length > 0 || (d.clocks?.length ?? 0) > 0) && <Side title="Deadlines"><dl className="cp-clocks l-grid l-g16 l-m0">
          {dates.filter((x) => !x.met).map(({ f, on, met }) => <div key={f.key}><dt>{f.label}</dt><dd><Due on={on} done={met} words={f.type === 'datetime' ? formatDateTime(on) : undefined} />{f.key.startsWith('due') && r.due_basis ? <small>{String(r.due_basis)}</small> : null}</dd></div>)}
          {reports.map((x) => <div key={x.key}><dt>Report to {x.to}</dt><dd><Due on={x.due} words={formatDateTime(x.due)} />{x.basis && <small>{x.basis}</small>}{!x.confirmed && <Status tone="warn">Not confirmed</Status>}</dd></div>)}
          {(d.clocks ?? []).map((c) => <div key={c.key}><dt>{c.label}</dt><dd><Due on={c.due} done={closed || Boolean(r.decision && r.decision !== 'breach')} /><small>{c.basis}</small>{!c.confirmed && <Status tone="warn">Not confirmed</Status>}</dd></div>)}
        </dl></Side>}
        {d.terms && r.handled_by === 'plan' && <Side title={d.terms.name}><Facts items={[
          d.terms.phone && ['Member services', <a key="p" href={`tel:${d.terms.phone}`}>{formatPhone(d.terms.phone)}</a>], d.terms.web && ['Grievance page', <a key="w" href={d.terms.web} target="_blank" rel="noreferrer">Open</a>], d.terms.address && ['Mail', <span key="a" className="l-preline">{d.terms.address}</span>],
          ['Source', <span key="s">{d.terms.source ?? 'None'}{!d.terms.confirmed && <> <Status tone="warn">Not confirmed</Status></>}</span>],
        ]} /></Side>}
        {d.request && <Side title="Records for the appeal"><Link to={`${PATHS.records_request}/${d.request.id}`}>{d.request.number}</Link> <StatusOf list="records_status" value={d.request.status} /></Side>}
        {object !== 'retention_rule' && <Side title="People"><Facts items={[
          object === 'grievance' && ['Decided by', r.handled_by === 'plan' ? r._labels?.payer_id ?? 'Health plan' : 'Agency'], object === 'legal_hold' && ['Placed by', <FieldValue key="b" field={field('placed_by')!} record={r} />], person && [person.label, r[person.key] ? <FieldValue key="a" field={person} record={r} /> : 'Unassigned'], Boolean(r.created_by) && !['legal_hold', 'retention_rule'].includes(object) && ['Entered by', r._labels?.created_by ?? <FieldValue key="c" field={{ key: 'created_by', label: '', type: 'user' }} record={r} />],
          d.runbook && ['Runbook', <Link key="r" to={recordPath('policy', d.runbook.id)}>{d.runbook.name}</Link>],
        ]} /></Side>}
        {(d.contacts ?? []).length > 0 && !closed && <Side title="Incident contacts"><Facts items={d.contacts!.map((c) => [c.role, <span key={c.phone}>{c.name}, <a href={`tel:${c.phone}`}>{formatPhone(c.phone)}</a>{c.email && <>, <a href={`mailto:${c.email}`}>{c.email}</a></>}</span>])} /></Side>}
        {lines.length > 0 && <Side title="Steps taken"><ol className="cp-steps l-grid l-g12">{(allSteps ? lines : lines.slice(0, 1)).map((l) => <li key={l.at}><b>{l.label}</b><small>{l.by_name}, {formatDateTime(l.at)}</small>{l.note && <p>{l.note}</p>}</li>)}</ol>{!allSteps && lines.length > 1 && <Button type="link" size="small" className="cp-more" onClick={() => setAllSteps(true)}>Show {lines.length - 1} earlier</Button>}</Side>}
      </>}>
        {stages && <Stages label="Status" items={stages.items} at={stages.at} />}
        <Tabs activeKey={tab} onChange={setTab} destroyOnHidden items={tabs} />
      </Columns>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} ai={{ place: 'compliance' }} />}
      <RecordForm object={object} open={editing} record={r} onClose={() => setEditing(false)} onSaved={() => void reload()} />
      {planLink && <RecordForm object="corrective_plan" open={planning} title="Start corrective action plan" defaults={{ [planLink]: r.id, source: { grievance: 'grievance', incident_report: 'incident', privacy_incident: 'privacy', chart_audit: 'chart_audit' }[object as string] }} defaultLabels={{ [planLink]: number }} onClose={() => setPlanning(false)} onSaved={(made) => { void reload(); if (made?.id) navigate(`${PATHS.corrective_plan}/${made.id}`); }} />}
      {link && <RecordForm object="corrective_action" open={adding} defaults={{ [link]: r.id }} defaultLabels={{ [link]: number }} onClose={() => setAdding(false)} onSaved={() => void reload()} />}
    </Page>
  );
}
