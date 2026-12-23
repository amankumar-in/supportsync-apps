// Bringing in what a payer or clearinghouse sends back about claims: the file acknowledgment (999) and the claim acknowledgment (277CA).
// The file is read first and shown in plain words; nothing changes until the person applies it.
import { InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Input, Segmented, Space, Tag, Upload } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { importEdi, parseEdi, useBillingRefresh } from './data';
import { KIND_WORDS } from './remitShared';
import { count, errorText, paths, readFileText, usePhone } from './shared';
import type { EdiImportResult } from './types';
import { DataTable } from '../../platform/DataTable';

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
      if (p.kind === '835') { setError('This is a remittance (835). Add it on the Remittances screen.'); return; }
      setPreview(p);
    } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const apply = async () => {
    setBusy('apply'); setError(null);
    try { const r = await importEdi(text, fileName); setResult(r); refresh(); message.success('Acknowledgment applied'); }
    catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };

  return (
    <Drawer open={open} onClose={close} size={phone ? 'default' : 'large'} rootClassName="bl-phone-drawer" title="Import acknowledgment" destroyOnHidden>
      <div className="bl-stack">
        {!result && (
          <>
            <Segmented block={!phone} value={mode} onChange={(v) => { setMode(v as Mode); reset(); }} options={[{ value: 'file', label: 'Upload file' }, { value: 'paste', label: 'Paste text' }]} aria-label="Import method" />
            {mode === 'file' ? (
              <Upload.Dragger
                accept=".txt,.edi,.x12,.999,.277,.dat" maxCount={1} showUploadList={Boolean(fileName)} fileList={fileName ? [{ uid: '1', name: fileName, status: 'done' }] : []}
                beforeUpload={(file) => { void readFileText(file).then((content) => { setText(content); setFileName(file.name); void read(content); }).catch((e) => setError(errorText(e))); return false; }}
                onRemove={() => { reset(); return true; }}
              >
                <p className="ant-upload-drag-icon"><InboxOutlined /></p>
                <p>Drop a TA1, 999 or 277CA file here, or select a file</p>
              </Upload.Dragger>
            ) : (
              <>
                <Input.TextArea className="bl-paste" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="ISA*00*..." aria-label="File text" />
                <Button onClick={() => void read(text)} loading={busy === 'read'} disabled={text.trim().length < 20}>Read file</Button>
              </>
            )}
          </>
        )}
        {error && <Alert type="error" showIcon title={error} />}
        {preview && !result && <PreviewSummary preview={preview} />}
        {preview && !result && <Space><Button onClick={reset}>Start over</Button><Button type="primary" loading={busy === 'apply'} onClick={() => void apply()}>Apply</Button></Space>}
        {result && <ResultSummary result={result} onAnother={reset} />}
      </div>
    </Drawer>
  );
}

function PreviewSummary({ preview }: { preview: Parsed }) {
  // A 999 lists transaction sets inside each functional group; a 277CA lists claims inside each transaction.
  const parts = (Array.isArray(preview.parsed) ? preview.parsed : [preview.parsed]) as Array<{ sets?: Array<Record<string, unknown>>; claims?: Array<Record<string, unknown>> } | null>;
  const items = parts.flatMap((p) => (p?.claims ?? p?.sets ?? (preview.kind === 'ta1' && p ? [{ setControl: `Envelope ${String((p as Record<string, unknown>).control)}`, accepted: (p as Record<string, unknown>).code !== 'R' }] : [])) as Array<Record<string, unknown>>);
  return (
    <Alert
      type="info" showIcon title={`${KIND_WORDS[preview.kind] ?? preview.kind}: ${count(items.length, preview.kind === '277ca' ? 'claim' : preview.kind === 'ta1' ? 'envelope' : 'transaction')}`}
      description={(
        <ul className="bl-plain-list">
          {items.slice(0, 20).map((s, i) => (
            <li key={i}>
              {String(s.claimNumber ?? s.patientControlNumber ?? s.setControl ?? s.controlNumber ?? `Item ${i + 1}`)}: {s.accepted === false || /reject|^R$/i.test(String(s.status ?? s.code ?? '')) ? <Tag color="red" variant="filled">Rejected</Tag> : <Tag color="green" variant="filled">Accepted</Tag>}
              {s.message ? <span className="bl-hint"> {String(s.message)}</span> : null}
            </li>
          ))}
          {!items.length && <li>No errors</li>}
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
      <Alert type={result.file.exception_count ? 'warning' : 'success'} showIcon title={`${KIND_WORDS[result.kind] ?? result.kind} ${result.file.number}: ${result.file.result ?? 'applied'}`} description={`${s.accepted ?? 0} accepted · ${s.rejected ?? 0} rejected`} />
      {s.results && s.results.length > 0 && (
        <DataTable opens={{ to: (r) => (r.claimId ? paths.claim(r.claimId) : null) }}
          className="bl-table" size="small" rowKey={(r, i) => `${r.claimId ?? r.setControl ?? i}`} pagination={false} dataSource={s.results} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Claim', key: 'c', render: (_, r) => (r.claimId ? <Link to={paths.claim(r.claimId)} className="ss-row-link">{r.claimNumber ?? 'Open'}</Link> : r.claimNumber ?? r.setControl ?? '—') },
            { title: 'Result', key: 'r', render: (_, r) => (r.accepted ? <Tag color="green" variant="filled">Accepted</Tag> : <Tag color="red" variant="filled">Rejected</Tag>) },
            { title: 'Payer claim number', key: 'p', render: (_, r) => r.payerClaimNumber ?? '—' },
            { title: 'Codes', key: 'k', render: (_, r) => (r.codes ? <span className="bl-code">{r.codes}</span> : '—') },
            { title: 'Message', key: 'm', render: (_, r) => r.message },
          ]}
        />
      )}
      {exceptions.length > 0 && <Alert type="warning" showIcon title={count(exceptions.length, 'exception')} description={<ul className="bl-plain-list">{exceptions.map((e, i) => <li key={i}>{e}</li>)}</ul>} />}
      <Space><Button onClick={onAnother}>Import another</Button><Link to={`${paths.claims}?show=rejected`}><Button>View rejected claims</Button></Link></Space>
    </div>
  );
}
