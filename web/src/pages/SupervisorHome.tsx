// Supervisor dashboard (research appendix A, CM-S19 and CM-101; TASK-233 to TASK-239, REPT-181 to REPT-184; screen-precedents.md "Home: Supervisor"). Counts only, never member names. Each count
// holds what this person may open, and opens the list of it. Precedent: the follow-up lists of a Salesforce Health Cloud home, grouped by the work they belong to and not by a wall of tiles.
import { useQuery } from '@tanstack/react-query';
import { Button, Segmented, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { count } from '../lib/format';
import { Face } from '../ui/Face';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Nothing, Status } from '../ui/Page';
import { Board, Card, Split, Thin } from './AgencyGlance';
import '../styles/home.css';

interface Data {
  today: string; scope: 'team' | 'all'; hasTeam: boolean; program_id: string | null; programs: Array<{ id: string; name: string }>; site_id: string | null; sites: Array<{ id: string; name: string }>;
  lists: Record<string, string[]>; counts: Record<string, number>; rejected: Array<{ cause: string | null; n: number }>;
  workload: Array<{ user_id: string; caseload: number; high_acuity: number; backup: number | null; enrolled: number; contacts: number; overdue_tasks: number; no_contact: number; clocks_at_risk: number; holds: number }>;
  clocks: Array<{ label: string | null; confirmed: boolean; at_risk: number; due: number; overdue: number; met: number; missed: number }>;
  returnFile: { id: string; status: string; number: string; rows_to_fix: number; period_start: string | null } | null;
}
interface Line { key: string; label: string; to?: string; late?: boolean; n?: number; /** The group this count belongs to, said on the count itself. */ of?: string }
const SOURCES: Record<string, string> = { LAW: 'Law', DHCS: 'DHCS', PLAN: 'Health plan', AGENCY: 'Agency' };
/** The choice stays on this computer, so the page opens the way this person left it. */
const KEPT = 'ss-supervisor-scope';
const kept = (): { scope: 'team' | 'all'; program: string | null; site: string | null } => { try { const v = JSON.parse(localStorage.getItem(KEPT) ?? '{}') as { scope?: string; program?: string | null; site?: string | null }; return { scope: v.scope === 'all' ? 'all' : 'team', program: v.program ?? null, site: v.site ?? null }; } catch { return { scope: 'team', program: null, site: null }; } };

