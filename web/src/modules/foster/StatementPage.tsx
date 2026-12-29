// One month for one placement agency or one home, line by line. Precedent: a claim in the billing area.
import { Alert, Tag, Typography } from 'antd';
import { Link } from 'react-router';
import { formatDate, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { FieldValue } from '../../platform/FieldValue';
import { CaseFrame, Side } from './CaseFrame';
import { PATHS, type Line } from './types';

export function StatementPage() {
  const { object, personName, can } = useMeta(); const field = (k: string) => object('foster_statement')!.fields.find((f) => f.key === k)!;
  return (
    <CaseFrame object="foster_statement" back="/foster-care?tab=payments">{(d) => {
      const r = d.record; const lines = (r.lines as Line[] | null) ?? []; const problems = lines.filter((l, i) => l.problem && lines.findIndex((x) => x.placement_id === l.placement_id && x.problem === l.problem) === i); const payments = (r.payments as Array<{ paid_on: string; amount: number; reference: string; taken_back?: { on: string; by: string; reason: string } | null }> | null) ?? [];
      return {
        noEdit: true, title: d.payer ?? undefined, back: r.kind === 'family' ? '/foster-care?tab=family_payments' : undefined,
        banner: r.status === 'draft' ? (problems.length ? <Alert type="warning" showIcon className="ss-gap-bottom" title="This statement can’t be approved yet." description={<ul className="fc-problems">{problems.map((l) => <li key={`${l.placement_id}${l.from}`}>{l.placement}: {l.problem} <Link to={l.fix?.to ?? `${PATHS.foster_placement}/${l.placement_id}`}>{l.fix?.label ?? 'Open placement'}</Link></li>)}</ul>} /> : d.preparer ? <Alert type="info" showIcon className="ss-gap-bottom" title="Another person approves this statement." /> : null) : null,
        tabs: [{ key: 'lines', label: 'Lines', children: <DataTable<Line> rowKey={(l) => `${l.placement_id}${l.from}${l.adjustment}`} size="small" dataSource={lines} opens={can('foster_placement.view') ? { to: (l) => `${PATHS.foster_placement}/${l.placement_id}` } : null} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No lines' }} columns={[
          { title: 'Placement', render: (_, l) => <><strong>{l.placement}</strong> {l.adjustment && <Tag>Adjustment</Tag>}</> }, { title: r.kind === 'county' ? 'Case number' : 'Member number', render: (_, l) => (r.kind === 'county' ? l.case_number : l.member) }, { title: 'Dates', render: (_, l) => `${formatDate(l.from)} to ${formatDate(l.to)}` },
          { title: 'Days', dataIndex: 'days', align: 'right' }, { title: 'Unpaid days', dataIndex: 'unpaid', align: 'right', render: (v: number) => v || '' }, { title: 'Rate', render: (_, l) => <>{l.problem ? <Tag color="gold" className="fc-wrap">{l.problem}</Tag> : l.rate ? `${l.rate}, ${formatMoney(l.rate_amount)} per ${l.unit}` : null}{l.note && <div>{l.note}</div>}</> }, { title: 'Amount', dataIndex: 'amount', align: 'right', render: (v: number) => formatMoney(v) },
        ]} footer={() => <div className="fc-total"><span>Total</span><strong>{formatMoney(r.total)}</strong></div>} /> }],
        side: <>
          <Side label="Statement type"><FieldValue field={field('kind')} record={r} /></Side>
          <Side label="Period">{`${formatDate(r.period_from)} to ${formatDate(r.period_to)}`}</Side>
          <Side label="Total">{formatMoney(r.total)}</Side>
          <Side label="Prepared by">{r.prepared_by ? personName(r.prepared_by) : null}</Side>
          <Side label="Approved by">{r.approved_by ? `${personName(r.approved_by)}, ${formatDate(r.approved_on)}` : null}</Side>
          <Side label="Sent date">{formatDate(r.sent_on)}</Side>
          <Side label="Paid">{payments.length ? payments.map((p, i) => <div key={i}>{p.taken_back ? <><Typography.Text delete type="secondary">{`${formatMoney(p.amount)}, ${formatDate(p.paid_on)}, ${p.reference}`}</Typography.Text><div className="l-faint l-tiny">{`Taken back ${formatDate(p.taken_back.on)} by ${p.taken_back.by}: ${p.taken_back.reason}`}</div></> : `${formatMoney(p.amount)}, ${formatDate(p.paid_on)}, ${p.reference}`}</div>) : r.paid_on ? `${formatMoney(r.paid_amount)}, ${formatDate(r.paid_on)}` : null}</Side>
          <Side label="Still to pay">{r.balance === null || r.balance === undefined ? null : formatMoney(r.balance)}</Side>
        </>,
      };
    }}</CaseFrame>
  );
}
