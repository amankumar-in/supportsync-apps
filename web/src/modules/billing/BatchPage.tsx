// One batch: where it stands, the next step, claim by claim what came back, and the files that went out and came in. Follows the batch
// detail of the leading clearinghouses. What can be done now is decided by the server (`can`).
import { App, Button, Form, Input } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatDateTime, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Columns, Facts, Fold, Head, MoreActions, Notice, Page, Section, Side, Stages, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { AckImportDrawer } from './AckImport';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { FILE_KIND, PayerFileDrawer, type PayerFileRow } from './PayerFile';
import { ClaimStatus, count, FormDialog, label, Loaded, Money, NoAccess, paths, ReasonModal, usePickLabel, type ReasonRequest, Sums } from './shared';
import { BatchStatus } from './BatchesPage';
import type { Batch, Transport } from './types';

interface BatchClaim { id: string; claim_id: string; number: string; status: string; payer_decision?: string | null; set_control: string | null; claim_number: string; claim_status: string; total_charge: number | null; payer_claim_number: string | null; member_name: string | null; ack_999_result: string | null; ack_999_at: string | null; clearinghouse_ack_result: string | null; clearinghouse_ack_at: string | null; ack_277_result: string | null; ack_277_at: string | null; errors: string | null }
interface Can { waiting: number; can_send: boolean; can_cancel: boolean; refused: boolean; gate: { go: string; message: string | null } | null; ways: Transport[] }
interface BatchDetail { batch: Batch; claims: BatchClaim[]; hidden: number; can: Can }
interface SendResult { batch: Batch; results: Array<{ file: string; ok: boolean; message: string }> }

export function BatchPage() {
  const { id } = useParams(); const { can } = useMeta(); const query = useBilling<BatchDetail>(['batch', id], id ? `/batches/${id}` : null);
  if (!can('claim.view')) return <Page><NoAccess what="see claim batches" /></Page>;
  return <Page className="bl-ground"><Loaded query={query} rows={10} title="Could not load this batch">{(d) => <BatchView key={d.batch.id} detail={d} />}</Loaded></Page>;
}

/** Where one claim of the batch stands, in one line: the last thing somebody said about it. */
function answerOf(c: BatchClaim): { tone: Tone; words: string; at: string | null } {
  if (c.status === 'rejected') return { tone: 'bad', words: 'Rejected', at: c.ack_277_at ?? c.clearinghouse_ack_at ?? c.ack_999_at };
  if (c.ack_277_result) return { tone: c.status === 'accepted' ? 'good' : 'info', words: c.ack_277_result, at: c.ack_277_at };
  if (c.clearinghouse_ack_result) return { tone: 'info', words: c.clearinghouse_ack_result, at: c.clearinghouse_ack_at };
  if (c.ack_999_result) return { tone: 'info', words: c.status === 'test' ? c.ack_999_result : 'File accepted, claim not answered yet', at: c.ack_999_at };
  return { tone: 'none', words: ({ transmitted: 'No answer yet', drafted: 'Not sent', cancelled: 'Removed, not sent', simulated: 'Simulated, not sent', test: 'Test file only' } as Record<string, string>)[c.status] ?? c.status, at: null };
}

