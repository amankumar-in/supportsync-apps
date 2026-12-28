// One follow-up item on its own page: what the payer said and where that is put right, the next step, every way forward with its last day,
// what was sent and decided, the notes, and the facts beside it. Follows the denial detail of the leading claim products.
import { App, Button, Skeleton, type MenuProps } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { useSize } from '../../ui/size';
import { Columns, Facts, Head, MoreActions, Notice, Page, Section, Side, Status, type Situation, Sums } from '../../ui/Page';
import { TextDraft } from '../ai/Drafts';
import { RecordFiles } from '../documents/files/RecordFiles';
import { placeOf } from './claimShared';
import { billingPost, useBillingRefresh, useClaim, useReference } from './data';
import { isOpen, logAction, parseLog, parseReasonCodes, patchItem, type CodeRef } from './followUpData';
import { AcknowledgedDialog, AmendmentDialog, CloseDialog, DECISION, DecisionDialog, KIND, NoteDialog, SentDialog, useFollowUpWork, type FollowUpWork, type Step, type Way } from './FollowUpWork';
import { PlaybookPanel } from './PlaybookPage';
import { Service } from './Service';
import { AdjustmentLine, AgeTag, DeadlineTag, DueSoon, errorText, label, LoadError, Money, NoAccess, paths, ClaimStatus, PickTag, ReasonModal, usePickLabel, type ReasonRequest } from './shared';
import type { Claim, ClaimDetail, WorkItem } from './types';
import { WriteOffModal, type WriteOffTarget } from './WriteOff';

const BACK = { to: paths.followUp, label: 'Denials and follow-up' };
export function FollowUpItemPage() {
  const { id } = useParams(); const { can } = useMeta(); const query = useRecord('work_item', can('work_item.view') ? id : undefined); const item = query.data as WorkItem | undefined;
  if (!can('work_item.view')) return <Page><NoAccess what="see denials and follow-up" /></Page>;
  if (query.error && !item) return <Page><Head title="Follow-up" back={BACK} /><LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this item" /></Page>;
  if (!item) return <Page><Head title="Follow-up" back={BACK} /><Skeleton active paragraph={{ rows: 12 }} /></Page>;
  return <Item key={item.id} item={item} />;
}

/** The way a claim is corrected from where it stands. A claim the payer has on file is never sent again as a new claim. */
function correctionOf(claim: Claim | undefined, related: ClaimDetail['related']): { kind: 'open'; label: string; to: string; id: string } | { kind: 'return' | 'replace'; label: string } | null {
  if (!claim || claim.status === 'voided' || claim.frequency === '8') return null;
  if (claim.status === 'draft') return { kind: 'open', label: 'Go to draft claim', to: paths.claim(claim.id), id: claim.id };
  if (claim.status === 'approved') return { kind: 'open', label: 'Go to claim', to: paths.claim(claim.id), id: claim.id };
  if (claim.status === 'rejected') return { kind: 'return', label: 'Correct claim' };
  if (claim.status === 'superseded') { const next = related.find((c) => ['replacement', 'new_claim'].includes(c.relation) && c.status !== 'voided'); return next ? { kind: 'open', label: `Go to ${next.number}`, to: paths.claim(next.id), id: next.id } : null; }
  return claim.primary_claim_id ? null : { kind: 'replace', label: 'Correct claim' };
}

function CodeMeaning({ code }: { code: CodeRef }) {
  const lookup = useReference(code.list, code.code); const found = lookup.data?.codes.find((c) => c.code.toUpperCase() === code.code.toUpperCase());
  return <p><b className="bl-code">{code.shown}</b> {lookup.isLoading ? '' : found?.description ?? 'Not in the national list'}</p>;
}

