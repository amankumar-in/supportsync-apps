// Add a remittance three ways: upload the payer's file, paste its text, or type in a paper remittance.
import { CheckCircleFilled, FileTextOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, Button, Descriptions, Drawer, Input, Radio, Result, Segmented, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { importEdi, parseEdi, useBillingRefresh, useSettings } from './data';
import { RemitManual } from './RemitManual';
import { KIND_WORDS, METHODS, sum, type ParsedRemit } from './remitShared';
import { Money, count, errorText, paths, readFileText, usePhone } from './shared';
import type { EdiImportResult } from './types';
import { DataTable } from '../../platform/DataTable';

type Mode = 'file' | 'paste' | 'hand';

function Preview({ remit }: { remit: ParsedRemit }) {
  const lines = remit.claims.reduce((n, c) => n + Math.max(1, c.services.length), 0);
  return (
    <div className="bl-rem-preview">
      <Descriptions
        size="small" column={{ xs: 1, sm: 2 }} colon={false}
        items={[
          { key: 'payer', label: 'From', children: remit.payer.name ?? 'Unknown payer' },
          { key: 'amount', label: 'Payment', children: <Money value={remit.payment.amount} strong /> },
          { key: 'date', label: 'Payment date', children: formatDate(remit.payment.date) || '—' },
          { key: 'trace', label: 'Check or trace number', children: <span className="bl-code">{remit.payment.trace ?? '—'}</span> },
          { key: 'method', label: 'Method', children: METHODS[remit.payment.method] ?? remit.payment.method },
          { key: 'claims', label: 'Contents', children: `${count(remit.claims.length, 'claim')} · ${count(lines, 'line')}` },
        ]}
      />
      {!remit.balanced && <Alert type="warning" showIcon className="ss-gap-top" title="Out of balance" description="Nothing is posted until a person reviews it." />}
      {remit.issues.map((issue) => <Alert key={issue} type="warning" showIcon className="ss-gap-top" title={issue} />)}
      <DataTable opens={null}
        className="ss-gap-top" size="small" rowKey={(c) => `${c.patientControlNumber}-${c.payerClaimNumber}`} pagination={false} scroll={{ x: 'max-content' }} dataSource={remit.claims}
        columns={[
          { title: 'Claim', render: (_, c) => <span className="bl-code">{c.patientControlNumber || '—'}</span> },
          { title: 'Member', render: (_, c) => [c.patient?.lastName, c.patient?.firstName].filter(Boolean).join(', ') || '—' },
          { title: 'Lines', align: 'right', render: (_, c) => c.services.length || 1 },
          { title: 'Billed', align: 'right', render: (_, c) => <Money value={c.charge} /> },
          { title: 'Paid', align: 'right', render: (_, c) => <Money value={c.paid} strong /> },
          { title: 'Result', render: (_, c) => (c.status === '22' ? <Tag color="red" variant="filled">Reversed</Tag> : c.status === '4' || (c.paid === 0 && c.charge !== 0) ? <Tag color="red" variant="filled">Denied</Tag> : c.paid < c.charge ? <Tag color="gold" variant="filled">Partially paid</Tag> : <Tag color="green" variant="filled">Paid</Tag>) },
        ]}
      />
      {remit.providerAdjustments.length > 0 && (
        <Typography.Paragraph type="secondary" className="ss-gap-top">
          Provider-level adjustments: {remit.providerAdjustments.length} · <Money value={sum(remit.providerAdjustments.map((a) => a.amount))} />
        </Typography.Paragraph>
      )}
    </div>
  );
}

function FromFile({ mode, onDone }: { mode: 'file' | 'paste'; onDone: () => void }) {
  const refresh = useBillingRefresh();
  const settings = useSettings();
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [parsed, setParsed] = useState<ParsedRemit[] | null>(null);
  const [otherKind, setOtherKind] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [postChoice, setPostChoice] = useState<boolean | null>(null);
  const [result, setResult] = useState<EdiImportResult | null>(null);
  const postNow = postChoice ?? false;

  const clear = () => { setParsed(null); setOtherKind(null); setError(null); setDuplicate(null); setResult(null); };
  const read = async (content: string, name?: string) => {
    clear(); setText(content); setFileName(name);
    if (content.trim().length < 20) { setError('Not a valid 835 file. An 835 starts with “ISA”.'); return; }
    setBusy(true);
    try {
      const answer = await parseEdi(content);
      if (answer.kind === '835') setParsed(answer.parsed as ParsedRemit[]);
      else setOtherKind(answer.kind);
    } catch (e) { setError(errorText(e, 'Could not read file.')); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(null); setDuplicate(null);
    try {
      const answer = await importEdi(text, fileName, postNow);
      setResult(answer); refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setDuplicate(e.message);
      else setError(errorText(e, 'Could not save file.'));
    } finally { setBusy(false); }
  };

  if (result) {
    const remits = result.summary.remittances ?? [];
    return (
      <Result
        status="success" icon={<CheckCircleFilled />} title={remits.length === 1 ? `Remittance ${remits[0]!.number} saved` : `${count(remits.length, 'remittance')} saved`}
        subTitle={`Payer file ${result.file.number}`}
        extra={<Button onClick={() => { clear(); setText(''); setFileName(undefined); }}>Add another</Button>}
      >
        <div className="bl-stack-tight">
          {remits.map((r) => (
            <div className="bl-card-item" key={r.remittanceId}>
              <div className="bl-card-item-head"><Link to={paths.remittance(r.remittanceId)} className="ss-row-link" onClick={onDone}>{r.number}</Link><Money value={r.payment.amount} strong /></div>
              <span>{r.message}</span>
              <span className="bl-hint">
                {[r.posted ? `${count(r.posted, 'line')} posted` : 'None posted', r.unmatched ? `${count(r.unmatched, 'line')} unmatched` : '', r.denials ? `${count(r.denials, 'denial')} sent to Denials and follow-up` : '', r.underpayments ? `${count(r.underpayments, 'underpayment')} sent to Denials and follow-up` : '', !r.balanced ? 'Out of balance' : ''].filter(Boolean).join(' · ')}
              </span>
              <Link to={paths.remittance(r.remittanceId)} onClick={onDone}>{r.posted && !r.unmatched ? 'Open' : 'Review and post'}</Link>
            </div>
          ))}
        </div>
      </Result>
    );
  }

  return (
    <div className="bl-stack">
      {mode === 'file' ? (
        <Upload.Dragger accept=".edi,.txt,.835,.x12,.era,text/plain" multiple={false} showUploadList={false} beforeUpload={(file) => { void readFileText(file).then((content) => read(content, file.name)).catch((e) => setError(errorText(e))); return false; }}>
          <p className="ant-upload-drag-icon"><InboxOutlined /></p>
          <p className="ant-upload-text">{fileName ? fileName : 'Drop an 835 file here, or select a file'}</p>
        </Upload.Dragger>
      ) : (
        <div className="bl-drop">
          <Input.TextArea className="bl-paste" rows={8} aria-label="Text of the 835" placeholder="Paste 835 text (starts with ISA*00*…)" value={text} onChange={(e) => { setText(e.target.value); if (parsed || otherKind || error) clear(); }} />
          <div><Button icon={<FileTextOutlined />} loading={busy && !parsed} disabled={!text.trim()} onClick={() => void read(text)}>Read file</Button></div>
        </div>
      )}
      {error && <Alert type="error" showIcon title="Could not read file" description={error} />}
      {otherKind && (
        <Alert
          type="info" showIcon title="Not a remittance (835)"
          description={<>File type: {KIND_WORDS[otherKind] ?? `${otherKind} file`}. Import it under <Link to={paths.batches}>Batches</Link>.</>}
        />
      )}
      {duplicate && <Alert type="warning" showIcon title="Duplicate remittance" description={<>{duplicate} <Link to={paths.remittances} onClick={onDone}>View remittances</Link></>} />}
      {parsed && (
        <>
          <Typography.Title level={5} className="bl-section-title">{parsed.length === 1 ? 'File contents' : `File contents (${count(parsed.length, 'payment')})`}</Typography.Title>
          {parsed.map((remit) => <Preview key={remit.setControl} remit={remit} />)}
          <div>
            <Typography.Text strong id="bl-rem-post-choice">After saving</Typography.Text>
            <Radio.Group
              aria-labelledby="bl-rem-post-choice" className="bl-rem-choice" value={postNow} onChange={(e) => setPostChoice(Boolean(e.target.value))}
              options={[
                { value: false, label: 'Review lines before posting' },
                { value: true, label: 'Post matched lines now' },
              ]}
            />
            {settings.data && !settings.data.settings.autoPost && postNow && <Typography.Text type="secondary" className="bl-hint">Agency policy is to review before posting.</Typography.Text>}
          </div>
          <div className="bl-row">
            <Button type="primary" loading={busy} onClick={() => void save()}>{postNow ? 'Save and post' : 'Save for review'}</Button>
            <Button onClick={() => { clear(); setText(''); setFileName(undefined); }}>Start over</Button>
          </div>
        </>
      )}
    </div>
  );
}

export function RemitAddDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const phone = usePhone();
  const [mode, setMode] = useState<Mode>('file');
  return (
    <Drawer open={open} onClose={onClose} size={mode === 'hand' ? 1100 : 'large'} title="Add remittance" destroyOnHidden className="bl-rem-drawer">
      <Segmented
        block={!phone} vertical={phone} className="ss-gap-bottom" value={mode} onChange={(value) => setMode(value as Mode)} aria-label="Add method"
        options={[{ value: 'file', label: 'Upload file' }, { value: 'paste', label: 'Paste 835' }, { value: 'hand', label: 'Enter manually' }]}
      />
      {mode === 'hand' ? <RemitManual onDone={onClose} /> : <FromFile key={mode} mode={mode} onDone={onClose} />}
    </Drawer>
  );
}