function BatchView({ detail }: { detail: BatchDetail }) {
  const { batch, claims, hidden, can: now } = detail; const { can } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useBillingRefresh(); const pick = usePickLabel();
  const [ask, setAsk] = useState<'uploaded' | 'way' | 'import' | null>(null); const [reason, setReason] = useState<ReasonRequest | null>(null); const [file, setFile] = useState<PayerFileRow | null>(null);
  const files = useQuery({ queryKey: ['billing', 'payer-files', { batch: batch.id }], queryFn: () => act<{ files: PayerFileRow[] }>('list_payer_files', { batch_id: batch.id }) });
  const byHand = (batch.transport ?? 'download') === 'download'; const way = now.ways.find((w) => w.key === (batch.transport ?? 'download')); const status = String(batch.status); const mayOpen = can('billing.submit') || can('billing.post'); const test = batch.usage_indicator !== 'Production'; const partly = Boolean(batch.sent_at) && now.waiting > 0;
  const own = files.data?.files.find((f) => f.source === 'batch'); const rejected = claims.filter((c) => c.status === 'rejected' && c.claim_status === 'rejected'); const others = now.ways.filter((w) => w.key !== (batch.transport ?? 'download'));
  const send = async (reference?: string) => {
    const r = await billingPost<SendResult>(`/batches/${batch.id}/transmit`, reference?.trim() ? { reference: reference.trim() } : {}); refresh();
    if (r.results.every((x) => x.ok)) message.success(byHand ? 'Upload recorded' : 'Batch sent'); else message.warning(r.results.find((x) => !x.ok)!.message);
  };
  const askSend = () => { if (byHand) setAsk('uploaded'); else modal.confirm({ title: `${partly ? 'Send the rest of' : 'Send'} batch ${batch.number}?`, okText: 'Send', content: `${count(now.waiting, 'claim')} to ${label(batch, 'payer_id')}, by ${way?.label.replace(/^./, (c) => c.toLowerCase()) ?? 'its connection'}.${now.gate ? ` ${now.gate.message ?? ''}` : ''}`, onOk: async () => { try { await send(); } catch (e) { message.error((e as Error).message); } } }); };
  const cancel = () => setReason({ title: partly ? 'Remove unsent claims?' : `Cancel batch ${batch.number}?`, okText: partly ? 'Take out claims' : 'Cancel batch', about: `${count(now.waiting, 'claim')} ${now.waiting === 1 ? 'stays' : 'stay'} approved and can be added to a new batch or sent another way.`, onSubmit: async (why) => { await act('cancel_batch', { batch_id: batch.id, reason: why }); refresh(); } });

  const at = status === 'cancelled' || status === 'simulated' ? null : status === 'acknowledged' ? (claims.length && claims.every((c) => ['accepted', 'rejected', 'cancelled'].includes(c.status)) ? 4 : 3) : status === 'rejected' && !now.refused ? 3 : batch.sent_at ? 2 : 1;
  const situations = [
    status === 'cancelled' && { tone: 'info' as const, title: 'Canceled, nothing was sent', why: batch.error },
    status === 'simulated' && { tone: 'warn' as const, title: 'Simulated, not sent', why: `${batch.error ?? ''} The claims stay approved.`.trim() },
    now.refused && { tone: 'bad' as const, title: 'The payer refused this file', why: `${batch.error ?? ''}. Its claims are approved again and can go in a new batch.`, action: <Link to={`${paths.claims}?tab=approved`}><Button size="small">Approved claims</Button></Link> },
    partly && { tone: 'bad' as const, title: `${count(now.waiting, 'claim')} not sent`, why: batch.error }, !partly && !now.refused && status === 'failed' && { tone: 'bad' as const, title: 'The batch was not sent', why: batch.error }, status === 'stopped' && { tone: 'warn' as const, title: 'The batch was not sent', why: batch.error },
    now.can_send && way && !way.ok && { tone: 'warn' as const, title: 'This submission method isn’t ready', why: way.message, action: others.some((w) => w.ok) && <Button size="small" onClick={() => setAsk('way')}>Change submission method</Button> },
    now.can_send && way?.ok && now.gate && status !== 'stopped' && { tone: 'warn' as const, title: now.gate.go === 'simulate' ? 'Sending will be simulated' : 'This batch can’t be sent yet', why: now.gate.message },
    now.can_send && test && { tone: 'warn' as const, title: 'This is a test file', why: 'The payer does not pay it. After the test, the claims stay approved.' },
    now.can_send && byHand && own && { tone: 'info' as const, title: 'Upload this file yourself', why: `Download it, upload it on the website of ${label(batch, 'payer_id')} or your clearinghouse, and then record the upload.`, action: <Button size="small" onClick={() => setFile(own)}>Open file</Button> },
    rejected.length > 0 && { tone: 'bad' as const, title: `${count(rejected.length, 'claim')} rejected`, why: 'Correct each one and send it again.', action: <Link to={`${paths.claims}?tab=rejected&batch=${batch.number}`}><Button size="small">Rejected claims</Button></Link> },
  ];
  const items = [now.can_send && others.length > 0 && !partly && { key: 'way', label: 'Change submission method', onClick: () => setAsk('way') }, can('billing.post') && now.can_send && { key: 'import', label: 'Import acknowledgment', onClick: () => setAsk('import') }, now.can_cancel && { key: 'cancel', danger: true, label: partly ? 'Remove unsent claims' : 'Cancel batch', onClick: cancel }].filter((x) => x !== false);
  return (
    <>
      <Head tab="Batch" back={{ to: paths.batches, label: 'Batches' }} title={`Batch ${batch.number}`} status={<BatchStatus batch={batch} />} about={<>{label(batch, 'payer_id')}</>}
        actions={<><MoreActions items={items} />{now.can_send ? <Button type="primary" disabled={way ? !way.ok : false} onClick={askSend}>{byHand ? 'Record upload' : partly ? 'Send the rest' : 'Send'}</Button> : can('billing.post') && batch.sent_at && !now.refused && <Button onClick={() => setAsk('import')}>Import acknowledgment</Button>}</>} />
      <Notice of={situations} />
      <Sums of={[['Charged', formatMoney(batch.total_charge)], ['Claims', Number(batch.claim_count ?? 0)], Number(batch.accepted_count) > 0 && ['Accepted', batch.accepted_count], Number(batch.rejected_count) > 0 && ['Rejected', batch.rejected_count, 'bad']]}>{at !== null && <Stages label="Batch status" at={at} items={[{ key: 'made', label: 'Created', note: formatDateTime(batch.created_at) }, { key: 'sent', label: 'Submitted', note: batch.sent_at ? formatDateTime(batch.sent_at) : undefined }, { key: 'file', label: 'File read (999)', note: (now.refused ? 'Refused' : batch.ack_999_result) ?? undefined }, { key: 'claims', label: 'Claims answered (277CA)', note: now.refused ? undefined : Number(batch.accepted_count) || Number(batch.rejected_count) ? `${batch.accepted_count ?? 0} accepted, ${batch.rejected_count ?? 0} rejected` : undefined }]} />}</Sums>
      <Columns side={<>
        <Side title="Files">{(files.data?.files ?? []).length ? <ul className="bl-files l-list l-grid l-g12">{files.data!.files.map((f) => <li key={`${f.source}-${f.id}`}>{mayOpen ? <button type="button" onClick={() => setFile(f)}>{FILE_KIND[f.kind] ?? f.kind}</button> : <b>{FILE_KIND[f.kind] ?? f.kind}</b>}<span className="ss-quiet">{f.direction === 'in' ? 'Received' : batch.sent_at ? 'Sent' : 'Created'} {formatDateTime(f.at)}</span>{f.direction === 'in' && <span className={f.attention ? 'bl-attention' : 'ss-quiet'}>{f.result}</span>}</li>)}</ul> : <p className="ss-quiet">{files.isLoading ? 'Loading' : 'None'}</p>}</Side>
        <Side title="Details"><Facts items={[
          ['Submission method', pick('billing_transport', batch.transport)], ['File status', test ? 'Tests' : 'Production'], ['Made by', label(batch, 'created_by', 'The system')], batch.sent_at && ['Sent by', label(batch, 'sent_by', '')], batch.transport_reference && ['Confirmation', <span key="r" className="bl-break">{batch.transport_reference}</span>], batch.ack_ta1_result && !now.refused && ['Envelope (TA1)', batch.ack_ta1_result],
          ['Format', String(batch.file_name ?? '').includes('837I') ? '837I, 005010X223A2' : '837P, 005010X222A1'], ['Interchange number', <span key="i" className="bl-code">{batch.interchange_control ?? 'None'}</span>], ['Group number', <span key="g" className="bl-code">{batch.group_control ?? 'None'}</span>], ['Fingerprint', <span key="f" className="bl-code bl-break">{batch.file_sha256 ?? 'None'}</span>],
        ]} /></Side>
      </>}>
        <Section title="Claims" count={claims.length + hidden}>
          <DataTable<BatchClaim> locale={{ emptyText: 'No claims' }} rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} dataSource={claims} scroll={{ x: 'max-content' }} opens={{ to: (c) => paths.claim(c.claim_id) }} cards={['Member', 'Answer', 'Charged']}
            columns={[
              { title: 'Claim', key: 'c', render: (_, c) => <><b className="ss-keep">{c.claim_number}</b>{c.set_control && <span className="bl-under ss-keep">Transaction {c.set_control}</span>}</> },
              { title: 'Member', key: 'm', render: (_, c) => c.member_name },
              { title: 'Answer', key: 'a', render: (_, c) => { const a = answerOf(c); return <><Status tone={a.tone}>{a.words}</Status>{a.at && <span className="bl-under">{formatDateTime(a.at)}{c.payer_claim_number ? `, payer number ${c.payer_claim_number}` : ''}</span>}{c.errors && c.status !== 'cancelled' && !now.refused && <span className="bl-under bl-needs bl-attention">{c.errors.replace(/^Rejected: /, '')}</span>}</>; } },
              { title: 'Claim status now', key: 's', render: (_, c) => <ClaimStatus claim={{ status: c.claim_status, payer_decision: c.payer_decision }} /> },
              { title: 'Charged', key: 't', align: 'right', render: (_, c) => <Money value={c.total_charge} /> },
            ]} />
          {hidden > 0 && <p className="ss-quiet">{count(hidden, 'more claim')} your role can’t open.</p>}
        </Section>
        <Fold title="History" summary="Batch history"><ActivityTimeline object="billing_batch" id={batch.id} canAdd={can('billing.submit')} /></Fold>
      </Columns>
      <PayerFileDrawer file={file} onClose={() => setFile(null)} />
      <AckImportDrawer open={ask === 'import'} onClose={() => setAsk(null)} />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      {ask === 'uploaded' && <FormDialog<{ reference?: string }> title={`Record the upload of batch ${batch.number}`} ok="Record upload" about={test ? 'Only after you uploaded the test file. The claims stay approved.' : `Only after you uploaded the file. ${count(now.waiting, 'claim')} will be marked as sent.`} onClose={() => setAsk(null)} onSave={(v) => send(v.reference)}>
        <Form.Item name="reference" label="Confirmation number"><Input maxLength={120} /></Form.Item>
      </FormDialog>}
      {ask === 'way' && <FormDialog<{ transport: string }> title="Change submission method" ok="Make new batch" wide disabled={!others.some((w) => w.ok)} about="A new batch is made with the same claims, and this one is canceled. Nothing is sent yet." initial={others.filter((w) => w.ok).length === 1 ? { transport: others.find((w) => w.ok)!.key } : {}} onClose={() => setAsk(null)}
        onSave={async (v) => { const r = await act<{ batch: Batch }>('send_batch_another_way', { batch_id: batch.id, transport: v.transport }); refresh(); void navigate(paths.batch(r.batch.id)); }}>
        <Form.Item name="transport" label="Submission method" rules={[{ required: true, message: 'Submission method is required.' }]}><Choose options={others.map((w) => ({ value: w.key, label: w.label, note: w.message, disabled: !w.ok }))} /></Form.Item>
      </FormDialog>}
    </>
  );
}
