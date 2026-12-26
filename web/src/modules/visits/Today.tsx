// What a visit is for, from the chart and without AI: what the last note left to do, the open goals of the care plan and the open tasks.
// It stands on the visit page before and during the visit, so that nobody leaves the page at the door to look it up. Precedent: Jobber's job, whose
// instructions and line items stand under the address.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { Section, Status } from '../../ui/Page';
import { act } from '../cards/data';

interface Today { last: { id: string; date: string | null; steps: string[] } | null; goals: { plan: string | null; list: Array<{ id: string; goal: string }> } | null; tasks: Array<{ id: string; subject: string; due: string | null }> | null }

export function VisitToday({ visitId, memberId }: { visitId: string; memberId: string }) {
  const q = useQuery({ queryKey: ['visit-today', visitId], queryFn: () => act<Today>('show_visit_today', { visit_id: visitId }), staleTime: 60_000 });
  if (q.isError) return null; const d = q.data; const today = agencyToday();
  if (!d) return <Section title="For this visit"><Skeleton active paragraph={{ rows: 3 }} title={false} /></Section>;
  if (!d.last && !d.goals && !d.tasks) return null;
  return (
    <Section title="For this visit">
      <div className="vv-today">
        {d.last !== null || d.goals !== null ? <div><b>{d.last ? <>{d.last.steps.length ? 'Next steps from' : 'Last note,'} <Link to={`/notes/${d.last.id}`}>{d.last.date ? formatDate(d.last.date) : 'the last note'}</Link></> : 'Last note'}</b>{d.last?.steps.length ? <ul>{d.last.steps.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="vv-quiet">{d.last ? 'It names no next steps' : 'No signed note yet'}</p>}</div> : null}
        {d.goals && <div><b>{d.goals.list.length ? <Link to={`/o/member/${memberId}?tab=care-plan`}>Care plan goals</Link> : 'Care plan goals'}</b>{d.goals.list.length ? <ul>{d.goals.list.map((g) => <li key={g.id}>{g.goal}</li>)}</ul> : <p className="vv-quiet">No open goals</p>}</div>}
        {d.tasks && <div><b>Open tasks</b>{d.tasks.length ? <ul>{d.tasks.map((t) => <li key={t.id}><Link to={`/o/task/${t.id}`}>{t.subject}</Link>{t.due && <> {t.due < today ? <Status tone="bad">Late</Status> : <small>due {formatDate(t.due)}</small>}</>}</li>)}</ul> : <p className="vv-quiet">No open tasks</p>}</div>}
      </div>
    </Section>
  );
}
