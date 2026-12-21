// One batch: the exact 837P file, sending it (or marking it uploaded by hand), and claim by claim what came back.
import { CloudUploadOutlined, CopyOutlined, DownloadOutlined, EyeOutlined, SendOutlined } from '@ant-design/icons';
import { Alert, App, Breadcrumb, Button, Descriptions, Input, Modal, Space, Table, Tag, Typography } from 'antd';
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
  const unsent = batch.status === 'prepared' || batch.status === 'failed';

  const loadFile = async () => {
    setBusy('file');
    try { const f = await fetchText(`/batches/${batch.id}/file`); setFile(f); return f; }
    catch (e) { message.error(errorText(e)); return null; } finally { setBusy(null); }
  };
  const download = async () => { const f = file ?? await loadFile(); if (f) saveText(batch.file_name ?? `${batch.number}-837P.edi`, f.text); };
  const send = async () => {
    setBusy('send');
    try {
      const r = await billingPost<SendResult>(`/batches/${batch.id}/transmit`, reference.trim() ? { reference: reference.trim() } : {});
      setResults(r.results); setConfirming(false); refresh();
      if (r.results.every((x) => x.ok)) message.success(byHand ? 'Marked as sent. Bring in the 999 when the payer sends it.' : 'Sent. The payer’s acknowledgments will follow.');
      else message.warning('Some files could not be sent. See the results below.');
    } catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const askSend = () => {
    if (byHand) { setConfirming(true); return; }
    modal.confirm({ title: `Send batch ${batch.number} by ${transport?.label ?? 'the connection'}?`, okText: 'Send it', content: `${count(Number(batch.claim_count ?? 0), 'claim')}, ${Number(batch.total_charge ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}. The same file is never sent twice.`, onOk: send });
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
          {canSubmit && batch.file_name && <Button icon={<DownloadOutlined />} loading={busy === 'file'} onClick={() => void download()}>Download the file</Button>}
          {canSubmit && unsent && <Button type="primary" icon={<SendOutlined />} loading={busy === 'send'} onClick={askSend} disabled={transport ? !transport.ok : false}>{byHand ? 'Mark as uploaded' : 'Send'}</Button>}
          {!unsent && can('billing.post') && <Button icon={<CloudUploadOutlined />} onClick={() => setImporting(true)}>Bring in a 999 or 277CA</Button>}
        </Space>
      )}
    >
      <Breadcrumb className="ss-gap-bottom" items={[{ title: <Link to={paths.batches}>Batches and payer files</Link> }, { title: batch.number }]} />
      {batch.usage_indicator !== 'Production' && (batch.status === 'prepared' || batch.status === 'test_sent') && <Alert type="warning" showIcon className="ss-gap-bottom" title="This is a test file (ISA15 = T)" description="Sending it records a test only. The claims stay approved and go to the payer in a production batch, after an administrator switches files to production in Billing setup, under Connections." />}
      {batch.status === 'prepared' && byHand && <Alert type="info" showIcon className="ss-gap-bottom" title="Next: download the file and upload it at the payer’s or clearinghouse’s approved upload point" description="Then come back and mark the batch as uploaded. If the upload gives you a confirmation number, enter it." />}
      {batch.status === 'prepared' && !byHand && transport && !transport.ok && <Alert type="warning" showIcon className="ss-gap-bottom" title={transport.message} />}
      {batch.status === 'failed' && <Alert type="error" showIcon className="ss-gap-bottom" title="This batch could not be sent" description={<span>{batch.error} The file is unchanged and can be sent again, or downloaded and uploaded by hand.</span>} />}
      {batch.status === 'transmitted' && <Alert type="info" showIcon className="ss-gap-bottom" title="Sent. Waiting for the payer’s file acknowledgment (999)" description="When it arrives, bring it in here or on the Batches screen; it is matched to this batch by its control numbers." />}
      {results && <Alert type={results.every((r) => r.ok) ? 'success' : 'warning'} showIcon closable onClose={() => setResults(null)} className="ss-gap-bottom" title="Send results" description={<ul className="bl-plain-list">{results.map((r) => <li key={r.file}><span className="bl-code">{r.file}</span>: {r.message}</li>)}</ul>} />}

      <div className="bl-tiles">
        <div className="bl-tile"><span className="bl-tile-label">Claims</span><span className="bl-tile-value">{batch.claim_count ?? submissions.length}</span></div>
        <div className="bl-tile"><span className="bl-tile-label">Total charge</span><span className="bl-tile-value"><Money value={batch.total_charge} /></span></div>
        <div className="bl-tile"><span className="bl-tile-label">Accepted for processing</span><span className="bl-tile-value">{accepted}</span></div>
        <div className={`bl-tile${rejected ? ' bl-tile-bad' : ''}`}><span className="bl-tile-label">Rejected</span><span className="bl-tile-value">{rejected}</span>{rejected > 0 && <Link to={`${paths.claims}?show=rejected`}>Work the rejections</Link>}</div>
      </div>

      <Descriptions size="small" bordered column={{ xs: 1, sm: 2, lg: 3 }} className="ss-gap-bottom" title="The file">
        <Descriptions.Item label="File name"><span className="bl-code">{batch.file_name ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Fingerprint (SHA-256)"><span className="bl-code bl-break">{batch.file_sha256 ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Format">837 professional, 005010X222A1</Descriptions.Item>
        <Descriptions.Item label="Interchange control (ISA13)"><span className="bl-code">{batch.interchange_control ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Group control (GS06)"><span className="bl-code">{batch.group_control ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Test or production"><TestModeTag mode={batch.usage_indicator} /></Descriptions.Item>
        <Descriptions.Item label="How it travels"><PickTag list="billing_transport" value={batch.transport} /></Descriptions.Item>
        <Descriptions.Item label="Prepared">{formatDateTime(batch.created_at)} · {label(batch, 'owner_id', label(batch, 'created_by', ''))}</Descriptions.Item>
        <Descriptions.Item label="Sent">{batch.sent_at ? `${formatDateTime(batch.sent_at)} · ${label(batch, 'sent_by', '')}` : 'Not sent'}</Descriptions.Item>
        <Descriptions.Item label="Reference from the connection">{batch.transport_reference ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="999 result">{batch.ack_999_result ?? '—'}</Descriptions.Item>
      </Descriptions>

      {canSubmit && batch.file_name && (
        <div className="bl-stack ss-gap-bottom">
          {!file ? <Button icon={<EyeOutlined />} loading={busy === 'file'} onClick={() => void loadFile()}>Show the file</Button> : (
            <>
              <Space wrap>
                <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(file.text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button>
                <Button size="small" onClick={() => setFile(null)}>Hide the file</Button>
                {file.sha256 && file.sha256 !== batch.file_sha256 && <Tag color="red">Fingerprint does not match</Tag>}
              </Space>
              <pre className="bl-pre">{file.text.replace(/~/g, '~\n')}</pre>
            </>
          )}
          <Typography.Text type="secondary">Downloading or showing the file is logged, because it contains health information.</Typography.Text>
        </div>
      )}

      <Typography.Title level={5}>Claims in this batch</Typography.Title>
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
        <Table
          className="bl-table" size="small" rowKey="id" pagination={false} dataSource={submissions} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Claim', key: 'c', render: (_, s) => <Link to={paths.claim(s.claim_id)}>{claimOf.get(s.claim_id)?.number ?? 'Open'}</Link> },
            { title: 'Member', key: 'm', render: (_, s) => (claimOf.get(s.claim_id) ? label(claimOf.get(s.claim_id)!, 'member_id') : '—') },
            { title: 'Claim status now', key: 'cs', render: (_, s) => (claimOf.get(s.claim_id) ? <PickTag list="claim_status" value={claimOf.get(s.claim_id)!.status} /> : '—') },
            { title: 'Charge', key: 'amt', align: 'right', render: (_, s) => <Money value={claimOf.get(s.claim_id)?.total_charge} /> },
            { title: 'Submission', dataIndex: 'number' },
            { title: 'Status', key: 's', render: (_, s) => <PickTag list="submission_status" value={s.status} /> },
            { title: 'Transaction (ST02)', key: 'st', render: (_, s) => <span className="bl-code">{s.set_control ?? '—'}</span> },
            { title: '999', key: '999', render: (_, s) => (s.ack_999_result ? <span>{s.ack_999_result} <span className="bl-hint">{formatDateTime(s.ack_999_at)}</span></span> : <span className="ss-empty">—</span>) },
            { title: '277CA', key: '277', render: (_, s) => (s.ack_277_result ? <span>{s.ack_277_result} <span className="bl-hint">{formatDateTime(s.ack_277_at)}</span></span> : <span className="ss-empty">—</span>) },
            { title: 'Problem', key: 'e', render: (_, s) => (s.errors ? <Typography.Text type="danger">{s.errors}</Typography.Text> : <span className="ss-empty">—</span>) },
          ]}
        />
      )}

      <Typography.Title level={5} className="ss-gap-top">History</Typography.Title>
      <ActivityTimeline object="billing_batch" id={batch.id} canAdd={canSubmit} />

      <Modal open={confirming} title={`Mark batch ${batch.number} as uploaded`} okText="Mark as uploaded" okButtonProps={{ loading: busy === 'send' }} onOk={() => void send()} onCancel={() => setConfirming(false)} destroyOnHidden>
        <div className="bl-stack">
          <Typography.Paragraph>Only do this after the file was uploaded at the payer’s or clearinghouse’s approved upload point. The claims move to “Sent” and wait for the payer’s acknowledgments.</Typography.Paragraph>
          <Input placeholder="Confirmation number from the upload (optional)" aria-label="Confirmation number" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
        </div>
      </Modal>
      <AckImportDrawer open={importing} onClose={() => setImporting(false)} />
    </BillingPage>
  );
}
