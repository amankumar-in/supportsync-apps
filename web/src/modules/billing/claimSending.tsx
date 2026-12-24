// What went to the payer and what came back: every submission with its file and answers, and every status inquiry with its messages.
import { App, Button, Modal } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Facts, Fold, Folds, Section, Status, type Tone } from '../../ui/Page';
import { ProofLink } from '../planforms/ProofFields';
import { WAY_LABEL } from './claimShared';
import { fetchText, useBilling } from './data';
import { errorText, label, LoadError, paths, PickTag, saveText } from './shared';
import type { Claim, Submission } from './types';

/** The last answer to a submission, in words. */
const answerOf = (s: Submission) => (s.answered_on ? `${s.status === 'rejected' ? 'Rejected' : 'Accepted'} ${formatDate(s.answered_on)}` : s.ack_277_at ? `${/reject/i.test(String(s.ack_277_result)) || s.status === 'rejected' ? 'Rejected' : 'Accepted'} ${formatDate(s.ack_277_at)}` : s.ack_999_at ? `File ${/reject/i.test(String(s.ack_999_result)) ? 'rejected' : 'received'} ${formatDate(s.ack_999_at)}` : s.sent_at && s.status !== 'withdrawn' ? 'Waiting' : 'None');

/** Where a submission stands. The words of the electronic answers (999, 277CA) are left out for what staff sent themselves. */
const HAND: Record<string, { tone: Tone; word: string }> = { received: { tone: 'info', word: 'Sent' }, transmitted: { tone: 'info', word: 'Sent' }, accepted: { tone: 'good', word: 'Accepted for processing' } };
export function SubmissionStatus({ of: s }: { of: Submission }) { const hand = s.transport === 'manual' ? HAND[String(s.status)] : undefined; return hand ? <Status tone={hand.tone}>{hand.word}</Status> : <PickTag list="submission_status" value={s.status} />; }

