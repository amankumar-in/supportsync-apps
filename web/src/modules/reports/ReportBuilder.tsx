// The report builder: fields on the left, a live preview in the middle, properties on the right.
// On a tablet or phone the two side panels open as drawers.
import { AppstoreOutlined, ArrowLeftOutlined, ControlOutlined, DownloadOutlined, FilterOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, Card, Drawer, Dropdown, Form, Grid, Input, Modal, Result, Segmented, Select, Skeleton, Space, Switch, Tag, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { emptyDefinition, useReportRun, useReportsHome, useSavedReport, type ReportDefinition, type SavedReport } from './api';
import { FieldPanel, PropertiesPanel, ReportFilters } from './BuilderPanels';
import { DetailTable, DrillDrawer, isChart, ReportVisual, ResultNotes, SummaryTable, type DrillTarget } from './ResultView';

interface SaveValues { name: string; description?: string | null; folderId?: string | null; visibility: 'private' | 'shared'; sharedRoles?: string[]; outsideSharing?: boolean; note?: string }

export function SaveReportDialog({ open, report, defaults, onCancel, onSave, saving }: { open: boolean; report?: SavedReport | null; defaults?: Partial<SaveValues>; onCancel: () => void; onSave: (values: SaveValues) => void; saving?: boolean }) {
  const home = useReportsHome();
  const [form] = Form.useForm<SaveValues>();
  const visibility = Form.useWatch('visibility', form);
  const outside = Form.useWatch('outsideSharing', form);
  return (
    <Modal open={open} title={report ? 'Report details and sharing' : 'Save report'} onCancel={onCancel} onOk={() => form.submit()} okText="Save" confirmLoading={saving} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={onSave}
        initialValues={{ name: report?.name ?? defaults?.name ?? '', description: report?.description ?? '', folderId: report?.folder_id ?? defaults?.folderId ?? null, visibility: report?.visibility ?? 'private', sharedRoles: report?.shared_roles ?? [], outsideSharing: report?.outside_sharing ?? false }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Give the report a name.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        <Form.Item name="description" label="Description" help="Say what the report answers, so other people can find and trust it."><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        <Form.Item name="folderId" label="Folder"><Select allowClear placeholder="No folder" options={(home.data?.folders ?? []).map((f) => ({ value: f.id, label: f.name }))} /></Form.Item>
        <Form.Item name="visibility" label="Who can open it"><Segmented options={[{ value: 'private', label: 'Only me' }, { value: 'shared', label: 'Shared' }]} /></Form.Item>
        {visibility === 'shared' && <Form.Item name="sharedRoles" label="Share with these roles" help="Leave empty to share with everyone who can open reports. People still only see records their role allows."><Select mode="multiple" allowClear placeholder="Everyone who can open reports" options={(home.data?.roles ?? []).map((r) => ({ value: r.key, label: r.name }))} /></Form.Item>}
        <Form.Item name="outsideSharing" label="For sharing outside the agency" valuePropName="checked" help={outside ? `Numbers from 1 to ${(home.data?.settings.suppressThreshold ?? 11) - 1} are hidden, the report shows totals only, and an approver has to approve each version before it can be exported.` : 'Turn on for reports sent to a health plan, funder or partner.'}><Switch /></Form.Item>
        {report && <Form.Item name="note" label="What changed (optional)"><Input maxLength={300} placeholder="Shown in the version history" /></Form.Item>}
      </Form>
    </Modal>
  );
}

export function ReportBuilderPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { can, object: getObject, meta } = useMeta();
  const client = useQueryClient();
  const screens = Grid.useBreakpoint();
  const wide = Boolean(screens.xl);
  const saved = useSavedReport(id);
  const firstObject = params.get('object') ?? (getObject('episode') && can('episode.view') ? 'episode' : meta.objects.find((o) => can(`${o.key}.view`))?.key ?? 'task');
  const [definition, setDefinition] = useState<ReportDefinition>(() => emptyDefinition(firstObject));
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<ReportDefinition | null>(null);
  const [live, setLive] = useState(true);
  const [panel, setPanel] = useState<'fields' | 'properties' | null>(null);
  const [showFilters, setShowFilters] = useState(true);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [drill, setDrill] = useState<DrillTarget | null>(null);

  useEffect(() => {
    if (saved.data && saved.data.id !== loadedId) {
      setDefinition({ ...emptyDefinition(saved.data.definition.object), ...saved.data.definition });
      setLoadedId(saved.data.id);
      setDirty(false);
    }
  }, [saved.data, loadedId]);

  // The preview follows the definition half a second after the last change.
  useEffect(() => {
    if (!live) return undefined;
    const timer = setTimeout(() => setPreview(definition), 500);
    return () => clearTimeout(timer);
  }, [definition, live]);

  const change = useCallback((patch: Partial<ReportDefinition>) => { setDefinition((current) => ({ ...current, ...patch })); setDirty(true); }, []);
  const changeObject = (object: string) => {
    const apply = () => { setDefinition(emptyDefinition(object)); setDirty(true); };
    if (definition.rows.length + definition.cols.length + definition.columns.length + definition.filters.length === 0) apply();
    else modal.confirm({ title: 'Start again with another record type?', content: 'The fields, groups and filters chosen so far belong to the current record type and will be cleared.', okText: 'Start again', onOk: apply });
  };

  const complete = useMemo(() => definition.measures.every((m) => m.fn === 'count' || (m.fn === 'formula' ? Boolean(m.formula?.trim()) : Boolean(m.field))), [definition.measures]);
  const run = useReportRun({ definition: preview ?? undefined }, { preview: true, pageSize: 25 }, { enabled: Boolean(preview) && complete });
  const result = run.data;
  const root = getObject(definition.object);

  const save = async (values?: SaveValues) => {
    setSaving(true);
    try {
      if (id) {
        await api(`/api/reports/${id}`, { method: 'PATCH', json: { definition, ...(values ?? {}) } });
        message.success('Report saved as a new version');
        await client.invalidateQueries({ queryKey: ['reports'] });
        setDirty(false);
        setSaveOpen(false);
      } else {
        const created = await api<{ id: string }>('/api/reports', { json: { definition, ...values } });
        message.success('Report saved');
        await client.invalidateQueries({ queryKey: ['reports'] });
        setDirty(false);
        navigate(`/reports/${created.id}`, { replace: true });
      }
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const onSaveClick = () => { if (id && saved.data) void save(); else setSaveOpen(true); };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (can('reports.build')) onSaveClick(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!can('reports.build')) return <div className="ss-page"><Result status="403" title="Your role cannot build reports" subTitle="You can still open the reports shared with you." extra={<Link to="/reports"><Button type="primary">Back to reports</Button></Link>} /></div>;
  if (id && saved.isLoading) return <div className="ss-page"><Skeleton active /></div>;
  if (id && saved.error) return <div className="ss-page"><Result status="404" title="Report not found" subTitle={(saved.error as Error).message} extra={<Link to="/reports"><Button type="primary">Back to reports</Button></Link>} /></div>;
  if (id && saved.data && !saved.data.canChange) return <div className="ss-page"><Result status="info" title="You can open this report but not change it" subTitle="Make a copy from the report’s menu to build your own version." extra={<Link to={`/reports/${id}`}><Button type="primary">Open the report</Button></Link>} /></div>;
  if (!root) return <div className="ss-page"><Result status="info" title="This report’s record type is not switched on" extra={<Link to="/reports"><Button type="primary">Back to reports</Button></Link>} /></div>;

  const fields = <FieldPanel definition={definition} onChange={change} onObject={changeObject} lockObject={Boolean(id)} />;
  const properties = <PropertiesPanel definition={definition} onChange={change} />;
  const chartFirst = isChart(definition.chart.type) || definition.chart.type === 'metric' || definition.chart.type === 'gauge';
  const grouped = (result?.rowGroups.length ?? 0) + (result?.colGroups.length ?? 0) > 0;

  return (
    <div className="ss-page ss-rb">
      <header className="ss-page-head">
        <div className="ss-rb-head">
          <Link to={id ? `/reports/${id}` : '/reports'} aria-label="Back"><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back" /></Link>
          <div>
            <Typography.Title level={3} className="ss-page-title">{saved.data?.name ?? 'New report'}{dirty && <Tag className="ss-rb-dirty" color="gold">Not saved</Tag>}</Typography.Title>
            <Typography.Text type="secondary">Reports on {root.plural.toLowerCase()}{saved.data ? ` · version ${saved.data.version}` : ''}</Typography.Text>
          </div>
        </div>
        <Space wrap>
          {!wide && <Button icon={<AppstoreOutlined />} onClick={() => setPanel('fields')}>Fields</Button>}
          {!wide && <Button icon={<ControlOutlined />} onClick={() => setPanel('properties')}>Properties</Button>}
          {can('data.export') && (
            <Dropdown menu={{ items: [{ key: 'xlsx', label: 'Excel' }, { key: 'csv', label: 'CSV' }, { key: 'pdf', label: 'PDF' }], onClick: ({ key }) => void download('/api/reports/export', { definition, name: saved.data?.name ?? 'Report', format: key }).catch((error: Error) => message.error(error.message)) }}>
              <Button icon={<DownloadOutlined />}>{screens.md ? 'Export' : null}</Button>
            </Dropdown>
          )}
          {id && saved.data && <Button onClick={() => setSaveOpen(true)}>Details and sharing</Button>}
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={onSaveClick} disabled={!dirty && Boolean(id)}>Save</Button>
        </Space>
      </header>
      {!screens.md && <Alert className="ss-tight" type="info" showIcon title="Building works best on a tablet or computer. On a phone you can check the preview and make small changes." />}
      <div className="ss-rb-layout">
        {wide && <Card size="small" className="ss-rb-side" title="Fields">{fields}</Card>}
        <div className="ss-rb-center">
          <Card size="small" className="ss-rb-toolbar-card">
            <div className="ss-rb-toolbar">
              <Button type={showFilters ? 'default' : 'text'} icon={<FilterOutlined />} onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>Filters <Badge count={definition.filters.length} size="small" color="blue" /></Button>
              <span className="ss-toolbar-spacer" />
              {result && !result.missing && <Typography.Text type="secondary" className="ss-rb-asof">{(result.recordCount ?? 0).toLocaleString('en-US')} {result.recordCount === 1 ? root.label.toLowerCase() : root.plural.toLowerCase()} · as of {formatDateTime(result.asOf)}</Typography.Text>}
              <Space size={6}><Switch size="small" checked={live} onChange={setLive} aria-label="Update the preview as I work" /><Typography.Text>Live preview</Typography.Text></Space>
              {!live && <Button size="small" type="primary" onClick={() => setPreview({ ...definition })}>Run</Button>}
            </div>
            {showFilters && <ReportFilters definition={definition} onChange={change} />}
          </Card>
          {!complete ? <Alert type="info" showIcon title="Choose a field for each measure to see the preview." />
            : run.error ? <Alert type="error" showIcon title="The preview could not be worked out" description={(run.error as Error).message} />
              : !result ? <Card size="small"><Skeleton active paragraph={{ rows: 6 }} /></Card>
                : result.missing ? <Card size="small"><ReportVisual result={result} definition={definition} height={280} /></Card> : (
                  <div className={run.isFetching ? 'ss-rb-preview ss-widget-loading' : 'ss-rb-preview'}>
                    <ResultNotes result={result} />
                    {chartFirst && <Card size="small" className="ss-rb-chart"><ReportVisual result={result} definition={definition} height={320} onDrill={setDrill} /></Card>}
                    {grouped && <Card size="small" title={chartFirst ? 'Summary' : undefined}><SummaryTable result={result} definition={definition} heat={definition.chart.type === 'heatmap'} onDrill={setDrill} /></Card>}
                    {result.details && definition.showDetails !== false && (
                      <Card size="small" title={grouped ? `Records (first ${result.details.rows.length} of ${result.details.total.toLocaleString('en-US')} shown in the preview)` : `First ${result.details.rows.length} of ${result.details.total.toLocaleString('en-US')} records`}>
                        <DetailTable result={result} highlights={definition.highlights} />
                      </Card>
                    )}
                    {!grouped && !result.details && <Card size="small"><ReportVisual result={result} definition={{ ...definition, chart: { type: 'metric' } }} height={160} /></Card>}
                  </div>
                )}
        </div>
        {wide && <Card size="small" className="ss-rb-side ss-rb-side-right" title="Properties">{properties}</Card>}
      </div>
      <Drawer open={!wide && panel === 'fields'} onClose={() => setPanel(null)} title="Fields" placement="left" size="default">{fields}</Drawer>
      <Drawer open={!wide && panel === 'properties'} onClose={() => setPanel(null)} title="Properties" size="default">{properties}</Drawer>
      <SaveReportDialog open={saveOpen} report={id ? saved.data : null} saving={saving} onCancel={() => setSaveOpen(false)} onSave={(values) => void save(values)} defaults={{ folderId: params.get('folder') }} />
      <DrillDrawer source={{ definition }} target={drill} onClose={() => setDrill(null)} />
    </div>
  );
}
