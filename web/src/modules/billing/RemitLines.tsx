// The lines of one remittance: what the payer decided, in plain words, what posting would write, and the steps on a line. Follows the posting screens
// of the leading remittance automation products: the proposal stands in the row, and only what needs a person stops.
import { App, Button, Form, Input, InputNumber, Select, Tooltip, type FormInstance } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, MoreActions, Nothing, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { billingPost, useAll, useBillingRefresh, useClaim } from './data';
import { HoldMoney, MoveTakeback } from './PayerCredits';
import { Adjustments, newKey, type AdjustmentDraft } from './RemitManual';
import { CheckMatch, DecisionTag, DIFFERENCES, isHeld, isOpenDifference, isWaiting, sum, whyOpen } from './remitShared';
import { Service, useServiceName } from './Service';
import { codeText, count, errorText, FormDialog, groupWords, label, money, Money, paths, ReasonModal, required, usePhone, usePickLabel, type ReasonRequest } from './shared';
import type { Charge, DifferenceKind, Proposal, RemitLine, Remittance } from './types';

export const waitingCount = (lines: RemitLine[]) => lines.filter(isWaiting).length;

/** The payer's reasons: the amount and what it means in the row, the code beside it, its official wording on hover. */
function Reasons({ line }: { line: RemitLine }) {
  const denied = Boolean(line.is_denial) || (Number(line.paid ?? 0) === 0 && Number(line.billed ?? 0) > 0 && !line.is_reversal);
  const adjustments = line.adjustments ?? []; const remarks = line.remarks ?? []; if (!adjustments.length && !remarks.length) return <span className="bl-under">No adjustments</span>;
  return (
    <ul className="bl-rem-reasons">
      {adjustments.map((a, i) => <li key={`${a.group}-${a.reason}-${i}`}><Tooltip title={a.meaning ?? undefined} trigger={['hover', 'focus', 'click']}><span className="bl-code" tabIndex={0}>{a.group}-{a.reason}</span></Tooltip> {money(a.amount)} <span className="bl-under">{denied && a.group !== 'PR' && !['45', '253'].includes(a.reason) ? a.meaning ?? 'Denied' : groupWords(a.group, a.reason)}</span></li>)}
      {remarks.map((r) => <li key={r.code}><span className="bl-code">{r.code}</span> <span className="bl-under">{r.meaning ?? 'Remark not on the list'}</span></li>)}
    </ul>
  );
}

const OPENS: Record<string, string> = { denial: 'Opens a denial to work', underpayment: 'Opens an underpayment to work', overpayment: 'Opens an overpayment' };
/** What was posted, or what posting would write. */
function Outcome({ line, plan }: { line: RemitLine; plan?: Proposal }) {
  const pick = usePickLabel(); const kind = DIFFERENCES.find((d) => d.value === line.difference_kind);
  const note = <>{!line.posted && /^Posting reversed/.test(line.match_note ?? '') && <span className="bl-under">{line.match_note}</span>}{Math.abs(Number(line.difference ?? 0)) > 0.004 && kind && !(plan?.held) && <span className="bl-under">{money(Math.abs(Number(line.difference)))} {kind.label.toLowerCase()}</span>}{line.comment && <span className="bl-under">{line.comment}</span>}</>;
  if (line.reversed) return <>{isHeld(line) ? line.match_note : 'Posting reversed'}{note}</>;
  if (line.posted) return <><span className="ss-keep">Posted {formatDate(line.posted_at)}</span>{note}</>;
  if (plan?.held) return <><Status tone="warn">{plan.held === 'posting_error' ? 'Posting error' : 'Difference'}</Status><span className="bl-under">{money(Math.abs(Number(line.difference ?? 0)))} {Number(line.difference ?? 0) > 0 ? 'is not explained' : 'too much'}</span>{note}</>;
  return <><ul className="bl-rem-reasons">{(plan?.entries ?? []).map((e, i) => <li key={i}>{pick('billing_tx_type', e.type)} {money(e.amount)}{e.code && <> <span className="bl-code">{e.code}</span></>}</li>)}</ul>{plan && !plan.entries.length && 'No money to post'}{plan?.opens && <span className="bl-under">{OPENS[plan.opens] ?? 'Opens a follow-up item'}</span>}{note}</>;
}

