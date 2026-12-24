// Rebilling many claims in one action. Each row says what to do with its claim, the payer's number for the original,
// and how the new claim will go. Rows stand alone: one that cannot be done is shown with its reason and the others go on.
// Nothing is sent from here: the new claims are drafts to check, approve and send.
import { App, Button, Drawer, Form, Input, Select } from 'antd';
import { useMemo, useState } from 'react';
import { billingPost, useBillingRefresh } from './data';
import { Status } from '../../ui/Page';
import { WAY_LABEL } from './claimShared';
import { count, errorText, FormError, label, Money, paths } from './shared';
import type { Claim } from './types';
import { DataTable } from '../../platform/DataTable';

type Kind = 'corrected' | 'new_claim' | 'resend' | 'void' | 'next_payer';
type SendBy = 'usual' | 'edi_837p' | 'paper' | 'portal';
interface RowState { type: Kind | null; payerClaimNumber: string; sendBy: SendBy }
interface Result { claimId: string; number: string; ok: boolean; message: string; newClaimId: string | null; newNumber: string | null }

const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
const KINDS: Array<{ value: Kind; label: string }> = [
  { value: 'corrected', label: 'Replacement claim' }, { value: 'new_claim', label: 'New claim' }, { value: 'resend', label: 'Resubmit' },
  { value: 'next_payer', label: 'Bill secondary payer' }, { value: 'void', label: 'Void claim' },
];
/** What can be done with a claim in its present state. */
function allowed(claim: Claim): Kind[] {
  if (claim.frequency === '8' || ['voided', 'superseded'].includes(claim.status)) return [];
  if (claim.status === 'rejected') return ['resend', 'void'];
  if (claim.status === 'approved') return ['resend', 'void'];
  if (SENT.includes(claim.status)) return [...(claim.primary_claim_id ? [] : ['corrected' as Kind, ...(Number(claim.total_paid ?? 0) > 0 ? [] : ['new_claim' as Kind])]), ...(['adjudicated', 'closed'].includes(claim.status) ? ['next_payer' as Kind] : []), 'void'];
  return [];
}
export const rebillable = (claim: Claim) => allowed(claim).length > 0;

const WAYS: Array<{ value: SendBy; label: string }> = [{ value: 'usual', label: 'Payer’s default method' }, { value: 'edi_837p', label: WAY_LABEL.edi_837p! }, { value: 'portal', label: WAY_LABEL.portal! }, { value: 'paper', label: WAY_LABEL.paper! }];