type Ask = 'sent' | 'close' | 'amend' | 'note' | 'playbook' | null;
function Item({ item }: { item: WorkItem }) {
  const { can, meta, picklist } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const refresh = useBillingRefresh(); const pick = usePickLabel();
  const claimQuery = useClaim(can('claim.view') ? item.claim_id : null); const detail = claimQuery.data; const claim = detail?.claim; const workQuery = useFollowUpWork(item.id); const work = workQuery.data;
  const [ask, setAsk] = useState<Ask>(null); const [reason, setReason] = useState<ReasonRequest | null>(null); const [writeOff, setWriteOff] = useState<WriteOffTarget | null>(null); const [ack, setAck] = useState<Step | null>(null); const [deciding, setDeciding] = useState<Step | null>(null);
  const canEdit = can('work_item.edit'); const open = isOpen(item); const rejection = item.type === 'rejection'; const remit = detail?.remittanceLines.find((l) => l.id === item.remittance_line_id); const charge = detail?.lines.find((l) => l.id === item.service_line_id);
  const save = async (values: Record<string, unknown>) => { try { await patchItem(item.id, values); refresh(); } catch (e) { message.error(errorText(e)); } };

  // ----- Correcting the claim, at the field the payer named -----
  const fault = work?.faulty ?? null; const spot = rejection ? detail?.rejection.find((r) => r.fix)?.fix ?? null : fault; const words = fault?.label ?? null; const onClaim = !spot || spot.object === 'service_line' || spot.object === 'claim';
  const at = (id: string) => `${paths.claim(id)}${spot && onClaim ? `?correct=${spot.object === 'claim' ? 'claim' : spot.id}.${spot.field}` : ''}`;
  const correction = item.type === 'overpayment' ? null : correctionOf(claim, detail?.related ?? []);
  const correct = () => {
    if (!claim || !correction || correction.kind === 'open') return; const back = correction.kind === 'return';
    setReason({
      title: 'Correct claim', okText: back ? 'Return to draft' : 'Create replacement', label: 'What is corrected',
      about: back ? `${claim.number} goes back to draft with its number and history. It is checked and approved again before it is sent.` : `A new draft replaces ${claim.number}${claim.payer_claim_number ? ` (payer number ${claim.payer_claim_number})` : ''}. ${claim.number} stays as it was sent.`,
      onSubmit: async (why) => {
        const next = back ? (await billingPost(`/claims/${claim.id}/return-to-draft`, { reason: why }), claim) : (await billingPost<{ claim: Claim }>(`/claims/${claim.id}/replace`, { reason: why })).claim;
        if (canEdit && back) await logAction(item, meta.user.name, 'corrected_claim', `${claim.number} back in draft: ${why}`);
        refresh(); navigate(at(next.id));
      },
    });
  };

  const waiting = work?.open ?? null; const owed = work?.balance ?? Number(item.amount ?? 0); const settled = Boolean(work && (item.type === 'underpayment' && work.expected > 0 ? work.paid + work.writtenOff >= work.expected - 0.005 : work.balance <= 0.005) && ['denial', 'underpayment', 'no_response', 'dispute', 'appeal'].includes(item.type)); const letter = !rejection && item.type !== 'overpayment' && item.type !== 'no_response';
  const letterButton = <Button onClick={() => navigate(paths.letter(item.id))}>Appeal letter and packet</Button>; const canCorrect = can('billing.correct');
  const main = !open || !work ? null
    : waiting ? (canEdit ? <Button type="primary" onClick={() => setDeciding(waiting)}>Record decision</Button> : null)
      : settled && canEdit ? <Button type="primary" onClick={() => setAsk('close')}>Close item</Button>
        : item.type === 'underpayment' ? <Button type="primary" onClick={() => navigate(paths.letter(item.id))}>Appeal letter and packet</Button>
          : correction?.kind === 'open' ? <Button type="primary" onClick={() => navigate(at(correction.id))}>{correction.label}</Button> : correction && canCorrect ? <Button type="primary" onClick={correct}>{correction.label}</Button> : null;
  const beside = open && letter && item.type !== 'underpayment' && !waiting ? letterButton : null;
  const target = (): WriteOffTarget => (item.service_line_id ? { serviceLineId: item.service_line_id, label: 'the charge', balance: charge?.balance ?? item.amount } : { claimId: item.claim_id, label: 'the claim', balance: claim?.balance ?? item.amount });
  const codes = parseReasonCodes(item.payer_reason_codes); const entry = work?.playbook[0];
  const items = ([
    open && canEdit && letter && !waiting && { key: 'sent', label: 'Record appeal or dispute', onClick: () => setAsk('sent') },
    open && letter && waiting && { key: 'letter', label: 'Appeal letter and packet', onClick: () => navigate(paths.letter(item.id)) },
    open && item.type === 'underpayment' && correction && correction.kind !== 'open' && canCorrect && { key: 'correct', label: 'Correct claim', onClick: correct },
    open && canEdit && work?.noteId && { key: 'amend', label: 'Ask for a note amendment', onClick: () => setAsk('amend') },
    open && can('billing.request_write_off') && item.type !== 'overpayment' && owed > 0.005 && { key: 'writeoff', label: 'Request write-off', onClick: () => setWriteOff(target()) },
    codes.length > 0 && can(entry ? 'denial_playbook.edit' : 'denial_playbook.create') && { key: 'playbook', label: entry ? 'Change playbook entry' : 'Add to playbook', onClick: () => setAsk('playbook') },
    { key: 'record', label: 'Full record', onClick: () => navigate(paths.record('work_item', item.id)) },
    open && canEdit && !settled && work && { key: 'close', label: 'Close item', onClick: () => setAsk('close') },
    !open && canEdit && { key: 'reopen', label: 'Reopen', onClick: () => setReason({ title: 'Reopen item', okText: 'Reopen', onSubmit: async (why) => { await billingPost(`/follow-up/${item.id}/reopen`, { reason: why }); refresh(); message.success('Item reopened'); } }) },
  ] as Array<NonNullable<MenuProps['items']>[number] | false>).filter(Boolean) as NonNullable<MenuProps['items']>;

  // ----- What is in the way, once -----
  const small = 'ant-btn ant-btn-default ant-btn-sm'; const late = work?.ways.length ? work.ways.filter((w) => w.state === 'past') : []; const allLate = Boolean(work && late.length && late.length === work.ways.filter((w) => w.deadline).length);
  const ackLate = waiting && !waiting.acknowledged_on && waiting.ack_due && waiting.ack_due < agencyToday(); const decisionLate = waiting && waiting.decision_due && waiting.decision_due < agencyToday();
  const fixRecord = spot && !onClaim ? <Link className={small} to={placeOf(spot.object, spot.id, spot.field)}>{words ?? 'Go to the field'}</Link> : null;
  const situations: Array<Situation | false | null | undefined> = open ? [
    { tone: rejection || item.type === 'denial' ? 'bad' : 'warn', title: item.payer_reason_text || `${pick('work_item_type', item.type)} without a reason from the payer`, why: item.suggestion ? `${item.suggestion}${work?.playbook.length ? ' Source: agency playbook.' : ''}` : undefined, action: fixRecord, details: codes.length ? <>{codes.map((c) => <CodeMeaning key={`${c.list}-${c.code}`} code={c} />)}</> : item.payer_reason_codes || undefined },
    settled && { tone: 'info', title: 'Nothing is owed on this anymore', why: 'Close the item with its outcome.' },
    !waiting && !settled && allLate && { tone: 'bad', title: 'Every last day on the contract has passed', why: 'Ask the payer for an exception, or request a write-off.' },
    decisionLate ? { tone: 'bad' as const, title: `The payer’s decision was due ${formatDate(waiting!.decision_due)}`, why: 'Ask the payer and add a note with its answer.' } : ackLate ? { tone: 'warn' as const, title: `The payer’s acknowledgment was due ${formatDate(waiting!.ack_due)}`, why: 'Ask the payer whether it received what was sent.', action: canEdit && <Button data-saves size="small" onClick={() => setAck(waiting!)}>Record acknowledgment</Button> } : null,
    !waiting && !rejection && work?.contract && !work.contract.confirmed && work.ways.some((w) => w.deadline) && { tone: 'warn', title: 'The last days are not confirmed against the signed contract', action: can('payer_contract.view') && <Link className={small} to={placeOf('payer_contract', work.contract.id)}>Contract</Link> },
  ] : [];

  const phone = useSize() === 'phone';
  // A figure that says the same as the one beside it stands once: the rate goes to the facts of the claim, the balance falls away.
  const same = (a: unknown, b: unknown) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.005; const sameRate = Boolean(remit && work && same(work.expected, remit.billed));
  const log = parseLog(item.action_taken); const inPlace = canEdit && open; const words1 = pick('work_item_type', item.type) || 'Follow-up';
  const statuses = (picklist('work_item_status')?.options ?? []).filter((o) => !['resolved', 'written_off', 'appealed'].includes(o.value) || o.value === item.status).map((o) => o.value);
  const facts: Array<[ReactNode, ReactNode] | null | false | undefined> = [
    ['Assigned to', inPlace ? <UserInput value={item.assignee_id ?? undefined} onChange={(v) => void save({ assignee_id: v ?? null })} placeholder="Unassigned" /> : label(item, 'assignee_id', 'Unassigned')],
    open && !waiting && ['Status', inPlace ? <PicklistInput picklist="work_item_status" among={statuses} value={item.status} onChange={(v) => v && void save({ status: v })} /> : <PickTag list="work_item_status" value={item.status} />],
    ['Priority', inPlace ? <PicklistInput picklist="priority" value={item.priority ?? undefined} onChange={(v) => void save({ priority: v ?? 'normal' })} /> : pick('priority', item.priority) || 'None'],
    ['Next follow-up', inPlace ? <span className="ss-contents" data-saves-itself><DateInput aria-label="Next follow-up" value={item.follow_up_on ?? undefined} onChange={(v) => void save({ follow_up_on: v ?? null })} /></span> : formatDate(item.follow_up_on) || 'None'],
    ['Follow-up reason', inPlace ? <PicklistInput picklist="follow_up_reason" value={(item.follow_up_reason as string | null) ?? undefined} onChange={(v) => void save({ follow_up_reason: v ?? null })} /> : pick('follow_up_reason', item.follow_up_reason as string | null) || 'None'],
    ['Deadline', inPlace ? <span className="ss-contents" data-saves-itself><DateInput aria-label="Deadline" value={item.deadline ?? undefined} onChange={(v) => void save({ deadline: v ?? null })} /></span> : formatDate(item.deadline) || 'None'],
    ['Root cause', item.close_cause ? pick('denial_close_cause', item.close_cause) : inPlace ? <PicklistInput picklist="denial_root_cause" value={item.root_cause ?? undefined} onChange={(v) => void save({ root_cause: v ?? null })} /> : pick('denial_root_cause', item.root_cause) || 'None'],
    ['eligibility', 'coordination_of_benefits'].includes(item.root_cause ?? '') && !!item.member_id && can('eligibility_check.view') && ['Eligibility', <Link key="el" to={`${paths.record('member', item.member_id)}?tab=eligibility`}>History for this member</Link>],
  ];
  return (
    <Page cards parts>
      <Head tab="Follow-up item" back={phone ? { ...BACK, label: 'Follow-up' } : BACK} title={label(item, 'member_id', words1)} status={<><PickTag list="work_item_status" value={item.status} />{open && !waiting && <DueSoon date={item.deadline} />}</>}
        about={<span>{words1} {item.number}, {label(item, 'payer_id', 'no payer')}, {can('claim.view') ? <Link to={paths.claim(item.claim_id)}>{label(item, 'claim_id', 'claim')}</Link> : label(item, 'claim_id', 'claim')}</span>}
        actions={<><MoreActions items={items}>{beside}</MoreActions>{main}</>} />
      <Notice of={situations} />
      {!open && <p className="bl-closed">Closed{item.resolved_at ? ` ${formatDate(item.resolved_at)}` : ''}{item.outcome ? `: ${item.outcome.replace(' · ', ', ')}` : ''}{item.recovered ? <>, <Money value={item.recovered} /> recovered</> : null}</p>}
      <Sums of={[
          ['Disputed amount', <Money key="a" value={item.amount} />, 'main'], remit && ['Billed', <Money key="b" value={remit.billed} />], remit && remit.allowed != null && ['Allowed', <Money key="l" value={remit.allowed} />], work && ['Paid', <Money key="p" value={work.paid} />], !sameRate && work && work.expected > 0 && ['Contract rate', <Money key="e" value={work.expected} />],
          work && work.writtenOff > 0 && ['Written off', <Money key="w" value={work.writtenOff} />], work && !same(work.balance, item.amount) && ['Balance', <Money key="o" value={work.balance} />], (item.overturned ?? 0) > 0 && ['Overturned', <Money key="t" value={item.overturned} />],
      ]} />
      <Columns side={<>
        <Side title="Work"><Facts items={facts} /></Side>
        <Side title="Claim"><Facts items={[
          item.member_id && ['Member', <Link key="m" to={paths.record('member', item.member_id)}>{label(item, 'member_id', 'Member')}</Link>],
          claim && ['Status', <ClaimStatus key="s" claim={claim} />], claim?.payer_claim_number && ['Payer claim number', <span key="n" className="bl-code">{claim.payer_claim_number}</span>], charge && ['Service', <Link key="c" to={placeOf('service_line', charge.id)}><Service row={charge} short inline /></Link>], charge && ['Service date', formatDate(charge.service_date)],
          sameRate && work && work.expected > 0 && ['Contract rate', <Money key="e" value={work.expected} />], remit && ['Remittance', <Link key="r" to={paths.remittance(remit.remittance_id)}>{label(remit, 'remittance_id', 'Remittance')}</Link>], ['Received', <span key="d" className="bl-row">{formatDate(item.received_on) || 'Not recorded'}{open && <AgeTag since={item.received_on} />}</span>],
        ]} />{claimQuery.error ? <LoadError error={claimQuery.error} onRetry={() => void claimQuery.refetch()} title="Could not load the claim" /> : null}</Side>
      </>}>
        {workQuery.error ? <LoadError error={workQuery.error} onRetry={() => void workQuery.refetch()} title="Couldn’t load the next actions" /> : !work ? <Skeleton active paragraph={{ rows: 4 }} /> : <>
          {open && !waiting && !rejection && !settled && work.ways.length > 0 && <Ways work={work} shown={item.deadline} fault={fault && onClaim ? fault.label : null} canSetup={can('payer_contract.view')} />}
          {work.steps.length > 0 && <Sent steps={work.steps} canEdit={canEdit && open} onAck={setAck} />}
        </>}
        {(remit?.adjustments ?? []).length > 0 && <Section title="Remittance details">{remit!.adjustments!.map((a, i) => <AdjustmentLine key={i} adjustment={a} />)}</Section>}
        {canEdit && open && <TextDraft kind="denial" record={{ type: 'work_item', id: item.id }} useLabel="Start the letter" onUse={(text) => navigate(paths.letter(item.id), { state: { body: text } })} />}
        <Section title="Notes and steps" count={log.length || undefined} extra={canEdit ? <Button size="small" onClick={() => setAsk('note')}>Add note</Button> : undefined}>
          {log.length ? <ol className="bl-history l-list">{log.map((e, i) => <li key={i}><time>{e.when}</time><div><b>{e.what}</b>{e.who && <span className="ss-quiet"> {e.who}</span>}{e.text && <p>{e.text}</p>}</div></li>)}</ol> : <p className="ss-quiet">None</p>}
        </Section>
        <Section title="Documents"><RecordFiles object="work_item" id={item.id} label={item.number} emptyText="No documents" /></Section>
      </Columns>
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <WriteOffModal target={writeOff} onClose={() => setWriteOff(null)} />
      {ask === 'sent' && <SentDialog item={item} work={work} onClose={() => setAsk(null)} />}
      {ask === 'close' && work && <CloseDialog item={item} work={work} onClose={() => setAsk(null)} />}
      {ask === 'amend' && <AmendmentDialog item={item} onClose={() => setAsk(null)} />}
      {ask === 'note' && <NoteDialog onRun={async (action, text) => { await logAction(item, meta.user.name, action, text); refresh(); message.success('Note added'); }} onClose={() => setAsk(null)} />}
      {ask === 'playbook' && <PlaybookPanel id={entry?.id ?? null} start={{ reason_code: codes.find((c) => c.list === 'carc')?.code ?? codes[0]?.code ?? '', payer_id: item.payer_id, category: item.root_cause }} onClose={() => setAsk(null)} />}
      {ack && <AcknowledgedDialog step={ack} onClose={() => setAck(null)} />}
      {deciding && <DecisionDialog step={deciding} item={item} onClose={() => setDeciding(null)} />}
    </Page>
  );
}

