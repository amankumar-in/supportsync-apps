// One migration on one page: setup, files, field mapping, runs, the review queue, the proof and the approvals. Precedents: Flatfile Spaces for
// files and mapping, Salesforce Bulk Data Load Jobs for runs, FloQast for the checklist and the approvals. Research: screen PL-S-30.
import { useQuery } from '@tanstack/react-query';
import { Alert, Space, Tabs } from 'antd';
import { useParams, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { StageTag } from './bits';
import { useMigration, type View } from './data';
import { FilesTab } from './FilesTab';
import { LogTab } from './LogTab';
import { MappingTab } from './MappingTab';
import { ReportTab } from './ReportTab';
import { ReviewTab } from './ReviewTab';
import { RunsTab } from './RunsTab';
import { SetupTab } from './SetupTab';
import { SignOffTab } from './SignOffTab';
import '../../styles/imports.css';
import { Head, Nothing, Page, Stages, Status as Tag } from '../../ui/Page';

export function MigrationPage() {
  const { id = '' } = useParams();const { can } = useMeta(); const { step, problem } = useMigration(id); const [params, setParams] = useSearchParams();
  const { data: v, error, refetch } = useQuery({ queryKey: ['migration', id], queryFn: () => act<View>('get_migration', { migration_id: id }), refetchInterval: (q) => (q.state.data?.detail?.runs.some((r) => ['running', 'undoing'].includes(r.status)) ? 2000 : false) });
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />; if (!v) return <div className="ss-page" aria-busy="true" />;
  const p = v.project; const d = v.detail; const review = d?.review.reduce((n, r) => n + r.n, 0) ?? 0; const open = !d?.files.length ? 0 : d.exceptions.filter((e) => e.state === 'open').length; const props = d ? { view: v, detail: d } : null;
  const items = [{ key: 'setup', label: 'Setup', children: <SetupTab view={v} /> }, ...(props ? [
    { key: 'files', label: open ? `Files (${open} ${open === 1 ? 'exception' : 'exceptions'})` : 'Files', children: <FilesTab {...props} /> }, { key: 'mapping', label: 'Field mapping', children: <MappingTab {...props} /> }, { key: 'runs', label: 'Runs', children: <RunsTab {...props} /> }, { key: 'review', label: review ? `Review (${review})` : 'Review', children: <ReviewTab {...props} /> },
    { key: 'report', label: 'Reconciliation', children: <ReportTab {...props} /> }, { key: 'signoff', label: 'Approvals and cutover', children: <SignOffTab {...props} /> }] : []), ...(v.my_slots.includes('privacy') || can('compliance.manage') ? [{ key: 'log', label: 'Staging log', children: <LogTab id={p.id} /> }] : [])];
  // One of the agency's own stages opens the tab of the standard stage before it.
  const place = v.stages.findIndex((s) => s.key === p.stage); const reached = v.stages.slice(0, place + 1).findLast((s) => !s.own)?.key ?? 'planned'; const lead = v.lead || v.my_slots.includes('owner');
  const wanted = params.get('tab') ?? (d && reached !== 'planned' ? { inventory: 'files', mapping: 'mapping', rehearsal: 'runs', reconciling: 'report', signed_off: 'signoff', cut_over: 'signoff', closed: 'signoff' }[reached] : undefined) ?? 'setup'; const tab = items.some((i) => i.key === wanted) ? wanted : 'setup';
  return (
    <Page cards parts>
      <Head back={{ to: '/migrations', label: 'Prior system migration' }} title={p.name} status={<Space size={4}><StageTag stage={p.stage} label={v.stages[place]?.label ?? 'Removed stage'} />{p.kind === 'fictional' && <Tag tone="none">Fictional data</Tag>}</Space>} about={[p.source_system, p.cutover_on ? `Cutover ${formatDate(p.cutover_on)}` : null, p.lead].filter(Boolean).join(' · ')} />
      <section className="pg-sheet">
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <Stages label="Stage" at={p.stage === 'closed' ? v.stages.length : Math.max(0, place)} items={v.stages.map((s) => ({ key: s.key, label: s.label, onPick: lead && s.key !== p.stage && v.stage_choices.includes(s.key) ? () => void step('set_migration_stage', { stage: s.key }) : undefined }))} />
      <Tabs activeKey={tab} onChange={(k) => setParams({ tab: k }, { replace: true })} destroyOnHidden items={items} />
      {!v.inside && <Nothing title="You’re not assigned to this migration">The privacy approver grants access to the staging area.</Nothing>}
      </section>
    </Page>
  );
}
