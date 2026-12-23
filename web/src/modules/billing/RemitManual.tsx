// A paper or portal remittance typed in by hand: the payment, then what the payer decided on each charge.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, AutoComplete, Button, Checkbox, Form, Input, InputNumber, Radio, Result, Select, Tag, Tooltip, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { billingGet, billingPost, useAll, useBillingRefresh, useReference } from './data';
import { sum } from './remitShared';
import { Money, codeText, count, errorText, groupWords, label, money, paths, today, usePhone } from './shared';
import type { Claim, ClaimDetail, Remittance } from './types';
import { DATE_FORMATS } from '../../lib/dates-input';

interface AdjustmentDraft { key: number; group: string; reason: string; amount: number | null }
interface LineDraft { serviceLineId: string; number: string; date: string; code: string; billed: number; paid: number | null; allowed: number | null; adjustments: AdjustmentDraft[]; denied: boolean; remarks: string }
interface ClaimDraft { claimId: string; number: string; member: string; payerClaimNumber: string; received: number | null; lines: LineDraft[]; reversal: boolean; status: string }
interface Header { payerId?: string; paymentDate?: string; reference?: string; method?: string; total?: number | null; notes?: string }
interface Saved { remittance: Remittance; problems: string[]; posting: { posted: number; denials: number; underpayments: number } | null }

const GROUPS = ['CO', 'PR', 'OA', 'PI', 'CR'];
let nextKey = 1;
const touched = (line: LineDraft) => line.paid !== null || line.denied || line.adjustments.some((a) => a.amount);
const adjusted = (line: LineDraft) => sum(line.adjustments.map((a) => a.amount));
const unexplained = (line: LineDraft) => sum([line.billed, -(line.paid ?? 0), -adjusted(line)]);

/** A reason code box that looks the code up in the national list as the person types. */
function ReasonInput({ value, onChange, label: ariaLabel }: { value: string; onChange: (value: string) => void; label: string }) {
  const [search, setSearch] = useState('');
  const lookup = useReference('carc', search, search.length > 0);
  const exact = useReference('carc', value, value.length > 0 && value !== search);
  const meaning = (lookup.data?.codes ?? exact.data?.codes ?? []).find((c) => c.code === value)?.description;
  return (
    <Tooltip title={meaning}>
      <AutoComplete
        className="bl-rem-reason" aria-label={ariaLabel} placeholder="Code" value={value} maxLength={5}
        onChange={(next) => onChange(String(next ?? '').toUpperCase().trim())} onSearch={setSearch} popupMatchSelectWidth={420}
        options={(lookup.data?.codes ?? []).slice(0, 30).map((c) => ({ value: c.code, label: `${c.code}  ${c.description}` }))}
      />
    </Tooltip>
  );
}