export function RebillModal({ claims, onClose, onDone }: { claims: Claim[] | null; onClose: () => void; onDone?: () => void }) { return claims ? <Rebill claims={claims} onClose={onClose} onDone={onDone} /> : null; }
function Rebill({ claims, onClose, onDone }: { claims: Claim[]; onClose: () => void; onDone?: () => void }) {
  const refresh = useBillingRefresh(); const { modal } = App.useApp();
  // The list behind reloads while this is open; the claims to rebill stay the ones that were chosen.
  const list = useMemo(() => claims, []); // eslint-disable-line react-hooks/exhaustive-deps
  const doable = list.filter(rebillable); const [rows, setRows] = useState<Record<string, RowState>>({}); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [tried, setTried] = useState(false); const [error, setError] = useState<string | null>(null); const [results, setResults] = useState<Result[] | null>(null);
  const state = (c: Claim): RowState => rows[c.id] ?? { type: allowed(c)[0] ?? null, payerClaimNumber: c.payer_claim_number ?? '', sendBy: 'usual' };
  const set = (c: Claim, patch: Partial<RowState>) => setRows((all) => ({ ...all, [c.id]: { ...state(c), ...patch } }));
  const needsNumber = (c: Claim) => state(c).type === 'corrected' && !state(c).payerClaimNumber.trim(); const noReason = reason.trim().length < 3;
  const close = () => { if (!results && (reason || Object.keys(rows).length)) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else { if (results) onDone?.(); onClose(); } };
  const run = async () => {
    setTried(true); if (noReason || doable.some(needsNumber)) return; setBusy(true); setError(null);
    try {
      const out = await billingPost<{ results: Result[] }>('/claims/rebill', { reason: reason.trim(), rows: doable.map((c) => { const s = state(c); return { claimId: c.id, type: s.type, payerClaimNumber: s.payerClaimNumber.trim() || null, sendBy: s.sendBy === 'usual' ? null : s.sendBy }; }) });
      setResults(out.results); refresh();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open size={960} onClose={close} title={results ? `${count(results.filter((r) => r.ok).length, 'claim')} rebilled` : `Rebill ${count(doable.length, 'claim')}`}
      footer={<div className="bl-dialog-foot"><span />{results ? <Button onClick={close}>Close</Button> : <><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!doable.length} onClick={() => void run()}>Rebill {count(doable.length, 'claim')}</Button></>}</div>}>
      {results ? (
        <DataTable<Result> rowKey="claimId" dataSource={results} pagination={false} scroll={{ x: 'max-content' }} opens={{ to: (r) => paths.claim(r.newClaimId ?? r.claimId) }} cards={['Result', 'Outcome']}
          columns={[{ title: 'Claim', render: (_, r) => <b>{r.number}</b> }, { title: 'Result', render: (_, r) => (r.ok ? (r.newNumber ? `New claim ${r.newNumber}` : 'Done') : <Status tone="bad">Not done</Status>) }, { title: 'Outcome', render: (_, r) => <span className="bl-needs">{r.message}</span> }]} />
      ) : (
        <Form layout="vertical" component="div">
          <DataTable<Claim> rowKey="id" dataSource={list} pagination={false} scroll={{ x: 'max-content' }} opens={null} cards={['Charged', 'Step', 'Payer claim number', 'Submission method']}
            columns={[
              { title: 'Claim', render: (_, c) => <><b className="ss-keep">{c.number}</b><span className="bl-under">{label(c, 'member_id', '')}</span></> }, { title: 'Charged', align: 'right', render: (_, c) => <Money value={c.total_charge} /> },
              { title: 'Step', render: (_, c) => (!rebillable(c) ? <span className="ss-quiet">Can’t be rebilled</span> : allowed(c).length === 1 ? KINDS.find((k) => k.value === allowed(c)[0])?.label : <Select popupMatchSelectWidth={false} aria-label={`Step for ${c.number}`} className="bl-rebill-kind" value={state(c).type} onChange={(v) => set(c, { type: v })} options={KINDS.filter((k) => allowed(c).includes(k.value))} />) },
              { title: 'Payer claim number', render: (_, c) => (['corrected', 'void'].includes(String(state(c).type)) ? <Form.Item className="bl-cell-item" validateStatus={tried && needsNumber(c) ? 'error' : undefined} help={tried && needsNumber(c) ? 'Required for a replacement claim.' : undefined}><Input aria-label={`Payer claim number for ${c.number}`} value={state(c).payerClaimNumber} onChange={(e) => set(c, { payerClaimNumber: e.target.value })} maxLength={50} /></Form.Item> : null) },
              { title: 'Submission method', render: (_, c) => (!rebillable(c) ? null : state(c).type === 'resend' ? 'Same as before' : <Select aria-label={`Submission method for ${c.number}`} className="bl-rebill-kind" value={state(c).sendBy} onChange={(v) => set(c, { sendBy: v })} options={WAYS} />) },
            ]} />
          <Form.Item className="ss-gap-top" label="Reason" htmlFor="bl-rebill-reason" required validateStatus={tried && noReason ? 'error' : undefined} help={tried && noReason ? 'Reason is required.' : undefined}><Input.TextArea id="bl-rebill-reason" autoSize={{ minRows: 2 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Form.Item>
          <FormError>{error}</FormError>
        </Form>
      )}
    </Drawer>
  );
}
