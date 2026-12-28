// One claim: where it stands, what is in its way and where that is fixed, the next step, then its services, forms, sending, payments and history.
// Follows the claim detail of the leading clearinghouses: one line of state, one list of findings that lead to their field, one real next step.
import { withQuery } from '../../platform/Views';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Select, Skeleton, Tabs, type MenuProps } from 'antd';
import { cloneElement, isValidElement, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useSeen } from '../../lib/recent';
import { belongsTo } from '../../lib/belongs';
import { useWayBack } from '../../lib/way-back';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { ResultTag } from './remitShared';
import { DataTable } from '../../platform/DataTable';
import { useSize } from '../../ui/size';
import { Columns, Count, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Section, Side, type Situation, Sums } from '../../ui/Page';
import { useFundingFlag } from '../workforce/funding/flagNotice';
import { act } from '../cards/data';
import { ProofLink } from '../planforms/ProofFields';
import { RecordsCard } from './RecordsCard';
import { Service } from './Service';
import { CorrectChargeDrawer } from './ChargeForm';
import { diagnosesOf } from './chargeShared';
import { AttachDialog, ATTACHMENT_KIND, ATTACHMENT_WAY, AttachmentSentDialog, ChooseWayDialog, delayWords, EditClaimDialog, PayerAnswerDialog, RecordSubmissionDialog, StatusCheckDialog } from './claimDialogs';
import { ClaimExtra, extraFacts } from './ClaimExtra';
import { ClaimForms, downloadInvoice } from './ClaimForms';
import { ApproveModal, claimFindings, ClaimStages, ClaimTags, kindOf, placeName, placeOf, rejections, SENT, WAY_LABEL } from './claimShared';
import { billingPost, useBillingRefresh, useClaim, useClaimFiling, useSettings } from './data';
import { FacilityDrawer, FacilitySection } from './FacilityTab';
import { MoveBalance, NegativePayment } from './PayerCredits';
import { useSecondPerson } from './SecondPerson';
import { AdjustmentLine, count, DeadlineTag, errorText, label, LoadError, Money, NoAccess, paths, ClaimStatus, PickTag, ReasonModal, usePickLabel, type ReasonRequest } from './shared';
import { StatusChecks, Submissions } from './claimSending';
import { entryReason, inOrder, useReverseWriteOff } from './Ledger';
import type { Charge, Claim, ClaimDetail, ClaimSource, LedgerEntry, RemitLine } from './types';
import { WriteOffModal, type WriteOffTarget } from './WriteOff';

const TABS = ['claim', 'forms', 'sending', 'payments', 'history'] as const;
type Tab = (typeof TABS)[number];
/** The tabs of the earlier page, so that older links still open the right one. */
const OLD: Record<string, Tab> = { lines: 'claim', facility: 'claim', checks: 'claim', submissions: 'sending', status: 'sending', 'follow-up': 'payments', related: 'claim' };
const RELATION: Record<string, string> = { original: 'Original', replacement: 'Replacement', new_claim: 'New claim', void: 'Void', earlier_payer: 'Primary', later_payer: 'Secondary' };

/** The legal name goes on the claim; the name people know stands beside it. */
function BillingProvider({ claim }: { claim: Claim }) {
  const { can } = useMeta(); const provider = useRecord('billing_provider', can('billing_provider.view') ? claim.billing_provider_id ?? undefined : undefined).data; const brand = provider?.display_name as string | null | undefined;
  return <>{label(claim, 'billing_provider_id', 'None')}{brand && brand !== provider?.legal_name && <span className="bl-under">{brand}</span>}</>;
}

export function ClaimPage() {
  const { id } = useParams(); const { can } = useMeta(); useSeen('claim', id); const query = useClaim(id);
  if (!can('claim.view')) return <Page><NoAccess what="see claims" /></Page>;
  if (query.error && !query.data) return <Page><Head title="Claim" back={{ to: paths.claims, label: 'Claims' }} /><LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this claim" /></Page>;
  if (!query.data) return <Page><Head title="Claim" back={{ to: paths.claims, label: 'Claims' }} /><Skeleton active paragraph={{ rows: 12 }} /></Page>;
  return <ClaimView key={query.data.claim.id} detail={query.data} />;
}

type Ask = 'approve' | 'submission' | 'answer' | 'way' | 'edit' | 'status' | 'negative' | 'move' | 'attach' | 'facility' | 'extra' | null;

