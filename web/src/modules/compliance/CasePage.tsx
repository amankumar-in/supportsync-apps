// One page for a grievance, incident report, privacy incident or records request: what happened, what is due, and the
// next step as the one primary button. Precedent: the case file in RLDatix and Symplr (facts on the left, dates and
// history on the right) and MRO's release-of-information worklist for the records list.
import { ArrowLeftOutlined, DownOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Col, Descriptions, Dropdown, Result, Row, Skeleton, Tabs, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { setPageTitle } from '../../lib/title';
import type { FieldDef } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { RecordForm } from '../../platform/RecordForm';
import { RecordHistory } from '../../platform/RecordPage';
import { RecordFiles } from '../documents/files/RecordFiles';
import { AffectedMembers } from './AffectedMembers';
import { RequestItems } from './RequestItems';
import { StepDialog, type Dialog } from './StepDialog';
import { PATHS, type CaseDetail, type OpenStep, type Register, type StepLine } from './types';

const SLUG: Record<string, Register> = { grievances: 'grievance', incidents: 'incident_report', privacy: 'privacy_incident', records: 'records_request' };
const STAGE: Record<string, string> = { privacy_incident: 'stage' };
const DATES: Record<string, Array<[string, string]>> = {
  grievance: [['ack_due', 'acknowledged_on'], ['resolution_due', 'notified_on']],
  incident_report: [['outside_due', 'outside_reported_at']],
  privacy_incident: [['triage_due', 'triaged_at'], ['notice_due', ''], ['review_due', 'reviewed_on']],
  records_request: [['due_on', 'completed_on'], ['outer_due_on', 'completed_on']],
};
/** The parts written by steps, in the order the work happens. A part with nothing in it is not shown. */
const PARTS: Record<string, Array<{ label: string; fields: string[] }>> = {
  grievance: [
    { label: 'Acknowledgment', fields: ['acknowledged_on', 'ack_method', 'ack_by'] }, { label: 'Review', fields: ['findings'] },
    { label: 'Resolution', fields: ['outcome', 'resolved_on', 'resolved_by', 'resolution', 'notified_on', 'notified_method'] }, { label: 'Health plan', fields: ['payer_id', 'plan_filed_on', 'plan_method', 'plan_reference'] },
  ],
  incident_report: [
    { label: 'Supervisor review', fields: ['supervisor_note', 'supervisor_id', 'supervisor_at'] }, { label: 'Outside report', fields: ['mandated_report', 'outside_report', 'outside_agency', 'outside_due_basis', 'outside_reported_at', 'outside_reference'] },
    { label: 'Compliance review', fields: ['compliance_note', 'assigned_to', 'closed_on'] },
  ],
  privacy_incident: [
    { label: 'Triage', fields: ['severity', 'triaged_at', 'part2'] }, { label: 'Containment', fields: ['containment', 'contained_on'] },
    { label: 'Risk assessment', fields: ['risk_information', 'risk_information_level', 'risk_recipient', 'risk_recipient_level', 'risk_acquired', 'risk_acquired_level', 'risk_mitigation', 'risk_mitigation_level'] },
    { label: 'Breach decision', fields: ['decision', 'decided_by', 'decided_at', 'decision_reason'] }, { label: 'Law enforcement delay', fields: ['delay_until', 'delay_basis'] },
    { label: 'Post-incident review', fields: ['root_cause', 'lessons', 'reviewed_on'] },
  ],
  records_request: [
    { label: 'Authority', fields: ['consent_id', 'legal_basis', 'basis_by'] }, { label: 'Extension', fields: ['extended_on', 'extension_reason'] },
    { label: 'Amendment', fields: ['amendment_decision', 'amendment_reason', 'disagreement'] }, { label: 'Release', fields: ['delivery', 'released_at', 'released_by', 'packet_id', 'fee', 'fee_basis', 'disclosure_id', 'member_note', 'denial_reason'] },
    { label: 'Second review', fields: ['second_review_on', 'second_reviewer', 'second_decision'] },
  ],
};

export function CasePage() {
  const { slug, id } = useParams();
  const object = SLUG[slug ?? ''];
  const navigate = useNavigate(); const client = useQueryClient(); const { message } = App.useApp();
  const { object: getObject, option } = useMeta();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const key = ['compliance', 'case', object, id];
  const q = useQuery({ queryKey: key, queryFn: () => api<CaseDetail>(`/api/compliance/case/${object}/${id}`), enabled: Boolean(object && id) });
  const def = object ? getObject(object) : undefined; const d = q.data; const r = d?.record;
  const number = r?.number ? String(r.number) : '';
  useEffect(() => { if (def) setPageTitle([def.label, number].filter(Boolean).join(' ')); }, [def, number]);

  if (!object || !def) return <Result status="404" title="Page not found" extra={<Link to="/compliance"><Button type="primary">Back to compliance</Button></Link>} />;
  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (!d || !r) return <Result status={q.error instanceof ApiError && q.error.status === 403 ? '403' : '404'} title={`${def.label} not found`} extra={<Link to="/compliance"><Button type="primary">Back to compliance</Button></Link>} />;

  const reload = () => client.invalidateQueries({ queryKey: ['compliance'] });
  const run = (step: OpenStep): Dialog => ({
    ...step,
    run: async (values) => {
      const done = await api<{ go: string | null; detail: CaseDetail | null }>(`/api/compliance/case/${object}/${id}/${step.key}`, { json: values });
      if (done.detail) client.setQueryData(key, done.detail);
      void reload(); void message.success(`${step.label}: saved`);
      if (done.go) navigate(done.go); else if (!done.detail) navigate('/compliance');
    },
  });
  const start = (step: OpenStep) => setDialog(run(step));
  const main = d.steps.find((s) => s.primary && !s.danger); const others = d.steps.filter((s) => s !== main);
  const field = (k: string): FieldDef | undefined => def.fields.find((f) => f.key === k);
  const filled = (k: string) => { const v = r[k]; return !(v === null || v === undefined || v === '' || v === false || v === 'undecided' || (Array.isArray(v) && !v.length)); };
  const stageKey = STAGE[object] ?? 'status'; const stage = option(field(stageKey)?.picklist, r[stageKey]);
  const closed = Boolean(stage?.closed);
  const editable = object === 'incident_report' ? ['draft', 'returned'].includes(String(r.status)) : !closed;
  const show = (fields: string[]) => <Descriptions size="small" layout="vertical" colon={false} column={{ xs: 1, sm: 2 }} items={fields.map(field).filter((f): f is FieldDef => Boolean(f)).map((f) => ({ key: f.key, label: f.label, span: f.type === 'textarea' ? 'filled' as const : 1, children: <FieldValue field={f} record={r} /> }))} />;
  const today = agencyToday();
  const dates = (DATES[object] ?? []).filter(([due]) => filled(due)).map(([due, done]) => { const at = String(r[due]).slice(0, 10); return { f: field(due)!, overdue: !closed && !(done && filled(done)) && at < today }; });
  const person = field(object === 'corrective_action' ? 'assignee_id' : 'assigned_to');
  const lines = [...((r.steps as StepLine[] | null) ?? [])].reverse();
  const addenda = (r.addenda as Array<{ at: string; by_name: string; text: string }> | null) ?? [];
  const link = { grievance: 'grievance_id', incident_report: 'incident_report_id', privacy_incident: 'privacy_incident_id' }[object as string];

  const facts = (
    <>
      {def.sections.map((s) => <section key={s.key} className="cp-part"><Typography.Title level={5}>{s.label}</Typography.Title>{show(s.fields.filter((k) => filled(k) || field(k)?.required))}</section>)}
      {(PARTS[object] ?? []).filter((p) => p.fields.some(filled)).map((p) => <section key={p.label} className="cp-part"><Typography.Title level={5}>{p.label}</Typography.Title>{show(p.fields.filter(filled))}</section>)}
      {addenda.length > 0 && <section className="cp-part"><Typography.Title level={5}>Addenda</Typography.Title>{addenda.map((a) => <div key={a.at} className="cp-addendum"><Typography.Text type="secondary">{a.by_name}, {formatDateTime(a.at)}</Typography.Text><div className="ss-longtext">{a.text}</div></div>)}</section>}
    </>
  );
  const actions = (
    <>
      {d.manages && !closed && <div className="cp-bar"><Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>New corrective action</Button></div>}
      <DataTable rowKey="id" size="small" pagination={false} dataSource={d.linked.actions} opens={{ to: (a) => recordPath('corrective_action', a.id) }} locale={{ emptyText: 'No corrective actions' }} scroll={{ x: 'max-content' }} columns={[
        { title: 'Corrective action', dataIndex: 'action', render: (v: string) => <strong>{v}</strong> }, { title: 'Assigned to', dataIndex: 'assignee' },
        { title: 'Due date', dataIndex: 'due_on', render: (v: string | null, a) => <>{formatDate(v)} {v && v < today && a.status === 'open' && <Tag color="red">Overdue</Tag>}</> },
        { title: 'Status', dataIndex: 'status', render: (v: string) => { const o = option('corrective_status', v); return <Tag color={o?.color === 'default' ? undefined : o?.color}>{o?.label ?? v}</Tag>; } },
      ]} />
    </>
  );
  const appeals = <DataTable rowKey="id" size="small" pagination={false} dataSource={d.linked.appeals} opens={{ to: (a) => `${PATHS.grievance}/${a.id}` }} locale={{ emptyText: 'No appeals' }} columns={[
    { title: 'Appeal', dataIndex: 'number', render: (v: string) => <strong>{v}</strong> }, { title: 'Received date', dataIndex: 'received_on', render: formatDate }, { title: 'Status', dataIndex: 'status', render: (v: string) => option('grievance_status', v)?.label ?? v },
  ]} />;

  return (
    <div className="ss-page ss-record">
      <header className="ss-record-head">
        <div className="ss-record-title">
          <Tooltip title={`Back to ${def.plural.toLowerCase()}`}><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back" onClick={() => navigate(`/compliance?tab=${slug}`)} /></Tooltip>
          <div>
            <Typography.Text type="secondary" className="ss-record-kind">{object === 'grievance' && r.kind === 'appeal' ? 'Appeal' : def.label}</Typography.Text>
            <Typography.Title level={3} className="ss-page-title">{number} <Tag color={stage?.color === 'default' ? undefined : stage?.color}>{stage?.label}</Tag>{r.practice === true && <Tag color="purple">Practice exercise</Tag>}{r.priority === 'expedited' && <Tag color="red">Expedited</Tag>}</Typography.Title>
          </div>
        </div>
        <div className="ss-record-actions">
          {(others.length > 0 || editable) && (
            <Dropdown trigger={['click']} menu={{ items: [
              ...(editable ? [{ key: 'edit', icon: <EditOutlined />, label: 'Edit', onClick: () => setEditing(true) }] : []),
              ...others.map((s) => ({ key: s.key, label: s.label, danger: s.danger, onClick: () => start(s) })),
            ] }}><Button>More <DownOutlined /></Button></Dropdown>
          )}
          {main && <Button type="primary" onClick={() => start(main)}>{main.label}</Button>}
        </div>
      </header>
      {d.problem && <Alert type="warning" showIcon title={d.problem} className="ss-gap-bottom" />}
      {r.return_reason && r.status === 'returned' ? <Alert type="warning" showIcon title={`Returned: ${String(r.return_reason)}`} className="ss-gap-bottom" /> : null}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <Card className="ss-record-card">
            <Tabs items={[
              ...(object === 'records_request' && d.items?.length ? [{ key: 'items', label: `Records (${d.items.length})`, children: <RequestItems detail={d} onDone={reload} /> }] : []),
              { key: 'details', label: 'Details', children: facts },
              ...(object === 'privacy_incident' && d.manages ? [{ key: 'affected', label: `Members affected (${d.affected?.length ?? 0})`, children: <AffectedMembers detail={d} onDone={reload} /> }] : []),
              ...(link ? [{ key: 'actions', label: `Corrective actions (${d.linked.actions.length})`, children: actions }] : []),
              ...(object === 'grievance' && d.linked.appeals.length ? [{ key: 'appeals', label: `Appeals (${d.linked.appeals.length})`, children: appeals }] : []),
              { key: 'files', label: 'Files', children: <RecordFiles object={object} id={r.id} label={number} /> },
              { key: 'history', label: 'History', children: <RecordHistory object={object} id={r.id} /> },
            ]} />
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          <Card className="ss-record-card" title="Dates and people">
            <dl className="cp-side">
              {dates.map(({ f, overdue }) => <div key={f.key}><dt>{f.label}</dt><dd><FieldValue field={f} record={r} /> {overdue && <Tag color="red">Overdue</Tag>}</dd></div>)}
              {filled('due_basis') && <div><dt>Deadline source</dt><dd>{String(r.due_basis)}</dd></div>}
              {person && <div><dt>{person.label}</dt><dd><FieldValue field={person} record={r} /></dd></div>}
              {(d.outside ?? []).map((n, i) => <div key={`${n.to}${i}`}><dt>Notice to {option('privacy_notice_to', n.to)?.label ?? n.to}</dt><dd>{n.sent_on ? `Sent ${formatDate(n.sent_on)}` : n.due ? <>Due {formatDate(n.due)} {n.due < today && <Tag color="red">Overdue</Tag>}</> : 'Not sent'}</dd></div>)}
            </dl>
          </Card>
          <Card className="ss-record-card ss-gap-top" title="Steps">
            {lines.length === 0 ? <Typography.Text type="secondary">No steps recorded</Typography.Text> : <Timeline items={lines.map((l) => ({ key: l.at, content: <><strong>{l.label}</strong><div><Typography.Text type="secondary">{l.by_name}, {formatDateTime(l.at)}</Typography.Text></div>{l.note && <div className="ss-longtext">{l.note}</div>}</> }))} />}
          </Card>
        </Col>
      </Row>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} ai={{ place: 'compliance' }} />}
      <RecordForm object={object} open={editing} record={r} onClose={() => setEditing(false)} onSaved={() => void reload()} />
      {link && <RecordForm object="corrective_action" open={adding} defaults={{ [link]: r.id }} defaultLabels={{ [link]: number }} onClose={() => setAdding(false)} onSaved={() => void reload()} />}
    </div>
  );
}
