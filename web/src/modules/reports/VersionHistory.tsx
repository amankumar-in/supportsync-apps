// The versions of a report: what each one changed, a look at an earlier one with today's records, and going back to it.
import { App, Button, Drawer, Skeleton } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { Nothing, Section, Status } from '../../ui/Page';
import { useReportRun, type ReportDefinition, type SavedReport } from './api';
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
