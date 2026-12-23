// How one test has moved over time: the chart of one person's measurements (ui/TimeChart), with the values in a table under it. Values that are not numbers stay in the table.
import { useQuery } from '@tanstack/react-query';
import { Modal, Skeleton } from 'antd';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { TimeChart } from '../../ui/TimeChart';
import { StatusTag } from '../foster/CaseFrame';

interface Point { id: string; value: string; unit: string | null; reference_range: string | null; flag: string; day: string }
/** A plain number only: "<5" and "positive" are shown in the table and not drawn. */
const numeric = (v: string) => (/^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : null);

export function LabTrend({ memberId, test, onClose }: { memberId: string; test: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['orders', 'trend', memberId, test], queryFn: () => api<{ rows: Point[] }>(`/api/orders/trend/${memberId}?test=${encodeURIComponent(test)}`) }); const rows = q.data?.rows ?? []; const unit = rows.at(-1)?.unit ?? null;
  // Values in another unit are left off the line, so that two scales never share one axis.
  const points = rows.filter((r) => (r.unit ?? null) === unit).flatMap((r) => { const value = numeric(r.value); return value === null ? [] : [{ on: r.day, value }]; });
  return (
    <Modal open title={unit ? `${test}, ${unit}` : test} footer={null} width={640} onCancel={onClose}>
      {q.isLoading ? <Skeleton active /> : <>
        {points.length > 1 && <div className="ss-gap-bottom"><TimeChart label={`${test} over time`} height={200} words={(v) => String(Number(v.toFixed(2)))} lines={[{ name: unit ? `${test}, ${unit}` : test, points }]} /></div>}
        <DataTable<Point> rowKey="id" size="small" opens={null} dataSource={[...rows].reverse()} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'No results' }} columns={[{ title: 'Date', render: (_, r) => <strong>{formatDate(r.day)}</strong> }, { title: 'Result', render: (_, r) => [r.value, r.unit].filter(Boolean).join(' ') }, { title: 'Flag', render: (_, r) => <StatusTag list="lab_flag" value={r.flag} /> }, { title: 'Reference range', dataIndex: 'reference_range' }]} />
      </>}
    </Modal>
  );
}
