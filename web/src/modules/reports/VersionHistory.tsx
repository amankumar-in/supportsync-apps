// The versions of a report: what each one changed, a look at an earlier one with today's records, and going back to it.
import { App, Button, Drawer, Skeleton } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { Nothing, Section, Status } from '../../ui/Page';
import { useReportRun, useReportsHome, type DashboardDefinition, type ReportDefinition, type SavedDashboard, type SavedReport } from './api';
import { DetailTable, NotShownNote, ReportVisual } from './ResultView';

interface Version { id: string; version: number; name: string; note: string | null; saved_by_name: string | null; saved_at: string }

function OldVersion({ report, version }: { report: SavedReport; version: number }) {
  const old = useQuery({ queryKey: ['reports', 'version', report.id, version], queryFn: () => api<{ name: string; definition: ReportDefinition }>(`/api/reports/${report.id}/versions/${version}`) });
  const run = useReportRun({ definition: old.data?.definition }, { preview: true, pageSize: 25 }, { enabled: Boolean(old.data) });
  const failed = old.error ?? run.error;
  if (failed) return <Nothing title="Could not show this version">{(failed as Error).message}</Nothing>;
  if (!old.data || !run.data) return <Skeleton active />;
  return <><ReportVisual result={run.data} definition={old.data.definition} height={260} /><NotShownNote result={run.data} />{run.data.details && run.data.rowGroups.length + run.data.colGroups.length > 0 && <Section title="Records" count={run.data.details.total}><DetailTable result={run.data} /></Section>}</>;
}

export function VersionHistory({ report, open, onClose }: { report: SavedReport; open: boolean; onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [shown, setShown] = useState<number | null>(null);
  const versions = useQuery({ queryKey: ['reports', 'versions', report.id, report.version], queryFn: () => api<{ versions: Version[] }>(`/api/reports/${report.id}/versions`), enabled: open });
  const restore = (version: number) => void modal.confirm({
    title: `Restore version ${version}?`, content: 'It is saved as a new version. The later ones stay in this list.', okText: 'Restore version',
    onOk: async () => { try { await api(`/api/reports/${report.id}/versions/${version}/restore`, { json: {} }); void message.success(`Version ${version} restored`); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); } catch (error) { void message.error((error as Error).message); } },
  });
  return (
    <Drawer open={open} onClose={onClose} title="Version history" size={640} destroyOnHidden>
      {versions.isLoading ? <Skeleton active /> : versions.error ? <Nothing title="Could not load the versions" action={<Button onClick={() => void versions.refetch()}>Try again</Button>} /> : (
        <ol className="rp-versions">
          {versions.data?.versions.map((v) => (
            <li key={v.id}>
              <div className="rp-version"><div><b>Version {v.version}</b> {v.version === report.version && <Status tone="none">Current</Status>}<span>{v.saved_by_name ?? 'SupportSync'}, {formatDateTime(v.saved_at)}</span>{v.note && <span>{v.note}</span>}</div>
                {v.version !== report.version && <><Button type="text" aria-expanded={shown === v.version} onClick={() => setShown(shown === v.version ? null : v.version)}>{shown === v.version ? 'Hide' : 'Preview'}</Button>{report.canChange && <Button onClick={() => restore(v.version)}>Restore</Button>}</>}</div>
              {shown === v.version && <OldVersion report={report} version={v.version} />}
            </li>
          ))}
        </ol>
      )}
    </Drawer>
  );
}

interface OldBoard { version: number; name: string; note: string | null; saved_by_name: string | null; saved_at: string; definition: DashboardDefinition }
const KINDS: Record<string, string> = { report: 'Report', metric: 'Single figure', text: 'Text', tasks: 'My tasks', image: 'Picture' };
/** The versions of a dashboard. A look at an earlier one shows where each widget stood. */
export function DashboardVersions({ dashboard, onClose }: { dashboard: SavedDashboard; onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [shown, setShown] = useState<number | null>(null); const home = useReportsHome();
  const list = useQuery({ queryKey: ['reports', 'dashboard-versions', dashboard.id, dashboard.version], queryFn: () => act<{ current: number; versions: OldBoard[] }>('list_dashboard_versions', { id: dashboard.id }) });
  const nameOf = (w: DashboardDefinition['widgets'][number]) => w.title ?? home.data?.reports.find((r) => r.id === w.reportId)?.full_name ?? KINDS[w.kind];
  const restore = (version: number) => void modal.confirm({ title: `Restore version ${version}?`, content: 'It is saved as a new version. The later ones stay in this list.', okText: 'Restore version', onOk: async () => { try { await act('restore_dashboard_version', { id: dashboard.id, version }); void message.success(`Version ${version} restored`); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); } catch (error) { void message.error((error as Error).message); } } });
  return (
    <Drawer open onClose={onClose} title="Version history" size={640}>
      {list.isLoading ? <Skeleton active /> : list.error ? <Nothing title="Could not load the versions" action={<Button onClick={() => void list.refetch()}>Try again</Button>} /> : !list.data?.versions.length ? <Nothing title="No earlier versions" /> : (
        <ol className="rp-versions">
          {list.data.versions.map((v) => (
            <li key={v.version}>
              <div className="rp-version"><div><b>Version {v.version}</b> {v.version === list.data.current && <Status tone="none">Current</Status>}<span>{v.saved_by_name ?? 'SupportSync'}, {formatDateTime(v.saved_at)}</span>{v.note && <span>{v.note}</span>}</div>
                {v.version !== list.data.current && <><Button type="text" aria-expanded={shown === v.version} onClick={() => setShown(shown === v.version ? null : v.version)}>{shown === v.version ? 'Hide' : 'Preview'}</Button>{dashboard.canChange && <Button onClick={() => restore(v.version)}>Restore</Button>}</>}</div>
              {shown === v.version && <OldLayout widgets={v.definition.widgets} nameOf={(w) => nameOf(w) ?? ''} />}
            </li>
          ))}
        </ol>
      )}
    </Drawer>
  );
}
function OldLayout({ widgets, nameOf }: { widgets: DashboardDefinition['widgets']; nameOf: (w: DashboardDefinition['widgets'][number]) => string }) {
  const height = Math.max(1, ...widgets.map((w) => w.y + w.h));
  return <svg className="rp-layout l-mt8 ss-full" viewBox={`0 0 600 ${height * 26}`} role="img" aria-label={widgets.map(nameOf).join(', ')}>{widgets.map((w) => <g key={w.id}><rect x={w.x * 50 + 2} y={w.y * 26 + 2} width={w.w * 50 - 4} height={w.h * 26 - 4} rx="4" /><text x={w.x * 50 + 10} y={w.y * 26 + 20}>{((t) => (t.length > w.w * 7 - 3 ? `${t.slice(0, w.w * 7 - 4)}…` : t))(nameOf(w))}</text></g>)}</svg>;
}
