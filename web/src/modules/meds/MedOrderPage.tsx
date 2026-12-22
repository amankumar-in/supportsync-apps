// One medication order: what it says, what waits on it, and every dose recorded from it.
import { Alert, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { CaseFrame, Side, StatusTag } from '../foster/CaseFrame';
import { DoseDetail } from './DoseDetail';
import { MedOrderDrawer } from './MedOrderDrawer';
import { amountOf, labelOf, nameOf, type Dose, type MedOrderDetail } from './types';

const AREA = { path: (id: string) => `/api/meds/orders/${id}`, home: '/medications', homeName: 'medications' };
export function MedOrderPage() {
  const navigate = useNavigate(); const { personName, option } = useMeta(); const [changing, setChanging] = useState(false); const [seen, setSeen] = useState<Dose | null>(null);
  return <CaseFrame<MedOrderDetail> object="med_order" area={AREA} back="/medications?tab=orders" >{(d) => {
    const r = d.record; const link = (x: { id: string; number: string }) => <Link to={`/medications/orders/${x.id}`}>{x.number}</Link>; const warnings = (r.warnings as Array<{ text: string }> | null) ?? []; const holds = ((r.holds as Array<{ from: string; until: string | null; reason: string }> | null) ?? []).filter((h) => r.status === 'held' || (h.until ? new Date(h.until).getTime() : Infinity) > new Date(h.from).getTime());
    return {
      title: nameOf(r), noEdit: true,
      actions: d.can_change ? [{ key: 'change', label: 'Change order', onClick: () => setChanging(true) }] : [],
      banner: r.status === 'held' && holds.length ? <Alert className="ss-gap-bottom" type="warning" showIcon title={`On hold ${holds.at(-1)!.until ? `until ${formatDateTime(holds.at(-1)!.until)}` : 'until someone resumes it'}. ${holds.at(-1)!.reason}`} /> : undefined,
      tabs: [{ key: 'order', label: 'Order', children: <>
        <section className="cp-part"><Typography.Title level={5}>Directions</Typography.Title><p className="rx-directions">{String(r.directions ?? '')}</p>{Boolean(r.instructions) && <p>{String(r.instructions)}</p>}<Typography.Text type="secondary">Reason: {String(r.indication)}</Typography.Text></section>
        {warnings.length > 0 && <section className="cp-part"><Typography.Title level={5}>Warnings when ordered</Typography.Title><ul>{warnings.map((w) => <li key={w.text}>{w.text}</li>)}</ul><Typography.Text>Reason for continuing: {String(r.override_reason ?? '')}</Typography.Text></section>}
        {d.supplies.length > 0 && <section className="cp-part"><Typography.Title level={5}>Stored medication</Typography.Title><DataTable size="small" rowKey="id" dataSource={d.supplies} pagination={false} opens={{ to: (x) => `/medications/stored/${x.id}` }} columns={[{ title: 'Number', dataIndex: 'number', render: (v: string) => <strong>{v}</strong> }, { title: 'On hand', render: (_, x) => amountOf(x.on_hand, option('med_unit', x.unit)?.label ?? x.unit) }, { title: 'Expiration', render: (_, x) => formatDate(x.expires_on) }, { title: 'Status', render: (_, x) => <StatusTag list="med_supply_status" value={x.status} /> }]} /></section>}
      </> }, { key: 'doses', label: `Doses${d.doses.length ? ` (${d.doses.length})` : ''}`, children: <DataTable<Dose> size="small" rowKey="id" dataSource={d.doses} opens={{ run: setSeen }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No doses' }} columns={[
        { title: 'Time', render: (_, x) => <strong>{formatDateTime(x.at)}</strong> }, ...(r.schedule === 'prn' ? [{ title: 'Symptoms', dataIndex: 'symptoms' }] : [{ title: 'Due', render: (_: unknown, x: Dose) => formatDateTime(x.due_at) }]), { title: 'Dose', render: (_, x) => (x.corrected ? <Tag color="red">Entered in error</Tag> : <StatusTag list="dose_outcome" value={x.outcome} />) }, ...(r.schedule === 'prn' ? [{ title: 'Effect', render: (_: unknown, x: Dose) => <StatusTag list="dose_effect" value={x.effect} /> }] : []), { title: 'Given by', dataIndex: 'given_by_name' }, { title: 'Reason', dataIndex: 'reason' },
      ]} /> }],
      side: <>
        <Side label="Member"><Link to={`/o/member/${String(r.member_id)}?tab=med-record`}>{labelOf(r, 'member_id')}</Link></Side><Side label="Program">{labelOf(r, 'program_id')}</Side><Side label="Start">{formatDateTime(r.start_at)}</Side><Side label="End">{r.end_at ? formatDateTime(r.end_at) : null}</Side>
        <Side label="Prescriber">{String(r.prescriber_name ?? '')}</Side><Side label="Order received">{option('med_origin', r.origin)?.label}</Side><Side label="Signed">{r.signed_at ? `${personName(r.signed_by)}, ${formatDateTime(r.signed_at)}` : null}</Side><Side label="Checked">{r.checked_at ? `${personName(r.checked_by)}, ${formatDateTime(r.checked_at)}` : null}</Side>
        <Side label="Signed order due">{r.signed_copy_due && !r.signed_copy_on ? formatDate(r.signed_copy_due) : null}</Side><Side label="Authorization expiration">{r.authorization_expires ? formatDate(r.authorization_expires) : null}</Side><Side label="Stopped">{r.stopped_at ? `${formatDateTime(r.stopped_at)}. ${String(r.stop_reason ?? '')}` : null}</Side>
        <Side label="Replaces">{d.replaces ? link(d.replaces) : null}</Side><Side label="Replaced by">{d.replaced_by ? link(d.replaced_by) : null}</Side>
        {changing && <MedOrderDrawer member={{ id: String(r.member_id), name: labelOf(r, 'member_id') }} replaces={r} onClose={() => setChanging(false)} onSaved={(n) => { setChanging(false); navigate(`/medications/orders/${n.id}`); }} />}{seen && <DoseDetail dose={seen} order={r} canGive={d.gives} canManage={d.manages} onClose={() => setSeen(null)} />}
      </>,
    };
  }}</CaseFrame>;
}
