// Foster care on the member record: where the child lives and has lived, and requests for a home.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { Rows } from '../../ui/Cards';
import { Nothing, Notice, Panel, Status } from '../../ui/Page';
import '../../styles/member-papers.css';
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
    <div className="mpp-cards plc-stack">
      <Panel title="Placements" count={q.data.placements.length || undefined}><PlacementHistory rows={q.data.placements} /></Panel>
      <Panel title="Requests for a home" count={q.data.requests.length || undefined} extra={<MemberActions member={member} />}>
        {q.data.requests.length ? <Rows items={q.data.requests.map((r) => { const late = ['open', 'accepted'].includes(r.status) && r.needed_by < agencyToday(); return { key: r.id, day: r.needed_by, past: !['open', 'accepted'].includes(r.status), title: `Request ${r.number}`, note: `Needed by ${formatDate(r.needed_by)}`, end: <span className="mpp-acts">{late && <Status tone="bad">Overdue</Status>}<StatusTag list="foster_request_status" value={r.status} /></span>, to: `${PATHS.foster_request}/${r.id}` }; })} /> : <Nothing title="No home was asked for yet." />}
      </Panel>
      {can('foster_sibling.view') && <Panel title="Siblings"><ObjectListPage object="foster_sibling" embedded {...by} /></Panel>}
      {can('foster_hearing.view') && <Panel title="Hearings"><ObjectListPage object="foster_hearing" embedded {...by} /></Panel>}
    </div>
  );
}
