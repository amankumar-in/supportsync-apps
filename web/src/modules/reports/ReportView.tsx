// A saved report: run it, change the period and other filters without editing it, drill into any
// number, export, schedule, share, and see its version history. Report packs open here too.
import {
  ArrowDownOutlined, ArrowLeftOutlined, ArrowUpOutlined, ClockCircleOutlined, CopyOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, HistoryOutlined, MoreOutlined, PlusOutlined, PrinterOutlined, ReloadOutlined,
  SafetyCertificateOutlined, ShareAltOutlined, StarFilled, StarOutlined,
} from '@ant-design/icons';
import { Alert, App, Button, Card, Drawer, Dropdown, Empty, Form, Grid, Input, List, Modal, Result, Select, Skeleton, Space, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDateTime, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PERIODS, useReportRun, useReportsHome, useSavedReport, type DashboardFilters, type SavedReport } from './api';
import { DashboardFilterBar } from './Dashboard';
import { SaveReportDialog } from './ReportBuilder';
import { DetailTable, DrillDrawer, isChart, MissingModule, ReportVisual, ResultNotes, SummaryTable, type DrillTarget } from './ResultView';
import { ScheduleDialog } from './Schedules';

function VersionHistory({ report, open, onClose }: { report: SavedReport; open: boolean; onClose: () => void }) {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const versions = useQuery({ queryKey: ['reports', 'versions', report.id, report.version], queryFn: () => api<{ versions: Array<{ id: string; version: number; name: string; note: string | null; saved_by_name: string | null; saved_at: string }> }>(`/api/reports/${report.id}/versions`), enabled: open });
  const restore = (version: number) => modal.confirm({
    title: `Go back to version ${version}?`, content: 'The report will look the way it did then. This is saved as a new version, so nothing is lost.', okText: 'Go back to it',
    onOk: async () => { try { await api(`/api/reports/${report.id}/versions/${version}/restore`, { json: {} }); message.success(`Went back to version ${version}`); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); } catch (error) { message.error((error as Error).message); } },
  });
  return (
    <Drawer open={open} onClose={onClose} title="Version history" size="default">
      {versions.isLoading ? <Skeleton active /> : (
        <Timeline items={(versions.data?.versions ?? []).map((v) => ({
          color: v.version === report.version ? 'green' : 'gray',
          content: (
            <div>
              <Typography.Text strong>Version {v.version}</Typography.Text>{v.version === report.version && <Tag className="ss-rb-dirty" color="green">Current</Tag>}
              <div><Typography.Text type="secondary">{v.saved_by_name ?? 'SupportSync'} · {formatDateTime(v.saved_at)}</Typography.Text></div>
              {v.note && <div>{v.note}</div>}
              {v.version !== report.version && report.canChange && <Button size="small" type="link" className="ss-link-flush" onClick={() => restore(v.version)}>Go back to this version</Button>}
            </div>
          ),
        }))} />
      )}
    </Drawer>
  );
}

