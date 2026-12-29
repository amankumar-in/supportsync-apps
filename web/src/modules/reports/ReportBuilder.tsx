// The report builder: the settings on the left, the report as it will look on the right, always up to date. On a phone or an upright tablet one of the two is shown.
// Precedent: Salesforce Lightning report builder (outline and live preview) and Looker Explore.
import { App, Button, Segmented, Skeleton } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Head, MoreActions, Nothing, Notice, Page, Status } from '../../ui/Page';
import { emptyDefinition, useReportRun, useSavedReport, type ReportDefinition } from './api';
import { Sheet } from './Frame';
import { blockIsWhole } from './build/Blocks';
import { ExportDialog } from './ExportDialog';
import { SaveReportDialog, type SaveValues } from './build/forms';
import { useReportObjects } from './build/objects';
import { isWhole } from './build/parts';
import { ReportSettings } from './build/Settings';
import { count } from './format';
import { useMetrics } from './MetricsPage';
import { DetailTable, DrillDrawer, isChart, MissingModule, NotShownNote, ReportVisual, SummaryTable, type DrillTarget } from './ResultView';
import { useSize } from '../../ui/size';
import { needsReason, ReasonToOpen } from '../setup/AuditTrail';

export function ReportBuilderPage() {
  const phone = useSize() === 'phone'; const { id } = useParams(); const [params] = useSearchParams(); const navigate = useNavigate(); const { message, modal } = App.useApp(); const client = useQueryClient(); const { can } = useMeta(); const objects = useReportObjects(); const saved = useSavedReport(id);
  const given = (useLocation().state as { definition?: ReportDefinition } | null)?.definition;
  const wanted = params.get('metric'); const metrics = useMetrics(Boolean(wanted) && !id); const metric = metrics.data?.metrics.find((m) => m.key === wanted);
  const [definition, setDefinition] = useState<ReportDefinition>(() => given ?? emptyDefinition(params.get('object') ?? (can('episode.view') ? 'episode' : objects.objects[0]?.key ?? 'task')));
  const [loaded, setLoaded] = useState<string | null>(null); const [dirty, setDirty] = useState(false); const [preview, setPreview] = useState<ReportDefinition | null>(null); const [tab, setTab] = useState('content'); const [side, setSide] = useState<'settings' | 'report'>('settings');
  const [saveOpen, setSaveOpen] = useState(false); const [saving, setSaving] = useState(false); const [exporting, setExporting] = useState(false); const [drill, setDrill] = useState<DrillTarget | null>(null);

  useEffect(() => {
    const from = id ? saved.data && { key: `${saved.data.id}:${saved.data.version}`, definition: saved.data.definition as ReportDefinition } : metric && { key: metric.key, definition: metric.definition };
    if (from && from.key !== loaded && !dirty) { setDefinition({ ...emptyDefinition(from.definition.object), ...from.definition }); setLoaded(from.key); }
  }, [id, saved.data, metric, loaded, dirty]);
  const complete = useMemo(() => definition.measures.every((m) => m.fn === 'count' || (m.fn === 'formula' ? Boolean(m.formula?.trim()) : Boolean(m.field))), [definition.measures]);
  // The report follows half a second after the last change. A filter without a value yet does not count.
  const waits = Boolean(id) && !loaded;
  useEffect(() => { if (!complete || waits) return undefined; const t = setTimeout(() => setPreview({ ...definition, filters: definition.filters.filter(isWhole), blocks: definition.blocks?.filter(blockIsWhole), logic: definition.filters.every(isWhole) ? definition.logic : undefined }), 500); return () => clearTimeout(t); }, [definition, complete, waits]);
  useEffect(() => { if (!dirty) return undefined; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [dirty]);

  const change = useCallback((patch: Partial<ReportDefinition>) => { setDefinition((now) => ({ ...now, ...patch })); setDirty(true); }, []);
  const changeObject = (object: string) => {
    const apply = () => { setDefinition(emptyDefinition(object)); setDirty(true); }; const used = definition.rows.length + definition.cols.length + definition.columns.length + definition.filters.length;
    if (!used) apply(); else void modal.confirm({ title: 'Change the records?', content: 'Groups, figures, columns, and filters will be reset.', okText: 'Change records', onOk: apply });
  };
  const run = useReportRun({ definition: preview ?? undefined }, { preview: true, pageSize: 25 }, { enabled: Boolean(preview) }); const result = run.data; const root = objects.getObject(definition.object);

  const save = async (values?: SaveValues) => {
    if (!complete) { setTab('content'); setSide('settings'); void message.error('A figure still needs its field or formula.'); return; }
    if (!definition.filters.every(isWhole)) { setTab('filters'); setSide('settings'); void message.error('A filter still needs its value.'); return; }
    if (!(definition.blocks ?? []).every(blockIsWhole)) { setTab('content'); setSide('settings'); void message.error('Other records still need the field where they meet.'); return; }
    setSaving(true);
    try {
      const done = id ? await api<{ id: string }>(`/api/reports/${id}`, { method: 'PATCH', json: { definition, ...(values ?? {}) } }) : await api<{ id: string }>('/api/reports', { json: { definition, ...values } });
      void message.success('Report saved'); setDirty(false); setSaveOpen(false); await client.invalidateQueries({ queryKey: ['reports'] }); navigate(`/reports/${id ?? done.id}`, { replace: true });
    } catch (error) { void message.error((error as Error).message); } finally { setSaving(false); }
  };
  const ask = () => { if (id) void save(); else setSaveOpen(true); };
  useEffect(() => { const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); ask(); } }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); });
  const to = id ? `/reports/${id}` : '/reports'; const back = { to, label: id ? 'Report' : 'Reports' };
  const leave = () => { const go = () => navigate(to); if (dirty) void modal.confirm({ title: 'Discard changes?', content: 'Your changes to this report will be lost.', okText: 'Discard changes', cancelText: 'Keep editing', okButtonProps: { danger: true }, onOk: go }); else go(); };

  const stop = (title: string, why?: string, action?: React.ReactNode) => <Page open className="rp-page"><Head title="Report" back={back} tab="Report" /><Nothing title={title} action={action}>{why}</Nothing></Page>;
  if (!can('reports.build')) return stop('Your role can’t build reports');
  if (id && saved.error) return stop('Report not found', 'It was deleted, or it is not shared with you.');
  if ((id && !saved.data) || !objects.ready) return <Page open className="rp-page"><Head title="Report" back={back} tab="Report" /><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (saved.data && !saved.data.canChange) return stop('You can open this report but not change it', 'Make a copy to change it.', <Link to={to}><Button>Open report</Button></Link>);
  if (!root) return stop('These records are not available to you');

  const keep = <Button type="primary" loading={saving} disabled={Boolean(id) && !dirty} onClick={ask}>Save report</Button>;
  const first = isChart(definition.chart.type) || definition.chart.type === 'metric' || definition.chart.type === 'gauge'; const grouped = (result?.rowGroups.length ?? 0) + (result?.colGroups.length ?? 0) > 0; const things = (n: number) => count(n, root.label.toLowerCase(), root.plural.toLowerCase());
  return (
    <Page open className="rb-page rp-page">
      <Head title={saved.data?.name ?? 'New report'} back={back} tab="Report builder" status={dirty ? <Status tone="warn">Not saved</Status> : undefined} actions={<>
        <MoreActions items={[...(id ? [{ key: 'share', label: 'Name and sharing', onClick: () => setSaveOpen(true) }] : []), ...(can(`data.export&${definition.object}.export`) && saved.data?.audience !== 'outside' ? [{ key: 'export', label: 'Export', onClick: () => setExporting(true) }] : [])]}><Button onClick={leave}>Cancel</Button></MoreActions>
        {!phone && keep}
      </>} reach={phone ? keep : undefined} />
      <Notice of={[Boolean(saved.data?.official_at) && dirty && { tone: 'warn', title: 'This is an official report', why: 'Once saved, someone has to mark it as official again.' }]} />
      <Segmented className="rb-switch" block value={side} onChange={(v) => setSide(v as 'settings' | 'report')} options={[{ value: 'settings', label: 'Settings' }, { value: 'report', label: 'Report' }]} />
      <div className={`rb-layout is-${side}`}>
        <aside className="rb-side"><ReportSettings definition={definition} objects={objects} onChange={change} onObject={changeObject} lockObject={Boolean(id)} tab={tab} onTab={setTab} /></aside>
        <div className="rb-main">
          {needsReason(run.error) ? <ReasonToOpen onOpened={() => run.refetch()} /> : run.error ? <Nothing title="Could not run the report" action={<Button onClick={() => void run.refetch()}>Try again</Button>}>{(run.error as Error).message}</Nothing> : !result ? (complete ? <Skeleton active paragraph={{ rows: 8 }} /> : <Nothing title="A figure still needs its field or formula" />) : result.missing ? <MissingModule result={result} /> : (
            <div className={run.isFetching ? 'ss-widget-loading' : undefined}>
              <p className="rp-asof"><b>{things(result.recordCount ?? 0)}, </b>{formatDateTime(result.asOf)}</p>
              {first && <Sheet><ReportVisual result={result} definition={definition} height={320} onDrill={result.suppressed ? undefined : setDrill} /></Sheet>}
              {grouped && <Sheet title={first ? 'Figures' : 'Summary'}><SummaryTable result={result} definition={definition} heat={definition.chart.type === 'heatmap'} onDrill={result.suppressed ? undefined : setDrill} /></Sheet>}
              <NotShownNote result={result} />
              {result.details && definition.showDetails !== false && <Sheet title={result.details.total > result.details.rows.length ? `First ${result.details.rows.length} of ${things(result.details.total)}` : root.plural}><DetailTable result={result} highlights={definition.highlights} /></Sheet>}
              {!grouped && !first && !result.details && <ReportVisual result={result} definition={{ ...definition, chart: { ...definition.chart, type: 'metric' } }} height={160} />}
            </div>
          )}
        </div>
      </div>
      <ExportDialog open={exporting} onClose={() => setExporting(false)} source={{ path: '/api/reports/export', body: { definition, name: saved.data?.name ?? 'Report' }, figures: definition.rows.length + definition.cols.length > 0, records: definition.showDetails !== false }} />
      <SaveReportDialog open={saveOpen} report={id ? saved.data : null} saving={saving} onCancel={() => setSaveOpen(false)} onSave={(values) => void save(values)} defaults={{ name: metric?.name, folderId: params.get('folder') }} />
      <DrillDrawer source={{ definition: preview ?? definition }} target={drill} onClose={() => setDrill(null)} />
    </Page>
  );
}
