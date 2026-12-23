// One claim: what it bills, whether it passes its checks, where it is on its way to the payer, what the payer decided, and every action on it.
import { RecordBack } from '../../platform/RecordBack';
import { ProofFields, ProofLink, type ProofFile } from '../planforms/ProofFields';
import { MoreActions } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { CheckOutlined, DollarOutlined, DownloadOutlined, EditOutlined, ExclamationCircleOutlined, FileSearchOutlined, PrinterOutlined, ReloadOutlined, RollbackOutlined, SafetyCertificateOutlined, SendOutlined, StopOutlined, SwapOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Descriptions, Form, Input, Modal, Result, Select, Space, Tabs, Tag, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords, useSaveRecord } from '../../lib/records';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { DateInput } from '../../platform/FieldInput';
import { CorrectChargeDrawer } from './ChargeForm';
import { diagnosesOf } from './chargeShared';
import { ClaimForms } from './ClaimForms';
import { ClaimExtraCard } from './ClaimExtra';
import { FacilityTab } from './FacilityTab';
import { ApproveModal, ClaimTags, DeliveryLevels } from './claimShared';
import { billingPatch, billingPost, fetchText, useBillingRefresh, useClaim, useClaimFiling } from './data';
import { AdjustmentLine, BillingPage, codeText, count, DeadlineTag, errorText, label, Loaded, LoadError, Money, NoAccess, NotConfirmedTag, paths, PickTag, ReasonModal, saveText, shortHash, usePhone, type ReasonRequest } from './shared';
import type { RecordRow } from '../../lib/types';
import type { Charge, Claim, ClaimDetail, LedgerEntry, RemitLine, Submission, WorkItem } from './types';
import { MoveBalance, NegativePayment } from './PayerCredits';
import { WriteOffModal, type WriteOffTarget } from './WriteOff';
import { DataTable, useRowOpens, type RowOpens } from '../../platform/DataTable';

type Tab = 'lines' | 'facility' | 'checks' | 'forms' | 'submissions' | 'status' | 'payments' | 'follow-up' | 'related' | 'history';
const TABS: Tab[] = ['lines', 'facility', 'checks', 'forms', 'submissions', 'status', 'payments', 'follow-up', 'related', 'history'];
const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
const RELATION: Record<string, string> = { original: 'Original claim', replacement: 'Replacement claim', void: 'Void claim', earlier_payer: 'Primary claim', later_payer: 'Secondary claim' };

export function ClaimPage() {
  const { id } = useParams();
  const { can } = useMeta();
  const query = useClaim(id);
  if (!can('claim.view')) return <BillingPage title="Claim"><NoAccess what="see claims" /></BillingPage>;
  return (
    <Loaded query={query} rows={12} title="Could not load this claim">
      {(detail) => <ClaimView key={detail.claim.id} detail={detail} />}
    </Loaded>
  );
}