type Show = 'all' | 'left' | 'posted' | 'problem';
export function RemitLines({ remittance, lines, proposals, canPost, onPost }: { remittance: Remittance; lines: RemitLine[]; proposals: Record<string, Proposal>; canPost: boolean; onPost: (ids: string[]) => void }) {
  const { message } = App.useApp(); const phone = usePhone(); const refresh = useBillingRefresh(); const [chosen, setChosen] = useState<string[]>([]); const [text, setText] = useState(''); const [show, setShow] = useState<Show>('all');
  const [holding, setHolding] = useState<RemitLine | null>(null); const [reason, setReason] = useState<ReasonRequest | null>(null); const [takeback, setTakeback] = useState<RemitLine | null>(null); const [editing, setEditing] = useState<RemitLine | null>(null); const [matching, setMatching] = useState<RemitLine | null>(null);
  // Our own charge numbers, for lines where the payer did not send the number back.
  const claimIds = useMemo(() => [...new Set(lines.map((l) => l.claim_id).filter((x): x is string => Boolean(x)))], [lines]); const charges = useAll<Charge>('service_line', { filters: [{ field: 'claim_id', op: 'in', value: claimIds }] }, claimIds.length > 0); const chargeOf = (l: RemitLine) => l.line_control ?? charges.data?.find((c) => c.id === l.service_line_id)?.number ?? 'charge';
  const nameOf = (l: RemitLine) => { const c = charges.data?.find((x) => x.id === l.service_line_id); return (c && label(c, 'member_id', '')) || l.patient_name || 'Member'; }; const serviceOf = useServiceName();
  /** Our own claim number: the payer's file can carry another one. */
  const claimOf = (l: RemitLine) => { const c = charges.data?.find((x) => x.id === l.service_line_id); return (c && c.claim_id === l.claim_id && label(c, 'claim_id', '')) || l.claim_number_on_file || 'Claim'; };
  const bad = (l: RemitLine) => Boolean(l.is_denial) || Boolean(proposals[l.id]?.held) || ['denied', 'underpaid'].includes(l.result ?? proposals[l.id]?.result ?? '');
  const rows = useMemo(() => [...lines].sort((a, b) => String(a.patient_name ?? '').localeCompare(String(b.patient_name ?? '')) || String(a.claim_number_on_file ?? '').localeCompare(String(b.claim_number_on_file ?? '')) || String(a.service_date ?? '').localeCompare(String(b.service_date ?? ''))), [lines]);
  const q = text.trim().toLowerCase(); const seen = rows.filter((l) => (show === 'all' || (show === 'left' ? isWaiting(l) : show === 'posted' ? Boolean(l.posted) : bad(l))) && (!q || [l.patient_name, l.claim_number_on_file, l.payer_claim_number, l.service_code].some((x) => x?.toLowerCase().includes(q))));
  const picked = chosen.filter((id) => lines.some((l) => l.id === id && isWaiting(l)));
  const undo = (l: RemitLine) => setReason({ title: `Reverse the posting of ${chargeOf(l)}`, okText: 'Reverse posting', danger: true, about: 'Reversing entries are posted and the charge balance is restored. The line stays on this remittance until you post, move, or hold it.', onSubmit: async (why) => { await billingPost(`/remittance-lines/${l.id}/reverse`, { reason: why }); message.success('Posting reversed'); refresh(); } });
  const steps = (l: RemitLine) => [
    ...(isWaiting(l) ? [{ key: 'post', label: 'Post line', disabled: Boolean(proposals[l.id]?.held), onClick: () => onPost([l.id]) }, { key: 'edit', label: remittance.source === '835' ? 'Difference reason or comment' : 'Correct line', onClick: () => setEditing(l) }, { key: 'match', label: 'Move to another charge', onClick: () => setMatching(l) }, ...(Number(l.paid) > 0 ? [{ key: 'hold', label: 'Hold money', onClick: () => setHolding(l) }] : [])] : []),
    ...(l.posted ? [{ key: 'note', label: l.comment ? 'Change comment' : 'Add comment', onClick: () => setEditing(l) }, ...(!l.reversed && Number(l.paid) < 0 ? [{ key: 'take', label: 'Move takeback', onClick: () => setTakeback(l) }] : []), ...(!l.reversed ? [{ key: 'undo', label: 'Reverse posting', danger: true, onClick: () => undo(l) }] : [])] : []),
  ];
  if (!lines.length) return <Nothing title="No lines with a charge" />;
  return (
    <>
      {lines.length > 10 && <div className="ss-list-toolbar bl-no-print"><Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder={phone ? 'Search lines' : 'Member, claim or code'} aria-label="Search lines" value={text} onChange={(e) => setText(e.target.value)} /><Select<Show> className="bl-filter" aria-label="Lines shown" value={show} onChange={setShow} options={[{ value: 'all', label: 'All lines' }, { value: 'left', label: 'To post' }, { value: 'problem', label: 'Denied, underpaid, or held' }, { value: 'posted', label: 'Posted' }]} /></div>}
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected lines"><b>{count(picked.length, 'line')}, {money(sum(lines.filter((l) => picked.includes(l.id)).map((l) => l.paid)))}</b><Button data-saves size="small" onClick={() => onPost(picked)}>Post</Button><span className="ss-toolbar-spacer" /><Button size="small" type="text" onClick={() => setChosen([])}>Clear</Button></div>}
      <DataTable<RemitLine> opens={{ to: (l) => (l.claim_id ? paths.claim(l.claim_id) : null) }} rowKey="id" dataSource={seen} scroll={{ x: 'max-content' }} cards={['Paid', 'Service', 'Payer status', 'Posting status']} pagination={{ pageSize: 100, hideOnSinglePage: true, showTotal: (t) => count(t, 'line') }} locale={{ emptyText: <Nothing title="Nothing found" /> }}
        rowSelection={canPost && !phone && lines.some(isWaiting) ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), preserveSelectedRowKeys: true, getCheckboxProps: (l) => ({ disabled: !isWaiting(l) || Boolean(proposals[l.id]?.held), 'aria-label': `Select ${chargeOf(l)}` }) as unknown as Record<string, unknown> } : undefined} columns={[
          { title: 'Member', key: 'm', render: (_, l) => <><b>{nameOf(l)}</b>{l.claim_id && <span className="bl-under ss-keep"><Link to={paths.claim(l.claim_id)}>{claimOf(l)}</Link></span>}</> },
          { title: 'Service', key: 's', render: (_, l) => <><span className="ss-keep">{formatDate(l.service_date)}</span><Tooltip title={serviceOf(l) ?? undefined}><span className="bl-under ss-keep">{codeText(l)}</span></Tooltip><CheckMatch line={l} /></> },
          { title: 'Payer status', key: 'd', render: (_, l) => <div className="bl-rem-did"><DecisionTag line={l} result={proposals[l.id]?.result} /><Reasons line={l} /></div> },
          { title: 'Posting status', key: 'o', render: (_, l) => <div className="bl-rem-did"><Outcome line={l} plan={proposals[l.id]} />{canPost && isOpenDifference(l) && <Button size="small" onClick={() => setEditing(l)}>Name difference</Button>}</div> },
          { title: 'Paid', key: 'p', align: 'right', render: (_, l) => <><Money value={l.paid} strong /><span className="bl-under">of {money(l.billed)}</span>{phone && Number(l.paid) === 0 && Number(l.billed) > 0 && <span className="bl-under"><DecisionTag line={l} result={proposals[l.id]?.result} /></span>}{l.allowed !== null && l.allowed !== undefined && Number(l.allowed) !== Number(l.billed) && <span className="bl-under">{money(l.allowed)} allowed</span>}</> },
          ...(canPost ? [{ title: '', key: 'x', render: (_: unknown, l: RemitLine) => <MoreActions label={`Steps for ${chargeOf(l)}`} items={steps(l)} /> }] : []),
        ]} />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      {takeback && <MoveTakeback line={takeback} payerId={remittance.payer_id} onClose={() => setTakeback(null)} />}
      {holding && <HoldMoney payerId={remittance.payer_id} line={holding} onClose={() => setHolding(null)} />}
      {editing && <LineDialog line={editing} figures={remittance.source !== '835' && !editing.posted} onClose={() => setEditing(null)} />}
      {matching && <MatchDialog line={matching} payerId={remittance.payer_id} onClose={() => setMatching(null)} />}
    </>
  );
}

