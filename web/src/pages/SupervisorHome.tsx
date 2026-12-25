// Supervisor dashboard (research appendix A, CM-S19 and CM-101; TASK-233 to TASK-239, REPT-181 to REPT-184; screen-precedents.md "Home: Supervisor"). Counts only, never member names. Each count
// holds what this person may open, and opens the list of it. Precedent: the follow-up lists of a Salesforce Health Cloud home, grouped by the work they belong to and not by a wall of tiles.
import { useMyWork } from './MyWork';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Button, Segmented, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { count, initials } from '../lib/format';
import { useMeta } from '../lib/meta';
import { DataTable } from '../platform/DataTable';
import { Count, Nothing, Section, Status } from '../ui/Page';
import '../styles/home.css';

interface Data {
  today: string; scope: 'team' | 'all'; hasTeam: boolean; program_id: string | null; programs: Array<{ id: string; name: string }>; site_id: string | null; sites: Array<{ id: string; name: string }>;
  lists: Record<string, string[]>; counts: Record<string, number>; rejected: Array<{ ids: string[]; cause: string | null; n: number }>;
  workload: Array<{ user_id: string; caseload: number; high_acuity: number; backup: number | null; enrolled: number; contacts: number; overdue_tasks: number; no_contact: number; clocks_at_risk: number; holds: number }>;
  clocks: Array<{ label: string | null; confirmed: boolean; at_risk: number; due: number; overdue: number; met: number; missed: number }>;
  returnFile: { id: string; status: string; number: string; rows_to_fix: number; period_start: string | null } | null;
}
interface Line { ids?: string[]; key: string; label: string; to?: string; late?: boolean; n?: number }
const SOURCES: Record<string, string> = { LAW: 'Law', DHCS: 'DHCS', PLAN: 'Health plan', AGENCY: 'Agency' };
/** The choice stays on this computer, so the page opens the way this person left it. */
const KEPT = 'ss-supervisor-scope';
const kept = (): { scope: 'team' | 'all'; program: string | null; site: string | null } => { try { const v = JSON.parse(localStorage.getItem(KEPT) ?? '{}') as { scope?: string; program?: string | null; site?: string | null }; return { scope: v.scope === 'all' ? 'all' : 'team', program: v.program ?? null, site: v.site ?? null }; } catch { return { scope: 'team', program: null, site: null }; } };

/** Whose cases are counted: chosen on the Cases panel, and every figure under it follows. */
export function useSupervisorChoice() {
  const [choice, setChoice] = useState(kept); const choose = (next: Partial<ReturnType<typeof kept>>) => { const v = { ...choice, ...next }; setChoice(v); try { localStorage.setItem(KEPT, JSON.stringify(v)); } catch { /* private window */ } };
  return { choice, choose };
}
type Chosen = ReturnType<typeof useSupervisorChoice>;

