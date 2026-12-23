// On the member chart: every form given to this member, newest first, with scores and alerts, the
// latest result for each screening tool, and starting a new one.
import { FileAddOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Segmented, Space, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import type { ResponseRow } from '../api';
import { CATEGORY_LABELS } from '../builder/defs';
import { LoadError, SeverityTag } from '../shared';
import { getAssessmentSource } from '../../planforms/api';
import { PlanFormsCard } from '../../planforms/PlanFormsCard';
import { StartFormModal } from './StartForm';
import { TransitionCard } from '../screening/TransitionCard';
import { ReassessmentCard } from '../screening/ReassessmentCard';
import { NeedsCard } from '../screening/NeedsCard';
import { RiskCard } from '../screening/RiskCard';
import { MeasuresCard } from '../screening/MeasuresCard';
import { DataTable, useRowOpens } from '../../../platform/DataTable';

export function MemberAssessmentsTab({ member }: { member?: RecordRow }) {
  const rowOpens = useRowOpens<ResponseRow>();
  const { can } = useMeta();
  const [start, setStart] = useState(false);
  const [category, setCategory] = useState('all');
  const memberId = member?.id ? String(member.id) : undefined;
  const q = useQuery({ queryKey: ['records', 'form_response', 'member', memberId], queryFn: () => listRecords('form_response', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 200 }), enabled: Boolean(memberId) });
  // Where the member's plan has its own assessment form, that form is the assessment and is asked once.
  const source = useQuery({ queryKey: ['assessment-source', memberId], queryFn: () => getAssessmentSource({ memberId }), enabled: Boolean(memberId) });
  const planIsAssessment = source.data?.source === 'plan';
  const planForm = useQuery({ queryKey: ['records', 'plan_form', 'assessment', memberId], queryFn: () => listRecords('plan_form', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'form_kind', op: 'eq', value: 'assessment' }, { field: 'status', op: 'not_in', value: ['superseded', 'cancelled'] }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 1 }), enabled: Boolean(memberId) && planIsAssessment && can('plan_form.view') });
  const latest = planForm.data?.records[0];
  const rows = useMemo(() => ((q.data?.records ?? []) as unknown as ResponseRow[]).filter((r) => category === 'all' || r.category === category), [q.data, category]);
  const latestByTool = useMemo(() => {
    const map = new Map<string, ResponseRow>();
    for (const r of (q.data?.records ?? []) as unknown as ResponseRow[]) if (r.category === 'instrument' && r.status !== 'draft' && !map.has(r.form_key)) map.set(r.form_key, r);
    return [...map.values()];
  }, [q.data]);
  if (!memberId) return null;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <div className="cl-member-forms">
      {planIsAssessment && source.data?.episodeId && (
        <div className="cl-plan-assessment">
          <Alert type="info" showIcon title={`${source.data.planName} comprehensive assessment`} description={latest ? `Clinical approval: ${latest.review_status === 'approved' ? 'Approved' : latest.review_status === 'pending' ? 'Pending review' : latest.review_status === 'returned' ? 'Returned' : 'Not submitted'} · Billing readiness: ${latest.billing_status === 'ready' ? 'Ready' : latest.billing_status === 'not_ready' ? 'Not ready' : 'Not reviewed'} · Plan acceptance: ${latest.rejected_at ? 'Rejected by the plan' : latest.acknowledged_at ? 'Received by the plan' : latest.sent_at ? 'Submitted, no answer recorded' : 'Not submitted'}` : source.data.done ? `Completed: ${source.data.done.number}` : undefined} />
          <PlanFormsCard subject={{ episodeId: source.data.episodeId }} kinds={['assessment']} title="Comprehensive assessment" />
        </div>
      )}
      {latestByTool.length > 0 && (
        <div className="cl-latest-tools">
          {latestByTool.map((r) => (
            <Card key={r.form_key} size="small" hoverable {...rowOpens(r, { to: (x) => `/forms/responses/${x.id}` })} className="cl-latest-tool ss-opens">
              <Typography.Text type="secondary">{r.form_name}</Typography.Text>
              <div className="cl-latest-score"><strong className="ss-num">{r.total_score ?? r.outcome ?? '—'}</strong>{r.score_band && <span>{r.score_band}</span>}</div>
              <Typography.Text type="secondary" className="cl-muted">{formatDate(r.administered_on)}</Typography.Text>
            </Card>
          ))}
        </div>
      )}
      <Space wrap className="cl-toolbar">
        <Segmented value={category} onChange={(v) => setCategory(String(v))} options={[{ value: 'all', label: 'All' }, ...Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'note_template').map(([value, label]) => ({ value, label }))]} />
        <span className="ss-toolbar-spacer" />
        {can('form_response.create') && <Button type="primary" icon={<FileAddOutlined />} onClick={() => setStart(true)}>Start form</Button>}
      </Space>
      <DataTable opens={{ to: (r) => `/forms/responses/${r.id}` }}
        size="small" rowKey="id" loading={q.isLoading} dataSource={rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 760 }} locale={{ emptyText: 'No forms' }}
        columns={[
          { title: 'Form', key: 'f', render: (_, r: ResponseRow) => <Link className="ss-row-link" to={`/forms/responses/${r.id}`}>{r.form_name}</Link> },
          { title: 'Date administered', key: 'd', render: (_, r: ResponseRow) => formatDate(r.administered_on) },
          { title: 'Result', key: 's', render: (_, r: ResponseRow) => (r.total_score !== null && r.total_score !== undefined ? <span><strong className="ss-num">{r.total_score}</strong> {r.score_band}</span> : r.outcome ?? '') },
          { title: 'Alerts', key: 'a', render: (_, r: ResponseRow) => (r.alerts?.length ? <Space size={4} wrap>{r.alerts.slice(0, 2).map((a) => <SeverityTag key={a.key} severity={a.severity} />)}</Space> : null) },
          { title: 'Status', key: 'st', render: (_, r: ResponseRow) => <Space size={4}><Tag>{({ draft: 'In progress', completed: 'Completed', signed: 'Signed', amended: 'Amended' } as Record<string, string>)[r.status] ?? r.status}</Tag>{r.fill_source === 'member' && !r.verified && r.status !== 'draft' && <Tag color="orange">Member-reported</Tag>}</Space> },
        ]}
      />
      <div className="ss-gap-top">
        <NeedsCard memberId={memberId} />
        <ReassessmentCard memberId={memberId} />
        <MeasuresCard memberId={memberId} />
        <TransitionCard memberId={memberId} />
        <RiskCard memberId={memberId} />
      </div>
      {start && <StartFormModal open hideKeys={planIsAssessment ? ['ecm_comprehensive_assessment'] : undefined} memberId={memberId} memberName={member?._name as string | undefined} onClose={() => setStart(false)} />}
    </div>
  );
}
