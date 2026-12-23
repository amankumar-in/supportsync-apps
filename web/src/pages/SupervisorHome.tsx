// Supervisor dashboard (research appendix A, CM-S19 and CM-101; TASK-233 to TASK-239; screen-precedents.md
// "Home: Supervisor"). Counts only, never member names; each count opens the list behind it, which applies the
// supervisor's own access. Then workload by care manager, clocks at risk by source label, and return-file readiness.
// Laid out as a Salesforce Lightning dashboard grid; zero is shown in neutral text, red only where action is late.
import { useQuery } from '@tanstack/react-query';
import { Alert, Avatar, Button, Segmented, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { initials } from '../lib/format';
import { useMeta } from '../lib/meta';
import { DataTable } from '../platform/DataTable';
import { Count, Section, Status } from '../ui/Page';
import '../styles/home.css';

interface Data {
  today: string; scope: 'team' | 'all'; hasTeam: boolean;
  lists: Record<string, string[]>;
  counts: Record<'pendingReferrals' | 'unassigned' | 'missedOutreach' | 'assessmentsDue' | 'carePlansDue' | 'authWindows' | 'transitions' | 'approvals' | 'reviews' | 'held', number>;
  workload: Array<{ user_id: string; caseload: number; backup: number; overdue_tasks: number; no_contact: number }>;
  clocks: Array<{ label: string | null; confirmed: boolean; overdue: number; soon: number }>;
  returnFile: { status: string; number: string; error_count: number | null; warning_count: number | null; period_start: string | null } | null;
}
const LABELS: Record<string, string> = { LAW: 'Law', DHCS: 'DHCS', PLAN: 'Plan', AGENCY: 'Agency' };

export function SupervisorHome() {
  const { personName } = useMeta();
  const [scope, setScope] = useState<'team' | 'all'>('team');
  const q = useQuery({ queryKey: ['home', 'supervisor', scope], queryFn: () => api<Data>(`/api/home/supervisor?scope=${scope}`), refetchInterval: 120_000 });
  if (q.isPending) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="Dashboard could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data;
  const tiles: Array<{ key: keyof Data['counts']; label: string; to: string; late?: boolean }> = [
    { key: 'pendingReferrals', label: 'Pending referrals', to: '/o/referral' },
    { key: 'unassigned', label: 'Unassigned cases', to: '/o/episode', late: true },
    { key: 'missedOutreach', label: 'No outreach in 7 days', to: '/o/episode', late: true },
    { key: 'assessmentsDue', label: 'Assessments due in 7 days', to: '/o/episode' },
    { key: 'carePlansDue', label: 'Care plans due in 7 days', to: '/o/episode' },
    { key: 'authWindows', label: 'Authorizations ending in 30 days', to: '/o/authorization' },
    { key: 'transitions', label: 'Open hospital follow-ups', to: '/clinical/hospital-follow-ups' },
    { key: 'approvals', label: 'Pending approvals', to: '/approvals' },
    { key: 'reviews', label: 'Notes and forms to review', to: '/supervision' },
    { key: 'held', label: 'Held charges', to: '/billing/charges?show=held' },
  ];
  const file = d.returnFile;
  return (
    <>
      <Section
        title="Team" className="hm-figures"
        extra={d.hasTeam && <Segmented value={scope} onChange={(v) => setScope(v as 'team' | 'all')} options={[{ value: 'team', label: 'My team' }, { value: 'all', label: 'Whole agency' }]} aria-label="Scope" />}
      >
        <ul className="hm-counts">
          {tiles.map((t) => (
            <li key={t.key}><Link to={t.to} state={d.lists[t.key] ? { list: { name: t.label, ids: d.lists[t.key] } } : undefined} className={t.late && d.counts[t.key] ? 'is-late' : d.counts[t.key] ? undefined : 'is-none'}><span>{t.label}</span><b>{d.counts[t.key]}</b></Link></li>
          ))}
        </ul>
      </Section>
      <Section title="Workload by care manager" extra={<Link to="/tasks?view=workload">Workload by day</Link>}>
        <DataTable
          opens={{ to: (w) => `/tasks?view=person&person=${w.user_id}` }} rowKey="user_id" dataSource={d.workload} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No care managers' }}
          columns={[
            { title: 'Care manager', key: 'name', render: (_, w) => <span className="ss-person"><Avatar size={28} className="ss-avatar">{initials(personName(w.user_id))}</Avatar><b>{personName(w.user_id)}</b></span> },
            { title: 'Cases led', dataIndex: 'caseload', align: 'right' }, { title: 'Backup', dataIndex: 'backup', align: 'right' },
            { title: 'Overdue tasks', key: 'late', align: 'right', render: (_, w) => (w.overdue_tasks ? <Count n={w.overdue_tasks} tone="late" /> : 0) },
            { title: 'No contact this month', dataIndex: 'no_contact', align: 'right' },
          ]}
        />
      </Section>
      <div className="hm-two hm-below">
        <Section title="Deadlines in the next 3 days">
          {d.clocks.length === 0 ? <p className="dy-none">No deadlines at risk</p> : (
            <ul className="hm-lines">{d.clocks.map((c, i) => <li key={i}><Status tone={c.confirmed ? 'none' : 'warn'}>{c.confirmed ? LABELS[String(c.label)] ?? String(c.label ?? 'Agency') : 'Not confirmed'}</Status>{c.overdue > 0 && <span className="dy-late">{c.overdue} overdue</span>}{c.soon > 0 && <span>{c.soon} due within 3 days</span>}</li>)}</ul>
          )}
        </Section>
        <Section title="Monthly return file">
          {file ? <ul className="hm-lines"><li><Link to="/exchange?tab=send">{file.number}</Link><span>{file.status.replace(/_/g, ' ')}</span>{Boolean(file.error_count) && <span className="dy-late">{file.error_count} errors</span>}</li></ul>
            : <p className="dy-none">No return file. <Link to="/exchange?tab=send">Start return file</Link></p>}
        </Section>
      </div>
    </>
  );
}