function ClaimView({ detail }: { detail: ClaimDetail }) {
  const { claim, lines, facility, submissions, workItems, remittanceLines, related, difference, way, findings, sources, attachments, route_missing, plan_payment } = detail;
  const phone = useSize() === 'phone'; const { can, meta } = useMeta(); const back = useWayBack(belongsTo(claim, can, 'claim') ?? { to: paths.claims, label: 'Claims' }); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useBillingRefresh(); const pick = usePickLabel(); const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? 'claim'; const tab: Tab = OLD[asked] ?? (TABS.includes(asked as Tab) ? (asked as Tab) : 'claim');
  const go = (next: string) => setParams((p) => { const n = new URLSearchParams(p); if (next === 'claim') n.delete('tab'); else n.set('tab', next); return n; }, { replace: true });
  const [ask, setAsk] = useState<Ask>(null); const [reason, setReason] = useState<ReasonRequest | null>(null); const [correcting, setCorrecting] = useState<{ charge: Charge; field: string | null } | null>(null); const [writeOff, setWriteOff] = useState<WriteOffTarget | null>(null); const [busy, setBusy] = useState<string | null>(null); const [sending, setSending] = useState<string | null>(null);
  const draft = claim.status === 'draft'; const approved = claim.status === 'approved'; const rejected = claim.status === 'rejected'; const sent = SENT.includes(claim.status); const isVoid = claim.frequency === '8'; const isFix = claim.frequency === '7';
  const settings = useSettings(); const ownWork = draft && Boolean(settings.data?.settings.separationOfDuty) && claim.prepared_by === meta.user.id; const nobody = useSecondPerson('claim', ownWork && can('billing.submit'));
  const twice = useFundingFlag({ claim: claim.id }); const filing = useClaimFiling(draft || approved || rejected ? claim.id : null); const latest = submissions[0] ?? null;
  const canSubmit = can('billing.submit'); const canFix = can('billing.correct'); const canReturn = canSubmit || canFix; const canPost = can('billing.post'); const canEdit = draft && can('claim.edit'); const canCorrect = draft && can('service_line.edit') && !claim.primary_claim_id;
  const byHand = latest?.transport === 'manual' && latest.status !== 'withdrawn'; const waiting = ['submitted', 'accepted'].includes(claim.status); const noAnswer = claim.status === 'submitted' && byHand && !latest.answered_on;
  const run = async (key: string, work: () => Promise<string | void>) => { setBusy(key); try { const done = await work(); if (done) message.success(done); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); } };

  const check = () => run('check', async () => { const r = await billingPost<{ result: { passed: boolean; errors: unknown[]; warnings: unknown[] } }>(`/claims/${claim.id}/scrub`); return r.result.passed ? (r.result.warnings.length ? `Checked, ${count(r.result.warnings.length, 'warning')}` : 'Checks passed') : `${count(r.result.errors.length, 'error')} found`; });
  const batch = () => run('batch', async () => { const { batch: b } = await billingPost<{ batch: { id: string } }>('/batches', { claimIds: [claim.id] }); navigate(paths.batch(b.id)); });
  const inquire = () => run('inquire', async () => { const r = await billingPost('/status-inquiry', { claimIds: [claim.id] }) as { results: Array<{ inquiry: { answered_at?: string | null } }> }; go('sending'); return r.results.every((x) => x.inquiry.answered_at) ? 'Claim status received' : 'Claim status request sent'; });
  const secondary = () => run('secondary', async () => { const r = await billingPost<{ claim: Claim | null; message: string | null }>(`/claims/${claim.id}/secondary`); if (!r.claim) throw new Error(r.message ?? 'No other coverage to bill.'); navigate(paths.claim(r.claim.id)); return 'Secondary claim created as a draft'; });
  const toDraft = () => setReason({ title: 'Return to draft', okText: 'Return to draft', onSubmit: async (why) => { await billingPost(`/claims/${claim.id}/return-to-draft`, { reason: why }); refresh(); message.success('Claim returned to draft'); } });
  const undo = () => setReason({ title: 'Undo submission', okText: 'Undo submission', label: 'What was recorded in error', about: 'The claim returns to approved, not sent. Use this only if it never reached the payer.', onSubmit: async (why) => { await act('undo_hand_submission', { claim_id: claim.id, reason: why }); refresh(); message.success('Submission taken back'); } });
  const replace = () => setReason({ title: 'Create replacement', okText: 'Create replacement', label: 'What is corrected', about: `The charges move to a new draft that replaces this claim${claim.payer_claim_number ? ` (payer number ${claim.payer_claim_number})` : ''}.`, onSubmit: async (why) => { const { claim: next } = await billingPost<{ claim: Claim }>(`/claims/${claim.id}/replace`, { reason: why }); refresh(); navigate(paths.claim(next.id)); } });
  const cancel = () => setReason({
    title: sent ? 'Void claim' : isFix ? 'Discard replacement' : 'Discard claim', okText: sent ? 'Create void claim' : 'Discard', danger: true,
    about: sent ? `A void claim tells the payer to cancel this one. Its ${count(lines.length, 'charge')} can no longer be billed.${Number(claim.total_paid ?? 0) > 0 ? ' The payer already paid, so an overpayment opens.' : ''}` : claim.original_claim_id ? 'The charges return to the previous claim.' : 'The charges go back to ready to bill and are checked again.',
    onSubmit: async (why) => { const r = await billingPost<{ voidClaim: Claim | null }>(`/claims/${claim.id}/void`, { reason: why }); refresh(); message.success(r.voidClaim ? 'Void claim created as a draft' : 'Claim discarded'); if (r.voidClaim) navigate(paths.claim(r.voidClaim.id)); },
  });
  const invoice = () => run('invoice', () => downloadInvoice(claim));
  const print = () => navigate(`${paths.claims}/print?ids=${claim.id}`);

  // ----- The next step, and the rest behind … -----
  const blocked = Boolean(findings && !findings.passed); const unchecked = draft && !findings;
  const electronic = way.way === 'edi_837p';
  // An error with a way to the field: correcting it leads, and the check follows by itself or from the menu.
  const step = draft ? (!blocked && !unchecked && !canSubmit ? null : blocked || unchecked ? <Button type="primary" loading={busy === 'check'} onClick={() => void check()}>{unchecked ? 'Check claim' : 'Check again'}</Button> : ownWork ? null : <Button type="primary" onClick={() => setAsk('approve')}>Approve</Button>)
    : approved && canSubmit ? (electronic ? (claim.batch_id ? <Button type="primary" onClick={() => navigate(withQuery(paths.batches, `q=${claim.batch_id}`))}>Go to batch {claim.batch_id}</Button> : <Button type="primary" loading={busy === 'batch'} onClick={() => void batch()}>Create batch</Button>) : <Button type="primary" onClick={() => setAsk('submission')}>Record submission</Button>)
      : rejected && canReturn ? <Button type="primary" onClick={toDraft}>Return to draft</Button> : noAnswer && canSubmit ? <Button type="primary" onClick={() => setAsk('answer')}>Record payer’s answer</Button> : null;
  const beside = approved && !electronic ? (way.way === 'paper' ? <Button onClick={print}>Print form</Button> : way.way === 'invoice' ? <Button loading={busy === 'invoice'} onClick={() => void invoice()}>Download invoice</Button> : <Button onClick={() => go('forms')}>Website worksheet</Button>)
    : waiting && !byHand ? <Button loading={busy === 'inquire'} onClick={() => void inquire()}>Check status with payer</Button> : null;
  const correctable = sent && !isVoid && canFix && !claim.primary_claim_id;
  const items = ([
    draft && !unchecked && { key: 'check', label: 'Check again', onClick: () => void check() },
    canEdit && !isVoid && { key: 'edit', label: 'Edit claim', onClick: () => setAsk('edit') },
    canEdit && claim.form !== '837i' && { key: 'extra', label: 'Accident, hospital, laboratory and referral details', onClick: () => setAsk('extra') },
    canEdit && facility && !isVoid && { key: 'facility', label: 'Institutional details', onClick: () => setAsk('facility') },
    approved && electronic && !claim.batch_id && canSubmit && { key: 'manual', label: 'Record submission', onClick: () => setAsk('submission') },
    (draft || approved || rejected) && canSubmit && claim.form !== 'invoice' && !claim.batch_id && { key: 'way', label: 'Choose submission method', onClick: () => setAsk('way') },
    approved && canReturn && { key: 'draft', label: 'Return to draft', onClick: toDraft },
    claim.status === 'accepted' && byHand && canSubmit && { key: 'answer', label: 'Record payer’s answer', onClick: () => setAsk('answer') },
    waiting && { key: 'status', label: 'Record a status check', onClick: () => setAsk('status') },
    noAnswer && canSubmit && { key: 'undo', label: 'Undo submission', onClick: undo },
    correctable && { key: 'replace', label: 'Create replacement', onClick: replace },
    ['adjudicated', 'closed'].includes(claim.status) && !isVoid && can('claim.create') && { key: 'secondary', label: 'Bill next payer', onClick: () => void secondary() },
    claim.status === 'adjudicated' && Number(claim.balance ?? 0) > 0 && can('billing.request_write_off') && { key: 'writeoff', label: 'Write off balance', onClick: () => setWriteOff({ claimId: claim.id, label: `claim ${claim.number}`, balance: claim.balance }) },
    claim.status === 'adjudicated' && !isVoid && can('service_line.edit') && { key: 'move', label: 'Move balance', onClick: () => setAsk('move') },
    ['adjudicated', 'closed'].includes(claim.status) && canPost && { key: 'negative', label: 'Post negative payment', onClick: () => setAsk('negative') },
    can('claim.edit') && !['approved', 'voided', 'superseded'].includes(claim.status) && { key: 'attach', label: 'Add attachment', onClick: () => setAsk('attach') },
    can('claim.edit') && { key: 'worked', label: claim.worked ? 'Mark not worked' : 'Mark worked', onClick: () => void run('worked', async () => { await billingPost('/claims/worked', { claimIds: [claim.id], worked: !claim.worked }); return claim.worked ? 'Marked not worked' : 'Marked worked'; }) },
    claim.form !== 'invoice' && !(approved && way.way === 'paper') && { key: 'print', label: facility ? 'Print UB-04' : 'Print CMS-1500', onClick: print },
    claim.form === 'invoice' && !approved && { key: 'invoice', label: 'Download invoice', onClick: () => void invoice() },
    can('billing_transaction.view') && lines.length > 0 && { key: 'history', label: 'Print payment history', onClick: () => navigate(`${paths.postedPrint}?claim=${claim.id}`) },
    { key: 'record', label: 'Full record', onClick: () => navigate(paths.record('claim', claim.id)) },
    canFix && ((draft && !(isVoid && claim.original_claim_id)) || rejected || correctable) && { type: 'divider' as const },
    canFix && ((draft && !(isVoid && claim.original_claim_id)) || rejected || correctable) && { key: 'void', danger: true, label: sent ? 'Void claim' : isFix ? 'Discard replacement' : 'Discard claim', onClick: cancel },
  ] as Array<NonNullable<MenuProps['items']>[number] | false>).filter(Boolean) as NonNullable<MenuProps['items']>;

  // ----- What is in the way, once -----
  const goes = { claimId: claim.id, onCharge: canCorrect ? (id: string, field: string | null) => { const charge = lines.find((l) => l.id === id); if (charge) setCorrecting({ charge, field }); } : undefined, onClaim: canEdit ? (field: string | null, at?: string) => (field === 'facility' ? (setFocus(at), setAsk('facility')) : field === 'delay_reason' ? (setFocus(field), setAsk('edit')) : field?.startsWith('outside_lab') ? (setFocus(field), setAsk('extra')) : canCorrect && lines[0] ? setCorrecting({ charge: lines[0], field: field === 'diagnosis_codes' ? 'diagnosis_1' : field === 'authorization_number' ? 'authorization_id' : field }) : setAsk('edit')) : undefined };
  // A follow-up item sends the person here to correct one field: `?correct=<charge or claim>.<field>`.
  const [focus, setFocus] = useState<string>(); const correct = params.get('correct'); const [met, setMet] = useState<string | null>(null);
  if (correct && correct !== met && draft) { setMet(correct); const [where, field] = correct.split('.'); if (where === 'claim') goes.onClaim?.(field ?? null); else if (where) goes.onCharge?.(where, field ?? null); }
  const turnedBack = detail.rejection ?? []; const returned = submissions.find((s) => s.status === 'rejected'); const open = workItems.filter((w) => !['resolved', 'closed'].includes(String(w.status))); const late = filing.data?.status && filing.data.status.state !== 'on_time' ? filing.data.status : null; const changed = approved ? sources.filter((s) => s.changed) : [];
  const small = 'ant-btn ant-btn-default ant-btn-sm'; const again = waiting && open.length === 1 && open[0]!.type === 'rejection' ? open[0]! : null; const newer = related.find((r) => ['replacement', 'new_claim'].includes(r.relation) && r.status !== 'voided');
  const errors = draft ? claimFindings(findings?.errors ?? [], 'bad', goes) : []; const fix = blocked && isValidElement<{ size?: string; type?: string; onClick?: unknown }>(errors[0]?.action) && errors[0].action.props.onClick ? errors[0].action : null; const work = !step && !fix && open.length > 0 && !rejected && !again;
  const main = fix ? cloneElement(fix, { size: undefined, type: 'primary' }) : step ?? (work && <Button type="primary" onClick={() => navigate(open.length === 1 ? paths.followUpItem(open[0]!.id) : `${paths.followUp}?claim=${claim.id}`)}>Go to follow-up</Button>);
  const said = new Set(open.map((o) => o.payer_reason_text ?? '')).size;
  const situations: Array<Situation | false | null | undefined | ""> = [
    ...(rejected ? rejections(turnedBack, goes) : []),
    rejected && { next: turnedBack.length > 0, tone: turnedBack.length ? 'info' : 'bad', title: turnedBack.length ? 'Return the claim to draft, correct it and send it again' : returned?.errors ?? 'The payer rejected this claim', why: open[0] || turnedBack.length ? undefined : 'Return it to draft, correct it and send it again.', action: open[0] && <Link className={small} to={paths.followUpItem(open[0].id)}>Follow-up {open[0].number}</Link>, details: [returned?.ack_999_result && `999: ${returned.ack_999_result}`, returned?.ack_277_result && `277CA: ${returned.ack_277_result}`].filter(Boolean).join('. ') || undefined },
    claim.status === 'superseded' && { tone: 'info', title: newer?.relation === 'new_claim' ? `Billed again on ${newer.number}` : `Replaced by ${newer?.number ?? 'a corrected claim'}`, action: newer && <Link className={small} to={paths.claim(newer.id)}>{newer.relation === 'new_claim' ? 'Go to new claim' : 'Go to replacement'}</Link> },
    claim.status === 'voided' && { tone: 'info', title: claim.void_reason ?? 'Voided', why: claim.voided_at ? formatDateTime(claim.voided_at) : undefined },
    ...errors.map((x, i) => (i === 0 && fix ? { ...x, action: undefined } : x)),
    late && { tone: late.state === 'late' || late.state === 'past' ? 'bad' as const : 'warn' as const, title: late.message, why: filing.data?.terms.confirmed === false ? 'The filing limit is not confirmed against the signed contract.' : undefined, action: canEdit && late.state === 'past' && !claim.delay_reason && <Button size="small" onClick={() => setAsk('edit')}>Add reason</Button> },
    draft && !blocked && !unchecked && !canSubmit && { tone: 'info', title: 'Passed its check, waits for approval', why: 'Your role does not approve claims. It stands under “Claims to approve” on the Home of who does.' },
    nobody, ownWork && !blocked && !unchecked && canSubmit && { tone: 'info', title: 'Ready for approval by someone else', why: 'You prepared this claim, so another person approves it.' },
    changed.length > 0 && { tone: 'warn', title: `Changed after the approval: ${[...new Set(changed.map((s) => `${placeName(s.object).toLowerCase()} ${s.name}`))].join(', ')}`, why: 'The claim will be sent as approved. Return it to draft to use the new values.', action: canReturn && <Button size="small" onClick={toDraft}>Return to draft</Button> },
    route_missing && { tone: 'warn', title: `${route_missing} has no approved way for ${way.way === 'edi_837p' ? 'claim files' : way.way === 'paper' ? 'paper claims' : way.way === 'invoice' ? 'invoices' : 'claims on its website'}`, why: 'This claim can be sent once it’s approved in Billing setup.', action: can('payer_contract.view') && <Link className={small} to={paths.setupAt('routes')}>Billing setup</Link> },
    approved && way.because && { tone: 'info', title: `This claim is sent ${way.way === 'edi_837p' ? 'in an electronic file' : way.way === 'paper' ? 'on paper' : 'through the payer’s website'}`, why: way.because },
    ...(draft ? claimFindings(findings?.warnings ?? [], 'warn', goes) : []),
    again && { tone: 'info', title: 'Sent again after a rejection', why: `The payer said: ${again.payer_reason_text ?? 'no reason given'}. The follow-up closes when the payer accepts the claim.`, action: <Link className={small} to={paths.followUpItem(again.id)}>Follow-up {again.number}</Link> },
    open.length > 0 && !rejected && !again && { tone: 'warn', title: open.length === 1 ? `${pick('work_item_type', open[0]!.type)}${open[0]!.payer_reason_text ? `: ${open[0]!.payer_reason_text}` : ''}` : `${count(open.length, 'follow-up item')} open`, why: open.length === 1 ? (open[0]!.deadline ? `Due ${formatDate(open[0]!.deadline)}` : undefined) : [...new Set(open.map((o) => o.payer_reason_text).filter(Boolean))].slice(0, 2).join(' ').replace(/^(?=.)/, said === 1 ? `${open.length === 2 ? 'Both' : 'All'}: ` : '') || undefined, action: !work && <Link className={small} to={open.length === 1 ? paths.followUpItem(open[0]!.id) : `${paths.followUp}?claim=${claim.id}`}>Follow-up</Link> },
  ];

  const dates = `${formatDate(claim.service_from)}${claim.service_to && claim.service_to !== claim.service_from ? ` to ${formatDate(claim.service_to)}` : ''}`;
  const others = related.filter((r) => r.id !== claim.id); const paidEarlier = claim.original_claim_id && isFix ? Math.round((lines.reduce((s, l) => s + Number(l.paid ?? 0), 0) - Number(claim.total_paid ?? 0)) * 100) / 100 : 0;
  const tabLabel = (words: string, n?: number) => <>{words}{n && !phone ? <Count n={n} /> : null}</>;
  const attach = attachments.find((a) => a.id === sending);
  return (
    <Page cards parts>
      <Head tab="Claim" back={phone && back.label === 'Charges and payments' ? { ...back, label: 'Account' } : back} title={label(claim, 'member_id', 'Member')} status={<ClaimTags claim={claim} />}
        about={<span className="bl-facts"><span>Claim {claim.number}, {label(claim, 'payer_id', 'Payer')}<i>, </i></span><span>{dates}</span>{claim.payer_claim_number && !phone && <span><i>, </i>payer number <span className="bl-code">{claim.payer_claim_number}</span></span>}</span>}
        actions={<><MoreActions items={items}>{beside}</MoreActions>{main}</>} />
      <Notice of={[...situations, twice]} />
      <Sums of={[
        ['Charged', <Money key="c" value={claim.total_charge} />], !claim.adjudicated_at && ['Expected', <Money key="e" value={claim.total_expected} />], claim.adjudicated_at && ['Paid', <Money key="p" value={claim.total_paid} />], paidEarlier > 0.005 && ['Paid on the original', <Link key="pe" to={paths.claim(String(claim.original_claim_id))}><Money value={paidEarlier} /></Link>],
        Number(claim.total_adjusted) !== 0 && ['Adjusted', <Money key="a" value={claim.total_adjusted} />], Number(claim.patient_responsibility) !== 0 && ['Member owes', <Money key="m" value={claim.patient_responsibility} />], Number(claim.written_off) !== 0 && ['Written off', <Money key="w" value={claim.written_off} />], Boolean(claim.adjudicated_at) && ['Balance', <Money key="b" value={claim.balance} />, 'main'],
      ]}><ClaimStages claim={claim} submission={latest} decided={claim.payer_decision ? pick('claim_decision', claim.payer_decision) : undefined} /></Sums>
      <Tabs className="ss-view-tabs" activeKey={tab} onChange={go} items={[{ key: 'claim', label: 'Claim' }, { key: 'forms', label: 'Forms' }, { key: 'sending', label: tabLabel('Submission', submissions.length + attachments.length) }, { key: 'payments', label: tabLabel('Payments', remittanceLines.length) }, { key: 'history', label: 'History' }]} />
      {tab === 'claim' && (
        <Columns side={<>
          <Side title="Details"><Facts items={[
            ['Member', <Link key="mem" to={paths.record('member', claim.member_id)}>{label(claim, 'member_id', 'Member')}</Link>], claim.adjudicated_at && ['Expected', <Money key="e" value={claim.total_expected} />], phone && claim.payer_claim_number && ['Payer claim number', <span key="pn" className="bl-code">{claim.payer_claim_number}</span>], ['Submission method', WAY_LABEL[way.way]], ['Billing type', pick('claim_form', claim.form)], claim.coverage_id && ['Coverage', <Link key="cov" to={paths.record('coverage', claim.coverage_id)}>{label(claim, 'coverage_id', 'Coverage')}</Link>], claim.contract_id && ['Contract', <Link key="con" to={placeOf('payer_contract', claim.contract_id)}>{label(claim, 'contract_id', 'Contract')}</Link>],
            ['Billing provider', <BillingProvider key="bp" claim={claim} />], ['Diagnoses', <span key="dx" className="bl-code">{claim.diagnosis_codes ?? 'None'}</span>], plan_payment && ['Plan’s deadline to pay', <span key="pp">{formatDate(plan_payment.mostly_by)} for 9 of 10 clean claims, {formatDate(plan_payment.nearly_all_by)} for 99 of 100</span>], claim.authorization_number && ['Authorization', <span key="au" className="bl-code">{claim.authorization_number}</span>], !sent && claim.filing_deadline && ['Filing deadline', <DeadlineTag key="fd" date={claim.filing_deadline} />], claim.delay_reason && ['Reason for late filing', delayWords(claim.delay_reason)],
            ['Prepared by', label(claim, 'prepared_by', '')], claim.approved_at && ['Approved by', label(claim, 'approved_by', '')], ...(claim.form === '837i' ? [] : extraFacts(claim, pick)), Boolean(claim.prior_payer_claim_number) && ['Corrects prior claim', String(claim.prior_payer_claim_number)], claim.notes && ['Notes', claim.notes], ['Tags', <ClaimTagPicker key="t" claim={claim} />],
          ]} /></Side>
          {others.length > 0 && <Side title="Related claims"><Facts items={others.map((r) => [RELATION[r.relation] ?? kindOf({ frequency: r.frequency, payer_rank: 1 }), <span key={r.id} className="bl-row"><Link to={paths.claim(r.id)}>{r.number}</Link><ClaimStatus claim={r} /></span>])} /></Side>}
        </>}>
          <Services detail={detail} told={open.length > 0} canCorrect={canCorrect} canSplit={canEdit && lines.length > 1 && !isFix && !isVoid} canRemove={canEdit && lines.length > 1 && !isVoid} onCorrect={(charge) => setCorrecting({ charge, field: null })} onDone={(w) => { refresh(); message.success(w); }} modal={modal} onError={(e) => message.error(errorText(e))} />
          {difference && difference.changes.length > 0 && <Section title={`Changed from ${difference.against.number}`} count={difference.changes.length}><DataTable scroll={{ x: 'max-content' }} opens={null} size="small" rowKey={(r) => `${r.line ?? 'claim'}-${r.field}`} pagination={false} dataSource={difference.changes} cards={['Before', 'After']} columns={[
            { title: 'What', key: 'f', render: (_, r) => <b>{r.label}{r.line === null ? '' : `, line ${r.line}`}</b> }, { title: 'Before', key: 'b', render: (_, r) => r.before ?? 'Nothing' }, { title: 'After', key: 'a', render: (_, r) => r.after ?? 'Nothing' },
          ]} /></Section>}
          {facility && <FacilitySection claim={claim} form={facility} document={detail.document} onEdit={canEdit && !isVoid ? () => setAsk('facility') : undefined} />}
          <RecordsCard object="task" title="Tasks" addText="New task" empty="No tasks" filters={[{ field: 'claim_id', op: 'eq', value: claim.id }]} defaults={{ claim_id: claim.id }} columns={['subject', 'assignee_id', 'due_date', 'status']} />
        </Columns>
      )}
      {tab === 'forms' && <ClaimForms claim={claim} way={way.way} />}
      {tab === 'sending' && <>
        <Submissions submissions={submissions} />
        <Section title="Attachments" count={attachments.length || undefined} extra={can('claim.edit') && !['approved', 'voided', 'superseded'].includes(claim.status) ? <Button size="small" onClick={() => setAsk('attach')}>Add attachment</Button> : undefined}>
          {attachments.length ? <DataTable scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="id" pagination={false} dataSource={attachments} cards={['Submission method', 'Sent']} columns={[
            { title: 'File', key: 'f', render: (_, a) => <ProofLink id={a.document_id} label={a.name ?? 'File'} /> }, { title: 'Description', key: 'k', render: (_, a) => ATTACHMENT_KIND[a.kind] ?? a.kind }, { title: 'Submission method', key: 'w', render: (_, a) => ATTACHMENT_WAY[a.way] ?? a.way }, { title: 'Control number', key: 'c', render: (_, a) => <span className="bl-code">{a.control}</span> },
            { title: 'Sent', key: 's', render: (_, a) => (a.sent_on ? <>{formatDate(a.sent_on)}{a.sent_by_name ? `, ${a.sent_by_name}` : ''}{a.reference ? `, ${a.reference}` : ''}{a.proof_document_id && <ProofLink id={a.proof_document_id} />}</> : a.way === 'AA' ? 'When the payer asks' : 'Not sent') },
            { title: '', key: 'm', render: (_, a) => { const steps = [!a.sent_on && !draft && canSubmit && { key: 'sent', label: 'Record as sent', onClick: () => setSending(a.id) }, !a.sent_on && can('claim.edit') && { key: 'off', label: 'Remove from claim', onClick: () => void run('off', async () => { await act('remove_claim_attachment', { attachment_id: a.id }); return 'Attachment removed'; }) }].filter((x) => x !== false); return <MoreActions items={steps as NonNullable<MenuProps['items']>} label={`Steps for ${a.name ?? 'the file'}`} />; } },
          ]} /> : <p className="ss-quiet">None</p>}
          {attachments.length > 0 && <p className="ss-quiet">Electronic attachments (275): Not connected</p>}
        </Section>
        <StatusChecks claim={claim} />
      </>}
      {tab === 'payments' && <Payments detail={detail} />}
      {tab === 'history' && <History claim={claim} sources={sources} canAdd={can('claim.edit')} />}

      <ApproveModal claims={ask === 'approve' ? [claim] : null} onClose={() => setAsk(null)} />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <CorrectChargeDrawer charge={correcting?.charge ?? null} field={correcting?.field} onClose={() => setCorrecting(null)} />
      {ask === 'submission' && <RecordSubmissionDialog claim={claim} way={way.way} onClose={() => setAsk(null)} />}
      {ask === 'answer' && <PayerAnswerDialog claim={claim} onClose={() => setAsk(null)} />}
      {ask === 'way' && <ChooseWayDialog claim={claim} way={way} onClose={() => setAsk(null)} />}
      {ask === 'edit' && <EditClaimDialog claim={claim} focus={focus} onClose={() => { setFocus(undefined); setAsk(null); }} />}
      {ask === 'extra' && <ClaimExtra claim={claim} focus={focus} onClose={() => { setFocus(undefined); setAsk(null); }} />}
      {ask === 'status' && <StatusCheckDialog claim={claim} onClose={() => setAsk(null)} />}
      {ask === 'attach' && <AttachDialog claim={claim} onClose={() => setAsk(null)} />}
      {ask === 'facility' && facility && <FacilityDrawer claim={claim} form={facility} diagnoses={detail.document.diagnoses} focus={focus} onClose={() => { setFocus(undefined); setAsk(null); }} />}
      {attach && <AttachmentSentDialog claim={claim} attachment={attach} onClose={() => setSending(null)} />}
      {ask === 'negative' && <NegativePayment claim={claim} lines={lines} onClose={() => setAsk(null)} />}
      {ask === 'move' && <MoveBalance charges={lines} onClose={() => setAsk(null)} />}
      <WriteOffModal target={writeOff} onClose={() => setWriteOff(null)} />
    </Page>
  );
}

