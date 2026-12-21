// One claim: what it bills, whether it passes its checks, where it is on its way to the payer, what the payer decided, and every action on it.
import { CheckOutlined, DollarOutlined, DownloadOutlined, EditOutlined, ExclamationCircleOutlined, FileSearchOutlined, MoreOutlined, PrinterOutlined, ReloadOutlined, RollbackOutlined, SafetyCertificateOutlined, SendOutlined, StopOutlined, SwapOutlined } from '@ant-design/icons';
import { Alert, App, Breadcrumb, Button, Card, Checkbox, Descriptions, Dropdown, Form, Input, Modal, Result, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords, useSaveRecord } from '../../lib/records';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { DateInput } from '../../platform/FieldInput';
import { CorrectChargeModal, diagnosesOf } from './chargeShared';
import { ClaimForms } from './ClaimForms';
import { ApproveModal, ClaimTags, DeliveryLevels } from './claimShared';
import { billingPost, fetchText, useBillingRefresh, useClaim, useClaimFiling } from './data';
import { AdjustmentLine, BillingPage, codeText, count, DeadlineTag, errorText, label, Loaded, LoadError, Money, NoAccess, NotConfirmedTag, paths, PickTag, ReasonModal, saveText, shortHash, usePhone, type ReasonRequest } from './shared';
import type { RecordRow } from '../../lib/types';
import type { Charge, Claim, ClaimDetail, LedgerEntry, RemitLine, Submission, WorkItem } from './types';
import { WriteOffModal, type WriteOffTarget } from './WriteOff';

