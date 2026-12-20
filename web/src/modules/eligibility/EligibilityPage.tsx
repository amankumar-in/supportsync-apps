// Eligibility: where the agency stands, check one member, look back at every check, check many, and read a pasted message.
import { Alert, Card, Skeleton, Statistic, Tabs, Typography } from 'antd';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import '../../styles/eligibility.css';
import { BatchesTab, type BatchKind } from './BatchesTab';
import { CheckDrawer } from './CheckDrawer';
import { CheckPanel } from './CheckPanel';
import { useEligibilityOptions, useOverview } from './data';
import { HistoryTab, type HistoryPreset } from './HistoryTab';
import { ParseTool } from './ParseTool';
import { errorText } from './shared';

interface Tile { key: string; title: string; value: number; hint: string; tone?: 'good' | 'warn' | 'bad'; go?: Record<string, string> }

function OverviewTiles({ onGo }: { onGo: (params: Record<string, string>) => void }) {
  const { can } = useMeta();
  const overview = useOverview();
  if (!can('eligibility_check.view')) return null;
  if (overview.isLoading) return <div className="elig-tiles">{[0, 1, 2, 3, 4, 5].map((i) => <Card size="small" key={i}><Skeleton active paragraph={{ rows: 1 }} title={false} /></Card>)}</div>;
  if (overview.error || !overview.data) return <Alert type="warning" showIcon className="ss-gap-bottom" title="Could not load the overview" description={errorText(overview.error, 'The rest of the page still works.')} />;
  const o = overview.data;
  const tiles: Tile[] = [
    { key: 'verified', title: 'Verified', value: o.verified, hint: `of ${o.coverages} active coverages, checked in the last ${o.recheckDays} days`, tone: 'good' },
    { key: 'not_verified', title: 'Not verified', value: o.not_verified, hint: `not checked in the last ${o.recheckDays} days`, tone: o.not_verified ? 'warn' : undefined, go: { tab: 'batches', start: 'unverified' } },
    { key: 'never', title: 'Never checked', value: o.never_checked, hint: 'coverage with no check at all', tone: o.never_checked ? 'warn' : undefined, go: { tab: 'batches', start: 'unverified' } },
    { key: 'problems', title: 'Not active at last check', value: o.problems, hint: 'coverage the payer did not confirm', tone: o.problems ? 'bad' : undefined, go: { tab: 'history', show: 'problems' } },
    { key: 'changes', title: 'Changes found', value: o.changes_30_days, hint: 'checks in the last 30 days that found a change', go: { tab: 'history', show: 'changes' } },
    { key: 'unanswered', title: 'Not answered', value: o.unanswered_7_days, hint: 'checks in the last 7 days the payer refused or did not answer', tone: o.unanswered_7_days ? 'warn' : undefined, go: { tab: 'history', show: 'unanswered' } },
  ];
  return (
    <div className="elig-tiles">
      {tiles.map((tile) => {
        const body = <Statistic title={tile.title} value={tile.value} className={tile.tone ? `elig-tile-${tile.tone}` : undefined} />;
        return tile.go ? (
          <button type="button" key={tile.key} className="elig-tile elig-tile-button" onClick={() => onGo(tile.go!)} aria-label={`${tile.title}: ${tile.value}. ${tile.hint}. Open the list.`}>
            {body}<span className="elig-tile-hint">{tile.hint}</span>
          </button>
        ) : (
          <div key={tile.key} className="elig-tile">{body}<span className="elig-tile-hint">{tile.hint}</span></div>
        );
      })}
    </div>
  );
}

const TABS = ['check', 'history', 'batches', 'read'];

export function EligibilityPage() {
  const { can } = useMeta();
  const options = useEligibilityOptions();
  const [params, setParams] = useSearchParams();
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
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Eligibility</Typography.Title>
          <Typography.Text type="secondary">Ask a payer whether a member is covered on a date, and for what.</Typography.Text>
        </div>
      </header>
      {options.data?.simulator && tab !== 'check' && <Alert type="warning" showIcon banner className="ss-gap-bottom" title="Simulated answers" description={options.data.simulator.notice} />}
      <OverviewTiles onGo={(go) => update({ show: null, start: null, ...go })} />
      <Tabs
        activeKey={tab} onChange={(key) => update({ tab: key, show: null, start: null, batch: null })} destroyOnHidden
        items={[
          { key: 'check', label: 'Check coverage', children: <CheckPanel key={params.get('member') ?? 'none'} initialMemberId={params.get('member')} onOpenCheck={openCheck} /> },
          { key: 'history', label: 'History', children: <HistoryTab preset={(show === 'changes' || show === 'unanswered' || show === 'problems' ? show : null) as HistoryPreset} onOpenCheck={openCheck} /> },
          ...(can('eligibility_batch.view') ? [{ key: 'batches', label: 'Check many members', children: <BatchesTab startKind={start} onStartHandled={clearStart} batchId={batchId} onOpenBatch={(id) => update({ batch: id })} onOpenCheck={openCheck} /> }] : []),
          ...(can('eligibility.run') ? [{ key: 'read', label: 'Read a pasted message', children: <ParseTool /> }] : []),
        ]}
      />
      <CheckDrawer checkId={checkId} onClose={() => update({ check: null })} onOpenCheck={openCheck} />
    </div>
  );
}
