// Adding a remittance, in a side panel on Remittances: the payer's file, its text, a paper remittance typed in, or a roster of members and months. The choice stands in the address.
import { App, Button, Drawer, Input, Upload } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, Notice, Section, Status } from '../../ui/Page';
import { importEdi, parseEdi, useBillingRefresh } from './data';
import { RemitManual } from './RemitManual';
import { RemitRoster } from './RemitRoster';
import { KIND_WORDS, METHODS, sum, type ParsedClaim, type ParsedRemit } from './remitShared';
import { count, errorText, FormError, Money, money, NoAccess, paths, readFileText } from './shared';
import type { EdiImportResult } from './types';

type Way = 'file' | 'paste' | 'hand' | 'roster';
const WAYS: Array<{ value: Way; label: string }> = [{ value: 'file', label: 'Payer’s file' }, { value: 'paste', label: 'Pasted text' }, { value: 'hand', label: 'Manual' }, { value: 'roster', label: 'Roster' }];

/** The old address of the page: adding is a panel on Remittances now. */
export function RemitAddPage() { const [params] = useSearchParams(); return <Navigate replace to={`${paths.remittances}?add=${WAYS.find((w) => w.value === params.get('way'))?.value ?? 'file'}`} />; }

/** Add remittance, in a side panel on Remittances. The source stands in the address (?add=file, paste, hand or roster). */
export function RemitAddPanel() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const asked = params.get('add'); const way: Way = WAYS.find((w) => w.value === asked)?.value ?? 'file';
  const set = (w: Way | null) => { const next = new URLSearchParams(params); if (w) next.set('add', w); else next.delete('add'); setParams(next, { replace: true }); }; const cancel = () => set(null);
  if (asked === null) return null;
  return (
    <Drawer open size={960} onClose={cancel} title="Add remittance" rootClassName="bl-phone-drawer" destroyOnHidden>
      {!can('billing.post') ? <NoAccess what="add remittances" /> : <>
        <div className="bl-rem-way"><Choose label="Source" options={WAYS} value={way} onChange={(w) => set(w)} /></div>
        {way === 'hand' ? <RemitManual onCancel={cancel} onSaved={(s) => { message.success(s.posting?.posted ? `${count(s.posting.posted, 'line')} posted` : 'Remittance saved'); navigate(paths.remittance(s.remittance.id)); }} />
          : way === 'roster' ? <RemitRoster onCancel={cancel} onSaved={(r) => navigate(r.open ? `${paths.remittance(r.id)}?tab=unmatched` : paths.remittance(r.id))} /> : <FromFile key={way} paste={way === 'paste'} onCancel={cancel} />}
      </>}
    </Drawer>
  );
}

const outcome = (c: ParsedClaim) => (c.status === '22' ? <Status tone="bad">Recouped</Status> : c.status === '4' || (c.paid === 0 && c.charge !== 0) ? <Status tone="bad">Denied</Status> : c.paid < c.charge ? <Status tone="warn">Partly paid</Status> : <Status tone="good">Paid</Status>);
function Preview({ remit, title }: { remit: ParsedRemit; title: string }) {
  const plb = sum(remit.providerAdjustments.map((a) => a.amount));
  return (
    <Section title={title} count={remit.claims.length}>
      <Facts items={[['Payer', remit.payer.name ?? 'Not named'], ['Paid', <Money key="p" value={remit.payment.amount} strong />], ['Payment date', formatDate(remit.payment.date) || 'Not provided'], [METHODS[remit.payment.method] ?? 'Reference', remit.payment.trace ?? 'No number'], plb !== 0 && ['Adjustments of the payment', money(-plb)]]} />
      <DataTable<ParsedClaim> opens={null} rowKey={(c) => `${c.patientControlNumber}-${c.payerClaimNumber}`} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={remit.claims} cards={['Paid', 'Billed', 'Result']} columns={[
        { title: 'Member', key: 'm', render: (_, c) => <><b className="ss-keep">{[c.patient?.lastName, c.patient?.firstName].filter(Boolean).join(', ') || 'No name'}</b><span className="bl-under">{c.patientControlNumber || 'No claim number'}</span></> }, { title: 'Lines', key: 'l', align: 'right', render: (_, c) => c.services.length || 1 }, { title: 'Result', key: 'r', render: (_, c) => outcome(c) },
        { title: 'Billed', key: 'b', align: 'right', render: (_, c) => <Money value={c.charge} /> }, { title: 'Paid', key: 'p', align: 'right', render: (_, c) => <Money value={c.paid} strong /> },
      ]} />
    </Section>
  );
}

