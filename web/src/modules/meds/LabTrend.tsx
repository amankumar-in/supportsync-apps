// How one test has moved over time: a thin line with the values in a table beside it. Values that are not numbers stay in the table.
import { useQuery } from '@tanstack/react-query';
import { Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { StatusTag } from '../foster/CaseFrame';

interface Point { id: string; value: string; unit: string | null; reference_range: string | null; flag: string; day: string }
const W = 560; const H = 200; const L = 44; const R = 12; const T = 12; const B = 26;
/** A plain number only: "<5" and "positive" are shown in the table and not drawn. */
const numeric = (v: string) => (/^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : null);

export function LabTrend({ memberId, test, onClose }: { memberId: string; test: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['orders', 'trend', memberId, test], queryFn: () => api<{ rows: Point[] }>(`/api/orders/trend/${memberId}?test=${encodeURIComponent(test)}`) }); const rows = q.data?.rows ?? []; const unit = rows.at(-1)?.unit ?? null; const [on, setOn] = useState<number | null>(null);
  // Values in another unit are left off the line, so that two scales never share one axis.
  const points = rows.filter((r) => (r.unit ?? null) === unit).flatMap((r) => { const y = numeric(r.value); return y === null ? [] : [{ ...r, y, x: Date.parse(r.day) }]; });
  const low = Math.min(...points.map((p) => p.y)); const high = Math.max(...points.map((p) => p.y)); const pad = (high - low || Math.abs(high) || 1) * 0.15; const min = low - pad; const max = high + pad; const first = points[0]?.x ?? 0; const span = (points.at(-1)?.x ?? 0) - first || 1;
  const x = (v: number) => L + ((v - first) / span) * (W - L - R); const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B); const hit = on === null ? null : points[on]; const nearest = (e: React.PointerEvent<SVGSVGElement>) => { const box = e.currentTarget.getBoundingClientRect(); const at = ((e.clientX - box.left) / box.width) * W; setOn(points.reduce((best, p, i) => (Math.abs(x(p.x) - at) < Math.abs(x(points[best]!.x) - at) ? i : best), 0)); };
  return (
    <Modal open title={unit ? `${test}, ${unit}` : test} footer={null} width={640} onCancel={onClose}>
      {q.isLoading ? <Skeleton active /> : <>
        {points.length > 1 && <div className="rx-trend"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${test} over time`} onPointerMove={nearest} onPointerLeave={() => setOn(null)}>
          {[low, (low + high) / 2, high].filter((v, i, all) => all.indexOf(v) === i).map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="rx-grid" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{Number(v.toFixed(2))}</text></g>)}
          <text x={L} y={H - 6}>{formatDate(points[0]!.day)}</text><text x={W - R} y={H - 6} textAnchor="end">{formatDate(points.at(-1)!.day)}</text>
          {hit && <line x1={x(hit.x)} x2={x(hit.x)} y1={T} y2={H - B} className="rx-cross" />}<polyline points={points.map((p) => `${x(p.x)},${y(p.y)}`).join(' ')} className="rx-line" />{points.map((p, i) => <circle key={p.id} cx={x(p.x)} cy={y(p.y)} r={i === on ? 6 : 4} className="rx-dot" />)}
        </svg><p className="rx-tip" aria-live="polite">{hit ? `${formatDate(hit.day)}: ${hit.value}${unit ? ` ${unit}` : ''}` : ' '}</p></div>}
        <DataTable<Point> rowKey="id" size="small" opens={null} dataSource={[...rows].reverse()} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'No results' }} columns={[{ title: 'Date', render: (_, r) => <strong>{formatDate(r.day)}</strong> }, { title: 'Result', render: (_, r) => [r.value, r.unit].filter(Boolean).join(' ') }, { title: 'Flag', render: (_, r) => <StatusTag list="lab_flag" value={r.flag} /> }, { title: 'Reference range', dataIndex: 'reference_range' }]} />
      </>}
    </Modal>
  );
}