export function SupervisorHome() {
  const { personName, option, can } = useMeta();
  const [choice, setChoice] = useState(kept); const choose = (next: Partial<ReturnType<typeof kept>>) => { const v = { ...choice, ...next }; setChoice(v); try { localStorage.setItem(KEPT, JSON.stringify(v)); } catch { /* private window */ } };
  const q = useQuery({ queryKey: ['home', 'supervisor', choice.scope, choice.program, choice.site], queryFn: () => api<Data>(`/api/home/supervisor?scope=${choice.scope}${choice.program ? `&program=${choice.program}` : ''}${choice.site ? `&site=${choice.site}` : ''}`), refetchInterval: 120_000, placeholderData: (before) => before });
  if (q.isPending) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Nothing title="Dashboard could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const d = q.data;
  /** Work that waits is listed only where there is some. */
  // Every list of counts: a row that says 0 is left out, so the rows with work are not lost among them.
  // Every list of counts: a row that says 0 is left out, so the rows with work are not lost among them.
  const lines = (items: Line[]) => { const some = items.filter((t) => (t.n ?? d.counts[t.key] ?? 0) > 0); return some.length ? rows(some) : <p className="ag-quiet">None</p>; };
  const rows = (items: Line[]) => (
    <ul className="ag-counts l-list">
      {items.map((t) => {
        const n = t.n ?? d.counts[t.key] ?? 0; const text = <><span>{t.label}{t.of && <small>{t.of}</small>}</span><b className={`ss-num${t.late ? ' is-late' : ''}`}>{n}</b>{t.to && <Icon name="right" size={16} />}</>;
        return <li key={t.key}>{t.to ? <Link to={t.to} state={d.lists[t.key] ? { list: { name: t.label, ids: d.lists[t.key] } } : undefined}>{text}</Link> : <div>{text}</div>}</li>;
      })}
    </ul>
  );
  const rejected = d.rejected.map((r): Line => ({ key: `rejected:${r.cause}`, label: r.cause ? option('denial_root_cause', r.cause)?.label ?? r.cause : 'No cause recorded', n: r.n, ...(can('work_item.view') ? { to: '/billing/follow-up' } : {}) }));
  const REFERRALS: Line[] = [{ key: 'referrals30', label: '0–30 days', to: '/o/referral' }, { key: 'referrals60', label: '31–60 days', to: '/o/referral' }, { key: 'referrals90', label: '61–90 days', to: '/o/referral' }, { key: 'referralsOlder', label: 'Over 90 days', to: '/o/referral' }];
  const FORMS: Line[] = [{ key: 'holds', label: 'Open holds', to: '/o/plan_form' }, { key: 'formsReview', label: 'Pending review', to: '/o/plan_form' }, { key: 'formsReturned', label: 'Returned for changes', to: '/o/plan_form' }, { key: 'formsUnsent', label: 'Final, not submitted', to: '/o/plan_form' }, { key: 'formsRejected', label: 'Rejected by the plan', to: '/o/plan_form', late: true }];
  const some = (items: Line[]) => items.reduce((n, t) => n + (d.counts[t.key] ?? 0), 0);
  const file = d.returnFile; const contacts = (w: Data['workload'][number]) => (w.enrolled ? (w.contacts / w.enrolled).toFixed(1) : '');
  const team = [...d.workload].sort((x, y) => y.overdue_tasks - x.overdue_tasks || y.clocks_at_risk - x.clocks_at_risk); const most = Math.max(...team.map((w) => w.caseload), 1);
  const ages = REFERRALS.map((r) => ({ label: r.label, value: d.counts[r.key] ?? 0, shown: String(d.counts[r.key] ?? 0) })).filter((x) => x.value > 0);
  const chip = (n: number, word: string, late?: boolean) => (n > 0 ? <span className={`ag-chip${late ? ' is-late' : ''}`}>{n} {word}</span> : null);
  // Who carries how much is the supervisor's first question: the person who needs help first stands first.
  const workload = (
          <Card title="Workload" to="/tasks?view=workload" lead>
          {team.length ? (
            <ul className="ag-team l-list">
              {team.map((w) => (
                <li key={w.user_id}>
                  <Link to={`/tasks?view=person&person=${w.user_id}`}>
                    <Face name={personName(w.user_id)} />
                    <span className="ag-team-who"><b>{personName(w.user_id)}</b><small>{[count(w.caseload, 'case'), !d.program_id && !d.site_id && w.backup ? `${w.backup} as backup` : null].filter(Boolean).join(' · ')}</small>{contacts(w) && <small>{contacts(w)} contacts per member this month</small>}</span>
                    {w.caseload > 0 ? <Thin values={[w.caseload]} of={most} /> : <span />}
                    <span className="ag-chips">{chip(w.overdue_tasks, 'overdue', true)}{chip(w.clocks_at_risk, 'at risk', true)}{chip(w.no_contact, 'no contact')}{chip(w.high_acuity, 'high acuity')}{chip(w.holds, w.holds === 1 ? 'hold' : 'holds')}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="ag-quiet">No care managers</p>}
        </Card>
        );
  const cases = (
          <Card title="Cases" to={null}>
          {lines([
            { key: 'unassigned', label: 'No care manager', to: '/o/episode' },
            { key: 'missedOutreach', label: 'No outreach in 7 days', to: '/o/episode' },
            { key: 'noContact', label: 'No contact this month', to: '/o/episode' },
            { key: 'assessmentsDue', label: 'Assessments due in 7 days', to: '/o/episode' },
            { key: 'carePlansDue', label: 'Care plans due in 7 days', to: '/o/episode' },
            { key: 'authWindows', label: 'Authorizations ending in 30 days', to: '/o/authorization' },
            { key: 'transitions', label: 'Open hospital follow-ups', to: '/clinical/hospital-follow-ups' },
          ])}
          {can('reports.view') && can('member.view') && <div className="ag-foot"><Link to="/reports?view=quality">Care gaps by measure</Link></div>}
        </Card>
        );
  // What stands in the way of cases, each only while it has something. The second count is of every referral of a plan, accepted ones too, until the plan was told how it ended: it is larger than the open ones, and says so.
  const referrals = some(REFERRALS) + (d.counts.noStatus ?? 0) > 0 && (
          <Card title="Referrals" to={null}>
            {ages.length > 1 && <Split name="Open referrals by age" parts={ages} />}
            {lines([...(ages.length > 1 ? [] : REFERRALS.map((r) => ({ ...r, of: 'Open' }))), { key: 'noStatus', label: 'Plan not told the status for over 31 days', to: '/o/referral', late: true, of: 'Open and accepted' }])}
            {ages.length > 1 && <div className="ag-foot"><Link to="/o/referral">Open referrals</Link></div>}
          </Card>
        );
  const forms = some(FORMS) > 0 && <Card title="Plan forms on hold" to={null}>{lines(FORMS)}</Card>;
  const money = (d.counts.held ?? 0) + rejected.length > 0 && <Card title="Charges and claims on hold" to={null}>{lines([{ key: 'held', label: 'Held charges', ...(can('service_line.view') ? { to: '/billing/charges?show=held' } : {}) }, ...rejected.map((r) => ({ ...r, of: 'Rejected claims' }))])}</Card>;
  const deadlines = (
          <Card title="Deadlines" to={null}>
          {d.clocks.length ? (
            <ul className="ag-clocks l-list">
              {d.clocks.map((c) => (
                <li key={`${c.label}:${c.confirmed}`}>
                  <span className="l-flex l-mid l-g8"><b>{SOURCES[String(c.label)] ?? 'Agency'}</b>{!c.confirmed && <Status tone="warn">Not confirmed</Status>}</span>
                  <span className="ag-chips">{chip(c.overdue, 'overdue', true)}{chip(c.at_risk, 'at risk', true)}{chip(c.due, 'due in 7 days')}{chip(c.met, 'met this month')}{chip(c.missed, 'missed this month', true)}{c.overdue + c.at_risk + c.due + c.met + c.missed === 0 && <span className="ag-quiet">None this month</span>}</span>
                </li>
              ))}
            </ul>
          ) : <p className="ag-quiet">No deadlines this month</p>}
          <div className="ag-foot l-flex l-wrap l-g8">{file
            ? <><Link to={`/exchange/files/${file.id}`}>Return file {file.number}</Link><span>{option('exchange_file_status', file.status)?.label ?? file.status.replace(/_/g, ' ')}</span>{file.rows_to_fix > 0 && <span className="l-bad l-strong">{count(file.rows_to_fix, 'row')} to fix</span>}</>
            : <Link to="/exchange?tab=send">Start return file</Link>}</div>
        </Card>
        );
  return (
    <section className="ag" aria-label="The team">
      <header className="ag-head l-flex l-mid l-wrap">
        <h2>{d.hasTeam && choice.scope === 'team' ? 'Your team' : 'The agency'}</h2>
        <span className="ag-choose l-flex l-wrap l-mid l-g8">
          {d.programs.length > 1 && <Select value={choice.program ?? ''} onChange={(v) => choose({ program: v || null })} aria-label="Program" popupMatchSelectWidth={false} options={[{ value: '', label: 'All programs' }, ...d.programs.map((p) => ({ value: p.id, label: p.name }))]} />}
          {d.sites.length > 1 && <Select value={choice.site ?? ''} onChange={(v) => choose({ site: v || null })} aria-label="Site" popupMatchSelectWidth={false} options={[{ value: '', label: 'All sites' }, ...d.sites.map((x) => ({ value: x.id, label: x.name }))]} />}
          {d.hasTeam && <Segmented value={choice.scope} onChange={(v) => choose({ scope: v as 'team' | 'all' })} options={[{ value: 'team', label: 'My team' }, { value: 'all', label: 'Whole agency' }]} aria-label="Scope" />}
        </span>
      </header>
      <Board lead={workload} pair={[referrals, money, forms]} side={[cases, deadlines]} order={[workload, cases, referrals, forms, money, deadlines]} />
    </section>
  );
}
