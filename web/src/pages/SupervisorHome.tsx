// Supervisor dashboard (research appendix A, CM-S19 and CM-101; TASK-233 to TASK-239; screen-precedents.md
// "Home: Supervisor"). Counts only, never member names; each count opens the list behind it, which applies the
// supervisor's own access. Then workload by care manager, clocks at risk by source label, and return-file readiness.
// Laid out as a Salesforce Lightning dashboard grid; zero is shown in neutral text, red only where action is late.
import { useQuery } from '@tanstack/react-query';
import { Alert, Avatar, Button, Segmented, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { initials } from '../lib/format';
import { useMeta } from '../lib/meta';
import '../styles/mywork.css';

interface Data {
  today: string; scope: 'team' | 'all'; hasTeam: boolean;
  counts: Record<'pendingReferrals' | 'unassigned' | 'missedOutreach' | 'assessmentsDue' | 'carePlansDue' | 'authWindows' | 'transitions' | 'approvals' | 'reviews' | 'held', number>;
  workload: Array<{ user_id: string; caseload: number; overdue_tasks: number; no_contact: number }>;
  clocks: Array<{ label: string | null; confirmed: boolean; overdue: number; soon: number }>;
  returnFile: { status: string; number: string; error_count: number | null; warning_count: number | null; period_start: string | null } | null;
}
const LABELS: Record<string, string> = { LAW: 'Law', DHCS: 'DHCS', PLAN: 'Plan', AGENCY: 'Agency' };

export function SupervisorHome() {
  const { meta, personName } = useMeta();
  const [scope, setScope] = useState<'team' | 'all'>('team');
  const q = useQuery({ queryKey: ['home', 'supervisor', scope], queryFn: () => api<Data>(`/api/home/supervisor?scope=${scope}`), refetchInterval: 120_000 });
  if (q.isPending) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="The dashboard could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Try again</Button>} />;
  const d = q.data;
  const tiles: Array<{ key: keyof Data['counts']; label: string; to: string; late?: boolean }> = [
    { key: 'pendingReferrals', label: 'Referrals waiting', to: '/o/referral' },
    { key: 'unassigned', label: 'Cases with no care manager', to: '/o/episode', late: true },
    { key: 'missedOutreach', label: 'No outreach in 7 days', to: '/o/episode', late: true },
    { key: 'assessmentsDue', label: 'Assessments due in 7 days', to: '/o/episode' },
    { key: 'carePlansDue', label: 'Care plans due in 7 days', to: '/o/episode' },
    { key: 'authWindows', label: 'Authorizations ending in 30 days', to: '/o/authorization' },
    { key: 'transitions', label: 'Hospital follow-ups open', to: '/clinical/hospital-follow-ups' },
    { key: 'approvals', label: 'Waiting for approval', to: '/tasks/approvals' },
    { key: 'reviews', label: 'Notes and forms to review', to: '/supervision' },
    { key: 'held', label: 'Charges on hold', to: '/billing/charges?show=held' },
  ];
  return (
    <div className="sv">
      <div className="sv-bar">
        <Typography.Text type="secondary">Counts only; each opens its list.</Typography.Text>
        {d.hasTeam && <Segmented value={scope} onChange={(v) => setScope(v as 'team' | 'all')} options={[{ value: 'team', label: 'My team' }, { value: 'all', label: 'Whole agency' }]} aria-label="Scope" />}
      </div>
      <div className="sv-tiles">
        {tiles.map((t) => (
          <Link key={t.key} to={t.to} className="sv-tile">
            <span className={`sv-n${t.late && d.counts[t.key] ? ' is-bad' : ''}${d.counts[t.key] ? '' : ' is-zero'}`}>{d.counts[t.key]}</span>
            <span className="sv-label">{t.label}</span>
          </Link>
        ))}
      </div>
      <div className="sv-grid">
        <section className="sv-card" aria-label="Workload by care manager">
          <Typography.Title level={5}>Workload by care manager</Typography.Title>
          <div className="sv-table" role="table">
            <div className="sv-tr sv-th" role="row"><span role="columnheader">Person</span><span role="columnheader">Caseload</span><span role="columnheader">Overdue tasks</span><span role="columnheader">No contact this month</span></div>
            {d.workload.map((w) => (
              <Link key={w.user_id} to={`/tasks?view=person&person=${w.user_id}`} className="sv-tr" role="row">
                <span role="cell" className="sv-person"><Avatar size={22} className="ss-avatar">{initials(personName(w.user_id))}</Avatar>{personName(w.user_id)}</span>
                <span role="cell">{w.caseload}</span>
                <span role="cell" className={w.overdue_tasks ? 'is-bad' : 'is-zero'}>{w.overdue_tasks}</span>
                <span role="cell" className={w.no_contact ? 'is-warn' : 'is-zero'}>{w.no_contact}</span>
              </Link>
            ))}
            {!d.workload.length && <Typography.Text type="secondary">No care managers {d.scope === 'team' ? 'on your team' : 'yet'}.</Typography.Text>}
          </div>
          <Link to="/tasks?view=workload">Workload by day</Link>
        </section>
        <section className="sv-card" aria-label="Clocks at risk">
          <Typography.Title level={5}>Deadlines in the next 3 days</Typography.Title>
          {d.clocks.length === 0 ? <Typography.Text type="secondary">No workflow deadline due in the next 3 days.</Typography.Text> : (
            <ul className="sv-list">{d.clocks.map((c, i) => (
              <li key={i}><Tag>{c.confirmed ? LABELS[String(c.label)] ?? String(c.label ?? 'Agency') : 'Not confirmed'}</Tag>{c.overdue ? <Typography.Text type="danger">{c.overdue} late</Typography.Text> : null}{c.overdue && c.soon ? ' · ' : ''}{c.soon ? <Typography.Text>{c.soon} due soon</Typography.Text> : null}</li>
            ))}</ul>
          )}
          <Typography.Title level={5} className="ss-gap-top">Monthly return file</Typography.Title>
          {d.returnFile ? (
            <Typography.Paragraph>
              <Link to="/exchange?tab=send">{d.returnFile.number}</Link> · {d.returnFile.status.replace(/_/g, ' ')}{d.returnFile.error_count ? <Typography.Text type="danger"> · {d.returnFile.error_count} problems to fix</Typography.Text> : null}
            </Typography.Paragraph>
          ) : <Typography.Paragraph type="secondary">No return file started yet. <Link to="/exchange?tab=send">Start one</Link></Typography.Paragraph>}
        </section>
      </div>
      <Typography.Paragraph type="secondary" className="mw-foot">{meta.user.name.split(' ')[0]}, these are counts across {d.scope === 'team' ? 'your team' : 'the agency'}; the lists behind them show only what you may see.</Typography.Paragraph>
    </div>
  );
}
