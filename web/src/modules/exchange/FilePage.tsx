// One plan file, received or sent. Precedent: a claim batch's record (billing/BatchPage.tsx): the state in the head, one next step, the rows
// below, and the facts, deliveries and proof in the side column.
import { historyItem } from '../../platform/FieldValue';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Notice, Nothing, Page, Section, Side, Stages } from '../../ui/Page';
import '../../styles/exchange.css';
import { count, errorText, FormDialog, LoadError, NoAccess, ReasonField, required } from '../billing/shared';
import { act } from '../cards/data';
import { FileField, type ProofFile } from '../planforms/ProofFields';
import { step, useExchangeRefresh, useFile, useOptions } from './data';
import { FileSends } from './Deliveries';
import { AddProof, Answers, BillingCompare, FileIssues, Grid, LastFile, ListedCoverage, PROOF_KINDS, ProofList, ValidationReport } from './FileParts';
import { RowsSection } from './Rows';
import { bytes, FILE_ROUTES, FileName, FileStatus, Fingerprint, isLastFor, paths, period, routeWord } from './shared';
import { SentHow } from './start';
import type { FileRow, FileView, Options, SendRoute } from './types';

export function FilePage() {
  const { id } = useParams(); const { can } = useMeta(); const file = useFile(id); const options = useOptions();
  if (!can('exchange_file.view')) return <Page cards parts><NoAccess what="see health plan files" /></Page>;
  const error = file.error ?? options.error;
  if (error) return <Page cards parts><Head title="Health plan file" back={{ to: paths.list, label: 'Health plan files' }} /><LoadError error={error} onRetry={() => { void file.refetch(); void options.refetch(); }} title="Could not load the file" /></Page>;
  if (!file.data || !options.data) return <Page cards parts><Head title="Health plan file" back={{ to: paths.list, label: 'Health plan files' }} /><section className="pg-sheet"><Skeleton active paragraph={{ rows: 8 }} aria-label="Loading" /></section></Page>;
  return <Opened key={file.data.file.id} view={file.data} options={options.data} />;
}

type Ask = 'submit' | 'return' | 'send' | 'hand' | 'confirm' | 'answer' | 'cancel' | 'apply' | 'scope' | 'proof' | 'way' | 'unknown' | 'corrected' | null;
const OPEN_OUT = ['draft', 'awaiting_approval', 'approved', 'generated']; const GONE = ['sent', 'acknowledged', 'accepted', 'rejected', 'recorded'];