/** The agency's own tags; they never go to the payer. Saved at once. */
function ClaimTagPicker({ claim }: { claim: Claim }) {
  const { picklist, can } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const pick = usePickLabel(); const [busy, setBusy] = useState(false); const now = claim.tags ?? []; const all = (picklist('claim_tag')?.options ?? []).filter((o) => o.active !== false || now.includes(o.value));
  if (!can('claim.edit')) return <>{now.map((t) => pick('claim_tag', t)).join(', ') || 'None'}</>;
  const save = async (next: string[]) => { setBusy(true); try { await billingPost('/claims/tags', { claimIds: [claim.id], add: next.filter((t) => !now.includes(t)), remove: now.filter((t) => !next.includes(t)) }); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  return <Select mode="multiple" size="small" disabled={busy} className="ss-full" placeholder="Add tag" aria-label="Tags" value={now} showSearch={all.length > 7 ? { optionFilterProp: 'label' } : false} onChange={(v: string[]) => void save(v)} options={all.map((o) => ({ value: o.value, label: o.label }))} />;
}

// ----- Services -----
function Services({ detail, told, canCorrect, canSplit, canRemove, onCorrect, onDone, onError, modal }: { detail: ClaimDetail; /** The notice over the page says why the payer did not pay. */ told: boolean; canCorrect: boolean; canSplit: boolean; canRemove: boolean; onCorrect: (c: Charge) => void; onDone: (words: string) => void; onError: (e: unknown) => void; modal: ReturnType<typeof App.useApp>['modal'] }) {
  const phone = useSize() === 'phone'; const { claim, lines: raw, facility, remittanceLines } = detail; const pick = usePickLabel(); const [chosen, setChosen] = useState<string[]>([]);
  // The claim's own lines come without display names; the record list adds the names of staff, authorizations and notes.
  const named = useRecords('service_line', { filters: [{ field: 'claim_id', op: 'eq', value: claim.id }], pageSize: 100 }, !claim.primary_claim_id); const names = new Map(((named.data?.records ?? []) as Charge[]).map((r) => [r.id, r._labels]));
  const lines = raw.map((l, i) => ({ ...l, at: i + 1, _labels: { ...(names.get(l.id) ?? {}), ...(l._labels ?? {}) } })); type Line = (typeof lines)[number];
  const dx = String(claim.diagnosis_codes ?? '').split(/,\s*/).filter(Boolean); const pointer = (l: Charge) => diagnosesOf(l).map((d) => { const i = dx.indexOf(d); return i >= 0 ? String.fromCharCode(65 + i) : d; }).join(' '); const revenue = facility ? new Map(detail.document.lines.map((l) => [l.serviceLineId, l.revenueCode ?? null])) : null;
  const decided = Boolean(claim.adjudicated_at) || lines.some((l) => Number(l.paid)); 
  // What stands on a charge is the payer's last word: a denial that a later posted answer replaced is history (the Payments tab keeps it), not a reason beside a paid line.
  const reasons = (l: Charge) => { const mine = remittanceLines.filter((r) => r.service_line_id === l.id && !r.reversed); return mine.filter((r) => !(r.is_denial && mine.some((o) => o !== r && !o.is_denial && o.posted && String(o.posted_at ?? '') > String(r.posted_at ?? '')))).flatMap((r) => r.adjustments ?? []); };
  const ask = (title: string, ok: string, content: string, work: () => Promise<string>) => modal.confirm({ title, okText: ok, content, onOk: async () => { try { onDone(await work()); setChosen([]); } catch (e) { onError(e); } } });
  const split = (input: { lineIds?: string[]; by?: 'date' | 'staff' }) => ask('Split claim?', 'Split claim', input.lineIds ? `${count(input.lineIds.length, 'service')} ${input.lineIds.length === 1 ? 'moves' : 'move'} to a new draft claim.` : `Each ${input.by === 'staff' ? 'rendering provider' : 'date of service'} gets a draft claim of its own.`, async () => { const r = await billingPost<{ claims: Claim[] }>(`/claims/${claim.id}/split`, input); return `Split into ${r.claims.map((c) => c.number).join(', ')}`; });
  const combine = (ids?: string[]) => ask('Combine services?', 'Combine', 'Services with the same date, code, modifiers and provider become one line, with units and charges added up. The charges stay in the record.', async () => { const r = await billingPost<{ combined: number }>(`/claims/${claim.id}/combine`, ids ? { lineIds: ids } : {}); return `${count(r.combined, 'line')} combined`; });
  const remove = (l: Charge) => ask(`Remove ${l.number} from this claim?`, 'Remove', 'The charge goes back to ready to bill and is checked again.', async () => { await billingPost(`/claims/${claim.id}/remove-line`, { lineId: l.id }); return 'Charge removed'; });
  const tools = canSplit ? [
    chosen.length > 0 && chosen.length < raw.length && { key: 'move', label: `Move ${chosen.length} to a new claim`, onClick: () => split({ lineIds: chosen }) }, chosen.length > 1 && { key: 'some', label: `Combine ${chosen.length}`, onClick: () => combine(chosen) },
    new Set(raw.map((l) => l.service_date)).size > 1 && { key: 'date', label: 'Split by date', onClick: () => split({ by: 'date' }) }, new Set(raw.map((l) => l.rendering_user_id)).size > 1 && { key: 'staff', label: 'Split by provider', onClick: () => split({ by: 'staff' }) }, { key: 'same', label: 'Combine services of the same day', onClick: () => combine() },
  ].filter((x) => x !== false) : [];
  const total = (key: 'charge' | 'paid' | 'balance') => Math.round(lines.reduce((s, l) => s + Number(l[key] ?? 0), 0) * 100) / 100;
  return (
    <Section title="Services" count={lines.length} extra={<MoreActions items={tools as NonNullable<MenuProps['items']>} label="Split or combine services" />}>
      <DataTable<Line> className="bl-services" size="small" rowKey="id" pagination={false} dataSource={lines} opens={{ to: (l) => `${paths.charges}?tab=all&charge=${l.id}` }} cards={['Charged', 'Date']}
        rowSelection={canSplit ? { selectedRowKeys: chosen, onChange: (keys) => setChosen(keys as string[]), getCheckboxProps: (l) => ({ 'aria-label': `Select line ${l.at}` }) as unknown as Record<string, unknown> } : undefined}
        columns={[
          { title: 'Service', key: 'code', className: 'bl-said', render: (_, l) => <><b>{l.at}. </b><Service row={l} short />{(revenue || pointer(l)) && <span className="bl-under">{revenue ? `Revenue code ${revenue.get(l.id) ?? 'none'}` : `Diagnoses ${pointer(l)}`}</span>}{reasons(l).map((a, i) => <AdjustmentLine key={i} adjustment={a} short={told} />)}</> },
          { title: 'Date', key: 'date', render: (_, l) => <><span className="bl-nowrap">{formatDate(l.service_date)}</span>{!phone && <span className="bl-under">{label(l, 'rendering_user_id', '')}</span>}</> },
          { title: 'Units', key: 'u', align: 'right', dataIndex: 'units' }, ...(phone ? [{ title: 'Rendering provider', key: 'staff', render: (_: unknown, l: Line) => label(l, 'rendering_user_id', '') }] : []),
          { title: phone ? 'Charged' : 'Charge', key: 'amt', align: 'right', render: (_, l) => <><Money value={l.charge} strong={phone} />{phone && decided && <span className="bl-under"><Money value={l.paid} /> paid</span>}</> },
          ...(decided && !phone ? [{ title: 'Paid', key: 'paid', align: 'right' as const, render: (_: unknown, l: Line) => <Money value={l.paid} /> }, { title: 'Balance', key: 'bal', align: 'right' as const, render: (_: unknown, l: Line) => <Money value={l.balance} strong /> }, { title: 'Result', key: 'res', render: (_: unknown, l: Line) => (l.result ? <ResultTag value={l.result} /> : pick('line_status', l.status)) }] : []),
          ...(canCorrect || canRemove ? [{ title: '', key: 'm', render: (_: unknown, l: Line) => <MoreActions label={`Actions for line ${l.at}`} items={[...(canCorrect ? [{ key: 'c', label: 'Correct charge', onClick: () => onCorrect(l) }] : []), ...(canRemove ? [{ key: 'r', label: 'Remove from claim', onClick: () => remove(l) }] : [])]} /> }] : []),
        ]}
        footer={phone && lines.length > 1 ? () => <span className="bl-total">Total <Money value={total('charge')} strong />{decided && <>, paid <Money value={total('paid')} strong />, balance <Money value={claim.balance} strong /></>}</span> : undefined}
        summary={!phone && lines.length > 1 ? () => <DataTable.Summary.Row className="bl-sum"><DataTable.Summary.Cell index={0} colSpan={canSplit ? 4 : 3}>Total</DataTable.Summary.Cell><DataTable.Summary.Cell index={1} align="right"><Money value={total('charge')} strong /></DataTable.Summary.Cell>{decided && <><DataTable.Summary.Cell index={2} align="right"><Money value={total('paid')} strong /></DataTable.Summary.Cell><DataTable.Summary.Cell index={3} align="right"><Money value={claim.balance} strong /></DataTable.Summary.Cell><DataTable.Summary.Cell index={4} /></>}{(canCorrect || canRemove) && <DataTable.Summary.Cell index={5} />}</DataTable.Summary.Row> : undefined} />
    </Section>
  );
}

// ----- Payments -----
/** Entries that lower what is owed, as the charges count them. */
const REDUCES = ['payment', 'recoupment', 'patient_payment', 'refund', 'adjustment', 'other_adjustment', 'write_off'];
function Payments({ detail: { claim, remittanceLines, ledger, workItems } }: { detail: ClaimDetail }) {
  const pick = usePickLabel();
  const start = ['superseded', 'voided'].includes(claim.status) ? null : Number(claim.total_charge ?? 0);
  const running = inOrder(ledger).reduce<Array<LedgerEntry & { running: number | null }>>((out, t) => { const before = out.length ? out[out.length - 1]!.running : start; return [...out, { ...t, running: before === null ? null : REDUCES.includes(String(t.type)) && t.status === 'posted' ? Math.round((before - Number(t.amount ?? 0)) * 100) / 100 : before }]; }, []);
  const reverse = useReverseWriteOff(ledger);
  if (!remittanceLines.length && !ledger.length && !workItems.length) return <Nothing title="No payments" />;
  return (
    <>
      {remittanceLines.length > 0 && <Section title="Remittances" count={remittanceLines.length}><DataTable<RemitLine> scroll={{ x: 'max-content' }} opens={{ to: (r) => paths.remittance(r.remittance_id) }} size="small" rowKey="id" pagination={false} dataSource={remittanceLines} cards={['Service', 'Paid', 'Adjustments']} columns={[
        { title: 'Remittance', key: 'r', render: (_, r) => <b>{label(r, 'remittance_id', 'Remittance')}</b> }, { title: 'Service', key: 's', render: (_, r) => <>{formatDate(r.service_date)} <Service row={r} short /></> },
        { title: 'Billed', key: 'b', align: 'right', render: (_, r) => <Money value={r.billed} /> }, ...(remittanceLines.some((r) => r.allowed !== null) ? [{ title: 'Allowed', key: 'a', align: 'right' as const, render: (_: unknown, r: RemitLine) => <Money value={r.allowed} /> }] : []), { title: 'Paid', key: 'p', align: 'right', render: (_, r) => <Money value={r.paid} strong /> },
        { title: 'Adjustments', key: 'adj', render: (_, r) => <>{(r.adjustments ?? []).map((a, i) => <AdjustmentLine key={i} adjustment={a} />)}{(r.remarks ?? []).map((m) => <p key={m.code} className="ss-quiet">{m.meaning ?? m.code}</p>)}</> }, { title: 'Posted', key: 'posted', render: (_, r) => (r.reversed ? 'Reversed' : r.posted ? formatDate(r.posted_at) : 'Not posted') },
      ]} /></Section>}
      {running.length > 0 && <Section title="Ledger" count={running.length}><DataTable scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="id" pagination={false} dataSource={running} cards={['Date', 'Amount', 'Balance']} columns={[
        { title: 'Entry', key: 't', render: (_, t) => <><PickName list="billing_tx_type" value={t.type} />{t.status !== 'posted' && <> <PickTag list="billing_tx_status" value={t.status} /></>}</> }, { title: 'Number', dataIndex: 'number' }, { title: 'Date', key: 'd', render: (_, t) => formatDate(t.posted_on) }, { title: 'By', key: 'by', render: (_, t) => <>{label(t, 'created_by', 'SupportSync')}{t.approved_by && t.approved_by !== t.created_by && <span className="bl-under">Approved by {label(t, 'approved_by')}</span>}</> },
        { title: 'Reason', key: 'r', render: (_, t) => entryReason(t, pick) || 'None' }, { title: 'Amount', key: 'a', align: 'right', render: (_, t) => <Money value={t.amount} /> }, { title: 'Balance', key: 'run', align: 'right', render: (_, t) => (t.running === null ? '' : <Money value={t.running} strong />) }, ...(reverse.any ? [{ title: '', key: 'm', render: (_: unknown, t: LedgerEntry) => reverse.menu(t) }] : []),
      ]} />{reverse.dialog}</Section>}
      {workItems.length > 0 && <Section title="Follow-up" count={workItems.length}><DataTable scroll={{ x: 'max-content' }} opens={{ to: (w) => paths.followUpItem(w.id) }} size="small" rowKey="id" pagination={false} dataSource={workItems} cards={['Status', 'Amount', 'Due']} columns={[
        { title: 'Item', key: 'n', render: (_, w) => <b>{w.number} <PickName list="work_item_type" value={w.type} /></b> }, { title: 'Status', key: 's', render: (_, w) => <PickTag list="work_item_status" value={w.status} /> }, { title: 'Reason', key: 'r', render: (_, w) => w.payer_reason_text ?? w.payer_reason_codes ?? 'None' },
        { title: 'Amount', key: 'a', align: 'right', render: (_, w) => <Money value={w.amount} /> }, { title: 'Due', key: 'd', render: (_, w) => <DeadlineTag date={w.deadline} /> }, { title: 'Owner', key: 'o', render: (_, w) => label(w, 'assignee_id', 'Unassigned') },
      ]} /></Section>}
    </>
  );
}
function PickName({ list, value }: { list: string; value: unknown }) { const pick = usePickLabel(); return <>{pick(list, value)}</>; }

// ----- History -----
interface HistoryItem { at: string; kind: string; text: string; detail: string | null; by: string | null; to: { object: string; id: string } | null; hash: string | null; version: string | null }
const where = (to: HistoryItem['to']) => (!to || to.object === 'claim_submission' ? null : to.object === 'remittance' ? paths.remittance(to.id) : to.object === 'work_item' ? paths.followUpItem(to.id) : to.object === 'claim' ? paths.claim(to.id) : placeOf(to.object, to.id));
function History({ claim, sources, canAdd }: { claim: Claim; sources: ClaimSource[]; canAdd: boolean }) {
  const q = useQuery({ queryKey: ['billing', 'claim-history', claim.id], queryFn: () => act<{ items: HistoryItem[] }>('get_claim_history', { claim_id: claim.id }) }); const items = [...(q.data?.items ?? [])].reverse();
  return (
    <div className="bl-stack l-grid l-g16">
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the history" /> : q.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <ol className="bl-history l-list">{items.map((h, i) => { const to = where(h.to); return (
          <li key={`${h.at}-${i}`}><time>{formatDateTime(h.at)}</time><div><b>{to ? <Link to={to}>{h.text}</Link> : h.text}</b>{h.by && <span className="ss-quiet"> {h.by}</span>}{h.detail && <p>{h.detail}</p>}{(h.hash || h.version) && <p className="ss-quiet bl-print-mark">{[h.version && `Checks edition ${h.version}`, h.hash && `Fingerprint ${h.hash}`].filter(Boolean).join(', ')}</p>}</div></li>
        ); })}</ol>
      )}
      <Folds>
        <Fold title="Records behind this claim" summary={`${count(sources.length, 'record')}${sources.some((s) => s.changed) ? `, ${sources.filter((s) => s.changed).length} changed since` : ''}`}>
          <DataTable scroll={{ x: 'max-content' }} opens={{ to: (s) => placeOf(s.object, s.id) }} size="small" rowKey={(s) => `${s.object}-${s.id}`} pagination={false} dataSource={sources} cards={['Name', 'Last changed']} columns={[
            { title: 'Record', key: 'o', render: (_, s) => <b>{placeName(s.object)}</b> }, { title: 'Name', dataIndex: 'name' }, { title: 'Service lines', key: 'l', render: (_, s) => s.lines?.join(', ') ?? 'All' }, { title: 'Last changed', key: 'v', render: (_, s) => <>{s.version ? formatDateTime(s.version) : 'Not recorded'}{s.changed && <b>, changed since approval</b>}</> },
          ]} />
        </Fold>
        <Fold title="Notes and calls"><ActivityTimeline object="claim" id={claim.id} canAdd={canAdd} /></Fold>
      </Folds>
    </div>
  );
}
