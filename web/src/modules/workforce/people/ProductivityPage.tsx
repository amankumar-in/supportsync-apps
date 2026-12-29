// Staff › Productivity. Follows the Epic and Salesforce manager productivity views: one row per person and measure
// with the actual figure against the target for the week or month, and the targets managers set below it.
import { Button, Input, Select, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { RecordsCard } from '../../billing/RecordsCard';
import { Loading, usePick, useRefreshOnSave } from './helpers';
import { PeopleFrame, PersonCell, useWorkforce } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Nothing, Status } from '../../../ui/Page';
import { RecordForm } from '../../../platform/RecordForm';
import { Icon } from '../../../ui/Icon';

interface Row { target_id: string; user_id: string; name: string; role: string; metric: string; period: string; target: number; actual: number | null; percent: number | null; from: string; personal: boolean }
interface Data { today: string; monthStart: string; weekStart: string; rows: Row[]; targets: number; canManage: boolean }

export function Productivity() {
  const pick = usePick();
  const data = useWorkforce<Data>('productivity');
  const [q, setQ] = useState('');
  const [role, setRole] = useState<string>();
  const [metric, setMetric] = useState<string>();
  const [period, setPeriod] = useState<string>();
  const [adding, setAdding] = useState(false);
  useRefreshOnSave('productivity_target');
  return (
    <PeopleFrame>
      <Loading query={data}>
        {(d) => {
          const roles = [...new Set(d.rows.map((r) => r.role))].sort();
          const metrics = [...new Set(d.rows.map((r) => r.metric))];
          const shown = d.rows.filter((r) => (!role || r.role === role) && (!metric || r.metric === metric) && (!period || r.period === period) && (!q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase())));
          const columns: ColumnsType<Row> = [
            { title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, r) => <PersonCell person={{ user_id: r.user_id, name: r.name }} sub={r.role} /> },
            { title: 'Measure', key: 'm', sorter: (a, b) => pick('wf_target_metric', a.metric).localeCompare(pick('wf_target_metric', b.metric)), render: (_, r) => pick('wf_target_metric', r.metric) },
            { title: 'Period', key: 'p', responsive: ['md'], render: (_, r) => <span>{pick('wf_target_period', r.period)}<Typography.Text type="secondary"> · from {formatDate(r.from)}</Typography.Text></span> },
            { title: 'Target', dataIndex: 'target', align: 'right', sorter: (a, b) => a.target - b.target, render: (v, r) => <span>{v}{r.personal ? <span className="wf-tag-gap"><Status tone="none">Personal</Status></span> : null}</span> },
            { title: 'Actual', key: 'a', align: 'right', sorter: (a, b) => (a.actual ?? -1) - (b.actual ?? -1), render: (_, r) => (r.actual === null ? <Typography.Text type="secondary">Not available</Typography.Text> : r.actual) },
            { title: 'Percent of target', key: 'pc', align: 'right', defaultSortOrder: 'ascend', sorter: (a, b) => (a.percent ?? 9999) - (b.percent ?? 9999), render: (_, r) => (r.percent === null ? '' : `${r.percent}%`) },
          ];
          // Without one target there is nothing to measure: said once, with the one step that starts it.
          if (!d.targets) return <>
            <Nothing sign="target" title="No productivity targets" action={d.canManage && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add target</Button>}>A target is how much of one kind of work a role or a person should do in a week or a month.{d.canManage ? '' : ' Whoever manages staff sets them.'}</Nothing>
            <RecordForm object="productivity_target" open={adding} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void data.refetch(); }} />
          </>;
          return (
            <div className="wf-stack l-flex l-col l-g16">
              <div className="wf-filters">
                <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} />
                <Select allowClear placeholder="Role" aria-label="Role" value={role} onChange={setRole} options={roles.map((r) => ({ value: r, label: r }))} />
                <Select allowClear placeholder="Measure" aria-label="Measure" value={metric} onChange={setMetric} options={metrics.map((m) => ({ value: m, label: pick('wf_target_metric', m) }))} />
                <Select allowClear placeholder="Period" aria-label="Period" value={period} onChange={setPeriod} options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
              </div>
              <DataTable<Row> opens={null} rowKey={(r) => `${r.target_id}${r.user_id}`} size="middle" columns={columns} dataSource={shown} pagination={shown.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No productivity rows' }} cards={[]} scroll={{ x: 'max-content' }} />
              {d.canManage && <RecordsCard object="productivity_target" title="Targets" columns={['metric', 'period', 'target', 'role', 'user_id', 'effective_from', 'effective_to']} empty="No targets" addText="Add target" />}
            </div>
          );
        }}
      </Loading>
    </PeopleFrame>
  );
}