export function Submissions({ submissions }: { submissions: Submission[] }) {
  const [open, setOpen] = useState<Submission | null>(null);
  return (
    <Section title="Submissions" count={submissions.length || undefined}>
      {submissions.length ? <DataTable<Submission> scroll={{ x: 'max-content' }} opens={{ run: setOpen }} size="small" rowKey="id" pagination={false} dataSource={submissions} cards={['Status', 'Sent', 'Answer']} columns={[
        { title: 'Submission', key: 'n', render: (_, s) => <b>{s.number}</b> }, { title: 'Status', key: 'st', render: (_, s) => <SubmissionStatus of={s} /> }, { title: 'How', key: 'r', render: (_, s) => WAY_LABEL[String(s.route)] ?? '' },
        { title: 'Sent', key: 'sent', render: (_, s) => (s.sent_at ? <>{formatDateTime(s.sent_at)}{label(s, 'sent_by', '') && `, ${label(s, 'sent_by', '')}`}</> : 'Not sent') }, { title: 'Answer', key: 'a', render: (_, s) => answerOf(s) },
      ]} /> : <p className="ss-quiet">Not sent yet</p>}
      {open && <SubmissionDialog submission={open} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function SubmissionDialog({ submission: s, onClose }: { submission: Submission; onClose: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const hand = s.transport === 'manual'; const typed = useBilling<{ data: { fields?: Array<{ item: string; label: string; value: string | null }>; lines?: Array<Record<string, unknown>> } }>(['submission-copy', s.id], `/submissions/${s.id}/copy`, { enabled: hand && s.route === 'portal' }); const [busy, setBusy] = useState(false);
  const download = async () => { setBusy(true); try { const { text } = await fetchText(`/submissions/${s.id}/file`); saveText(s.file_name ?? `${s.number}.txt`, text); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={`Submission ${s.number}`} width={640} onCancel={onClose} footer={<div className="bl-dialog-foot"><span />{hand && s.route === 'paper' && <Button onClick={() => navigate(`${paths.claims}/print?submission=${s.id}`)}>Print copy</Button>}{!hand && s.file_name && can('billing.submit') && <Button loading={busy} onClick={() => void download()}>Download file</Button>}<Button onClick={onClose}>Close</Button></div>}>
      <Facts items={[
        ['Status', <SubmissionStatus key="s" of={s} />], ['How', WAY_LABEL[String(s.route)] ?? ''], s.sent_at && ['Sent', `${formatDateTime(s.sent_at)}${label(s, 'sent_by', '') ? `, ${label(s, 'sent_by', '')}` : ''}`], s.batch_record_id && ['Batch', <Link key="b" to={paths.batch(s.batch_record_id)}>{s.batch_id}</Link>],
        s.portal_confirmation && ['Confirmation', s.portal_confirmation], s.proof_document_id && ['Proof of sending', <ProofLink key="p" id={s.proof_document_id} />], s.answered_on && ['Payer’s answer', <>{answerOf(s)}{s.answer_document_id && <ProofLink id={s.answer_document_id} label="File" />}</>],
        s.clearinghouse_ack_at && ['Clearinghouse', `${s.clearinghouse_ack_result ?? ''}, ${formatDateTime(s.clearinghouse_ack_at)}`], s.ack_999_at && ['File acknowledgment (999)', `${s.ack_999_result ?? ''}, ${formatDateTime(s.ack_999_at)}`], s.ack_277_at && ['Claim acknowledgment (277CA)', `${s.ack_277_result ?? ''}, ${formatDateTime(s.ack_277_at)}`], s.errors && ['Reason', s.errors],
        s.interchange_control && ['Control numbers', <span key="c" className="bl-code">{s.interchange_control} / {s.group_control} / {s.set_control}</span>], !hand && s.file_name && ['File', <span key="f" className="bl-code">{s.file_name}</span>], s.file_sha256 && ['Fingerprint (SHA-256)', <span key="h" className="bl-code bl-wrap-any">{s.file_sha256}</span>],
      ]} />
      {typed.data?.data.fields && <Folds><Fold title="Submitted values"><Facts items={[...typed.data.data.fields.map((f): [string, string] => [`${f.item} ${f.label}`, f.value ?? '']), ...(typed.data.data.lines ?? []).filter((l) => l['24D_procedure']).map((l): [string, string] => [`24 Service line ${String(l.line)}`, `${String(l['24A_from'])}, ${[l['24D_procedure'], ...((l['24D_modifiers'] as string[] | undefined) ?? [])].join(' ')}, ${String(l['24G_units'])} units, $${String(l['24F_charges'])}`])]} /></Fold></Folds>}
    </Modal>
  );
}

const TONE: Record<string, Tone> = { paid: 'good', denied: 'bad', problem: 'bad', waiting: 'info' };
/** Every claim status inquiry (276/277), newest first, with the exact messages. */
export function StatusChecks({ claim }: { claim: Claim }) {
  const list = useRecords('claim_status_inquiry', { filters: [{ field: 'claim_id', op: 'eq', value: claim.id }], sort: [{ field: 'sent_at', dir: 'desc' }], pageSize: 50 }); const [open, setOpen] = useState<RecordRow | null>(null); const rows = (list.data?.records ?? []) as RecordRow[];
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load status checks" />;
  if (!list.isLoading && !rows.length) return null;
  return (
    <Section title="Status checks" count={rows.length}>
      <DataTable<RecordRow> scroll={{ x: 'max-content' }} opens={{ run: setOpen }} size="small" rowKey="id" loading={list.isLoading} dataSource={rows} pagination={false} cards={['Answer', 'Payer claim number']} columns={[
        { title: 'Asked', key: 'at', render: (_, r) => <b>{formatDateTime(String(r.sent_at))}</b> }, { title: 'Answer', key: 'sum', render: (_, r) => <><Status tone={TONE[String(r.tone)] ?? 'none'}>{String(r.summary ?? 'No answer')}</Status>{r.source === 'simulator' && ' Practice answer'}</> }, { title: 'Payer claim number', key: 'pcn', render: (_, r) => <span className="bl-code">{String(r.payer_claim_number ?? 'None')}</span> },
      ]} />
      {open && <Modal open title={`Status check ${String(open.number ?? '')}`} width={640} onCancel={() => setOpen(null)} footer={<div className="bl-dialog-foot"><span /><Button onClick={() => setOpen(null)}>Close</Button></div>}>
        <Facts items={[['Asked', formatDateTime(String(open.sent_at))], ['Payer responded', formatDateTime(open.answered_at as string | null)], ['Answer', String(open.summary ?? 'No answer')], ['Codes', <span key="c" className="bl-code">{[open.category, open.status_code].filter(Boolean).join(':') || 'None'}</span>], ['Payer claim number', String(open.payer_claim_number ?? 'None')]]} />
        <Folds><Fold title="Request (276)"><pre className="bl-pre">{String(open.request_x12 ?? '')}</pre></Fold>{open.response_x12 ? <Fold title="Answer (277)"><pre className="bl-pre">{String(open.response_x12)}</pre></Fold> : null}</Folds>
      </Modal>}
    </Section>
  );
}
