// Referrals out for the whole agency: the open work list with aging, a board by status, overdue follow-ups and finished referrals.
// Laid out as a work queue: the counts sit on the views themselves and in the age filter, not in a row of tiles.
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Input, Result, Segmented, Select, Switch, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { LoadError, PageHead } from '../shared';
import { AGE_LABEL, fromRecord, fromWork, useClosedReferrals, useWorklist, type LoopStatus, type RefRow } from './data';
import { NewReferralDrawer } from './NewReferral';
import { ReferralDrawer } from './ReferralDetail';
import { ReferralBoard, ReferralTable } from './ReferralViews';

type View = 'open' | 'board' | 'overdue' | 'stale' | 'closed';
type Age = 'any' | 'under_30' | '30_to_59' | '60_to_89' | '90_plus';

export function ReferralsOutPage() {
  const { can, picklist } = useMeta();
  const [view, setView] = useState<View>('open');
  const [age, setAge] = useState<Age>('any');
  const [mine, setMine] = useState(false);
  const [service, setService] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // Links elsewhere open a referral (?open=) or start one for a member (?new=1&member=&episode=).
  const [params, setParams] = useSearchParams();
  const openId = params.get('open'); const creating = params.get('new') === '1'; const forMember = params.get('member');
  const setOpenId = (id: string | null) => setParams(id ? { open: id } : {}, { replace: true });
  const setCreating = (on: boolean) => setParams(on ? { new: '1' } : {}, { replace: true });
  const member = useRecord('member', creating && forMember ? forMember : undefined);
  const [preset, setPreset] = useState<LoopStatus | null>(null);
  const allowed = can('referral_out.view');
  const worklist = useWorklist({ mine });
  const closed = useClosedReferrals(allowed && (view === 'closed' || view === 'board'));

  const openRows = useMemo(() => (worklist.data?.referrals ?? []).map(fromWork), [worklist.data]);
  const closedRows = useMemo(() => (closed.data ?? []).map((r) => fromRecord(r)), [closed.data]);
  const matches = (r: RefRow) => (!service || r.service === service) && (!search.trim() || `${r.organization_name ?? ''} ${r.member_name} ${r.number ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const byAge = (r: RefRow) => age === 'any' || r.aging?.bucket === age;
  const rows = view === 'closed' ? closedRows.filter(matches) : view === 'overdue' ? openRows.filter((r) => r.follow_up_overdue && byAge(r) && matches(r)) : view === 'stale' ? openRows.filter((r) => Boolean(r.aging?.stale) && byAge(r) && matches(r)) : view === 'board' ? [...openRows, ...closedRows.filter((r) => r.loop_status === 'loop_closed')].filter(matches) : openRows.filter((r) => byAge(r) && matches(r));

  if (!allowed) return <Result status="403" title="Access denied" />;
  const counts = worklist.data?.counts;
  const n = (value: number | undefined) => (value === undefined ? '' : ` (${value})`);
  const services = (picklist('referral_out_service')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="ss-page">
      <PageHead title="Outgoing referrals"
        extra={can('referral_out.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New referral</Button> : undefined} />
      {worklist.error ? <LoadError error={worklist.error} onRetry={() => void worklist.refetch()} /> : (
        <>
          <div className="cl-toolbar">
            <Segmented<View> aria-label="View" value={view} onChange={setView} options={[{ value: 'open', label: `Open${n(counts?.open)}` }, { value: 'overdue', label: `Follow-up overdue${n(counts?.followUpOverdue)}` }, { value: 'stale', label: `Stale${n(counts?.stale)}` }, { value: 'board', label: 'Board' }, { value: 'closed', label: 'Closed' }]} />
            <Input className="cl-toolbar-search" allowClear prefix={<SearchOutlined />} placeholder="Search referrals" aria-label="Search referrals" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select className="clc-filter" allowClear placeholder="Service" aria-label="Service" showSearch={{ optionFilterProp: 'label' }} value={service ?? undefined} onChange={(v) => setService(v ?? null)} options={services} />
            {view !== 'closed' && view !== 'board' && <Select<Age> className="clc-filter" aria-label="Age" value={age} onChange={setAge} options={[{ value: 'any', label: 'All ages' }, { value: 'under_30', label: `${AGE_LABEL.under_30}${n(counts?.under30)}` }, { value: '30_to_59', label: `${AGE_LABEL['30_to_59']}${n(counts?.from30)}` }, { value: '60_to_89', label: `${AGE_LABEL['60_to_89']}${n(counts?.from60)}` }, { value: '90_plus', label: `${AGE_LABEL['90_plus']}${n(counts?.from90)}` }]} />}
            <label className="cl-row"><Switch checked={mine} onChange={setMine} aria-label="My referrals" /> <span>My referrals</span></label>
          </div>
          {view === 'stale' && worklist.data && <Typography.Paragraph type="secondary">No status update for more than {worklist.data.staleDays} days.</Typography.Paragraph>}
          {view === 'closed' && closed.error ? <LoadError error={closed.error} onRetry={() => void closed.refetch()} /> : view === 'board' ? (
            <>
              <ReferralBoard rows={rows} canEdit={can('referral_out.edit')} onOpen={setOpenId} onMove={(row, status) => { setPreset(status); setOpenId(row.id); }} />
            </>
          ) : (
            <ReferralTable rows={rows} loading={view === 'closed' ? closed.isLoading : worklist.isLoading} onOpen={setOpenId} staleDays={worklist.data?.staleDays}
              empty={view === 'closed' ? 'No closed referrals' : view === 'overdue' ? 'No overdue follow-ups' : view === 'stale' ? 'No stale referrals' : 'No open referrals'} />
          )}
        </>
      )}
      <ReferralDrawer id={openId} onClose={() => { setOpenId(null); setPreset(null); }} onOpenOther={setOpenId} statusPreset={preset} onPresetUsed={() => setPreset(null)} />
      {(!forMember || member.data || member.error) && <NewReferralDrawer open={creating} onClose={() => setCreating(false)} onCreated={(r) => setOpenId(r.id)}
        member={forMember && member.data ? { id: forMember, name: String(member.data._name ?? '') } : null} from={params.get('episode') ? { episodeId: params.get('episode') } : undefined} />}
    </div>
  );
}