/** Says what a difference is, adds a comment, and corrects the figures of a line that a person typed in. */
function LineDialog({ line, figures, onClose }: { line: RemitLine; figures: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [list, setList] = useState<AdjustmentDraft[]>(() => (line.adjustments ?? []).map((a) => ({ key: newKey(), group: a.group, reason: a.reason, amount: Number(a.amount) })));
  const billed = Number(line.billed ?? 0);
  return (
    <FormDialog<{ paid?: number; allowed?: number | null; remarks?: string; difference?: DifferenceKind | null; comment?: string }> wide={figures} title={line.posted ? 'Comment' : figures ? 'Correct line' : 'Difference and comment'} ok="Save" about={`${line.patient_name ?? 'Member'}, ${formatDate(line.service_date)}, ${codeText(line)}, billed ${money(billed)}`} onClose={onClose}
      initial={{ paid: Number(line.paid ?? 0), allowed: line.allowed === null ? null : Number(line.allowed), remarks: line.remark_codes ?? '', difference: line.difference_kind, comment: line.comment ?? '' }}
      onSave={async (v) => {
        if (figures && list.some((a) => a.amount && !a.reason)) throw new Error('Each adjustment needs a reason code.'); const open = !line.posted;
        await act('edit_remittance_line', { remittance_line_id: line.id, comment: v.comment?.trim() || null, ...(open && (figures || Math.abs(Number(line.difference ?? 0)) > 0.004) ? { difference: v.difference ?? null } : {}), ...(figures ? { paid: Number(v.paid ?? 0), allowed: v.allowed ?? null, adjustments: list.filter((a) => a.amount).map((a) => ({ group: a.group, reason: a.reason, amount: Number(a.amount) })), remark_codes: (v.remarks ?? '').split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean) } : {}) });
        refresh(); message.success('Line saved');
      }}>
      {figures && <>
        <div className="bl-form-row"><Form.Item name="paid" label="Paid" rules={[{ required: true, message: 'Paid is required.' }]}><InputNumber className="ss-full" precision={2} prefix="$" /></Form.Item><Form.Item name="allowed" label="Allowed"><InputNumber className="ss-full" precision={2} min={0} prefix="$" /></Form.Item></div>
        <Form.Item label="Adjustments"><Form.Item noStyle dependencies={['paid']}>{(f) => <Adjustments list={list} onChange={setList} open={sum([billed, -Number(f.getFieldValue('paid') ?? 0), -sum(list.map((a) => a.amount))])} />}</Form.Item></Form.Item>
        <Form.Item name="remarks" label="Remark codes"><Input maxLength={60} placeholder="N130 MA04" /></Form.Item>
      </>}
      {!line.posted && <Form.Item noStyle dependencies={['paid']}>{(f) => {
        const open = figures ? (line.is_reversal ? 0 : sum([billed, -Number(f.getFieldValue('paid') ?? 0), -sum(list.map((a) => a.amount))])) : Number(line.difference ?? 0); if (Math.abs(open) < 0.005) return null;
        return <Form.Item name="difference" label="Difference reason" extra={open > 0 ? `${money(open)} is not explained by the payment and its adjustments.` : `${money(-open)} more than the charge.`} rules={[required('Difference reason')]}><Choose options={DIFFERENCES.filter((d) => open > 0 || d.value !== 'underpayment')} /></Form.Item>;
      }}</Form.Item>}
      <Form.Item name="comment" label="Comment"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>
    </FormDialog>
  );
}

