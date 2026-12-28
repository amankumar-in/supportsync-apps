// Outgoing referrals for the whole agency: a work queue split by state, with a board by status.
import { FilterFold } from '../../../platform/Views';
import { useEnteredInError } from '../../../platform/EnteredInError';
import { Input, Select } from 'antd';
import { useMemo, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Page, Panel } from '../../../ui/Page';
import { NewButton, ViewHead } from '../../../ui/ListBar';
import { useSize } from '../../../ui/size';
import { searchBox } from '../../../ui/Choose';
import { LoadError } from '../shared';
import { AGE_LABEL, fromRecord, fromWork, useClosedReferrals, useReferral, useWorklist, type RefRow } from './data';
import { NewReferralDrawer } from './NewReferral';
import { StatusDialog } from './ReferralActions';
import { ReferralBoard, ReferralTable } from './ReferralViews';

const VIEWS = ['open', 'overdue', 'stale', 'draft', 'board', 'closed'] as const; type View = (typeof VIEWS)[number]; type Path = 'own' | 'plan';
const EMPTY: Record<View, string> = { open: 'No open referrals', overdue: 'No overdue follow-ups', stale: 'No referrals awaiting updates', draft: 'No drafts', board: '', closed: 'No closed referrals' };
export function ReferralsOutPage() {
  const inError = useEnteredInError('referral_out');
  const { can, picklist } = useMeta(); const phone = useSize() === 'phone'; const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const view = (VIEWS as readonly string[]).includes(params.get('tab') ?? '') ? params.get('tab') as View : 'open';
  // Links elsewhere start one for a member (?new=1&member=&episode=). Older links opened one here (?open=).
  const creating = params.get('new') === '1'; const forMember = params.get('member'); const member = useRecord('member', creating && forMember ? forMember : undefined); const set = (k: string, v: string | null) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const [age, setAge] = useState<string>(); const [service, setService] = useState<string>(); const [search, setSearch] = useState(''); const [path, setPath] = useState<Path>('own'); const [move, setMove] = useState<{ id: string; status: string } | null>(null); const moving = useReferral(move?.id ?? null);
  const mine = params.get('mine') === '1'; const work = useWorklist({ mine }); const closed = useClosedReferrals(view === 'closed' || view === 'board'); const openRows = useMemo(() => (work.data?.referrals ?? []).map(fromWork), [work.data]); const closedRows = useMemo(() => (closed.data?.records ?? []).map((r) => fromRecord(r)), [closed.data]);
  if (params.get('open')) return <Navigate to={`/referrals-out/${params.get('open')}`} replace />;
  const fits = (r: RefRow) => (!service || r.service === service) && (!search.trim() || `${r.organization_name ?? ''} ${r.member_name} ${r.number ?? ''}`.toLowerCase().includes(search.trim().toLowerCase())) && (!age || view === 'closed' || view === 'board' || view === 'draft' || r.aging?.bucket === age);
  const pick: Record<View, () => RefRow[]> = { open: () => openRows.filter((r) => !r.draft), overdue: () => openRows.filter((r) => !r.draft && r.follow_up_overdue), stale: () => openRows.filter((r) => Boolean(r.aging?.stale)), draft: () => openRows.filter((r) => r.draft), board: () => [...openRows, ...closedRows].filter((r) => r.plan_tracked === (path === 'plan')), closed: () => closedRows };
  const rows = pick[view]().filter(fits); const c = work.data?.counts; const services = (picklist('referral_out_service')?.options ?? []).map((o) => ({ value: o.value, label: o.label })); const tab = (key: View, name: string, n?: number, late?: boolean) => ({ key, name, count: n, late });
  return (
    <Page cards className={phone ? 'ss-list ls-led' : undefined}>
      <ViewHead title="Outgoing referrals" value={view} onChange={(k) => set('tab', k === 'open' ? null : k)} views={[{ ...tab('open', 'Open', c?.open), title: 'Open referrals' }, tab('overdue', 'Follow-up overdue', c?.followUpOverdue, true), tab('stale', 'No response', c?.stale), tab('draft', 'Drafts', c?.drafts), tab('board', 'Board'), { ...tab('closed', 'Closed'), title: 'Closed cases' }]}
        actions={<>{inError.items.length > 0 && <MoreActions items={inError.items} />}{can('referral_out.create') && <NewButton words="New referral" onClick={() => set('new', '1')} />}</>} />
      {inError.modal}
      <Panel>
      <div className="ss-list-toolbar">
        <Input className="cr-search" allowClear prefix={<Icon name="search" size={16} />} placeholder="Search referrals" aria-label="Search referrals" value={search} onChange={(e) => setSearch(e.target.value)} />
        <FilterFold active={[service, age, mine].filter(Boolean).length}>
        <Select className="cr-filter" allowClear placeholder="Service" aria-label="Service" showSearch={searchBox(services.length)} value={service} onChange={setService} options={services} />
        {['open', 'overdue', 'stale'].includes(view) && <Select className="cr-filter" allowClear placeholder="Days since sent" aria-label="Days since sent" value={age} onChange={setAge} options={Object.entries(AGE_LABEL).map(([value, label]) => ({ value, label }))} />}
        {view === 'board' && <Select<Path> className="cr-filter" aria-label="Path" value={path} onChange={setPath} options={[{ value: 'own', label: 'Not tracked by a plan' }, { value: 'plan', label: 'Tracked by a health plan' }]} />}
        <Select className="cr-filter" allowClear aria-label="Owner" placeholder="All owners" value={mine ? 'mine' : undefined} onChange={(v?: string) => set('mine', v ? '1' : null)} options={[{ value: 'mine', label: 'My referrals' }]} />
        </FilterFold>
        <span className="ls-sort-slot" />
      </div>
      {work.error || (view === 'closed' && closed.error) ? <LoadError error={work.error ?? closed.error} onRetry={() => { void work.refetch(); void closed.refetch(); }} />
        : view === 'board' ? <ReferralBoard rows={rows} tracked={path === 'plan'} canEdit={can('referral_out.edit')} onMove={(r, status) => setMove({ id: r.id, status })} />
          : <ReferralTable rows={rows} loading={view === 'closed' ? closed.isLoading : work.isLoading} empty={EMPTY[view]} view={view === 'closed' ? 'closed' : view === 'draft' ? 'draft' : 'open'} />}
      </Panel>
      {move && moving.data && <StatusDialog referral={moving.data} preset={move.status} onClose={() => setMove(null)} />}
      {creating && (!forMember || member.data || member.error) && <NewReferralDrawer open onClose={() => setParams({}, { replace: true })} onCreated={(r) => navigate(`/referrals-out/${r.id}`)} member={forMember && member.data ? { id: forMember, name: String(member.data._name ?? '') } : null} from={params.get('episode') ? { episodeId: params.get('episode') } : null} />}
    </Page>
  );
}