function Opened({ view, options }: { view: FileView; options: Options }) {
  const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useExchangeRefresh(); const [ask, setAsk] = useState<Ask>(null); const [fixing, setFixing] = useState(0); const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const f = view.file; const out = f.direction === 'outbound'; const may = options.can; const s = view.summary; const send = may.send && out; const work = may.work && !out; const removed = Boolean(f.deleted_at);
  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => { setBusy(key); setError(null); try { await fn(); if (done) message.success(done); refresh(!out); } catch (e) { setError(errorText(e)); } finally { setBusy(null); } };
  const save = (path: string, name: string) => run(name, () => download(path)); const close = () => setAsk(null);
  const correct = () => run('correct', async () => { const v = await api<FileView>('/api/exchange/outbound', { json: { kind: f.kind, payerId: f.payer_id, periodStart: f.period_start, periodEnd: f.period_end, correctsFileId: f.id } }); void navigate(paths.file(v.file.id)); });
  const make = () => run('generate', () => step(f.id, 'generate'), 'File generated'); const approve = () => run('approve', () => step(f.id, 'approve'), 'Approved'); const real = !f.practice; const latest = !view.versions.some((v) => v.version > (f.version ?? 1));
  const own = view.rules.requireSecondApprover && view.rules.youPrepared; const ready = (s.errors ?? 0) === 0 && (s.included ?? 0) > 0; const usable = (s.matched ?? 0) + (s.new ?? 0); const left = usable - (s.applied ?? 0); const waits = !out && ['checked', 'applied'].includes(f.status) ? (s.review ?? 0) + (s.invalid ?? 0) : 0;

  // One solid button: the next step of the file's state.
  const next = (() => {
    if (removed) return null;
    if (!out) return work && waits > 0 && may.rows ? <Button type="primary" onClick={() => navigate(paths.tab('rows'))}>Review rows</Button> : work && ['checked', 'applied'].includes(f.status) && left > 0 ? <Button type="primary" onClick={() => setAsk('apply')}>Apply {count(left, 'row')}</Button> : null;
    if (!send) return null;
    if (f.status === 'draft' && (s.errors ?? 0) > 0) return may.rows ? <Button type="primary" onClick={() => setFixing((n) => n + 1)}>Fix rows</Button> : null;
    if (f.status === 'draft') return ready && <Button type="primary" onClick={() => setAsk('submit')}>Submit for approval</Button>;
    if (f.status === 'awaiting_approval') return <Button type="primary" disabled={own} loading={busy === 'approve'} onClick={() => void approve()}>Approve</Button>;
    if (f.status === 'approved') return <Button type="primary" loading={busy === 'generate'} onClick={() => void make()}>Generate file</Button>;
    if (f.status === 'generated') return real ? <Button type="primary" onClick={() => setAsk('send')}>{staffSend(view.route) ? 'Record submission' : 'Send file'}</Button> : <Button type="primary" onClick={() => setAsk('hand')}>Record manual submission</Button>;
    if (['sent', 'recorded'].includes(f.status)) return <Button type="primary" onClick={() => setAsk('confirm')}>Record confirmation</Button>;
    if (f.status === 'acknowledged') return <Button type="primary" onClick={() => setAsk('answer')}>Record plan response</Button>;
    if (f.status === 'rejected' && latest) return <Button type="primary" loading={busy === 'correct'} onClick={() => void correct()}>Create corrected version</Button>;
    return null;
  })();
  const made = Boolean(f.sha256 || f.file_name); const base = `/api/exchange/files/${f.id}`;
  const items = removed ? [] : [
    send && f.status === 'draft' && { key: 'refresh', label: 'Update from records', onClick: () => void run('refresh', () => step(f.id, 'refresh'), 'Updated from records') },
    made && f.size_bytes && (may.exportData || (out ? may.send : may.work)) && { key: 'download', label: 'Download file', onClick: () => void save(`${base}/download`, 'download') },
    may.rows && { key: 'report', label: 'Download validation report', onClick: () => void save(`${base}/report?download=1`, 'report') },
    (send || work) && { key: 'pack', label: 'Download proof packet', onClick: () => void save(`${base}/proof-pack`, 'pack') }, (send || work) && { key: 'proof', label: 'Add proof', onClick: () => setAsk('proof') },
    send && GONE.includes(f.status) && f.status !== 'acknowledged' && { key: 'answer', label: 'Record plan response', onClick: () => setAsk('answer') },
    send && latest && (GONE.includes(f.status) || f.status === 'simulated') && f.status !== 'rejected' && f.kind !== 'CUSTOM' && { key: 'correct', label: 'Create corrected version', onClick: () => void correct() },
    send && f.status === 'generated' && !real && { key: 'again', label: 'Regenerate file', onClick: () => void make() },
    may.manage && out && ['approved', 'generated'].includes(f.status) && { key: 'way', label: 'Approve another submission method', onClick: () => setAsk('way') },
    may.manage && f.status === 'draft' && f.kind === 'ECM_RTF' && { key: 'unknown', label: 'Set missing populations of focus', onClick: () => setAsk('unknown') },
    work && f.kind === 'MIF' && ['received', 'checked'].includes(f.status) && !s.applied && { key: 'scope', label: 'Change included members', onClick: () => setAsk('scope') },
    work && { key: 'corrected', label: 'Select original file', onClick: () => setAsk('corrected') },
    send && OPEN_OUT.includes(f.status) && { key: 'cancel', label: 'Cancel file', danger: true, onClick: () => setAsk('cancel') },
    work && !out && ['received', 'checked', 'blocked'].includes(f.status) && !s.applied && { key: 'cancel', label: 'Cancel file', danger: true, onClick: () => setAsk('cancel') },
  ].filter(Boolean) as Array<{ key: string; label: string; onClick: () => void }>;

  const at = out ? { draft: 0, awaiting_approval: 1, approved: 2, generated: 3, sent: 4, recorded: 4, acknowledged: 5, accepted: 5, rejected: 5 }[f.status] : { received: 1, blocked: 1, checked: waits > 0 ? 2 : 3, applied: waits > 0 ? 2 : 4 }[f.status];
  
  // A step still to do is named by what is to be done, a step behind it by what happened.
  const word = (i: number, todo: string, done: string) => ((at ?? 0) > i ? done : todo);
  const failed = (f.header_problems ?? []).filter((p) => p.level === 'error');
  return (
    <Page cards parts>
      <Head back={{ to: paths.tab('files'), label: 'Health plan files' }} title={`${view.kindName}${(f.version ?? 1) > 1 ? `, version ${f.version}` : ''}`} tab={f.number} status={<FileStatus file={{ ...f, counts: s as FileRow['counts'] }} />} about={<span className="pg-who">{[f.number, f.payer_name, period(f.period_start, f.period_end)].filter(Boolean).map((x) => <span key={x} className="ss-keep">{x}</span>)}</span>}
        actions={<><MoreActions items={[...items, historyItem('exchange_file', f.id)]}>{send && f.status === 'awaiting_approval' && <Button onClick={() => setAsk('return')}>Return</Button>}</MoreActions>{next}</>} />
      {at !== undefined && <Stages label="File progress" at={at} items={out ? [
        { key: 'p', label: word(0, 'Prepare', 'Prepared'), note: f.prepared_by_name }, { key: 'a', label: word(1, 'Approve', 'Approved'), note: f.approved_at && formatDate(f.approved_at) }, { key: 'm', label: word(2, 'Generate file', 'File generated'), note: f.generated_at && formatDate(f.generated_at) }, { key: 's', label: word(3, 'Send', 'Sent'), note: f.delivered_at && formatDate(f.delivered_at) }, { key: 'c', label: f.status === 'rejected' ? 'Rejected by plan' : f.status === 'accepted' ? 'Accepted by plan' : word(4, 'Plan response', 'Received by plan'), note: f.ack_on && formatDate(f.ack_on) },
      ] : [{ key: 'r', label: 'Received', note: formatDate(f.created_at) }, { key: 'c', label: word(1, 'Check', 'Checked'), note: null }, { key: 'v', label: word(2, 'Review rows', 'Reviewed'), note: waits > 0 ? `${waits} waiting` : null }, { key: 'a', label: word(3, 'Apply', 'Applied'), note: f.applied_at && formatDate(f.applied_at) }]} />}
      <Notice of={[
        error && { tone: 'bad', title: error },
        removed && { tone: 'info', title: 'This file was removed' },
        failed.length > 0 && { tone: 'bad', title: 'The file could not be read', details: <ul>{failed.map((p) => <li key={p.message}>{p.message}</li>)}</ul> },
        view.outOfDate && f.status !== 'cancelled' && { tone: 'warn', title: 'Records changed after this file was prepared', why: view.outOfDate, action: send && f.status === 'draft' && <Button size="small" loading={busy === 'refresh'} onClick={() => void run('refresh', () => step(f.id, 'refresh'), 'Updated from records')}>Update from records</Button> },
        send && f.status === 'awaiting_approval' && own && { tone: 'info', title: 'Another person approves this file' },
        out && f.status === 'draft' && !(s.included ?? 0) && { tone: 'info', title: 'No members to report for this period' },
        // The step of the page leads to the rows that wait; what is ready besides them can go ahead.
        !out && waits > 0 && left > 0 && work && { tone: 'info', title: `${count(left, 'row')} can be applied now`, why: `${count(waits, 'other row')} ${waits === 1 ? 'waits' : 'wait'} for review.`, action: <Button onClick={() => setAsk('apply')}>Apply {count(left, 'row')}</Button> },
        (f.header_problems ?? []).length > failed.length && { tone: 'info', title: 'The header differs from the setup', details: <ul>{f.header_problems!.filter((p) => p.level !== 'error').map((p) => <li key={p.message}>{p.message}</li>)}</ul> },
      ]} />
      <Columns side={<Aside view={view} options={options} />}>
        {f.entered_by_hand ? <Section title="Recorded manually"><Facts items={[['Details', f.notes], ['Submission method', routeWord(f.delivery_route)], ['Confirmation number', f.delivery_reference], ['Rows', f.row_count]]} /></Section> : <>
          {!out && Boolean(s.applied) && <Section title="Results"><Facts items={([['Rows applied', s.applied], ['Members added', s.membersCreated], ['Members updated', s.membersUpdated], ['Referrals added', s.referralsCreated], ['Authorizations added', s.authorizationsCreated], ['Authorizations updated', s.authorizationsUpdated], ['Tasks added', s.tasksCreated], ['Differs from the record', s.rowsWithDifferences], ['Failed', s.failed], ['Skipped', s.skipped]] as Array<[string, number | undefined]>).filter(([, n]) => n).map(([l, n]) => [l, n])} /></Section>}
          {!out && <ListedCoverage fileId={f.id} />}
          {may.rows && !out && waits > 0 && <FileIssues fileId={f.id} rows={f.row_count ?? 0} title="Why rows wait" todo="Accept the rows without these values, or ask the plan for a corrected file." />}
          {may.rows && out && f.status === 'draft' && (s.errors ?? 0) > 0 && <FileIssues fileId={f.id} rows={s.included ?? 0} title="To fix before submitting" todo="Add what is missing to the member’s record, or exclude the row. Then update the file from the records." />}
          <RowsSection view={view} options={options} fixing={fixing} />
          {may.rows && f.kind !== 'CUSTOM' && <Folds>
            {!out && f.changes && <Fold title="Changes since the last file" summary={`${f.changes.new} new, ${f.changes.changed} changed, ${f.changes.dropped.length} no longer listed`}><Facts items={[['Compared with', <Link key="c" to={paths.file(f.changes.comparedWith.id)}>{f.changes.comparedWith.number}</Link>], ['Unchanged', f.changes.same], ['No longer listed', f.changes.dropped.length ? f.changes.dropped.map((d) => d.name).join('; ') : 'None']]} /></Fold>}
            {out && <Fold title="Changes since the last file"><LastFile fileId={f.id} /></Fold>}
            {out && isLastFor(f.kind as never) && <Billing fileId={f.id} />}
            <Fold title="Validation report" summary={out ? [s.errors ? count(s.errors, 'error') : '', s.warnings ? count(s.warnings, 'warning') : ''].filter(Boolean).join(', ') || 'No issues' : undefined}><ValidationReport fileId={f.id} /></Fold>
            <Fold title="All values"><Grid fileId={f.id} file={f} /></Fold>
            <Fold title="History" summary={count(view.events.length, 'entry', 'entries')}><ul className="exch-lines">{view.events.map((e) => <li key={e.id}><span>{e.summary ?? e.action}</span><span className="ss-quiet">{[e.user_name ?? 'System', formatDateTime(e.at)].join(', ')}</span></li>)}</ul></Fold>
          </Folds>}
        </>}
      </Columns>
      <Dialogs ask={ask} view={view} options={options} onClose={close} modal={(title, content) => modal.info({ title, content })} />
    </Page>
  );
}
const Billing = ({ fileId }: { fileId: string }) => { const { can } = useMeta(); return can('service_line.view') || can('claim.view') ? <Fold title="Comparison with billing"><BillingCompare fileId={fileId} /></Fold> : null; };

