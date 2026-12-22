// One order from signature to reviewed result.
import { PrinterOutlined } from '@ant-design/icons';
import { App, Button, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError, download } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { CaseFrame, Side, StatusTag } from '../foster/CaseFrame';
import { LabTrend } from './LabTrend';
import { ResultDrawer, ReviewDrawer } from './ResultForms';
import { labelOf, type Item, type OrderDetail, type Result } from './types';

const AREA = { path: (id: string) => `/api/orders/${id}`, home: '/orders', homeName: 'orders and results' };
export function OrderPage() {
  const { message } = App.useApp(); const { personName } = useMeta(); const [open, setOpen] = useState<'result' | 'review' | null>(null); const [trend, setTrend] = useState<string | null>(null); const [old, setOld] = useState(false);
  const file = (path: string) => void download(path).catch((e: unknown) => message.error(e instanceof ApiError ? e.message : 'The download failed. Please try again.'));
  return <CaseFrame<OrderDetail> object="clinical_order" area={AREA} back="/orders">{(d) => {
    const r = d.record; const items = (r.items as Item[] | null) ?? []; const answers = (r.answers as Array<{ question: string; answer: string }> | null) ?? []; const diagnoses = (r.diagnoses as Array<{ id: string; code: string | null; description: string }> | null) ?? []; const results = d.results.filter((x) => old || !x.replaced_by_id); const due = r.due_on && String(r.due_on).slice(0, 10) < agencyToday() && !['completed', 'cancelled', 'final', 'corrected'].includes(String(r.status));
    return {
      title: String(r.summary ?? r.number), noEdit: true,
      actions: [...(!['unsigned', 'cancelled'].includes(String(r.status)) ? [{ key: 'req', icon: <PrinterOutlined />, label: 'Print requisition', onClick: () => file(`/api/orders/${r.id}/requisition`) }] : []), ...(r.collected_at ? [{ key: 'labels', icon: <PrinterOutlined />, label: 'Print specimen labels', onClick: () => file(`/api/orders/${r.id}/labels`) }] : [])],
      tabs: [{ key: 'order', label: 'Order', children: <>
        <section className="cp-part"><div className="cp-report-head"><Typography.Title level={5}>Results</Typography.Title><Space wrap>{d.results.some((x) => x.replaced_by_id) && <Button size="small" type="link" onClick={() => setOld(!old)}>{old ? 'Hide earlier results' : 'Show earlier results'}</Button>}{d.can_result && <Button size="small" onClick={() => setOpen('result')}>{['final', 'corrected', 'completed'].includes(String(r.status)) ? 'Enter corrected result' : 'Enter result'}</Button>}{d.can_review && <Button size="small" type="primary" onClick={() => setOpen('review')}>{d.signs ? 'Review result' : 'Record provider review'}</Button>}</Space></div>
          <DataTable<Result> rowKey="id" size="small" dataSource={results} opens={{ run: (x) => setTrend(x.test_name) }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No results' }} columns={[{ title: 'Test', render: (_, x) => <strong>{x.test_name}</strong> }, { title: 'Result', render: (_, x) => <span className="cp-why">{[x.value, x.unit].filter(Boolean).join(' ')}</span> }, { title: 'Flag', render: (_, x) => <StatusTag list="lab_flag" value={x.flag} /> }, { title: 'Reference range', dataIndex: 'reference_range' }, { title: 'Date', render: (_, x) => formatDate(x.collected_on ?? x.resulted_on) }, { title: 'Status', render: (_, x) => (x.replaced_by_id ? <Tag>Replaced</Tag> : <StatusTag list="result_status" value={x.result_status} />) }]} />
          {results.filter((x) => x.review === 'reviewed').slice(0, 1).map((x) => <p key={x.id} className="ss-gap-top">{d.outside && x.review_comment?.startsWith('Reviewed by') ? 'Recorded by' : 'Reviewed by'} {x.reviewer}, {formatDateTime(x.reviewed_at)}.{x.review_comment ? <><br />{x.review_comment}</> : null}<br />{x.released_at ? `Shared with the member ${formatDateTime(x.released_at)}.` : x.withheld_reason ? `Not shared with the member: ${x.withheld_reason}` : ''}</p>)}</section>
        <section className="cp-part"><Typography.Title level={5}>Tests or items</Typography.Title><ul>{items.map((i) => <li key={i.name}>{i.name}{i.code ? ` (${i.code})` : ''}</li>)}</ul>{Boolean(r.reason) && <p>Reason: {String(r.reason)}</p>}{diagnoses.length > 0 && <p>Diagnoses: {diagnoses.map((x) => [x.code, x.description].filter(Boolean).join(' ')).join(', ')}</p>}{answers.map((a) => <p key={a.question}>{a.question} <strong>{a.answer}</strong></p>)}</section>
        {d.next_orders.length > 0 && <section className="cp-part"><Typography.Title level={5}>Orders from this standing order</Typography.Title><DataTable rowKey="id" size="small" dataSource={d.next_orders} opens={{ to: (x) => `/orders/${x.id}` }} pagination={false} columns={[{ title: 'Number', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Order date', render: (_, x) => formatDate(x.ordered_on) }, { title: 'Status', render: (_, x) => <StatusTag list="order_status" value={x.status} /> }]} /></section>}
        {open === 'result' && <ResultDrawer detail={d} onClose={() => setOpen(null)} />}{open === 'review' && <ReviewDrawer detail={d} onClose={() => setOpen(null)} />}{trend && <LabTrend memberId={String(r.member_id)} test={trend} onClose={() => setTrend(null)} />}
      </> }],
      side: <>
        <Side label="Member"><Link to={`/o/member/${String(r.member_id)}?tab=orders`}>{labelOf(r, 'member_id')}</Link></Side><Side label="Type"><StatusTag list="order_type" value={r.type} /></Side><Side label="Priority"><StatusTag list="order_priority" value={r.priority} /></Side><Side label="Ordering provider">{String(r.ordering_name ?? '')}</Side><Side label="Order date">{formatDate(r.ordered_on)}</Side><Side label="Signed">{r.signed_at ? `${personName(r.signed_by)}, ${formatDateTime(r.signed_at)}` : null}</Side>
        <Side label="Due">{r.due_on ? <>{formatDate(r.due_on)} {due && <Tag color="red">Overdue</Tag>}</> : null}</Side><Side label="Responsible staff">{personName(r.responsible_id)}</Side><Side label="Lab or supplier">{String(r.performer_name ?? '')}</Side><Side label="Collected">{r.collected_at ? formatDateTime(r.collected_at) : null}</Side><Side label="Next order date">{r.next_on ? formatDate(r.next_on) : null}</Side><Side label="Standing order">{d.standing ? <Link to={`/orders/${d.standing.id}`}>{d.standing.number}</Link> : null}</Side>
        {r.type === 'lab' && <Side label="Electronic ordering">Not connected</Side>}
      </>,
    };
  }}</CaseFrame>;
}
