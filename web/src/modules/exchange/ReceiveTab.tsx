// Receiving a file from a plan: upload (or collect by SFTP), check, look at the matches, apply, summary.
import { CloudDownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Collapse, Empty, Form, Result, Segmented, Select, Skeleton, Statistic, Steps, Table, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { step, uploadFile, useExchangeRefresh, useFile, useRows } from './data';
import { bytes, errorText, NotConfirmed, plural, ProblemList, Sha, StatusTag } from './shared';
import type { DataRow, FileView, Options } from './types';

type Go = (params: Record<string, string | null>) => void;
const MATCH: Record<string, { label: string; color: string }> = {
  matched: { label: 'Existing member', color: 'green' }, new: { label: 'New person', color: 'blue' }, review: { label: 'Needs a person to decide', color: 'gold' },
  invalid: { label: 'Cannot be used', color: 'red' }, skipped: { label: 'Set aside', color: 'default' },
};
const CHANGE: Record<string, { label: string; color: string }> = { new: { label: 'New in this file', color: 'blue' }, changed: { label: 'Changed', color: 'gold' }, same: { label: 'Same as last file', color: 'default' } };
const ACTION: Record<string, string> = { created: 'Member added', updated: 'Records updated', unchanged: 'Nothing to change', failed: 'Could not be applied', skipped: 'Set aside' };

function RowDetail({ row }: { row: DataRow }) {
  const received = Object.entries(row.raw).filter(([, v]) => v !== '');
  return (
    <div className="exch-stack">
      {row.match_reason && <Typography.Text type="secondary">{row.match_reason}</Typography.Text>}
      {row.problems.length > 0 && <ProblemList problems={row.problems} showFix={false} />}
      {row.change_cells.length > 0 && (
        <div>
          <Typography.Text strong>Changed since the last file</Typography.Text>
          <ul className="exch-problems">{row.change_cells.map((c) => <li key={c.column} className="exch-problem"><span className="exch-problem-text"><strong>{c.label}: </strong><span className="exch-diff-from">{c.from || 'blank'}</span> → {c.to || 'blank'}</span></li>)}</ul>
        </div>
      )}
      {row.result && (
        <div>
          <Typography.Text strong>What happened: {ACTION[row.result.action] ?? row.result.action}</Typography.Text>
          {row.result.error && <Alert type="error" showIcon title={row.result.error} />}
          <div className="exch-row-tight">
            {row.result.memberId && <Link to={`/o/member/${row.result.memberId}`}>Open the member</Link>}
            {row.result.referralId && <Link to={`/o/referral/${row.result.referralId}`}>Open the referral</Link>}
            {row.result.taskIds?.map((id) => <Link key={id} to={`/o/task/${id}`}>Open the task</Link>)}
          </div>
          {row.result.differences && row.result.differences.length > 0 && (
            <Alert type="info" showIcon className="ss-gap-top" title="The plan’s copy differs from the member’s record. The record was not changed." description={<ul className="exch-problems">{row.result.differences.map((d) => <li key={d.field}><strong>{d.label}:</strong> on record “{d.ours}”, plan sent “{d.plan}”</li>)}</ul>} />
          )}
          {row.result.notes?.map((n) => <Typography.Paragraph key={n} type="secondary" className="ss-tight">{n}</Typography.Paragraph>)}
        </div>
      )}
      <Collapse size="small" items={[{ key: 'raw', label: `As received (${plural(received.length, 'value')})`, children: <dl className="exch-values">{received.map(([k, v]) => <div className="exch-value" key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> }]} />
    </div>
  );
}

export function RowsTable({ fileId, inbound }: { fileId: string; inbound: boolean }) {
  const [show, setShow] = useState('all');
  const [page, setPage] = useState(1);
  const rows = useRows(fileId, show, page);
  const filters = inbound
    ? [{ value: 'all', label: 'All rows' }, { value: 'errors', label: 'With problems' }, { value: 'new', label: 'New people' }, { value: 'matched', label: 'Existing members' }, { value: 'review', label: 'Need a decision' }, { value: 'changed', label: 'New or changed since last file' }, { value: 'failed', label: 'Could not be applied' }]
    : [{ value: 'all', label: 'All rows' }, { value: 'errors', label: 'With problems' }, { value: 'warnings', label: 'With warnings' }, { value: 'by_hand', label: 'Changed by hand' }, { value: 'left_out', label: 'Left out' }];
  return (
    <div>
      <div className="exch-scroll ss-tight"><Segmented value={show} onChange={(v) => { setShow(String(v)); setPage(1); }} options={filters} /></div>
      {rows.error && <Alert type="error" showIcon title="Could not load the rows" description={errorText(rows.error)} />}
      <Table<DataRow>
        rowKey="id" size="small" loading={rows.isFetching} dataSource={rows.data?.rows ?? []} scroll={{ x: 640 }}
        pagination={{ current: page, pageSize: 25, total: rows.data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => plural(t, 'row') }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No rows like this." /> }}
        expandable={{ expandedRowRender: (row) => <RowDetail row={row} /> }}
        columns={[
          { title: 'Row', dataIndex: 'row_index', width: 64, render: (v: number) => v + 1 },
          { title: 'Person', dataIndex: 'member_label', render: (v: string | null, r) => (r.member_id ? <Link to={`/o/member/${r.member_id}`}>{v}</Link> : v) },
          ...(inbound ? [
            { title: 'Match', dataIndex: 'match_status', render: (v: string | null) => (v ? <Tag variant="filled" color={MATCH[v]?.color}>{MATCH[v]?.label ?? v}</Tag> : null) },
            { title: 'Since last file', dataIndex: 'change', render: (v: string | null) => (v ? <Tag variant="outlined" color={CHANGE[v]?.color}>{CHANGE[v]?.label ?? v}</Tag> : <span className="ss-empty">No earlier file</span>) },
          ] : [{ title: 'In the file', dataIndex: 'excluded', render: (v: boolean, r: DataRow) => (v ? <Tag>Left out: {r.excluded_reason}</Tag> : <Tag color="green" variant="filled">Included</Tag>) }]),
          { title: 'Problems', dataIndex: 'problems', width: 150, render: (v: DataRow['problems']) => { const e = v.filter((p) => p.level === 'error').length; const w = v.length - e; return e || w ? <>{e > 0 && <Tag color="red" variant="filled">{plural(e, 'problem')}</Tag>}{w > 0 && <Tag color="orange" variant="filled">{plural(w, 'warning')}</Tag>}</> : <span className="ss-empty">None</span>; } },
          ...(inbound ? [{ title: 'Applied', dataIndex: 'applied_at', width: 150, render: (v: string | null, r: DataRow) => (v ? ACTION[r.result?.action ?? ''] ?? 'Applied' : r.result?.action === 'failed' ? <Typography.Text type="danger">Could not be applied</Typography.Text> : <span className="ss-empty">Not yet</span>) }] : []),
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
  const chosen = inboundFiles.find((f) => f.id === kind)!;

  const send = async (file: File) => {
    if (!payer) { setError('Choose the plan that sent the file.'); return; }
    setBusy(true); setError(null);
    try {
      const view = await uploadFile<FileView>('/api/exchange/inbound', file, { kind, payerId: payer, ...(kind === 'MIF' ? { scope } : {}) });
      if (view.duplicate) message.info(`This exact file was already received as ${view.file.number}. Nothing new was created.`);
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
      if (!result.found) message.info('No new files are in the plan’s folder.');
      else if (result.files.length === 1) go({ file: result.files[0]!.id });
      else { message.success(`${plural(result.found, 'file')} collected. Open each from the log.`); go({ tab: 'log', file: null }); }
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  if (!options.can.receive) return <Alert type="info" showIcon title="You can look at files but not receive them" description="Ask an administrator for permission to add plan data files." />;
  return (
    <div className="exch-panel">
      <Typography.Title level={5} className="exch-panel-title">Which file did the plan send?</Typography.Title>
      <Typography.Paragraph type="secondary">{chosen.plain}</Typography.Paragraph>
      <Form layout="vertical">
        <div className="exch-row ss-gap-bottom">
          <Form.Item label="Kind of file"><Select value={kind} onChange={setKind} options={inboundFiles.map((f) => ({ value: f.id, label: f.name }))} /></Form.Item>
          <Form.Item label="Plan that sent it"><Select value={payer} onChange={setPayer} placeholder="Choose a plan" showSearch={{ optionFilterProp: 'label' }} options={options.payers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          {kind === 'MIF' && (
            <Form.Item label="What the file lists" extra="Only a full list can tell that a member is no longer assigned. A weekly additions file never does.">
              <Select value={scope} onChange={setScope} options={[{ value: 'auto', label: 'Tell from the file name and date' }, { value: 'full', label: 'Everyone the plan assigns (monthly)' }, { value: 'additions', label: 'Only members added since (weekly)' }]} />
            </Form.Item>
          )}
        </div>
      </Form>
      {payer && !profile && <Alert type="warning" showIcon className="ss-gap-bottom" title="This plan has no file setup yet" description="Create one first. It starts as a copy of the statewide layout." action={<Button onClick={() => go({ tab: 'setup', file: null, newFor: payer })}>Create the setup</Button>} />}
      {profile?.status === 'not_confirmed' && <NotConfirmed text={options.notConfirmedWarning} profileId={profile.id} />}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title="The file was not received" description={error} />}
      <Upload.Dragger className="exch-upload" accept=".csv,.xlsx,.txt" multiple={false} showUploadList={false} disabled={busy || !payer || !profile} beforeUpload={(file) => { void send(file); return false; }}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p className="ant-upload-text">{busy ? 'Reading the file…' : 'Drop the file here, or choose it'}</p>
        <p className="ant-upload-hint">CSV or Excel (.xlsx). The file is kept exactly as received. Nothing changes on any member until you apply it.</p>
      </Upload.Dragger>
      <div className="exch-actions">
        {connection
          ? <Button icon={<CloudDownloadOutlined />} loading={busy} disabled={!connection.secretIsSet} onClick={() => void collect()}>Collect from the plan’s SFTP folder</Button>
          : <Typography.Text type="secondary">No SFTP connection is set up for this plan, so files are uploaded here by hand. {options.can.connections && <Link to="/exchange?tab=connections">Set one up</Link>}</Typography.Text>}
        {connection && !connection.secretIsSet && <Typography.Text type="warning">The connection’s password or key is not set on the server yet.</Typography.Text>}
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
  if (file.error || !file.data) return <Alert type="error" showIcon title="Could not open this file" description={errorText(file.error)} action={<Button onClick={() => go({ file: null })}>Start again</Button>} />;
  const view = file.data;
  const f = view.file;
  if (f.direction !== 'inbound' || f.kind === 'CUSTOM') return <Alert type="info" showIcon title={`${f.number} is not a file received from a plan`} action={<Button onClick={() => go({ tab: f.kind === 'CUSTOM' ? 'log' : 'send', file: f.id })}>Open it in the right place</Button>} />;
  const s = view.summary;
  const applied = f.status === 'applied';
  const blocked = f.status === 'blocked';
  const ready = (s.matched ?? 0) + (s.new ?? 0);

  const apply = async () => {
    setBusy(true); setError(null);
    try {
      const result = await step(f.id, 'apply', { acknowledgeNotConfirmed: understood });
      message.success(result.nothingToDo ? 'Everything in this file was already applied. Nothing changed.' : `${plural(result.appliedNow ?? 0, 'row')} applied.`);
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
          {f.file_name} · {bytes(f.size_bytes)} · from {f.payer_name} · received {formatDateTime(f.created_at)}{f.received_by_name ? ` by ${f.received_by_name}` : ''} · fingerprint <Sha value={f.sha256} />
        </Typography.Paragraph>
        {view.warning && <NotConfirmed text={view.warning} profileId={f.profile_id} />}
        {f.kind === 'MIF' && f.direction === 'inbound' && <ScopeLine file={f} canChange={options.can.work} />}
        {(f.header_problems ?? []).length > 0 && (
          <Alert
            type={blocked ? 'error' : 'warning'} showIcon className="ss-gap-bottom" title={blocked ? 'This file could not be read as the kind of file chosen' : 'The file’s columns are not exactly what this plan’s setup expects'}
            description={<ul className="exch-problems">{f.header_problems!.slice(0, 12).map((p) => <li key={p.message}>{p.message}</li>)}{f.header_problems!.length > 12 && <li>and {f.header_problems!.length - 12} more</li>}</ul>}
          />
        )}
        <div className="exch-tiles">
          <div className="exch-tile"><Statistic title="Rows" value={f.row_count ?? 0} /><span className="exch-tile-hint">{plural(s.valid ?? 0, 'row')} with no problems</span></div>
          <div className="exch-tile"><Statistic title="Problems" value={f.error_count ?? 0} className={f.error_count ? 'exch-tile-bad' : undefined} /><span className="exch-tile-hint">{plural(f.warning_count ?? 0, 'warning')} as well</span></div>
          <div className="exch-tile"><Statistic title="Existing members" value={s.matched ?? 0} /><span className="exch-tile-hint">matched by Medi-Cal ID</span></div>
          <div className="exch-tile"><Statistic title="New people" value={s.new ?? 0} /><span className="exch-tile-hint">no one like them on file</span></div>
          <div className="exch-tile"><Statistic title="Manual review" value={s.waitingForReview ?? s.review ?? 0} className={(s.waitingForReview ?? s.review) ? 'exch-tile-warn' : undefined} /><span className="exch-tile-hint">might be an existing member</span></div>
          <div className="exch-tile"><Statistic title="Cannot be used" value={s.notUsable ?? s.invalid ?? 0} className={(s.notUsable ?? s.invalid) ? 'exch-tile-bad' : undefined} /><span className="exch-tile-hint">ID, name or birth date unreadable</span></div>
        </div>
        {f.changes && (
          <Alert
            type="info" showIcon className="ss-gap-top" title={`Compared with the last file (${f.changes.comparedWith.number})`}
            description={<>{plural(f.changes.new, 'new row')}, {plural(f.changes.changed, 'changed row')}, {f.changes.same} the same, and {plural(f.changes.dropped.length, 'member')} no longer listed{f.changes.dropped.length > 0 && <>: {f.changes.dropped.slice(0, 8).map((d) => d.name).join('; ')}{f.changes.dropped.length > 8 ? '; and more' : ''}. Applying the file creates one task to look into them; nothing is closed automatically.</>}</>}
          />
        )}
      </div>

      {applied && (
        <Result
          status="success" title="The file is applied" subTitle={`Applied ${f.applied_at ? formatDateTime(f.applied_at) : ''}${f.applied_by_name ? ` by ${f.applied_by_name}` : ''}. Applying it again changes nothing.`}
          extra={[(s.waitingForReview ?? 0) > 0 && <Button key="review" type="primary" onClick={() => go({ tab: 'review', file: null })}>Decide {plural(s.waitingForReview ?? 0, 'uncertain match', 'uncertain matches')}</Button>, <Button key="tasks"><Link to="/o/task">See the tasks created</Link></Button>].filter(Boolean)}
        >
          <div className="exch-tiles">
            {[['Members added', s.membersCreated], ['Members updated', s.membersUpdated], ['Coverage records added', s.coveragesCreated], ['Referrals added', s.referralsCreated], ['Authorizations added', s.authorizationsCreated], ['Authorizations updated', s.authorizationsUpdated], ['Tasks created', s.tasksCreated], ['Rows that differ from the record', s.rowsWithDifferences], ['Could not be applied', s.failed]].map(([title, value]) => (
              <div className="exch-tile" key={String(title)}><Statistic title={title} value={Number(value ?? 0)} /></div>
            ))}
          </div>
        </Result>
      )}

      {!applied && !blocked && (
        <div className="exch-panel">
          <Typography.Title level={5} className="exch-panel-title">Apply the file</Typography.Title>
          <Typography.Paragraph type="secondary">
            Applying adds new people as members, fills in blanks on existing members (what staff recorded is never overwritten), records the plan’s authorization, adds a referral for each new assignment, and creates a task to acknowledge it (due within the payer’s acknowledgment time, when one is set on the payer). Rows that might be an existing member wait in the match queue. Rows that cannot be used are skipped.
          </Typography.Paragraph>
          {error && <Alert type="error" showIcon className="ss-gap-bottom" title="The file was not applied" description={error} />}
          {f.practice && <Checkbox checked={understood} onChange={(e) => setUnderstood(e.target.checked)}>I understand this plan has not confirmed its layout, and I have checked that this file reads correctly.</Checkbox>}
          <div className="exch-actions">
            <Button type="primary" loading={busy} disabled={!options.can.work || !ready || (Boolean(f.practice) && !understood)} onClick={() => void apply()}>Apply {plural(ready, 'row')}</Button>
            {!ready && <Typography.Text type="secondary">No rows are ready to apply.</Typography.Text>}
            {!options.can.work && <Typography.Text type="secondary">You do not have permission to apply files.</Typography.Text>}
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
      title: next === 'additions' ? 'This file lists only members added since the last full list?' : 'This file lists everyone the plan assigns?',
      content: next === 'additions' ? 'Nobody will be treated as having left, and the return file keeps every member from the last full list.' : 'Members on the last full list who are not in this file will be listed as no longer assigned, and a task is made to check them.',
      okText: 'Change it',
      onOk: async () => {
        try { await api(`/api/exchange/files/${file.id}/scope`, { json: { scope: next } }); refresh(); void message.success('Saved'); }
        catch (e) { void message.error(errorText(e)); }
      },
    });
  };
  return (
    <Typography.Paragraph className="exch-scope">
      <Typography.Text strong>{scope === 'full' ? 'Lists everyone the plan assigns (full list)' : 'Lists only members added since the last full list'}</Typography.Text>
      {why ? <Typography.Text type="secondary"> · {why}</Typography.Text> : null}
      {canChange && <Button type="link" size="small" onClick={change}>Not right? Change it</Button>}
    </Typography.Paragraph>
  );
}