function Aside({ view, options }: { view: FileView; options: Options }) {
  const f = view.file; const out = f.direction === 'outbound'; const s = view.summary;
  return <>
    <Side title="Details"><Facts items={([
      ['Health plan', f.payer_name], ['File setup', f.profile_id && options.can.setup ? <Link to={paths.plan(f.profile_id)}>{f.profile_name}{f.profile_version ? `, version ${f.profile_version}` : ''}</Link> : f.profile_name], Boolean(f.file_name) && ['File name', <FileName key="n" of={f.file_name!} />], Boolean(f.size_bytes) && ['Size', bytes(f.size_bytes)], Boolean(f.sha256) && ['File hash', <Fingerprint key="h" value={f.sha256} />],
      Boolean(f.practice) && ['Practice file', <span key="p" className="l-small">{view.warning}</span>],
      ['Rows', out ? `${s.included ?? 0}${s.excluded ? `, ${s.excluded} excluded` : ''}` : f.row_count], !out && ['Lists', f.scope === 'full' ? 'All assigned members' : f.scope === 'additions' ? 'New members only' : null],
      out ? ['Prepared by', f.prepared_by_name] : ['Received by', f.received_by_name ?? (f.source === 'sftp' ? 'Collected automatically' : null)], out && ['Approved by', f.approved_by_name], out && ['Submission method', routeWord(f.delivery_route ?? view.route)], !out && ['Applied by', f.applied_by_name], out && ['Confirmation number', f.ack_reference ?? f.delivery_reference],
    ] as Array<[string, React.ReactNode] | false>).filter((x): x is [string, React.ReactNode] => Boolean(x && x[1]))} /></Side>
    {view.versions.length > 1 && <Side title="Versions"><ul className="exch-lines">{view.versions.map((v) => <li key={v.id}><span className="bl-row">{v.id === f.id ? <b>Version {v.version}</b> : <Link to={paths.file(v.id)}>Version {v.version}</Link>}<FileStatus file={{ status: v.status, practice: null }} /></span>{v.delivered_at && <span className="ss-quiet">Sent {formatDate(v.delivered_at)}</span>}</li>)}</ul></Side>}
    {out && !['draft', 'awaiting_approval'].includes(f.status) && options.can.rows && <Side title="Deliveries"><FileSends fileId={f.id} options={options} /></Side>}
    {(f.plan_replies?.length ?? 0) > 0 && <Side title="Plan responses"><Answers of={f.plan_replies!} /></Side>}
    {(view.proof.length > 0 || GONE.includes(f.status)) && <Side title="Proof"><ProofList of={view.proof} /></Side>}
    {(f.warning_reasons?.length ?? 0) > 0 && <Side title="Accepted warnings"><ul className="exch-lines">{f.warning_reasons!.map((w) => <li key={w.key}><span>{w.message}</span><span className="ss-quiet">{w.byName}, {formatDate(w.at)}: {w.reason}</span></li>)}</ul></Side>}
  </>;
}