function ClaimView({ detail }: { detail: ClaimDetail }) {
  const { claim, lines, facility, submissions, ledger, workItems, remittanceLines, related, difference } = detail;
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const refresh = useBillingRefresh();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) && (facility || params.get('tab') !== 'facility') ? (params.get('tab') as Tab) : 'lines';
  const setTab = (next: Tab) => setParams((p) => { const n = new URLSearchParams(p); if (next === 'lines') n.delete('tab'); else n.set('tab', next); return n; }, { replace: true });
  const payer = useRecord('payer', claim.payer_id);
  // A correction (7 or 8) goes electronically only to a payer confirmed to accept electronic corrections (BILL-125).
  const correctionElectronic = payer.data?.correction_method === 'electronic_replacement';
  const route = (claim.frequency === '7' || claim.frequency === '8') && !correctionElectronic ? 'portal' : (payer.data?.claim_route as string | undefined) ?? 'edi_837p';
  const filing = useClaimFiling(claim.status === 'draft' || claim.status === 'approved' || claim.status === 'rejected' ? claim.id : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [approving, setApproving] = useState(false);
  const [correcting, setCorrecting] = useState<Charge | null>(null);
  const [recording, setRecording] = useState(false);
  const [editing, setEditing] = useState(false);
  const [writeOff, setWriteOff] = useState<WriteOffTarget | null>(null);
  const [statusCheck, setStatusCheck] = useState(false); const [negative, setNegative] = useState(false); const [moving, setMoving] = useState(false);

  const canSubmit = can('billing.submit');
  const draft = claim.status === 'draft';
  const latest = submissions[0] ?? null;
  const isVoid = claim.frequency === '8';
  const run = async (key: string, action: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try { await action(); message.success(done); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const scrub = () => run('scrub', () => billingPost(`/claims/${claim.id}/scrub`), 'Scrub complete');
  const prepareBatch = async () => {
    setBusy('batch');
    try { const { batch } = await billingPost<{ batch: { id: string } }>('/batches', { claimIds: [claim.id] }); refresh(); navigate(paths.batch(batch.id)); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const ask = (r: ReasonRequest) => setReason(r);
  const returnToDraft = () => ask({ title: 'Return to draft', okText: 'Return to draft', about: claim.status === 'rejected' ? 'The rejected submission stays in the claim history.' : 'The approval stays in the claim history.', onSubmit: async (why) => { await billingPost(`/claims/${claim.id}/return-to-draft`, { reason: why }); refresh(); } });
  const replace = () => ask({
    title: `Create replacement for claim ${claim.number}`, okText: 'Create replacement',
    about: <>Replacement claim (frequency code 7) with payer claim number{claim.payer_claim_number ? ` ${claim.payer_claim_number}` : ''}. The charges move to a new draft; this claim is marked superseded.{correctionElectronic ? '' : ` ${label(claim, 'payer_id', 'This payer')} is not confirmed to accept electronic replacements. After approval, submit the correction through the payer portal or form and record the submission.`}</>,
    onSubmit: async (why) => { const { claim: next } = await billingPost<{ claim: Claim }>(`/claims/${claim.id}/replace`, { reason: why }); refresh(); navigate(paths.claim(next.id)); },
  });
  const voidIt = () => ask({
    title: SENT.includes(claim.status) ? `Void claim ${claim.number}` : `Discard claim ${claim.number}`, okText: SENT.includes(claim.status) ? 'Create void claim' : 'Discard', danger: true,
    about: SENT.includes(claim.status)
      ? <>Creates a void claim (frequency code 8) that tells the payer to cancel this claim. The charges become non-billable.{Number(claim.total_paid ?? 0) > 0 ? ' The payer already paid this claim, so an overpayment case opens.' : ''}</>
      : claim.frequency === '7' ? 'The charges return to the original claim.' : 'The charges return to the charge queue and are scrubbed again.',
    onSubmit: async (why) => {
      const r = await billingPost<{ voidClaim: Claim | null; overpayment: { id: string } | null }>(`/claims/${claim.id}/void`, { reason: why });
      refresh();
      if (r.voidClaim) { message.info('Void claim created as a draft'); navigate(paths.claim(r.voidClaim.id)); }
      if (r.overpayment) message.warning('Overpayment case opened');
    },
  });
  const secondary = () => run('secondary', async () => {
    const r = await billingPost<{ claim: Claim | null; message: string | null }>(`/claims/${claim.id}/secondary`);
    if (!r.claim) throw new Error(r.message ?? 'No secondary claim created.');
    navigate(paths.claim(r.claim.id));
  }, 'Secondary claim created as a draft');
  const split = (input: { lineIds?: string[]; by?: 'date' | 'staff' }) => modal.confirm({
    title: input.lineIds ? `Move ${count(input.lineIds.length, 'line')} to a new claim?` : `Split this claim by ${input.by === 'staff' ? 'rendering provider' : 'date of service'}?`, okText: 'Split',
    content: 'The lines move to new draft claims with the same member, payer, and provider. Each claim is scrubbed again.',
    onOk: async () => { try { const r = await billingPost<{ claims: Claim[] }>(`/claims/${claim.id}/split`, input); refresh(); message.success(`Split into ${r.claims.map((c) => c.number).join(', ')}`); } catch (e) { message.error(errorText(e)); } },
  });
  const combine = (lineIds?: string[]) => modal.confirm({
    title: lineIds ? `Combine ${count(lineIds.length, 'line')} into one?` : 'Combine same-day lines?', okText: 'Combine',
    content: 'Lines with the same date of service, code, modifiers, and rendering provider merge into one line, with units and charges added. The original charges are marked “combined”, not deleted.',
    onOk: async () => { try { const r = await billingPost<{ combined: number }>(`/claims/${claim.id}/combine`, lineIds ? { lineIds } : {}); refresh(); message.success(`${count(r.combined, 'line')} combined`); } catch (e) { message.error(errorText(e)); } },
  });
  const removeLine = (line: Charge) => modal.confirm({
    title: `Remove charge ${line.number} from this claim?`, okText: 'Remove',
    content: 'The charge returns to the charge queue and is scrubbed again.',
    onOk: async () => { try { await billingPost(`/claims/${claim.id}/remove-line`, { lineId: line.id }); refresh(); message.success('Charge removed'); } catch (e) { message.error(errorText(e)); } },
  });

  // ----- Header buttons, by status -----
  const primary: React.ReactNode[] = [];
  const more: NonNullable<MenuProps['items']> = [];
  if (draft) {
    // The solid button is the real next step: a claim with errors is checked again before it can be approved.
    const blocked = Boolean(claim.scrub_results && !claim.scrub_results.passed);
    primary.push(<Button key="scrub" type={blocked ? 'primary' : 'default'} icon={<SafetyCertificateOutlined />} loading={busy === 'scrub'} onClick={() => void scrub()}>Scrub</Button>);
    if (canSubmit) primary[blocked ? 'unshift' : 'push'](<Button key="approve" type={blocked ? 'default' : 'primary'} icon={<CheckOutlined />} onClick={() => setApproving(true)}>Approve</Button>);
    if (can('claim.edit') && !isVoid) more.push({ key: 'edit', icon: <EditOutlined />, label: 'Edit claim details', onClick: () => setEditing(true) });
    if (canSubmit) more.push({ key: 'void', icon: <StopOutlined />, danger: true, label: claim.frequency === '7' ? 'Discard replacement' : isVoid ? 'Void claim can’t be discarded' : 'Discard claim', disabled: isVoid && Boolean(claim.original_claim_id), onClick: voidIt });
  }
  if (claim.status === 'approved' && canSubmit) {
    if (route === 'edi_837p' && claim.form !== 'invoice') {
      primary.push(claim.batch_id
        ? <Button key="batch" type="primary" icon={<SendOutlined />} onClick={() => navigate(`${paths.batches}?q=${claim.batch_id}`)}>Open batch {claim.batch_id}</Button>
        : <Button key="batch" type="primary" icon={<SendOutlined />} loading={busy === 'batch'} onClick={() => void prepareBatch()}>Create batch</Button>);
      more.push({ key: 'manual', icon: <EditOutlined />, label: 'Record submission', onClick: () => setRecording(true) });
    } else primary.push(<Button key="record" type="primary" icon={<SendOutlined />} onClick={() => setRecording(true)}>Record submission</Button>);
    more.push({ key: 'draft', icon: <RollbackOutlined />, label: 'Return to draft', onClick: returnToDraft });
  }
  if (claim.status === 'rejected' && canSubmit) {
    primary.push(<Button key="fix" type="primary" icon={<RollbackOutlined />} onClick={returnToDraft}>Return to draft</Button>);
    more.push({ key: 'void', icon: <StopOutlined />, danger: true, label: 'Discard claim', onClick: voidIt });
  }
  if (SENT.includes(claim.status) && !isVoid && canSubmit && !claim.primary_claim_id) {
    primary.push(<Button key="replace" icon={<SwapOutlined />} onClick={replace}>Create replacement</Button>);
    more.push({ key: 'void', icon: <StopOutlined />, danger: true, label: 'Void claim', onClick: voidIt });
  }
  if (['adjudicated', 'closed'].includes(claim.status) && !isVoid && can('claim.create')) more.push({ key: 'secondary', icon: <DollarOutlined />, label: 'Bill secondary payer', onClick: () => void secondary() });
  if (['adjudicated'].includes(claim.status) && Number(claim.balance ?? 0) > 0 && can('billing.post')) primary.push(<Button key="wo" icon={<DollarOutlined />} onClick={() => setWriteOff({ claimId: claim.id, label: `claim ${claim.number}`, balance: claim.balance })}>Write off balance</Button>);
  if (['submitted', 'accepted', 'adjudicated', 'rejected'].includes(claim.status) && claim.frequency !== '8') primary.push(<Button key="inquire" icon={<FileSearchOutlined />} loading={busy === 'inquire'} onClick={() => void run('inquire', async () => { await billingPost('/status-inquiry', { claimIds: [claim.id] }); setTab('status'); }, 'Claim status received')}>Check claim status</Button>);
  if (['adjudicated', 'closed'].includes(claim.status) && can('billing.post')) more.push({ key: 'negative', icon: <DollarOutlined />, label: 'Post negative payment', onClick: () => setNegative(true) });
  if (claim.status === 'adjudicated' && !isVoid && can('service_line.edit')) more.push({ key: 'move', icon: <RollbackOutlined />, label: 'Move balance', onClick: () => setMoving(true) });
  if (['submitted', 'accepted'].includes(claim.status)) more.push({ key: 'status', icon: <FileSearchOutlined />, label: 'Log status check', onClick: () => setStatusCheck(true) });
  more.push({ key: 'print', icon: <PrinterOutlined />, label: facility ? 'Print UB-04' : 'Print CMS-1500', onClick: () => navigate(`${paths.claims}/print?ids=${claim.id}`) });
  more.push({ key: 'record', icon: <ExclamationCircleOutlined />, label: 'Open full record', onClick: () => navigate(paths.record('claim', claim.id)) });

  // A replacement's charges keep what the payer paid on the claim it replaced; that money is on the earlier claim's ledger.
  const paidEarlier = claim.original_claim_id && claim.frequency === '7' ? Math.round((lines.reduce((sum, l) => sum + Number(l.paid ?? 0), 0) - Number(claim.total_paid ?? 0)) * 100) / 100 : 0;
  const scrubResult = claim.scrub_results;
  const rejection = submissions.find((s) => s.status === 'rejected');
  const openWork = workItems.filter((w) => !['resolved', 'closed'].includes(String(w.status)));

  return (
    <BillingPage
      wide
      title={<span className="bl-row">Claim {claim.number} <ClaimTags claim={claim} /></span>}
      about={<span><Link to={paths.record('member', claim.member_id)}>{label(claim, 'member_id', 'Member')}</Link> · {label(claim, 'payer_id', 'Payer')} · {formatDate(claim.service_from)}{claim.service_to && claim.service_to !== claim.service_from ? ` – ${formatDate(claim.service_to)}` : ''}{claim.payer_claim_number ? <> · Payer claim <span className="bl-code">{claim.payer_claim_number}</span></> : null}</span>}
      actions={<><MoreActions items={more}>{primary.length > 1 && primary.slice(0, -1)}</MoreActions>{primary.at(-1)}</>}
    >
      <RecordBack record={claim} to={`${paths.claims}?show=${['submitted', 'accepted'].includes(claim.status) ? 'submitted' : ['closed', 'voided', 'superseded'].includes(claim.status) ? 'closed' : claim.status}`} label="Claims" />

      <ClaimTagEditor claim={claim} />
      {/* One line of money, as on Waystar's and athenaOne's claim header, so the lines stay in view. */}
      <dl className="bl-money-strip" aria-label="Claim money">
        <div><dt>Charge</dt><dd><Money value={claim.total_charge} /> <span className="bl-hint">{count(Number(claim.line_count ?? lines.length), 'line')}</span></dd></div>
        <div><dt>Expected</dt><dd><Money value={claim.total_expected} /></dd></div>
        <div><dt>Paid</dt><dd><Money value={claim.total_paid} />{claim.paid_on && <span className="bl-hint"> {formatDate(claim.paid_on)}</span>}</dd></div>
        {paidEarlier > 0.005 && <div><dt>Paid on original claim</dt><dd><Money value={paidEarlier} /> <Link to={paths.claim(String(claim.original_claim_id))} className="bl-hint">{label(claim, 'original_claim_id', 'Open')}</Link></dd></div>}
        <div><dt>Adjusted</dt><dd><Money value={claim.total_adjusted} /></dd></div>
        <div><dt>Member responsibility</dt><dd><Money value={claim.patient_responsibility} /></dd></div>
        <div><dt>Written off</dt><dd><Money value={claim.written_off} /></dd></div>
        <div className={Number(claim.balance ?? 0) > 0 && ['adjudicated'].includes(claim.status) ? 'bl-money-warn' : undefined}><dt>Balance</dt><dd><Money value={claim.balance} strong /></dd></div>
      </dl>

      {!draft && claim.status !== 'approved' && claim.status !== 'voided' && claim.status !== 'superseded' && <div className="bl-levels-wrap"><DeliveryLevels claim={claim} submission={latest} /></div>}

      {difference && (
        <Card size="small" className="ss-gap-bottom" title={<span>Changes from <Link to={paths.claim(difference.against.id)}>{difference.against.number}</Link></span>}>
          {difference.changes.length ? (
            <DataTable opens={null}
              className="bl-table" size="small" rowKey={(r) => `${r.line ?? 'claim'}-${r.field}`} pagination={false} dataSource={difference.changes}
              columns={[
                { title: 'Location', key: 'w', render: (_, r) => (r.line === null ? 'Claim' : `Line ${r.line}`) },
                { title: 'Field', key: 'f', dataIndex: 'label' },
                { title: 'Before', key: 'b', render: (_, r) => <span className="bl-was">{r.before ?? '—'}</span> },
                { title: 'After', key: 'a', render: (_, r) => <strong>{r.after ?? '—'}</strong> },
              ]}
            />
          ) : <Typography.Text type="secondary">No changes from the original claim</Typography.Text>}
        </Card>
      )}

      {claim.status === 'rejected' && (
        <Alert type="error" showIcon className="ss-gap-bottom" title="Rejected"
          description={<span>{rejection?.errors ?? rejection?.ack_277_result ?? rejection?.ack_999_result ?? 'See the submission for details.'} {openWork[0] && <Link to={paths.followUpItem(openWork[0].id)}>Open follow-up item</Link>}</span>} />
      )}
      {claim.status === 'superseded' && <Alert type="info" showIcon className="ss-gap-bottom" title="Superseded" description={<>Replaced by a corrected claim. {related.filter((r) => r.relation === 'replacement').map((r) => <Link key={r.id} to={paths.claim(r.id)}>Open {r.number}</Link>)}</>} />}
      {claim.status === 'voided' && <Alert type="info" showIcon className="ss-gap-bottom" title="Voided" description={`${claim.void_reason ?? ''}${claim.voided_at ? ` (${formatDateTime(claim.voided_at)})` : ''}`} />}
      {draft && scrubResult && !scrubResult.passed && (
        <Alert type="error" showIcon className="ss-gap-bottom" title={`${count(scrubResult.errors.length, 'error')} must be fixed before approval`}
          description={<ul className="bl-plain-list">{scrubResult.errors.map((e, i) => <li key={`${e.code}-${i}`}>{e.message}{e.line ? <span className="bl-hint"> (line {e.line})</span> : null}</li>)}</ul>}
          action={<Button size="small" onClick={() => setTab('checks')}>View scrub results</Button>} />
      )}
      {draft && scrubResult?.passed && scrubResult.warnings.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${count(scrubResult.warnings.length, 'warning')} to review at approval`} action={<Button size="small" onClick={() => setTab('checks')}>Review</Button>} />}
      {filing.data?.status && filing.data.status.state !== 'on_time' && (
        <Alert type={filing.data.status.state === 'late' || filing.data.status.state === 'past' ? 'error' : 'warning'} showIcon className="ss-gap-bottom" title={filing.data.status.message} description={filing.data.terms.confirmed === false ? <NotConfirmedTag what="The filing terms" /> : undefined} />
      )}
      {openWork.length > 0 && claim.status !== 'rejected' && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${count(openWork.length, 'open follow-up item')}`} description={openWork.map((w) => <Link key={w.id} to={paths.followUpItem(w.id)} className="bl-gap-right">{w.number}: <PickTag list="work_item_type" value={w.type} /></Link>)} />}

      <Tabs
        activeKey={tab} onChange={(k) => setTab(k as Tab)}
        items={[
          { key: 'lines', label: `Lines (${lines.length})`, children: <LinesTab claim={claim} revenue={facility ? new Map(detail.document.lines.map((l) => [l.serviceLineId, l.revenueCode ?? null])) : null} lines={lines} remits={remittanceLines} canEdit={draft && can('service_line.edit')} onCorrect={setCorrecting} onRemove={draft && can('claim.edit') && lines.length > 1 ? removeLine : undefined} onSplit={draft && can('claim.edit') && !isVoid && claim.frequency !== '7' && !claim.primary_claim_id ? split : undefined} onCombine={draft && can('claim.edit') && !isVoid && claim.frequency !== '7' && !claim.primary_claim_id ? combine : undefined} /> },
          ...(facility ? [{ key: 'facility', label: 'Institutional details', children: <FacilityTab claim={claim} form={facility} document={detail.document} canEdit={draft && can('claim.edit') && !isVoid} /> }] : []),
          { key: 'checks', label: 'Scrub', children: <ChecksTab claim={claim} onScrub={draft ? () => void scrub() : undefined} busy={busy === 'scrub'} /> },
          { key: 'forms', label: 'Claim form', children: <ClaimForms claim={claim} route={route} /> },
          { key: 'submissions', label: `Submissions (${submissions.length})`, children: <SubmissionsTab submissions={submissions} canDownload={can('billing.submit')} /> },
          { key: 'status', label: 'Claim status', children: <StatusChecksTab claim={claim} /> },
          { key: 'payments', label: `Payments (${remittanceLines.length})`, children: <PaymentsTab remits={remittanceLines} ledger={ledger} charge={['superseded', 'voided'].includes(claim.status) ? null : Number(claim.total_charge ?? 0)} /> },
          { key: 'follow-up', label: `Follow-up (${workItems.length})`, children: <FollowUpTab items={workItems} /> },
          { key: 'related', label: `Related claims (${related.filter((r) => r.id !== claim.id).length})`, children: <RelatedTab claim={claim} related={related} /> },
          { key: 'history', label: 'History', children: <ClaimFacts claim={claim} /> },
        ]}
      />

      <ApproveModal claims={approving ? [claim] : null} onClose={() => setApproving(false)} />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <CorrectChargeDrawer charge={correcting} onClose={() => setCorrecting(null)} />
      <RecordSubmissionModal open={recording} claim={claim} route={route} onClose={() => setRecording(false)} />
      <EditClaimModal open={editing} claim={claim} onClose={() => setEditing(false)} />
      <StatusCheckModal open={statusCheck} claim={claim} onClose={() => setStatusCheck(false)} />
      <NegativePayment claim={claim} lines={lines} open={negative} onClose={() => setNegative(false)} />
      <MoveBalance charges={lines} open={moving} onClose={() => setMoving(false)} />
      <WriteOffModal target={writeOff} onClose={() => setWriteOff(null)} />
    </BillingPage>
  );
}

/** The agency's own tags and the "worked" mark, editable on any claim (they never go to the payer). */
function ClaimTagEditor({ claim }: { claim: Claim }) {
  const { picklist, can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const canEdit = can('claim.edit');
  const current = claim.tags ?? [];
  const setTags = async (next: string[]) => {
    setBusy(true);
    try { await billingPost('/claims/tags', { claimIds: [claim.id], add: next.filter((t) => !current.includes(t)), remove: current.filter((t) => !next.includes(t)) }); refresh(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const setWorked = async (worked: boolean) => {
    setBusy(true);
    try { await billingPost('/claims/worked', { claimIds: [claim.id], worked }); refresh(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="bl-claim-tags">
      <span className="bl-hint">Tags</span>
      <Select
        mode="multiple" allowClear disabled={!canEdit || busy} className="bl-filter-wide" placeholder="Add tag" aria-label="Claim tags" value={current} onChange={(v: string[]) => void setTags(v)}
        options={(picklist('claim_tag')?.options ?? []).filter((o) => o.active !== false || current.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))}
      />
      <Checkbox checked={Boolean(claim.worked)} disabled={!canEdit || busy} onChange={(e) => void setWorked(e.target.checked)}>Worked{claim.worked && claim.worked_at ? ` (${formatDateTime(claim.worked_at)}${label(claim, 'worked_by', '') ? `, ${label(claim, 'worked_by', '')}` : ''})` : ''}</Checkbox>
    </div>
  );
}

// ----- Tabs -----
function LinesTab({ claim, revenue, lines: raw, remits, canEdit, onCorrect, onRemove, onSplit, onCombine }: { claim: Claim; revenue: Map<string, string | null> | null; lines: Charge[]; remits: RemitLine[]; canEdit: boolean; onCorrect: (c: Charge) => void; onRemove?: (c: Charge) => void; onSplit?: (input: { lineIds?: string[]; by?: 'date' | 'staff' }) => void; onCombine?: (lineIds?: string[]) => void }) {
  const opens: RowOpens<Charge> = { to: (l) => `${paths.charges}?charge=${l.id}` };
  const rowOpens = useRowOpens<Charge>();
  const card = (r: Charge, base: string) => { const o = rowOpens(r, opens); return { ...o, className: [base, o.className].filter(Boolean).join(' ') }; };
  const phone = usePhone(); const size = useSize();
  const [chosen, setChosen] = useState<string[]>([]);
  // The claim's own lines come without display names; the record list adds the names of staff, authorizations and notes.
  const named = useRecords('service_line', { filters: [{ field: 'claim_id', op: 'eq', value: claim.id }], pageSize: 100 }, !claim.primary_claim_id);
  const labels = new Map(((named.data?.records ?? []) as Charge[]).map((r) => [r.id, r._labels]));
  const lines = raw.map((l) => ({ ...l, _labels: { ...(labels.get(l.id) ?? {}), ...(l._labels ?? {}) } }));
  const diagnoses = String(claim.diagnosis_codes ?? '').split(/,\s*/).filter(Boolean);
  const pointer = (line: Charge) => diagnosesOf(line).map((d) => { const i = diagnoses.indexOf(d); return i >= 0 ? String.fromCharCode(65 + i) : d; }).join(' ');
  const remitFor = (line: Charge) => remits.filter((r) => r.service_line_id === line.id && !r.reversed);
  const tools = onSplit && onCombine && raw.length > 1 ? (
    <div className="bl-row ss-gap-bottom" role="toolbar" aria-label="Split or combine lines">
      {!phone && <Button size="small" disabled={!chosen.length || chosen.length === raw.length} onClick={() => { onSplit({ lineIds: chosen }); setChosen([]); }}>Move selected lines to new claim{chosen.length ? ` (${chosen.length})` : ''}</Button>}
      <Button size="small" disabled={new Set(raw.map((l) => l.service_date)).size < 2} onClick={() => onSplit({ by: 'date' })}>Split by date of service</Button>
      <Button size="small" disabled={new Set(raw.map((l) => l.rendering_user_id)).size < 2} onClick={() => onSplit({ by: 'staff' })}>Split by rendering provider</Button>
      {!phone && chosen.length > 1 ? <Button size="small" onClick={() => { onCombine(chosen); setChosen([]); }}>Combine selected lines</Button> : <Button size="small" onClick={() => onCombine()}>Combine same-day lines</Button>}
    </div>
  ) : null;
  const narrow = size === 'upright';
  const acts = (l: Charge) => <Space size={4}>{canEdit && <Button size="small" onClick={() => onCorrect(l)}>Correct</Button>}{onRemove && <Button size="small" onClick={() => onRemove(l)}>Remove</Button>}</Space>;
  const standing = (l: Charge) => <span className="bl-row"><PickTag list="line_status" value={l.status} />{l.result ? <Tag variant="filled">{l.result}</Tag> : null}</span>;
  if (phone) {
    return (
      <>{tools}<div className="bl-card-list">
        {lines.map((l, i) => (
          <div key={l.id} {...card(l, 'bl-card-item')}>
            <div className="bl-card-item-head"><span><strong>{i + 1}.</strong> <span className="bl-code">{codeText(l)}</span></span><Money value={l.charge} strong /></div>
            <span>{formatDate(l.service_date)} · {count(Number(l.units ?? 0), 'unit')} · {revenue ? `Revenue code ${revenue.get(l.id) ?? 'none'}` : `Dx pointer ${pointer(l) || '—'}`}</span>
            <span className="bl-row"><PickTag list="line_status" value={l.status} />{l.result && <Tag variant="filled">{l.result}</Tag>}<span className="bl-hint">Balance <Money value={l.balance} /></span></span>
            <span className="bl-row"><Link to={`${paths.charges}?charge=${l.id}`} className="ss-row-link">Open charge</Link>{canEdit && <Button size="small" onClick={() => onCorrect(l)}>Correct</Button>}{onRemove && <Button size="small" onClick={() => onRemove(l)}>Remove</Button>}</span>
          </div>
        ))}
      </div></>
    );
  }
  return (
    <>
    {tools}
    <DataTable opens={opens}
      className="bl-table" size="small" rowKey="id" pagination={false} dataSource={lines} scroll={{ x: 'max-content' }}
      rowSelection={tools ? { selectedRowKeys: chosen, onChange: (keys) => setChosen(keys as string[]) } : undefined}
      expandable={lines.some((l) => remitFor(l).length) ? { rowExpandable: (l) => remitFor(l).length > 0, expandedRowRender: (l) => <div className="bl-stack-tight">{remitFor(l).flatMap((r) => (r.adjustments ?? []).map((a, i) => <AdjustmentLine key={`${r.id}-${i}`} adjustment={a} />))}</div> } : undefined}
      columns={[
        ...(narrow ? [] : [{ title: '#', key: 'n', render: (_: unknown, __: Charge, i: number) => i + 1, width: 40 }]),
        { title: 'Charge', key: 'charge', render: (_, l) => <span className="bl-stack-tight"><Link to={`${paths.charges}?charge=${l.id}`} className="ss-row-link">{l.number}</Link>{l.note_id ? <Link to={paths.record('note', l.note_id)} className="bl-hint">Signed note</Link> : <span className="bl-hint">Manual entry</span>}{narrow && <><span className="bl-hint">{formatDate(l.service_date)}</span>{standing(l)}{acts(l)}</>}</span> },
        // On an upright tablet the date stands under the charge, with how the line stands, so that every amount is on the page.
        ...(narrow ? [] : [{ title: 'Date of service', key: 'date', render: (_: unknown, l: Charge) => <span className="bl-nowrap">{formatDate(l.service_date)}</span> }]),
        ...(revenue ? [{ title: 'Revenue code', key: 'rev', render: (_: unknown, l: Charge) => (revenue.get(l.id) ? <span className="bl-code">{revenue.get(l.id)}</span> : <Typography.Text type="warning">None</Typography.Text>) }] : []),
        { title: revenue ? 'Procedure code' : 'Code and modifiers', key: 'code', render: (_, l) => (
          <span className="bl-stack-tight">
            {(revenue && !l.service_code) ? <span className="ss-empty">—</span> : <span className="bl-code bl-nowrap">{codeText(l)}</span>}
            <span className="bl-hint">{count(Number(l.units ?? 0), 'unit')}{revenue ? '' : <>, Dx pointer {pointer(l) || <Typography.Text type="warning">none</Typography.Text>}, place {l.place_of_service ?? '—'}</>}</span>
          </span>
        ) },
        { title: 'Rendering provider and authorization', key: 'staff', render: (_, l) => <span className="bl-stack-tight"><span>{label(l, 'rendering_user_id')}</span>{l.authorization_id ? <Link to={paths.record('authorization', l.authorization_id)} className="bl-hint">{label(l, 'authorization_id', 'Open')}</Link> : <span className="bl-hint">No authorization</span>}</span> },
        { title: 'Charge', key: 'amt', align: 'right', render: (_, l) => <Money value={l.charge} /> },
        { title: 'Expected', key: 'exp', align: 'right', render: (_, l) => <Money value={l.expected} /> },
        { title: 'Paid', key: 'paid', align: 'right', render: (_, l) => <Money value={l.paid} /> },
        { title: 'Balance', key: 'bal', align: 'right', render: (_, l) => <Money value={l.balance} strong /> },
        ...(narrow ? [] : [{ title: 'Status', key: 'result', render: (_: unknown, l: Charge) => standing(l) }]),
        ...((canEdit || onRemove) && !narrow ? [{ title: '', key: 'act', render: (_: unknown, l: Charge) => acts(l) }] : []),
      ]}
      summary={() => (
        <DataTable.Summary.Row>
          <DataTable.Summary.Cell index={0} colSpan={(revenue ? 6 : 5) + (tools ? 1 : 0) + (lines.some((l) => remitFor(l).length) ? 1 : 0) - (narrow ? 2 : 0)}><strong>Total</strong></DataTable.Summary.Cell>
          <DataTable.Summary.Cell index={1} align="right"><Money value={claim.total_charge} strong /></DataTable.Summary.Cell>
          <DataTable.Summary.Cell index={2} align="right"><Money value={claim.total_expected} /></DataTable.Summary.Cell>
          <DataTable.Summary.Cell index={3} align="right"><Money value={Math.round(lines.reduce((sum, l) => sum + Number(l.paid ?? 0), 0) * 100) / 100} /></DataTable.Summary.Cell>
          <DataTable.Summary.Cell index={4} align="right"><Money value={claim.balance} strong /></DataTable.Summary.Cell>
          {!narrow && <DataTable.Summary.Cell index={5} colSpan={2} />}
        </DataTable.Summary.Row>
      )}
    />
    </>
  );
}

function ChecksTab({ claim, onScrub, busy }: { claim: Claim; onScrub?: () => void; busy: boolean }) {
  const r = claim.scrub_results;
  const ack = claim.warnings_acknowledged;
  return (
    <div className="bl-stack">
      <div className="bl-row-spread">
        <Typography.Text type="secondary">{r?.checked_at ? `Last scrubbed ${formatDateTime(r.checked_at)}` : 'Not scrubbed'}</Typography.Text>
        {onScrub && <Button icon={<ReloadOutlined />} loading={busy} onClick={onScrub}>Recheck</Button>}
      </div>
      {r && !r.errors.length && !r.warnings.length && <Result status="success" title="Passed scrub" />}
      {r && r.errors.length > 0 && <Alert type="error" showIcon title="Errors" description={<ul className="bl-plain-list">{r.errors.map((e, i) => <li key={`${e.code}-${i}`}>{e.message}{e.line ? <span className="bl-hint"> (line {e.line})</span> : null}{e.field ? <span className="bl-hint"> · {e.field}</span> : null} <Tag className="bl-code">{e.code}</Tag></li>)}</ul>} />}
      {r && r.warnings.length > 0 && <Alert type="warning" showIcon title="Warnings" description={<ul className="bl-plain-list">{r.warnings.map((e, i) => <li key={`${e.code}-${i}`}>{e.message}{e.line ? <span className="bl-hint"> (line {e.line})</span> : null} <Tag className="bl-code">{e.code}</Tag></li>)}</ul>} />}
      {ack && <Alert type="info" showIcon title={`Warnings accepted · ${ack.by_name ?? 'Approver'} · ${formatDateTime(ack.at)}`} description={<div className="bl-stack-tight"><ul className="bl-plain-list">{ack.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>{(ack as { reason?: string | null }).reason && <span>Reason: {(ack as { reason?: string | null }).reason}</span>}</div>} />}
    </div>
  );
}

function SubmissionsTab({ submissions, canDownload }: { submissions: Submission[]; canDownload: boolean }) {
  const { message } = App.useApp();
  const download = async (s: Submission) => {
    try { const { text } = await fetchText(`/submissions/${s.id}/file`); saveText(s.file_name ?? `${s.number}.txt`, text); }
    catch (e) { message.error(errorText(e)); }
  };
  if (!submissions.length) return <Typography.Text type="secondary">No submissions</Typography.Text>;
  return (
    <DataTable opens={null}
      className="bl-table" size="small" rowKey="id" pagination={false} dataSource={submissions} scroll={{ x: 'max-content' }}
      columns={[
        { title: 'Submission', dataIndex: 'number' },
        { title: 'Status', key: 'status', render: (_, s) => <PickTag list="submission_status" value={s.status} /> },
        { title: 'Submission method', key: 'route', render: (_, s) => <PickTag list="claim_route" value={s.route} /> },
        { title: 'Batch', key: 'batch', render: (_, s) => (s.batch_record_id ? <Link to={paths.batch(s.batch_record_id)}>{s.batch_id}</Link> : <span className="ss-empty">—</span>) },
        { title: 'Submitted', key: 'sent', render: (_, s) => (s.sent_at ? <span className="bl-nowrap">{formatDateTime(s.sent_at)} · {label(s, 'sent_by', '')}</span> : <span className="ss-empty">Not submitted</span>) },
        { title: 'Control numbers (ISA / GS / ST)', key: 'ctl', render: (_, s) => (s.interchange_control ? <span className="bl-code">{s.interchange_control} / {s.group_control} / {s.set_control}</span> : <span className="ss-empty">—</span>) },
        { title: '999', key: '999', render: (_, s) => (s.ack_999_result ? <span>{s.ack_999_result}<br /><span className="bl-hint">{formatDateTime(s.ack_999_at)}</span></span> : <span className="ss-empty">—</span>) },
        { title: '277CA', key: '277', render: (_, s) => (s.ack_277_result ? <span>{s.ack_277_result}<br /><span className="bl-hint">{formatDateTime(s.ack_277_at)}</span></span> : <span className="ss-empty">—</span>) },
        { title: 'Confirmation', key: 'conf', render: (_, s) => <>{s.portal_confirmation ?? (s.proof_document_id ? null : <span className="ss-empty">—</span>)}{s.proof_document_id && <ProofLink id={s.proof_document_id} />}</> },
        { title: 'Errors', key: 'err', render: (_, s) => (s.errors ? <Typography.Text type="danger">{s.errors}</Typography.Text> : <span className="ss-empty">—</span>) },
        { title: 'File', key: 'file', render: (_, s) => (s.file_name ? <span className="bl-stack-tight"><span className="bl-code">{s.file_name}</span><span className="bl-hint">SHA-256 {shortHash(s.file_sha256)}</span>{canDownload && <Button size="small" icon={<DownloadOutlined />} onClick={() => void download(s)}>Download</Button>}</span> : <span className="ss-empty">—</span>) },
      ]}
    />
  );
}

/** Every claim status inquiry (276/277), newest first, with the exact files. */
function StatusChecksTab({ claim }: { claim: Claim }) {
  const list = useRecords('claim_status_inquiry', { filters: [{ field: 'claim_id', op: 'eq', value: claim.id }], sort: [{ field: 'sent_at', dir: 'desc' }], pageSize: 50 });
  const [open, setOpen] = useState<RecordRow | null>(null);
  const tone: Record<string, string> = { paid: 'green', denied: 'red', problem: 'red', waiting: 'blue', ok: 'default' };
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} />;
  const rows = (list.data?.records ?? []) as RecordRow[];
  return (
    <div className="bl-stack">
      <DataTable opens={{ run: (r) => setOpen(r) }}
        className="bl-table" size="small" rowKey="id" loading={list.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
        locale={{ emptyText: 'No claim status checks' }}
        columns={[
          { title: 'Date requested', key: 'at', render: (_, r) => <span className="bl-nowrap">{formatDateTime(r.sent_at)}</span> },
          { title: 'Source', key: 'src', render: (_, r) => (r.source === 'simulator' ? <Tag color="gold" variant="filled">Payer simulator</Tag> : String(r.source ?? '')) },
          { title: 'Status', key: 'cat', render: (_, r) => <Tag color={tone[String(r.tone)] ?? 'default'} variant="filled" className="bl-code">{[r.category, r.status_code].filter(Boolean).join(':') || '—'}</Tag> },
          { title: 'Payer response', key: 'sum', render: (_, r) => <span className="bl-wrap">{String(r.summary ?? '')}</span> },
          { title: 'Payer claim number', key: 'pcn', render: (_, r) => (r.payer_claim_number ? <span className="bl-code">{String(r.payer_claim_number)}</span> : '—') },
          { title: '', key: 'files', render: (_, r) => <Button size="small" onClick={() => setOpen(r)}>Files</Button> },
        ]}
      />
      <Modal open={Boolean(open)} title={open ? `Claim status ${String(open.number ?? '')}` : ''} footer={null} onCancel={() => setOpen(null)} width={820} destroyOnHidden>
        {open && (
          <div className="bl-stack">
            <Typography.Text strong>276 request</Typography.Text>
            <pre className="bl-pre">{String(open.request_x12 ?? '')}</pre>
            <Typography.Text strong>277 response</Typography.Text>
            <pre className="bl-pre">{String(open.response_x12 ?? '')}</pre>
          </div>
        )}
      </Modal>
    </div>
  );
}

function PaymentsTab({ remits, ledger, charge }: { remits: RemitLine[]; ledger: LedgerEntry[]; charge: number | null }) {
  // Running balance from the claim's total charge, counting only entries that lower what is owed (as the charges count them).
  const REDUCES = ['payment', 'recoupment', 'patient_payment', 'refund', 'adjustment', 'other_adjustment', 'write_off'];
  const withRunning = ledger.reduce<Array<LedgerEntry & { running: number | null }>>((out, t) => {
    const before = out.length ? out[out.length - 1]!.running : charge;
    const running = before === null ? null : REDUCES.includes(String(t.type)) && t.status === 'posted' ? Math.round((before - Number(t.amount ?? 0)) * 100) / 100 : before;
    return [...out, { ...t, running }];
  }, []);
  return (
    <div className="bl-stack">
      {!remits.length && !ledger.length && <Typography.Text type="secondary">No payments posted</Typography.Text>}
      {remits.length > 0 && (
        <DataTable opens={null}
          className="bl-table" size="small" rowKey="id" pagination={false} dataSource={remits} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Remittance', key: 'r', render: (_, r) => <Link to={paths.remittance(r.remittance_id)}>{label(r, 'remittance_id', 'Open')}</Link> },
            { title: 'Service', key: 's', render: (_, r) => <span className="bl-nowrap">{formatDate(r.service_date)} · <span className="bl-code">{[r.service_code, r.modifiers].filter(Boolean).join(' ')}</span></span> },
            { title: 'Billed', key: 'b', align: 'right', render: (_, r) => <Money value={r.billed} /> },
            { title: 'Allowed', key: 'a', align: 'right', render: (_, r) => <Money value={r.allowed} /> },
            { title: 'Paid', key: 'p', align: 'right', render: (_, r) => <Money value={r.paid} strong /> },
            { title: 'Adjustments', key: 'adj', render: (_, r) => <div className="bl-stack-tight">{(r.adjustments ?? []).map((a, i) => <AdjustmentLine key={i} adjustment={a} />)}{(r.remarks ?? []).map((m) => <span key={m.code} className="bl-hint"><Tag className="bl-code">{m.code}</Tag>{m.meaning}</span>)}</div> },
            { title: 'Posted', key: 'posted', render: (_, r) => (r.reversed ? <Tag variant="filled">Reversed</Tag> : r.posted ? <Tag color="green" variant="filled">Posted {formatDate(r.posted_at)}</Tag> : <Tag color="gold" variant="filled">Not posted</Tag>) },
          ]}
        />
      )}
      {ledger.length > 0 && (
        <>
          <Typography.Text strong>Ledger</Typography.Text>
          <DataTable opens={null}
            className="bl-table" size="small" rowKey="id" pagination={false} dataSource={withRunning} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Entry', dataIndex: 'number' },
              { title: 'Date posted', key: 'd', render: (_, t) => formatDate(t.posted_on) },
              { title: 'Type', key: 't', render: (_, t) => <PickTag list="billing_tx_type" value={t.type} /> },
              { title: 'Status', key: 'st', render: (_, t) => <PickTag list="billing_tx_status" value={t.status} /> },
              { title: 'Reason', key: 'r', render: (_, t) => [t.group_code && t.reason_code ? `${t.group_code}-${t.reason_code}` : null, t.reason_text, t.write_off_reason].filter(Boolean).join(' · ') || '—' },
              { title: 'Reference', key: 'ref', render: (_, t) => t.reference ?? '—' },
              { title: 'Amount', key: 'a', align: 'right', render: (_, t) => <Money value={t.amount} strong /> },
              { title: 'Balance', key: 'run', align: 'right', render: (_, t) => (t.running === null ? '—' : <Money value={t.running} />) },
            ]}
          />
        </>
      )}
    </div>
  );
}

function FollowUpTab({ items }: { items: WorkItem[] }) {
  if (!items.length) return <Typography.Text type="secondary">No follow-up items</Typography.Text>;
  return (
    <DataTable opens={{ to: (w) => paths.followUpItem(w.id) }}
      className="bl-table" size="small" rowKey="id" pagination={false} dataSource={items} scroll={{ x: 'max-content' }}
      columns={[
        { title: 'Item', key: 'n', render: (_, w) => <Link to={paths.followUpItem(w.id)} className="ss-row-link">{w.number}</Link> },
        { title: 'Type', key: 't', render: (_, w) => <PickTag list="work_item_type" value={w.type} /> },
        { title: 'Status', key: 's', render: (_, w) => <PickTag list="work_item_status" value={w.status} /> },
        { title: 'Payer reason', key: 'r', render: (_, w) => <span>{w.payer_reason_codes ? <Tag className="bl-code">{w.payer_reason_codes}</Tag> : null}{w.payer_reason_text}</span> },
        { title: 'Amount', key: 'a', align: 'right', render: (_, w) => <Money value={w.amount} /> },
        { title: 'Deadline', key: 'd', render: (_, w) => <DeadlineTag date={w.deadline} /> },
        { title: 'Owner', key: 'o', render: (_, w) => label(w, 'assignee_id', 'Unassigned') },
      ]}
    />
  );
}

function RelatedTab({ claim, related }: { claim: Claim; related: ClaimDetail['related'] }) {
  const others = related.filter((r) => r.id !== claim.id);
  if (!others.length) return <Typography.Text type="secondary">No related claims</Typography.Text>;
  return (
    <ul className="bl-plain-list bl-related">
      {others.map((r) => (
        <li key={r.id} className="bl-row">
          <Link to={paths.claim(r.id)}>{r.number}</Link><ClaimTags claim={{ status: r.status, frequency: r.frequency, payer_rank: 1 }} /><span className="bl-hint">{RELATION[r.relation] ?? r.relation}</span>
        </li>
      ))}
    </ul>
  );
}

function ClaimFacts({ claim }: { claim: Claim }) {
  const { can } = useMeta();
  return (
    <div className="bl-stack">
      <Descriptions size="small" bordered column={{ xs: 1, sm: 2, lg: 3 }}>
        <Descriptions.Item label="Claim type"><PickTag list="claim_frequency" value={claim.frequency} /></Descriptions.Item>
        <Descriptions.Item label="Form"><PickTag list="claim_form" value={claim.form} /></Descriptions.Item>
        <Descriptions.Item label="Billing provider">{label(claim, 'billing_provider_id')}</Descriptions.Item>
        <Descriptions.Item label="Coverage">{claim.coverage_id ? <Link to={paths.record('coverage', claim.coverage_id)}>{label(claim, 'coverage_id', 'Open')}</Link> : '—'}</Descriptions.Item>
        <Descriptions.Item label="Contract">{claim.contract_id ? <Link to={`${paths.setup}?tab=contracts&contract=${claim.contract_id}`}>{label(claim, 'contract_id', 'Open')}</Link> : '—'}</Descriptions.Item>
        <Descriptions.Item label="Diagnoses"><span className="bl-code">{claim.diagnosis_codes ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Authorization number"><span className="bl-code">{claim.authorization_number ?? '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Place of service">{claim.place_of_service ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="Delay reason code">{claim.delay_reason ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="Prepared by">{label(claim, 'prepared_by')} · {formatDateTime(claim.created_at)}</Descriptions.Item>
        <Descriptions.Item label="Approved by">{claim.approved_at ? `${label(claim, 'approved_by')} · ${formatDateTime(claim.approved_at)}` : '—'}</Descriptions.Item>
        <Descriptions.Item label="Submitted">{claim.submitted_at ? `${label(claim, 'submitted_by')} · ${formatDateTime(claim.submitted_at)}` : '—'}</Descriptions.Item>
        <Descriptions.Item label="Batch">{claim.batch_id ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="Adjudicated">{claim.adjudicated_at ? formatDateTime(claim.adjudicated_at) : '—'}</Descriptions.Item>
        <Descriptions.Item label="Filing deadline"><DeadlineTag date={claim.filing_deadline} /></Descriptions.Item>
        <Descriptions.Item label="Notes" span={3}>{claim.notes ?? '—'}</Descriptions.Item>
      </Descriptions>
      {claim.form !== '837i' && <ClaimExtraCard claim={claim} canEdit={claim.status === 'draft' && can('claim.edit')} />}
      <Typography.Title level={5}>Timeline</Typography.Title>
      <ActivityTimeline object="claim" id={claim.id} canAdd={can('claim.edit')} />
    </div>
  );
}

// ----- Dialogs -----
function RecordSubmissionModal({ open, claim, route, onClose }: { open: boolean; claim: Claim; route: string; onClose: () => void }) {
  const [form] = Form.useForm<{ route: 'portal' | 'paper' | 'invoice'; sentAt?: string | null; payerClaimNumber?: string; reference?: string; proof?: ProofFile }>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { form.setFieldsValue({ route: claim.form === 'invoice' ? 'invoice' : route === 'paper' ? 'paper' : route === 'invoice' ? 'invoice' : 'portal', sentAt: new Date().toISOString() }); setError(null); } }, [open, route, claim.form, form]);
  const submit = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true); setError(null);
    try {
      await billingPost(`/claims/${claim.id}/record-submission`, { route: v.route, sentAt: v.sentAt ? new Date(v.sentAt).toISOString() : null, payerClaimNumber: v.payerClaimNumber?.trim() || null, confirmation: v.reference?.trim() || null, proofDocumentId: v.proof?.id ?? null });
      message.success('Submission recorded'); refresh(); onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title={`Record submission: ${claim.number}`} okText="Record submission" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="route" label="Submission method" rules={[{ required: true }]}><Select options={[{ value: 'portal', label: 'Payer portal' }, { value: 'paper', label: claim.form === '837i' ? 'Paper UB-04' : 'Paper CMS-1500' }, { value: 'invoice', label: 'Invoice' }]} /></Form.Item>
        <Form.Item name="sentAt" label="Date submitted"><DateInput showTime /></Form.Item>
        <Form.Item name="payerClaimNumber" label="Payer claim number"><Input maxLength={50} className="bl-mono" /></Form.Item>
        <ProofFields object="claim" record={claim.id} max={120} also="payerClaimNumber" />
      </Form>
    </Modal>
  );
}

function EditClaimModal({ open, claim, onClose }: { open: boolean; claim: Claim; onClose: () => void }) {
  const [form] = Form.useForm<{ form?: '837p' | '837i'; delay_reason?: string | null; notes?: string | null }>();
  const { picklist } = useMeta();
  const chosen = Form.useWatch('form', form);
  const canSwitch = claim.form !== 'invoice' && claim.frequency !== '7';
  const save = useSaveRecord('claim');
  const refresh = useBillingRefresh();
  const { message } = App.useApp();
  useEffect(() => { if (open) form.setFieldsValue({ form: (claim.form ?? '837p') as '837p' | '837i', delay_reason: claim.delay_reason, notes: claim.notes }); }, [open, claim, form]);
  const submit = async () => {
    const v = await form.validateFields();
    try {
      await save.mutateAsync({ id: claim.id, values: { delay_reason: v.delay_reason || null, notes: v.notes || null } });
      if (canSwitch && v.form && v.form !== claim.form) await billingPatch(`/claims/${claim.id}/facility`, { form: v.form });
      message.success('Saved'); refresh(); onClose(); }
    catch (e) { message.error(errorText(e)); }
  };
  return (
    <Modal open={open} title={`Edit claim ${claim.number}`} okText="Save" onOk={() => void submit()} okButtonProps={{ loading: save.isPending }} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional">
        {canSwitch && <Form.Item name="form" label="Billing type"><Select options={(picklist('claim_form')?.options ?? []).filter((o) => o.value !== 'invoice').map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
        <Form.Item name="delay_reason" label="Delay reason code">
          <Select allowClear options={[['1', 'Proof of eligibility unknown or unavailable'], ['3', 'Authorization delays'], ['4', 'Delay in certifying provider'], ['7', 'Third-party processing delay'], ['8', 'Delay in eligibility determination'], ['9', 'Original claim rejected or denied for a reason unrelated to the billing limitation rules'], ['10', 'Administration delay in the prior approval process'], ['11', 'Other'], ['15', 'Natural disaster']].map(([v, l]) => ({ value: v, label: `${v}: ${l}` }))} />
        </Form.Item>
        <Form.Item name="notes" label={chosen === '837i' ? 'Notes (printed in form locator 80 of the UB-04)' : 'Notes'}><Input.TextArea rows={3} maxLength={2000} showCount /></Form.Item>
      </Form>
    </Modal>
  );
}

/** A manual status lookup (phone, website): what the payer said, when and where. Kept on the claim's timeline. */
function StatusCheckModal({ open, claim, onClose }: { open: boolean; claim: Claim; onClose: () => void }) {
  const [form] = Form.useForm<{ source: string; status: string; detail?: string }>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await api(`/api/o/claim/${claim.id}/activity`, { json: { type: v.source === 'phone' ? 'call' : 'note', subject: `Status check (${v.source === 'phone' ? 'phone' : v.source === 'website' ? 'payer website' : 'clearinghouse'}): ${v.status}`, body: v.detail || null } });
      message.success('Claim status check logged'); refresh(); form.resetFields(); onClose();
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title={`Log claim status check: ${claim.number}`} okText="Log status check" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ source: 'website' }}>
        <Form.Item name="source" label="Source" rules={[{ required: true }]}><Select options={[{ value: 'website', label: 'Payer website' }, { value: 'phone', label: 'Phone' }, { value: 'clearinghouse', label: 'Clearinghouse' }]} /></Form.Item>
        <Form.Item name="status" label="Payer response" rules={[{ required: true, message: 'Payer response is required.' }]}><Select options={['Received, in process', 'Pending more information', 'Paid', 'Denied', 'Not on file', 'Other'].map((s) => ({ value: s, label: s }))} /></Form.Item>
        <Form.Item name="detail" label="Comments"><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}

