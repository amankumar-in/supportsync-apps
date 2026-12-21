// Bringing in what a payer or clearinghouse sends back about claims: the file acknowledgment (999) and the claim acknowledgment (277CA).
// The file is read first and shown in plain words; nothing changes until the person applies it.
import { InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Input, Segmented, Space, Table, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { importEdi, parseEdi, useBillingRefresh } from './data';
import { KIND_WORDS } from './remitShared';
import { count, errorText, paths, readFileText, usePhone } from './shared';
import type { EdiImportResult } from './types';

type Mode = 'file' | 'paste';
interface Parsed { kind: string; parsed: unknown }

export function AckImportDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const [mode, setMode] = useState<Mode>('file');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [preview, setPreview] = useState<Parsed | null>(null);
  const [result, setResult] = useState<EdiImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'read' | 'apply' | null>(null);
  const reset = () => { setText(''); setFileName(undefined); setPreview(null); setResult(null); setError(null); };
  const close = () => { reset(); onClose(); };
  const read = async (content: string) => {
    setBusy('read'); setError(null); setPreview(null); setResult(null);
    try {
      const p = await parseEdi(content);
      if (p.kind === '835') { setError('This is a remittance (835). Add it on the Remittances screen, where payments are posted.'); return; }
      setPreview(p);
    } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const apply = async () => {
    setBusy('apply'); setError(null);
    try { const r = await importEdi(text, fileName); setResult(r); refresh(); message.success('Applied.'); }
    catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };

  return (
    <Drawer open={open} onClose={close} size={phone ? 'default' : 'large'} rootClassName="bl-phone-drawer" title="Bring in an acknowledgment" destroyOnHidden>
      <div className="bl-stack">
        <Typography.Paragraph type="secondary">A <strong>999</strong> says whether the payer could read the file. A <strong>277CA</strong> says, claim by claim, whether each was accepted for processing or rejected. Neither one is a payment. Each file is matched to its batch by its control numbers; a file that refers to a batch we never sent changes nothing and is listed as an exception.</Typography.Paragraph>
        {!result && (
          <>
            <Segmented block={!phone} value={mode} onChange={(v) => { setMode(v as Mode); reset(); }} options={[{ value: 'file', label: 'Upload a file' }, { value: 'paste', label: 'Paste the text' }]} aria-label="How to bring the file in" />
            {mode === 'file' ? (
              <Upload.Dragger
                accept=".txt,.edi,.x12,.999,.277,.dat" maxCount={1} showUploadList={Boolean(fileName)} fileList={fileName ? [{ uid: '1', name: fileName, status: 'done' }] : []}
                beforeUpload={(file) => { void readFileText(file).then((content) => { setText(content); setFileName(file.name); void read(content); }).catch((e) => setError(errorText(e))); return false; }}
                onRemove={() => { reset(); return true; }}
              >
                <p className="ant-upload-drag-icon"><InboxOutlined /></p>
                <p>Drop the 999 or 277CA file here, or click to choose it</p>
              </Upload.Dragger>
            ) : (
              <>
                <Input.TextArea className="bl-paste" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="ISA*00*..." aria-label="File text" />
                <Button onClick={() => void read(text)} loading={busy === 'read'} disabled={text.trim().length < 20}>Read it</Button>
              </>
            )}
          </>
        )}
        {error && <Alert type="error" showIcon title={error} />}
        {preview && !result && <PreviewSummary preview={preview} />}
        {preview && !result && <Space><Button onClick={reset}>Start over</Button><Button type="primary" loading={busy === 'apply'} onClick={() => void apply()}>Apply it</Button></Space>}
        {result && <ResultSummary result={result} onAnother={reset} />}
      </div>
    </Drawer>
  );
}

function PreviewSummary({ preview }: { preview: Parsed }) {
  // A 999 lists transaction sets inside each functional group; a 277CA lists claims inside each transaction.
  const parts = (Array.isArray(preview.parsed) ? preview.parsed : [preview.parsed]) as Array<{ sets?: Array<Record<string, unknown>>; claims?: Array<Record<string, unknown>> } | null>;
  const items = parts.flatMap((p) => (p?.claims ?? p?.sets ?? []) as Array<Record<string, unknown>>);
  return (
    <Alert
      type="info" showIcon title={`${KIND_WORDS[preview.kind] ?? preview.kind}: ${count(items.length, preview.kind === '277ca' ? 'claim' : 'transaction')}`}
      description={(
        <ul className="bl-plain-list">
          {items.slice(0, 20).map((s, i) => (
            <li key={i}>
              {String(s.claimNumber ?? s.patientControlNumber ?? s.setControl ?? s.controlNumber ?? `Item ${i + 1}`)}: {s.accepted === false || /reject|^R$/i.test(String(s.status ?? s.code ?? '')) ? <Tag color="red" variant="filled">Rejected</Tag> : <Tag color="green" variant="filled">Accepted</Tag>}
              {s.message ? <span className="bl-hint"> {String(s.message)}</span> : null}
            </li>
          ))}
          {!items.length && <li>Read without errors. Apply it to match it to the batch.</li>}
        </ul>
      )}
    />
  );
}

function ResultSummary({ result, onAnother }: { result: EdiImportResult; onAnother: () => void }) {
  const s = result.summary;
  const exceptions = (s.exceptions ?? []).map((e) => (typeof e === 'string' ? e : e.message ?? JSON.stringify(e)));
  return (
    <div className="bl-stack">
      <Alert type={result.file.exception_count ? 'warning' : 'success'} showIcon title={`${KIND_WORDS[result.kind] ?? result.kind} ${result.file.number}: ${result.file.result ?? 'applied'}`} description={`${s.accepted ?? 0} accepted, ${s.rejected ?? 0} rejected. Rejected claims went back to the Claims screen under Rejected, each with a follow-up item.`} />
      {s.results && s.results.length > 0 && (
        <Table
          className="bl-table" size="small" rowKey={(r, i) => `${r.claimId ?? r.setControl ?? i}`} pagination={false} dataSource={s.results} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Claim', key: 'c', render: (_, r) => (r.claimId ? <Link to={paths.claim(r.claimId)}>{r.claimNumber ?? 'Open'}</Link> : r.claimNumber ?? r.setControl ?? '—') },
            { title: 'Result', key: 'r', render: (_, r) => (r.accepted ? <Tag color="green" variant="filled">Accepted for processing</Tag> : <Tag color="red" variant="filled">Rejected</Tag>) },
            { title: 'Payer’s claim number', key: 'p', render: (_, r) => r.payerClaimNumber ?? '—' },
            { title: 'Codes', key: 'k', render: (_, r) => (r.codes ? <span className="bl-code">{r.codes}</span> : '—') },
            { title: 'What it says', key: 'm', render: (_, r) => r.message },
          ]}
        />
      )}
      {exceptions.length > 0 && <Alert type="warning" showIcon title={`${count(exceptions.length, 'exception')}: nothing was changed for these`} description={<ul className="bl-plain-list">{exceptions.map((e, i) => <li key={i}>{e}</li>)}</ul>} />}
      <Space><Button onClick={onAnother}>Bring in another</Button><Link to={`${paths.claims}?show=rejected`}><Button>Open rejected claims</Button></Link></Space>
    </div>
  );
}
