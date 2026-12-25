// Immunizations on the chart: the vaccines, where each stands with the state registry, and the member's sharing choice.
import { Button, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Section, Status } from '../../../ui/Page';
import { STATE, useReports } from '../../immunizations/data';
import { ImmunizationDrawer } from '../../immunizations/ImmunizationDrawer';
import { SharingDialog } from '../../immunizations/Sharing';
import '../../../styles/immunizations.css';
import type { ChartView } from '../api';
import { PickTag } from '../shared';
import { EmptyPart } from './HealthEntry';

export function ImmunizationsTab({ none, rows, member, onChanged }: { none: ChartView['none']; rows: RecordRow[]; member: RecordRow; onChanged: () => void }) {
  const { can, option } = useMeta(); const { data } = useReports({ member_id: String(member.id) }, can('immunization.view')); const [editing, setEditing] = useState<{ record?: RecordRow } | null>(null); const [asking, setAsking] = useState(false); const by = new Map((data?.reports ?? []).map((r) => [r.id, r]));
  const dialogs = <>{editing && <ImmunizationDrawer member={member} record={editing.record} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
      {asking && <SharingDialog memberId={String(member.id)} initial={{ choice: member.registry_sharing as string | null, told_on: member.registry_asked_on as string | null }} onClose={() => setAsking(false)} />}</>;
  if (!rows.length) return <><EmptyPart part="immunizations" name="Immunizations" none={none} memberId={String(member.id)} may={can('immunization.create')} onChanged={onChanged} add={[...(can('immunization.create') ? [{ key: 'add', label: 'Add immunization', onClick: () => setEditing({}) }] : []), ...(data?.on && can('member.edit') ? [{ key: 'share', label: 'Registry sharing', onClick: () => setAsking(true) }] : [])]} />{dialogs}</>;
  return (
    <Section title="Immunizations" extra={can('immunization.create') && <Button type="text" icon={<Icon name="plus" />} onClick={() => setEditing({})}>Add immunization</Button>}>
      {data?.on && <p className="ir-share">Registry sharing: {member.registry_sharing ? <>{option('registry_sharing', member.registry_sharing)?.label}, told {formatDate(member.registry_asked_on)}</> : <Status tone="warn">Not recorded</Status>}{can('member.edit') && <Button type="link" size="small" onClick={() => setAsking(true)}>{member.registry_sharing ? 'Change' : 'Record'}</Button>}</p>}
      <DataTable<RecordRow> rowKey="id" dataSource={rows} opens={{ run: (r) => setEditing({ record: r }) }} pagination={{ pageSize: 20, hideOnSinglePage: true }} columns={[
        { title: 'Vaccine', render: (_, r) => <b>{String(r.vaccine)}</b> }, { title: 'Date given', render: (_, r) => formatDate(r.given_on) }, { title: 'Status', render: (_, r) => <PickTag list="immunization_status" value={r.status} /> }, { title: 'Dose', dataIndex: 'dose_number' }, { title: 'Lot', dataIndex: 'lot_number' }, { title: 'Next due', render: (_, r) => formatDate(r.next_due) },
        ...(data?.on ? [{ title: 'Registry', key: 'r', render: (_: unknown, r: RecordRow) => { const x = by.get(r.id); return x ? <Link to={`/clinical/immunization-registry?tab=${x.state}`}><Tag color={STATE[x.state][1]}>{STATE[x.state][0]}</Tag></Link> : ''; } }] : []),
      ]} />
      {dialogs}
    </Section>
  );
}
