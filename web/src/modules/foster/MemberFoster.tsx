// Foster care on the member record: where the child lives and has lived, and requests for a home.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { Notice } from '../../ui/Page';
import { StatusTag } from './CaseFrame';
import { PlacementHistory } from './PlacementPage';
import { PATHS, type PlacementRow } from './types';

interface Data { placements: PlacementRow[]; requests: Array<{ id: string; number: string; status: string; urgency: string; needed_by: string }> }
const useFoster = (id: string) => useQuery({ queryKey: ['foster', 'member', id], queryFn: () => api<Data>(`/api/foster/member/${id}`) });

/** Where the child lives now, or that a home is being looked for, on top of the child's own page: the work on it is one press away. */
export function MemberPlacement({ member }: { member: RecordRow }) {
  const d = useFoster(member.id).data; if (!d) return null;
  const now = d.placements.find((p) => ['planned', 'placed'].includes(p.status)); const asked = d.requests.find((r) => ['open', 'accepted'].includes(r.status));
  if (now) return <Notice of={[{ tone: 'info', title: `${now.status === 'planned' ? 'Placement planned' : 'Placed'}${now.home ? ` with ${now.home}` : ''}${now.start_on ? `, ${now.status === 'planned' ? 'from' : 'since'} ${formatDate(now.start_on)}` : ''}`, why: `Placement ${now.number}: its requirements, visits, absences and hearings.`, action: <Link to={`${PATHS.foster_placement}/${now.id}`}><Button size="small">Open placement</Button></Link> }]} />;
  if (asked) return <Notice of={[{ tone: 'warn', title: asked.status === 'accepted' ? 'A home accepted. The child is not placed yet' : 'A home is needed', why: `Placement request ${asked.number}, needed by ${formatDate(asked.needed_by)}.`, action: <Link to={`${PATHS.foster_request}/${asked.id}`}><Button size="small">Open request</Button></Link> }]} />;
  return null;
}

/** Offered for a child: a new request while none is open and no placement has started. A move starts from the placement. */
export function MemberActions({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const navigate = useNavigate(); const [open, setOpen] = useState(false); const today = agencyToday();
  const child = member.date_of_birth ? String(member.date_of_birth).slice(0, 10) > `${Number(today.slice(0, 4)) - 21}${today.slice(4)}` : false;
  const q = useQuery({ queryKey: ['foster', 'member', member.id], queryFn: () => api<Data>(`/api/foster/member/${member.id}`), enabled: child }); const d = q.data;
  if (!child || !d || !can('foster_request.create') || d.requests.some((r) => ['open', 'accepted'].includes(r.status)) || d.placements.some((p) => ['planned', 'placed'].includes(p.status))) return null;
  return <><Button onClick={() => setOpen(true)}>Request placement</Button>{open && <RecordForm object="foster_request" open defaults={{ member_id: member.id }} defaultLabels={{ member_id: String(member._name ?? '') }} onClose={() => setOpen(false)} onSaved={(r) => navigate(`${PATHS.foster_request}/${r.id}`)} />}</>;
}
export function MemberTab({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const q = useFoster(member.id); if (!q.data) return <Skeleton active />; const by = { fixedFilters: [{ field: 'member_id', op: 'eq' as const, value: member.id }], defaults: { member_id: member.id }, defaultLabels: { member_id: String(member._name ?? '') } };
  return (
    <>
      <section className="cp-part"><Typography.Title level={5}>Placements</Typography.Title><PlacementHistory rows={q.data.placements} /></section>
      <section className="cp-part"><div className="cp-bar"><Typography.Title level={5}>Placement requests</Typography.Title><MemberActions member={member} /></div><DataTable rowKey="id" size="small" dataSource={q.data.requests} opens={{ to: (r) => `${PATHS.foster_request}/${r.id}` }} pagination={false} locale={{ emptyText: 'No placement requests' }} columns={[{ title: 'Number', dataIndex: 'number', render: (v: string) => <strong>{v}</strong> }, { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusTag list="foster_request_status" value={v} /> }, { title: 'Needed by', dataIndex: 'needed_by', render: (v: string, r) => <>{formatDate(v)} {['open', 'accepted'].includes(r.status) && v < agencyToday() && <Tag color="red">Overdue</Tag>}</> }]} /></section>
      {can('foster_sibling.view') && <section className="cp-part"><Typography.Title level={5}>Siblings</Typography.Title><ObjectListPage object="foster_sibling" embedded {...by} /></section>}
      {can('foster_hearing.view') && <section className="cp-part"><Typography.Title level={5}>Hearings</Typography.Title><ObjectListPage object="foster_hearing" embedded {...by} /></section>}
    </>
  );
}