function Dialogs({ ask, view, options, onClose, modal }: { ask: Ask; view: FileView; options: Options; onClose: () => void; modal: (title: string, content: string) => void }) {
  const { message } = App.useApp(); const refresh = useExchangeRefresh(); const f = view.file; const out = f.direction === 'outbound'; const done = (words: string) => { message.success(words); refresh(!out); };
  const earlier = useQuery({ queryKey: ['exchange', 'log', 'earlier', f.id], enabled: ask === 'corrected', queryFn: () => api<{ files: FileRow[] }>(`/api/exchange/files?direction=${f.direction}&kind=${f.kind}&payerId=${f.payer_id ?? ''}&page=1&pageSize=50`) });
  const proof = <Form.Item name="proof" label="Receipt or screenshot"><FileField accept={PROOF_KINDS} /></Form.Item>; const note = (label: string, min: number) => <Form.Item name="note" label={label} rules={[required(label), { min, message: `Enter at least ${min} characters.` }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>;
  switch (ask) {
    case 'submit': return <FormDialog<{ reasons?: Record<string, string> }> title="Submit for approval" ok="Submit" wide={view.warnings.length > 0} onClose={onClose} onSave={async (v) => { await step(f.id, 'submit', { reasons: v.reasons ?? {} }); done('Submitted for approval'); }}>
      {view.warnings.length ? view.warnings.map((w) => <Form.Item key={w.key} name={['reasons', w.key]} label={`${w.message} (${count(w.rows, 'row')})`} rules={[required('Reason'), { min: 3, message: 'Enter at least 3 characters.' }]}><Input placeholder="Reason to send it like this" maxLength={500} /></Form.Item>) : <p>{count(view.summary.included ?? 0, 'row')}, no errors or warnings.</p>}
    </FormDialog>;
    case 'return': return <FormDialog<{ reason: string }> title="Return to the person who prepared it" ok="Return" onClose={onClose} onSave={async (v) => { await step(f.id, 'return', { note: v.reason }); done('Returned'); }}><ReasonField /></FormDialog>;
    case 'send': return <SendFile view={view} onClose={onClose} onDone={refresh} inform={modal} />;
    case 'hand': return <FormDialog<{ route: SendRoute; at: string; reference?: string; note: string; proof?: ProofFile }> title="Record manual submission" ok="Record" wide onClose={onClose} onSave={async (v) => { await step(f.id, 'entered-by-hand', { route: v.route, reference: v.reference ?? '', at: v.at, note: v.note, document_ids: v.proof ? [v.proof.id] : [] }); done('Recorded'); }}>
      <SentHow routes={(['portal', 'secure_email'] as const).map((value) => ({ value, label: FILE_ROUTES[value] }))} />{note('What was entered, and where', 10)}{proof}
    </FormDialog>;
    case 'confirm': return <FormDialog<{ reference: string; receivedOn: string; note?: string }> title="Record confirmation" ok="Record" initial={{ receivedOn: options.today, reference: f.delivery_reference ?? undefined }} onClose={onClose} onSave={async (v) => { await step(f.id, 'acknowledge', { reference: v.reference, receivedOn: v.receivedOn, note: v.note ?? '' }); done('Confirmation recorded'); }}>
      <div className="bl-form-row"><Form.Item name="reference" label="Confirmation number" rules={[required('Confirmation number')]}><Input maxLength={250} /></Form.Item><Form.Item name="receivedOn" label="Date" rules={[required('Date')]}><DateInput what="Date" max="today" /></Form.Item></div><Form.Item name="note" label="Note"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
    </FormDialog>;
    case 'answer': return <FormDialog<{ answer: string; on: string; reference?: string; note?: string; proof?: ProofFile; due_on?: string }> title="Record plan response" ok="Record" wide initial={{ on: options.today }} onClose={onClose} onSave={async (v) => { await act('record_plan_file_answer', { file_id: f.id, answer: v.answer, on: v.on, reference: v.reference || null, note: v.note || null, document_id: v.proof?.id ?? null, due_on: v.due_on ?? null }); done('Answer recorded'); }}>
      {(form) => <><Form.Item name="answer" label="Answer" rules={[required('Answer')]}><Choose options={[{ value: 'accepted', label: 'Accepted' }, { value: 'correction', label: 'Correction requested' }, { value: 'rejected', label: 'Rejected' }]} /></Form.Item>
        <div className="bl-form-row"><Form.Item name="on" label="Date" rules={[required('Date')]}><DateInput what="Date of the answer" max="today" /></Form.Item><Form.Item name="reference" label="Reference number"><Input maxLength={250} /></Form.Item></div>
        <Form.Item noStyle shouldUpdate={(a, b) => a.answer !== b.answer}>{() => { const bad = ['correction', 'rejected'].includes(form.getFieldValue('answer') as string); return <>{bad && <Form.Item name="due_on" label="Correction due" rules={[required('Correction due')]}><DateInput /></Form.Item>}<Form.Item name="note" label={bad ? 'What the plan wants changed' : 'Note'} rules={bad ? [required('What the plan wants changed')] : []}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item></>; }}</Form.Item>
        <Form.Item name="proof" label="Plan’s report"><FileField accept={PROOF_KINDS} /></Form.Item></>}
    </FormDialog>;
    case 'cancel': return <FormDialog<{ reason: string }> title="Cancel this file?" ok="Cancel file" danger onClose={onClose} onSave={async (v) => { await step(f.id, out ? 'cancel' : 'cancel-received', { reason: v.reason }); done('File canceled'); }}><ReasonField /></FormDialog>;
    case 'apply': { const s = view.summary; return <FormDialog<Record<string, never>> title={f.practice ? 'Apply rows from a practice file?' : 'Apply rows'} ok="Apply" onClose={onClose} onSave={async () => { const v = await step(f.id, 'apply', { acknowledgeNotConfirmed: Boolean(f.practice) }); done(v.nothingToDo ? 'Nothing left to apply' : `${count(v.appliedNow ?? 0, 'row')} applied`); }}>
      {f.practice && <Notice of={[{ tone: 'warn', title: 'The plan has not confirmed this file layout' }]} />}<Facts items={[['New members', s.new ?? 0], ['Existing members', s.matched ?? 0], ['Waiting for review', (s.review ?? 0) + (s.invalid ?? 0)]]} />
    </FormDialog>; }
    case 'scope': return <FormDialog<{ scope: string }> title="What the file lists" ok="Save" initial={{ scope: f.scope ?? undefined }} about={f.counts?.scopeReason} onClose={onClose} onSave={async (v) => { await step(f.id, 'scope', { scope: v.scope }); done('Saved'); }}><Form.Item name="scope" label="Lists" rules={[required('Lists')]}><Choose options={[{ value: 'full', label: 'All assigned members', note: 'Creates tasks for missing members' }, { value: 'additions', label: 'New members only' }]} /></Form.Item></FormDialog>;
    case 'proof': return <AddProof view={view} onClose={onClose} />;
    case 'way': return <FormDialog<{ route: SendRoute; reason: string }> title="Approve another submission method" ok="Approve" about={view.route && view.route !== 'not_set' ? `The setup says ${FILE_ROUTES[view.route]}.` : 'The setup names no submission method.'} onClose={onClose} onSave={async (v) => { await act('approve_plan_file_destination', { file_id: f.id, route: v.route, reason: v.reason }); done('Approved'); }}><Form.Item name="route" label="Submission method" rules={[required('Submission method')]}><Choose options={(Object.keys(FILE_ROUTES) as SendRoute[]).filter((r) => r !== view.route).map((value) => ({ value, label: FILE_ROUTES[value] }))} /></Form.Item><ReasonField /></FormDialog>;
    case 'unknown': return <FormDialog<{ send_as: string; reason: string }> title="Set missing populations of focus" ok="Save" about="For this file only. The member records stay unrecorded." onClose={onClose} onSave={async (v) => { await act('decide_unknown_flags', { file_id: f.id, send_as: v.send_as, reason: v.reason }); done('Saved'); }}><Form.Item name="send_as" label="Send as" rules={[required('Send as')]}><Choose options={[{ value: '0', label: 'No' }, { value: 'NA', label: 'Not available' }]} /></Form.Item><ReasonField /></FormDialog>;
    case 'corrected': return <FormDialog<{ earlier?: string }> title="File it corrects" ok="Save" initial={{ earlier: f.previous_file_id ?? undefined }} onClose={onClose} onSave={async (v) => { await act('set_corrected_plan_file', { file_id: f.id, earlier_id: v.earlier ?? null }); done('Saved'); }}><Form.Item name="earlier" label="Earlier file"><Select allowClear loading={earlier.isLoading} notFoundContent={<Nothing title="No earlier files" />} options={(earlier.data?.files ?? []).filter((x) => x.id !== f.id && x.created_at < f.created_at).map((x) => ({ value: x.id, label: `${x.number}, ${formatDate(x.created_at)}, ${x.file_name ?? ''}` }))} /></Form.Item></FormDialog>;
    default: return null;
  }
}

/** Staff upload or email the file themselves; the product records it. */
const staffSend = (route?: string | null) => route === 'portal' || route === 'secure_email';
function SendFile({ view, onClose, onDone, inform }: { view: FileView; onClose: () => void; onDone: () => void; inform: (title: string, content: string) => void }) {
  const { message } = App.useApp(); const f = view.file; const set = view.route && view.route !== 'not_set' ? view.route : undefined; const own = useQuery({ queryKey: ['exchange', 'sends', { file_id: f.id }], queryFn: () => act<{ approvals: Array<{ route: SendRoute }> }>('list_plan_file_sends', { file_id: f.id }) });
  const ok = (r: SendRoute) => (!set || r === set || Boolean(own.data?.approvals.some((a) => a.route === r))) && (r !== 'sftp' || view.connection);
  const routes = (Object.keys(FILE_ROUTES) as SendRoute[]).map((value) => ({ value, label: FILE_ROUTES[value], disabled: !ok(value), note: value === 'sftp' && !view.connection ? 'No connection' : !ok(value) ? 'Needs approval' : undefined }));
  return (
    <FormDialog<{ route: SendRoute; at?: string; reference?: string; proof?: ProofFile }> title={staffSend(set) ? 'Record submission' : 'Send file'} ok={staffSend(set) ? 'Record' : 'Send'} wide initial={{ route: set && ok(set) ? set : undefined }} onClose={onClose} onSave={async (v) => {
      const after = await step(f.id, 'deliver', { route: v.route, reference: v.reference ?? '', ...(v.at ? { at: v.at } : {}), document_ids: v.proof ? [v.proof.id] : [] }); onDone();
      if (after.file.status === 'generated') inform('The file was not sent', 'It stays under Deliveries with the reason and the next try.'); else message.success(after.file.status === 'simulated' ? 'Simulated, not sent' : v.route === 'sftp' ? 'File sent' : 'Submission recorded');
    }}>
      {(form) => <><Facts items={[['File', <span key="f" className="bl-break">{f.file_name}</span>], ['Health plan', f.payer_name], ['Rows', f.row_count]]} />
        <Form.Item noStyle shouldUpdate={(a, b) => a.route !== b.route}>{() => { const byHand = ['portal', 'secure_email'].includes(form.getFieldValue('route') as string); return byHand ? <SentHow routes={routes} /> : <Form.Item name="route" label="Submission method" rules={[required('Submission method')]}><Choose options={routes} /></Form.Item>; }}</Form.Item>
        <Form.Item noStyle shouldUpdate={(a, b) => a.route !== b.route}>{() => (['portal', 'secure_email'].includes(form.getFieldValue('route') as string) ? <Form.Item name="proof" label="Receipt or screenshot"><FileField accept={PROOF_KINDS} /></Form.Item> : null)}</Form.Item></>}
    </FormDialog>
  );
}
