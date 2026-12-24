// Receiving a file from a plan: upload (or collect by SFTP), check, look at the matches, apply, summary.
import { CloudDownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Collapse, Empty, Form, Result, Segmented, Select, Skeleton, Statistic, Steps, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { step, uploadFile, useExchangeRefresh, useFile, useRows } from './data';
import { bytes, errorText, NotConfirmed, plural, ProblemList, Sha, StatusTag } from './shared';
import type { DataRow, FileView, Options } from './types';
import { DataTable } from '../../platform/DataTable';
import { AskAdmin } from '../../platform/denied';

type Go = (params: Record<string, string | null>) => void;
const MATCH: Record<string, { label: string; color: string }> = {
  matched: { label: 'Existing member', color: 'green' }, new: { label: 'New member', color: 'blue' }, review: { label: 'Needs review', color: 'gold' },
  invalid: { label: 'Invalid', color: 'red' }, skipped: { label: 'Skipped', color: 'default' },
};
const CHANGE: Record<string, { label: string; color: string }> = { new: { label: 'New', color: 'blue' }, changed: { label: 'Changed', color: 'gold' }, same: { label: 'Unchanged', color: 'default' } };
const ACTION: Record<string, string> = { created: 'Member added', updated: 'Records updated', unchanged: 'No change', failed: 'Failed', skipped: 'Skipped' };

function RowDetail({ row }: { row: DataRow }) {
  const received = Object.entries(row.raw).filter(([, v]) => v !== '');
  return (
    <div className="exch-stack">
      {row.match_reason && <Typography.Text type="secondary">{row.match_reason}</Typography.Text>}
      {row.problems.length > 0 && <ProblemList problems={row.problems} showFix={false} />}
      {row.change_cells.length > 0 && (
        <div>
          <Typography.Text strong>Changes since last file</Typography.Text>
          <ul className="exch-problems">{row.change_cells.map((c) => <li key={c.column} className="exch-problem"><span className="exch-problem-text"><strong>{c.label}: </strong><span className="exch-diff-from">{c.from || 'Blank'}</span> → {c.to || 'Blank'}</span></li>)}</ul>
        </div>
      )}
      {row.result && (
        <div>
          <Typography.Text strong>Result: {ACTION[row.result.action] ?? row.result.action}</Typography.Text>
          {row.result.error && <Alert type="error" showIcon title={row.result.error} />}
          <div className="exch-row-tight">
            {row.result.memberId && <Link to={`/o/member/${row.result.memberId}`}>Open member</Link>}
            {row.result.referralId && <Link to={`/o/referral/${row.result.referralId}`}>Open referral</Link>}
            {row.result.taskIds?.map((id) => <Link key={id} to={`/o/task/${id}`}>Open task</Link>)}
          </div>
          {row.result.differences && row.result.differences.length > 0 && (
            <Alert type="info" showIcon className="ss-gap-top" title="Plan data differs from the member record. The record was not changed." description={<ul className="exch-problems">{row.result.differences.map((d) => <li key={d.field}><strong>{d.label}:</strong> Record “{d.ours}” · Plan “{d.plan}”</li>)}</ul>} />
          )}
          {row.result.notes?.map((n) => <Typography.Paragraph key={n} type="secondary" className="ss-tight">{n}</Typography.Paragraph>)}
        </div>
      )}
      <Collapse size="small" items={[{ key: 'raw', label: `As received (${plural(received.length, 'value')})`, children: <dl className="exch-values">{received.map(([k, v]) => <div className="exch-value" key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> }]} />
    </div>
  );
}

/** The rows name everybody in the file, whatever their program, so only people who work on plan files read them. */
export function RowsTable(props: { fileId: string; inbound: boolean }) {
  const { can } = useMeta();
  return can('exchange_file.edit') || can('exchange_file.create') ? <Rows {...props} /> : <Alert type="info" showIcon title="Rows are not shown" description="They are open to people who work on plan files." />;
}
function Rows({ fileId, inbound }: { fileId: string; inbound: boolean }) {
  const [show, setShow] = useState('all');
  const [page, setPage] = useState(1);
  const rows = useRows(fileId, show, page);
  const filters = inbound
    ? [{ value: 'all', label: 'All rows' }, { value: 'errors', label: 'Problems' }, { value: 'new', label: 'New members' }, { value: 'matched', label: 'Existing members' }, { value: 'review', label: 'Needs review' }, { value: 'changed', label: 'New or changed' }, { value: 'failed', label: 'Failed' }]
    : [{ value: 'all', label: 'All rows' }, { value: 'errors', label: 'Problems' }, { value: 'warnings', label: 'Warnings' }, { value: 'by_hand', label: 'Edited' }, { value: 'left_out', label: 'Excluded' }];
  return (
    <div>
      <div className="exch-scroll ss-tight"><Segmented value={show} onChange={(v) => { setShow(String(v)); setPage(1); }} options={filters} /></div>
      {rows.error && <Alert type="error" showIcon title="Could not load rows" description={errorText(rows.error)} />}
      <DataTable<DataRow> opens={null}
        rowKey="id" size="small" loading={rows.isFetching} dataSource={rows.data?.rows ?? []} scroll={{ x: 640 }}
        pagination={{ current: page, pageSize: 25, total: rows.data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => plural(t, 'row') }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No rows" /> }}
        expandable={{ expandedRowRender: (row) => <RowDetail row={row} /> }}
        columns={[
          { title: 'Row', dataIndex: 'row_index', width: 64, render: (v: number) => v + 1 },
          { title: 'Member', dataIndex: 'member_label', render: (v: string | null, r) => (r.member_id ? <Link to={`/o/member/${r.member_id}`}>{v}</Link> : v) },
          ...(inbound ? [
            { title: 'Match', dataIndex: 'match_status', render: (v: string | null) => (v ? <Tag variant="filled" color={MATCH[v]?.color}>{MATCH[v]?.label ?? v}</Tag> : null) },
            { title: 'Change', dataIndex: 'change', render: (v: string | null) => (v ? <Tag variant="outlined" color={CHANGE[v]?.color}>{CHANGE[v]?.label ?? v}</Tag> : <span className="ss-empty">None</span>) },
          ] : [{ title: 'File status', dataIndex: 'excluded', render: (v: boolean, r: DataRow) => (v ? <Tag>Excluded: {r.excluded_reason}</Tag> : <Tag color="green" variant="filled">Included</Tag>) }]),
          { title: 'Problems', dataIndex: 'problems', width: 150, render: (v: DataRow['problems']) => { const e = v.filter((p) => p.level === 'error').length; const w = v.length - e; return e || w ? <>{e > 0 && <Tag color="red" variant="filled">{plural(e, 'problem')}</Tag>}{w > 0 && <Tag color="orange" variant="filled">{plural(w, 'warning')}</Tag>}</> : <span className="ss-empty">None</span>; } },
          ...(inbound ? [{ title: 'Applied', dataIndex: 'applied_at', width: 150, render: (v: string | null, r: DataRow) => (v ? ACTION[r.result?.action ?? ''] ?? 'Applied' : r.result?.action === 'failed' ? <Typography.Text type="danger">Failed</Typography.Text> : <span className="ss-empty">Not applied</span>) }] : []),
        ]}
      />
    </div>
  );
}

function UploadStep({ options, go, initialKind, initialPayer }: { options: Options; go: Go; initialKind: string | null; initialPayer: string | null }) {
  const { message } = App.useApp();
  const refresh = useExchangeRefresh();
  const inboundFiles = options.files.filter((f) => f.direction === 'inbound');
  const [kind, setKind] = useState(initialKind && inboundFiles.some((f) => f.id === initialKind) ? initialKind : 'MIF');
  const [payer, setPayer] = useState<string | undefined>(initialPayer ?? options.profiles.find((p) => p.payer_id)?.payer_id ?? undefined);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<'auto' | 'full' | 'additions'>('auto');
  const [error, setError] = useState<string | null>(null);
  const profile = options.profiles.find((p) => p.payer_id === payer);
  const connection = options.connections.find((c) => c.payer_id === payer && c.status !== 'inactive');

  const send = async (file: File) => {
    if (!payer) { setError('Health plan is required.'); return; }
    setBusy(true); setError(null);
    try {
      const view = await uploadFile<FileView>('/api/exchange/inbound', file, { kind, payerId: payer, ...(kind === 'MIF' ? { scope } : {}) });
      if (view.duplicate) message.info(`Duplicate of ${view.file.number}. Nothing new was created.`);
      refresh();
      go({ file: view.file.id });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const collect = async () => {
    if (!connection) return;
    setBusy(true); setError(null);
    try {
      const result = await api<{ found: number; files: Array<{ id: string; number: string; fileName: string }> }>(`/api/exchange/connections/${connection.id}/pull`, { json: { kind } });
      refresh();
      if (!result.found) message.info('No new files');
      else if (result.files.length === 1) go({ file: result.files[0]!.id });
      else { message.success(`${plural(result.found, 'file')} collected · See File log`); go({ tab: 'log', file: null }); }
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  if (!options.can.receive) return <Alert type="info" showIcon title="Read-only access" description={<>Your role does not receive plan data files. <AskAdmin /></>} />;
  return (
    <div className="exch-panel">
      <Typography.Title level={5} className="exch-panel-title">Receive file</Typography.Title>
      <Form layout="vertical">
        <div className="exch-row ss-gap-bottom">
          <Form.Item label="File type"><Select value={kind} onChange={setKind} options={inboundFiles.map((f) => ({ value: f.id, label: f.name }))} /></Form.Item>
          <Form.Item label="Health plan"><Select value={payer} onChange={setPayer} placeholder="Select health plan" showSearch={{ optionFilterProp: 'label' }} options={options.payers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          {kind === 'MIF' && (
            <Form.Item label="File scope" extra="Only a full list can show that a member is no longer assigned.">
              <Select value={scope} onChange={setScope} options={[{ value: 'auto', label: 'Detect from file name and date' }, { value: 'full', label: 'Full list (monthly)' }, { value: 'additions', label: 'Additions only (weekly)' }]} />
            </Form.Item>
          )}
        </div>
      </Form>
      {payer && !profile && <Alert type="warning" showIcon className="ss-gap-bottom" title="No file setup for this plan" description="Starts as a copy of the statewide layout." action={<Button onClick={() => go({ tab: 'setup', file: null, newFor: payer })}>Create setup</Button>} />}
      {profile?.status === 'not_confirmed' && <NotConfirmed text={options.notConfirmedWarning} profileId={profile.id} />}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title="File not received" description={error} />}
      <Upload.Dragger className="exch-upload" accept=".csv,.xlsx,.txt" multiple={false} showUploadList={false} disabled={busy || !payer || !profile} beforeUpload={(file) => { void send(file); return false; }}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p className="ant-upload-text">{busy ? 'Reading file…' : 'Drop a file here, or select a file'}</p>
        <p className="ant-upload-hint">CSV or Excel (.xlsx). Nothing changes until you apply the file.</p>
      </Upload.Dragger>
      <div className="exch-actions">
        {connection
          ? <Button icon={<CloudDownloadOutlined />} loading={busy} disabled={!connection.secretIsSet} onClick={() => void collect()}>Collect from SFTP</Button>
          : <Typography.Text type="secondary">No SFTP connection. {options.can.connections && <Link to="/exchange?tab=connections">Add connection</Link>}</Typography.Text>}
        {connection && !connection.secretIsSet && <Typography.Text type="warning">Connection credential is not set on the server.</Typography.Text>}
      </div>
    </div>
  );
}

export function ReceiveTab({ options, fileId, go, initialKind, initialPayer }: { options: Options; fileId: string | null; go: Go; initialKind: string | null; initialPayer: string | null }) {
  const { message } = App.useApp();
  const refresh = useExchangeRefresh();
  const file = useFile(fileId);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!fileId) {
    return (
      <div>
        <Steps className="exch-steps" size="small" current={0} responsive items={[{ title: 'Upload' }, { title: 'Check' }, { title: 'Apply' }, { title: 'Summary' }]} />
        <UploadStep options={options} go={go} initialKind={initialKind} initialPayer={initialPayer} />
      </div>
    );
  }
  if (file.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (file.error || !file.data) return <Alert type="error" showIcon title="Could not open this file" description={errorText(file.error)} action={<Button onClick={() => go({ file: null })}>Start over</Button>} />;
  const view = file.data;
  const f = view.file;
  if (f.direction !== 'inbound' || f.kind === 'CUSTOM') return <Alert type="info" showIcon title={`${f.number} is not an inbound file`} action={<Button onClick={() => go({ tab: f.kind === 'CUSTOM' ? 'log' : 'send', file: f.id })}>Open file</Button>} />;
  const s = view.summary;
  const applied = f.status === 'applied';
  const blocked = f.status === 'blocked';
  const ready = (s.matched ?? 0) + (s.new ?? 0);

  const apply = async () => {
    setBusy(true); setError(null);
    try {
      const result = await step(f.id, 'apply', { acknowledgeNotConfirmed: understood });
      message.success(result.nothingToDo ? 'Already applied. Nothing changed.' : `${plural(result.appliedNow ?? 0, 'row')} applied`);
      refresh(true);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <div className="exch-stack">
      <Steps size="small" current={applied ? 3 : blocked ? 1 : 2} status={blocked ? 'error' : undefined} responsive items={[{ title: 'Upload' }, { title: 'Check' }, { title: 'Apply' }, { title: 'Summary' }]} />
      <div className="exch-panel">
        <div className="exch-card-head">
          <Typography.Title level={5}>{f.number} · {view.kindName}</Typography.Title>
          <div className="exch-row-tight"><StatusTag status={f.status} /><Button onClick={() => go({ file: null })}>Receive another file</Button></div>
        </div>
        <Typography.Paragraph type="secondary" className="ss-tight">
          {f.file_name} · {bytes(f.size_bytes)} · {f.payer_name} · Received {formatDateTime(f.created_at)}{f.received_by_name ? ` · ${f.received_by_name}` : ''} · SHA-256 <Sha value={f.sha256} />
        </Typography.Paragraph>
        {view.warning && <NotConfirmed text={view.warning} profileId={f.profile_id} />}
        {f.kind === 'MIF' && f.direction === 'inbound' && <ScopeLine file={f} canChange={options.can.work} />}
        {(f.header_problems ?? []).length > 0 && (
          <Alert
            type={blocked ? 'error' : 'warning'} showIcon className="ss-gap-bottom" title={blocked ? 'File could not be read as the selected file type' : 'Columns differ from the plan setup'}
            description={<ul className="exch-problems">{f.header_problems!.slice(0, 12).map((p) => <li key={p.message}>{p.message}</li>)}{f.header_problems!.length > 12 && <li>+{f.header_problems!.length - 12} more</li>}</ul>}
          />
        )}
        <div className="exch-tiles">
          <div className="exch-tile"><Statistic title="Rows" value={f.row_count ?? 0} /><span className="exch-tile-hint">{plural(s.valid ?? 0, 'row')} valid</span></div>
          <div className="exch-tile"><Statistic title="Problems" value={f.error_count ?? 0} className={f.error_count ? 'exch-tile-bad' : undefined} /><span className="exch-tile-hint">{plural(f.warning_count ?? 0, 'warning')}</span></div>
          <div className="exch-tile"><Statistic title="Existing members" value={s.matched ?? 0} /><span className="exch-tile-hint">matched on Medi-Cal ID</span></div>
          <div className="exch-tile"><Statistic title="New members" value={s.new ?? 0} /><span className="exch-tile-hint">no match on file</span></div>
          <div className="exch-tile"><Statistic title="Needs review" value={s.waitingForReview ?? s.review ?? 0} className={(s.waitingForReview ?? s.review) ? 'exch-tile-warn' : undefined} /><span className="exch-tile-hint">possible existing member</span></div>
          <div className="exch-tile"><Statistic title="Invalid" value={s.notUsable ?? s.invalid ?? 0} className={(s.notUsable ?? s.invalid) ? 'exch-tile-bad' : undefined} /><span className="exch-tile-hint">unreadable ID, name, or date of birth</span></div>
        </div>
        {f.changes && (
          <Alert
            type="info" showIcon className="ss-gap-top" title={`Changes since ${f.changes.comparedWith.number}`}
            description={<>{plural(f.changes.new, 'new row')} · {plural(f.changes.changed, 'changed row')} · {f.changes.same} unchanged · {plural(f.changes.dropped.length, 'member')} no longer listed{f.changes.dropped.length > 0 && <>: {f.changes.dropped.slice(0, 8).map((d) => d.name).join('; ')}{f.changes.dropped.length > 8 ? '; +more' : ''}. Applying the file creates one follow-up task for them.</>}</>}
          />
        )}
      </div>

      {applied && (
        <Result
          status="success" title="File applied" subTitle={`Applied ${f.applied_at ? formatDateTime(f.applied_at) : ''}${f.applied_by_name ? ` · ${f.applied_by_name}` : ''}`}
          extra={[(s.waitingForReview ?? 0) > 0 && <Button key="review" type="primary" onClick={() => go({ tab: 'review', file: null })}>Review {plural(s.waitingForReview ?? 0, 'possible match', 'possible matches')}</Button>, <Button key="tasks"><Link to="/o/task">View tasks</Link></Button>].filter(Boolean)}
        >
          <div className="exch-tiles">
            {[['Members added', s.membersCreated], ['Members updated', s.membersUpdated], ['Coverage records added', s.coveragesCreated], ['Referrals added', s.referralsCreated], ['Authorizations added', s.authorizationsCreated], ['Authorizations updated', s.authorizationsUpdated], ['Tasks created', s.tasksCreated], ['Rows differing from record', s.rowsWithDifferences], ['Failed', s.failed]].map(([title, value]) => (
              <div className="exch-tile" key={String(title)}><Statistic title={title} value={Number(value ?? 0)} /></div>
            ))}
          </div>
        </Result>
      )}

      {!applied && !blocked && (
        <div className="exch-panel">
          <Typography.Title level={5} className="exch-panel-title">Apply file</Typography.Title>
          <Typography.Paragraph type="secondary">
            Applying adds new members, fills blank fields on existing members, lists authorizations for a person to confirm, adds referrals, and creates an acknowledgment task. Existing staff entries are never overwritten.
          </Typography.Paragraph>
          {error && <Alert type="error" showIcon className="ss-gap-bottom" title="File not applied" description={error} />}
          {f.practice && <Checkbox checked={understood} onChange={(e) => setUnderstood(e.target.checked)}>I confirm this file reads correctly. The plan has not confirmed its layout.</Checkbox>}
          <div className="exch-actions">
            <Button type="primary" loading={busy} disabled={!options.can.work || !ready || (Boolean(f.practice) && !understood)} onClick={() => void apply()}>Apply {plural(ready, 'row')}</Button>
            {!ready && <Typography.Text type="secondary">No rows ready</Typography.Text>}
            {!options.can.work && <Typography.Text type="secondary">You don’t have permission to apply files.</Typography.Text>}
          </div>
        </div>
      )}

      <div className="exch-panel">
        <Typography.Title level={5} className="exch-panel-title">Rows</Typography.Title>
        <RowsTable fileId={f.id} inbound />
      </div>
    </div>
  );
}

/** What a member file covers (everyone the plan assigns, or only additions), why the app thinks so, and a way to correct it. */
function ScopeLine({ file, canChange }: { file: FileView['file']; canChange: boolean }) {
  const { message, modal } = App.useApp();
  const refresh = useExchangeRefresh();
  const scope = (file as { scope?: string | null }).scope === 'additions' ? 'additions' : 'full';
  const why = (file.counts as { scopeReason?: string } | null)?.scopeReason;
  const change = () => {
    const next = scope === 'full' ? 'additions' : 'full';
    modal.confirm({
      title: next === 'additions' ? 'Set scope to additions only?' : 'Set scope to full list?',
      content: next === 'additions' ? 'No member is treated as having left. The return file keeps every member from the last full list.' : 'Members on the last full list who are not in this file are listed as no longer assigned, and a task is created to review them.',
      okText: 'Change scope',
      onOk: async () => {
        try { await api(`/api/exchange/files/${file.id}/scope`, { json: { scope: next } }); refresh(); void message.success('Saved'); }
        catch (e) { void message.error(errorText(e)); }
      },
    });
  };
  return (
    <Typography.Paragraph className="exch-scope">
      <Typography.Text strong>{scope === 'full' ? 'Full list' : 'Additions only'}</Typography.Text>
      {why ? <Typography.Text type="secondary"> · {why}</Typography.Text> : null}
      {canChange && <Button type="link" size="small" onClick={change}>Change scope</Button>}
    </Typography.Paragraph>
  );
}
