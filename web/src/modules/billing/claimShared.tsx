// What the claim list and the claim page share: how a claim stands, what its checks found and where each is fixed, and the approval.
// Follows the claim worklists of the leading clearinghouses and practice systems: the finding stands beside the claim and leads to its place.
import { App, Button, Checkbox, Form, Input } from 'antd';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { Situation } from '../../ui/Page';
import { Stages, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { billingPost, useBillingRefresh, useSettings } from './data';
import { count, errorText, FormDialog, paths, usePickLabel, ClaimStatus } from './shared';
import { correctionFor } from './corrections';
import type { Claim, ClaimFinding, ScrubIssue, Submission, RejectionReason } from './types';

export const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
export const WAY_LABEL: Record<string, string> = { edi_837p: 'Electronic file', portal: 'Payer’s website', paper: 'Paper', invoice: 'Invoice' };
/** What kind of claim it is, in a word; an original claim to the first payer says nothing. */
export const kindOf = (c: Pick<Claim, 'frequency' | 'payer_rank'>) => [c.frequency === '7' ? 'Replacement' : c.frequency === '8' ? 'Void' : null, Number(c.payer_rank ?? 1) === 2 ? 'Secondary' : Number(c.payer_rank ?? 1) > 2 ? 'Tertiary' : null].filter(Boolean).join(', ');

export const ClaimTags = ({ claim }: { claim: Pick<Claim, 'status' | 'frequency' | 'payer_rank'> & { payer_decision?: string | null } }) => <span className="bl-row"><ClaimStatus claim={claim} />{kindOf(claim) && <Status tone="none">{kindOf(claim)}</Status>}</span>;

/** The agency's own tags on a claim, in words. */
export function ClaimTagList({ claim }: { claim: Pick<Claim, 'tags' | 'worked'> }) {
  const pick = usePickLabel(); const words = [...(claim.worked ? ['Worked'] : []), ...(claim.tags ?? []).map((t) => pick('claim_tag', t))];
  return words.length ? <>{words.join(', ')}</> : null;
}
export function ScrubTag({ claim }: { claim: Pick<Claim, 'scrub_passed' | 'scrub_results' | 'status'> }) {
  const r = claim.scrub_results; if (!r) return <Status tone="none">Not checked</Status>;
  if (r.errors?.length) return <Status tone="bad">{count(r.errors.length, 'error')}</Status>;
  return r.warnings?.length ? <Status tone="warn">{count(r.warnings.length, 'warning')}</Status> : <>Passed</>;
}

// ----- Findings and their places -----
const PLACE: Record<string, string> = { member: 'Member', coverage: 'Coverage', payer: 'Health plan', payer_contract: 'Contract', billing_provider: 'Billing provider', authorization: 'Authorization', county_authorization: 'County referral', staff_profile: 'Staff member', note: 'Note', contact: 'Referring provider', rate: 'Rate', service_line: 'Charge', site: 'Site', claim: 'Claim' };
export const placeName = (object: string) => PLACE[object] ?? 'Record';
/** The page of a record that a claim takes values from. */
export const placeOf = (object: string, id: string, field?: string | null) => (object === 'payer_contract' ? paths.setupAt('contracts', id) : object === 'note' ? `/notes/${id}` : object === 'service_line' ? `${paths.charges}?tab=all&charge=${id}` : `${paths.record(object, id)}${field ? `?edit=1&field=${field}` : ''}`);

/** One finding as a line of the notice, with the button that goes to the field. `onCharge` and `onClaim` open what can be changed on the claim page itself. */
export function claimFinding(f: ClaimFinding, tone: 'bad' | 'warn', o: { onCharge?: (id: string, field: string | null) => void; onClaim?: (field: string | null, at?: string) => void; claimId: string }): Situation {
  const fix = f.fix; let action: Situation['action'];
  if (f.staff_user_id) action = <Link className="ant-btn ant-btn-default ant-btn-sm" to={`/workforce/staff/${f.staff_user_id}?tab=credentials`}>Staff member</Link>;
  else if (fix?.object === 'service_line' && o.onCharge) action = <Button size="small" onClick={() => o.onCharge!(fix.id, fix.field)}>Correct charge</Button>;
  else if (fix?.object === 'claim' && fix.id === o.claimId) action = o.onClaim ? <Button size="small" onClick={() => o.onClaim!(fix.field, fix.at)}>Correct claim</Button> : undefined;
  else if (fix?.field === 'medicare_mac') action = <Link className="ant-btn ant-btn-default ant-btn-sm" to={paths.setupAt('medicare')}>Medicare setup</Link>;
  else if (fix) action = <Link className="ant-btn ant-btn-default ant-btn-sm" to={placeOf(fix.object, fix.id, fix.field)}>{placeName(fix.object)}</Link>;
  // With each failed check: what to correct and where the check comes from (TELE-190). The person makes the change.
  const line = f.line && !f.message.startsWith(`Line ${f.line}`) ? `Service line ${f.line}. ` : ''; const c = f.code === 'rejection' ? null : correctionFor(f.code);
  return { tone, title: f.message, why: c ? `${line}${c.correction ? `Suggested: ${c.correction} ` : ''}Source: ${c.source}.` : line || undefined, action };
}
/** The findings as notices. What is missing from the institutional details is filled in at one place, so it is said once. */
export function claimFindings(all: ClaimFinding[], tone: 'bad' | 'warn', o: Parameters<typeof claimFinding>[2]): Situation[] {
  const what = (f: ClaimFinding) => (f.fix?.object === 'claim' && f.fix.field === 'facility' ? /^(?:The )?(.+?) is required/.exec(f.message)?.[1] : undefined);
  const missing = all.filter(what); if (missing.length < 2) return all.map((f) => claimFinding(f, tone, o));
  const words = missing.map((f) => { const w = what(f)!; return w.charAt(0).toLowerCase() + w.slice(1); });
  return [{ ...claimFinding(missing[0]!, tone, o), title: `Institutional details are missing: ${words.slice(0, -1).join(', ')} and ${words.at(-1)}` }, ...all.filter((f) => !missing.includes(f)).map((f) => claimFinding(f, tone, o))];
}

/** What the payer turned back, one line for each reason, with the way to the field. The words of its file are under "Show details". */
export function rejections(reasons: RejectionReason[], o: Parameters<typeof claimFinding>[2]): Situation[] {
  return reasons.map((r) => ({ ...claimFinding({ code: 'rejection', message: r.text, fix: r.fix } as ClaimFinding, 'bad', o), details: r.detail }));
}

// ----- Approval -----
export const releaseStatement = (claims: number) => (claims === 1 ? 'I reviewed this claim; it reflects documented services.' : 'I reviewed these claims; they reflect documented services.');
type Approvable = Pick<Claim, 'id' | 'number' | 'scrub_results' | 'prepared_by'>;
/** Approving runs the checks once more, asks why each kind of warning is accepted, and asks for the release statement. One claim or many. */
export function ApproveModal(props: { claims: Approvable[] | null; onClose: () => void; onDone?: () => void }) { return props.claims?.length ? <Approve {...props} claims={props.claims} /> : null; }
function Approve({ claims, onClose, onDone }: { claims: Approvable[]; onClose: () => void; onDone?: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const { meta } = useMeta(); const settings = useSettings(); const [unchanged, setUnchanged] = useState(false); const finished = useRef(new Set<string>());
  // Separation of duties: say at once which claims this person prepared and cannot approve.
  const own = settings.data?.settings.separationOfDuty ? claims.filter((c) => c.prepared_by === meta.user.id) : []; const mine = claims.filter((c) => !own.includes(c)); const one = claims.length === 1;
  // Each kind of warning is accepted with its own reason (BILL-083); the reason applies to every claim that has it.
  const kinds = [...new Map(mine.flatMap((c) => (c.scrub_results?.warnings ?? []).map((w: ScrubIssue) => [w.code, w] as const))).values()]; const slot = (code: string) => `r_${kinds.findIndex((k) => k.code === code)}`;
  const save = async (v: Record<string, unknown>) => {
    const failed: string[] = []; const before = finished.current.size;
    for (const c of mine.filter((x) => !finished.current.has(x.id))) {
      try { await billingPost(`/claims/${c.id}/approve`, { acknowledgeWarnings: kinds.length > 0, reasons: Object.fromEntries(kinds.map((k) => [k.code, String(v[slot(k.code)] ?? '').trim()])), payerFixed: String(v.payer_fixed ?? '').trim() || null }); finished.current.add(c.id); }
      catch (e) { if (e instanceof ApiError && e.code === 'unchanged_after_rejection') setUnchanged(true); failed.push(one ? errorText(e) : `${c.number}: ${errorText(e)}`); }
    }
    if (finished.current.size > before) { message.success(one ? 'Claim approved' : `${count(finished.current.size, 'claim')} approved`); refresh(); }
    if (failed.length) throw new Error(failed.join(' ')); onDone?.();
  };
  return (
    <FormDialog<Record<string, unknown>> title={one ? `Approve claim ${claims[0]!.number}` : `Approve ${count(claims.length, 'claim')}`} ok="Approve" wide={kinds.length > 0} disabled={!mine.length} onClose={onClose} onSave={save}
      about={own.length ? (mine.length ? `You prepared ${count(own.length, 'claim')} of these. Someone else approves ${own.length === 1 ? 'it' : 'them'}; the other ${count(mine.length, 'claim')} can be approved here.` : `You prepared ${own.length === 1 ? 'this claim' : 'these claims'}, so someone else approves ${own.length === 1 ? 'it' : 'them'}.`) : undefined}>
      {kinds.map((k) => {
        const on = mine.filter((c) => (c.scrub_results?.warnings ?? []).some((x: ScrubIssue) => x.code === k.code)); const says = [...new Set(on.flatMap((c) => (c.scrub_results?.warnings ?? []).filter((x: ScrubIssue) => x.code === k.code).map((x: ScrubIssue) => x.message)))];
        return <div key={k.code} className="bl-warning"><p>{says.map((s) => <span key={s}>{s}</span>)}{claims.length > 1 && <span className="ss-quiet">{on.map((c) => c.number).join(', ')}</span>}</p><Form.Item name={slot(k.code)} label="Reason for approval" rules={[{ required: true, whitespace: true, min: 3, message: 'A reason is required.' }]}><Input maxLength={1000} /></Form.Item></div>;
      })}
      {unchanged && <Form.Item name="payer_fixed" label="Payer’s correction" rules={[{ required: true, whitespace: true, message: 'Enter what the payer corrected.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>}
      {mine.length > 0 && <Form.Item name="agreed" valuePropName="checked" rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Confirm that you reviewed it.'))) }]}><Checkbox>{releaseStatement(claims.length)}</Checkbox></Form.Item>}
    </FormDialog>
  );
}

// ----- Claim status -----
/** The way of a claim from draft to the payer's decision. A rejected claim stands at Sent; a replaced or voided one has no way to go. */
export function ClaimStages({ claim, submission, decided }: { claim: Claim; submission: Submission | null; /** The payer’s decision in words. */ decided?: string }) {
  const phone = useSize() === 'phone'; if (['voided', 'superseded'].includes(claim.status)) return null;
  if (phone && claim.status === 'draft') return null; // Nothing has happened yet, and the mark beside the name says so.
  const at = { draft: 0, approved: 1, submitted: 2, rejected: 2, accepted: 3, adjudicated: 4, closed: 5 }[claim.status] ?? 0; const day = (v: string | null | undefined) => (v ? formatDate(v) : undefined); const answered = submission?.answered_on ?? submission?.ack_277_at;
  return <Stages label="Claim status" at={at} items={[
    { key: 'draft', label: 'Draft', note: day(claim.created_at as string | undefined) }, { key: 'approved', label: 'Approved', note: day(claim.approved_at) }, { key: 'sent', label: claim.status === 'rejected' ? 'Rejected' : 'Submitted', note: at >= 2 ? day(claim.submitted_at) : undefined },
    { key: 'accepted', label: 'Accepted by payer', note: at >= 3 ? day(answered) : undefined }, { key: 'decided', label: decided ?? 'Decided', note: day(claim.adjudicated_at) },
  ]} />;
}
