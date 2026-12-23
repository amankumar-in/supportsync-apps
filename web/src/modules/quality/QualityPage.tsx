// Reports › Quality measures. Precedent: athenaOne Quality Management and Azara DRVS measure lists: rate against target, last year, gaps.
import { SettingOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, InputNumber, Modal, Tag, Typography } from 'antd';
import { useState } from 'react';
import { LeftOut } from '../../platform/LeftOut';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import '../../styles/quality.css';
import { onTarget, useMeasures, type Facts, type Rate } from './data';
import { ScopeBar, useScope } from './Filters';

type Row = Facts & Rate & { last_year: number | null };
const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
export function QualityPage() {
  const [scope, set, search] = useScope(); const { data, isLoading, error, refetch } = useMeasures(scope); const [settings, setSettings] = useState(false);
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Quality measures</Typography.Title>{data?.can_set && <Button icon={<SettingOutlined />} onClick={() => setSettings(true)}>Settings</Button>}</header>
      <ScopeBar scope={scope} set={set} />
      <LeftOut />
      <DataTable<Row> rowKey="key" loading={isLoading} dataSource={data?.measures ?? []} opens={{ to: (m) => `/reports/quality/${m.key}${search}` }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No quality measures' }} columns={[
        { title: 'Measure', render: (_, m) => <><strong>{m.name}</strong>{m.id && <small className="qm-id">{m.id}{m.version}</small>}</> },
        { title: 'Rate', align: 'right', render: (_, m) => { const ok = onTarget(m, m.rate, m.target); return <span className={ok === false ? 'qm-rate qm-low' : 'qm-rate'}>{pct(m.rate)}</span>; } },
        { title: 'Target', align: 'right', render: (_, m) => (m.target === null ? '' : `${m.higher ? '' : 'up to '}${m.target}%`) }, { title: 'Last year', align: 'right', render: (_, m) => pct(m.last_year) },
        { title: 'Eligible', align: 'right', render: (_, m) => `${m.eligible} ${m.eligible === 1 ? m.unit.slice(0, -1) : m.unit}` }, { title: 'Gaps', align: 'right', render: (_, m) => (m.gap ? <Tag color="gold">{m.gap}</Tag> : 'None') }, { title: 'Not counted', align: 'right', render: (_, m) => m.exception + m.excluded || '' },
      ]} />
      <p className="qm-note">Calculated by SupportSync from the chart. Not certified for submission to CMS.</p>
      {settings && data && <SettingsDialog all={data.all} onClose={() => setSettings(false)} />}
    </div>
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
