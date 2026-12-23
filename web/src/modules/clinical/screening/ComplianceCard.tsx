// Reassessments and care plan reviews that are due, each with where its date comes from.
import { WarningOutlined } from '@ant-design/icons';
import { Card, Space, Tag, Typography } from 'antd';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { useClinical } from '../api';
import { Loadable, MemberLink } from '../shared';

interface Item { kind: 'reassessment' | 'plan_review'; id: string; member_id: string; member: string; title: string; due: string; overdue: boolean; source: string }

export function ComplianceCard() {
  const q = useClinical<{ items: Item[] }>(['assessment-compliance'], '/assessment-compliance');
  return (
    <Card size="small" title="Reassessments and plan reviews due" className="ss-gap-bottom">
      <Loadable query={q} isEmpty={(d) => d.items.length === 0} empty={<Typography.Text type="secondary">No reassessments or plan reviews due</Typography.Text>}>
        {(d) => (
          <DataTable opens={{ to: (r: Item) => (r.kind === 'plan_review' ? `/care-plans/${r.id}` : `/forms/responses/${r.id}`) }} size="small" rowKey={(r: Item) => r.id} dataSource={d.items} pagination={{ pageSize: 10, hideOnSinglePage: true }}
            columns={[
              { title: 'Member', key: 'm', render: (_, r: Item) => <MemberLink id={r.member_id} name={r.member} /> },
              { title: 'Item', key: 't', render: (_, r: Item) => r.title },
              { title: 'Due', key: 'd', render: (_, r: Item) => <Space>{formatDate(r.due)}{r.overdue && <Tag color="red" icon={<WarningOutlined />}>Overdue</Tag>}</Space> },
              { title: 'Source', key: 's', render: (_, r: Item) => r.source },
            ]} />
        )}
      </Loadable>
    </Card>
  );
}