/** Puts a line on a claim and one of its charges. */
/** With one charge of that day and amount on the claim, it is chosen. */
function OnlyCharge({ form, id }: { form: FormInstance<{ claim: string; charge: string }>; id: string | null }) { useEffect(() => { if (id && !form.getFieldValue('charge')) form.setFieldsValue({ charge: id }); }, [form, id]); return null; }
export function MatchDialog({ line, payerId, onClose }: { line: RemitLine; payerId: string; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [claimId, setClaimId] = useState<string | null>(line.claim_id); const claim = useClaim(claimId); const lines = claim.data?.lines ?? [];
  const amount = Number(line.billed ?? 0); const likely = lines.filter((c) => c.service_date === line.service_date && Number(c.charge ?? 0) === amount);
  return (
    <FormDialog<{ claim: string; charge: string }> wide title="Match to a charge" ok="Match" initial={{ claim: line.claim_id ?? undefined, charge: line.service_line_id ?? undefined }} onClose={onClose} onSave={async (v) => { await billingPost(`/remittance-lines/${line.id}/match`, { claimId: v.claim, serviceLineId: v.charge }); refresh(); message.success('Line matched'); }}>
      {(form) => <>
        <Facts items={[['From the payer', line.patient_name ?? 'No name'], ['Claim number', [line.claim_number_on_file, line.payer_claim_number].filter(Boolean).join(', ') || 'None'], ['Service', <span key="s">{formatDate(line.service_date)} <Service row={line} inline /></span>], ['Billed and paid', `${money(line.billed)}, ${money(line.paid)}`]]} />
        <Form.Item name="claim" label="Claim" rules={[required('Claim')]} className="ss-gap-top"><LookupInput object="claim" initialLabel={line.claim_id ? line.claim_number_on_file ?? undefined : undefined} filters={[{ field: 'payer_id', op: 'eq', value: payerId }]} placeholder="Claim number or member" onChange={(v) => { form.setFieldsValue({ claim: (v as string | null) ?? undefined, charge: undefined }); setClaimId((v as string | null) ?? null); }} /></Form.Item>
        <OnlyCharge form={form} id={likely.length === 1 ? likely[0]!.id : null} />
        <Form.Item name="charge" label="Charge" rules={[required('Charge')]} extra={claim.error ? errorText(claim.error) : claimId && likely.length === 1 ? `${likely[0]!.number} has the same day and amount.` : undefined}><Select disabled={!claimId} loading={claim.isLoading} placeholder={claimId ? 'Select' : 'Choose the claim first'} options={lines.map((c) => ({ value: c.id, label: `${c.number}, ${formatDate(c.service_date)}, ${codeText(c)}, billed ${money(c.charge)}, balance ${money(c.balance)}` }))} /></Form.Item>
      </>}
    </FormDialog>
  );
}

export function OpenLines({ lines, payerId, canPost }: { lines: RemitLine[]; payerId: string; canPost: boolean }) {
  const [matching, setMatching] = useState<RemitLine | null>(null); const [holding, setHolding] = useState<RemitLine | null>(null); if (!lines.length) return <Nothing title="All lines are matched" />;
  return (
    <>
      <DataTable<RemitLine> opens={canPost ? { run: setMatching } : null} rowKey="id" dataSource={lines} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Paid', 'Service', 'Match status']} columns={[
        { title: 'Name from payer', key: 'm', render: (_, l) => <><b className="ss-keep">{l.patient_name ?? 'No name'}</b><span className="bl-under">{l.claim_number_on_file ?? l.payer_claim_number ?? ''}</span></> }, { title: 'Service', key: 's', render: (_, l) => <><span className="ss-keep">{formatDate(l.service_date)}</span><span className="bl-under"><Service row={l} short inline /></span></> },
        { title: 'Match status', key: 'w', render: (_, l) => <span className="bl-needs">{whyOpen(l)}</span> }, { title: 'Payer', key: 'd', render: (_, l) => <div className="bl-rem-did"><DecisionTag line={l} /><Reasons line={l} /></div> }, { title: 'Paid', key: 'p', align: 'right', render: (_, l) => <><Money value={l.paid} strong /><span className="bl-under">of {money(l.billed)}</span></> },
        ...(canPost ? [{ title: '', key: 'x', render: (_: unknown, l: RemitLine) => <span className="l-mid l-iflex l-g8"><Button size="small" onClick={() => setMatching(l)}>Match</Button>{Number(l.paid) > 0 && <MoreActions label={`Actions for ${l.patient_name ?? 'this line'}`} items={[{ key: 'hold', label: 'Hold money', onClick: () => setHolding(l) }]} />}</span> }] : []),
      ]} />
      {matching && <MatchDialog line={matching} payerId={payerId} onClose={() => setMatching(null)} />}
      {holding && <HoldMoney payerId={payerId} line={holding} onClose={() => setHolding(null)} />}
    </>
  );
}
