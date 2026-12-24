// Bringing in what a payer or clearinghouse sends back about claims: the envelope (TA1), the file (999) and each claim (277CA).
// The file is read first and shown in plain words; nothing changes until the person applies it.
import { App, Button, Drawer, Input, Upload } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Notice, Section, Status } from '../../ui/Page';
import { importEdi, parseEdi, useBillingRefresh } from './data';
import { FILE_KIND } from './PayerFile';
import { count, errorText, FormError, paths, readFileText } from './shared';
import type { EdiImportResult } from './types';

interface Line { key: string; what: string; accepted: boolean; message: string; claimId?: string | null; payerNumber?: string | null }
type Raw = Record<string, unknown>;
/** What the file says, one line for each envelope, transaction or claim in it. */
function linesOf(kind: string, parsed: unknown): Line[] {
  const parts = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean) as Raw[];
  if (kind === 'ta1') return parts.map((p, i) => ({ key: String(i), what: `Envelope ${String(p.control)}`, accepted: p.code !== 'R', message: '' }));
  // A file may answer for the whole group without listing its transactions.
  if (kind === '999' && parts.every((p) => !(p.sets as Raw[]).length)) return parts.map((p, i) => ({ key: String(i), what: `Group ${String(p.groupControl)}`, accepted: p.groupAccepted === true, message: String(p.groupStatusText ?? '') }));
  return parts.flatMap((p) => ((p.claims ?? p.sets ?? []) as Raw[])).map((x, i) => ({ key: String(i), what: x.claimNumber ? String(x.claimNumber) : `Transaction ${String(x.control ?? x.setControl ?? i + 1)}`, accepted: x.accepted !== false, message: String(x.summary ?? x.message ?? ''), payerNumber: (x.payerClaimNumber as string) ?? null }));
}
const WHAT: Record<string, string> = { ta1: 'Envelope', '999': 'Transaction', '277ca': 'Claim', '277': 'Claim' };

export function AckImportDrawer({ open, onClose }: { open: boolean; onClose: () => void }) { return open ? <Import onClose={onClose} /> : null; }
function Import({ onClose }: { onClose: () => void }) {
  const { modal } = App.useApp(); const refresh = useBillingRefresh(); const [mode, setMode] = useState<'file' | 'paste'>('file'); const [text, setText] = useState(''); const [name, setName] = useState<string | undefined>();
  const [found, setFound] = useState<{ kind: string; lines: Line[] } | null>(null); const [result, setResult] = useState<EdiImportResult | null>(null); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const clear = () => { setText(''); setName(undefined); setFound(null); setResult(null); setError(null); };
  const close = () => { if (text && !result) modal.confirm({ title: 'Close without applying the file?', okText: 'Close', cancelText: 'Keep it open', onOk: onClose }); else onClose(); };
  const read = async (content: string) => {
    setBusy(true); setError(null); setFound(null);
    try { const p = await parseEdi(content); if (p.kind === '835') setError('This is a remittance (835). Add it under Remittances.'); else setFound({ kind: p.kind, lines: linesOf(p.kind, p.parsed) }); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const apply = async () => { setBusy(true); setError(null); try { setResult(await importEdi(text, name)); refresh(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const s = result?.summary; const kind = result?.kind ?? found?.kind ?? ''; const exceptions = (s?.exceptions ?? []).map((e) => (typeof e === 'string' ? e : e.message ?? '')).filter(Boolean);
  const lines: Line[] = result ? (s?.results ?? []).map((r, i) => ({ key: String(i), what: r.claimNumber ?? (r.setControl ? `Transaction ${r.setControl}` : `Envelope ${String((r as unknown as Raw).control ?? i + 1)}`), accepted: r.accepted, message: r.message, claimId: r.claimId, payerNumber: r.payerClaimNumber })) : found?.lines ?? [];
  const no = lines.filter((l) => !l.accepted).length; const noun = (WHAT[kind] ?? 'Item').toLowerCase();
  return (
    <Drawer open size={640} onClose={close} title={result ? 'Acknowledgment applied' : 'Import acknowledgment'}
      footer={<div className="bl-dialog-foot"><span>{(found || result) && <Button onClick={clear}>{result ? 'Import another' : 'Choose another file'}</Button>}</span>{result ? <Button onClick={onClose}>Close</Button> : <><Button onClick={close}>Cancel</Button>{mode === 'paste' && !found ? <Button type="primary" loading={busy} disabled={text.trim().length < 20} onClick={() => void read(text)}>Read text</Button> : <Button type="primary" loading={busy} disabled={!found} onClick={() => void apply()}>Apply</Button>}</>}</div>}>
      {!found && !result && <>
        <Choose label="Where the file comes from" value={mode} onChange={(v: 'file' | 'paste') => { setMode(v); clear(); }} options={[{ value: 'file', label: 'File' }, { value: 'paste', label: 'Pasted text' }]} />
        <div className="ss-gap-top">{mode === 'file'
          ? <Upload.Dragger className="bl-drop-zone" accept=".txt,.edi,.x12,.999,.277,.ta1,.dat" maxCount={1} showUploadList={false} beforeUpload={(file) => { void readFileText(file).then((content) => { setText(content); setName(file.name); void read(content); }).catch((e) => setError(errorText(e))); return false; }}><b>{name ?? 'Choose a file or drop it here'}</b><p className="ss-quiet">TA1, 999 or 277CA</p></Upload.Dragger>
          : <Input.TextArea className="bl-paste" autoSize={{ minRows: 8, maxRows: 20 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="ISA*00*" aria-label="File text" />}</div>
      </>}
      <FormError>{error}</FormError>
      {(found || result) && <>
        <Notice of={[exceptions.length > 0 && { tone: 'warn', title: `${count(exceptions.length, 'item')} matched nothing here`, why: exceptions.join(' ') }]} />
        <Section title={FILE_KIND[kind] ?? kind} count={lines.length}>
          <p className="ss-quiet">{lines.length ? `${lines.length - no} accepted, ${no} rejected.` : `No ${noun} on record changed.`}{result && no > 0 && kind !== 'ta1' ? ' Follow-up is open for the rejected claims.' : ''}</p>
          {lines.length > 0 && <DataTable<Line> scroll={{ x: 'max-content' }} rowKey="key" size="small" dataSource={[...lines].sort((a, b) => Number(a.accepted) - Number(b.accepted))} pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }} opens={result ? { to: (l) => (l.claimId ? paths.claim(l.claimId) : null) } : null} cards={['Answer', 'Message']}
            columns={[{ title: WHAT[kind] ?? 'Item', key: 'w', render: (_, l) => <><b className="ss-keep">{l.what}</b>{l.payerNumber && <span className="bl-under">Payer number {l.payerNumber}</span>}</> }, { title: 'Answer', key: 'a', render: (_, l) => <Status tone={l.accepted ? 'good' : 'bad'}>{l.accepted ? 'Accepted' : 'Rejected'}</Status> }, { title: 'Message', key: 'm', render: (_, l) => <span className="bl-needs">{/^(accepted|rejected)$/i.test(l.message) ? '' : l.message.replace(/^Rejected: /, '')}</span> }]} />}
        </Section>
      </>}
    </Drawer>
  );
}
