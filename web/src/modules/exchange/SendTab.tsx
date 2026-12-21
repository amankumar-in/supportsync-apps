// Preparing a file for a plan: choose the file and period, fix what would fail, review the rows,
// get approval, make the file, send it once, and record the plan's confirmation.
import { CheckCircleFilled, DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, DatePicker, Empty, Form, Input, Modal, Radio, Result, Select, Skeleton, Statistic, Steps, Table, Tag, Timeline, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { step, useExchangeRefresh, useFile, useLog, useOptions, useRows, useSchemas } from './data';
import { RowsTable } from './ReceiveTab';
import { bytes, errorText, fixLink, NotConfirmed, period, plural, ProblemIcon, Sha, StatusTag } from './shared';
import type { ColumnInfo, DataRow, FileRow, FileView, Options, Schemas } from './types';
import { BillingCompare } from './BillingCompare';

type Go = (params: Record<string, string | null>) => void;
const STEP_OF: Record<string, number> = { draft: 1, awaiting_approval: 2, approved: 3, generated: 4, sent: 5, acknowledged: 5, replaced: 5, cancelled: 1 };

function StartForm({ options, go, initial }: { options: Options; go: Go; initial: { kind: string | null; payer: string | null; from: string | null; to: string | null } }) {
  const refresh = useExchangeRefresh();
  const outbound = options.files.filter((f) => f.direction === 'outbound');
  const [kind, setKind] = useState(initial.kind && outbound.some((f) => f.id === initial.kind) ? initial.kind : 'ECM_RTF');
  const [payer, setPayer] = useState<string | undefined>(initial.payer ?? options.profiles.find((p) => p.payer_id)?.payer_id ?? undefined);
  const lastMonth = dayjs(options.today).subtract(1, 'month');
  const [range, setRange] = useState<[Dayjs, Dayjs]>(initial.from && initial.to ? [dayjs(initial.from), dayjs(initial.to)] : [lastMonth.startOf('month'), lastMonth.endOf('month')]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const profile = options.profiles.find((p) => p.payer_id === payer);
  const chosen = outbound.find((f) => f.id === kind)!;
  const start = async () => {
    if (!payer) { setError('Choose the plan the file is for.'); return; }
    setBusy(true); setError(null);
    try {
      const view = await api<FileView>('/api/exchange/outbound', { json: { kind, payerId: payer, periodStart: range[0].format('YYYY-MM-DD'), periodEnd: range[1].format('YYYY-MM-DD') } });
      refresh();
      go({ file: view.file.id, kind: null, payer: null, from: null, to: null });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (!options.can.receive) return <Alert type="info" showIcon title="You can look at files but not prepare them" description="Ask an administrator for permission to add plan data files." />;
  return (
    <div className="exch-panel">
      <Typography.Title level={5} className="exch-panel-title">Which file, for which plan and period?</Typography.Title>
      <Typography.Paragraph type="secondary">{chosen.plain} DHCS timing as printed: {chosen.cadenceAsPrinted}.</Typography.Paragraph>
      <Form layout="vertical">
        <div className="exch-row ss-gap-bottom">
          <Form.Item label="File"><Select value={kind} onChange={setKind} options={outbound.map((f) => ({ value: f.id, label: f.name }))} /></Form.Item>
          <Form.Item label="Plan"><Select value={payer} onChange={setPayer} placeholder="Choose a plan" showSearch={{ optionFilterProp: 'label' }} options={options.payers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          <Form.Item label="Period covered"><DatePicker.RangePicker className="exch-wide" allowClear={false} value={range} format="MM/DD/YYYY" onChange={(v) => { if (v?.[0] && v[1]) setRange([v[0], v[1]]); }} presets={[{ label: 'Last month', value: [lastMonth.startOf('month'), lastMonth.endOf('month')] }, { label: 'This month', value: [dayjs(options.today).startOf('month'), dayjs(options.today).endOf('month')] }]} /></Form.Item>
        </div>
      </Form>
      {payer && !profile && <Alert type="warning" showIcon className="ss-gap-bottom" title="This plan has no file setup yet" description="Create one first. It starts as a copy of the statewide layout." action={<Button onClick={() => go({ tab: 'setup', file: null, newFor: payer })}>Create the setup</Button>} />}
      {profile?.status === 'not_confirmed' && <NotConfirmed text={`${options.notConfirmedWarning} You can prepare, check and approve the file and make a practice copy, but it cannot be sent.`} profileId={profile.id} />}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title="The file was not started" description={error} />}
      <Button type="primary" loading={busy} disabled={!payer || !profile} onClick={() => void start()}>Build the rows and check them</Button>
    </div>
  );
}

function InProgress({ go }: { go: Go }) {
  const log = useLog({ direction: 'outbound', page: 1, pageSize: 50 });
  const open = (log.data?.files ?? []).filter((f) => f.kind !== 'CUSTOM' && ['draft', 'awaiting_approval', 'approved', 'generated', 'sent'].includes(f.status));
  if (log.isLoading) return <Skeleton active paragraph={{ rows: 2 }} />;
  return (
    <section aria-label="Files in progress">
      <Typography.Title level={5} className="exch-section-title">In progress</Typography.Title>
      <Table<FileRow>
        rowKey="id" size="small" pagination={false} dataSource={open} scroll={{ x: 640 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No file is being prepared or waiting for the plan’s confirmation." /> }}
        columns={[
          { title: 'File', dataIndex: 'number', render: (v: string, r) => <Button type="link" size="small" onClick={() => go({ file: r.id })}>{v}</Button> },
          { title: 'Kind', dataIndex: 'kind' }, { title: 'Plan', dataIndex: 'payer_name' },
          { title: 'Period', render: (_, r) => period(r.period_start, r.period_end) },
          { title: 'Status', dataIndex: 'status', render: (v: string, r) => <><StatusTag status={v} />{(r.version ?? 1) > 1 && <Tag>Version {r.version}</Tag>}</> },
          { title: 'Rows', dataIndex: 'row_count', align: 'right' }, { title: 'Problems', dataIndex: 'error_count', align: 'right' },
        ]}
      />
    </section>
  );
}

function OverrideModal({ row, columnId, columns, schemas, onClose }: { row: DataRow; columnId: string | null; columns: ColumnInfo[]; schemas: Schemas | undefined; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp();
  const [column, setColumn] = useState<string | null>(columnId);
  const current = column ? row.overrides[column]?.value ?? row.values[column] ?? '' : '';
  const [value, setValue] = useState<string>(current);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const info = columns.find((c) => c.id === column);
  const codes = info?.codes ? schemas?.codeLists[info.codes] : undefined;
  const schemaColumn = schemas?.files.flatMap((f) => f.columns).find((c) => c.id === column);
  const save = async (restore = false) => {
    if (!column) return;
    setBusy(true);
    try {
      await api(`/api/exchange/rows/${row.id}`, { method: 'PATCH', json: restore ? { column, value: null } : { column, value, reason } });
      onClose(true);
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal
      title={`Set a value by hand: ${row.member_label ?? `row ${row.row_index + 1}`}`} open onCancel={() => onClose(false)} destroyOnHidden
      footer={[
        column && row.overrides[column] ? <Button key="restore" danger loading={busy} onClick={() => void save(true)}>Put back the value from the records</Button> : null,
        <Button key="cancel" onClick={() => onClose(false)}>Cancel</Button>,
        <Button key="save" type="primary" loading={busy} disabled={!column || !reason.trim()} onClick={() => void save()}>Save the value</Button>,
      ]}
    >
      <Typography.Paragraph type="secondary">This changes the value in this file only, not the member’s record. Fixing the record is better when the record is wrong. Every value set by hand is listed in the file’s history with your name and reason.</Typography.Paragraph>
      <Form layout="vertical">
        <Form.Item label="Column">
          <Select value={column} onChange={(v) => { setColumn(v); setValue(row.overrides[v]?.value ?? row.values[v] ?? ''); }} disabled={Boolean(columnId)} showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a column" options={columns.map((c) => ({ value: c.id, label: c.label }))} />
        </Form.Item>
        {column && (
          <Form.Item label="Value" extra={schemaColumn ? [schemaColumn.formatText, schemaColumn.nullMeaning].filter(Boolean).join(' ') : undefined}>
            {codes ? <Select value={value || undefined} onChange={setValue} allowClear placeholder="Choose" options={codes.map((c) => ({ value: c.code, label: c.code === c.meaning ? c.code : `${c.code}: ${c.meaning}` }))} /> : <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={500} />}
          </Form.Item>
        )}
        <Form.Item label="Why is this value set by hand?" required><Input.TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

function LeaveOutModal({ row, onClose }: { row: DataRow; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api(`/api/exchange/rows/${row.id}`, { method: 'PATCH', json: { excluded: !row.excluded, reason } }); onClose(true); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={row.excluded ? 'Put this row back in the file' : 'Leave this row out of the file'} open onCancel={() => onClose(false)} onOk={() => void save()} okText={row.excluded ? 'Put it back' : 'Leave it out'} okButtonProps={{ disabled: !row.excluded && !reason.trim() }} confirmLoading={busy} destroyOnHidden>
      {row.excluded ? <Typography.Paragraph>{row.member_label} will be in the file again.</Typography.Paragraph> : (
        <>
          <Typography.Paragraph>{row.member_label} will not be in this file. The reason is kept in the file’s history.</Typography.Paragraph>
          <Input.TextArea aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} />
        </>
      )}
    </Modal>
  );
}

function ProblemRows({ fileId, show, editable, schemas, onChanged }: { fileId: string; show: 'errors' | 'warnings'; editable: boolean; schemas: Schemas | undefined; onChanged: () => void }) {
  const [page, setPage] = useState(1);
  const rows = useRows(fileId, show, page, 10);
  const [edit, setEdit] = useState<{ row: DataRow; column: string | null } | null>(null);
  const [out, setOut] = useState<DataRow | null>(null);
  if (rows.isLoading) return <Skeleton active paragraph={{ rows: 3 }} />;
  if (rows.error) return <Alert type="error" showIcon title="Could not load the rows" description={errorText(rows.error)} />;
  const list = (rows.data?.rows ?? []).filter((r) => !r.excluded);
  if (!list.length) return <Typography.Text type="secondary"><CheckCircleFilled className="exch-icon-ok" /> {show === 'errors' ? 'No row would fail.' : 'No warnings.'}</Typography.Text>;
  return (
    <div className="exch-stack">
      {list.map((row) => (
        <article className="exch-rowcard" key={row.id}>
          <div className="exch-rowcard-head">
            <span className="exch-rowcard-name">{row.member_label}</span><span className="exch-muted">row {row.row_index + 1}</span>
            {row.links.map((l) => <span key={`${l.object}-${l.id}`}>{fixLink(l)}</span>)}
            {editable && <Button size="small" className="exch-right" onClick={() => setOut(row)}>Leave this row out</Button>}
          </div>
          <ul className="exch-problems">
            {row.problems.filter((p) => p.level === (show === 'errors' ? 'error' : 'warning')).map((p, i) => (
              <li key={`${p.column}-${i}`} className={`exch-problem exch-problem-${p.level}`}>
                <ProblemIcon level={p.level} />
                <span className="exch-problem-text">{p.label && <strong>{p.label}: </strong>}{p.message}</span>
                <span className="exch-problem-actions">{p.fix && fixLink(p.fix)}{editable && p.column && <Button size="small" type="link" onClick={() => setEdit({ row, column: p.column })}>Set the value here</Button>}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}
      {(rows.data?.total ?? 0) > 10 && <div className="exch-row-tight"><Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="exch-muted">Rows {(page - 1) * 10 + 1} to {Math.min(page * 10, rows.data!.total)} of {rows.data!.total}</span><Button disabled={page * 10 >= rows.data!.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
      {edit && <OverrideModal row={edit.row} columnId={edit.column} columns={rows.data?.columns ?? []} schemas={schemas} onClose={(changed) => { setEdit(null); if (changed) onChanged(); }} />}
      {out && <LeaveOutModal row={out} onClose={(changed) => { setOut(null); if (changed) onChanged(); }} />}
    </div>
  );
}

function ReviewRows({ fileId, editable, schemas, onChanged }: { fileId: string; editable: boolean; schemas: Schemas | undefined; onChanged: () => void }) {
  const [page, setPage] = useState(1);
  const rows = useRows(fileId, 'all', page, 10);
  const [edit, setEdit] = useState<DataRow | null>(null);
  const [out, setOut] = useState<DataRow | null>(null);
  const columns = rows.data?.columns ?? [];
  return (
    <div>
      <Table<DataRow>
        rowKey="id" size="small" loading={rows.isFetching} dataSource={rows.data?.rows ?? []} scroll={{ x: 560 }}
        pagination={{ current: page, pageSize: 10, total: rows.data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => plural(t, 'row') }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No records fall in this period for this plan." /> }}
        expandable={{
          expandedRowRender: (row) => (
            <div className="exch-stack">
              <dl className="exch-values">
                {columns.map((c) => {
                  const o = row.overrides[c.id];
                  const value = o?.value ?? row.values[c.id] ?? '';
                  return <div key={c.id} className={`exch-value ${o ? 'exch-value-hand' : ''} ${value ? '' : 'exch-value-empty'}`}><dt>{c.label}</dt><dd>{value || 'blank'}{o && <span className="exch-muted"> set by {o.byName}: {o.reason}</span>}</dd></div>;
                })}
                {Object.entries(row.extras ?? {}).map(([k, v]) => <div key={k} className="exch-value"><dt>{k} (extra column agreed with the plan)</dt><dd>{v || 'blank'}</dd></div>)}
              </dl>
              {editable && <div className="exch-row-tight"><Button size="small" onClick={() => setEdit(row)}>Set a value by hand</Button><Button size="small" onClick={() => setOut(row)}>{row.excluded ? 'Put this row back' : 'Leave this row out'}</Button></div>}
            </div>
          ),
        }}
        columns={[
          { title: 'Row', dataIndex: 'row_index', width: 60, render: (v: number) => v + 1 },
          { title: 'Member', dataIndex: 'member_label', render: (v: string | null, r) => (r.member_id ? <Link to={`/o/member/${r.member_id}`} target="_blank" rel="noreferrer">{v}</Link> : v) },
          { title: 'In the file', dataIndex: 'excluded', render: (v: boolean, r) => (v ? <Tag>Left out: {r.excluded_reason}</Tag> : <Tag color="green" variant="filled">Included</Tag>) },
          { title: 'Set by hand', dataIndex: 'overrides', render: (v: DataRow['overrides']) => (Object.keys(v ?? {}).length ? <Tag color="orange" variant="filled">{plural(Object.keys(v).length, 'value')}</Tag> : <span className="ss-empty">None</span>) },
          { title: 'Check', dataIndex: 'problems', render: (v: DataRow['problems']) => { const e = v.filter((p) => p.level === 'error').length; const w = v.length - e; return e ? <Tag color="red" variant="filled">{plural(e, 'problem')}</Tag> : w ? <Tag color="orange" variant="filled">{plural(w, 'warning')}</Tag> : <Tag color="green" variant="filled">Ready</Tag>; } },
        ]}
      />
      {edit && <OverrideModal row={edit} columnId={null} columns={columns} schemas={schemas} onClose={(changed) => { setEdit(null); if (changed) onChanged(); }} />}
      {out && <LeaveOutModal row={out} onClose={(changed) => { setOut(null); if (changed) onChanged(); }} />}
    </div>
  );
}

function FileWork({ view, options, go }: { view: FileView; options: Options; go: Go }) {
  const { message, modal } = App.useApp();
  const refresh = useExchangeRefresh();
  const schemas = useSchemas().data;
  const f = view.file;
  const s = view.summary;
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<'sftp' | 'portal' | 'secure_email'>(view.connection ? 'sftp' : 'portal');
  const [handRoute, setHandRoute] = useState<'portal' | 'secure_email'>('portal');
  const [handNote, setHandNote] = useState('');
  const [reference, setReference] = useState('');
  const [planRef, setPlanRef] = useState('');
  const [planDate, setPlanDate] = useState<Dayjs>(dayjs(options.today));
  const [note, setNote] = useState('');
  const canWork = options.can.work;

  const run = async (action: string, body: unknown, done: string) => {
    setBusy(action); setError(null);
    try { await step(f.id, action, body); message.success(done); refresh(); return true; } catch (e) { setError(errorText(e)); return false; } finally { setBusy(null); }
  };
  const askReason = (title: string, text: string, action: string, key: 'note' | 'reason', done: string) => {
    let value = '';
    modal.confirm({
      title, okText: title, content: <><Typography.Paragraph>{text}</Typography.Paragraph><Input.TextArea aria-label="Reason" rows={3} maxLength={500} onChange={(e) => { value = e.target.value; }} /></>,
      onOk: async () => { if (!value.trim()) { message.error('Enter a reason.'); throw new Error('reason'); } if (!(await run(action, { [key]: value }, done))) throw new Error('failed'); },
    });
  };
  const correct = async () => {
    setBusy('correct'); setError(null);
    try {
      const next = await api<FileView>('/api/exchange/outbound', { json: { kind: f.kind, payerId: f.payer_id, periodStart: f.period_start?.slice(0, 10), periodEnd: f.period_end?.slice(0, 10), correctsFileId: f.id } });
      refresh(); go({ file: next.file.id });
    } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const draft = f.status === 'draft';
  const sent = ['sent', 'acknowledged', 'replaced'].includes(f.status);

  return (
    <div className="exch-stack">
      <Steps size="small" responsive current={STEP_OF[f.status] ?? 0} status={f.status === 'cancelled' ? 'error' : undefined} items={[{ title: 'Choose' }, { title: 'Fix and review' }, { title: 'Approve' }, { title: 'Make the file' }, { title: 'Send' }, { title: 'Plan confirms' }]} />
      <div className="exch-panel">
        <div className="exch-card-head">
          <Typography.Title level={5}>{f.number} · {view.kindName}{(f.version ?? 1) > 1 ? ` · version ${f.version}` : ''}</Typography.Title>
          <div className="exch-row-tight"><StatusTag status={f.status} /><Button onClick={() => go({ file: null })}>Back to the list</Button></div>
        </div>
        <Typography.Paragraph type="secondary" className="ss-tight">For {f.payer_name} · covers {period(f.period_start, f.period_end)}{f.prepared_by_name ? ` · prepared by ${f.prepared_by_name}` : ''}{f.approved_by_name ? ` · approved by ${f.approved_by_name}` : ''}</Typography.Paragraph>
        {view.versions.length > 1 && <Typography.Paragraph className="ss-tight">Versions: {view.versions.map((v, i) => <span key={v.id}>{i > 0 && ' · '}{v.id === f.id ? <strong>{v.number} (this one)</strong> : <Button type="link" size="small" onClick={() => go({ file: v.id })}>{v.number}</Button>} <StatusTag status={v.status} /></span>)}</Typography.Paragraph>}
        {view.warning && <NotConfirmed text={`${view.warning} This file can be prepared, approved and made as a practice copy, but not sent.`} profileId={f.profile_id} />}
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title="That did not work" description={error} closable={{ onClose: () => setError(null) }} />}
        <div className="exch-tiles">
          <div className="exch-tile"><Statistic title="Rows in the file" value={s.included ?? f.row_count ?? 0} /><span className="exch-tile-hint">{plural(s.excluded ?? 0, 'row')} left out</span></div>
          <div className="exch-tile"><Statistic title="Rows that would fail" value={s.rowsWithErrors ?? 0} className={s.rowsWithErrors ? 'exch-tile-bad' : 'exch-tile-good'} /><span className="exch-tile-hint">{plural(s.errors ?? 0, 'problem')} in all</span></div>
          <div className="exch-tile"><Statistic title="Warnings" value={s.warnings ?? 0} className={s.warnings ? 'exch-tile-warn' : undefined} /><span className="exch-tile-hint">read before sending</span></div>
          <div className="exch-tile"><Statistic title="Rows changed by hand" value={s.changedByHand ?? 0} /><span className="exch-tile-hint">each with a name and reason</span></div>
        </div>
      </div>

      {draft && (
        <>
          <div className="exch-panel">
            <div className="exch-card-head">
              <Typography.Title level={5}>Rows that would fail, and why</Typography.Title>
              {canWork && <Button icon={<ReloadOutlined />} loading={busy === 'refresh'} onClick={() => void run('refresh', {}, 'Checked again against the records as they are now.')}>I fixed records: check again</Button>}
            </div>
            <Typography.Paragraph type="secondary">Open the record to fix it at the source, then check again. Where the records cannot hold the answer, set the value here with a reason, or leave the row out.</Typography.Paragraph>
            <ProblemRows fileId={f.id} show="errors" editable={canWork} schemas={schemas} onChanged={() => refresh()} />
          </div>
          {(s.warnings ?? 0) > 0 && <div className="exch-panel"><Typography.Title level={5} className="exch-panel-title">Warnings</Typography.Title><ProblemRows fileId={f.id} show="warnings" editable={canWork} schemas={schemas} onChanged={() => refresh()} /></div>}
        </>
      )}

      <div className="exch-panel">
        <Typography.Title level={5} className="exch-panel-title">{draft ? 'Review every row' : 'Rows'}</Typography.Title>
        <Typography.Paragraph type="secondary">Open a row to see every value that will be sent, in DHCS’s column order.</Typography.Paragraph>
        {draft ? <ReviewRows fileId={f.id} editable={canWork} schemas={schemas} onChanged={() => refresh()} /> : <RowsTable fileId={f.id} inbound={false} />}
      </div>

      {draft && canWork && (
        <div className="exch-panel">
          <Typography.Title level={5} className="exch-panel-title">Send for approval</Typography.Title>
          {(s.errors ?? 0) > 0 && <Typography.Paragraph type="danger">{plural(s.rowsWithErrors ?? 0, 'row')} must be fixed, set by hand or left out first.</Typography.Paragraph>}
          {(s.warnings ?? 0) > 0 && <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)}>I have read the {plural(s.warnings ?? 0, 'warning')}.</Checkbox>}
          <div className="exch-actions">
            <Button type="primary" loading={busy === 'submit'} disabled={(s.errors ?? 0) > 0 || !(s.included ?? 0) || ((s.warnings ?? 0) > 0 && !ack)} onClick={() => void run('submit', { acknowledgeWarnings: ack }, 'Sent for approval.')}>Send for approval</Button>
            <Button danger type="text" onClick={() => askReason('Cancel this file', 'The file and its history are kept, marked as cancelled.', 'cancel', 'reason', 'Cancelled.')}>Cancel this file</Button>
          </div>
        </div>
      )}

      {f.status === 'awaiting_approval' && (
        <div className="exch-panel">
          <Typography.Title level={5} className="exch-panel-title">Approve</Typography.Title>
          <Typography.Paragraph type="secondary">Prepared by {f.prepared_by_name ?? 'someone'}{f.submitted_at ? ` and sent for approval ${formatDateTime(f.submitted_at)}` : ''}. Look through the rows above, then approve or send it back.</Typography.Paragraph>
          {view.rules.requireSecondApprover && view.rules.youPrepared && <Alert type="info" showIcon className="ss-gap-bottom" title="Someone else must approve this file" description="This agency requires a second person to approve a file before it is made. You prepared this one." />}
          {canWork && (
            <div className="exch-actions">
              <Button type="primary" loading={busy === 'approve'} disabled={view.rules.requireSecondApprover && view.rules.youPrepared} onClick={() => void run('approve', {}, 'Approved.')}>Approve</Button>
              <Button onClick={() => askReason('Send it back', 'Say what needs to change. The preparer can then edit the rows again.', 'return', 'note', 'Sent back to the preparer.')}>Send it back</Button>
            </div>
          )}
        </div>
      )}

      {f.status === 'approved' && (
        <div className="exch-panel">
          <Typography.Title level={5} className="exch-panel-title">Make the file</Typography.Title>
          <Typography.Paragraph type="secondary">The file is written in {f.payer_name}’s packaging and kept with its fingerprint. The kept copy never changes.</Typography.Paragraph>
          {canWork && <Button type="primary" loading={busy === 'generate'} onClick={() => void run('generate', {}, 'The file is made.')}>Make the file</Button>}
        </div>
      )}

      {f.sha256 && (
        <div className="exch-panel">
          <div className="exch-card-head">
            <Typography.Title level={5}>{f.file_name}</Typography.Title>
            <Button icon={<DownloadOutlined />} onClick={() => void download(`/api/exchange/files/${f.id}/download`).catch((e) => message.error(errorText(e)))}>Download</Button>
          </div>
          <Typography.Paragraph type="secondary" className="ss-tight">{bytes(f.size_bytes)} · made {f.generated_at ? formatDateTime(f.generated_at) : ''} · fingerprint <Sha value={f.sha256} /> · every download is recorded</Typography.Paragraph>

          {f.status === 'generated' && f.practice && (
            <>
              <Alert type="warning" showIcon className="ss-gap-bottom" title="Practice file: it cannot be sent" description="Download it and compare it with the plan’s own template. When the plan confirms its layout, record that on the plan’s setup, then make the file again here." />
              {canWork && <Button loading={busy === 'generate'} onClick={() => void run('generate', {}, 'The file was made again.')}>Make the file again</Button>}
              {canWork && (
                <>
                  <Typography.Title level={5} className="ss-gap-top">Until the plan confirms its layout</Typography.Title>
                  <Typography.Paragraph type="secondary">The plan still needs this period’s data. Copy the checked values from the practice file into the template the plan gave you, send that the way the plan asked, and record it here. The history will say the plan received a hand-filled template, not this file.</Typography.Paragraph>
                  <Radio.Group value={handRoute} onChange={(e) => setHandRoute(e.target.value as typeof handRoute)} className="exch-candidates">
                    <Radio value="portal">I uploaded the template on the plan’s portal</Radio>
                    <Radio value="secure_email">I sent the template by secure email</Radio>
                  </Radio.Group>
                  <Form layout="vertical" className="ss-gap-top">
                    <div className="exch-row">
                      <Form.Item label="Which template, and who it went to" required><Input value={handNote} onChange={(e) => setHandNote(e.target.value)} maxLength={1000} placeholder="For example: the plan’s February return template, to the ECM mailbox" /></Form.Item>
                      <Form.Item label="Reference from the portal or email (optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={250} /></Form.Item>
                    </div>
                  </Form>
                  <div className="exch-actions"><Button disabled={handNote.trim().length < 10} loading={busy === 'entered-by-hand'} onClick={() => void run('entered-by-hand', { route: handRoute, reference: reference || null, note: handNote }, 'Recorded as entered by hand and sent.')}>Record that it was entered by hand and sent</Button></div>
                </>
              )}
            </>
          )}
          {f.status === 'generated' && !f.practice && canWork && (
            <>
              <Typography.Title level={5}>Send it</Typography.Title>
              <Radio.Group value={route} onChange={(e) => setRoute(e.target.value as typeof route)} className="exch-candidates">
                <Radio value="sftp" disabled={!view.connection}>Send now by secure file transfer (SFTP){!view.connection && <span className="exch-muted"> No connection is set up for this plan.</span>}</Radio>
                <Radio value="portal">I uploaded it on the plan’s portal</Radio>
                <Radio value="secure_email">I sent it by secure email</Radio>
              </Radio.Group>
              {route !== 'sftp' && <Form layout="vertical" className="ss-gap-top"><Form.Item label="Reference from the portal or email (optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={250} /></Form.Item></Form>}
              <div className="exch-actions">
                <Button type="primary" loading={busy === 'deliver'} onClick={() => void run('deliver', { route, reference: reference || null }, route === 'sftp' ? 'Sent to the plan.' : 'Recorded as sent.')}>{route === 'sftp' ? 'Send to the plan' : 'Record that it was sent'}</Button>
                <Typography.Text type="secondary">A file is sent once. A later change is a corrected version.</Typography.Text>
              </div>
            </>
          )}
          {sent && f.entered_by_hand && <Alert type="info" showIcon className="ss-gap-bottom" title="Entered by hand into the plan’s own template" description="The plan received a template a person filled in from these checked values, not this file. The plan’s layout was not confirmed at the time." />}
          {sent && (
            <Typography.Paragraph className="ss-tight">
              Sent {f.delivered_at ? formatDateTime(f.delivered_at) : ''}{f.delivered_by_name ? ` by ${f.delivered_by_name}` : ''} · {options.routes.find((r) => r.value === f.delivery_route)?.label ?? f.delivery_route}{f.delivery_reference ? ` · ${f.delivery_reference}` : ''}
            </Typography.Paragraph>
          )}
          {f.status === 'sent' && canWork && (
            <>
              <Typography.Title level={5}>Record the plan’s confirmation</Typography.Title>
              <Form layout="vertical">
                <div className="exch-row">
                  <Form.Item label="Confirmation number, or who confirmed and how"><Input value={planRef} onChange={(e) => setPlanRef(e.target.value)} maxLength={250} /></Form.Item>
                  <Form.Item label="Date confirmed"><DatePicker className="exch-wide" allowClear={false} value={planDate} format="MM/DD/YYYY" onChange={(v) => v && setPlanDate(v)} /></Form.Item>
                  <Form.Item label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Form.Item>
                </div>
              </Form>
              <div className="exch-actions"><Button type="primary" disabled={!planRef.trim()} loading={busy === 'acknowledge'} onClick={() => void run('acknowledge', { reference: planRef, receivedOn: planDate.format('YYYY-MM-DD'), note: note || null }, 'Confirmation recorded.')}>Record the confirmation</Button></div>
            </>
          )}
          {f.status === 'acknowledged' && <Result status="success" title="The plan confirmed receipt" subTitle={`${f.ack_reference ?? ''}${f.ack_on ? ` · ${formatDate(f.ack_on)}` : ''}${f.ack_recorded_by_name ? ` · recorded by ${f.ack_recorded_by_name}` : ''}`} />}
          {['sent', 'acknowledged'].includes(f.status) && canWork && options.can.receive && <div className="exch-actions"><Button loading={busy === 'correct'} onClick={() => void correct()}>Start a corrected version</Button><Typography.Text type="secondary">The sent file stays as it is. The corrected file is a new version linked to it.</Typography.Text></div>}
        </div>
      )}

      {['approved', 'generated'].includes(f.status) && canWork && <div><Button danger type="text" onClick={() => askReason('Cancel this file', 'The file and its history are kept, marked as cancelled.', 'cancel', 'reason', 'Cancelled.')}>Cancel this file</Button></div>}

      {['ECM_RTF', 'OUTREACH', 'CS_RTF'].includes(f.kind) && <BillingCompare fileId={f.id} />}

      <div className="exch-panel">
        <Typography.Title level={5} className="exch-panel-title">History</Typography.Title>
        <Timeline className="exch-timeline" items={view.events.map((e) => ({ key: e.id, content: <><div>{e.summary}</div><div className="exch-muted">{e.user_name ?? 'System'} · {formatDateTime(e.at)}</div></> }))} />
      </div>
    </div>
  );
}

export function SendTab({ options, fileId, go, initial }: { options: Options; fileId: string | null; go: Go; initial: { kind: string | null; payer: string | null; from: string | null; to: string | null } }) {
  const file = useFile(fileId);
  if (!fileId) {
    return (
      <div className="exch-stack">
        <Steps size="small" responsive current={0} items={[{ title: 'Choose' }, { title: 'Fix and review' }, { title: 'Approve' }, { title: 'Make the file' }, { title: 'Send' }, { title: 'Plan confirms' }]} />
        <StartForm options={options} go={go} initial={initial} />
        <InProgress go={go} />
      </div>
    );
  }
  if (file.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (file.error || !file.data) return <Alert type="error" showIcon title="Could not open this file" description={errorText(file.error)} action={<Button onClick={() => go({ file: null })}>Back to the list</Button>} />;
  if (file.data.file.direction !== 'outbound' || file.data.file.kind === 'CUSTOM') return <Alert type="info" showIcon title={`${file.data.file.number} is not a file prepared for a plan`} action={<Button onClick={() => go({ tab: file.data!.file.kind === 'CUSTOM' ? 'log' : 'receive' })}>Open it in the right place</Button>} />;
  return <FileWork key={file.data.file.id} view={file.data} options={options} go={go} />;
}

export { useOptions };
