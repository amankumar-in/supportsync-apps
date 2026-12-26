// One child's stay in one home, from its start to its end. Precedent: the placement record in Streamline SmartCare.
import { Alert, Button, Space, Tag } from 'antd';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { FieldValue } from '../../platform/FieldValue';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { CaseFrame, Side, StatusTag } from './CaseFrame';
import { Requirements } from './Requirements';
import { PATHS, type PlacementRow } from './types';

export function PlacementHistory({ rows, current }: { rows: PlacementRow[]; current?: string }) {
  const { option } = useMeta();
  return <DataTable<PlacementRow> rowKey="id" size="small" dataSource={rows} opens={{ to: (p) => `${PATHS.foster_placement}/${p.id}`, when: (p) => p.id !== current }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No placements' }} columns={[
    { title: 'Number', dataIndex: 'number', render: (v: string, p) => <><strong>{v}</strong> {p.id === current && <Tag>This placement</Tag>}</> }, { title: 'Home', dataIndex: 'home' }, { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusTag list="foster_placement_status" value={v} /> },
    { title: 'Start date', dataIndex: 'start_on', render: (v: string | null) => formatDate(v) }, { title: 'End date', dataIndex: 'end_on', render: (v: string | null) => formatDate(v) }, { title: 'End reason', dataIndex: 'end_reason', render: (v: string | null) => option('foster_end_reason', v)?.label ?? v },
  ]} />;
}

export function PlacementPage() {
  const { can, object, personName } = useMeta(); const field = (k: string) => object('foster_placement')!.fields.find((f) => f.key === k)!; const today = agencyToday();
  return (
    <CaseFrame object="foster_placement" back="/foster-care">{(d) => {
      const r = d.record; const labels = { member_id: String(r._labels?.member_id ?? ''), placement_id: String(r.number), home_id: d.home_name ?? '' };
      const list = (o: string, by: 'placement_id' | 'member_id', extra: Record<string, unknown> = {}) => can(`${o}.view`) && <ObjectListPage object={o} embedded fixedFilters={[{ field: by, op: 'eq', value: by === 'member_id' ? r.member_id : r.id }]} defaults={{ member_id: r.member_id, ...(by === 'placement_id' ? { placement_id: r.id } : {}), ...extra }} defaultLabels={labels} />;
      const needed = (d.requirements ?? []).filter((x) => ['needed', 'failed'].includes(x.status)).length; const start = r.start_on ? String(r.start_on).slice(0, 10) : null; const end = r.end_on ? String(r.end_on).slice(0, 10) : null;
      const days = start && start <= today && r.status !== 'cancelled' ? Math.round((Date.parse(end ?? today) - Date.parse(start)) / 86_400_000) : null;
      return {
        title: d.child?.name ? `${d.child.name}${d.child.age === null ? '' : `, age ${d.child.age}`}` : undefined, sub: d.home_name,
        banner: d.next_request && r.status === 'placed' ? <Alert type="info" showIcon className="ss-gap-bottom" title={<>Moving: <Link to={`${PATHS.foster_request}/${d.next_request.id}`}>{d.next_request.number}</Link> is looking for the next home.</>} />
          // An ended placement leads on: to the request for the next home when there is one, else to the case that is closed or gets a new request.
          : r.status === 'ended' ? <Alert type="info" showIcon className="ss-gap-bottom" title={`The placement ended${end ? ` ${formatDate(end)}` : ''}`} description={d.next_request ? 'The request for the next home is open.' : 'Close the foster care case, or open a new placement request.'}
            action={d.next_request ? <Link to={`${PATHS.foster_request}/${d.next_request.id}`}><Button size="small">Open request {d.next_request.number}</Button></Link> : <Space>{can('foster_request.create') && <Link to="/foster-care?tab=requests"><Button size="small">Placement requests</Button></Link>}{Boolean(r.episode_id) && <Link to={`/o/member/${String(r.member_id)}?case=${String(r.episode_id)}`}><Button size="small">Open case</Button></Link>}</Space>} /> : null,
        tabs: [
          { key: 'requirements', label: `Requirements${needed ? ` (${needed})` : ''}`, children: <Requirements rows={d.requirements ?? []} canEdit={can('foster_requirement.edit')} manages={d.manages} /> },
          { key: 'visits', label: 'Visits', children: list('foster_visit', 'placement_id', { type: 'child', home_id: r.home_id }) },
          { key: 'absences', label: 'Absences', children: list('foster_absence', 'placement_id') },
          { key: 'hearings', label: 'Hearings', children: list('foster_hearing', 'member_id', { placement_id: r.id, court: r.court, court_case: r.court_case }) },
          { key: 'siblings', label: 'Siblings', children: list('foster_sibling', 'member_id') },
          { key: 'placements', label: `All placements (${d.history?.length ?? 0})`, children: <PlacementHistory rows={d.history ?? []} current={r.id} /> },
        ],
        more: [{ label: 'Removal notice', fields: ['notice_on', 'notice_to', 'notice_reason', 'transition_plan'] }, { label: 'End of placement', fields: ['end_on', 'end_reason', 'released_to', 'released_relationship', 'released_address', 'representative_told_on', 'end_note'] }],
        side: <>
          <Side label="Member"><FieldValue field={field('member_id')} record={r} /></Side>
          <Side label="Home">{d.home ? <Link to={`${PATHS.foster_home}/${d.home.id}`}>{d.home.name}</Link> : d.home_name}</Side>
          <Side label="Start date">{start ? <>{formatDate(start)}{days !== null && <div className="l-faint l-tiny">{days} {days === 1 ? 'day' : 'days'}</div>}</> : null}</Side>
          <Side label="End date">{formatDate(end)}</Side>
          <Side label="Placement agency">{r.placing_agency_id ? <FieldValue field={field('placing_agency_id')} record={r} /> : null}</Side>
          <Side label="Authorized representative">{r.representative ? String(r.representative) : null}</Side>
          <Side label="Social worker">{personName(r.worker_id)}</Side>
          <Side label="Episode">{r.episode_id ? <FieldValue field={field('episode_id')} record={r} /> : null}</Side>
          <Side label="Placement request">{d.request ? <Link to={`${PATHS.foster_request}/${d.request.id}`}>{d.request.number}</Link> : null}</Side>
        </>,
      };
    }}</CaseFrame>
  );
}
