// A saved report: run it, change the period and other filters without editing it, open the records behind any figure, export, schedule and share it.
// Report packs open here too. Precedent: Salesforce's report run page and Looker's Look.
import { App, Button, Dropdown, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Notice, Page,  Status, type Tone } from '../../ui/Page';
import { Sheet } from './Frame';
import { PERIODS, useReportRun, useSavedReport, type DashboardFilters, type ReleaseRow, type SavedReport } from './api';
import { AskBar } from './Asks';
import { arranged, ColumnsMenu, isOwn, useColumnView } from './Columns';
import { ExportDialog, PrintPreview, type FileSource } from './ExportDialog';
import { DashboardFilterBar } from './FilterBar';
import { HowCounted, NoRows } from './HowCounted';
import { PackActions, PackBody } from './PackPage';
import { usePrintRecord } from './print';
import { SaveReportDialog } from './build/forms';
import { DetailTable, DrillDrawer, isChart, MetricView, MissingModule, NotShownNote, ReportVisual, SummaryTable, type DrillTarget } from './ResultView';
import { ScheduleDrawer } from './ScheduleForm';
import { RECIPIENTS, ShareNamed } from './ShareNamed';
import { useShelf } from './shelf';
import { SaveView, ViewDialog, ViewPicker } from './Views';
import { VersionHistory } from './VersionHistory';
import { needsReason, ReasonToOpen } from '../setup/AuditTrail';

export const RELEASE_STATUS: Record<string, [Tone, string]> = { requested: ['info', 'Waiting for approval'], approved: ['good', 'Approved'], declined: ['bad', 'Declined'], withdrawn: ['none', 'Withdrawn'] };
export const ReleaseStatus = ({ of }: { of: string }) => <Status tone={RELEASE_STATUS[of]?.[0] ?? 'none'}>{RELEASE_STATUS[of]?.[1] ?? of}</Status>;

