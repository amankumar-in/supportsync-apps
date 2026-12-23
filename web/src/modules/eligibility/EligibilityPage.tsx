// Eligibility: where the agency stands, check one member, look back at every check, check many, and read a pasted message.
import { SettingOutlined } from '@ant-design/icons';
import { Alert, Button, Skeleton, Tabs, Typography } from 'antd';
import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import '../../styles/eligibility.css';
import { BatchesTab, type BatchKind } from './BatchesTab';
import { ChangesTab } from './Changes';
import { CheckDrawer } from './CheckDrawer';
import { CheckPanel } from './CheckPanel';
import { useEligibilityOptions, useOverview } from './data';
import { HistoryTab, type HistoryPreset } from './HistoryTab';
import { EligibilitySettings } from './SettingsDialog';
import { ParseTool } from './ParseTool';
import { count, errorText } from './shared';
import { StatLine } from '../clinical/shared';

interface Tile { key: string; title: string; value: number; hint: string; tone?: 'good' | 'warn' | 'bad'; go?: Record<string, string> }

function OverviewTiles({ onGo }: { onGo: (params: Record<string, string>) => void }) {
  const { can } = useMeta();
  const overview = useOverview();
  if (!can('eligibility_check.view')) return null;
  if (overview.isLoading) return <Skeleton active paragraph={{ rows: 1 }} title={false} />;
  if (overview.error || !overview.data) return <Alert type="warning" showIcon className="ss-gap-bottom" title="Could not load overview" description={errorText(overview.error, 'Try again.')} />;
  const o = overview.data;
  const tiles: Tile[] = [
    { key: 'verified', title: 'Verified', value: o.verified, hint: `of ${o.coverages} active coverages · checked within ${count(o.recheckDays, 'day')}`, tone: 'good' },
    { key: 'not_verified', title: 'Not verified', value: o.not_verified, hint: `not checked within ${count(o.recheckDays, 'day')}`, tone: o.not_verified ? 'warn' : undefined, go: { tab: 'batches', start: 'unverified' } },
    { key: 'never', title: 'Never verified', value: o.never_checked, hint: 'no eligibility check on file', tone: o.never_checked ? 'warn' : undefined, go: { tab: 'batches', start: 'unverified' } },
    { key: 'problems', title: 'Inactive at last check', value: o.problems, hint: 'payer did not confirm coverage', tone: o.problems ? 'bad' : undefined, go: { tab: 'history', show: 'problems' } },
    { key: 'changes', title: 'Changes found', value: o.changes_30_days, hint: 'checks with changes, last 30 days', go: { tab: 'history', show: 'changes' } },
    { key: 'unanswered', title: 'No response', value: o.unanswered_7_days, hint: 'rejected or unanswered, last 7 days', tone: o.unanswered_7_days ? 'warn' : undefined, go: { tab: 'history', show: 'unanswered' } },
  ];
  return <StatLine items={tiles.map((tile) => ({ label: tile.title.toLowerCase(), value: tile.value, tone: tile.tone === 'good' ? undefined : tile.tone, hint: tile.hint, onClick: tile.go ? () => onGo(tile.go!) : undefined }))} />;
}

const TABS = ['check', 'changes', 'history', 'batches', 'read'];

export function EligibilityPage() {
  const { can } = useMeta();
  const options = useEligibilityOptions();
  const [params, setParams] = useSearchParams();
  const [settings, setSettings] = useState(false);
  const checkId = params.get('check');
  const batchId = params.get('batch');
  const tab = TABS.includes(params.get('tab') ?? '') ? params.get('tab')! : batchId ? 'batches' : 'check';
  const show = params.get('show');
  const start = params.get('start') as BatchKind | null;

  const update = useCallback((changes: Record<string, string | null>, replace = false) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); }
      return next;
    }, { replace });
  }, [setParams]);
  const openCheck = useCallback((id: string) => update({ check: id }), [update]);
  const clearStart = useCallback(() => update({ start: null }, true), [update]);

  return (
    <div className="ss-page elig-page">
      {settings && <EligibilitySettings onClose={() => setSettings(false)} />}
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Eligibility</Typography.Title>
        </div>
        {can('setup.agency') && <Button icon={<SettingOutlined />} onClick={() => setSettings(true)}>Settings</Button>}
      </header>
      {options.data?.simulator && tab !== 'check' && <Alert type="warning" showIcon banner className="ss-gap-bottom" title="Simulated responses" description={options.data.simulator.notice} />}
      <OverviewTiles onGo={(go) => update({ show: null, start: null, ...go })} />
      <Tabs
        activeKey={tab} onChange={(key) => update({ tab: key, show: null, start: null, batch: null })} destroyOnHidden
        items={[
          { key: 'check', label: 'Check eligibility', children: <CheckPanel key={params.get('member') ?? 'none'} initialMemberId={params.get('member')} onOpenCheck={openCheck} /> },
          ...(can('coverage.view') ? [{ key: 'changes', label: 'Coverage changes', children: <ChangesTab /> }] : []),
          { key: 'history', label: 'History', children: <HistoryTab preset={(show === 'changes' || show === 'unanswered' || show === 'problems' ? show : null) as HistoryPreset} onOpenCheck={openCheck} /> },
          ...(can('eligibility_batch.view') ? [{ key: 'batches', label: 'Batch checks', children: <BatchesTab startKind={start} onStartHandled={clearStart} batchId={batchId} onOpenBatch={(id) => update({ batch: id })} onOpenCheck={openCheck} /> }] : []),
          ...(can('eligibility.run') ? [{ key: 'read', label: 'Parse message', children: <ParseTool /> }] : []),
        ]}
      />
      <CheckDrawer checkId={checkId} onClose={() => update({ check: null })} onOpenCheck={openCheck} />
    </div>
  );
}
