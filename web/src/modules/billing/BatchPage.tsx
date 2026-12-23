// One batch: the exact 837P file, sending it (or marking it uploaded by hand), and claim by claim what came back.
import { CloudUploadOutlined, CopyOutlined, DownloadOutlined, EyeOutlined, SendOutlined } from '@ant-design/icons';
import { Alert, App, Breadcrumb, Button, Descriptions, Input, Modal, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { AckImportDrawer } from './AckImport';
import { billingPost, fetchText, useBilling, useBillingRefresh, useSettings } from './data';
import { BillingPage, copyText, count, errorText, label, Loaded, Money, NoAccess, paths, PickTag, saveText, TestModeTag, usePhone } from './shared';
import type { Batch, Claim, Submission } from './types';
import { DataTable } from '../../platform/DataTable';

interface BatchDetail { batch: Batch; submissions: Submission[] }
interface SendResult { batch: Batch; results: Array<{ file: string; ok: boolean; message: string }> }

export function BatchPage() {
  const { id } = useParams();
  const { can } = useMeta();
  const query = useBilling<BatchDetail>(['batch', id], id ? `/batches/${id}` : null);
  if (!can('claim.view')) return <BillingPage title="Batch"><NoAccess what="see claim batches" /></BillingPage>;
  return <Loaded query={query} rows={10} title="Could not load this batch">{(d) => <BatchView key={d.batch.id} detail={d} />}</Loaded>;
}

function BatchView({ detail }: { detail: BatchDetail }) {
  const { batch, submissions } = detail;
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const settings = useSettings();
  const [file, setFile] = useState<{ text: string; sha256: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState<SendResult['results'] | null>(null);
  const canSubmit = can('billing.submit');
  // Claim numbers, members and current status for the claims in this batch.
  const claimRows = useRecords('claim', { filters: [{ field: 'batch_id', op: 'eq', value: batch.number }], pageSize: 500 });
  const claimOf = new Map(((claimRows.data?.records ?? []) as Claim[]).map((c) => [c.id, c]));
  const transport = settings.data?.transports.find((t) => t.key === (batch.transport ?? 'download'));
  const byHand = (batch.transport ?? 'download') === 'download';
  const unsent = ['prepared', 'failed', 'stopped'].includes(String(batch.status));

  const loadFile = async () => {
    setBusy('file');
    try { const f = await fetchText(`/batches/${batch.id}/file`); setFile(f); return f; }
    catch (e) { message.error(errorText(e)); return null; } finally { setBusy(null); }
  };
  const download = async () => { const f = file ?? await loadFile(); if (f) saveText(batch.file_name ?? `${batch.number}.edi`, f.text); };
  const send = async () => {
    setBusy('send');
    try {
      const r = await billingPost<SendResult>(`/batches/${batch.id}/transmit`, reference.trim() ? { reference: reference.trim() } : {});
      setResults(r.results); setConfirming(false); refresh();
      if (r.results.every((x) => x.ok)) message.success(byHand ? 'Marked as uploaded' : 'Batch sent');
      else message.warning('Some files were not sent. See the send results.');
    } catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const askSend = () => {
    if (byHand) { setConfirming(true); return; }
    modal.confirm({ title: `Send batch ${batch.number} by ${transport?.label ?? 'the connection'}?`, okText: 'Send', content: `${count(Number(batch.claim_count ?? 0), 'claim')} · ${Number(batch.total_charge ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}`, onOk: send });
  };

  const accepted = submissions.filter((s) => s.status === 'accepted').length;
  const rejected = submissions.filter((s) => s.status === 'rejected').length;

  return (
    <BillingPage
      wide
      title={<span className="bl-row">Batch {batch.number} <PickTag list="billing_batch_status" value={batch.status} /><TestModeTag mode={batch.usage_indicator} /></span>}
      about={<span>{label(batch, 'payer_id')} · {count(Number(batch.claim_count ?? 0), 'claim')} · <Money value={batch.total_charge} /></span>}
      actions={(
        <Space wrap>
          {canSubmit && batch.file_name && <Button icon={<DownloadOutlined />} loading={busy === 'file'} onClick={() => void download()}>Download file</Button>}
          {canSubmit && unsent && <Button type="primary" icon={<SendOutlined />} loading={busy === 'send'} onClick={askSend} disabled={transport ? !transport.ok : false}>{byHand ? 'Mark as uploaded' : 'Send'}</Button>}
          {!unsent && can('billing.post') && <Button icon={<CloudUploadOutlined />} onClick={() => setImporting(true)}>Import acknowledgment</Button>}
        </Space>
      )}
    >
      <Breadcrumb className="ss-gap-bottom" items={[{ title: <Link to={paths.batches}>Batches</Link> }, { title: batch.number }]} />
      {batch.usage_indicator !== 'Production' && (batch.status === 'prepared' || batch.status === 'test_sent') && <Alert type="warning" showIcon className="ss-gap-bottom" title="Test file (ISA15 = T)" description="Sending records a test only. The claims stay approved until an administrator switches to production in Billing setup, under Connections." />}
      {batch.status === 'prepared' && !byHand && transport && !transport.ok && <Alert type="warning" showIcon className="ss-gap-bottom" title={transport.message} />}
      {['stopped', 'simulated'].includes(String(batch.status)) && <Alert type="warning" showIcon className="ss-gap-bottom" title={batch.status === 'simulated' ? 'Simulated, not sent' : 'Stopped, not sent'} description={batch.error} />}
      {batch.status === 'failed' && <Alert type="error" showIcon className="ss-gap-bottom" title="Batch failed" description={batch.error} />}
      {batch.status === 'transmitted' && <Alert type="info" showIcon className="ss-gap-bottom" title="Awaiting 999 acknowledgment" />}
      {results && <Alert type={results.every((r) => r.ok) ? 'success' : 'warning'} showIcon closable onClose={() => setResults(null)} className="ss-gap-bottom" title="Send results" description={<ul className="bl-plain-list">{results.map((r) => <li key={r.file}><span className="bl-code">{r.file}</span>: {r.message}</li>)}</ul>} />}

      <div className="bl-tiles">
        <div className="bl-tile"><span className="bl-tile-label">Claims</span><span className="bl-tile-value">{batch.claim_count ?? submissions.length}</span></div>
        <div className="bl-tile"><span className="bl-tile-label">Total charge</span><span className="bl-tile-value"><Money value={batch.total_charge} /></span></div>
        <div className="bl-tile"><span className="bl-tile-label">Accepted</span><span className="bl-tile-value">{accepted}</span></div>
        <div className={`bl-tile${rejected ? ' bl-tile-bad' : ''}`}><span className="bl-tile-label">Rejected</span><span className="bl-tile-value">{rejected}</span>{rejected > 0 && <Link to={`${paths.claims}?show=rejected`}>View rejected claims</Link>}</div>
      </div>

      <Descriptions size="small" bordered column={{ xs: 1, sm: 2, lg: 3 }} className="ss-gap-bottom" title="File">
        <Descriptions.Item label="File name"><span className="bl-code">{batch.file_name ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Fingerprint (SHA-256)"><span className="bl-code bl-break">{batch.file_sha256 ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Format">{String(batch.file_name ?? '').includes('837I') ? '837 institutional, 005010X223A2' : '837 professional, 005010X222A1'}</Descriptions.Item>
        <Descriptions.Item label="Interchange control (ISA13)"><span className="bl-code">{batch.interchange_control ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Group control (GS06)"><span className="bl-code">{batch.group_control ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Mode"><TestModeTag mode={batch.usage_indicator} /></Descriptions.Item>
        <Descriptions.Item label="Submission method"><PickTag list="billing_transport" value={batch.transport} /></Descriptions.Item>
        <Descriptions.Item label="Prepared">{formatDateTime(batch.created_at)} · {label(batch, 'owner_id', label(batch, 'created_by', ''))}</Descriptions.Item>
        <Descriptions.Item label="Submitted">{batch.sent_at ? `${formatDateTime(batch.sent_at)} · ${label(batch, 'sent_by', '')}` : 'Not submitted'}</Descriptions.Item>
        <Descriptions.Item label="Transport reference">{batch.transport_reference ?? '—'}</Descriptions.Item>
        {batch.ack_ta1_result && <Descriptions.Item label="Envelope (TA1)">{batch.ack_ta1_result}</Descriptions.Item>}
        <Descriptions.Item label="999 acknowledgment">{batch.ack_999_result ?? '—'}</Descriptions.Item>
      </Descriptions>

      {canSubmit && batch.file_name && (
        <div className="bl-stack ss-gap-bottom">
          {!file ? <Button icon={<EyeOutlined />} loading={busy === 'file'} onClick={() => void loadFile()}>Show file</Button> : (
            <>
              <Space wrap>
                <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(file.text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button>
                <Button size="small" onClick={() => setFile(null)}>Hide file</Button>
                {file.sha256 && file.sha256 !== batch.file_sha256 && <Tag color="red">Fingerprint mismatch</Tag>}
              </Space>
              <pre className="bl-pre">{file.text.replace(/~/g, '~\n')}</pre>
            </>
          )}
          <Typography.Text type="secondary">Viewing or downloading the file is logged because it contains health information.</Typography.Text>
        </div>
      )}

      <Typography.Title level={5}>Claims in batch</Typography.Title>
      {phone ? (
        <div className="bl-card-list">
          {submissions.map((s) => (
            <Link key={s.id} to={paths.claim(s.claim_id)} className="bl-card-item">
              <div className="bl-card-item-head"><Typography.Text strong>{claimOf.get(s.claim_id)?.number ?? s.number}</Typography.Text><PickTag list="submission_status" value={s.status} /></div>
              <span>{claimOf.get(s.claim_id) ? label(claimOf.get(s.claim_id)!, 'member_id') : ''}</span>
              <span className="bl-hint">Transaction {s.set_control ?? '—'}{s.ack_277_result ? ` · 277CA: ${s.ack_277_result}` : ''}</span>
              {s.errors && <Typography.Text type="danger">{s.errors}</Typography.Text>}
            </Link>
          ))}
        </div>
      ) : (
        <DataTable opens={{ to: (s) => paths.claim(s.claim_id) }}
          className="bl-table" size="small" rowKey="id" pagination={false} dataSource={submissions} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Claim', key: 'c', render: (_, s) => <Link to={paths.claim(s.claim_id)} className="ss-row-link">{claimOf.get(s.claim_id)?.number ?? 'Open'}</Link> },
            { title: 'Member', key: 'm', render: (_, s) => (claimOf.get(s.claim_id) ? label(claimOf.get(s.claim_id)!, 'member_id') : '—') },
            { title: 'Claim status', key: 'cs', render: (_, s) => (claimOf.get(s.claim_id) ? <PickTag list="claim_status" value={claimOf.get(s.claim_id)!.status} /> : '—') },
            { title: 'Charge', key: 'amt', align: 'right', render: (_, s) => <Money value={claimOf.get(s.claim_id)?.total_charge} /> },
            { title: 'Submission', dataIndex: 'number' },
            { title: 'Status', key: 's', render: (_, s) => <PickTag list="submission_status" value={s.status} /> },
            { title: 'Transaction (ST02)', key: 'st', render: (_, s) => <span className="bl-code">{s.set_control ?? '—'}</span> },
            { title: '999', key: '999', render: (_, s) => (s.ack_999_result ? <span>{s.ack_999_result} <span className="bl-hint">{formatDateTime(s.ack_999_at)}</span></span> : <span className="ss-empty">—</span>) },
            { title: '277CA', key: '277', render: (_, s) => (s.ack_277_result ? <span>{s.ack_277_result} <span className="bl-hint">{formatDateTime(s.ack_277_at)}</span></span> : <span className="ss-empty">—</span>) },
            { title: 'Errors', key: 'e', render: (_, s) => (s.errors ? <Typography.Text type="danger">{s.errors}</Typography.Text> : <span className="ss-empty">—</span>) },
          ]}
        />
      )}

      <Typography.Title level={5} className="ss-gap-top">History</Typography.Title>
      <ActivityTimeline object="billing_batch" id={batch.id} canAdd={canSubmit} />

      <Modal open={confirming} title={`Mark batch ${batch.number} as uploaded`} okText="Mark as uploaded" okButtonProps={{ loading: busy === 'send' }} onOk={() => void send()} onCancel={() => setConfirming(false)} destroyOnHidden>
        <div className="bl-stack">
          <Typography.Paragraph>Mark the batch as uploaded only after you upload the file to the payer or clearinghouse.</Typography.Paragraph>
          <Input placeholder="Confirmation number (optional)" aria-label="Confirmation number" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
        </div>
      </Modal>
      <AckImportDrawer open={importing} onClose={() => setImporting(false)} />
    </BillingPage>
  );
}
