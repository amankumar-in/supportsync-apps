// One import from its file to its result: match columns, review rows, import, and undo. Precedents: Flatfile and Airtable for
// the matching and the review sheet, Salesforce Data Import Wizard for the steps, HubSpot for the result and the history.
import { useMeta } from '../../lib/meta';
import { PauseOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Grid, Progress, Space, Steps, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { download } from '../../lib/api';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { ColumnsStep } from './ColumnsStep';
import { errorText, STATUS, sum, useStep, type RowState, type View } from './data';
import { RowsTable } from './RowsTable';
import '../../styles/imports.css';
import { FieldValue } from '../../platform/FieldValue';
import type { RecordRow } from '../../lib/types';
import { Facts, Head, Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';

const STEPS = ['Match columns', 'Review', 'Import'];
const WORKING = ['checking', 'running', 'undoing'];
export function ImportPage() {
  const { id = '' } = useParams(); const wide = Boolean(Grid.useBreakpoint().md);
  const { data: v, error, refetch } = useQuery({ queryKey: ['import', id], queryFn: () => act<View>('get_import', { import_id: id }), refetchInterval: (q) => (WORKING.includes(q.state.data?.batch.status ?? '') ? 1500 : false) });
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />; if (!v) return <div className="ss-page" aria-busy="true" />;
  const b = v.batch; const at = b.status === 'matching' ? 0 : b.status === 'checking' || b.status === 'ready' ? 1 : 2;
  return (
    <Page cards parts>
      <Head back={{ to: '/imports', label: 'Imports' }} title={b.source === 'list' ? `Update ${v.type.plural.toLowerCase()}` : `Import ${v.type.plural.toLowerCase()}`} status={<Tag tone={toneOf(STATUS[b.status][1])}>{STATUS[b.status][0]}</Tag>} about={`${b.source === 'list' ? `${formatNumber(b.row_count)} records` : `${b.file_name} · ${formatNumber(b.row_count)} rows`} · ${b.created_by_name}, ${formatDateTime(b.created_at)}`} />
      <section className="pg-sheet">
      {b.source !== 'list' && !['cancelled', 'failed'].includes(b.status) && (wide ? <Steps size="small" className="im-steps" current={at} items={STEPS.map((title) => ({ title }))} /> : <Typography.Paragraph type="secondary">Step {at + 1} of 3 · {STEPS[at]}</Typography.Paragraph>)}
      {b.problem && <Alert type="error" showIcon className="ss-gap-bottom" title={b.problem} />}
      {v.before && <Alert type="warning" showIcon className="ss-gap-bottom" title={`This file was already imported on ${formatDate(v.before.on)}, as import ${v.before.number}.`} />}
      {v.set.length > 0 && <div className="im-new"><Facts items={v.set.map((s) => { const f = v.type.fields.find((x) => x.key === s.key); return [`${f?.label ?? s.key}, new value`, s.value === null ? 'Empty' : f ? <FieldValue key={s.key} field={f} record={{ id: '', [s.key]: s.value, _labels: s.name ? { [s.key]: s.name } : {} } as unknown as RecordRow} /> : String(s.value)]; })} /></div>}
      {b.status === 'matching' ? <ColumnsStep view={v} /> : at === 1 ? <Review view={v} /> : <Outcome view={v} />}
      </section>
    </Page>
  );
}
function Review({ view }: { view: View }) {
  const { batch: b } = view; const { step, busy, problem } = useStep(b.id); const ready = sum(b, 'create', 'update'); const [tab, setTab] = useState<string | null>(null);
  if (b.status === 'checking') return <Working percent={Math.round((100 * (b.row_count - sum(b, 'new'))) / b.row_count)} label={b.source === 'list' ? 'Checking records' : 'Checking rows'} />;
  const tabs: Array<[string, string, RowState[]]> = [['ready', 'Ready', ['create', 'update']], ['duplicate', 'Possible duplicates', ['duplicate']], ['error', 'Errors', ['error']], ['skip', 'Skipped', ['skip', 'same']]]; const current = tab ?? (sum(b, 'error') ? 'error' : sum(b, 'duplicate') ? 'duplicate' : 'ready'); const states = tabs.find((t) => t[0] === current)![2];
  const all = (decision: string) => void step('decide_import_rows', { rows: null, decision });
  return (
    <>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <RowTabs activeKey={current} onChange={setTab} items={tabs.filter(([k, , s]) => k === 'ready' || k === current || sum(b, ...s)).map(([key, label, s]) => ({ key, label: `${label} (${sum(b, ...s).toLocaleString('en-US')})` }))}
        extra={current === 'duplicate' && sum(b, 'duplicate') > 0 ? <Space><Button size="small" onClick={() => all('skip')}>Skip all</Button><Button size="small" onClick={() => all('create')}>Add all as new</Button></Space> : current === 'error' && sum(b, 'error') > 0 ? <Problems id={b.id} label="Download errors" /> : null} />
      <RowsTable key={current} view={view} states={states} editable />
      <footer className="im-actions">{b.source === 'list' ? <Button onClick={() => void step('control_import', { step: 'cancel' })}>Cancel update</Button> : <Button onClick={() => void step('set_import_columns', {})}>Back</Button>}<span className="im-missing">{sum(b, 'error', 'duplicate') ? `${sum(b, 'error', 'duplicate').toLocaleString('en-US')} ${sum(b, 'error', 'duplicate') === 1 ? 'row' : 'rows'} will not be ${b.source === 'list' ? 'updated' : 'imported'}` : ''}</span>
        <Button type="primary" disabled={!ready} loading={busy === 'run_import'} onClick={() => void step('run_import')}>{sum(b, 'update') && !sum(b, 'create') ? 'Update' : 'Import'} {formatNumber(ready)} {ready === 1 ? view.type.label.toLowerCase() : view.type.plural.toLowerCase()}</Button></footer>
    </>
  );
}
function Outcome({ view }: { view: View }) {
  const { batch: b } = view; const { step, busy, problem } = useStep(b.id); const { modal } = App.useApp(); const { can } = useMeta(); const [tab, setTab] = useState<string | null>(null);
  const working = ['running', 'undoing', 'paused'].includes(b.status); const left = b.status === 'undoing' ? sum(b, 'created', 'updated') : sum(b, 'create', 'update', 'working'); const all = b.status === 'undoing' ? left + sum(b, 'undone', 'kept') : left + sum(b, 'created', 'updated', 'failed', 'unchanged', 'skipped');
  const tabs: Array<[string, string, RowState[]]> = [['created', 'Added', ['created']], ['updated', 'Updated', ['updated']], ['undone', 'Undone', ['undone']], ['kept', 'Kept', ['kept']], ['failed', b.source === 'list' ? 'Not updated' : 'Not imported', ['failed', 'error', 'duplicate']], ['skipped', 'Skipped', ['skipped', 'skip', 'same', 'unchanged']]]; const shown = tabs.filter(([, , s]) => sum(b, ...s)); const current = shown.find((t) => t[0] === tab) ?? shown[0];
  const canUndo = ['done', 'cancelled'].includes(b.status) && b.undo_until && !b.rows_removed_at && b.object !== 'staff' && sum(b, 'created', 'updated') > 0 && (sum(b, 'created') === 0 || can(`${b.object}.delete`));
  const undo = () => modal.confirm({ title: b.source === 'list' ? 'Undo this update?' : 'Undo this import?', content: `${b.source === 'list' ? '' : `${sum(b, 'created')} added records are deleted and `}${sum(b, 'updated')} updated records get their earlier values back. Records changed or used since are kept.`, okText: b.source === 'list' ? 'Undo update' : 'Undo import', okButtonProps: { danger: true }, cancelText: 'Keep', onOk: () => step('undo_import') });
  return (
    <>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      {working && <Working percent={all ? Math.round((100 * (all - left)) / all) : 0} label={b.status === 'undoing' ? 'Undoing' : b.status === 'paused' ? 'Paused' : b.source === 'list' ? 'Updating' : 'Importing'} actions={b.status === 'undoing' ? null : <><Button icon={<PauseOutlined />} loading={busy === 'control_import'} onClick={() => void step('control_import', { step: b.status === 'paused' ? 'resume' : 'pause' })}>{b.status === 'paused' ? 'Resume' : 'Pause'}</Button><Button danger onClick={() => void step('control_import', { step: 'cancel' })}>Cancel</Button></>} />}
      {current && !b.rows_removed_at && <><RowTabs activeKey={current[0]} onChange={setTab} items={shown.map(([key, label, s]) => ({ key, label: `${label} (${sum(b, ...s).toLocaleString('en-US')})` }))} extra={<Space wrap>{sum(b, 'failed', 'error', 'duplicate', 'kept') > 0 && !working && <Problems id={b.id} label={b.source === 'list' ? 'Download records not updated' : 'Download rows not imported'} />}{canUndo && <Button size="small" icon={<Icon name="undo" />} onClick={undo}>{b.source === 'list' ? 'Undo update' : 'Undo import'}</Button>}</Space>} /><RowsTable key={current[0]} view={view} states={current[2]} editable={false} /></>}
      {canUndo && <Typography.Text type="secondary">Can be undone until {formatDate(b.undo_until)}</Typography.Text>}
      {b.undone_by_name && b.status === 'undone' && <Typography.Text type="secondary">Undone by {b.undone_by_name}, {formatDateTime(b.undone_at)}</Typography.Text>}
      {b.rows_removed_at && <Typography.Text type="secondary">Rows deleted {formatDate(b.rows_removed_at)}</Typography.Text>}
    </>
  );
}
/** The tabs, with what acts on all rows of a tab at their right, or under them on a phone. */
function RowTabs({ extra, ...tabs }: { activeKey: string; onChange: (k: string) => void; items: Array<{ key: string; label: string }>; extra: React.ReactNode }) { const wide = Boolean(Grid.useBreakpoint().md); return <><Tabs {...tabs} tabBarExtraContent={wide ? extra : null} />{!wide && extra && <div className="im-tab-actions">{extra}</div>}</>; }
function Problems({ id, label }: { id: string; label: string }) { const { message } = App.useApp(); return <Button size="small" icon={<Icon name="download" />} onClick={() => void download(`/api/imports/${id}/problems`).catch((e) => void message.error(errorText(e)))}>{label}</Button>; }
function Working({ percent, label, actions }: { percent: number; label: string; actions?: React.ReactNode }) { return <div className="im-working" role="status"><div className="im-working-bar"><Typography.Text>{label}</Typography.Text><Progress percent={percent} status={label === 'Paused' ? 'normal' : 'active'} /></div><Space>{actions}</Space></div>; }