function FromFile({ paste, onCancel }: { paste: boolean; onCancel: () => void }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const refresh = useBillingRefresh(); const [text, setText] = useState(''); const [name, setName] = useState<string>(); const [read, setRead] = useState<ParsedRemit[] | null>(null); const [other, setOther] = useState<string | null>(null); const [error, setError] = useState<string | null>(null); const [twice, setTwice] = useState<string | null>(null); const [busy, setBusy] = useState<'read' | 'save' | 'post' | null>(null); const [saved, setSaved] = useState<EdiImportResult | null>(null);
  const clear = () => { setRead(null); setOther(null); setError(null); setTwice(null); };
  const open = async (content: string, file?: string) => {
    clear(); setText(content); setName(file); if (content.trim().length < 20) { setError('This is not an 835 file. An 835 starts with “ISA”.'); return; } setBusy('read');
    try { const a = await parseEdi(content); if (a.kind === '835') setRead(a.parsed as ParsedRemit[]); else setOther(a.kind); } catch (e) { setError(errorText(e, 'Could not read the file.')); } finally { setBusy(null); }
  };
  const save = async (post: boolean) => {
    setBusy(post ? 'post' : 'save'); setError(null); setTwice(null);
    try { const a = await importEdi(text, name, post); refresh(); const all = a.summary.remittances ?? []; if (all.length === 1) { const r = all[0]!; message.success(r.posted ? `${count(r.posted, 'line')} posted` : 'Remittance saved'); navigate(r.unmatched ? `${paths.remittance(r.remittanceId)}?tab=unmatched` : paths.remittance(r.remittanceId)); } else setSaved(a); }
    catch (e) { if (e instanceof ApiError && e.status === 409) setTwice(e.message); else setError(errorText(e, 'Could not save the file.')); } finally { setBusy(null); }
  };
  if (saved) return (
    <Section title={`${count(saved.summary.remittances?.length ?? 0, 'remittance')} saved`} extra={<Button size="small" onClick={() => { clear(); setSaved(null); setText(''); setName(undefined); }}>Add another file</Button>}>
      <DataTable opens={{ to: (r) => paths.remittance(r.remittanceId) }} rowKey="remittanceId" pagination={false} scroll={{ x: 'max-content' }} dataSource={saved.summary.remittances ?? []} cards={['Paid', 'Posted', 'Left to do']} columns={[
        { title: 'Remittance', key: 'n', render: (_, r) => <b>{r.number}</b> }, { title: 'Claims', key: 'c', align: 'right', render: (_, r) => r.claims }, { title: 'Posted', key: 'o', render: (_, r) => (r.posted ? count(r.posted, 'line') : 'Nothing yet') }, { title: 'Left to do', key: 'l', render: (_, r) => [r.unmatched && `${count(r.unmatched, 'line')} without a charge`, !r.balanced && 'Does not add up'].filter(Boolean).join(', ') || (r.posted ? 'Nothing' : 'Review and post') }, { title: 'Paid', key: 'p', align: 'right', render: (_, r) => <Money value={r.payment.amount} strong /> },
      ]} />
    </Section>
  );
  const off = (read ?? []).filter((r) => !r.balanced || r.issues.length);
  return (
    <div data-unsaved={text.trim() ? true : undefined}>
      <Notice of={[other && { tone: 'warn', title: `This is ${KIND_WORDS[other] ?? 'another kind of file'}, not a remittance`, why: 'Answers to claims are imported under Batches.', action: <Link to={paths.batches}><Button size="small">Batches</Button></Link> }, twice && { tone: 'warn', title: twice, why: 'Nothing was added.' }, off.length > 0 && { tone: 'warn', title: off.length === 1 ? 'The payer’s figures don’t add up' : `${count(off.length, 'payment')} with figures that don’t add up`, why: 'You can save it. Lines that don’t add up stay on hold until you enter the reason for the difference.', details: <ul className="bl-plain">{off.flatMap((r) => r.issues).map((x) => <li key={x}>{x}</li>)}</ul> }]} />
      {paste ? <div className="l-grid l-g8 l-left"><Input.TextArea rows={8} aria-label="Text of the 835" placeholder="Paste the text of the 835. It starts with ISA*00*" value={text} onChange={(e) => { setText(e.target.value); clear(); }} /><Button loading={busy === 'read'} disabled={!text.trim()} onClick={() => void open(text)}>Read</Button></div>
        : <Upload.Dragger accept=".edi,.txt,.835,.x12,.era,text/plain" multiple={false} showUploadList={false} beforeUpload={(f) => { void readFileText(f).then((c) => open(c, f.name)).catch((e: unknown) => setError(errorText(e))); return false; }}><p><Icon name="upload" size={24} /></p><p><b>{name ?? 'Drop the 835 here, or select a file'}</b></p></Upload.Dragger>}
      <FormError>{error}</FormError>
      {read && <>{read.map((r, i) => <Preview key={r.setControl} remit={r} title={read.length === 1 ? 'Claims in the file' : `Payment ${i + 1} of ${read.length}`} />)}
        <footer className="bl-rem-foot"><span>Posting leaves out lines with a difference or without a charge.</span><Button onClick={onCancel}>Cancel</Button><Button data-saves loading={busy === 'save'} disabled={busy !== null} onClick={() => void save(false)}>Save for review</Button><Button type="primary" loading={busy === 'post'} disabled={busy !== null} onClick={() => void save(true)}>Save and post</Button></footer></>}
    </div>
  );
}
