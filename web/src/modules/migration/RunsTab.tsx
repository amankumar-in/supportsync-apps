// Trial runs and imports with their counts, and the way back. Precedent: Salesforce Bulk Data Load Jobs.
import { recordPath } from '../../platform/FieldValue';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Progress, Segmented, Space, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { fetchBytes, saveBytes } from '../documents/api';
import { errorText } from '../imports/data';
import { Section, WaveSelect } from './bits';
import { MODE, RUN_STATUS, seen, sourceId, STATE, total, useMigration, type Detail, type ResultState, type Run, type View } from './data';
import { Reason } from './FilesTab';
import { Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';

export function RunsTab({ view, detail: d }: { view: View; detail: Detail }) {
  const p = view.project; const { step, busy, problem } = useMigration(p.id); const { modal } = App.useApp(); const [open, setOpen] = useState<string | null>(null); const [wave, setWave] = useState<string | null>(null); const [back, setBack] = useState<Run | null>(null); const lead = (view.lead || view.my_slots.includes('owner')) && !p.closed_at; const live = d.runs.find((r) => ['running', 'paused', 'undoing'].includes(r.status)); const run = d.runs.find((r) => r.id === open);
  const imported = d.runs.some((r) => r.mode !== 'dry' && r.status === 'done'); const tried = d.runs.some((r) => r.mode === 'dry' && r.status === 'done' && r.mapping_version === d.mapping?.version); const go = (mode: Run['mode']) => { if (mode === 'dry') void step('run_migration', { mode, wave_id: wave }); else modal.confirm({ title: mode === 'real' ? 'Import the export?' : 'Import the changes?', content: 'Records are added to this agency. The run can be rolled back.', okText: 'Import', onOk: () => step('run_migration', { mode, wave_id: wave }) }); };
  return (
    <>
      {problem && !back && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      {lead && !live && <div className="im-bar"><WaveSelect waves={d.waves} value={wave} onChange={setWave} /><span className="ss-toolbar-spacer" />{imported && <Button disabled={!tried} onClick={() => go('real')}>Import again</Button>}<Button type={tried ? 'default' : 'primary'} disabled={d.mapping?.state !== 'published'} loading={busy === 'run_migration'} onClick={() => go('dry')}>Trial run</Button><Button type={tried ? 'primary' : 'default'} disabled={!tried} onClick={() => go(imported ? 'delta' : 'real')}>{imported ? 'Import changes' : 'Import'}</Button></div>}
      {live && <div className="im-working"><div className="im-working-bar"><Typography.Text>{MODE[live.mode]} {live.number}: {RUN_STATUS[live.status]![0].toLowerCase()}</Typography.Text><Progress percent={live.cursor.total ? Math.round((100 * (live.cursor.done ?? 0)) / live.cursor.total) : 0} status="active" /></div>{lead && live.status !== 'undoing' && <Space>{live.mode !== 'dry' && <Button onClick={() => void step('control_migration_run', { run_id: live.id, step: live.status === 'paused' ? 'resume' : 'pause' })}>{live.status === 'paused' ? 'Resume' : 'Pause'}</Button>}<Button danger onClick={() => void step('control_migration_run', { run_id: live.id, step: 'cancel' })}>Cancel</Button></Space>}</div>}
      <DataTable<Run> cards={['Status', 'Added', 'To review', 'Left out', 'Started']} rowKey="id" size="middle" pagination={false} opens={{ run: (r) => setOpen(r.id) }} dataSource={d.runs} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No runs' }} columns={[
        { title: 'Run', render: (_, r) => <strong>{MODE[r.mode]} {r.number}</strong> }, { title: 'Status', render: (_, r) => <Tag tone={toneOf(RUN_STATUS[r.status]?.[1])}>{RUN_STATUS[r.status]?.[0]}</Tag> }, ...seen(d.runs.flatMap((r) => Object.values(r.counts))).map((s) => ({ title: STATE[s], key: s, align: 'right' as const, render: (_: unknown, r: Run) => formatNumber(total(r, s) || null) })), { title: 'Mapping', render: (_, r) => `Version ${r.mapping_version}` }, { title: 'Started by', dataIndex: 'started_by_name' }, { title: 'Started', render: (_, r) => formatDateTime(r.started_at) },
      ]} />
      {run && <RunDrawer id={p.id} run={run} targets={d.targets} canBack={lead && run.mode !== 'dry' && ['done', 'cancelled', 'failed'].includes(run.status)} onBack={() => { setOpen(null); setBack(run); }} onClose={() => setOpen(null)} />}
      {back && <Reason title={`Roll back run ${back.number}`} note={<RollbackNote id={p.id} run={back.id} />} okText="Roll back" danger busy={busy !== null} problem={problem} onClose={() => setBack(null)} onSave={async (reason) => { if (await step('roll_back_migration_run', { run_id: back.id, reason })) setBack(null); }} />}
    </>
  );
}
interface ResultRow { object: string; external_id: string | null; n: number; state: ResultState; detail: string | null; record_id: string | null; file: string }
function RunDrawer({ id, run: r, targets, canBack, onBack, onClose }: { id: string; run: Run; targets: Detail['targets']; canBack: boolean; onBack: () => void; onClose: () => void }) {
  const { message } = App.useApp(); const [state, setState] = useState<ResultState | 'all'>('all'); const [page, setPage] = useState(1); const label = (o: string) => targets.find((t) => t.value === o)?.label ?? o; const rows = useQuery({ queryKey: ['migration', id, 'results', r.id, state, page], queryFn: () => act<{ rows: ResultRow[]; total: number }>('list_migration_results', { migration_id: id, run_id: r.id, state: state === 'all' ? null : state, page }) });
  const get = async () => { try { const f = await fetchBytes(`/api/migrations/${id}/runs/${r.id}/rows`); saveBytes(f.data, f.type, f.name); } catch (e) { void message.error(errorText(e)); } }; const states = (Object.keys(STATE) as ResultState[]).filter((s) => total(r, s));
  return (
    <Drawer open title={`${MODE[r.mode]} ${r.number}`} size={960} onClose={onClose} destroyOnHidden extra={<Space><Button icon={<Icon name="download" />} onClick={() => void get()}>Download rows not imported</Button>{canBack && <Button danger onClick={onBack}>Roll back</Button>}</Space>}>
      {r.problem && <Alert type="error" showIcon className="ss-gap-bottom" title={r.problem} />}
      {r.rolled_back_at && <Alert type="info" showIcon className="ss-gap-bottom" title={`Rolled back by ${r.rolled_back_by_name}, ${formatDateTime(r.rolled_back_at)}`} description={<>{r.rollback_reason}{r.rollback_result && <div>{r.rollback_result.removed} removed, {r.rollback_result.restored} restored, {r.rollback_result.kept.length} kept</div>}</>} />}
      {Boolean(r.rollback_result?.kept.length) && <Section title="Kept after rollback"><DataTable rowKey="record_id" size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={{ to: (k) => (k.name === null ? null : recordPath(k.object, k.record_id)) }} dataSource={r.rollback_result!.kept} scroll={{ x: 'max-content' }} columns={[{ title: 'Record', render: (_, k) => (k.name === null ? 'No access' : <strong>{k.name || sourceId(k.record_id)}</strong>) }, { title: 'Record type', render: (_, k) => label(k.object) }, { title: 'Reason', dataIndex: 'why' }]} /></Section>}
      <Section title="Results"><DataTable rowKey="object" size="small" pagination={false} opens={null} dataSource={Object.entries(r.counts).map(([object, c]) => ({ object, c }))} scroll={{ x: 'max-content' }} columns={[{ title: 'Record type', render: (_, x) => <strong>{label(x.object)}</strong> }, ...states.map((s) => ({ title: STATE[s], key: s, align: 'right' as const, render: (_: unknown, x: { c: Partial<Record<ResultState, number>> }) => formatNumber(x.c[s] ?? null) })), ...(r.rollback_result ? [{ title: 'Added and still here', key: 'left', align: 'right' as const, render: (_: unknown, x: { object: string }) => formatNumber(r.rollback_result!.kept.filter((k) => k.object === x.object && k.added !== false).length) }] : [])]} /></Section>
      {r.missing.length > 0 && <Section title={`Not in this export (${r.missing.length})`}><DataTable rowKey={(m) => `${m.object}|${m.external_id}`} size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={null} dataSource={r.missing} scroll={{ x: 'max-content' }} columns={[{ title: 'ID in prior system', render: (_, m) => <strong>{sourceId(m.external_id)}</strong> }, { title: 'Record type', render: (_, m) => label(m.object) }]} /></Section>}
      <Section title="Rows" extra={states.length > 1 && <Segmented size="small" value={state} onChange={(v) => { setState(v as ResultState); setPage(1); }} options={[{ value: 'all', label: 'All' }, ...states.map((s) => ({ value: s, label: STATE[s] }))]} />}>
        <DataTable<ResultRow> rowKey={(x) => `${x.file}|${x.n}|${x.external_id}`} size="small" loading={rows.isLoading} opens={{ to: (x) => (x.record_id && r.status !== 'rolled_back' ? recordPath(x.object, x.record_id) : null) }} dataSource={rows.data?.rows ?? []} scroll={{ x: 'max-content' }} pagination={{ current: page, pageSize: 100, total: rows.data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: setPage }} columns={[{ title: 'ID in prior system', render: (_, x) => <><strong>{sourceId(x.external_id)}</strong><div className="im-sample">{x.file}{x.n ? `, row ${x.n + 1}` : ''}</div></> }, { title: 'Record type', render: (_, x) => label(x.object) }, { title: 'Result', render: (_, x) => STATE[x.state] }, { title: 'Reason', render: (_, x) => <div className="im-why">{x.detail}</div> }]} />
      </Section>
    </Drawer>
  );
}
/** Said before anybody rolls back: what goes, and what stays. */
function RollbackNote({ id, run }: { id: string; run: string }) {
  const q = useQuery({ queryKey: ['migration', id, 'rollback', run], queryFn: () => act<{ removes: number; restores: number; stays: Array<{ label: string; n: number }> }>('preview_migration_rollback', { migration_id: id, run_id: run }) }); const d = q.data; if (q.error) return <Alert type="error" showIcon className="ss-gap-bottom" title={errorText(q.error)} />; if (!d) return null;
  return <><p>{formatNumber(d.removes)} records are removed and {formatNumber(d.restores)} get their earlier values back. Records that were changed since then are kept.</p>{d.stays.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title="Kept after rollback" description={d.stays.map((s) => <div key={s.label}>{s.label}: {formatNumber(s.n)}</div>)} />}</>;
}