/** `part` "cases" stands beside what waits for the supervisor; "rest" under both. */
export function SupervisorHome({ part, choice, choose }: Chosen & { part: 'cases' | 'rest' }) {
  const { personName, option, can } = useMeta();
  const work = useMyWork();
  const q = useQuery({ queryKey: ['home', 'supervisor', choice.scope, choice.program, choice.site], queryFn: () => api<Data>(`/api/home/supervisor?scope=${choice.scope}${choice.program ? `&program=${choice.program}` : ''}${choice.site ? `&site=${choice.site}` : ''}`), refetchInterval: 120_000, placeholderData: (before) => before });
  if (q.isPending) return <Skeleton active paragraph={{ rows: part === 'cases' ? 6 : 10 }} />;
  if ((q.error || !q.data) && part === 'rest') return null;
  if (q.error || !q.data) return <Nothing title="Dashboard could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const d = q.data;
  /** Work that waits is listed only where there is some. */
  // Every list of counts: a row that says 0 is left out, so the rows with work are not lost among them.
  const waiting = (items: Line[]) => { const some = items.filter((t) => (t.n ?? d.counts[t.key] ?? 0) > 0); return some.length ? rows(some) : <p className="dy-none">None</p>; };
  const lines = waiting;
  const some = (...keys: string[]) => keys.some((k) => (d.counts[k] ?? 0) > 0);
  const rows = (items: Line[]) => (
    <ul className="hm-counts">
      {items.map((t) => {
        const n = t.n ?? d.counts[t.key] ?? 0; const tone = n ? (t.late ? 'is-late' : undefined) : 'is-none'; const text = <><span>{t.label}</span><b>{n}</b></>;
        return <li key={t.key}>{t.to ? <Link to={t.to} state={t.ids ?? d.lists[t.key] ? { list: { name: t.label, ids: t.ids ?? d.lists[t.key] } } : undefined} className={tone}>{text}</Link> : <div className={tone}>{text}</div>}</li>;
      })}
    </ul>
  );
  const rejected = d.rejected.map((r): Line => ({ key: `rejected:${r.cause}`, label: r.cause ? option('denial_root_cause', r.cause)?.label ?? r.cause : 'No cause recorded', n: r.n, ids: r.ids, ...(can('work_item.view') ? { to: '/billing/follow-up' } : {}) }));
  const file = d.returnFile; const contacts = (w: Data['workload'][number]) => (w.enrolled ? (w.contacts / w.enrolled).toFixed(1) : '');
  if (part === 'cases') return (
      <Section
        title="Cases" className="hm-figures"
        extra={<span className="hm-scope">
          {d.programs.length > 1 && <Select value={choice.program ?? ''} onChange={(v) => choose({ program: v || null })} aria-label="Program" popupMatchSelectWidth={false} options={[{ value: '', label: 'All programs' }, ...d.programs.map((p) => ({ value: p.id, label: p.name }))]} />}
          {d.sites.length > 1 && <Select value={choice.site ?? ''} onChange={(v) => choose({ site: v || null })} aria-label="Site" popupMatchSelectWidth={false} options={[{ value: '', label: 'All sites' }, ...d.sites.map((s) => ({ value: s.id, label: s.name }))]} />}
          {d.hasTeam && <Segmented value={choice.scope} onChange={(v) => choose({ scope: v as 'team' | 'all' })} options={[{ value: 'team', label: 'My team' }, { value: 'all', label: 'Whole agency' }]} aria-label="Scope" />}
        </span>}
      >
        {lines([
          { key: 'unassigned', label: 'No care manager', to: '/o/episode' },
          { key: 'missedOutreach', label: 'No outreach in 7 days', to: '/o/episode' },
          { key: 'noContact', label: 'No contact this month', to: '/o/episode' },
          { key: 'assessmentsDue', label: 'Assessments due in 7 days', to: '/o/episode' },
          { key: 'carePlansDue', label: 'Care plans due in 7 days', to: '/o/episode' },
          { key: 'authWindows', label: 'Authorizations ending in 30 days', to: '/o/authorization' },
          { key: 'transitions', label: 'Open hospital follow-ups', to: '/clinical/hospital-follow-ups' },
          { key: 'backup', label: 'Cases you back up', n: work.data?.backup ?? 0, to: '/o/episode', ids: work.data?.backup_ids },
        ])}
        {/* Quality gaps beside deadlines and stalled cases (TELE-210). The quality pages show what this person's role may see. */}
        {can('reports.view') && can('member.view') && <p className="hm-more"><Link to="/reports/quality">Care gaps by measure</Link></p>}
      </Section>
  );
  return (
    <>
      <div className="hm-two hm-below">
        {some('referrals30', 'referrals60', 'referrals90', 'referralsOlder', 'noStatus') && <Section title="Open referrals">
          {lines([
            { key: 'referrals30', label: '0–30 days', to: '/o/referral' }, { key: 'referrals60', label: '31–60 days', to: '/o/referral' }, { key: 'referrals90', label: '61–90 days', to: '/o/referral' },
            { key: 'referralsOlder', label: 'Over 90 days', to: '/o/referral' }, { key: 'noStatus', label: 'No status update for more than 31 days', to: '/o/referral', late: true },
          ])}
        </Section>}
        {some('holds', 'formsReview', 'formsReturned', 'formsUnsent', 'formsRejected') && <Section title="Plan forms on hold">
          {waiting([{ key: 'holds', label: 'Open holds', to: '/o/plan_form' }, { key: 'formsReview', label: 'Pending review', to: '/o/plan_form' }, { key: 'formsReturned', label: 'Returned for changes', to: '/o/plan_form' }, { key: 'formsUnsent', label: 'Final, not submitted', to: '/o/plan_form' }, { key: 'formsRejected', label: 'Rejected by the plan', to: '/o/plan_form', late: true }])}
        </Section>}
        {(d.counts.held ?? 0) + rejected.length > 0 && <Section title="Charges and claims on hold">
          {(d.counts.held ?? 0) > 0 && lines([{ key: 'held', label: 'Held charges', ...(can('service_line.view') ? { to: '/billing/charges?show=held' } : {}) }])}
          {rejected.length > 0 && <><h3 className="hm-sub">Rejected claims</h3>{lines(rejected)}</>}
        </Section>}
      </div>
      <Section title="Workload" extra={<Link to="/tasks?view=workload">Workload by day</Link>}>
        <DataTable
          opens={{ to: (w) => `/tasks?view=person&person=${w.user_id}` }} rowKey="user_id" dataSource={d.workload} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No care managers' }} cards={['Cases led', 'Overdue tasks', 'No contact this month']}
          columns={[
            { title: 'Staff member', key: 'name', render: (_, w) => <span className="ss-person"><Avatar size={28} className="ss-avatar">{initials(personName(w.user_id))}</Avatar><b>{personName(w.user_id)}</b></span> },
            { title: 'Cases led', dataIndex: 'caseload', align: 'right', render: (n: number) => <>{n}<span className="hm-phone"> {n === 1 ? 'member' : 'members'}</span></> }, ...(d.program_id || d.site_id ? [] : [{ title: 'Backup', dataIndex: 'backup', align: 'right' as const }]),
            { title: 'Contacts per member this month', key: 'contacts', align: 'right', render: (_, w) => contacts(w) },
            { title: 'High acuity', dataIndex: 'high_acuity', align: 'right' },
            { title: 'No contact this month', dataIndex: 'no_contact', align: 'right', render: (n: number) => <>{n}<span className="hm-phone"> without contact</span></> },
            { title: 'Overdue tasks', key: 'late', align: 'right', render: (_, w) => <>{w.overdue_tasks ? <Count n={w.overdue_tasks} tone="late" /> : 0}<span className="hm-phone"> overdue</span></> },
            { title: 'Deadlines at risk', key: 'clocks', align: 'right', render: (_, w) => (w.clocks_at_risk ? <Count n={w.clocks_at_risk} tone="late" /> : 0) },
            { title: 'Holds', dataIndex: 'holds', align: 'right' },
          ]}
        />
      </Section>
      <Section title="Deadlines">
        <DataTable
          opens={null} rowKey={(c) => `${c.label}:${c.confirmed}`} dataSource={d.clocks} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No deadlines this month' }} cards={['Overdue', 'Due in 7 days', 'Missed this month']}
          columns={[
            { title: 'Set by', key: 'label', render: (_, c) => <span className="ss-person"><b>{SOURCES[String(c.label)] ?? 'Agency'}</b>{!c.confirmed && <Status tone="warn">Not confirmed</Status>}</span> },
            { title: 'Overdue', key: 'overdue', align: 'right', render: (_, c) => (c.overdue ? <Count n={c.overdue} tone="late" /> : 0) }, { title: 'At risk', dataIndex: 'at_risk', align: 'right' }, { title: 'Due in 7 days', dataIndex: 'due', align: 'right' },
            { title: 'Met this month', dataIndex: 'met', align: 'right' }, { title: 'Missed this month', dataIndex: 'missed', align: 'right' },
          ]}
        />
      </Section>
      <Section title="Monthly return file">
        {file ? <ul className="hm-lines"><li><Link to={`/exchange/files/${file.id}`}>{file.number}</Link><span>{option('exchange_file_status', file.status)?.label ?? file.status.replace(/_/g, ' ')}</span>{file.rows_to_fix > 0 && <span className="dy-late">{count(file.rows_to_fix, 'row')} to fix</span>}</li></ul>
          : <p className="dy-none">No return file. <Link to="/exchange?tab=send">Start return file</Link></p>}
      </Section>
    </>
  );
}
