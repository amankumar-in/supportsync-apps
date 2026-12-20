// The first tab of a member's chart: one page with what a care manager needs before a visit. Active
// problems, medications, allergies, latest vitals and screening results, alerts, consents, hospital
// stays, the next appointment and recent notes, each linking to its full section.
import { AlertOutlined, CalendarOutlined, FileTextOutlined, MedicineBoxOutlined, SafetyCertificateOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Card, Col, Empty, List, Row, Space, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { useChart } from '../api';
import { LoadError, PickTag, SeverityTag } from '../shared';

export function SummaryTab({ member }: { member: RecordRow }) {
  const navigate = useNavigate();
  const { can } = useMeta();
  const memberId = String(member.id);
  const chart = useChart(memberId);
  const notes = useQuery({ queryKey: ['records', 'note', 'summary', memberId], enabled: can('note.view'), queryFn: () => api<{ records: RecordRow[] }>('/api/o/note/query', { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 5 } }).then((r) => r.records) });
  const appts = useQuery({ queryKey: ['cal', 'member-appointments', memberId], enabled: can('calendar_event.view'), queryFn: () => api<{ next: Record<string, unknown> | null; upcoming: Array<Record<string, unknown>> }>(`/api/calendar/members/${memberId}/appointments`) });
  if (chart.isLoading) return <Card loading />;
  if (chart.error || !chart.data) return <LoadError error={chart.error} onRetry={() => void chart.refetch()} />;
  const c = chart.data;
  const goTab = (key: string) => navigate(`?tab=${key}`);
  const latest = c.vitals.latest;
  return (
    <div className="cl-summary">
      {c.flags.length > 0 && (
        <Alert type="warning" showIcon icon={<AlertOutlined />} className="ss-gap-bottom" title="Alerts from screenings"
          description={<ul className="cl-flag-list">{c.flags.map((f, i) => <li key={i}><SeverityTag severity={f.severity} /> {f.message ?? f.label ?? f.flag}{f.form_name ? <Typography.Text type="secondary"> · {f.form_name}{f.on ? `, ${formatDate(f.on)}` : ''}</Typography.Text> : null}</li>)}</ul>} />
      )}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card size="small" title="Problems and diagnoses" extra={<a onClick={() => goTab('chart-health')}>All</a>}>
            {c.problems.active.length ? <List size="small" dataSource={c.problems.active.slice(0, 8)} renderItem={(p) => <List.Item><Space size={6} wrap><strong className="ss-num">{String(p.code ?? '')}</strong>{String(p.description ?? '')}{Boolean(p.is_primary) && <Tag color="blue">Primary</Tag>}</Space></List.Item>} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="None recorded." />}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title={<span><MedicineBoxOutlined /> Medications</span>} extra={<a onClick={() => goTab('chart-health')}>All</a>}>
            {c.medications.active.length ? <List size="small" dataSource={c.medications.active.slice(0, 8)} renderItem={(m) => <List.Item><span><strong>{String(m.name ?? '')}</strong> <Typography.Text type="secondary">{[m.dose, m.frequency].filter(Boolean).join(', ')}</Typography.Text></span>{m.adherence ? <PickTag list="med_adherence" value={m.adherence} /> : null}</List.Item>} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="None recorded." />}
          </Card>
        </Col>
        <Col xs={24} md={12} lg={8}>
          <Card size="small" title={<span><WarningOutlined /> Allergies</span>}>
            {c.allergies.list.length ? <Space size={[4, 4]} wrap>{c.allergies.list.map((a) => <Tag key={String(a.id)} color="red">{String(a.allergen)}{a.reaction ? `: ${String(a.reaction)}` : ''}</Tag>)}</Space> : <Typography.Text type={c.allergies.noKnownAllergies ? 'success' : 'warning'}>{c.allergies.noKnownAllergies ? 'No known allergies' : 'Not recorded yet'}</Typography.Text>}
          </Card>
        </Col>
        <Col xs={24} md={12} lg={8}>
          <Card size="small" title="Latest vital signs" extra={latest ? <Typography.Text type="secondary">{formatDate(latest.taken_at)}</Typography.Text> : null}>
            {latest ? (
              <dl className="cl-mini-facts">
                {latest.systolic ? <div><dt>Blood pressure</dt><dd>{String(latest.systolic)}/{String(latest.diastolic ?? '?')}</dd></div> : null}
                {latest.weight_lb ? <div><dt>Weight</dt><dd>{String(latest.weight_lb)} lb</dd></div> : null}
                {latest.bmi ? <div><dt>BMI</dt><dd>{String(latest.bmi)}</dd></div> : null}
                {latest.a1c ? <div><dt>A1c</dt><dd>{String(latest.a1c)}%</dd></div> : null}
                {latest.pulse ? <div><dt>Pulse</dt><dd>{String(latest.pulse)}</dd></div> : null}
              </dl>
            ) : <Typography.Text type="secondary">No readings yet.</Typography.Text>}
          </Card>
        </Col>
        <Col xs={24} md={12} lg={8}>
          <Card size="small" title={<span><CalendarOutlined /> Next appointment</span>} extra={<a onClick={() => goTab('appointments')}>All</a>}>
            {appts.data?.next ? <span><strong>{formatDateTime(appts.data.next.start_at)}</strong><div className="cl-muted">{String(appts.data.next.title ?? '')}{(appts.data.next._labels as Record<string, string> | undefined)?.staff_id ? ` with ${(appts.data.next._labels as Record<string, string>).staff_id}` : ''}</div></span> : <Typography.Text type="secondary">Nothing booked.</Typography.Text>}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="Screening results" extra={<a onClick={() => goTab('chart-assessments')}>All</a>}>
            {c.screenings.length ? <List size="small" dataSource={c.screenings.slice(0, 6)} renderItem={(s) => <List.Item actions={[<a key="o" onClick={() => navigate(`/forms/responses/${s.id}`)}>Open</a>]}><span><strong>{s.form_name}</strong> <Typography.Text type="secondary">{formatDate(s.administered_on)}</Typography.Text></span><span className="ss-num">{s.total_score ?? s.outcome ?? ''} {s.score_band ?? ''}</span></List.Item>} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No screenings yet." />}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title={<span><FileTextOutlined /> Recent notes</span>} extra={<a onClick={() => goTab('chart-notes')}>All</a>}>
            {notes.data?.length ? <List size="small" dataSource={notes.data} renderItem={(n) => <List.Item actions={[<a key="o" onClick={() => navigate(`/notes/${n.id}`)}>Open</a>]}><span><strong>{formatDate(n.service_date)}</strong> <PickTag list="note_type" value={n.type} /></span><PickTag list="note_status" value={n.status} /></List.Item>} /> : <Typography.Text type="secondary">{can('note.view') ? 'No notes yet.' : 'Your role cannot see notes.'}</Typography.Text>}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title={<span><SafetyCertificateOutlined /> Consents</span>} extra={<a onClick={() => goTab('chart-consents')}>All</a>}>
            {c.consents.length ? <List size="small" dataSource={c.consents.slice(0, 6)} renderItem={(k) => <List.Item><span>{String(k._name ?? k.type ?? 'Consent')}</span><Space size={4}><PickTag list="consent_status" value={k.status} />{k.expires_on ? <Typography.Text type="secondary">until {formatDate(k.expires_on)}</Typography.Text> : null}</Space></List.Item>} /> : <Typography.Text type="warning">No consents on file.</Typography.Text>}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="Hospital and ER stays" extra={<a onClick={() => goTab('chart-health')}>All</a>}>
            {c.transitions.length ? <List size="small" dataSource={c.transitions.slice(0, 4)} renderItem={(t) => <List.Item><span><PickTag list="transition_type" value={t.type} /> {String(t.facility ?? '')}</span><Typography.Text type="secondary">{formatDate(t.admit_date)}{t.discharge_date ? ` – ${formatDate(t.discharge_date)}` : ''}</Typography.Text></List.Item>} /> : <Typography.Text type="secondary">None recorded.</Typography.Text>}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