type Tab = 'lines' | 'checks' | 'forms' | 'submissions' | 'status' | 'payments' | 'follow-up' | 'related' | 'history';
const TABS: Tab[] = ['lines', 'checks', 'forms', 'submissions', 'status', 'payments', 'follow-up', 'related', 'history'];
const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
const RELATION: Record<string, string> = { original: 'The claim this one replaces or voids', replacement: 'Replacement of this claim', void: 'Void of this claim', earlier_payer: 'Claim to the earlier payer', later_payer: 'Claim to the next payer' };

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
  const { claim, lines, submissions, ledger, workItems, remittanceLines, related, difference } = detail;
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const phone = usePhone();
  const refresh = useBillingRefresh();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'lines';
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
  const [statusCheck, setStatusCheck] = useState(false);

  const canSubmit = can('billing.submit');
  const draft = claim.status === 'draft';
  const latest = submissions[0] ?? null;
  const isVoid = claim.frequency === '8';
  const run = async (key: string, action: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try { await action(); message.success(done); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const scrub = () => run('scrub', () => billingPost(`/claims/${claim.id}/scrub`), 'Checked.');
  const prepareBatch = async () => {
    setBusy('batch');
    try { const { batch } = await billingPost<{ batch: { id: string } }>('/batches', { claimIds: [claim.id] }); refresh(); navigate(paths.batch(batch.id)); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const ask = (r: ReasonRequest) => setReason(r);
  const returnToDraft = () => ask({ title: 'Return to draft', okText: 'Return to draft', about: claim.status === 'rejected' ? 'The claim goes back to draft so you can fix what the payer named. It keeps its number, and its rejected submission stays on its history.' : 'The approval is set aside (it stays on the history) and the claim can be changed again.', onSubmit: async (why) => { await billingPost(`/claims/${claim.id}/return-to-draft`, { reason: why }); refresh(); } });
  const replace = () => ask({
    title: `Correct claim ${claim.number} with a replacement`, okText: 'Start the replacement',
    about: <>A replacement (claim frequency code 7) carries the payer’s claim number{claim.payer_claim_number ? ` ${claim.payer_claim_number}` : ''} and replaces the claim the payer has. The charges move to a new draft for you to correct; this claim stays as it was sent and is marked replaced.{correctionElectronic ? '' : ` ${label(claim, 'payer_id', 'This payer')} is not confirmed to accept electronic replacements, so after approval you send the correction by the payer’s own method (website or correction form) and record it here.`}</>,
    onSubmit: async (why) => { const { claim: next } = await billingPost<{ claim: Claim }>(`/claims/${claim.id}/replace`, { reason: why }); refresh(); navigate(paths.claim(next.id)); },
  });
  const voidIt = () => ask({
    title: SENT.includes(claim.status) ? `Void claim ${claim.number}` : `Discard claim ${claim.number}`, okText: SENT.includes(claim.status) ? 'Make the void' : 'Discard', danger: true,
    about: SENT.includes(claim.status)
      ? <>A void claim (frequency code 8) is made for you to send; it tells the payer to cancel this claim. The charges become not billable.{Number(claim.total_paid ?? 0) > 0 ? ' The payer already paid this claim, so an overpayment case opens to return the money.' : ''}</>
      : claim.frequency === '7' ? 'This unsent replacement is dropped and its charges go back to the original claim.' : 'This claim was never sent. Its charges go back to the charge queue and are checked again.',
    onSubmit: async (why) => {
      const r = await billingPost<{ voidClaim: Claim | null; overpayment: { id: string } | null }>(`/claims/${claim.id}/void`, { reason: why });
      refresh();
      if (r.voidClaim) { message.info('The void claim is a draft. Check and approve it, then send it.'); navigate(paths.claim(r.voidClaim.id)); }
      if (r.overpayment) message.warning('An overpayment case was opened for the money already paid.');
    },
  });
  const secondary = () => run('secondary', async () => {
    const r = await billingPost<{ claim: Claim | null; message: string | null }>(`/claims/${claim.id}/secondary`);
    if (!r.claim) throw new Error(r.message ?? 'No claim to the next payer was made.');
    navigate(paths.claim(r.claim.id));
  }, 'Claim to the next payer made as a draft.');
  const split = (input: { lineIds?: string[]; by?: 'date' | 'staff' }) => modal.confirm({
    title: input.lineIds ? `Move ${count(input.lineIds.length, 'line')} to a new claim?` : `Split this claim by ${input.by === 'staff' ? 'staff member' : 'date of service'}?`, okText: 'Split',
    content: 'The lines move to new draft claims with the same member, payer and provider. Every claim is checked again, and the split is kept on each claim’s history.',
    onOk: async () => { try { const r = await billingPost<{ claims: Claim[] }>(`/claims/${claim.id}/split`, input); refresh(); message.success(`Split into ${r.claims.map((c) => c.number).join(', ')}.`); } catch (e) { message.error(errorText(e)); } },
  });
  const combine = (lineIds?: string[]) => modal.confirm({
    title: lineIds ? `Combine ${count(lineIds.length, 'line')} into one?` : 'Combine same-day lines?', okText: 'Combine',
    content: 'Lines for the same date, code, modifiers and staff member become one line with their units and charges added together, for payers that want one line per day. The other charges leave the claim marked “combined”; nothing is deleted.',
    onOk: async () => { try { const r = await billingPost<{ combined: number }>(`/claims/${claim.id}/combine`, lineIds ? { lineIds } : {}); refresh(); message.success(`${count(r.combined, 'line')} combined.`); } catch (e) { message.error(errorText(e)); } },
  });
  const removeLine = (line: Charge) => modal.confirm({
    title: `Take charge ${line.number} off this claim?`, okText: 'Take it off',
    content: 'The charge goes back to the charge queue and is checked again. It can go on a later claim.',
    onOk: async () => { try { await billingPost(`/claims/${claim.id}/remove-line`, { lineId: line.id }); refresh(); message.success('Taken off the claim.'); } catch (e) { message.error(errorText(e)); } },
  });

  // ----- Header buttons, by status -----
  const primary: React.ReactNode[] = [];
  const more: NonNullable<MenuProps['items']> = [];
  if (draft) {
    primary.push(<Button key="scrub" icon={<SafetyCertificateOutlined />} loading={busy === 'scrub'} onClick={() => void scrub()}>Check</Button>);
    if (canSubmit) primary.push(<Button key="approve" type="primary" icon={<CheckOutlined />} onClick={() => setApproving(true)}>Approve</Button>);
    if (can('claim.edit') && !isVoid) more.push({ key: 'edit', icon: <EditOutlined />, label: 'Edit claim details', onClick: () => setEditing(true) });
    if (canSubmit) more.push({ key: 'void', icon: <StopOutlined />, danger: true, label: claim.frequency === '7' ? 'Discard this replacement' : isVoid ? 'Void cannot be discarded' : 'Discard this claim', disabled: isVoid && Boolean(claim.original_claim_id), onClick: voidIt });
  }
  if (claim.status === 'approved' && canSubmit) {
    if (route === 'edi_837p' && claim.form !== 'invoice') {
      primary.push(claim.batch_id
        ? <Button key="batch" type="primary" icon={<SendOutlined />} onClick={() => navigate(`${paths.batches}?q=${claim.batch_id}`)}>Open batch {claim.batch_id}</Button>
        : <Button key="batch" type="primary" icon={<SendOutlined />} loading={busy === 'batch'} onClick={() => void prepareBatch()}>Prepare a batch</Button>);
      more.push({ key: 'manual', icon: <EditOutlined />, label: 'Record a portal or paper submission', onClick: () => setRecording(true) });
    } else primary.push(<Button key="record" type="primary" icon={<SendOutlined />} onClick={() => setRecording(true)}>Record that it was sent</Button>);
    more.push({ key: 'draft', icon: <RollbackOutlined />, label: 'Return to draft', onClick: returnToDraft });
  }
  if (claim.status === 'rejected' && canSubmit) {
    primary.push(<Button key="fix" type="primary" icon={<RollbackOutlined />} onClick={returnToDraft}>Return to draft to correct</Button>);
    more.push({ key: 'void', icon: <StopOutlined />, danger: true, label: 'Discard this claim', onClick: voidIt });
  }
  if (SENT.includes(claim.status) && !isVoid && canSubmit && !claim.primary_claim_id) {
    primary.push(<Button key="replace" icon={<SwapOutlined />} onClick={replace}>Correct (replacement)</Button>);
    more.push({ key: 'void', icon: <StopOutlined />, danger: true, label: 'Void (frequency 8)', onClick: voidIt });
  }
  if (['adjudicated', 'closed'].includes(claim.status) && !isVoid && can('claim.create') && !claim.primary_claim_id) more.push({ key: 'secondary', icon: <DollarOutlined />, label: 'Bill the next payer', onClick: () => void secondary() });
  if (['adjudicated'].includes(claim.status) && Number(claim.balance ?? 0) > 0 && can('billing.post')) primary.push(<Button key="wo" icon={<DollarOutlined />} onClick={() => setWriteOff({ claimId: claim.id, label: `claim ${claim.number}`, balance: claim.balance })}>Write off the balance</Button>);
  if (['submitted', 'accepted', 'adjudicated', 'rejected'].includes(claim.status) && claim.frequency !== '8') primary.push(<Button key="inquire" icon={<FileSearchOutlined />} loading={busy === 'inquire'} onClick={() => void run('inquire', async () => { await billingPost('/status-inquiry', { claimIds: [claim.id] }); setTab('status'); }, 'The payer answered. Its answer is on the Status checks tab.')}>Ask the payer for status</Button>);
  if (['submitted', 'accepted'].includes(claim.status)) more.push({ key: 'status', icon: <FileSearchOutlined />, label: 'Log a phone or website status check', onClick: () => setStatusCheck(true) });
  more.push({ key: 'print', icon: <PrinterOutlined />, label: 'Print CMS-1500', onClick: () => navigate(`${paths.claims}/print?ids=${claim.id}`) });
  more.push({ key: 'record', icon: <ExclamationCircleOutlined />, label: 'Open the full record', onClick: () => navigate(paths.record('claim', claim.id)) });

  // A replacement's charges keep what the payer paid on the claim it replaced; that money is on the earlier claim's ledger.
  const paidEarlier = claim.original_claim_id && claim.frequency === '7' ? Math.round((lines.reduce((sum, l) => sum + Number(l.paid ?? 0), 0) - Number(claim.total_paid ?? 0)) * 100) / 100 : 0;
  const scrubResult = claim.scrub_results;
  const rejection = submissions.find((s) => s.status === 'rejected');
  const openWork = workItems.filter((w) => !['resolved', 'closed'].includes(String(w.status)));

  return (
    <BillingPage
      wide
      title={<span className="bl-row">Claim {claim.number} <ClaimTags claim={claim} /></span>}
      about={<span><Link to={paths.record('member', claim.member_id)}>{label(claim, 'member_id', 'Member')}</Link> · {label(claim, 'payer_id', 'Payer')} · {formatDate(claim.service_from)}{claim.service_to && claim.service_to !== claim.service_from ? ` – ${formatDate(claim.service_to)}` : ''}{claim.payer_claim_number ? <> · payer claim <span className="bl-code">{claim.payer_claim_number}</span></> : null}</span>}
      actions={<Space wrap>{primary}{more.length > 0 && <Dropdown menu={{ items: more }} trigger={['click']}><Button icon={<MoreOutlined />} aria-label="More actions">{phone ? '' : 'More'}</Button></Dropdown>}</Space>}
    >
      <Breadcrumb className="ss-gap-bottom" items={[{ title: <Link to={paths.claims}>Claims</Link> }, { title: <Link to={`${paths.claims}?show=${['submitted', 'accepted'].includes(claim.status) ? 'submitted' : ['closed', 'voided', 'superseded'].includes(claim.status) ? 'closed' : claim.status}`}><PickTag list="claim_status" value={claim.status} /></Link> }, { title: claim.number }]} />

      <ClaimTagEditor claim={claim} />
      {/* One line of money, as on Waystar's and athenaOne's claim header, so the lines stay in view. */}
      <dl className="bl-money-strip" aria-label="Claim money">
        <div><dt>Charge</dt><dd><Money value={claim.total_charge} /> <span className="bl-hint">{count(Number(claim.line_count ?? lines.length), 'line')}</span></dd></div>
        <div><dt>Expected</dt><dd><Money value={claim.total_expected} /></dd></div>
        <div><dt>Paid on this claim</dt><dd><Money value={claim.total_paid} />{claim.paid_on && <span className="bl-hint"> {formatDate(claim.paid_on)}</span>}</dd></div>
        {paidEarlier > 0.005 && <div><dt>Paid on the claim it replaces</dt><dd><Money value={paidEarlier} /> <Link to={paths.claim(String(claim.original_claim_id))} className="bl-hint">{label(claim, 'original_claim_id', 'Open')}</Link></dd></div>}
        <div><dt>Adjusted</dt><dd><Money value={claim.total_adjusted} /></dd></div>
        <div><dt>Member share</dt><dd><Money value={claim.patient_responsibility} /></dd></div>
        <div><dt>Written off</dt><dd><Money value={claim.written_off} /></dd></div>
        <div className={Number(claim.balance ?? 0) > 0 && ['adjudicated'].includes(claim.status) ? 'bl-money-warn' : undefined}><dt>Balance</dt><dd><Money value={claim.balance} strong /></dd></div>
      </dl>

      {!draft && claim.status !== 'approved' && claim.status !== 'voided' && claim.status !== 'superseded' && <div className="bl-levels-wrap"><DeliveryLevels claim={claim} submission={latest} /></div>}

      {difference && (
        <Card size="small" className="ss-gap-bottom" title={<span>What this correction changes against <Link to={paths.claim(difference.against.id)}>{difference.against.number}</Link> as sent</span>}>
          {difference.changes.length ? (
            <Table
              className="bl-table" size="small" rowKey={(r) => `${r.line ?? 'claim'}-${r.field}`} pagination={false} dataSource={difference.changes}
              columns={[
                { title: 'Where', key: 'w', render: (_, r) => (r.line === null ? 'Claim' : `Line ${r.line}`) },
                { title: 'What', key: 'f', dataIndex: 'label' },
                { title: 'Was', key: 'b', render: (_, r) => <span className="bl-was">{r.before ?? '—'}</span> },
                { title: 'Now', key: 'a', render: (_, r) => <strong>{r.after ?? '—'}</strong> },
              ]}
            />
          ) : <Typography.Text type="secondary">Nothing differs yet from the claim it replaces. Correct the lines, then approve and send.</Typography.Text>}
        </Card>
      )}

      {claim.status === 'rejected' && (
        <Alert type="error" showIcon className="ss-gap-bottom" title="Rejected before the payer processed it"
          description={<span>{rejection?.errors ?? rejection?.ack_277_result ?? rejection?.ack_999_result ?? 'See the submission for the payer’s codes.'} {openWork[0] && <Link to={paths.followUpItem(openWork[0].id)}>Open the follow-up item</Link>}</span>} />
      )}
      {claim.status === 'superseded' && <Alert type="info" showIcon className="ss-gap-bottom" title="Replaced" description={<>This claim was corrected by a replacement. It stays here exactly as it was sent. {related.filter((r) => r.relation === 'replacement').map((r) => <Link key={r.id} to={paths.claim(r.id)}>Open {r.number}</Link>)}</>} />}
      {claim.status === 'voided' && <Alert type="info" showIcon className="ss-gap-bottom" title="Voided" description={`${claim.void_reason ?? ''}${claim.voided_at ? ` (${formatDateTime(claim.voided_at)})` : ''}`} />}
      {draft && scrubResult && !scrubResult.passed && (
        <Alert type="error" showIcon className="ss-gap-bottom" title={`${count(scrubResult.errors.length, 'problem')} to fix before approval`}
          description={<ul className="bl-plain-list">{scrubResult.errors.map((e, i) => <li key={`${e.code}-${i}`}>{e.message}{e.line ? <span className="bl-hint"> (line {e.line})</span> : null}</li>)}</ul>}
          action={<Button size="small" onClick={() => setTab('checks')}>See the checks</Button>} />
      )}
      {draft && scrubResult?.passed && scrubResult.warnings.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${count(scrubResult.warnings.length, 'warning')} to read when you approve`} action={<Button size="small" onClick={() => setTab('checks')}>Read them</Button>} />}
      {filing.data?.status && filing.data.status.state !== 'on_time' && (
        <Alert type={filing.data.status.state === 'late' || filing.data.status.state === 'past' ? 'error' : 'warning'} showIcon className="ss-gap-bottom" title={filing.data.status.message} description={filing.data.terms.confirmed === false ? <NotConfirmedTag what="The filing terms" /> : undefined} />
      )}
      {openWork.length > 0 && claim.status !== 'rejected' && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${count(openWork.length, 'open follow-up item')}`} description={openWork.map((w) => <Link key={w.id} to={paths.followUpItem(w.id)} className="bl-gap-right">{w.number}: <PickTag list="work_item_type" value={w.type} /></Link>)} />}

      <Tabs
        activeKey={tab} onChange={(k) => setTab(k as Tab)}
        items={[
          { key: 'lines', label: `Lines (${lines.length})`, children: <LinesTab claim={claim} lines={lines} remits={remittanceLines} canEdit={draft && can('service_line.edit')} onCorrect={setCorrecting} onRemove={draft && can('claim.edit') && lines.length > 1 ? removeLine : undefined} onSplit={draft && can('claim.edit') && !isVoid && claim.frequency !== '7' && !claim.primary_claim_id ? split : undefined} onCombine={draft && can('claim.edit') && !isVoid && claim.frequency !== '7' && !claim.primary_claim_id ? combine : undefined} /> },
          { key: 'checks', label: 'Checks', children: <ChecksTab claim={claim} onScrub={draft ? () => void scrub() : undefined} busy={busy === 'scrub'} /> },
          { key: 'forms', label: 'Claim form', children: <ClaimForms claim={claim} route={route} /> },
          { key: 'submissions', label: `Submissions (${submissions.length})`, children: <SubmissionsTab submissions={submissions} canDownload={can('billing.submit')} /> },
          { key: 'status', label: 'Status checks', children: <StatusChecksTab claim={claim} /> },
          { key: 'payments', label: `Payments (${remittanceLines.length})`, children: <PaymentsTab remits={remittanceLines} ledger={ledger} charge={['superseded', 'voided'].includes(claim.status) ? null : Number(claim.total_charge ?? 0)} /> },
          { key: 'follow-up', label: `Follow-up (${workItems.length})`, children: <FollowUpTab items={workItems} /> },
          { key: 'related', label: `Related claims (${related.filter((r) => r.id !== claim.id).length})`, children: <RelatedTab claim={claim} related={related} /> },
          { key: 'history', label: 'History', children: <ClaimFacts claim={claim} /> },
        ]}
      />

      <ApproveModal claims={approving ? [claim] : null} onClose={() => setApproving(false)} />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <CorrectChargeModal charge={correcting} onClose={() => setCorrecting(null)} />
      <RecordSubmissionModal open={recording} claim={claim} route={route} onClose={() => setRecording(false)} />
      <EditClaimModal open={editing} claim={claim} onClose={() => setEditing(false)} />
      <StatusCheckModal open={statusCheck} claim={claim} onClose={() => setStatusCheck(false)} />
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
        mode="multiple" allowClear disabled={!canEdit || busy} className="bl-filter-wide" placeholder="Add a tag" aria-label="Claim tags" value={current} onChange={(v: string[]) => void setTags(v)}
        options={(picklist('claim_tag')?.options ?? []).filter((o) => o.active !== false || current.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))}
      />
      <Checkbox checked={Boolean(claim.worked)} disabled={!canEdit || busy} onChange={(e) => void setWorked(e.target.checked)}>Worked{claim.worked && claim.worked_at ? ` (${formatDateTime(claim.worked_at)}${label(claim, 'worked_by', '') ? `, ${label(claim, 'worked_by', '')}` : ''})` : ''}</Checkbox>
    </div>
  );
}

// ----- Tabs -----
function LinesTab({ claim, lines: raw, remits, canEdit, onCorrect, onRemove, onSplit, onCombine }: { claim: Claim; lines: Charge[]; remits: RemitLine[]; canEdit: boolean; onCorrect: (c: Charge) => void; onRemove?: (c: Charge) => void; onSplit?: (input: { lineIds?: string[]; by?: 'date' | 'staff' }) => void; onCombine?: (lineIds?: string[]) => void }) {
  const phone = usePhone();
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
      {!phone && <Button size="small" disabled={!chosen.length || chosen.length === raw.length} onClick={() => { onSplit({ lineIds: chosen }); setChosen([]); }}>Move chosen lines to a new claim{chosen.length ? ` (${chosen.length})` : ''}</Button>}
      <Button size="small" disabled={new Set(raw.map((l) => l.service_date)).size < 2} onClick={() => onSplit({ by: 'date' })}>Split by date of service</Button>
      <Button size="small" disabled={new Set(raw.map((l) => l.rendering_user_id)).size < 2} onClick={() => onSplit({ by: 'staff' })}>Split by staff member</Button>
      {!phone && chosen.length > 1 ? <Button size="small" onClick={() => { onCombine(chosen); setChosen([]); }}>Combine chosen lines</Button> : <Button size="small" onClick={() => onCombine()}>Combine same-day lines</Button>}
    </div>
  ) : null;
  if (phone) {
    return (
      <>{tools}<div className="bl-card-list">
        {lines.map((l, i) => (
          <div className="bl-card-item" key={l.id}>
            <div className="bl-card-item-head"><span><strong>{i + 1}.</strong> <span className="bl-code">{codeText(l)}</span></span><Money value={l.charge} strong /></div>
            <span>{formatDate(l.service_date)} · {count(Number(l.units ?? 0), 'unit')} · pointer {pointer(l) || '—'}</span>
            <span className="bl-row"><PickTag list="line_status" value={l.status} />{l.result && <Tag variant="filled">{l.result}</Tag>}<span className="bl-hint">Balance <Money value={l.balance} /></span></span>
            <span className="bl-row"><Link to={`${paths.charges}?charge=${l.id}`}>Open the charge</Link>{canEdit && <Button size="small" onClick={() => onCorrect(l)}>Correct</Button>}{onRemove && <Button size="small" onClick={() => onRemove(l)}>Take off</Button>}</span>
          </div>
        ))}
      </div></>
    );
  }
  return (
    <>
    {tools}
    <Table
      className="bl-table" size="small" rowKey="id" pagination={false} dataSource={lines} scroll={{ x: 'max-content' }}
      rowSelection={tools ? { selectedRowKeys: chosen, onChange: (keys) => setChosen(keys as string[]) } : undefined}
      expandable={{ rowExpandable: (l) => remitFor(l).length > 0, expandedRowRender: (l) => <div className="bl-stack-tight">{remitFor(l).flatMap((r) => (r.adjustments ?? []).map((a, i) => <AdjustmentLine key={`${r.id}-${i}`} adjustment={a} />))}</div> }}
      columns={[
        { title: '#', key: 'n', render: (_, __, i) => i + 1, width: 40 },
        { title: 'Charge', key: 'charge', render: (_, l) => <span className="bl-stack-tight"><Link to={`${paths.charges}?charge=${l.id}`}>{l.number}</Link>{l.note_id ? <Link to={paths.record('note', l.note_id)} className="bl-hint">Signed note</Link> : <span className="bl-hint">Entered by hand</span>}</span> },
        { title: 'Date of service', key: 'date', render: (_, l) => <span className="bl-nowrap">{formatDate(l.service_date)}</span> },
        { title: 'Code and modifiers', key: 'code', render: (_, l) => <span className="bl-code bl-nowrap">{codeText(l)}</span> },
        { title: 'Units', key: 'units', align: 'right', render: (_, l) => l.units },
        { title: 'Diagnosis pointer', key: 'dx', render: (_, l) => pointer(l) || <Typography.Text type="warning">None</Typography.Text> },
        { title: 'Place', key: 'pos', render: (_, l) => l.place_of_service ?? '—' },
        { title: 'Staff', key: 'staff', render: (_, l) => label(l, 'rendering_user_id') },
        { title: 'Authorization', key: 'auth', render: (_, l) => (l.authorization_id ? <Link to={paths.record('authorization', l.authorization_id)}>{label(l, 'authorization_id', 'Open')}</Link> : <span className="ss-empty">—</span>) },
        { title: 'Charge', key: 'amt', align: 'right', render: (_, l) => <Money value={l.charge} /> },
        { title: 'Expected', key: 'exp', align: 'right', render: (_, l) => <Money value={l.expected} /> },
        { title: 'Paid', key: 'paid', align: 'right', render: (_, l) => <Money value={l.paid} /> },
        { title: 'Balance', key: 'bal', align: 'right', render: (_, l) => <Money value={l.balance} strong /> },
        { title: 'Result', key: 'result', render: (_, l) => <span className="bl-row"><PickTag list="line_status" value={l.status} />{l.result ? <Tag variant="filled">{l.result}</Tag> : null}</span> },
        ...(canEdit || onRemove ? [{ title: '', key: 'act', render: (_: unknown, l: Charge) => <Space size={4}>{canEdit && <Button size="small" onClick={() => onCorrect(l)}>Correct</Button>}{onRemove && <Button size="small" onClick={() => onRemove(l)}>Take off</Button>}</Space> }] : []),
      ]}
      summary={() => (
        <Table.Summary.Row>
          <Table.Summary.Cell index={0} colSpan={10 + (tools ? 1 : 0)}><strong>Total</strong></Table.Summary.Cell>
          <Table.Summary.Cell index={1} align="right"><Money value={claim.total_charge} strong /></Table.Summary.Cell>
          <Table.Summary.Cell index={2} align="right"><Money value={claim.total_expected} /></Table.Summary.Cell>
          <Table.Summary.Cell index={3} align="right"><Money value={Math.round(lines.reduce((sum, l) => sum + Number(l.paid ?? 0), 0) * 100) / 100} /></Table.Summary.Cell>
          <Table.Summary.Cell index={4} align="right"><Money value={claim.balance} strong /></Table.Summary.Cell>
          <Table.Summary.Cell index={5} colSpan={3} />
        </Table.Summary.Row>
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
        <Typography.Text type="secondary">{r?.checked_at ? `Last checked ${formatDateTime(r.checked_at)}.` : 'Not checked yet.'} Claim checks confirm one member, one payer and one billing provider; required identifiers; totals; diagnoses and pointers; the authorization number where the contract needs one; duplicates; and the filing deadline. Each line’s own checks are on its charge.</Typography.Text>
        {onScrub && <Button icon={<ReloadOutlined />} loading={busy} onClick={onScrub}>Check again</Button>}
      </div>
      {r && !r.errors.length && !r.warnings.length && <Result status="success" title="Clean" subTitle="Every claim check passed." />}
      {r && r.errors.length > 0 && <Alert type="error" showIcon title="Must be fixed" description={<ul className="bl-plain-list">{r.errors.map((e, i) => <li key={`${e.code}-${i}`}>{e.message}{e.line ? <span className="bl-hint"> (line {e.line})</span> : null}{e.field ? <span className="bl-hint"> · {e.field}</span> : null} <Tag className="bl-code">{e.code}</Tag></li>)}</ul>} />}
      {r && r.warnings.length > 0 && <Alert type="warning" showIcon title="Warnings (read and accept at approval)" description={<ul className="bl-plain-list">{r.warnings.map((e, i) => <li key={`${e.code}-${i}`}>{e.message}{e.line ? <span className="bl-hint"> (line {e.line})</span> : null} <Tag className="bl-code">{e.code}</Tag></li>)}</ul>} />}
      {ack && <Alert type="info" showIcon title={`Warnings accepted by ${ack.by_name ?? 'the approver'} on ${formatDateTime(ack.at)}`} description={<div className="bl-stack-tight"><ul className="bl-plain-list">{ack.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>{(ack as { reason?: string | null }).reason && <span>Reason: {(ack as { reason?: string | null }).reason}</span>}</div>} />}
    </div>
  );
}

function SubmissionsTab({ submissions, canDownload }: { submissions: Submission[]; canDownload: boolean }) {
  const { message } = App.useApp();
  const download = async (s: Submission) => {
    try { const { text } = await fetchText(`/submissions/${s.id}/file`); saveText(s.file_name ?? `${s.number}.txt`, text); }
    catch (e) { message.error(errorText(e)); }
  };
  if (!submissions.length) return <Typography.Text type="secondary">This claim has not been sent. Each time it leaves the agency, the exact file, how it went and what came back are kept here.</Typography.Text>;
  return (
    <Table
      className="bl-table" size="small" rowKey="id" pagination={false} dataSource={submissions} scroll={{ x: 'max-content' }}
      columns={[
        { title: 'Submission', dataIndex: 'number' },
        { title: 'Status', key: 'status', render: (_, s) => <PickTag list="submission_status" value={s.status} /> },
        { title: 'Route', key: 'route', render: (_, s) => <PickTag list="claim_route" value={s.route} /> },
        { title: 'Batch', key: 'batch', render: (_, s) => (s.batch_record_id ? <Link to={paths.batch(s.batch_record_id)}>{s.batch_id}</Link> : <span className="ss-empty">—</span>) },
        { title: 'Sent', key: 'sent', render: (_, s) => (s.sent_at ? <span className="bl-nowrap">{formatDateTime(s.sent_at)} · {label(s, 'sent_by', '')}</span> : <span className="ss-empty">Not sent</span>) },
        { title: 'Control numbers (ISA / GS / ST)', key: 'ctl', render: (_, s) => (s.interchange_control ? <span className="bl-code">{s.interchange_control} / {s.group_control} / {s.set_control}</span> : <span className="ss-empty">—</span>) },
        { title: '999', key: '999', render: (_, s) => (s.ack_999_result ? <span>{s.ack_999_result}<br /><span className="bl-hint">{formatDateTime(s.ack_999_at)}</span></span> : <span className="ss-empty">—</span>) },
        { title: '277CA', key: '277', render: (_, s) => (s.ack_277_result ? <span>{s.ack_277_result}<br /><span className="bl-hint">{formatDateTime(s.ack_277_at)}</span></span> : <span className="ss-empty">—</span>) },
        { title: 'Confirmation', key: 'conf', render: (_, s) => s.portal_confirmation ?? <span className="ss-empty">—</span> },
        { title: 'Problem', key: 'err', render: (_, s) => (s.errors ? <Typography.Text type="danger">{s.errors}</Typography.Text> : <span className="ss-empty">—</span>) },
        { title: 'File', key: 'file', render: (_, s) => (s.file_name ? <span className="bl-stack-tight"><span className="bl-code">{s.file_name}</span><span className="bl-hint">SHA-256 {shortHash(s.file_sha256)}</span>{canDownload && <Button size="small" icon={<DownloadOutlined />} onClick={() => void download(s)}>Download</Button>}</span> : <span className="ss-empty">—</span>) },
      ]}
    />
  );
}

/** Every time the payer was asked where this claim stands (276/277), newest first, with the exact files. */
function StatusChecksTab({ claim }: { claim: Claim }) {
  const list = useRecords('claim_status_inquiry', { filters: [{ field: 'claim_id', op: 'eq', value: claim.id }], sort: [{ field: 'sent_at', dir: 'desc' }], pageSize: 50 });
  const [open, setOpen] = useState<RecordRow | null>(null);
  const tone: Record<string, string> = { paid: 'green', denied: 'red', problem: 'red', waiting: 'blue', ok: 'default' };
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} />;
  const rows = (list.data?.records ?? []) as RecordRow[];
  return (
    <div className="bl-stack">
      <Typography.Text type="secondary">“Ask the payer for status” sends an electronic claim status inquiry (X12 276) and stores the payer’s answer (277). Until the clearinghouse connection is set up, answers come from the payer simulator and are marked so. Phone and website checks are logged on the History tab.</Typography.Text>
      <Table
        className="bl-table" size="small" rowKey="id" loading={list.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
        locale={{ emptyText: 'The payer has not been asked about this claim yet.' }}
        columns={[
          { title: 'Asked', key: 'at', render: (_, r) => <span className="bl-nowrap">{formatDateTime(r.sent_at)}</span> },
          { title: 'Through', key: 'src', render: (_, r) => (r.source === 'simulator' ? <Tag color="gold" variant="filled">Payer simulator</Tag> : String(r.source ?? '')) },
          { title: 'Status', key: 'cat', render: (_, r) => <Tag color={tone[String(r.tone)] ?? 'default'} variant="filled" className="bl-code">{[r.category, r.status_code].filter(Boolean).join(':') || '—'}</Tag> },
          { title: 'What the payer said', key: 'sum', render: (_, r) => <span className="bl-wrap">{String(r.summary ?? '')}</span> },
          { title: 'Payer claim', key: 'pcn', render: (_, r) => (r.payer_claim_number ? <span className="bl-code">{String(r.payer_claim_number)}</span> : '—') },
          { title: '', key: 'files', render: (_, r) => <Button size="small" onClick={() => setOpen(r)}>Files</Button> },
        ]}
      />
      <Modal open={Boolean(open)} title={open ? `Status check ${String(open.number ?? '')}` : ''} footer={null} onCancel={() => setOpen(null)} width={820} destroyOnHidden>
        {open && (
          <div className="bl-stack">
            <Typography.Text strong>276 sent</Typography.Text>
            <pre className="bl-pre">{String(open.request_x12 ?? '')}</pre>
            <Typography.Text strong>277 received</Typography.Text>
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
      {!remits.length && !ledger.length && <Typography.Text type="secondary">Nothing posted yet. Payments, adjustments and denials appear here when the payer’s remittance is posted.</Typography.Text>}
      {remits.length > 0 && (
        <Table
          className="bl-table" size="small" rowKey="id" pagination={false} dataSource={remits} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Remittance', key: 'r', render: (_, r) => <Link to={paths.remittance(r.remittance_id)}>{label(r, 'remittance_id', 'Open')}</Link> },
            { title: 'Service', key: 's', render: (_, r) => <span className="bl-nowrap">{formatDate(r.service_date)} · <span className="bl-code">{[r.service_code, r.modifiers].filter(Boolean).join(' ')}</span></span> },
            { title: 'Billed', key: 'b', align: 'right', render: (_, r) => <Money value={r.billed} /> },
            { title: 'Allowed', key: 'a', align: 'right', render: (_, r) => <Money value={r.allowed} /> },
            { title: 'Paid', key: 'p', align: 'right', render: (_, r) => <Money value={r.paid} strong /> },
            { title: 'Adjustments', key: 'adj', render: (_, r) => <div className="bl-stack-tight">{(r.adjustments ?? []).map((a, i) => <AdjustmentLine key={i} adjustment={a} />)}{(r.remarks ?? []).map((m) => <span key={m.code} className="bl-hint"><Tag className="bl-code">{m.code}</Tag>{m.meaning}</span>)}</div> },
            { title: 'Posted', key: 'posted', render: (_, r) => (r.reversed ? <Tag variant="filled">Reversed</Tag> : r.posted ? <Tag color="green" variant="filled">Posted {formatDate(r.posted_at)}</Tag> : <Tag color="gold" variant="filled">Not posted yet</Tag>) },
          ]}
        />
      )}
      {ledger.length > 0 && (
        <>
          <Typography.Text strong>Ledger</Typography.Text>
          <Table
            className="bl-table" size="small" rowKey="id" pagination={false} dataSource={withRunning} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Entry', dataIndex: 'number' },
              { title: 'Date', key: 'd', render: (_, t) => formatDate(t.posted_on) },
              { title: 'Type', key: 't', render: (_, t) => <PickTag list="billing_tx_type" value={t.type} /> },
              { title: 'Status', key: 'st', render: (_, t) => <PickTag list="billing_tx_status" value={t.status} /> },
              { title: 'Reason', key: 'r', render: (_, t) => [t.group_code && t.reason_code ? `${t.group_code}-${t.reason_code}` : null, t.reason_text, t.write_off_reason].filter(Boolean).join(' · ') || '—' },
              { title: 'Reference', key: 'ref', render: (_, t) => t.reference ?? '—' },
              { title: 'Amount', key: 'a', align: 'right', render: (_, t) => <Money value={t.amount} strong /> },
              { title: 'Still owed', key: 'run', align: 'right', render: (_, t) => (t.running === null ? '—' : <Money value={t.running} />) },
            ]}
          />
        </>
      )}
    </div>
  );
}

function FollowUpTab({ items }: { items: WorkItem[] }) {
  if (!items.length) return <Typography.Text type="secondary">No follow-up on this claim. Rejections, denials, underpayments and claims with no answer open a follow-up item by themselves.</Typography.Text>;
  return (
    <Table
      className="bl-table" size="small" rowKey="id" pagination={false} dataSource={items} scroll={{ x: 'max-content' }}
      columns={[
        { title: 'Item', key: 'n', render: (_, w) => <Link to={paths.followUpItem(w.id)}>{w.number}</Link> },
        { title: 'Type', key: 't', render: (_, w) => <PickTag list="work_item_type" value={w.type} /> },
        { title: 'Status', key: 's', render: (_, w) => <PickTag list="work_item_status" value={w.status} /> },
        { title: 'Payer’s reason', key: 'r', render: (_, w) => <span>{w.payer_reason_codes ? <Tag className="bl-code">{w.payer_reason_codes}</Tag> : null}{w.payer_reason_text}</span> },
        { title: 'At stake', key: 'a', align: 'right', render: (_, w) => <Money value={w.amount} /> },
        { title: 'Deadline', key: 'd', render: (_, w) => <DeadlineTag date={w.deadline} /> },
        { title: 'Owner', key: 'o', render: (_, w) => label(w, 'assignee_id', 'Nobody yet') },
      ]}
    />
  );
}

function RelatedTab({ claim, related }: { claim: Claim; related: ClaimDetail['related'] }) {
  const others = related.filter((r) => r.id !== claim.id);
  if (!others.length) return <Typography.Text type="secondary">No replacements, voids or claims to other payers are linked to this claim.</Typography.Text>;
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
        <Descriptions.Item label="Sent">{claim.submitted_at ? `${label(claim, 'submitted_by')} · ${formatDateTime(claim.submitted_at)}` : '—'}</Descriptions.Item>
        <Descriptions.Item label="Batch">{claim.batch_id ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="Processed by payer">{claim.adjudicated_at ? formatDateTime(claim.adjudicated_at) : '—'}</Descriptions.Item>
        <Descriptions.Item label="File by"><DeadlineTag date={claim.filing_deadline} /></Descriptions.Item>
        <Descriptions.Item label="Notes" span={3}>{claim.notes ?? '—'}</Descriptions.Item>
      </Descriptions>
      <Typography.Title level={5}>Timeline</Typography.Title>
      <ActivityTimeline object="claim" id={claim.id} canAdd={can('claim.edit')} />
    </div>
  );
}

// ----- Dialogs -----
function RecordSubmissionModal({ open, claim, route, onClose }: { open: boolean; claim: Claim; route: string; onClose: () => void }) {
  const [form] = Form.useForm<{ route: 'portal' | 'paper' | 'invoice'; sentAt?: string | null; payerClaimNumber?: string; confirmation?: string }>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { form.setFieldsValue({ route: claim.form === 'invoice' ? 'invoice' : route === 'paper' ? 'paper' : route === 'invoice' ? 'invoice' : 'portal', sentAt: new Date().toISOString() }); setError(null); } }, [open, route, claim.form, form]);
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true); setError(null);
    try {
      await billingPost(`/claims/${claim.id}/record-submission`, { route: v.route, sentAt: v.sentAt ? new Date(v.sentAt).toISOString() : null, payerClaimNumber: v.payerClaimNumber?.trim() || null, confirmation: v.confirmation?.trim() || null });
      message.success('Recorded as sent.'); refresh(); onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title={`Record that claim ${claim.number} was sent`} okText="Record it" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden>
      <Typography.Paragraph type="secondary">For claims entered on the payer’s website, mailed on paper, or sent as an invoice. The exact data that went is stored with this record, so the claim is never sent twice.</Typography.Paragraph>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="route" label="How it was sent" rules={[{ required: true }]}><Select options={[{ value: 'portal', label: 'Entered on the payer’s website' }, { value: 'paper', label: 'Mailed on a paper CMS-1500' }, { value: 'invoice', label: 'Sent as an invoice' }]} /></Form.Item>
        <Form.Item name="sentAt" label="When"><DateInput showTime /></Form.Item>
        <Form.Item name="payerClaimNumber" label="Payer’s claim number" help="If the website gave one. It is how the payment is matched later."><Input maxLength={50} className="bl-mono" /></Form.Item>
        <Form.Item name="confirmation" label="Confirmation or tracking number"><Input maxLength={120} /></Form.Item>
      </Form>
    </Modal>
  );
}

