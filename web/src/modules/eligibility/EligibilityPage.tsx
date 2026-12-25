// Eligibility: ask about one member, decide what changed, find members nobody has checked, look back, and check many at once.
// Precedent: Availity (one inquiry form) and Waystar's coverage worklists.
import { Button, Tabs } from 'antd';
import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import '../../styles/eligibility.css';
import { Count, Head, MoreActions, Notice, Page } from '../../ui/Page';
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

const TABS = ['check', 'changes', 'history', 'batches', 'unmatched'];
export function EligibilityPage() {
  const { can } = useMeta(); const options = useEligibilityOptions(); const overview = useOverview().data; const [params, setParams] = useSearchParams(); const [settings, setSettings] = useState(false); const [reading, setReading] = useState(false);
  const batchId = params.get('batch'); const tab = TABS.includes(params.get('tab') ?? '') ? params.get('tab')! : batchId ? 'batches' : 'check'; const show = params.get('show'); const start = params.get('start') as BatchKind | null;
  const update = useCallback((changes: Record<string, string | null>, replace = false) => {
    setParams((current) => { const next = new URLSearchParams(current); for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); } return next; }, { replace });
  }, [setParams]);
  const unmatched = useUnmatched(can('eligibility.run')).data?.answers.length ?? 0;
  const openCheck = useCallback((id: string) => update({ check: id }), [update]); const clearStart = useCallback(() => update({ start: null }, true), [update]); const late = (overview?.not_verified ?? 0);
  const items = [...(can('setup.agency') ? [{ key: 'settings', label: 'Settings', onClick: () => setSettings(true) }] : []), ...(can('eligibility.run') ? [{ key: 'read', label: 'Read a payer message', onClick: () => setReading(true) }] : [])];
  return (
    <Page className="elig-page">
      <Head title="Eligibility" actions={items.length ? <MoreActions items={items} /> : undefined} />
      <Tabs activeKey={tab} onChange={(key) => update({ tab: key, show: null, start: null, batch: null, member: null })} destroyOnHidden items={[
        { key: 'check', label: 'Check', children: <CheckPanel key={`${params.get('member') ?? 'none'} ${params.get('date') ?? ''}`} initialMemberId={params.get('member')} initialDate={params.get('date')} onOpenCheck={openCheck} /> },
        ...(can('coverage.view') ? [{ key: 'changes', label: <>Coverage changes {overview?.open_changes ? <Count n={overview.open_changes} tone="late" /> : null}</>, children: <ChangesTab /> }] : []),
        ...(can('eligibility_batch.view') ? [{ key: 'batches', label: 'Batch checks', children: <>
          <Notice of={[late > 0 && can('eligibility.run') && { tone: 'warn', title: `${count(late, 'coverage')} not checked in the last ${count(overview!.recheckDays, 'day')}`, why: overview!.never_checked ? `${overview!.never_checked} never checked.` : undefined, action: <Button size="small" onClick={() => update({ start: 'unverified' })}>Check now</Button> }]} />
          <BatchesTab startKind={start} onStartHandled={clearStart} batchId={batchId} onOpenBatch={(id) => update({ batch: id })} onOpenCheck={openCheck} /></> }] : []),
        ...(can('eligibility.run') && (unmatched > 0 || tab === 'unmatched') ? [{ key: 'unmatched', label: <>Unmatched answers {unmatched ? <Count n={unmatched} tone="late" /> : null}</>, children: <UnmatchedTab /> }] : []),
        { key: 'history', label: 'All checks', children: <HistoryTab preset={(show === 'changes' || show === 'unanswered' || show === 'problems' ? show : null) as HistoryPreset} memberId={params.get('member')} counts={overview} /> },
      ]} />
      <CheckDrawer checkId={params.get('check')} onClose={() => update({ check: null })} onOpenCheck={openCheck} />
      {settings && options.data && <EligibilitySettings onClose={() => setSettings(false)} />}
      <ParseTool open={reading} onClose={() => setReading(false)} />
    </Page>
  );
}
