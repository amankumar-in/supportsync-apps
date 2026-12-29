// A resource family home. Precedent: the licensing file in Binti (requirements by person, approval, capacity, updates).
// The home's file never names a child: its placements are listed by number.
import { Alert, App } from 'antd';
import { useState } from 'react';
import { download } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import { CaseFrame, Side, StatusTag } from './CaseFrame';
import { Requirements } from './Requirements';
import { PATHS } from './types';

export function HomePage() {
  const { can, personName } = useMeta(); const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null); const today = agencyToday();
  return (
    <>
      <CaseFrame object="foster_home" back="/foster-care?tab=homes" backName="Homes">{(d) => {
        const r = d.record; const name = String(r.name); const list = (object: string, extra: Record<string, unknown> = {}) => can(`${object}.view`) && <ObjectListPage object={object} embedded fixedFilters={[{ field: 'home_id', op: 'eq', value: r.id }, ...Object.entries(extra).map(([field, value]) => ({ field, op: 'eq' as const, value }))]} defaults={{ home_id: r.id, ...extra }} defaultLabels={{ home_id: name }} />;
        const needed = (d.requirements ?? []).filter((x) => ['needed', 'failed'].includes(x.status)).length; const file = (from: string, to: string, reason: string) => download(`/api/foster/homes/${r.id}/licensing-file`, { from, to, reason });
        return {
          title: name, named: true, later: needed > 0 && r.status !== 'approved',
          first: needed > 0 && { title: 'Next step', body: <p className="l-m0">Start with <b>{(d.requirements ?? []).find((x) => ['needed', 'failed'].includes(x.status))?.name}</b>. {r.status === 'applicant' ? `${needed === 1 ? 'Then' : `When all ${needed} are complete,`} send the home for approval.` : needed > 1 ? `${needed} requirements are open.` : ''}</p> },
          banner: r.status === 'approved' && d.missing?.length ? <Alert type="warning" showIcon className="ss-gap-bottom" title={`No new placements until this is on file: ${d.missing.join('; ')}.`} /> : r.on_hold_until && String(r.on_hold_until).slice(0, 10) >= today ? <Alert type="info" showIcon className="ss-gap-bottom" title={`No placements until ${formatDate(r.on_hold_until)}${r.hold_reason ? `: ${String(r.hold_reason)}` : ''}`} /> : null,
          actions: d.manages ? [{ key: 'file', label: 'Export licensing file', onClick: () => setDialog({ label: 'Export licensing file', asks: [{ key: 'from', label: 'From date', type: 'date', required: true, initial: `${today.slice(0, 4)}-01-01` }, { key: 'to', label: 'To date', type: 'date', required: true, initial: today }, { key: 'reason', label: 'Reason', type: 'text', required: true }], run: async (v) => { await file(String(v.from), String(v.to), String(v.reason)); void message.success('Licensing file downloaded'); } }) }] : [],
          tabs: [
            { key: 'requirements', label: `Requirements${needed ? ` (${needed})` : ''}`, children: <Requirements rows={d.requirements ?? []} canEdit={can('foster_requirement.edit')} manages={d.manages} people /> },
            { key: 'people', label: 'People', children: list('foster_person') },
            { key: 'training', label: 'Training', children: list('foster_training') },
            { key: 'placements', label: `Placements${d.placed ? ` (${d.placed})` : ''}`, children: <DataTable rowKey="id" size="small" dataSource={d.placements ?? []} opens={can('foster_placement.view') ? { to: (p) => `${PATHS.foster_placement}/${p.id}` } : null} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No placements' }} columns={[
              { title: 'Number', dataIndex: 'number', render: (v: string) => <strong>{v}</strong> }, { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusTag list="foster_placement_status" value={v} /> }, { title: 'Start date', dataIndex: 'start_on', render: (v: string | null) => formatDate(v) }, { title: 'End date', dataIndex: 'end_on', render: (v: string | null) => formatDate(v) },
            ]} /> },
            { key: 'visits', label: 'Home visits', children: list('foster_visit', { type: 'home' }) },
            { key: 'plans', label: 'Corrective action plans', children: list('foster_plan') },
          ],
          more: [{ label: 'Approval', fields: ['approved_on', 'approved_by', 'capacity', 'capacity_reason', 'dap_reference', 'specific_child', 'conditions', 'updated_on', 'update_due'] }, { label: 'Inactive status', fields: ['inactive_from', 'inactive_until', 'inactive_reason'] }, { label: 'End of approval', fields: ['ended_on', 'ended_reason'] }],
          side: <>
            <Side label="Capacity">{r.capacity ? `${d.placed ?? 0} of ${Number(r.capacity)} beds in use` : r.requested_capacity ? `${Number(r.requested_capacity)} requested` : null}</Side>
            <Side label="Approval date">{formatDate(r.approved_on)}</Side>
            <Side label="Approval update due">{r.update_due ? <>{formatDate(r.update_due)}{d.update && d.update.opens > today ? <div className="l-faint l-tiny">Can start {formatDate(d.update.opens)}</div> : null}</> : null}</Side>
            <Side label="Inactive until">{formatDate(r.inactive_until)}</Side>
            <Side label="Social worker">{personName(r.worker_id)}</Side>
          </>,
        };
      }}</CaseFrame>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}