function EditClaimModal({ open, claim, onClose }: { open: boolean; claim: Claim; onClose: () => void }) {
  const [form] = Form.useForm<{ delay_reason?: string | null; notes?: string | null }>();
  const save = useSaveRecord('claim');
  const refresh = useBillingRefresh();
  const { message } = App.useApp();
  useEffect(() => { if (open) form.setFieldsValue({ delay_reason: claim.delay_reason, notes: claim.notes }); }, [open, claim, form]);
  const submit = async () => {
    const v = await form.validateFields();
    try { await save.mutateAsync({ id: claim.id, values: { delay_reason: v.delay_reason || null, notes: v.notes || null } }); message.success('Saved.'); refresh(); onClose(); }
    catch (e) { message.error(errorText(e)); }
  };
  return (
    <Modal open={open} title={`Claim details for ${claim.number}`} okText="Save" onOk={() => void submit()} okButtonProps={{ loading: save.isPending }} onCancel={onClose} destroyOnHidden>
      <Typography.Paragraph type="secondary">Codes, units, diagnoses and the authorization come from the charges: correct them on the Lines tab. Here you add what belongs to the claim itself.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="delay_reason" label="Delay reason code" help="The standard code that explains a late claim, when the payer accepts one (for example 1, 3, 7, 8, 9, 10, 11, 15).">
          <Select allowClear options={[['1', 'Proof of eligibility unknown or unavailable'], ['3', 'Authorization delays'], ['4', 'Delay in certifying provider'], ['7', 'Third-party processing delay'], ['8', 'Delay in eligibility determination'], ['9', 'Original claim rejected or denied for a reason unrelated to the billing limitation rules'], ['10', 'Administration delay in the prior approval process'], ['11', 'Other'], ['15', 'Natural disaster']].map(([v, l]) => ({ value: v, label: `${v}: ${l}` }))} />
        </Form.Item>
        <Form.Item name="notes" label="Notes (kept with the claim; on paper they print in box 19)"><Input.TextArea rows={3} maxLength={2000} showCount /></Form.Item>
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
      message.success('Status check logged on the claim’s timeline.'); refresh(); form.resetFields(); onClose();
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title={`Log a status check for ${claim.number}`} okText="Log it" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ source: 'website' }}>
        <Form.Item name="source" label="Where you checked" rules={[{ required: true }]}><Select options={[{ value: 'website', label: 'Payer website' }, { value: 'phone', label: 'Phone call to the payer' }, { value: 'clearinghouse', label: 'Clearinghouse' }]} /></Form.Item>
        <Form.Item name="status" label="What the payer said" rules={[{ required: true, message: 'Say what you learned.' }]}><Select options={['Received, in process', 'Pending more information', 'Paid', 'Denied', 'Not on file', 'Other'].map((s) => ({ value: s, label: s }))} /></Form.Item>
        <Form.Item name="detail" label="Details (reference number, who you spoke to, next date)"><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}