function ReleaseDialog({ report, open, onClose }: { report: SavedReport; open: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const dated = Boolean(report.dashboardFields.date);
  const ask = async (v: { recipient: string; recipientType: string; purpose: string; date?: string }) => {
    setBusy(true);
    try { const made = await api<{ id: string }>(`/api/reports/${report.id}/release-requests`, { json: { recipient: v.recipient, recipientType: v.recipientType, purpose: v.purpose, date: v.date ?? null } }); void message.success('Approval requested'); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); navigate(`/reports/releases/${made.id}`); }
    catch (error) { void message.error((error as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Ask for approval to share" width={640} okText="Ask for approval" onCancel={onClose} onOk={() => form.submit()} confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ date: dated ? 'last_quarter' : undefined }} onFinish={(v) => void ask(v)}>
        <Form.Item name="recipient" label="Recipient" rules={[{ required: true, min: 2, whitespace: true, message: 'Who receives it is required.' }]}><Input maxLength={300} placeholder="Organization and person" /></Form.Item>
        <Form.Item name="recipientType" label="Recipient type" rules={[{ required: true, message: 'Recipient type is required.' }]}><Select options={RECIPIENTS} /></Form.Item>
        <Form.Item name="purpose" label="Purpose" rules={[{ required: true, min: 5, whitespace: true, message: 'Purpose is required.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
        {dated && <Form.Item name="date" label="Period" rules={[{ required: true, message: 'Period is required.' }]}><Select showSearch={searchBox(PERIODS.length)} options={PERIODS} /></Form.Item>}
      </Form>
    </Modal>
  );
}

/** The period that a report has of its own, by name, for the first entry of the period filter. */
function usualPeriod(report: SavedReport): string | undefined {
  const own = report.definition.filters.find((f) => f.field === report.dashboardFields.date); if (!own) return undefined;
  return (own.op === 'relative' && PERIODS.find((p) => p.value === own.value)?.label) || 'As in the report';
}

function Releases({ rows }: { rows: ReleaseRow[] }) {
  if (!rows.length) return null;
  return (
    <Sheet title="Copies for sharing" count={rows.length}>
      <DataTable<ReleaseRow> opens={{ to: (r) => `/reports/releases/${r.id}` }} rowKey="id" dataSource={rows} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Status', 'Period']}
        columns={[{ title: 'Number', key: 'n', render: (_, r) => <b>{r.number}</b> }, { title: 'For', dataIndex: 'recipient' }, { title: 'Period', key: 'p', render: (_, r) => r.period_text ?? 'All time' }, { title: 'Version', dataIndex: 'report_version', align: 'right' }, { title: 'Requested', key: 'r', render: (_, r) => formatDate(r.requested_at) }, { title: 'Status', key: 's', render: (_, r) => <ReleaseStatus of={r.status} /> }]} />
    </Sheet>
  );
}

/** A description that begins by saying the report's name again starts after it. */
function unsaid(about: string | null | undefined, name: string) {
  const at = about?.indexOf(':') ?? -1; const plain = (t: string) => t.replaceAll(':', '').trim().toLowerCase();
  if (!about || at < 0 || plain(about.slice(0, at)) !== plain(name)) return about;
  const rest = about.slice(at + 1).trim(); return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Each report starts afresh: its own filters, page and panels. */
export function ReportViewPage() { const { id } = useParams(); return <ReportPage key={id} id={id!} />; }

function ReportPage({ id }: { id: string }) {
  const navigate = useNavigate(); const { message } = App.useApp(); const { can, meta } = useMeta(); const client = useQueryClient(); const shelf = useShelf(() => navigate(saved.data?.view_of ? `/reports/${saved.data.view_of}` : '/reports'));
  const saved = useSavedReport(id, true); const report = saved.data; const isPack = report?.kind === 'pack';
  const [picked, setFilters] = useState<DashboardFilters | null>(null); const filters = picked ?? report?.preset ?? {}; const [paging, setPaging] = useState({ page: 1, pageSize: 50 }); const [drill, setDrill] = useState<DrillTarget | null>(null); const [period, setPeriod] = useState<string>();
  const [panel, setPanel] = useState<'versions' | 'share' | 'schedule' | 'how' | 'release' | 'named' | 'view' | 'export' | 'print' | null>(null); const [asked, setAsked] = useState(''); const [search, setSearch] = useState(''); const [against, setAgainst] = useState<'previous' | 'year' | null>(null); const [values, setValues] = useState<boolean | null>(null); const [view, setView] = useColumnView(id); const [savingShare, setSavingShare] = useState(false);
  const run = useReportRun({ id: report && !isPack ? report.id : undefined }, { dashboard: filters, page: paging.page, pageSize: paging.pageSize, ...(search ? { search } : {}), ...(against ? { compare: against } : {}) }, { enabled: Boolean(report) && !isPack });
  usePrintRecord('report', report?.id);
  const back = { to: '/reports', label: 'Reports' };
  if (!report) return <Page open className="rp-page"><Head title="Report" back={back} tab="Report" />{saved.error ? <Nothing title="Report not found">It was deleted, or it is not shared with you.</Nothing> : <Skeleton active paragraph={{ rows: 8 }} />}</Page>;

  // An address from before opens the report that took its place.
  if (report.id !== id) return <Navigate to={`/reports/${report.id}`} replace />;

  const result = run.data; const definition = report.definition; const outside = report.outside_sharing;
  const item = { kind: report.kind, id: report.id, name: report.name, favorite: report.favorite, archived: Boolean(report.archived_at), official: Boolean(report.official_at), shared: report.visibility === 'shared', library: Boolean(report.library_key), canChange: report.canChange, filtersOnly: Boolean(report.preset) };
  const chartFirst = !isPack && (isChart(definition.chart.type) || definition.chart.type === 'metric' || definition.chart.type === 'gauge');
  const grouped = (result?.rowGroups.length ?? 0) + (result?.colGroups.length ?? 0) > 0; const groups = result?.rows.filter((r) => r.level === 1 && !r.total).length ?? 0;
  const things = result ? result.objectPlural.toLowerCase() : '';
  const records = Boolean(result?.details) && definition.showDetails !== false; const looks = values === null ? definition : { ...definition, chart: { ...definition.chart, showLabels: values } };
  // A chart says something only with two groups or more; a number, a gauge and a map stand as the answer themselves.
  const drawn = chartFirst && isChart(definition.chart.type) && (groups > 1 || definition.chart.type === 'map' || definition.chart.type === 'combo');
  const labels = drawn && definition.chart.type !== 'map';
  // A table of one group and its total repeats the figure above it; a short list under the figure needs no button that scrolls to it, and no search.
  const broken = grouped && (groups > 1 || (result?.colGroups.length ?? 0) > 0 || !records); const short = records && (result?.details?.total ?? 0) <= 8 && !broken && !drawn;
  const openable = report.totalsOnly || outside ? undefined : setDrill;
  const answer = result ? <div className={drawn ? 'rp-answer' : 'rp-answer is-alone'}>
    <Sheet className="rp-answer-figure">
      {definition.chart.type === 'metric' || definition.chart.type === 'gauge' ? <ReportVisual result={result} definition={definition} height={160} onDrill={short ? undefined : openable} /> : result.measures.length ? <MetricView result={result} measure={definition.chart.measure} onDrill={short ? undefined : openable} /> : <div className="ss-metric"><span className="ss-metric-value ss-num">{formatNumber(result.recordCount ?? 0)}</span><span className="ss-metric-label l-quiet">{things}</span></div>}
      <p className="rp-asof">As of {formatDateTime(result.asOf)}{result.notApplied.length > 0 && `, all ${result.notApplied.map((x) => (x === 'date range' ? 'dates' : `${x}s`)).join(' and ')}`}</p>
      <div className="rp-answer-links">
      {records && !short && result.details!.total > 0 && <Button type="link" className="rp-to-names" icon={<Icon name="down" size={12} />} onClick={() => document.getElementById('rp-names')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>See the list ({formatNumber(result.details!.total)})</Button>}
      <Button type="link" className="rp-how ss-no-print" icon={<Icon name="info" />} onClick={() => setPanel('how')}>How this is counted</Button>
      </div>
    </Sheet>
    {drawn && <Sheet className="rp-answer-chart"><ReportVisual result={result} definition={looks} height={280} onDrill={openable} /></Sheet>}
  </div> : null;
  const file: FileSource = { path: `/api/reports/${report.id}/export`, reportId: report.id, body: { dashboard: filters, ...(search ? { search } : {}) }, phi: result?.phi, figures: grouped, records, columns: records && isOwn(view) ? arranged(result!.details!.columns, view).map((c) => c.field) : undefined };
  const tools = records && result!.details && (!short || search || isOwn(view) || result!.details.total > 5) && (
    <div className="rp-records-tools ss-no-print">
      <Input.Search className="rp-find" allowClear placeholder="Search records" aria-label="Search records" value={asked} onChange={(e) => { setAsked(e.target.value); if (!e.target.value) setSearch(''); }} onSearch={(text) => { setSearch(text.trim()); setPaging((p) => ({ ...p, page: 1 })); }} />
      <ColumnsMenu columns={result!.details.columns} view={view} onChange={setView} />
    </div>
  );
  const table = records && <DetailTable result={result!} highlights={definition.highlights} loading={run.isFetching} view={view} onWidths={(widths) => setView({ widths })} onPage={(page, pageSize) => setPaging({ page, pageSize })} />;
  // A list of members' records can go to somebody outside, once the privacy officer agrees.
  const about = meta.objects.find((o) => o.key === definition.object); const mayExport = can('data.export') && (isPack || can(`${definition.object}.export`)); const named = mayExport && !isPack && !outside && !report.totalsOnly && report.audience === 'internal' && !definition.blocks?.length && Boolean(about && (about.key === 'member' || about.fields.some((f) => f.key === 'member_id' && f.ref === 'member')));
  const schedule = can('reports.build') && mayExport && !outside;
  const status = report.archived_at ? <Status tone="none">Archived</Status> : report.official_at ? <Status tone="good">Official</Status> : outside ? <Status tone="warn">For outside readers</Status> : report.visibility === 'private' ? <Status tone="none">Private</Status> : undefined;

  return (
    <Page open className="ss-report rp-page">
      <Head title={report.full_name} back={back} tab="Report" status={status} about={unsaid(report.description, report.full_name)} actions={<>
        <MoreActions items={shelf.items(item, [
          ...(report.canChange ? [{ key: 'share', label: 'Name and sharing', onClick: () => setPanel(report.preset ? 'view' : 'share') }] : []),
          ...(named ? [{ key: 'named', label: 'Share with names', onClick: () => setPanel('named') }] : []),
          ...(report.preset ? [] : [{ key: 'versions', label: 'Version history', onClick: () => setPanel('versions') }]),
          ...(labels ? [{ key: 'values', label: (values ?? Boolean(definition.chart.showLabels)) ? 'Hide values on the chart' : 'Show values on the chart', onClick: () => setValues(!(values ?? Boolean(definition.chart.showLabels))) }] : []),
        ])}>
          {report.canChange && !isPack && !report.preset && <Button icon={<Icon name="edit" />} onClick={() => navigate(`/reports/${report.id}/edit`)}>Edit</Button>}
          {schedule && <Button icon={<Icon name="clock" />} onClick={() => setPanel('schedule')}>Schedule</Button>}
          {!isPack && !outside && mayExport && <Dropdown trigger={['click']} menu={{ items: [{ key: 'export', label: 'Excel, CSV or PDF' }, { key: 'print', label: 'Print' }], onClick: ({ key }) => setPanel(key as 'export' | 'print') }}><Button icon={<Icon name="download" />}>Export</Button></Dropdown>}
        </MoreActions>
        {isPack ? <PackActions report={report} period={period ?? definition.period ?? 'last_month'} onPeriod={setPeriod} />
          : outside && mayExport && <Button type="primary" onClick={() => setPanel('release')}>Ask for approval to share</Button>}
      </>} />
      <Notice of={[report.library_key === 'booked_hours' && { tone: 'warn', title: 'Repeating and all-day appointments are not counted correctly here', action: <Link to="/reports/booked-time">Booked and available time</Link> },
        report.archived_at && { tone: 'info', title: 'Archived', why: 'It’s hidden from lists and its schedules are paused.', action: report.canChange && <Button size="small" onClick={() => void shelf.archive(item, false)}>Restore</Button> },
        outside && { tone: 'info', title: 'Preview for readers outside the agency', why: 'Only an approved copy leaves the agency.' },
        report.totalsOnly && { tone: 'info', title: 'Totals of the whole agency', why: 'Your role can’t open the records behind them.' },
        ...(result?.warnings ?? []).map((title) => ({ tone: 'warn' as const, title })),
      ]} />
      {isPack ? <PackBody report={report} period={period ?? definition.period ?? 'last_month'} /> : (
        <>
          <div className="rp-bar ss-no-print">
            <ViewPicker report={report} />
            {!report.totalsOnly && <DashboardFilterBar fold value={filters} only={report.dashboardFields} usual={usualPeriod(report)} scope={outside ? undefined : definition.scope ?? 'all'} onChange={(next) => { setFilters(next); setPaging((p) => ({ ...p, page: 1 })); }}
              extraSet={Boolean(against)} extra={!report.totalsOnly && !outside && report.dashboardFields.date && (filters.date || usualPeriod(report)) && grouped && <Select className="ss-dash-filter-wide" aria-label="Compare with" value={against ?? 'none'} options={[{ value: 'none', label: 'No comparison' }, { value: 'previous', label: 'Compare with the period before' }, { value: 'year', label: 'Compare with a year ago' }]} onChange={(v) => setAgainst(v === 'none' ? null : (v as 'previous' | 'year'))} />} />}
            <SaveView report={report} filters={filters} />
          </div>
          {!report.totalsOnly && !outside && <AskBar bar={report.dashboardFields} definition={definition} value={filters} onChange={(next) => { setFilters(next); setPaging((p) => ({ ...p, page: 1 })); }} />}
          {needsReason(run.error) ? <ReasonToOpen onOpened={() => run.refetch()} /> : run.error ? <Nothing title={(run.error as { code?: string }).code === 'report_too_slow' ? 'This report takes too long' : 'Could not run the report'} action={<><Button onClick={() => void run.refetch()}>Try again</Button>{(run.error as { code?: string }).code === 'report_too_slow' && can('data.export') && !outside && <Button onClick={() => setPanel('export')}>Run in the background</Button>}</>}>{(run.error as Error).message}</Nothing>
            : !result ? <Skeleton active paragraph={{ rows: 8 }} /> : result.missing ? <MissingModule result={result} /> : (
              <div className={run.isFetching ? 'rp-result ss-widget-loading' : 'rp-result'}>
                {result.partial && <p className="ss-quiet">Only the records you can open are counted here.</p>}
                {result.recordCount === 0 && !search && !report.totalsOnly && !outside ? <Sheet><NoRows reportId={report.id} things={things} /></Sheet> : <>
                {answer}
                {broken && <Sheet title={chartFirst ? 'Figures' : 'Summary'} extra={result.groupCount > groups ? <span className="rp-top">First {groups} of {result.groupCount}</span> : undefined}><SummaryTable result={result} definition={definition} heat={definition.chart.type === 'heatmap'} onDrill={openable} /><NotShownNote result={result} /></Sheet>}
                {!broken && <NotShownNote result={result} />}
                {records && <Sheet id="rp-names" title={/^member/i.test(result.measures[0]?.label ?? '') ? 'Members' : things.charAt(0).toUpperCase() + things.slice(1)} count={short ? undefined : result.details!.total} extra={tools}>{table}</Sheet>}
                </>}
              </div>
            )}
          <Releases rows={report.releases} />
        </>
      )}
      {report.preset && <ViewDialog report={report} filters={report.preset} change open={panel === 'view'} onClose={() => setPanel(null)} />}
      <VersionHistory report={report} open={panel === 'versions'} onClose={() => setPanel(null)} />
      <SaveReportDialog open={panel === 'share'} report={report} saving={savingShare} onCancel={() => setPanel(null)} onSave={async (values) => {
        setSavingShare(true);
        try { await api(`/api/reports/${report.id}`, { method: 'PATCH', json: values }); void message.success('Report saved'); await client.invalidateQueries({ queryKey: ['reports'] }); setPanel(null); } catch (error) { void message.error((error as Error).message); } finally { setSavingShare(false); }
      }} />
      <ScheduleDrawer open={panel === 'schedule'} target={{ kind: 'report', id: report.id, name: report.full_name, isPack }} onClose={(done) => { setPanel(null); if (done) navigate('/reports?view=schedules'); }} />
      {!isPack && <HowCounted open={panel === 'how'} onClose={() => setPanel(null)} reportId={report.id} title="" />}
      {named && <ShareNamed report={report} open={panel === 'named'} onClose={() => setPanel(null)} />}
      {outside && <ReleaseDialog report={report} open={panel === 'release'} onClose={() => setPanel(null)} />}
      {!isPack && !outside && <ExportDialog source={file} open={panel === 'export'} onClose={() => setPanel(null)} />}
      {!isPack && !outside && <PrintPreview source={file} title={report.full_name} open={panel === 'print'} onClose={() => setPanel(null)} />}
      <DrillDrawer source={{ id: report.id, dashboard: filters, search }} target={drill} onClose={() => setDrill(null)} />
    </Page>
  );
}