/** `batchItem`: the check of a payment batch whose claims are entered here. It is posted with its batch. */
export function RemitManual({ onDone, batchItem }: { onDone: () => void; batchItem?: Header & { id: string } }) {
  const { picklist } = useMeta();
  const phone = usePhone();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm<Header>();
  const payerId = Form.useWatch('payerId', form);
  const total = Form.useWatch('total', form);
  const [claims, setClaims] = useState<ClaimDraft[]>([]);
  const [adding, setAdding] = useState(false);
  const [postNow, setPostNow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);

  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] });
  const open = useAll<Claim>('claim', { filters: [{ field: 'payer_id', op: 'eq', value: payerId }, { field: 'status', op: 'in', value: ['submitted', 'accepted', 'adjudicated', 'closed', 'superseded', 'voided'] }], sort: [{ field: 'number', dir: 'desc' }] }, Boolean(payerId));

  const setLine = (claimId: string, lineId: string, change: (line: LineDraft) => LineDraft) =>
    setClaims((all) => all.map((c) => (c.claimId === claimId ? { ...c, lines: c.lines.map((l) => (l.serviceLineId === lineId ? change(l) : l)) } : c)));
  const setClaim = (claimId: string, changes: Partial<ClaimDraft>) => setClaims((all) => all.map((c) => (c.claimId === claimId ? { ...c, ...changes } : c)));

  const addClaim = async (claimId: string) => {
    if (claims.some((c) => c.claimId === claimId)) return;
    setAdding(true); setError(null);
    try {
      const detail = await billingGet<ClaimDetail>(`/claims/${claimId}`);
      setClaims((all) => [...all, {
        claimId, number: detail.claim.number, member: label(open.data?.find((c) => c.id === claimId), 'member_id', ''), payerClaimNumber: detail.claim.payer_claim_number ?? '', received: null, status: detail.claim.status,
        // A payment on a claim that was since corrected or voided is most often the payer taking it back.
        reversal: ['superseded', 'voided'].includes(detail.claim.status),
        lines: detail.lines.map((l) => ({ serviceLineId: l.id, number: l.number, date: l.service_date, code: codeText(l), billed: Number(l.charge ?? 0), paid: null, allowed: null, adjustments: [], denied: false, remarks: '' })),
      }]);
    } catch (e) { setError(errorText(e, 'Could not load claim.')); }
    finally { setAdding(false); }
  };
  /** Fills the paid amounts from the first line down until the amount received runs out. */
  const spread = (claim: ClaimDraft) => {
    let left = Number(claim.received ?? 0);
    setClaim(claim.claimId, { lines: claim.lines.map((line) => { const paid = claim.reversal ? (line === claim.lines[0] ? left : 0) : Math.min(line.billed, Math.max(0, left)); left = sum([left, -paid]); return { ...line, paid, denied: false }; }) });
  };
  const writeDown = (claimId: string, line: LineDraft) => {
    const rest = unexplained(line);
    if (rest <= 0) return;
    setLine(claimId, line.serviceLineId, (l) => ({ ...l, adjustments: [...l.adjustments, { key: nextKey++, group: 'CO', reason: '45', amount: rest }] }));
  };
  const focusPaid = (index: number) => document.getElementById(`bl-rem-paid-${index}`)?.focus();

  const allLines = claims.flatMap((c) => c.lines);
  const entered = sum(allLines.map((l) => l.paid));
  const left = sum([Number(total ?? 0), -entered]);
  const used = allLines.filter(touched);

  const save = async () => {
    setError(null);
    let header: Header;
    try { header = await form.validateFields(); } catch { return; }
    if (!used.length) { setError('Enter payment details for at least one charge.'); return; }
    const bad = used.flatMap((l) => l.adjustments.filter((a) => a.amount && !a.reason).map(() => l.number));
    if (bad.length) { setError(`Charge ${bad[0]}: each adjustment needs a reason code.`); return; }
    setBusy(true);
    try {
      const result = await billingPost<Saved>('/remittances', {
        payerId: header.payerId, paymentDate: header.paymentDate, paymentReference: header.reference?.trim() || null, paymentMethod: header.method ?? null, totalPaid: Number(header.total ?? 0), notes: header.notes?.trim() || null, post: batchItem ? false : postNow, ...(batchItem ? { batchItemId: batchItem.id } : {}),
        lines: claims.flatMap((c) => c.lines.filter(touched).map((l) => ({
          claimId: c.claimId, serviceLineId: l.serviceLineId, paid: Number(l.paid ?? 0), allowed: l.allowed, payerClaimNumber: c.payerClaimNumber.trim() || null, denied: l.denied || undefined, reversal: c.reversal || undefined,
          adjustments: l.adjustments.filter((a) => a.amount).map((a) => ({ group: a.group, reason: a.reason, amount: Number(a.amount) })),
          remarkCodes: l.remarks.split(/[\s,]+/).map((r) => r.trim().toUpperCase()).filter(Boolean),
        }))),
      });
      if (batchItem) { onDone(); return; }
      setSaved(result); refresh();
    } catch (e) { setError(errorText(e, 'Could not save remittance.')); }
    finally { setBusy(false); }
  };

  if (saved) {
    return (
      <Result
        status="success" title={`Remittance ${saved.remittance.number} saved`}
        subTitle={saved.posting ? `${count(saved.posting.posted, 'line')} posted${saved.posting.denials ? ` · ${count(saved.posting.denials, 'denial')} sent to Denials and follow-up` : ''}${saved.posting.underpayments ? ` · ${count(saved.posting.underpayments, 'underpayment')} sent to Denials and follow-up` : ''}` : 'None posted'}
        extra={[<Link key="open" to={paths.remittance(saved.remittance.id)} onClick={onDone}><Button type="primary">Open remittance</Button></Link>, <Button key="again" onClick={() => { setSaved(null); setClaims([]); form.resetFields(); }}>Enter another</Button>]}
      >
        {saved.problems.length > 0 && <Alert type="warning" showIcon title="Out-of-balance lines" description={<ul className="bl-rem-list">{saved.problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
      </Result>
    );
  }

  let paidIndex = 0;
  return (
    <div className="bl-stack">
      {phone && <Alert type="info" showIcon title="Better on a larger screen" />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ paymentDate: today(), method: 'check', ...batchItem }} className="bl-rem-header">
        <Form.Item name="payerId" label="Payer" rules={[{ required: true, message: 'Payer is required.' }]}>
          <Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select payer" loading={payers.isLoading} disabled={claims.length > 0} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
        </Form.Item>
        <Form.Item name="paymentDate" label="Remittance date" rules={[{ required: true, message: 'Remittance date is required.' }]} getValueProps={(v: string | undefined) => ({ value: v ? dayjs(v) : null })} normalize={(v: dayjs.Dayjs | null) => (v ? v.format('YYYY-MM-DD') : undefined)}>
          <DatePicker className="ss-full" format={DATE_FORMATS} />
        </Form.Item>
        <Form.Item name="reference" label="Check or trace number"><Input maxLength={80} placeholder="As printed" /></Form.Item>
        <Form.Item name="method" label="Payment method"><Select allowClear options={(picklist('payment_method')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="total" label="Payment total" rules={[{ required: true, message: 'Payment total is required.' }]}><InputNumber className="ss-full" precision={2} prefix="$" min={0} /></Form.Item>
        <Form.Item name="notes" label="Notes" className="bl-rem-header-wide"><Input maxLength={2000} placeholder="Optional" /></Form.Item>
      </Form>

      <div className="bl-row-spread">
        <Typography.Title level={5} className="bl-section-title">Claims</Typography.Title>
        <Select
          className="bl-rem-claim-pick" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder={payerId ? 'Add claim' : 'Select payer first'} disabled={!payerId} loading={open.isLoading || adding}
          onChange={(id: string | null) => { if (id) void addClaim(id); }} notFoundContent={open.isLoading ? 'Loading…' : 'No submitted claims'}
          options={(open.data ?? []).filter((c) => !claims.some((d) => d.claimId === c.id)).map((c) => ({ value: c.id, label: `${c.number} · ${label(c, 'member_id', '')} · ${formatDate(c.service_from)} · Balance ${money(c.balance)}` }))}
        />
      </div>
      {open.error && <Alert type="error" showIcon title="Could not load payer claims" description={errorText(open.error)} />}
      {!claims.length && <Typography.Text type="secondary">No claims added</Typography.Text>}

      {claims.map((claim) => (
        <section key={claim.claimId} className="bl-rem-claim" aria-label={`Claim ${claim.number}`}>
          <div className="bl-rem-claim-head">
            <span><Typography.Text strong>{claim.number}</Typography.Text> {claim.member && <Typography.Text type="secondary">{claim.member}</Typography.Text>}</span>
            <label className="bl-rem-field"><span className="bl-hint">Payer claim number</span><Input size="small" maxLength={50} value={claim.payerClaimNumber} onChange={(e) => setClaim(claim.claimId, { payerClaimNumber: e.target.value })} /></label>
            <label className="bl-rem-field"><span className="bl-hint">{claim.reversal ? 'Reversed on claim' : 'Paid on claim'}</span><InputNumber size="small" precision={2} prefix="$" min={claim.reversal ? undefined : 0} max={claim.reversal ? 0 : undefined} placeholder={claim.reversal ? '-0.00' : undefined} value={claim.received} onChange={(v) => setClaim(claim.claimId, { received: v })} /></label>
            <Tooltip title="Enter reversal amounts as negative numbers, as the payer prints them."><Checkbox checked={claim.reversal} onChange={(e) => setClaim(claim.claimId, { reversal: e.target.checked })}>Payment reversal</Checkbox></Tooltip>
            <Button size="small" disabled={claim.received === null} onClick={() => spread(claim)}>Allocate to lines</Button>
            <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove claim ${claim.number}`} onClick={() => setClaims((all) => all.filter((c) => c.claimId !== claim.claimId))} />
          </div>
          {claim.lines.map((line) => {
            const index = paidIndex++;
            const rest = unexplained(line);
            const set = (changes: Partial<LineDraft>) => setLine(claim.claimId, line.serviceLineId, (l) => ({ ...l, ...changes }));
            const setAdjustment = (key: number, changes: Partial<AdjustmentDraft>) => set({ adjustments: line.adjustments.map((a) => (a.key === key ? { ...a, ...changes } : a)) });
            return (
              <div className="bl-rem-entry" key={line.serviceLineId}>
                <div className="bl-rem-entry-what">
                  <Typography.Text strong>{line.number}</Typography.Text>
                  <span>{formatDate(line.date)} · <span className="bl-code">{line.code}</span></span>
                  <span className="bl-hint">Billed <Money value={line.billed} /></span>
                </div>
                <label className="bl-rem-field"><span className="bl-hint">Paid</span>
                  <InputNumber id={`bl-rem-paid-${index}`} precision={2} prefix="$" min={claim.reversal ? undefined : 0} max={claim.reversal ? 0 : undefined} value={line.paid} onChange={(v) => set({ paid: v })} onPressEnter={() => focusPaid(index + 1)} />
                </label>
                <label className="bl-rem-field"><span className="bl-hint">Allowed</span>
                  <InputNumber precision={2} prefix="$" min={0} value={line.allowed} onChange={(v) => set({ allowed: v })} />
                </label>
                <div className="bl-rem-entry-adjust">
                  <span className="bl-hint">Adjustments</span>
                  {line.adjustments.map((a) => (
                    <div className="bl-rem-adjust-row" key={a.key}>
                      <Select className="bl-rem-group" aria-label="Group code" value={a.group} onChange={(v) => setAdjustment(a.key, { group: v })} popupMatchSelectWidth={300} optionLabelProp="value" options={GROUPS.map((g) => ({ value: g, label: `${g}  ${groupWords(g)}` }))} />
                      <ReasonInput label="Reason code" value={a.reason} onChange={(v) => setAdjustment(a.key, { reason: v })} />
                      <InputNumber className="bl-rem-amount" aria-label="Adjustment amount" precision={2} prefix="$" value={a.amount} onChange={(v) => setAdjustment(a.key, { amount: v })} />
                      <Button type="text" icon={<DeleteOutlined />} aria-label="Remove adjustment" onClick={() => set({ adjustments: line.adjustments.filter((x) => x.key !== a.key) })} />
                    </div>
                  ))}
                  <div className="bl-row">
                    <Button size="small" icon={<PlusOutlined />} onClick={() => set({ adjustments: [...line.adjustments, { key: nextKey++, group: 'CO', reason: '', amount: rest > 0 ? rest : null }] })}>Add adjustment</Button>
                    {rest > 0 && line.paid !== null && <Button size="small" type="link" onClick={() => writeDown(claim.claimId, line)}>Apply remainder as CO-45</Button>}
                  </div>
                </div>
                <div className="bl-rem-entry-more">
                  <Checkbox checked={line.denied} onChange={(e) => set({ denied: e.target.checked, ...(e.target.checked ? { paid: 0 } : {}) })}>Denied</Checkbox>
                  <label className="bl-rem-field"><span className="bl-hint">Remark codes</span><Input maxLength={60} placeholder="N130 MA04" value={line.remarks} onChange={(e) => set({ remarks: e.target.value })} /></label>
                  {touched(line) && !claim.reversal && (rest === 0
                    ? <Tag color="green" variant="filled">Balanced</Tag>
                    : <Tooltip title="Billed less paid less adjustments"><Tag color="orange" variant="filled">{money(Math.abs(rest))} {rest > 0 ? 'unallocated' : 'over billed amount'}</Tag></Tooltip>)}
                </div>
              </div>
            );
          })}
        </section>
      ))}

      {claims.length > 0 && (
        <div className="bl-rem-total" role="status">
          <span>Entered <Money value={entered} strong /> of <Money value={total ?? 0} strong /> · {count(used.length, 'charge')}</span>
          {total !== null && total !== undefined && (left === 0
            ? <Tag color="green" variant="filled">Matches total</Tag>
            : <Tag color="orange" variant="filled">{left > 0 ? `${money(left)} remaining` : `${money(-left)} over total`}</Tag>)}
        </div>
      )}
      {error && <Alert type="error" showIcon title={error} />}
      {!batchItem && (
      <div>
        <Radio.Group
          aria-label="After saving" className="bl-rem-choice" value={postNow} onChange={(e) => setPostNow(Boolean(e.target.value))}
          options={[{ value: false, label: 'Save for review' }, { value: true, label: 'Save and post' }]}
        />
      </div>
      )}
      <div className="bl-row">
        <Button type="primary" loading={busy} disabled={!claims.length} onClick={() => void save()}>{batchItem ? 'Save claims' : postNow ? 'Save and post' : 'Save for review'}</Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}
