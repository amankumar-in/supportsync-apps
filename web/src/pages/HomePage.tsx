import { ArrowRightOutlined } from '@ant-design/icons';
import { Card, Col, Empty, List, Progress, Row, Skeleton, Statistic, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { Link } from 'react-router';
import { formatDate } from '../lib/format';
import { useMeta } from '../lib/meta';
import { useAggregate, useRecords } from '../lib/records';
import type { Filter } from '../lib/types';
import { recordPath } from '../platform/FieldValue';

function CountCard({ object, title, filters, to }: { object: string; title: string; filters: Filter[]; to: string }) {
  const { data, isLoading } = useAggregate(object, { filters });
  return (
    <Link to={to} className="ss-card-link">
      <Card hoverable size="small"><Statistic title={title} value={data?.rows[0]?.value ?? 0} loading={isLoading} /></Card>
    </Link>
  );
}

function Breakdown({ object, field, title }: { object: string; field: string; title: string }) {
  const { object: getObject, option } = useMeta();
  const def = getObject(object)!;
  const { data, isLoading } = useAggregate(object, { groupBy: [field] });
  const picklist = def.fields.find((f) => f.key === field)?.picklist;
  const total = data?.rows.reduce((sum, r) => sum + r.value, 0) ?? 0;
  return (
    <Card title={title} size="small" extra={<Link to={`/o/${object}`}>Open <ArrowRightOutlined /></Link>} className="ss-home-card">
      {isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : !total ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`No ${def.plural.toLowerCase()} yet`} /> : (
        <div className="ss-breakdown">
          {data!.rows.map((row) => {
            const opt = option(picklist, row.groups[0]);
            return (
              <div className="ss-breakdown-row" key={String(row.groups[0])}>
                <span className="ss-breakdown-label">{opt?.label ?? row.groups[0] ?? 'Not set'}</span>
                <Progress percent={Math.round((row.value / total) * 100)} showInfo={false} size="small" />
                <span className="ss-num">{row.value}</span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function HomePage() {
  const { meta, can, object: getObject } = useMeta();
  const hour = dayjs().hour();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const canTasks = can('task.view') && Boolean(getObject('task'));
  const tasks = useRecords('task', { filters: [{ field: 'assignee_id', op: 'in', value: ['me'] }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 8 }, canTasks);
  const today = dayjs().format('YYYY-MM-DD');
  const show = (key: string) => can(`${key}.view`) && Boolean(getObject(key));

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">{greeting}, {meta.user.name.split(' ')[0]}</Typography.Title>
          <Typography.Text type="secondary">{dayjs().format('dddd, MMMM D, YYYY')} · {meta.agency.name}</Typography.Text>
        </div>
      </header>
      <Row gutter={[16, 16]}>
        {canTasks && <Col xs={12} md={6}><CountCard object="task" title="My open tasks" to="/tasks" filters={[{ field: 'assignee_id', op: 'in', value: ['me'] }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }]} /></Col>}
        {canTasks && <Col xs={12} md={6}><CountCard object="task" title="My overdue tasks" to="/tasks" filters={[{ field: 'assignee_id', op: 'in', value: ['me'] }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }, { field: 'due_date', op: 'relative', value: 'past' }]} /></Col>}
        {show('referral') && <Col xs={12} md={6}><CountCard object="referral" title="Referrals to review" to="/o/referral" filters={[{ field: 'status', op: 'in', value: ['new', 'in_review', 'waiting'] }]} /></Col>}
        {show('episode') && <Col xs={12} md={6}><CountCard object="episode" title="Members enrolled" to="/o/episode" filters={[{ field: 'stage', op: 'in', value: ['enrolled'] }]} /></Col>}
        {show('lead') && <Col xs={12} md={6}><CountCard object="lead" title="Open leads" to="/o/lead" filters={[{ field: 'status', op: 'in', value: ['new', 'attempting', 'contacted', 'qualified'] }]} /></Col>}
        {show('authorization') && <Col xs={12} md={6}><CountCard object="authorization" title="Authorizations ending in 30 days" to="/o/authorization" filters={[{ field: 'status', op: 'in', value: ['approved'] }, { field: 'end_date', op: 'relative', value: 'next_30_days' }]} /></Col>}
        {show('service_line') && <Col xs={12} md={6}><CountCard object="service_line" title="Charges on hold" to="/o/service_line" filters={[{ field: 'status', op: 'in', value: ['held'] }]} /></Col>}
        {show('claim') && <Col xs={12} md={6}><CountCard object="claim" title="Claims rejected" to="/o/claim" filters={[{ field: 'status', op: 'in', value: ['rejected'] }]} /></Col>}
      </Row>
      <Row gutter={[16, 16]} className="ss-gap-top">
        {canTasks && (
          <Col xs={24} lg={12}>
            <Card title="My next tasks" size="small" extra={<Link to="/tasks">All tasks <ArrowRightOutlined /></Link>} className="ss-home-card">
              {tasks.isLoading ? <Skeleton active /> : !tasks.data?.records.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing waiting on you" /> : (
                <List
                  size="small" dataSource={tasks.data.records}
                  renderItem={(task) => (
                    <List.Item extra={task.due_date ? <Tag color={String(task.due_date) < today ? 'red' : String(task.due_date) === today ? 'gold' : undefined}>{String(task.due_date) < today ? 'Overdue · ' : ''}{formatDate(task.due_date)}</Tag> : null}>
                      <Link to={recordPath('task', task.id)}>{String(task.subject)}</Link>
                    </List.Item>
                  )}
                />
              )}
            </Card>
          </Col>
        )}
        {show('episode') && <Col xs={24} lg={12}><Breakdown object="episode" field="stage" title="Episodes by stage" /></Col>}
        {show('referral') && <Col xs={24} lg={12}><Breakdown object="referral" field="status" title="Referrals by status" /></Col>}
        {show('lead') && <Col xs={24} lg={12}><Breakdown object="lead" field="status" title="Leads by status" /></Col>}
        {show('opportunity') && <Col xs={24} lg={12}><Breakdown object="opportunity" field="stage" title="Opportunities by stage" /></Col>}
        {show('claim') && <Col xs={24} lg={12}><Breakdown object="claim" field="status" title="Claims by status" /></Col>}
      </Row>
    </div>
  );
}
