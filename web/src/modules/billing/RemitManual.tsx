// A paper or portal remittance typed in: the payment, then what the payer decided on each charge. In the Paid box a letter does the usual step
// (precedent: line posting in athenaCollector and Tebra): C writes the rest down under the contract, D, I and P make it the member's share, X denies.
import { App, AutoComplete, Button, Form, Input, InputNumber, Select, Skeleton, Tooltip } from 'antd';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { MoreActions, Section, Status } from '../../ui/Page';
import { billingGet, billingPost, useBillingRefresh, useReference } from './data';
import { DIFFERENCES, sum } from './remitShared';
import { Service } from './Service';
import { FormError, Money, count, errorText, groupWords, label as labelOf, money, required } from './shared';
import type { ClaimDetail, DifferenceKind, Remittance } from './types';

export interface AdjustmentDraft { key: number; group: string; reason: string; amount: number | null }
interface LineDraft { id: string; number: string; date: string; row: ClaimDetail['lines'][number]; billed: number; /** What the payers before left open, on a claim to the next payer. */ open: number | null; paid: number | null; allowed: number | null; adjustments: AdjustmentDraft[]; denied: boolean; remarks: string; kind: DifferenceKind | null; comment: string | null; error?: string }
interface ClaimDraft { claimId: string; number: string; member: string; payerClaimNumber: string; received: number | null; /** Remark codes the payer gives for the whole claim: they go with each of its charges. */ remarks: string; lines: LineDraft[]; reversal: boolean }
export interface PaymentHeader { payerId?: string; paymentDate?: string; reference?: string; method?: string; total?: number | null; notes?: string }
export interface SavedRemittance { remittance: Remittance; problems: string[]; posting: { posted: number; denials: number; underpayments: number; held: number } | null }

const SENT = ['submitted', 'accepted', 'rejected', 'adjudicated', 'closed', 'superseded', 'voided']; const GROUPS = ['CO', 'PR', 'OA', 'PI', 'CR']; let nextKey = 1; export const newKey = () => nextKey++;
const touched = (l: LineDraft) => l.paid !== null || l.denied || l.adjustments.some((a) => a.amount);
const given = (l: LineDraft) => sum(l.adjustments.map((a) => a.amount));
/** What the payment and its adjustments leave open. The server decides the same way (differenceOf in posting.ts). */
const rest = (l: LineDraft, reversal: boolean) => {
  if (reversal || !touched(l) || (l.denied && !given(l))) return 0; const whole = sum([l.billed, -(l.paid ?? 0), -given(l)]);
  return whole !== 0 && l.open !== null ? sum([l.open, -(l.paid ?? 0), -given(l)]) : whole;
};
/** Keys of the Paid box: what happens to the rest of the charge. */
const KEYS: Record<string, { group: string; reason: string; what: string }> = { c: { group: 'CO', reason: '45', what: 'contract write-down' }, d: { group: 'PR', reason: '1', what: 'deductible' }, i: { group: 'PR', reason: '2', what: 'coinsurance' }, p: { group: 'PR', reason: '3', what: 'copay' } };

