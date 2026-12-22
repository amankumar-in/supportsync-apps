// Immunizations on the chart: the vaccines, where each stands with the state registry, and the member's sharing choice.
import { PlusOutlined } from '@ant-design/icons';
import { Button, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { STATE, useReports } from '../../immunizations/data';
import { ImmunizationDrawer } from '../../immunizations/ImmunizationDrawer';
import { SharingDialog } from '../../immunizations/Sharing';
import '../../../styles/immunizations.css';
import { PickTag } from '../shared';

export function ImmunizationsTab({ rows, member, onChanged }: { rows: RecordRow[]; member: RecordRow; onChanged: () => void }) {
  const { can, option } = useMeta(); const { data } = useReports({ member_id: String(member.id) }, can('immunization.view')); const [editing, setEditing] = useState<{ record?: RecordRow } | null>(null); const [asking, setAsking] = useState(false); const by = new Map((data?.reports ?? []).map((r) => [r.id, r]));
  return (
    <>
      <div className="cl-section-head"><Typography.Title level={5} className="cl-section-title">Immunizations</Typography.Title>{can('immunization.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>Add immunization</Button>}</div>
      {data?.on && <p className="ir-share">Registry sharing: {member.registry_sharing ? <>{option('registry_sharing', member.registry_sharing)?.label}, told {formatDate(member.registry_asked_on)}</> : <Tag color="orange">Not recorded</Tag>}{can('member.edit') && <Button type="link" size="small" onClick={() => setAsking(true)}>{member.registry_sharing ? 'Change' : 'Record'}</Button>}</p>}
      <DataTable<RecordRow> size="small" rowKey="id" dataSource={rows} opens={{ run: (r) => setEditing({ record: r }) }} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 720 }} locale={{ emptyText: 'No immunizations' }} columns={[
        { title: 'Vaccine', render: (_, r) => <strong>{String(r.vaccine)}</strong> }, { title: 'Given', render: (_, r) => formatDate(r.given_on) }, { title: 'Status', render: (_, r) => <PickTag list="immunization_status" value={r.status} /> }, { title: 'Dose', dataIndex: 'dose_number' }, { title: 'Lot', dataIndex: 'lot_number' }, { title: 'Next due', render: (_, r) => formatDate(r.next_due) },
        ...(data?.on ? [{ title: 'Registry', key: 'r', render: (_: unknown, r: RecordRow) => { const x = by.get(r.id); return x ? <Link to={`/clinical/immunization-registry?tab=${x.state}`}><Tag color={STATE[x.state][1]}>{STATE[x.state][0]}</Tag></Link> : ''; } }] : []),
      ]} />
      {editing && <ImmunizationDrawer member={member} record={editing.record} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
      {asking && <SharingDialog memberId={String(member.id)} initial={{ choice: member.registry_sharing as string | null, told_on: member.registry_asked_on as string | null }} onClose={() => setAsking(false)} />}
    </>
  );
}
