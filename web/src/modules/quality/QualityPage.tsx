// Reports › Quality measures. Precedent: athenaOne Quality Management and Azara DRVS measure lists: rate against target, last year, gaps.
import { SettingOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { count } from '../reports/format';
import { useSize } from '../../ui/size';
import { MoreActions } from '../../ui/Page';
import { ReportsFrame, Sheet } from '../reports/Frame';
import { App, Button, Checkbox, InputNumber, Modal, Radio, Tag } from 'antd';
import { useState } from 'react';
import { LeftOut } from '../../platform/LeftOut';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { saveBytes } from '../documents/api';
import { useMeta } from '../../lib/meta';
import { LoadError } from '../clinical/shared';
import '../../styles/quality.css';
import { onTarget, useMeasures, type Facts, type Rate, type Scope } from './data';
import { ScopeBar, useScope } from './Filters';

type Row = Facts & Rate & { last_year: number | null };
const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
export function QualityPage() {
  const phone = useSize() === 'phone'; const [scope, set, search] = useScope(); const { data, isLoading, error, refetch } = useMeasures(scope); const [settings, setSettings] = useState(false); const [exporting, setExporting] = useState(false); const { can } = useMeta();
  if (error) return <ReportsFrame><LoadError error={error} onRetry={() => void refetch()} /></ReportsFrame>;
  return (
    <ReportsFrame actions={<MoreActions items={[]}>{can('data.export&member.export') && <Button onClick={() => setExporting(true)}>Export results</Button>}{data?.can_set && <Button icon={<SettingOutlined />} onClick={() => setSettings(true)}>Settings</Button>}</MoreActions>}>
      <ScopeBar scope={scope} set={set} />
      <LeftOut />
      <Sheet><DataTable<Row> rowKey="key" loading={isLoading} dataSource={data?.measures ?? []} opens={{ to: (m) => `/reports/quality/${m.key}${search}` }} pagination={false} scroll={{ x: 'max-content' }} cards={['Rate', 'Gaps']} locale={{ emptyText: 'No quality measures' }} columns={[
        { title: 'Measure', render: (_, m) => <><strong>{m.name}</strong>{(m.id || !m.higher) && <small className="l-quiet l-block l-tiny">{[m.id && `${m.id}${m.version}`, !m.higher && 'Lower is better'].filter(Boolean).join(' · ')}</small>}</> },
        { title: 'Rate', align: 'right', render: (_, m) => { const ok = onTarget(m, m.rate, m.target); return <span className={ok === false ? 'qm-rate qm-low' : 'qm-rate'}>{pct(m.rate)}</span>; } },
        ...(data?.measures.some((m) => m.target !== null) ? [{ title: 'Target', align: 'right' as const, render: (_: unknown, m: Row) => (m.target === null ? '' : `${m.higher ? '' : 'up to '}${m.target}%`) }] : []), ...(data?.measures.some((m) => m.last_year !== null) ? [{ title: 'Last year', align: 'right' as const, render: (_: unknown, m: Row) => pct(m.last_year) }] : []),
        { title: 'Eligible', align: 'right', render: (_, m) => `${m.eligible} ${m.eligible === 1 ? m.unit.slice(0, -1) : m.unit}` }, { title: 'Gaps', align: 'right', render: (_, m) => (m.gap ? <Tag color="gold">{phone ? count(m.gap, 'gap') : m.gap}</Tag> : phone ? 'No gaps' : 'None') }, ...(data?.measures.some((m) => m.exception + m.excluded > 0) ? [{ title: 'Not counted', align: 'right' as const, render: (_: unknown, m: Row) => m.exception + m.excluded || '—' }] : []),
      ]} />
      <p className="l-quiet l-small l-mt12">Calculated by SupportSync from the chart. Not certified for submission to CMS.</p></Sheet>
      {exporting && <ExportResults scope={scope} onClose={() => setExporting(false)} />}
      {settings && data && <SettingsDialog all={data.all} onClose={() => setSettings(false)} />}
    </ReportsFrame>
  );
}
/** The results as a file for the program that asked for them. */
function ExportResults({ scope, onClose }: { scope: Scope; onClose: () => void }) {
  const [format, setFormat] = useState<'fhir' | 'csv'>('fhir'); const [busy, setBusy] = useState(false); const { message } = App.useApp();
  const save = async () => {
    setBusy(true);
    try {
      const f = await act<{ file_name: string; content: string; left_out: string[] }>('export_quality_results', { ...scope, format }); saveBytes(new TextEncoder().encode(f.content).buffer as ArrayBuffer, format === 'fhir' ? 'application/fhir+json' : 'text/csv', f.file_name);
      if (f.left_out.length) void message.info(`Not in the file, because they are your agency’s own measures: ${f.left_out.join(', ')}.`, 8); onClose();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Not exported.'); setBusy(false); }
  };
  return (
    <Modal open title={`Export results for ${scope.year}`} okText="Download" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={480} destroyOnHidden>
      <Radio.Group className="qm-formats l-grid l-g12" value={format} onChange={(e) => setFormat(e.target.value as 'fhir' | 'csv')} aria-label="Format">
        <Radio value="fhir"><strong>FHIR (JSON)</strong><small>A summary MeasureReport for each federal measure</small></Radio>
        <Radio value="csv"><strong>CSV</strong><small>One row for each rate, also your agency’s own measures</small></Radio>
      </Radio.Group>
      <p className="l-quiet l-small l-mt12">Uses the filters of this page. Contains counts only, no members. Not certified for submission to CMS.</p>
    </Modal>
  );
}
function SettingsDialog({ all, onClose }: { all: Array<{ key: string; name: string; id: string | null; on: boolean; target: number | null }>; onClose: () => void }) {
  const [rows, setRows] = useState(all); const [busy, setBusy] = useState(false); const client = useQueryClient(); const { message } = App.useApp();
  const change = (key: string, v: Partial<(typeof all)[number]>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...v } : r)));
  const save = async () => { setBusy(true); try { await act('save_quality_settings', { measures: rows.map(({ key, on, target }) => ({ key, on, target })) }); void client.invalidateQueries({ queryKey: ['quality'] }); onClose(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Not saved.'); setBusy(false); } };
  return (
    <Modal open title="Quality settings" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={560} destroyOnHidden>
      <div className="qm-settings"><strong>Measure</strong><strong>Target</strong>{rows.map((r) => [<Checkbox key={`${r.key}a`} checked={r.on} onChange={(e) => change(r.key, { on: e.target.checked })}>{r.name}</Checkbox>, <InputNumber key={`${r.key}b`} aria-label={`Target for ${r.name}`} min={0} max={100} suffix="%" value={r.target} disabled={!r.on} onChange={(v) => change(r.key, { target: v })} />])}</div>
    </Modal>
  );
}