/** Each way forward with the last day the contract gives it. */
function Ways({ work, shown, fault, canSetup }: { work: FollowUpWork; /** The deadline whose days left stand beside the name. */ shown?: string | null; fault: string | null; canSetup: boolean }) {
  const missing = work.ways.some((w) => w.state === 'no_rule');
  return (
    <Section title="Resolution options">
      <DataTable<Way> scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="key" pagination={false} dataSource={work.ways} cards={['Deadline', 'Deadline rule']} columns={[
        { title: 'Option', key: 'w', render: (_, w) => <><b>{w.label}</b>{w.key === 'correct' && fault && <span className="bl-under">Check: {fault}</span>}</> },
        { title: 'Deadline', key: 'd', render: (_, w) => (w.state === 'no_rule' ? <Status tone="none">No rule on file</Status> : w.deadline && w.deadline === shown && w.state !== 'past' ? formatDate(w.deadline) : <DeadlineTag date={w.deadline} warnDays={14} />) },
        { title: 'Deadline rule', key: 'b', render: (_, w) => <span className="bl-needs">{w.state === 'no_rule' && work.contract ? null : w.basis}</span> },
      ]} />
      {missing && <p className="ss-quiet">{work.contract && canSetup ? <>Add missing deadline rules to the <Link to={placeOf('payer_contract', work.contract.id)}>contract</Link>.</> : 'An administrator adds missing deadline rules to the contract.'}</p>}
    </Section>
  );
}

