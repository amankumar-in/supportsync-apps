// Referrals out for the whole agency: the open work list with aging, a board by status, overdue follow-ups and finished referrals.
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Input, Result, Segmented, Select, Switch, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { LoadError, PageHead, StatTile } from '../shared';
import { AGE_LABEL, fromRecord, fromWork, useClosedReferrals, useWorklist, type LoopStatus, type RefRow } from './data';
import { NewReferralDrawer } from './NewReferral';
import { ReferralDrawer } from './ReferralDetail';
import { ReferralBoard, ReferralTable } from './ReferralViews';

type View = 'open' | 'board' | 'overdue' | 'closed';
type Tile = 'open' | 'stale' | 'overdue' | 'under_30' | '30_to_59' | '60_to_89' | '90_plus';

export function ReferralsOutPage() {
  const { can, picklist } = useMeta();
  const [view, setView] = useState<View>('open');
  const [tile, setTile] = useState<Tile>('open');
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
  const byTile = (r: RefRow) => tile === 'open' || (tile === 'stale' ? Boolean(r.aging?.stale) : tile === 'overdue' ? r.follow_up_overdue : r.aging?.bucket === tile);
  const rows = view === 'closed' ? closedRows.filter(matches) : view === 'overdue' ? openRows.filter((r) => r.follow_up_overdue && matches(r)) : view === 'board' ? [...openRows, ...closedRows.filter((r) => r.loop_status === 'loop_closed')].filter(matches) : openRows.filter((r) => byTile(r) && matches(r));

  if (!allowed) return <Result status="403" title="You do not have access to referrals out" />;
  const counts = worklist.data?.counts;
  const pickTile = (next: Tile) => { setTile(next); setView(next === 'overdue' ? 'overdue' : 'open'); };
  const services = (picklist('referral_out_service')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="ss-page">
      <PageHead title="Outgoing referrals" sub="Referrals to outside providers and community resources, tracked to closed loop."
        extra={can('referral_out.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New referral out</Button> : undefined} />
      {worklist.error ? <LoadError error={worklist.error} onRetry={() => void worklist.refetch()} /> : (
        <>
          <div className="cl-tiles" role="group" aria-label="Open referrals">
            <StatTile label="Open" value={counts?.open ?? '—'} onClick={() => pickTile('open')} active={view === 'open' && tile === 'open'} />
            <StatTile label="Follow-up overdue" value={counts?.followUpOverdue ?? '—'} tone={counts?.followUpOverdue ? 'bad' : 'good'} onClick={() => pickTile('overdue')} active={view === 'overdue'} />
            <StatTile label="No recent update" value={counts?.stale ?? '—'} tone={counts?.stale ? 'warn' : 'good'} hint={worklist.data ? `More than ${worklist.data.staleDays} days` : undefined} onClick={() => pickTile('stale')} active={view === 'open' && tile === 'stale'} />
            <StatTile label={AGE_LABEL.under_30} value={counts?.under30 ?? '—'} onClick={() => pickTile('under_30')} active={view === 'open' && tile === 'under_30'} />
            <StatTile label={AGE_LABEL['30_to_59']} value={counts?.from30 ?? '—'} tone={counts?.from30 ? 'warn' : undefined} onClick={() => pickTile('30_to_59')} active={view === 'open' && tile === '30_to_59'} />
            <StatTile label={AGE_LABEL['60_to_89']} value={counts?.from60 ?? '—'} tone={counts?.from60 ? 'warn' : undefined} onClick={() => pickTile('60_to_89')} active={view === 'open' && tile === '60_to_89'} />
            <StatTile label={AGE_LABEL['90_plus']} value={counts?.from90 ?? '—'} tone={counts?.from90 ? 'bad' : undefined} onClick={() => pickTile('90_plus')} active={view === 'open' && tile === '90_plus'} />
          </div>
          <div className="cl-toolbar">
            <Segmented<View> aria-label="View" value={view} onChange={(v) => { setView(v); if (v !== 'open') setTile('open'); }} options={[{ value: 'open', label: 'Open' }, { value: 'board', label: 'Board' }, { value: 'overdue', label: 'Overdue follow-ups' }, { value: 'closed', label: 'Finished' }]} />
            <Input className="cl-toolbar-search" allowClear prefix={<SearchOutlined />} placeholder="Search organization or member" aria-label="Search organization or member" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select className="clc-filter" allowClear placeholder="All services" aria-label="Service" showSearch={{ optionFilterProp: 'label' }} value={service ?? undefined} onChange={(v) => setService(v ?? null)} options={services} />
            <label className="cl-row"><Switch checked={mine} onChange={setMine} aria-label="Only mine" /> <span>Only mine</span></label>
          </div>
          {view === 'open' && tile !== 'open' && <Typography.Paragraph type="secondary">Showing: {tile === 'stale' ? 'no recent update' : AGE_LABEL[tile as keyof typeof AGE_LABEL]}. <Button type="link" size="small" onClick={() => setTile('open')}>Show all open</Button></Typography.Paragraph>}
          {view === 'closed' && closed.error ? <LoadError error={closed.error} onRetry={() => void closed.refetch()} /> : view === 'board' ? (
            <>
              <Typography.Paragraph type="secondary">Drag a card to another column, or use its Move button, to record a new status. You confirm the date before it is saved.</Typography.Paragraph>
              <ReferralBoard rows={rows} canEdit={can('referral_out.edit')} onOpen={setOpenId} onMove={(row, status) => { setPreset(status); setOpenId(row.id); }} />
            </>
          ) : (
            <ReferralTable rows={rows} loading={view === 'closed' ? closed.isLoading : worklist.isLoading} onOpen={setOpenId} staleDays={worklist.data?.staleDays}
              empty={view === 'closed' ? 'No finished referrals yet.' : view === 'overdue' ? 'No follow-ups are overdue.' : search || service || tile !== 'open' || mine ? 'No open referrals match.' : 'No open referrals. Create one from here or from a member’s chart.'} />
          )}
        </>
      )}
      <ReferralDrawer id={openId} onClose={() => { setOpenId(null); setPreset(null); }} onOpenOther={setOpenId} statusPreset={preset} onPresetUsed={() => setPreset(null)} />
      <NewReferralDrawer open={creating} onClose={() => setCreating(false)} onCreated={(r) => setOpenId(r.id)} />
    </div>
  );
}
