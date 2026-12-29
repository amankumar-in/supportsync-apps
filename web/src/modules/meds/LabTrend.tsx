// How one test has moved over time: the chart of one person's measurements (ui/TimeChart), with every value under it. A value that is not a number is not drawn.
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, Skeleton } from 'antd';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { TimeChart } from '../../ui/TimeChart';
import { Nothing } from '../../ui/Page';
import { line, Newest } from '../clinical/chart/kit';
import { ResultFlag } from './results';
import '../../styles/orders-member.css';

interface Point { id: string; value: string; unit: string | null; reference_range: string | null; flag: string; day: string }
/** A plain number only: "<5" and "positive" are listed and not drawn. */
const numeric = (v: string) => (/^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : null);

export function LabTrend({ memberId, test, onClose }: { memberId: string; test: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['orders', 'trend', memberId, test], queryFn: () => api<{ rows: Point[] }>(`/api/orders/trend/${memberId}?test=${encodeURIComponent(test)}`) }); const rows = q.data?.rows ?? []; const unit = rows.at(-1)?.unit ?? null;
  // Values in another unit are left off the line, so that two scales never share one axis.
  const points = rows.filter((r) => (r.unit ?? null) === unit).flatMap((r) => { const value = numeric(r.value); return value === null ? [] : [{ on: r.day, value }]; });
  return (
    <Modal open title={unit ? `${test}, ${unit}` : test} footer={null} width={640} onCancel={onClose}>
      {q.isLoading ? <Skeleton active /> : q.error ? <Nothing title="The results could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : <>
        {points.length > 1 && <div className="ss-gap-bottom"><TimeChart label={`${test} over time`} height={200} words={(v) => String(Number(v.toFixed(2)))} lines={[{ name: unit ? `${test}, ${unit}` : test, points }]} /></div>}
        <div className="or-trend">{rows.length ? <Newest label={`${test}, every result`} first={8} items={[...rows].reverse().map((r) => ({ key: r.id, day: r.day, past: true, title: <span className="mhl-name">{[r.value, r.unit].filter(Boolean).join(' ')}<ResultFlag flag={r.flag} /></span>, note: line(formatDate(r.day), r.reference_range && `normal ${r.reference_range}`) }))} /> : <p className="mhl-none">No results</p>}</div>
      </>}
    </Modal>
  );
}
