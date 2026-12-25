// Billing home: what waits for a person, in the order money moves, and where the charges of a period stand.
// Precedent: the work queue lists of the leading hospital and practice billing products: one row per queue with its items, the money in it, the age of the
// oldest item and what is due, hold reasons under the held charges, and empty queues left out until asked for.
import { formatNumber } from '../../lib/format';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { ListHead, ViewSwitch } from '../../ui/ListBar';
import { MoreActions, Nothing, Page } from '../../ui/Page';
import { useAll, useBilling } from './data';
import { EncountersTab } from './EncountersTab';
import { RevenueTab } from './RevenueTab';
import { AgeTag, count, DeadlineTag, LoadError, Money, money, NoAccess, paths, usePhone, usePickLabel } from './shared';

interface Child { key: string; count: number; amount: number | null; oldest: string | null; reason?: string; /** One problem that holds many charges, with who puts it right. */ title?: string; owner?: string | null; staff?: string | null; payer?: string | null }
interface Queue extends Child { stage: string; label: string; dueSoon: number; overdue: number; children?: Child[] }
interface Row { id: string; key: string; stage: string; label: string; count: number; amount: number | null; oldest: string | null; dueSoon: number; overdue: number; to: string; under?: boolean; children?: Row[] }

const STAGES: Record<string, string> = { charges: 'Charges', claims: 'Claims', payer: 'Payer response', payments: 'Payments', follow_up: 'Follow-up' };
const LINKS: Record<string, string> = {
  held: `${paths.charges}?tab=held`, eligibility: '/eligibility', deadline: `${paths.charges}?tab=deadline`, ready: `${paths.charges}?tab=ready`, draft: `${paths.claims}?tab=draft`, approved: `${paths.claims}?tab=approved`, batches: `${paths.batches}?tab=ready`,
  waiting999: `${paths.batches}?tab=waiting`, rejected: `${paths.claims}?tab=rejected`, no_answer: `${paths.claims}?tab=no_response`, to_post: paths.remittances, unmatched: `${paths.remittances}?tab=unmatched`, deposits: `${paths.remittances}?tab=deposit`,
  denials: `${paths.followUp}?tab=denial`, underpaid: `${paths.followUp}?tab=underpayment`, appeals: `${paths.followUp}?tab=appealed`, balance: `${paths.claims}?tab=balance`, write_offs: `${paths.balances}?tab=approve`, overpayments: paths.overpayments,
};

export function BillingHome() {
  const { can } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [empty, setEmpty] = useState(false);
  const work = can('claim.view') || can('service_line.view'); const figures = can('reports.view'); const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] }, can('program.view')); const ecm = can('service_line.view') && (programs.data ?? []).some((p) => p.type === 'ecm' || p.type === 'reentry');
  const asked = params.get('tab'); const tab = asked === 'encounters' && can('service_line.view') ? 'encounters' : figures && (asked === 'revenue' || !work) ? 'revenue' : 'work';
  const queues = useBilling<{ asOf: string; atStake: number | null; queues: Queue[] }>(['work-queues'], '/work-queues', { enabled: work });
  if (!work && !figures) return <Page><NoAccess what="see billing" /></Page>;
  const all = queues.data?.queues ?? []; const open = all.filter((q) => q.count > 0); const stake = queues.data?.atStake;
  const items = [...(tab === 'work' ? [{ key: 'empty', label: empty ? 'Hide empty queues' : 'Show empty queues', onClick: () => setEmpty(!empty) }] : []), ...(figures ? [{ key: 'reports', label: 'Billing reports', onClick: () => navigate(paths.reports) }, { key: 'close', label: 'Month close', onClick: () => navigate('/billing/month-close') }] : [])];
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Billing home" view={work && (figures || ecm) ? <ViewSwitch value={tab} onChange={(t) => setParams(t === 'work' ? {} : { tab: t })} views={[{ key: 'work', name: 'Work queues' }, figures && { key: 'revenue', name: 'Revenue' }, (ecm || tab === 'encounters') && { key: 'encounters', name: 'ECM encounters' }]} /> : <ViewSwitch value="work" views={[{ key: 'work', name: 'Billing home' }]} />} about={tab === 'work' && open.length > 0 && stake !== null && stake !== undefined ? `${money(stake)} waits in ${count(open.length, 'queue')}` : undefined} actions={items.length > 0 && <MoreActions items={items} />} />
      {tab === 'revenue' ? <RevenueTab /> : tab === 'encounters' ? <EncountersTab /> : queues.error ? <LoadError error={queues.error} onRetry={() => void queues.refetch()} title="Could not load the work queues" /> : <Queues all={empty ? all : open} loading={queues.isLoading} />}
    </Page>
  );
}

function Queues({ all, loading }: { all: Queue[]; loading: boolean }) {
  const pick = usePickLabel(); const phone = usePhone(); const amounts = all.some((q) => q.amount !== null);
  const rows = all.map((q): Row => ({ ...q, id: q.key, to: LINKS[q.key] ?? paths.home, children: q.children?.length ? q.children.map((c): Row => ({ ...c, id: `${q.key}:${c.key}`, stage: q.stage, label: c.title ? `${c.title}${c.owner ? ` (${c.owner})` : ''}` : pick('hold_reason', c.reason ?? c.key), dueSoon: 0, overdue: 0, to: `${paths.charges}?tab=held&hold=${c.reason ?? c.key}${c.staff ? `&staff=${c.staff}` : ''}${c.title && c.payer ? `&payer=${c.payer}` : ''}`, under: true })) : undefined }));
  // On a phone each hold reason is a block of its own under the held charges.
  const shown = phone ? rows.flatMap((r) => [{ ...r, children: undefined }, ...(r.children ?? [])]) : rows;
  return (
    <DataTable<Row> rowKey="id" loading={loading} dataSource={shown} pagination={false} scroll={{ x: 'max-content' }} opens={{ to: (r) => r.to }} cards={['Items']} locale={{ emptyText: <Nothing title="No billing work is waiting" /> }} columns={[
      { title: 'Work queue', key: 'q', render: (_, r) => (r.under ? r.label : <b>{r.label}</b>) },
      // A phone row says how many wait under the name, with the money at the right.
      ...(phone ? [] : [{ title: 'Stage', key: 's', render: (_: unknown, r: Row) => (r.under ? '' : STAGES[r.stage]) }]),
      { title: 'Items', key: 'n', align: 'right', render: (_, r) => (phone ? `${formatNumber(r.count)} waiting${r.overdue ? `, ${r.overdue} late` : ''}` : formatNumber(r.count)) },
      ...(amounts ? [{ title: 'At stake', key: 'a', align: 'right' as const, render: (_: unknown, r: Row) => (r.key === 'eligibility' || !r.count ? '' : <Money value={r.amount} />) }] : []),
      { title: 'Oldest', key: 'o', render: (_, r) => (!r.count || r.key === 'deadline' ? '' : <AgeTag since={r.oldest} />) },
      { title: 'Due', key: 'd', render: (_, r) => (r.key === 'deadline' && r.count ? <DeadlineTag date={r.oldest} showDate={false} /> : r.overdue ? <span className="ss-keep ss-due is-late">{`${r.overdue} late`}</span> : r.dueSoon ? <span className="ss-keep ss-due is-today">{`${r.dueSoon} due soon`}</span> : '') },
    ]} />
  );
}
