// Referrals out for the whole agency: the open work list with aging, a board by status, overdue follow-ups and finished referrals.
// Laid out as a work queue: the counts sit on the views themselves and in the age filter, not in a row of tiles.
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Input, Result, Segmented, Select, Switch, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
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
  const [openId, setOpenId] = useState<string | null>(null);
  const [preset, setPreset] = useState<LoopStatus | null>(null);
  const [creating, setCreating] = useState(false);
  const allowed = can('referral_out.view');
  const worklist = useWorklist({ mine });
  const closed = useClosedReferrals(allowed && (view === 'closed' || view === 'board'));

  const openRows = useMemo(() => (worklist.data?.referrals ?? []).map(fromWork), [worklist.data]);
  const closedRows = useMemo(() => (closed.data ?? []).map((r) => fromRecord(r)), [closed.data]);
  const matches = (r: RefRow) => (!service || r.service === service) && (!search.trim() || `${r.organization_name ?? ''} ${r.member_name} ${r.number ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const byAge = (r: RefRow) => age === 'any' || r.aging?.bucket === age;
  const rows = view === 'closed' ? closedRows.filter(matches) : view === 'overdue' ? openRows.filter((r) => r.follow_up_overdue && byAge(r) && matches(r)) : view === 'stale' ? openRows.filter((r) => Boolean(r.aging?.stale) && byAge(r) && matches(r)) : view === 'board' ? [...openRows, ...closedRows.filter((r) => r.loop_status === 'loop_closed')].filter(matches) : openRows.filter((r) => byAge(r) && matches(r));

  if (!allowed) return <Result status="403" title="You do not have access to referrals out" />;
  const counts = worklist.data?.counts;
  const n = (value: number | undefined) => (value === undefined ? '' : ` (${value})`);
  const services = (picklist('referral_out_service')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="ss-page">
      <PageHead title="Outgoing referrals" sub="Referrals to outside providers and community resources, tracked to closed loop."
        extra={can('referral_out.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New referral out</Button> : undefined} />
      {worklist.error ? <LoadError error={worklist.error} onRetry={() => void worklist.refetch()} /> : (
        <>
          <div className="cl-toolbar">
            <Segmented<View> aria-label="View" value={view} onChange={setView} options={[{ value: 'open', label: `Open${n(counts?.open)}` }, { value: 'overdue', label: `Follow-up overdue${n(counts?.followUpOverdue)}` }, { value: 'stale', label: `No recent update${n(counts?.stale)}` }, { value: 'board', label: 'Board' }, { value: 'closed', label: 'Finished' }]} />
            <Input className="cl-toolbar-search" allowClear prefix={<SearchOutlined />} placeholder="Search organization or member" aria-label="Search organization or member" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select className="clc-filter" allowClear placeholder="All services" aria-label="Service" showSearch={{ optionFilterProp: 'label' }} value={service ?? undefined} onChange={(v) => setService(v ?? null)} options={services} />
            {view !== 'closed' && view !== 'board' && <Select<Age> className="clc-filter" aria-label="How long the referral has been open" value={age} onChange={setAge} options={[{ value: 'any', label: 'Any age' }, { value: 'under_30', label: `${AGE_LABEL.under_30}${n(counts?.under30)}` }, { value: '30_to_59', label: `${AGE_LABEL['30_to_59']}${n(counts?.from30)}` }, { value: '60_to_89', label: `${AGE_LABEL['60_to_89']}${n(counts?.from60)}` }, { value: '90_plus', label: `${AGE_LABEL['90_plus']}${n(counts?.from90)}` }]} />}
            <label className="cl-row"><Switch checked={mine} onChange={setMine} aria-label="Only mine" /> <span>Only mine</span></label>
          </div>
          {view === 'stale' && worklist.data && <Typography.Paragraph type="secondary">Open referrals with no status entry for more than {worklist.data.staleDays} days.</Typography.Paragraph>}
          {view === 'closed' && closed.error ? <LoadError error={closed.error} onRetry={() => void closed.refetch()} /> : view === 'board' ? (
            <>
              <Typography.Paragraph type="secondary">Drag a card to another column, or use its Move button, to record a new status. You confirm the date before it is saved.</Typography.Paragraph>
              <ReferralBoard rows={rows} canEdit={can('referral_out.edit')} onOpen={setOpenId} onMove={(row, status) => { setPreset(status); setOpenId(row.id); }} />
            </>
          ) : (
            <ReferralTable rows={rows} loading={view === 'closed' ? closed.isLoading : worklist.isLoading} onOpen={setOpenId} staleDays={worklist.data?.staleDays}
              empty={view === 'closed' ? 'No finished referrals yet.' : view === 'overdue' ? 'No follow-ups are overdue.' : view === 'stale' ? 'Every open referral has a recent status.' : search || service || age !== 'any' || mine ? 'No open referrals match.' : 'No open referrals. Create one from here or from a member’s chart.'} />
          )}
        </>
      )}
      <ReferralDrawer id={openId} onClose={() => { setOpenId(null); setPreset(null); }} onOpenOther={setOpenId} statusPreset={preset} onPresetUsed={() => setPreset(null)} />
      <NewReferralDrawer open={creating} onClose={() => setCreating(false)} onCreated={(r) => setOpenId(r.id)} />
    </div>
  );
}
