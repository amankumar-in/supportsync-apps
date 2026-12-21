// Claims: tags, the release statement, the four delivery levels and the actions shared by the claim list and the claim page.
import { CheckCircleFilled, CheckOutlined, CloseCircleFilled, ClockCircleOutlined, MinusCircleOutlined } from '@ant-design/icons';
import { useMeta } from '../../lib/meta';
import { Alert, App, Checkbox, Input, Modal, Steps, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { billingPost, useBillingRefresh, useSettings } from './data';
import { count, errorText, PickTag } from './shared';
import type { Claim, ScrubIssue, Submission } from './types';

/** "Replacement" and "Void" are shown beside the status; an original claim shows its status alone. */
export function ClaimTags({ claim }: { claim: Pick<Claim, 'status' | 'frequency' | 'payer_rank'> }) {
  return (
    <span className="bl-row">
      <PickTag list="claim_status" value={claim.status} />
      {claim.frequency === '7' && <Tooltip title="Claim frequency code 7: replaces a claim the payer already has."><Tag color="purple" variant="filled">Replacement (7)</Tag></Tooltip>}
      {claim.frequency === '8' && <Tooltip title="Claim frequency code 8: tells the payer to cancel a claim it already has."><Tag color="magenta" variant="filled">Void (8)</Tag></Tooltip>}
      {Number(claim.payer_rank ?? 1) > 1 && <Tooltip title="Billed to the member’s next payer after the first one decided."><Tag variant="filled">{Number(claim.payer_rank) === 2 ? 'Secondary' : 'Tertiary'}</Tag></Tooltip>}
    </span>
  );
}

/** The agency's own tags on a claim, and whether someone has worked it. */
export function ClaimTagList({ claim }: { claim: Pick<Claim, 'tags' | 'worked'> }) {
  const { option } = useMeta();
  const tags = claim.tags ?? [];
  if (!tags.length && !claim.worked) return null;
  return (
    <span className="bl-row">
      {claim.worked && <Tag color="green" variant="outlined" icon={<CheckOutlined />}>Worked</Tag>}
      {tags.map((t) => { const o = option('claim_tag', t); return <Tag key={t} color={o?.color && o.color !== 'default' ? o.color : undefined}>{o?.label ?? t}</Tag>; })}
    </span>
  );
}

export function ScrubTag({ claim }: { claim: Pick<Claim, 'scrub_passed' | 'scrub_results' | 'status'> }) {
  const r = claim.scrub_results;
  if (!r) return <Tag variant="filled">Not checked yet</Tag>;
  if (r.errors?.length) return <Tooltip title={r.errors.map((e) => e.message).join(' ')}><Tag color="red" variant="filled">{count(r.errors.length, 'error')}</Tag></Tooltip>;
  if (r.warnings?.length) return <Tooltip title={r.warnings.map((e) => e.message).join(' ')}><Tag color="gold" variant="filled">{count(r.warnings.length, 'warning')}</Tag></Tooltip>;
  return <Tag color="green" variant="filled">Clean</Tag>;
}

export const RELEASE_STATEMENT = 'I reviewed these claims; they reflect documented services.';

/** Approving runs the checks once more, shows the warnings to accept, and asks for the release statement. One claim or many. */
export function ApproveModal({ claims, onClose, onDone }: { claims: Array<Pick<Claim, 'id' | 'number' | 'scrub_results' | 'prepared_by'>> | null; onClose: () => void; onDone?: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<Array<{ number: string; message: string }>>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const { meta } = useMeta();
  const settings = useSettings(Boolean(claims));
  // Separation of duties: say at once which claims this person prepared and cannot approve.
  const ownClaims = settings.data?.settings.separationOfDuty ? (claims ?? []).filter((c) => c.prepared_by === meta.user.id) : [];
  const warnings = (claims ?? []).flatMap((c) => (c.scrub_results?.warnings ?? []).map((w: ScrubIssue) => ({ number: c.number, message: w.message })));
  // Each kind of warning is accepted with its own reason (BILL-083); the reason applies to every claim that has it.
  const kinds = [...new Map((claims ?? []).flatMap((c) => (c.scrub_results?.warnings ?? []).map((w: ScrubIssue) => [w.code, w] as const))).values()];
  const missing = kinds.filter((k) => (reasons[k.code] ?? '').trim().length < 3).length;
  const close = () => { setAgreed(false); setFailures([]); setReasons({}); onClose(); };
  const submit = async () => {
    if (!claims) return;
    setBusy(true); setFailures([]);
    const failed: Array<{ number: string; message: string }> = [];
    for (const c of claims) {
      if (ownClaims.some((o) => o.id === c.id)) { failed.push({ number: c.number, message: 'You prepared this claim, so someone else must approve it.' }); continue; }
      try { await billingPost(`/claims/${c.id}/approve`, { acknowledgeWarnings: kinds.length > 0, reasons: Object.fromEntries(Object.entries(reasons).map(([k, v]) => [k, v.trim()])) }); }
      catch (e) { failed.push({ number: c.number, message: errorText(e) }); }
    }
    setBusy(false); refresh();
    const ok = claims.length - failed.length;
    if (ok) message.success(`${count(ok, 'claim')} approved. ${ok === 1 ? 'It is' : 'They are'} ready to send.`);
    if (failed.length) setFailures(failed); else { close(); onDone?.(); }
  };
  return (
    <Modal
      open={Boolean(claims)} title={claims?.length === 1 ? `Approve claim ${claims[0]!.number}` : `Approve ${count(claims?.length ?? 0, 'claim')}`}
      okText="Approve" okButtonProps={{ disabled: !agreed || missing > 0 || ownClaims.length === (claims?.length ?? 0), loading: busy }} onOk={() => void submit()} onCancel={close} destroyOnHidden
    >
      <div className="bl-stack">
        {ownClaims.length > 0 && <Alert type="warning" showIcon title={ownClaims.length === (claims?.length ?? 0) ? 'You prepared this, so someone else must approve it' : `You prepared ${count(ownClaims.length, 'of these claims', 'of these claims')}; someone else must approve ${ownClaims.length === 1 ? 'it' : 'them'}`} description={ownClaims.length < (claims?.length ?? 0) ? `Approving here approves the other ${count((claims?.length ?? 0) - ownClaims.length, 'claim')} only.` : 'Your agency requires two people: one prepares, another approves.'} />}
        <Typography.Paragraph type="secondary">The checks run once more. Approval stores your name, the time and the checker’s results, and freezes what the claim says. It is a logged approval, not an electronic signature. Nothing is sent until the claim goes into a batch or you record a manual submission.</Typography.Paragraph>
        {warnings.length > 0 && (
          <Alert type="warning" showIcon title={`${count(kinds.length, 'warning')} to accept, each with a reason`} description={(
            <div className="bl-stack-tight">
              {kinds.map((k) => {
                const on = (claims ?? []).filter((c) => (c.scrub_results?.warnings ?? []).some((x: ScrubIssue) => x.code === k.code)).map((c) => c.number);
                return (
                  <div key={k.code} className="bl-stack-tight">
                    {[...new Set((claims ?? []).flatMap((c) => (c.scrub_results?.warnings ?? []).filter((x: ScrubIssue) => x.code === k.code).map((x: ScrubIssue) => x.message)))].map((text) => <span key={text}>{text}</span>)}
                    {claims && claims.length > 1 && <span className="bl-hint">On {on.join(', ')}</span>}
                    <Input value={reasons[k.code] ?? ''} onChange={(e) => setReasons((r) => ({ ...r, [k.code]: e.target.value }))} maxLength={1000} placeholder="Why the claim can go with this (kept with the approval)" aria-label={`Reason for accepting: ${k.message}`} />
                  </div>
                );
              })}
            </div>
          )} />
        )}
        <Checkbox checked={agreed} onChange={(e) => setAgreed(e.target.checked)}><strong>{RELEASE_STATEMENT}</strong></Checkbox>
        {failures.length > 0 && <Alert type="error" showIcon title={`${count(failures.length, 'claim')} could not be approved`} description={<ul className="bl-plain-list">{failures.map((f) => <li key={f.number}><strong>{f.number}:</strong> {f.message}</li>)}</ul>} />}
      </div>
    </Modal>
  );
}

// ----- The four delivery levels -----
type Level = 'done' | 'bad' | 'waiting' | 'none';
const ICONS: Record<Level, React.ReactNode> = { done: <CheckCircleFilled />, bad: <CloseCircleFilled />, waiting: <ClockCircleOutlined />, none: <MinusCircleOutlined /> };
const STEP: Record<Level, 'finish' | 'error' | 'process' | 'wait'> = { done: 'finish', bad: 'error', waiting: 'process', none: 'wait' };

/** Transmission, file acknowledgment (999), claim acknowledgment (277CA) and the payer's decision, each shown separately. */
export function DeliveryLevels({ claim, submission }: { claim: Claim; submission: Submission | null }) {
  const electronic = !submission || submission.route === 'edi_837p';
  const sent: Level = submission?.sent_at ? 'done' : submission?.errors ? 'bad' : submission ? 'waiting' : 'none';
  const file: Level = !electronic ? 'none' : submission?.ack_999_result ? (/reject|^R$/i.test(submission.ack_999_result) ? 'bad' : 'done') : submission?.sent_at ? 'waiting' : 'none';
  // Only a 277CA that actually arrived counts; a payer number from a remittance or a portal is not a claim acknowledgment.
  const rejectedBy999 = Boolean(submission?.ack_999_result && /reject/i.test(submission.ack_999_result));
  const claimAck: Level = !electronic ? 'none' : submission?.ack_277_at ? (/reject/i.test(String(submission.ack_277_result ?? '')) || submission.status === 'rejected' ? 'bad' : 'done') : rejectedBy999 ? 'none' : submission?.sent_at && !claim.adjudicated_at ? 'waiting' : 'none';
  // Through a clearinghouse there are two acknowledgments: it took the claim, then the payer took it (BILL-155).
  const viaClearinghouse = Boolean(submission?.clearinghouse_ack_at);
  const clearing: Level = !viaClearinghouse ? 'none' : /reject/i.test(String(submission?.clearinghouse_ack_result ?? '')) ? 'bad' : 'done';
  const decided: Level = claim.adjudicated_at || ['adjudicated', 'closed'].includes(claim.status) ? 'done' : ['submitted', 'accepted'].includes(claim.status) ? 'waiting' : 'none';
  const items = [
    { title: 'Sent', level: sent, text: submission?.sent_at ? `${formatDateTime(submission.sent_at)}${submission.route && submission.route !== 'edi_837p' ? ` (${submission.route === 'portal' ? 'payer website' : submission.route})` : ''}` : submission?.errors ? 'The connection failed' : submission ? 'Prepared, not sent yet' : 'Not sent' },
    { title: 'File received (999)', level: file, text: !electronic ? 'Not used for this route' : submission?.ack_999_at ? `${submission.ack_999_result ?? ''} · ${formatDateTime(submission.ack_999_at)}` : file === 'waiting' ? 'Waiting for the payer' : '—' },
    ...(viaClearinghouse ? [{ title: 'Clearinghouse accepted', level: clearing, text: `${submission?.clearinghouse_ack_result ?? ''} · ${formatDateTime(submission?.clearinghouse_ack_at)}` }] : []),
    { title: viaClearinghouse ? 'Payer acknowledged (277CA)' : 'Claim acknowledged (277CA)', level: claimAck, text: !electronic ? 'Not used for this route' : submission?.ack_277_at ? `${claimAck === 'bad' ? 'Rejected' : 'Accepted for processing'} · ${formatDateTime(submission.ack_277_at)}` : claimAck === 'waiting' ? 'Waiting' : 'None received' },
    { title: 'Payer decided', level: decided, text: claim.adjudicated_at ? formatDateTime(claim.adjudicated_at) : decided === 'waiting' ? 'Waiting for a remittance' : '—' },
  ];
  return (
    <Steps
      className="bl-levels" size="small" responsive
      items={items.map((i) => ({ title: i.title, content: i.text, status: STEP[i.level], icon: ICONS[i.level] }))}
    />
  );
}
