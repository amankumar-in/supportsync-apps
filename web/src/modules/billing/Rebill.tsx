// Rebilling many claims in one action. Each row says what to do with its claim, the payer's number for the original,
// and how the new claim will go. Rows stand alone: one that cannot be done is shown with its reason and the others go on.
// Nothing is sent from here: the new claims are drafts to check, approve and send.
import { Alert, Button, Input, Modal, Select, Table, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { billingPost, useBillingRefresh } from './data';
import { count, errorText, label, Money, paths, PickTag } from './shared';
import type { Claim } from './types';

type Kind = 'corrected' | 'resend' | 'void' | 'next_payer';
type SendBy = 'usual' | 'edi_837p' | 'paper' | 'portal';
interface RowState { type: Kind | null; payerClaimNumber: string; sendBy: SendBy }
interface Result { claimId: string; number: string; ok: boolean; message: string; newClaimId: string | null; newNumber: string | null }

const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
const KINDS: Array<{ value: Kind; label: string }> = [
  { value: 'corrected', label: 'Corrected claim' }, { value: 'resend', label: 'Fix and send again' },
  { value: 'next_payer', label: 'Bill the next payer' }, { value: 'void', label: 'Void the claim' },
];
/** What can be done with a claim in its present state. */
function allowed(claim: Claim): Kind[] {
  if (claim.frequency === '8' || ['voided', 'superseded'].includes(claim.status)) return [];
  if (claim.status === 'rejected') return ['resend', 'void'];
  if (claim.status === 'approved') return ['resend', 'void'];
  if (SENT.includes(claim.status)) return [...(claim.primary_claim_id ? [] : ['corrected' as Kind]), ...(['adjudicated', 'closed'].includes(claim.status) && !claim.primary_claim_id ? ['next_payer' as Kind] : []), 'void'];
  return [];
}

export function RebillModal({ claims, onClose, onDone }: { claims: Claim[] | null; onClose: () => void; onDone?: () => void }) {
  const refresh = useBillingRefresh();
  const list = useMemo(() => claims ?? [], [claims]);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const state = (c: Claim): RowState => rows[c.id] ?? { type: allowed(c)[0] ?? null, payerClaimNumber: c.payer_claim_number ?? '', sendBy: 'usual' };
  const set = (c: Claim, patch: Partial<RowState>) => setRows((all) => ({ ...all, [c.id]: { ...state(c), ...patch } }));
  const doable = list.filter((c) => state(c).type);
  const missingNumber = doable.filter((c) => state(c).type === 'corrected' && !state(c).payerClaimNumber.trim());
  const close = () => { setRows({}); setReason(''); setResults(null); setError(null); onClose(); };
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const out = await billingPost<{ results: Result[] }>('/claims/rebill', { reason: reason.trim(), rows: doable.map((c) => { const s = state(c); return { claimId: c.id, type: s.type, payerClaimNumber: s.payerClaimNumber.trim() || null, sendBy: s.sendBy === 'usual' ? null : s.sendBy }; }) });
      setResults(out.results); refresh(); onDone?.();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <Modal
      open={Boolean(claims)} onCancel={close} width={1040} destroyOnHidden title={results ? 'What was done' : `Rebill ${count(list.length, 'claim')}`}
      footer={results
        ? [<Button key="done" type="primary" onClick={close}>Done</Button>]
        : [<Button key="cancel" onClick={close}>Cancel</Button>, <Button key="run" type="primary" loading={busy} disabled={!doable.length || reason.trim().length < 3 || missingNumber.length > 0} onClick={() => void run()}>Rebill {count(doable.length, 'claim')}</Button>]}
    >
      {results ? (
        <Table
          size="small" rowKey="claimId" dataSource={results} pagination={false} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Claim', render: (_, r) => <Link to={paths.claim(r.claimId)}>{r.number}</Link> },
            { title: 'Result', render: (_, r) => (r.ok ? <Tag color="green" variant="filled">Done</Tag> : <Tag color="red" variant="filled">Not done</Tag>) },
            { title: 'What happened', dataIndex: 'message', render: (text: string) => <span className="bl-rep-wrap">{text}</span> },
            { title: 'Next', render: (_, r) => (r.ok && r.newClaimId ? <Link to={paths.claim(r.newClaimId)}>Open {r.newNumber}</Link> : null) },
          ]}
        />
      ) : (
        <div className="bl-rebill">
          <Typography.Paragraph type="secondary">Nothing is sent from here. Each new claim is a draft to check, approve and send. The originals stay on file. A corrected claim replaces the original with the payer; “fix and send again” is for a claim the payer never accepted.</Typography.Paragraph>
          <Table
            size="small" rowKey="id" dataSource={list} pagination={false} scroll={{ x: 'max-content', y: 360 }}
            columns={[
              { title: 'Claim', render: (_, c) => <div><Link to={paths.claim(c.id)}>{c.number}</Link><div className="bl-hint">{label(c, 'member_id', '')}</div></div> },
              { title: 'Status', render: (_, c) => <PickTag list="claim_status" value={c.status} /> },
              { title: 'File to', render: (_, c) => (state(c).type === 'next_payer' ? 'The next payer on the member’s coverage' : label(c, 'payer_id', '—')) },
              { title: 'Billed', align: 'right', render: (_, c) => <Money value={c.total_charge} /> },
              {
                title: 'What to do', render: (_, c) => (allowed(c).length
                  ? <Select aria-label={`What to do with ${c.number}`} className="bl-rebill-kind" value={state(c).type} onChange={(v) => set(c, { type: v })} options={KINDS.filter((k) => allowed(c).includes(k.value))} />
                  : <span className="bl-hint">Cannot be rebilled in this state</span>),
              },
              {
                title: 'Payer’s number for the original', render: (_, c) => (['corrected', 'void'].includes(String(state(c).type))
                  ? <Input aria-label={`Payer’s claim number for ${c.number}`} className="bl-rebill-number" value={state(c).payerClaimNumber} status={state(c).type === 'corrected' && !state(c).payerClaimNumber.trim() ? 'error' : undefined} onChange={(e) => set(c, { payerClaimNumber: e.target.value })} maxLength={50} />
                  : <span className="ss-empty">—</span>),
              },
              {
                title: 'Send by', render: (_, c) => (state(c).type && state(c).type !== 'resend'
                  ? <Select aria-label={`How ${c.number} will go`} className="bl-rebill-send" value={state(c).sendBy} onChange={(v) => set(c, { sendBy: v })} options={[{ value: 'usual', label: 'Usual route' }, { value: 'edi_837p', label: 'Electronic' }, { value: 'paper', label: 'Paper' }, { value: 'portal', label: 'Portal' }]} />
                  : <span className="ss-empty">—</span>),
              },
            ]}
          />
          {missingNumber.length > 0 && <Alert type="warning" showIcon title="A corrected claim must name the payer’s number for the original" description={`Enter it for ${missingNumber.map((c) => c.number).join(', ')}. It is on the remittance or in the payer’s portal.`} />}
          <label htmlFor="bl-rebill-reason"><Typography.Text strong>Why are these rebilled?</Typography.Text> <Typography.Text type="secondary">Kept in each claim’s history.</Typography.Text></label>
          <Input.TextArea id="bl-rebill-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <Alert type="error" showIcon title={error} />}
        </div>
      )}
    </Modal>
  );
}
