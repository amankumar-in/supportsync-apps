// Billing home: what waits for a person, in the order money moves, and where the charges of a period stand.
// Precedent: the work queue lists of the leading hospital and practice billing products: one row per queue with its items, the money in it, the age of the
// oldest item and what is due, hold reasons under the held charges, and empty queues left out until asked for.
import { BalancesPage } from './BalancesPage';
import { MonthClosePage } from './MonthClose';
import { useViews } from '../../platform/Views';
import { HOME_VIEWS, HomeFrame, States, type HomeView } from './PaymentsFrame';
import { formatNumber } from '../../lib/format';
import { Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Page } from '../../ui/Page';
import { useAll, useBilling } from './data';
import { EncountersTab } from './EncountersTab';
import { RevenueTab } from './RevenueTab';
import { AgeTag, count, DeadlineTag, LoadError, Money, money, NoAccess, paths, usePickLabel } from './shared';
import { QUEUE_LINKS } from './queue-links';

interface Child { key: string; count: number; amount: number | null; oldest: string | null; reason?: string; /** One problem that holds many charges, with who puts it right. */ title?: string; owner?: string | null; staff?: string | null; payer?: string | null }
interface Queue extends Child { stage: string; label: string; dueSoon: number; overdue: number; children?: Child[] }

const STAGES: Record<string, string> = { charges: 'Charges', claims: 'Claims', payer: 'Payer response', payments: 'Payments', follow_up: 'Follow-up' };

const SHOW: Record<HomeView, () => React.ReactNode> = { home: () => <Overview />, balances: () => <BalancesPage />, close: () => <MonthClosePage /> };
/** Billing: the work queues and figures, with open balances and the month close as views of the same page. */
export function BillingHome() { const { view, closed } = useViews(HOME_VIEWS); return view ? SHOW[view]() : <Page><NoAccess what={`see ${closed ?? 'billing'}`} /></Page>; }

function Overview() {
  const { can } = useMeta(); const navigate = useNavigate(); const [params] = useSearchParams(); const [empty, setEmpty] = useState(false);
  const work = can('claim.view') || can('service_line.view'); const figures = can('reports.view'); const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] }, can('program.view')); const ecm = can('service_line.view') && (programs.data ?? []).some((p) => p.type === 'ecm' || p.type === 'reentry');
  const asked = params.get('tab'); const tab = asked === 'encounters' && can('service_line.view') ? 'encounters' : figures && (asked === 'revenue' || !work) ? 'revenue' : 'work';
  const queues = useBilling<{ asOf: string; atStake: number | null; queues: Queue[] }>(['work-queues'], '/work-queues', { enabled: work });
  if (!work && !figures) return null;
  const all = queues.data?.queues ?? []; const open = all.filter((q) => q.count > 0); const stake = queues.data?.atStake;
  const items = [...(tab === 'work' ? [{ key: 'empty', label: empty ? 'Hide empty queues' : 'Show empty queues', onClick: () => setEmpty(!empty) }] : []), ...(figures ? [{ key: 'reports', label: 'Billing reports', onClick: () => navigate(paths.reports) }] : [])];
  return (
    <HomeFrame bare={tab === 'work'} actions={items.length > 0 && <MoreActions items={items} />}>
      {work && (figures || ecm) && <States value={tab} options={[{ value: 'work', label: 'Work queues' }, figures && { value: 'revenue' as const, label: 'Revenue' }, (ecm || tab === 'encounters') && { value: 'encounters' as const, label: 'ECM encounters' }]} />}
      {tab === 'revenue' ? <RevenueTab /> : tab === 'encounters' ? <EncountersTab /> : queues.error ? <LoadError error={queues.error} onRetry={() => void queues.refetch()} title="Could not load the work queues" /> : <Queues all={empty ? all : open} stake={stake ?? null} loading={queues.isLoading} />}
    </HomeFrame>
  );
}

/** What the money is waiting for: the sum at the top, what cannot wait beside it, then the queues in the order money moves. */
function Queues({ all, stake, loading }: { all: Queue[]; stake: number | null; loading: boolean }) {
  const pick = usePickLabel(); const [shown, setShown] = useState(false);
  if (loading) return <section className="bl-sheet-of"><Skeleton active paragraph={{ rows: 10 }} /></section>;
  if (!all.length) return <section className="bl-sheet-of"><Nothing sign="check" title="No billing work is waiting" /></section>;
  const to = (q: Queue) => QUEUE_LINKS[q.key] ?? paths.home; const due = (q: Queue) => (q.key === 'deadline' && q.count ? <DeadlineTag date={q.oldest} showDate={false} /> : q.overdue ? <span className="bl-tone is-bad">{q.overdue} overdue</span> : q.dueSoon ? <span className="bl-tone is-warn">{q.dueSoon} due soon</span> : null);
  // First what is past its day, then what comes near it. Nothing is called urgent when nothing is.
  const near = (q: Queue) => q.key === 'deadline' && q.count > 0; const urgent = all.filter((q) => q.overdue || near(q) || q.dueSoon).sort((a, b) => (b.overdue ? 1 : 0) - (a.overdue ? 1 : 0) || (near(b) ? 1 : 0) - (near(a) ? 1 : 0) || Number(b.amount ?? 0) - Number(a.amount ?? 0)).slice(0, 3);
  const amount = (q: Child) => (q.key === 'eligibility' || !q.count || q.amount === null ? null : <Money value={q.amount} />);
  return (
    <>
      <section className={`bl-first${urgent.length ? '' : ' is-calm'}`}>
        {stake !== null && <div className="bl-stake"><span>Waiting in billing</span><b>{money(stake)}</b><small>Each charge counted once</small></div>}
        {urgent.length > 0 && <div className="bl-urgent"><h2>Do first</h2><ul>{urgent.map((q) => <li key={q.key}><Link to={to(q)}><span><b>{q.label}</b><small>{due(q)}</small></span>{amount(q)}<Icon name="right" size={16} /></Link></li>)}</ul></div>}
      </section>
      <div className="bl-stages-of">{Object.keys(STAGES).filter((s) => all.some((q) => q.stage === s)).map((s) => (
        <section key={s} className="bl-stage-of"><h2>{STAGES[s]}</h2><ul>{all.filter((q) => q.stage === s).map((q) => (
          <li key={q.key}>
            <Link to={to(q)}><b className="bl-stage-n">{formatNumber(q.count)}</b><span><b>{q.label}</b>{(due(q) || (q.count > 0 && q.oldest && q.key !== 'deadline')) && <small>{due(q)}{q.count > 0 && q.oldest && q.key !== 'deadline' && <span>Oldest <AgeTag since={q.oldest} /></span>}</small>}</span>{amount(q)}<Icon name="right" size={16} /></Link>
            {q.children?.length ? <>{shown && <ul>{q.children.map((c) => <li key={c.key}><Link to={`${paths.charges}?tab=held&hold=${c.reason ?? c.key}${c.staff ? `&staff=${c.staff}` : ''}${c.title && c.payer ? `&payer=${c.payer}` : ''}`}><b className="bl-stage-n">{formatNumber(c.count)}</b><span>{c.title ?? pick('hold_reason', c.reason ?? c.key)}{c.owner && <small>{c.owner}</small>}</span>{amount(c)}<Icon name="right" size={16} /></Link></li>)}</ul>}
              <button type="button" className="bl-why" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide reasons' : `Show ${count(q.children.length, 'reason')}`}<Icon name={shown ? 'up' : 'down'} size={12} /></button></> : null}
          </li>))}</ul></section>))}</div>
    </>
  );
}
