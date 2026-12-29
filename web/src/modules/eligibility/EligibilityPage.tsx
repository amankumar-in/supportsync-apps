// Eligibility: ask about one member, decide what changed, find members nobody has checked, look back, and check many at once.
// Precedent: Availity (one inquiry form) and Waystar's coverage worklists.
import { Button } from 'antd';
import { useCallback, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import '../../styles/eligibility.css';
import type { ViewDef } from '../../platform/Views';
import { MoreActions, Notice } from '../../ui/Page';
import { BillFrame } from '../billing/PaymentsFrame';
import { BatchesTab, type BatchKind } from './BatchesTab';
import { ChangesTab } from './Changes';
import { CheckDrawer } from './CheckDrawer';
import { CheckPanel } from './CheckPanel';
import { useEligibilityOptions, useOverview } from './data';
import { HistoryTab, type HistoryPreset } from './HistoryTab';
import { EligibilitySettings } from './SettingsDialog';
import { ParseTool } from './ParseTool';
import { count } from './shared';
import { UnmatchedTab, useUnmatched } from './UnmatchedTab';

type EligibilityView = 'check' | 'changes' | 'batches' | 'unmatched' | 'history';
const TABS: EligibilityView[] = ['check', 'changes', 'history', 'batches', 'unmatched'];
export function EligibilityPage() {
  const { can } = useMeta(); const options = useEligibilityOptions(); const overview = useOverview().data; const [params, setParams] = useSearchParams(); const [settings, setSettings] = useState(false); const [reading, setReading] = useState(false);
  const batchId = params.get('batch'); const allowed = TABS.filter((t) => (t !== 'changes' || can('coverage.view')) && (t !== 'batches' || can('eligibility_batch.view')) && (t !== 'unmatched' || can('eligibility.run'))); const tab = allowed.find((t) => t === params.get('tab')) ?? 'check'; const show = params.get('show'); const start = params.get('start') as BatchKind | null;
  const update = useCallback((changes: Record<string, string | null>, replace = false) => {
    setParams((current) => { const next = new URLSearchParams(current); for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); } return next; }, { replace });
  }, [setParams]);
  const unmatched = useUnmatched(can('eligibility.run')).data?.answers.length ?? 0;
  const openCheck = useCallback((id: string) => update({ check: id }), [update]); const clearStart = useCallback(() => update({ start: null }, true), [update]); const late = (overview?.not_verified ?? 0);
  const run = can('eligibility.run'); const waiting = run && (unmatched > 0 || tab === 'unmatched');
  const views: Array<ViewDef<EligibilityView>> = [{ key: 'check', label: 'Check a member' }, { key: 'changes', label: 'Coverage changes', may: 'coverage.view' }, { key: 'batches', label: 'Batch checks', may: 'eligibility_batch.view' }, ...(waiting ? [{ key: 'unmatched' as const, label: 'Unmatched answers' }] : []), { key: 'history', label: 'All checks' }];
  const items = [...(run && tab !== 'batches' && can('eligibility_batch.view') ? [{ key: 'many', label: 'Check many members', onClick: () => update({ tab: 'batches', start: 'unverified' }) }] : []), ...(tab === 'history' ? [{ key: 'saved', label: <Link to="/o/eligibility_check">Saved views</Link> }] : []), ...(run ? [{ key: 'read', label: 'Read a payer message', onClick: () => setReading(true) }] : []), ...(can('setup.agency') ? [{ key: 'settings', label: 'Settings', onClick: () => setSettings(true) }] : [])];
  // A link to one run, written before the views had names.
  if (batchId && !params.get('tab')) return <Navigate replace to={`/eligibility?tab=batches&batch=${batchId}`} />;
  return (
    <BillFrame<EligibilityView> title="Eligibility" by="tab" views={views} bare={tab === 'check'} count={{ changes: overview?.open_changes, unmatched }}
      notice={tab === 'batches' ? <Notice of={[late > 0 && run && { tone: 'warn', title: `${count(late, 'coverage')} not checked in the last ${count(overview!.recheckDays, 'day')}`, why: overview!.never_checked ? `${overview!.never_checked} never checked.` : undefined, action: <Button size="small" onClick={() => update({ start: 'unverified' })}>Check now</Button> }]} /> : undefined}
      actions={<>{items.length > 0 && <MoreActions items={items} />}{tab === 'batches' && run && <Button type="primary" onClick={() => update({ start: 'unverified' })}>Check many members</Button>}</>}>
      {tab === 'check' ? <CheckPanel key={`${params.get('member') ?? 'none'} ${params.get('date') ?? ''}`} initialMemberId={params.get('member')} initialDate={params.get('date')} onOpenCheck={openCheck} />
        : tab === 'changes' ? <ChangesTab />
        : tab === 'batches' ? <BatchesTab startKind={start} onStartHandled={clearStart} batchId={batchId} onOpenBatch={(id) => update({ batch: id })} onOpenCheck={openCheck} />
        : tab === 'unmatched' ? <UnmatchedTab />
        : <HistoryTab preset={(show === 'changes' || show === 'unanswered' || show === 'problems' ? show : null) as HistoryPreset} memberId={params.get('member')} counts={overview} />}
      <CheckDrawer checkId={params.get('check')} onClose={() => update({ check: null })} onOpenCheck={openCheck} />
      {settings && options.data && <EligibilitySettings onClose={() => setSettings(false)} />}
      <ParseTool open={reading} onClose={() => setReading(false)} />
    </BillFrame>
  );
}
