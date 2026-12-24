// From the need to the charge (/care-plans/:id/thread): for each need of a care plan, the goal written for it, the notes that worked on it and the charges
// made from those notes. Precedent: the "golden thread" view of behavioral health records. What is missing in the line says so where it is missing.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { Link, useParams } from 'react-router';
import { formatDate, formatMoney } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Head, Page } from '../../../ui/Page';
import { act } from '../../cards/data';
import { MemberFacts } from '../../members/Head';
import { LoadError, MemberLink, usePickLabel } from '../shared';
import { usePlan } from './data';
import '../../../styles/careplan.css';

interface Charge { id: string; number: string; status: string; service_code: string | null; charge: number | null }
interface Note { id: string; number: string; service_date: string; type: string; status: string; signed: boolean; billable: boolean | null; charges: Charge[] }
interface Row { id: string; domain: string; problem: string | null; need_status: string | null; goal: string; status: string; found_in: Array<{ label: string; path?: string | null }> | null; notes: Note[] }
const Missing = ({ children }: { children: string }) => <span className="pl-open"><Icon name="warning" />{children}</span>;

export function CarePlanThreadPage() {
  const { id } = useParams(); const label = usePickLabel(); const plan = usePlan(id); const q = useQuery({ queryKey: ['care-plan-thread', id], queryFn: () => act<{ number: string; sees_charges: boolean; rows: Row[] }>('care_plan_thread', { care_plan_id: id }) });
  if (q.error || plan.error) return <LoadError page error={q.error ?? plan.error} onRetry={() => { void q.refetch(); void plan.refetch(); }} />; if (!q.data || !plan.data) return <Page><Skeleton active /></Page>;
  const p = plan.data.plan; const levels = plan.data.levels; const sees = q.data.sees_charges;
  return (
    <Page>
      <Head title="Needs, notes and charges" back={{ to: `/care-plans/${id}`, label: 'Care plan' }} about={<span className="pg-who"><MemberLink id={p.member_id} name={p._labels?.member_id} /><MemberFacts id={p.member_id} /><span>{p.number}, version {p.version}</span></span>} />
      <DataTable<Row> className="pl-threads"
        opens={null} rowKey="id" pagination={false} dataSource={q.data.rows} locale={{ emptyText: 'No goals' }} scroll={{ x: 900 }}
        columns={[
          { title: levels.need.label, width: '26%', render: (_, r) => <div className="pl-thread"><b>{label('care_domain', r.domain)}</b>{r.problem ? <span>{r.problem}</span> : <Missing>No need recorded</Missing>}</div> },
          { title: 'Found in', width: '18%', render: (_, r) => (r.found_in?.length ? <div className="pl-thread">{r.found_in.map((f, i) => (f.path ? <Link key={i} to={f.path}>{f.label}</Link> : <span key={i}>{f.label}</span>))}</div> : <span className="pl-none">Not linked</span>) },
          { title: levels.goal.label, width: '24%', render: (_, r) => <div className="pl-thread"><Link to={`/care-plans/${id}`}>{r.goal}</Link><span>{label('goal_status', r.status)}</span></div> },
          { title: sees ? 'Notes and charges' : 'Notes', render: (_, r) => (r.notes.length ? <ul className="pl-thread">{r.notes.slice(0, 6).map((n) => (
            <li key={n.id}><Link to={`/notes/${n.id}`}>{formatDate(n.service_date)}</Link> {label('note_type', n.type)}{!n.signed && ', not signed'}{sees && n.signed && (n.charges.length ? n.charges.map((c) => <span key={c.id}><Link to={`/o/service_line/${c.id}`}>{c.number}</Link> {[c.service_code, c.charge != null && formatMoney(c.charge), label('line_status', c.status)].filter(Boolean).join(', ')}</span>) : <span>{n.billable === false ? 'Not billable' : 'No charge'}</span>)}</li>))}{r.notes.length > 6 && <li className="pl-none">{r.notes.length - 6} earlier notes</li>}</ul> : <Missing>No notes address this yet</Missing>) },
        ]}
      />
    </Page>
  );
}
