// Add a remittance three ways: upload the payer's file, paste its text, or type in a paper remittance.
import { CheckCircleFilled, FileTextOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, Button, Descriptions, Drawer, Input, Radio, Result, Segmented, Table, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { importEdi, parseEdi, useBillingRefresh, useSettings } from './data';
import { RemitManual } from './RemitManual';
import { KIND_WORDS, METHODS, sum, type ParsedRemit } from './remitShared';
import { Money, count, errorText, paths, readFileText, usePhone } from './shared';
import type { EdiImportResult } from './types';

type Mode = 'file' | 'paste' | 'hand';

function Preview({ remit }: { remit: ParsedRemit }) {
  const lines = remit.claims.reduce((n, c) => n + Math.max(1, c.services.length), 0);
  return (
    <div className="bl-rem-preview">
      <Descriptions
        size="small" column={{ xs: 1, sm: 2 }} colon={false}
        items={[
          { key: 'payer', label: 'From', children: remit.payer.name ?? 'Payer not named' },
          { key: 'amount', label: 'Payment', children: <Money value={remit.payment.amount} strong /> },
          { key: 'date', label: 'Payment date', children: formatDate(remit.payment.date) || 'Not given' },
          { key: 'trace', label: 'Check or trace number', children: <span className="bl-code">{remit.payment.trace ?? 'Not given'}</span> },
          { key: 'method', label: 'Method', children: METHODS[remit.payment.method] ?? remit.payment.method },
          { key: 'claims', label: 'Covers', children: `${count(remit.claims.length, 'claim')}, ${count(lines, 'line')}` },
        ]}
      />
      {!remit.balanced && <Alert type="warning" showIcon className="ss-gap-top" title="This payment does not add up" description="It will be saved, but nothing is posted until a person has reviewed it." />}
      {remit.issues.map((issue) => <Alert key={issue} type="warning" showIcon className="ss-gap-top" title={issue} />)}
      <Table
        className="ss-gap-top" size="small" rowKey={(c) => `${c.patientControlNumber}-${c.payerClaimNumber}`} pagination={false} scroll={{ x: 'max-content' }} dataSource={remit.claims}
        columns={[
          { title: 'Claim', render: (_, c) => <span className="bl-code">{c.patientControlNumber || 'No number'}</span> },
          { title: 'Member', render: (_, c) => [c.patient?.lastName, c.patient?.firstName].filter(Boolean).join(', ') || '—' },
          { title: 'Lines', align: 'right', render: (_, c) => c.services.length || 1 },
          { title: 'Billed', align: 'right', render: (_, c) => <Money value={c.charge} /> },
          { title: 'Paid', align: 'right', render: (_, c) => <Money value={c.paid} strong /> },
          { title: 'Decision', render: (_, c) => (c.status === '22' ? <Tag color="red" variant="filled">Payment taken back</Tag> : c.status === '4' || (c.paid === 0 && c.charge !== 0) ? <Tag color="red" variant="filled">Nothing paid</Tag> : c.paid < c.charge ? <Tag color="gold" variant="filled">Paid in part</Tag> : <Tag color="green" variant="filled">Paid</Tag>) },
        ]}
      />
      {remit.providerAdjustments.length > 0 && (
        <Typography.Paragraph type="secondary" className="ss-gap-top">
          Also {count(remit.providerAdjustments.length, 'adjustment')} to the payment as a whole (not tied to a claim), totalling <Money value={sum(remit.providerAdjustments.map((a) => a.amount))} />.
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
    if (content.trim().length < 20) { setError('That does not look like a payer file. An 835 starts with “ISA”.'); return; }
    setBusy(true);
    try {
      const answer = await parseEdi(content);
      if (answer.kind === '835') setParsed(answer.parsed as ParsedRemit[]);
      else setOtherKind(answer.kind);
    } catch (e) { setError(errorText(e, 'The file could not be read.')); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(null); setDuplicate(null);
    try {
      const answer = await importEdi(text, fileName, postNow);
      setResult(answer); refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setDuplicate(e.message);
      else setError(errorText(e, 'The file could not be saved.'));
    } finally { setBusy(false); }
  };

  if (result) {
    const remits = result.summary.remittances ?? [];
    return (
      <Result
        status="success" icon={<CheckCircleFilled />} title={remits.length === 1 ? `Remittance ${remits[0]!.number} was saved` : `${count(remits.length, 'remittance')} saved`}
        subTitle={`Kept as payer file ${result.file.number}, exactly as received.`}
        extra={<Button onClick={() => { clear(); setText(''); setFileName(undefined); }}>Add another</Button>}
      >
        <div className="bl-stack-tight">
          {remits.map((r) => (
            <div className="bl-card-item" key={r.remittanceId}>
              <div className="bl-card-item-head"><Link to={paths.remittance(r.remittanceId)} className="ss-row-link" onClick={onDone}>{r.number}</Link><Money value={r.payment.amount} strong /></div>
              <span>{r.message}</span>
              <span className="bl-hint">
                {r.posted ? `${count(r.posted, 'line')} posted. ` : 'Nothing posted yet. '}
                {r.unmatched ? `${count(r.unmatched, 'line')} waiting for a match. ` : ''}
                {r.denials ? `${count(r.denials, 'denial')} sent to follow-up. ` : ''}
                {r.underpayments ? `${count(r.underpayments, 'underpayment')} sent to follow-up. ` : ''}
                {!r.balanced ? 'The payment does not add up, so review it before posting.' : ''}
              </span>
              <Link to={paths.remittance(r.remittanceId)} onClick={onDone}>{r.posted && !r.unmatched ? 'Open it' : 'Review and post'}</Link>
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
          <p className="ant-upload-text">{fileName ? fileName : 'Choose the 835 file, or drop it here'}</p>
          <p className="ant-upload-hint">The electronic remittance from the payer or clearinghouse. It is read first and nothing is saved until you say so.</p>
        </Upload.Dragger>
      ) : (
        <div className="bl-drop">
          <Input.TextArea className="bl-paste" rows={8} aria-label="Text of the 835" placeholder="Paste the text of the 835 here. It starts with ISA*00*…" value={text} onChange={(e) => { setText(e.target.value); if (parsed || otherKind || error) clear(); }} />
          <div><Button icon={<FileTextOutlined />} loading={busy && !parsed} disabled={!text.trim()} onClick={() => void read(text)}>Read it</Button></div>
        </div>
      )}
      {error && <Alert type="error" showIcon title="This could not be read" description={error} />}
      {otherKind && (
        <Alert
          type="info" showIcon title="This is not a remittance"
          description={<>This file is {KIND_WORDS[otherKind] ?? `a ${otherKind} file`}. Bring it in under <Link to={paths.batches}>Batches and payer files</Link>.</>}
        />
      )}
      {duplicate && <Alert type="warning" showIcon title="This remittance is already on file" description={<>{duplicate} Nothing was saved a second time. <Link to={paths.remittances} onClick={onDone}>See the remittances on file.</Link></>} />}
      {parsed && (
        <>
          <Typography.Title level={5} className="bl-section-title">{parsed.length === 1 ? 'What the file says' : `What the file says (${count(parsed.length, 'payment')})`}</Typography.Title>
          {parsed.map((remit) => <Preview key={remit.setControl} remit={remit} />)}
          <div>
            <Typography.Text strong id="bl-rem-post-choice">After saving</Typography.Text>
            <Radio.Group
              aria-labelledby="bl-rem-post-choice" className="bl-rem-choice" value={postNow} onChange={(e) => setPostChoice(Boolean(e.target.value))}
              options={[
                { value: false, label: 'Let me review each line before anything is posted' },
                { value: true, label: 'Post the lines that match right away; I will review the rest' },
              ]}
            />
            {settings.data && !settings.data.settings.autoPost && postNow && <Typography.Text type="secondary" className="bl-hint">Your agency normally reviews before posting.</Typography.Text>}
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
    <Drawer open={open} onClose={onClose} size={mode === 'hand' ? 1100 : 'large'} title="Add a remittance" destroyOnHidden className="bl-rem-drawer">
      <Segmented
        block={!phone} vertical={phone} className="ss-gap-bottom" value={mode} onChange={(value) => setMode(value as Mode)} aria-label="How to add the remittance"
        options={[{ value: 'file', label: 'Upload a file' }, { value: 'paste', label: 'Paste an 835' }, { value: 'hand', label: 'Enter a paper remittance' }]}
      />
      {mode === 'hand' ? <RemitManual onDone={onClose} /> : <FromFile key={mode} mode={mode} onDone={onClose} />}
    </Drawer>
  );
}