/** A reason code box that looks the code up in the national list as the person types. */
export function ReasonInput({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  const [search, setSearch] = useState(''); const lookup = useReference('carc', search, search.length > 0); const exact = useReference('carc', value, value.length > 0 && value !== search); const meaning = (lookup.data?.codes ?? exact.data?.codes ?? []).find((c) => c.code === value)?.description;
  return (
    <Tooltip title={meaning}>
      <AutoComplete className="bl-rem-reason" aria-label={label} placeholder="Code" value={value} maxLength={5} onChange={(next) => onChange(String(next ?? '').toUpperCase().trim())} onSearch={setSearch} popupMatchSelectWidth={420} options={(lookup.data?.codes ?? []).slice(0, 30).map((c) => ({ value: c.code, label: `${c.code}  ${c.description}` }))} />
    </Tooltip>
  );
}
/** Group, reason and amount of each adjustment. Also used where one line is corrected. */
export function Adjustments({ list, onChange, open }: { list: AdjustmentDraft[]; onChange: (list: AdjustmentDraft[]) => void; open: number }) {
  const put = (key: number, changes: Partial<AdjustmentDraft>) => onChange(list.map((a) => (a.key === key ? { ...a, ...changes } : a)));
  return (
    <div className="l-grid l-g6 l-left">
      {list.map((a) => (
        <div className="bl-rem-adjust-row" key={a.key}>
          <Select className="bl-rem-group" aria-label="Group code" value={a.group} onChange={(v) => put(a.key, { group: v })} popupMatchSelectWidth={300} optionLabelProp="value" options={GROUPS.map((g) => ({ value: g, label: `${g}  ${groupWords(g)}` }))} />
          <ReasonInput label="Reason code" value={a.reason} onChange={(v) => put(a.key, { reason: v })} />
          <InputNumber data-wrong="empty" className="bl-rem-amount" aria-label="Adjustment amount" precision={2} prefix="$" value={a.amount} onChange={(v) => put(a.key, { amount: v })} />
          <Button type="text" icon={<Icon name="close" />} aria-label="Remove adjustment" onClick={() => onChange(list.filter((x) => x.key !== a.key))} />
        </div>
      ))}
      <Button size="small" type="text" icon={<Icon name="plus" />} onClick={() => onChange([...list, { key: newKey(), group: 'CO', reason: '', amount: open > 0 ? open : null }])}>Adjustment</Button>
    </div>
  );
}

export function PaymentFields({ locked, noTotal }: { locked?: boolean; noTotal?: boolean }) {
  return (
    <div className="bl-rem-header">
      <Form.Item name="payerId" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" disabled={locked} /></Form.Item>
      <Form.Item name="paymentDate" label="Payment date" rules={[required('Payment date')]}><DateInput what="Payment date" max="today" /></Form.Item>
      {!noTotal && <Form.Item name="total" label="Total paid" rules={[{ required: true, message: 'Total paid is required.' }]}><InputNumber className="ss-full" precision={2} prefix="$" /></Form.Item>}
      <Form.Item name="method" label="Payment method"><PicklistInput picklist="payment_method" /></Form.Item>
      <Form.Item noStyle dependencies={['method']}>{(f) => { const check = f.getFieldValue('method') === 'check'; return <Form.Item name="reference" label={check ? 'Check number' : 'Check or EFT number'} rules={check ? [{ required: true, whitespace: true, message: 'Check number is required.' }] : []}><Input maxLength={80} spellCheck={false} /></Form.Item>; }}</Form.Item>
      <Form.Item name="notes" label="Notes"><Input maxLength={2000} /></Form.Item>
    </div>
  );
}

/** `batchItem`: the check of a payment batch whose claims are entered here. It is posted with its batch. */
export function RemitManual({ onSaved, onCancel, batchItem }: { onSaved: (saved: SavedRemittance) => void; onCancel: () => void; batchItem?: PaymentHeader & { id: string } }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [form] = Form.useForm<PaymentHeader>(); const payerId = Form.useWatch('payerId', form) ?? batchItem?.payerId; const typed = Form.useWatch('total', form); const total = batchItem?.total ?? typed; const box = useRef<HTMLDivElement>(null);
  const [claims, setClaims] = useState<ClaimDraft[]>([]); const [adding, setAdding] = useState(false); const [busy, setBusy] = useState<'save' | 'post' | null>(null); const [error, setError] = useState<string | null>(null);
  const setClaim = (id: string, change: (c: ClaimDraft) => ClaimDraft) => setClaims((all) => all.map((c) => (c.claimId === id ? change(c) : c))); const setLine = (claimId: string, lineId: string, changes: Partial<LineDraft>) => setClaim(claimId, (c) => ({ ...c, lines: c.lines.map((l) => (l.id === lineId ? { ...l, error: undefined, ...changes } : l)) })); const changeLine = (claimId: string, lineId: string, changes: Partial<LineDraft>) => { setError(null); setLine(claimId, lineId, changes); };

  useEffect(() => setError(null), [claims]);
  const addClaim = async (id: string) => {
    if (claims.some((c) => c.claimId === id)) { message.info('This claim is already added'); return; } setAdding(true); setError(null);
    try {
      const d = await billingGet<ClaimDetail>(`/claims/${id}`); const again = ['superseded', 'voided'].includes(d.claim.status);
      if (['draft', 'approved'].includes(d.claim.status) && !d.claim.submitted_at) throw new Error(`Claim ${d.claim.number} was not sent yet.`);
      setClaims((all) => [...all, { claimId: id, number: d.claim.number, member: labelOf(d.claim, 'member_id', ''), payerClaimNumber: d.claim.payer_claim_number ?? '', received: null, remarks: '', reversal: again, // On a claim since corrected or voided the payer most often takes the money back.
        lines: d.lines.map((l) => ({ id: l.id, number: l.number, date: l.service_date, row: l, billed: Number(l.charge ?? 0), open: d.claim.primary_claim_id ? Number(l.balance ?? 0) : null, paid: null, allowed: null, adjustments: [], denied: false, remarks: '', kind: null, comment: null })) }]);
      setTimeout(() => { const all = box.current?.querySelectorAll<HTMLInputElement>('[data-paid] input'); all?.[all.length - d.lines.length]?.focus(); }, 50);
    } catch (e) { setError(errorText(e, 'Could not load the claim.')); } finally { setAdding(false); }
  };
  /** Fills the paid amounts from the first line down until the amount received runs out. */
  const spread = (claim: ClaimDraft) => { let left = Number(claim.received ?? 0); setClaim(claim.claimId, (c) => ({ ...c, lines: c.lines.map((l, i) => { const paid = c.reversal ? (i === 0 ? left : 0) : Math.min(l.billed, Math.max(0, left)); left = sum([left, -paid]); return { ...l, paid, denied: false, error: undefined }; }) })); };
  const press = (e: KeyboardEvent, claim: ClaimDraft, l: LineDraft) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const key = e.key.toLowerCase();
    if (key === 'enter') { e.preventDefault(); const all = [...(box.current?.querySelectorAll<HTMLInputElement>('[data-paid] input') ?? [])]; all[all.indexOf(e.target as HTMLInputElement) + 1]?.focus(); return; }
    if (key === 'x') { e.preventDefault(); changeLine(claim.claimId, l.id, { denied: true, paid: 0 }); return; }
    const step = KEYS[key]; if (!step) return; e.preventDefault(); const paid = l.paid ?? 0; const left = rest({ ...l, paid, denied: false }, claim.reversal); if (left > 0) changeLine(claim.claimId, l.id, { paid, denied: false, adjustments: [...l.adjustments, { key: newKey(), group: step.group, reason: step.reason, amount: left }] });
  };

  const lines = claims.flatMap((c) => c.lines.map((l) => ({ c, l }))); const used = lines.filter((x) => touched(x.l)); const entered = sum(lines.map((x) => x.l.paid)); const left = sum([Number(total ?? 0), -entered]);
  /** Brings the first charge with a message to the middle, clear of the bar at the bottom. */
  const toFault = () => setTimeout(() => document.querySelector('.bl-form-error')?.scrollIntoView({ block: 'center' }), 50);
  const save = async (post: boolean) => {
    setError(null); const header = await form.validateFields().catch(() => null); if (!header) return;
    if (!used.length) { setError('Enter what was paid on at least one charge.'); return; }
    const bare = used.find((x) => x.l.adjustments.some((a) => a.amount && !a.reason)); if (bare) { setLine(bare.c.claimId, bare.l.id, { error: 'Each adjustment needs a reason code.' }); toFault(); return; }
    const unsaid = used.filter((x) => Math.abs(rest(x.l, x.c.reversal)) > 0.004 && !x.l.kind); if (unsaid.length) { for (const x of unsaid) setLine(x.c.claimId, x.l.id, { error: 'Difference reason is required.' }); setError(`${count(unsaid.length, 'charge')} with a difference.`); toFault(); return; }
    setBusy(post ? 'post' : 'save');
    try {
      const h = { ...batchItem, ...header }; const saved = await billingPost<SavedRemittance>('/remittances', {
        payerId: h.payerId, paymentDate: h.paymentDate, paymentReference: h.reference?.trim() || null, paymentMethod: h.method ?? null, totalPaid: Number(h.total ?? 0), notes: h.notes?.trim() || null, post, ...(batchItem ? { batchItemId: batchItem.id } : {}),
        lines: used.map(({ c, l }) => ({ claimId: c.claimId, serviceLineId: l.id, paid: Number(l.paid ?? 0), allowed: l.allowed, payerClaimNumber: c.payerClaimNumber.trim() || null, denied: l.denied || undefined, reversal: c.reversal || undefined, difference: Math.abs(rest(l, c.reversal)) > 0.004 ? l.kind : null, comment: l.comment?.trim() || null,
          adjustments: l.adjustments.filter((a) => a.amount).map((a) => ({ group: a.group, reason: a.reason, amount: Number(a.amount) })), remarkCodes: [...new Set(`${l.remarks} ${c.remarks}`.split(/[\s,]+/).map((r) => r.trim().toUpperCase()).filter(Boolean))] })),
      }); refresh(); onSaved(saved);
    } catch (e) {
      const at = e instanceof ApiError ? e.fields.map((f) => ({ x: used[Number(/^lines\.(\d+)\./.exec(f.path)?.[1] ?? -1)], text: f.message })).filter((f) => f.x) : [];
      if (at.length) for (const f of at) setLine(f.x!.c.claimId, f.x!.l.id, { error: f.text }); else setError(errorText(e, 'Could not save the remittance.'));
    } finally { setBusy(null); }
  };

  return (
    <div ref={box} data-unsaved={claims.length > 0 ? true : undefined}>
      {!batchItem && <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ paymentDate: agencyToday(), method: 'check' }}><PaymentFields locked={claims.length > 0} /></Form>}
      <Section title="Claims" count={claims.length || undefined} extra={<div className="bl-rem-claim-pick">{payerId ? <LookupInput key={claims.length} object="claim" value={undefined} disabled={adding} placeholder="Add claim by number or member" filters={[{ field: 'payer_id', op: 'eq', value: payerId }, { field: 'status', op: 'in', value: SENT }]} onChange={(id) => { if (id) void addClaim(String(id)); }} /> : <span className="bl-under">Choose the payer first.</span>}</div>}>
        {claims.length > 0 && <p className="bl-rem-keys">In the Paid box, enter a letter for the rest of the charge: <kbd>C</kbd> contract write-down, <kbd>D</kbd> deductible, <kbd>I</kbd> coinsurance, <kbd>P</kbd> copay, <kbd>X</kbd> denied.</p>}
        {adding && <Skeleton active paragraph={{ rows: 2 }} />}
        {claims.map((c) => (
          <section key={c.claimId} className="bl-rem-claim" aria-label={`Claim ${c.number}`}>
            <header>
              <div><b>{c.member || c.number}</b>{c.member && <span className="bl-under">{c.number}</span>}</div>
              <label className="bl-rem-field"><span>Payer claim number</span><Input maxLength={50} value={c.payerClaimNumber} onChange={(e) => setClaim(c.claimId, (x) => ({ ...x, payerClaimNumber: e.target.value }))} /></label>
              <label className="bl-rem-field"><span>Remark codes of the claim</span><Input maxLength={60} value={c.remarks} onChange={(e) => setClaim(c.claimId, (x) => ({ ...x, remarks: e.target.value }))} /></label>
              <label className="bl-rem-field"><span>{c.reversal ? 'Recouped on the claim' : 'Paid on the claim'}</span><InputNumber data-wrong="empty" precision={2} prefix="$" min={c.reversal ? undefined : 0} max={c.reversal ? 0 : undefined} placeholder={c.reversal ? '-0.00' : undefined} value={c.received} onChange={(v) => setClaim(c.claimId, (x) => ({ ...x, received: v }))} onPressEnter={() => spread(c)} /></label>
              <Button disabled={c.received === null} onClick={() => spread(c)}>Spread</Button>
              <MoreActions label={`Steps for ${c.number}`} items={[{ key: 'r', label: c.reversal ? 'This is a payment' : 'The payer takes money back', onClick: () => setClaim(c.claimId, (x) => ({ ...x, reversal: !x.reversal, received: null, lines: x.lines.map((l) => ({ ...l, paid: null, denied: false, kind: null })) })) }, { key: 'd', label: 'Deny every charge', disabled: c.reversal, onClick: () => setClaim(c.claimId, (x) => ({ ...x, lines: x.lines.map((l) => ({ ...l, denied: true, paid: 0 })) })) }, { key: 'x', label: 'Remove claim', danger: true, onClick: () => setClaims((all) => all.filter((x) => x.claimId !== c.claimId)) }]} />
            </header>
            {c.reversal && <p className="bl-rem-back">The payer takes money back. Enter each amount as a negative number, as the payer prints it.</p>}
            {c.lines.map((l) => {
              const left = rest(l, c.reversal); const put = (changes: Partial<LineDraft>) => changeLine(c.claimId, l.id, changes);
              return (
                <div className="bl-rem-entry" key={l.id}>
                  <div><b>{formatDate(l.date)}</b><span className="bl-under"><Service row={l.row} short inline /></span><span className="bl-under">{l.number}, {money(l.billed)}{l.open !== null && l.open !== l.billed ? `, ${money(l.open)} still open` : ''}</span></div>
                  <label className="bl-rem-field" data-paid><span>Paid</span><InputNumber data-wrong="empty" precision={2} prefix="$" min={c.reversal ? undefined : 0} max={c.reversal ? 0 : undefined} value={l.paid} onChange={(v) => put({ paid: v })} onKeyDown={(e) => press(e, c, l)} /></label>
                  <label className="bl-rem-field"><span>Allowed</span><InputNumber data-wrong="empty" precision={2} prefix="$" min={0} value={l.allowed} onChange={(v) => put({ allowed: v })} /></label>
                  <div className="bl-rem-field"><span>Adjustments</span><Adjustments list={l.adjustments} open={left} onChange={(adjustments) => put({ adjustments })} /></div>
                  <div className="bl-rem-field"><span>Result</span>
                    <div className="bl-rem-end">{l.denied ? <Status tone="bad">Denied</Status> : !touched(l) ? <span className="bl-under">Not entered</span> : left === 0 ? <Status tone="good">Balanced</Status> : <Status tone="warn">{left > 0 ? `${money(left)} open` : `${money(-left)} too much`}</Status>}
                      <MoreActions label={`Steps for ${l.number}`} items={[{ key: 'x', label: l.denied ? 'Not denied' : 'Denied', disabled: c.reversal, onClick: () => put({ denied: !l.denied, paid: l.denied ? null : 0 }) }, ...(left > 0 ? Object.entries(KEYS).map(([k, s]) => ({ key: k, label: `${money(left)} as ${s.what}`, onClick: () => put({ paid: l.paid ?? 0, adjustments: [...l.adjustments, { key: newKey(), group: s.group, reason: s.reason, amount: left }] }) })) : []), { key: 'm', label: l.comment === null ? 'Add comment' : 'Remove comment', onClick: () => put({ comment: l.comment === null ? '' : null }) }]} /></div>
                  </div>
                  {(Math.abs(left) > 0.004 || l.comment !== null || l.adjustments.length > 0 || l.denied) && <div className="bl-rem-more">
                    {Math.abs(left) > 0.004 && <label className="bl-rem-field"><span>Difference reason</span><Select placeholder="Select" status={l.error && !l.kind ? 'error' : undefined} value={l.kind ?? undefined} onChange={(kind: DifferenceKind) => put({ kind })} options={DIFFERENCES.filter((d) => left > 0 || d.value !== 'underpayment').map((d) => ({ value: d.value, label: d.label, note: d.note }))} optionRender={(o) => <>{o.label}<span className="bl-under">{(o.data as { note: string }).note}</span></>} popupMatchSelectWidth={300} /></label>}
                    <label className="bl-rem-field"><span>Remark codes</span><Input maxLength={60} placeholder="N130 MA04" value={l.remarks} onChange={(e) => put({ remarks: e.target.value })} /></label>
                    {l.comment !== null && <label className="bl-rem-field is-wide"><span>Comment</span><Input maxLength={500} value={l.comment} onChange={(e) => put({ comment: e.target.value })} /></label>}
                  </div>}
                  {l.error && <FormError>{l.error}</FormError>}
                </div>
              );
            })}
          </section>
        ))}
      </Section>
      <FormError>{error}</FormError>
      <footer className="bl-rem-foot">
        <span role="status">{used.length > 0 && <><b>{money(entered)}</b> of <Money value={total ?? 0} /> on {count(used.length, 'charge')}. {total === null || total === undefined ? '' : left === 0 ? 'Balanced.' : left > 0 ? `${money(left)} is not on a charge.` : `${money(-left)} more than was paid.`}</>}</span>
        <Button onClick={onCancel}>Cancel</Button>
        {batchItem ? <Button type="primary" loading={busy !== null} disabled={!claims.length} onClick={() => void save(false)}>Save claims</Button> : <><Button data-saves loading={busy === 'save'} disabled={!claims.length || busy !== null} onClick={() => void save(false)}>Save for review</Button><Button type="primary" loading={busy === 'post'} disabled={!claims.length || busy !== null} onClick={() => void save(true)}>Save and post</Button></>}
      </footer>
    </div>
  );
}