function Sent({ steps, canEdit, onAck }: { steps: Step[]; canEdit: boolean; onAck: (s: Step) => void }) {
  const today = agencyToday(); const by = (date: string | null, done: boolean) => (date ? <>Due {formatDate(date)}{!done && date < today && <> <Status tone="bad">Late</Status></>}</> : <>Waiting<span className="bl-under">No deadline in contract</span></>);
  return (
    <Section title="Appeals and disputes" count={steps.length}>
      <DataTable<Step> scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="id" pagination={false} dataSource={steps} cards={['Sent', 'Decision']} columns={[
        { title: 'What', key: 'k', render: (_, s) => <><b>{KIND[s.kind]}, level {s.level}</b>{s.note && <span className="bl-under">{s.note}</span>}</> },
        { title: 'Sent', key: 's', render: (_, s) => <>{formatDate(s.sent_on)}{s.method ? `, ${s.method.toLowerCase()}` : ''}{s.sent_late && <> <Status tone="bad">Past deadline</Status></>}<span className="bl-under">{[s.created_by_name, s.reference && `Reference ${s.reference}`].filter(Boolean).join(', ')}</span></> },
        { title: 'Acknowledged', key: 'a', render: (_, s) => (s.acknowledged_on ? formatDate(s.acknowledged_on) : s.decision ? 'No' : by(s.ack_due, false)) },
        { title: 'Decision', key: 'd', render: (_, s) => (s.decision ? <><Status tone={s.decision === 'upheld' ? 'bad' : s.decision === 'withdrawn' ? 'none' : 'good'}>{DECISION[s.decision]}</Status><span className="bl-under">{formatDate(s.decision_on)}{s.amount_overturned ? <>, <Money value={s.amount_overturned} /></> : null}{s.decision_note ? `, ${s.decision_note}` : ''}</span></> : by(s.decision_due, false)) },
        ...(canEdit && steps.some((s) => !s.decision && !s.acknowledged_on) ? [{ title: '', key: 'm', render: (_: unknown, s: Step) => (!s.decision && !s.acknowledged_on ? <MoreActions label="Actions for this submission" items={[{ key: 'a', label: 'Record acknowledgment', onClick: () => onAck(s) }]} /> : null) }] : []),
      ]} />
    </Section>
  );
}