function OutsideSharing({ report }: { report: SavedReport }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const { can } = useMeta();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const pending = report.releases.find((r) => r.status === 'requested' && r.report_version === report.version);
  const latest = report.releases[0];
  const submit = async (values: { recipient: string; purpose: string }) => {
    setSaving(true);
    try { await api(`/api/reports/${report.id}/release-requests`, { json: values }); message.success('Sent for approval'); setOpen(false); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { message.error((error as Error).message); } finally { setSaving(false); }
  };
  return (
    <>
      <Alert
        className="ss-tight" showIcon icon={<SafetyCertificateOutlined />} type={report.approved ? 'success' : pending ? 'info' : 'warning'}
        title={report.approved ? 'Approved for outside sharing. It can be exported.' : pending ? `Waiting for approval (${pending.number}). It cannot be exported yet.` : 'For outside sharing. An approver has to approve this version before it can be exported.'}
        description={`Numbers from 1 to ${(report.threshold ?? 11) - 1} are hidden and individual records are never included.${latest && latest.status === 'declined' && latest.report_version === report.version ? ` The last request was declined: ${latest.decision_note ?? 'no reason given'}.` : ''}${latest && latest.report_version !== report.version && !pending && !report.approved ? ' The report changed after its last approval, so it needs a new one.' : ''}`}
        action={!report.approved && !pending && can('data.export') ? <Button size="small" type="primary" onClick={() => setOpen(true)}>Ask for approval</Button> : <Link to="/reports/approvals"><Button size="small">Approvals</Button></Link>}
      />
      <Modal open={open} title="Ask for approval to share this report" okText="Send for approval" onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={saving} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
          <Form.Item name="recipient" label="Who will receive it" rules={[{ required: true, min: 2, message: 'Say who will receive the report.' }]}><Input maxLength={300} placeholder="For example CenCal Health, provider relations" /></Form.Item>
          <Form.Item name="purpose" label="Why it is being shared" rules={[{ required: true, min: 5, message: 'Say why the report is being shared.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          <Typography.Text type="secondary">Someone else with the approver permission decides. The request, the decision and every export are kept in the audit trail.</Typography.Text>
        </Form>
      </Modal>
    </>
  );
}

function PackBody({ report }: { report: SavedReport }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const { can } = useMeta();
  const home = useReportsHome();
  const [period, setPeriod] = useState<string>(report.definition.period ?? 'last_month');
  const [busy, setBusy] = useState(false);
  const items = report.definition.items ?? [];
  const byId = new Map((home.data?.reports ?? []).map((r) => [r.id, r]));
  const save = async (next: string[], nextPeriod = report.definition.period ?? 'last_month') => {
    try { await api(`/api/reports/${report.id}`, { method: 'PATCH', json: { definition: { object: 'pack', period: nextPeriod, items: next } } }); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { message.error((error as Error).message); }
  };
  const move = (index: number, to: number) => { const next = [...items]; const [item] = next.splice(index, 1); next.splice(to, 0, item!); void save(next); };
  const exportPdf = async () => { setBusy(true); try { await download(`/api/reports/${report.id}/export`, { format: 'pdf', dashboard: { date: period } }); } catch (error) { message.error((error as Error).message); } finally { setBusy(false); } };
  return (
    <Card>
      <Typography.Paragraph>A report pack puts several reports into one PDF with a cover page, all for the same period. Use it for monthly, quarterly and annual summaries, and schedule it to arrive on its own.</Typography.Paragraph>
      <Space wrap className="ss-gap-bottom">
        <Select className="ss-pack-period" value={period} onChange={setPeriod} options={PERIODS} aria-label="Period" showSearch={{ optionFilterProp: 'label' }} />
        {can('data.export') && <Button type="primary" icon={<DownloadOutlined />} loading={busy} onClick={() => void exportPdf()}>Download the PDF</Button>}
        {report.canChange && period !== report.definition.period && <Button onClick={() => void save(items, period)}>Make this the usual period</Button>}
      </Space>
      <List
        bordered size="small" header={<Typography.Text strong>Reports in this pack, in order</Typography.Text>} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No reports in this pack yet" /> }}
        dataSource={items}
        renderItem={(id, index) => (
          <List.Item actions={report.canChange ? [
            <Button key="up" size="small" type="text" icon={<ArrowUpOutlined />} disabled={index === 0} onClick={() => move(index, index - 1)} aria-label="Move up" />,
            <Button key="down" size="small" type="text" icon={<ArrowDownOutlined />} disabled={index === items.length - 1} onClick={() => move(index, index + 1)} aria-label="Move down" />,
            <Button key="remove" size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => void save(items.filter((_, i) => i !== index))} aria-label="Remove from the pack" />,
          ] : undefined}>
            <span>{index + 1}. {byId.get(id) ? <Link to={`/reports/${id}`}>{byId.get(id)!.name}</Link> : <Typography.Text type="secondary">A report you cannot open (left out of your copy)</Typography.Text>}</span>
          </List.Item>
        )}
      />
      {report.canChange && (
        <Select className="ss-full ss-gap-top" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Add a report to the pack" suffixIcon={<PlusOutlined />} aria-label="Add a report to the pack"
          options={(home.data?.reports ?? []).filter((r) => r.kind === 'report' && !items.includes(r.id)).map((r) => ({ value: r.id, label: r.name }))} onChange={(id: string | null) => id && void save([...items, id])} />
      )}
    </Card>
  );
}

export function ReportViewPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const screens = Grid.useBreakpoint();
  const saved = useSavedReport(id);
  const [filters, setFilters] = useState<DashboardFilters>({});
  const [paging, setPaging] = useState({ page: 1, pageSize: 50 });
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  const [panel, setPanel] = useState<'versions' | 'share' | 'schedule' | null>(null);
  const [savingShare, setSavingShare] = useState(false);
  const report = saved.data;
  const isPack = report?.kind === 'pack';
  const run = useReportRun({ id: report && !isPack ? report.id : undefined }, { dashboard: filters, page: paging.page, pageSize: paging.pageSize }, { enabled: Boolean(report) && !isPack });

  if (saved.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 8 }} /></div>;
  if (saved.error || !report) return <div className="ss-page"><Result status="404" title="Report not found" subTitle="It may have been deleted, or it is not shared with you." extra={<Link to="/reports"><Button type="primary">Back to reports</Button></Link>} /></div>;

  const result = run.data;
  const definition = report.definition;
  const exportBlocked = report.outside_sharing && !report.approved;
  const doExport = (format: string) => download(`/api/reports/${report.id}/export`, { format, dashboard: filters }).catch((error: Error) => message.error(error.message));
  const favorite = async () => { await api(`/api/reports/${report.id}/favorite`, { json: { on: !report.favorite } }); await client.invalidateQueries({ queryKey: ['reports'] }); };
  const duplicate = async () => { try { const copy = await api<{ id: string }>(`/api/reports/${report.id}/duplicate`, { json: {} }); message.success('Copy made. It is private to you.'); await client.invalidateQueries({ queryKey: ['reports'] }); navigate(`/reports/${copy.id}`); } catch (error) { message.error((error as Error).message); } };
  const remove = () => modal.confirm({
    title: `Delete “${report.name}”?`, content: 'Its schedules stop too. Dashboards that show it will say the report is gone.', okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await api(`/api/reports/${report.id}`, { method: 'DELETE' }); message.success('Report deleted'); await client.invalidateQueries({ queryKey: ['reports'] }); navigate('/reports'); } catch (error) { message.error((error as Error).message); } },
  });
  const chartFirst = !isPack && (isChart(definition.chart.type) || definition.chart.type === 'metric' || definition.chart.type === 'gauge');
  const grouped = (result?.rowGroups.length ?? 0) + (result?.colGroups.length ?? 0) > 0;
  const filterNames = Object.entries(report.dashboardFields ?? {}).filter(([, field]) => !field).map(([key]) => ({ date: 'period', program: 'program', payer: 'payer', careManager: 'care manager' }[key]));

  return (
    <div className="ss-page ss-report">
      <header className="ss-page-head ss-no-print-actions">
        <div className="ss-rb-head">
          <Link to="/reports" className="ss-no-print"><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back to reports" /></Link>
          <div>
            <Typography.Title level={3} className="ss-page-title">{report.name}</Typography.Title>
            <Space wrap size={[6, 4]}>
              {isPack && <Tag color="purple">Report pack</Tag>}
              <Tag>{report.visibility === 'shared' ? 'Shared' : 'Only me'}</Tag>
              {report.outside_sharing && <Tag color="gold" icon={<SafetyCertificateOutlined />}>For outside sharing</Tag>}
              <Typography.Text type="secondary">Version {report.version} · changed {fromNow(report.updated_at)}</Typography.Text>
            </Space>
            {report.description && <Typography.Paragraph type="secondary" className="ss-report-description">{report.description}</Typography.Paragraph>}
          </div>
        </div>
        <Space wrap className="ss-no-print">
          <Tooltip title={report.favorite ? 'Remove from favorites' : 'Add to favorites'}><Button icon={report.favorite ? <StarFilled className="ss-star-on" /> : <StarOutlined />} onClick={() => void favorite()} aria-label={report.favorite ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={report.favorite} /></Tooltip>
          {!isPack && <Tooltip title="Run again"><Button icon={<ReloadOutlined />} onClick={() => void run.refetch()} loading={run.isFetching} aria-label="Run again" /></Tooltip>}
          {!isPack && can('data.export') && (
            <Dropdown disabled={exportBlocked} menu={{ items: [{ key: 'xlsx', label: 'Excel' }, { key: 'csv', label: 'CSV' }, { key: 'pdf', label: 'PDF' }, { type: 'divider' }, { key: 'print', label: 'Print', icon: <PrinterOutlined /> }], onClick: ({ key }) => (key === 'print' ? window.print() : void doExport(key)) }}>
              <Tooltip title={exportBlocked ? 'Needs approval before it can be exported' : undefined}><Button icon={<DownloadOutlined />} disabled={exportBlocked}>{screens.md ? 'Export' : null}</Button></Tooltip>
            </Dropdown>
          )}
          {can('reports.build') && can('data.export') && <Button icon={<ClockCircleOutlined />} onClick={() => setPanel('schedule')}>{screens.md ? 'Schedule' : null}</Button>}
          {report.canChange && !isPack && <Link to={`/reports/${report.id}/edit`}><Button type="primary" icon={<EditOutlined />}>Edit</Button></Link>}
          <Dropdown trigger={['click']} menu={{ items: [
            ...(can('reports.build') ? [{ key: 'copy', label: 'Make a copy', icon: <CopyOutlined />, onClick: () => void duplicate() }] : []),
            ...(report.canChange ? [{ key: 'share', label: 'Details and sharing', icon: <ShareAltOutlined />, onClick: () => setPanel('share') }] : []),
            { key: 'versions', label: 'Version history', icon: <HistoryOutlined />, onClick: () => setPanel('versions') },
            ...(report.canChange ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, icon: <DeleteOutlined />, onClick: remove }] : []),
          ] }}>
            <Button icon={<MoreOutlined />} aria-label="More actions" />
          </Dropdown>
        </Space>
      </header>
      {report.outside_sharing && <OutsideSharing report={report} />}
      {isPack ? <PackBody report={report} /> : (
        <>
          <div className="ss-report-filters ss-no-print">
            <DashboardFilterBar value={filters} onChange={(next) => { setFilters(next); setPaging((p) => ({ ...p, page: 1 })); }} />
            {result && !result.missing && <Typography.Text type="secondary" className="ss-rb-asof">{(result.recordCount ?? 0).toLocaleString('en-US')} {result.recordCount === 1 ? result.objectLabel.toLowerCase() : result.objectPlural.toLowerCase()} · as of {formatDateTime(result.asOf)}</Typography.Text>}
          </div>
          {filterNames.length > 0 && <Typography.Text type="secondary" className="ss-no-print ss-widget-note">This report cannot be limited by {filterNames.join(' or ')}.</Typography.Text>}
          {run.error ? <Alert type="error" showIcon title="This report could not be run" description={(run.error as Error).message} />
            : !result ? <Card><Skeleton active paragraph={{ rows: 8 }} /></Card>
              : result.missing ? <Card><MissingModule result={result} /></Card> : (
                <div className={run.isFetching ? 'ss-rb-preview ss-widget-loading' : 'ss-rb-preview'}>
                  <ResultNotes result={result} />
                  {result.notApplied.length > 0 && <Alert className="ss-tight" type="info" showIcon title={`Not limited by ${result.notApplied.join(', ')}: this report’s records do not have that field.`} />}
                  {chartFirst && <Card size="small" className="ss-rb-chart"><ReportVisual result={result} definition={definition} height={360} onDrill={setDrill} /></Card>}
                  {grouped && <Card size="small" title={chartFirst ? 'Summary' : undefined} extra={result.groupCount > result.rows.filter((r) => r.level === 1).length ? <Typography.Text type="secondary">Top {result.rows.filter((r) => r.level === 1).length} of {result.groupCount} groups</Typography.Text> : undefined}><SummaryTable result={result} definition={definition} heat={definition.chart.type === 'heatmap'} onDrill={setDrill} /></Card>}
                  {result.details && definition.showDetails !== false && <Card size="small" title={grouped ? 'Records' : undefined}><DetailTable result={result} highlights={definition.highlights} loading={run.isFetching} onPage={(page, pageSize) => setPaging({ page, pageSize })} /></Card>}
                  {!grouped && !result.details && <Card size="small"><ReportVisual result={result} definition={{ ...definition, chart: { ...definition.chart, type: 'metric' } }} height={160} /></Card>}
                </div>
              )}
        </>
      )}
      <VersionHistory report={report} open={panel === 'versions'} onClose={() => setPanel(null)} />
      <SaveReportDialog open={panel === 'share'} report={report} saving={savingShare} onCancel={() => setPanel(null)} onSave={async (values) => {
        setSavingShare(true);
        try { await api(`/api/reports/${report.id}`, { method: 'PATCH', json: values }); message.success('Saved'); await client.invalidateQueries({ queryKey: ['reports'] }); setPanel(null); } catch (error) { message.error((error as Error).message); } finally { setSavingShare(false); }
      }} />
      <ScheduleDialog open={panel === 'schedule'} target={{ kind: 'report', id: report.id, name: report.name, isPack, outside: report.outside_sharing }} onClose={(done) => { setPanel(null); if (done) navigate('/reports/schedules'); }} />
      <DrillDrawer source={{ id: report.id, dashboard: filters }} target={drill} onClose={() => setDrill(null)} />
    </div>
  );
}
