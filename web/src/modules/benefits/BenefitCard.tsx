// Community health worker, doula and asthma services of a member, on the Authorization place: how much of each limit is used, and the recommendations and plans of
// care behind them. Precedent: units used against units approved on an authorization (the card above it on the same place).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Modal, Progress, Radio } from 'antd';
import { useState } from 'react';
import { formatDate, formatMoney } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { Rows, type RowItem } from '../../ui/Cards';
import { MoreActions, Notice, Nothing, Panel, Status } from '../../ui/Page';
import '../../styles/benefits.css';
import '../../styles/member-money.css';

type Key = 'chw' | 'doula' | 'asthma'; type Kind = 'recommendation' | 'chw_plan' | 'doula_additional' | 'asthma_exception';
interface Meter { key: string; label: string; used: number; limit: number | null; money?: boolean; note?: string }
interface Proof { id: string; kind: Kind; basis: 'written' | 'standing'; provider: string | null; license: string | null; from: string; to: string | null; content: Record<string, string>; ended: string | null; ended_reason: string | null; by: string }
interface Benefit { benefit: Key; label: string; pregnancy_missing: boolean; prior: number; meters: Meter[]; recommended: boolean; evidence: Proof[] }
const KIND: Record<Kind, string> = { recommendation: 'Recommendation', chw_plan: 'Plan of care', doula_additional: 'More postpartum visits', asthma_exception: 'Exception to the remediation limit' };
const EXTRA: Record<Key, Kind> = { chw: 'chw_plan', doula: 'doula_additional', asthma: 'asthma_exception' };
const PLAN: Array<[string, string]> = [['condition', 'Condition'], ['other_providers', 'Other providers involved'], ['objectives', 'Measurable objectives'], ['services', 'Services'], ['frequency', 'Frequency'], ['duration', 'Duration']];
const PRIOR: Record<Key, string> = { chw: 'Units used this year', doula: 'Regular visits used in this pregnancy', asthma: 'Remediation paid so far' };
const lower = (t: string) => t[0]!.toLowerCase() + t.slice(1);
const dates = (t: string) => t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d));

export function BenefitCard({ memberId }: { memberId: string }) {
  const { message } = App.useApp(); const q = useQuery({ queryKey: ['member-benefits', memberId], queryFn: () => act<{ benefits: Benefit[]; can_edit: boolean }>('get_member_benefits', { member_id: memberId }) });
  const [adding, setAdding] = useState<{ benefit: Key; kind: Kind } | null>(null); const [prior, setPrior] = useState<Benefit | null>(null); const [ending, setEnding] = useState<Proof | null>(null); const [shown, setShown] = useState<Proof | null>(null);
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm(); const [priorForm] = Form.useForm(); const [endForm] = Form.useForm(); const basis = Form.useWatch('basis', form);
  const run = async (name: string, input: Record<string, unknown>, done: string) => { setBusy(true); setProblem(null); try { await act(name, input); void message.success(done); setAdding(null); setPrior(null); setEnding(null); await q.refetch(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  const add = (benefit: Key, kind: Kind) => { form.resetFields(); setProblem(null); setAdding({ benefit, kind }); };
  if (!q.data?.benefits.length) return q.error ? <Panel><Nothing title="Benefit limits could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Panel> : null;
  const edit = q.data.can_edit;
  /** What the plan would not pay for as it stands, one line each. */
  const lacks = (b: Benefit): RowItem[] => [
    ...(b.recommended ? [] : [{ key: 'none', icon: 'warning' as const, title: 'No recommendation from a licensed provider', note: 'The plan pays for these services only with one', actions: edit ? <Button size="small" onClick={() => add(b.benefit, 'recommendation')}>Add recommendation</Button> : undefined }]),
    ...(b.pregnancy_missing ? [{ key: 'pregnancy', icon: 'warning' as const, title: 'No pregnancy on file', note: 'Doula visits count for one pregnancy', to: memberAddress(memberId, 'health') }] : []),
  ];
  return (
    <div className="mm-stack plc-stack">
      {q.data.benefits.map((b) => (
        <Panel key={b.benefit} title={b.label} extra={edit && <MoreActions label={`Actions for ${b.label}`} items={[
          { key: 'recommendation', label: 'Add recommendation', onClick: () => add(b.benefit, 'recommendation') }, { key: 'extra', label: `Add ${lower(KIND[EXTRA[b.benefit]])}`, onClick: () => add(b.benefit, EXTRA[b.benefit]) },
          { key: 'prior', label: 'Record earlier use', onClick: () => { priorForm.setFieldsValue({ amount: b.prior || undefined, source: undefined }); setProblem(null); setPrior(b); } }]} />}>
          {lacks(b).length > 0 && <Rows label="What is missing" items={lacks(b)} />}
          <ul className="bf-meters">{b.meters.map((m) => { const over = m.limit !== null && m.used > m.limit; const part = m.limit ? Math.min(100, (m.used / m.limit) * 100) : 0; return (
            <li key={m.key} className="mm-units">
              {m.limit !== null && <Progress percent={part} strokeColor={over ? 'var(--ss-bad)' : 'var(--ss-ink)'} railColor="var(--ss-surface-sunken)" showInfo={false} aria-label={`${dates(m.label)}: ${m.used} of ${m.limit}`} />}
              <p>{dates(m.label)}<span className={over ? 'is-late' : undefined}>{m.money ? `${formatMoney(m.used)} of ${formatMoney(m.limit ?? 0)}` : m.limit === null ? m.used : `${m.used} of ${m.limit}`}</span></p>{m.note && <small>{m.note}</small>}
            </li>
          ); })}</ul>
          {b.prior > 0 && <p className="mm-line">Includes earlier use: {b.benefit === 'asthma' ? formatMoney(b.prior) : b.prior}</p>}
          {b.evidence.length > 0 && <Rows label="Recommendations and plans of care" items={b.evidence.map((e) => ({ key: e.id, icon: e.kind === 'chw_plan' ? 'target' : 'signature', tone: 'none', title: KIND[e.kind], note: [e.basis === 'standing' ? 'Statewide standing recommendation' : `${e.provider}${e.license ? `, ${e.license}` : ''}`, e.to ? `${formatDate(e.from)} to ${formatDate(e.to)}` : `From ${formatDate(e.from)}`, e.ended_reason].filter(Boolean).join(' · '),
            end: e.ended ? <Status tone="none">Ended</Status> : undefined, ...(e.kind === 'chw_plan' ? { onClick: () => setShown(e) } : {}), actions: edit && !e.ended ? <Button size="small" type="text" onClick={() => { endForm.resetFields(); setProblem(null); setEnding(e); }}>End</Button> : undefined }))} />}
        </Panel>
      ))}
      <Drawer open={Boolean(adding)} title={adding ? `Add ${lower(KIND[adding.kind])}` : ''} size={640} className="ss-form-drawer" onClose={() => setAdding(null)} destroyOnHidden
        footer={<div className="ss-drawer-footer"><Button onClick={() => setAdding(null)}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></div>}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={form} layout="vertical" initialValues={{ basis: 'written' }} onFinish={(v) => adding && void run('record_benefit_evidence', { member_id: memberId, ...adding, basis: v.basis ?? 'written', provider_name: v.provider_name ?? null, provider_license: v.provider_license || null, starts_on: v.starts_on, ends_on: v.ends_on || null, content: v.content ?? null }, 'Saved')}>
          {adding?.kind === 'recommendation' && adding.benefit !== 'asthma' && <Form.Item name="basis" label="Type"><Radio.Group options={[{ value: 'written', label: 'Recommendation on file for this member' }, { value: 'standing', label: 'Statewide standing recommendation' }]} /></Form.Item>}
          {(basis !== 'standing' || adding?.kind !== 'recommendation') && <><Form.Item name="provider_name" label={adding?.kind === 'asthma_exception' ? 'Approved by' : 'Licensed provider'} rules={[{ required: true, whitespace: true, message: `${adding?.kind === 'asthma_exception' ? 'Approved by' : 'Licensed provider'} is required.` }]}><Input maxLength={200} /></Form.Item>
            <Form.Item name="provider_license" label={adding?.kind === 'asthma_exception' ? 'Plan reference' : 'License or NPI'}><Input maxLength={60} /></Form.Item></>}
          <div className="bf-two"><Form.Item name="starts_on" label="Start date" rules={[{ required: true, message: 'Start date is required.' }]}><DateInput /></Form.Item><Form.Item name="ends_on" label="End date"><DateInput /></Form.Item></div>
          {adding?.kind === 'asthma_exception' && <Form.Item name={['content', 'change']} label="Significant change in condition" rules={[{ required: true, whitespace: true, message: 'Significant change in condition is required.' }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} /></Form.Item>}
          {adding?.kind === 'chw_plan' && PLAN.map(([k, l]) => <Form.Item key={k} name={['content', k]} label={l} rules={[{ required: true, whitespace: true, message: `${l} is required.` }]}><Input.TextArea autoSize={{ minRows: k === 'frequency' || k === 'duration' ? 1 : 2, maxRows: 8 }} maxLength={4000} /></Form.Item>)}
        </Form>
      </Drawer>
      <Modal open={Boolean(prior)} title="Record earlier use" okText="Save" confirmLoading={busy} onCancel={() => setPrior(null)} onOk={() => priorForm.submit()} destroyOnHidden>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={priorForm} layout="vertical" onFinish={(v) => prior && void run('record_prior_benefit_use', { member_id: memberId, benefit: prior.benefit, amount: v.amount, source: v.source }, 'Earlier use saved')}>
          <Form.Item name="amount" label={prior ? PRIOR[prior.benefit] : ''} rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0} max={100000} precision={prior?.benefit === 'asthma' ? 2 : 0} prefix={prior?.benefit === 'asthma' ? '$' : undefined} className="ss-full" /></Form.Item>
          <Form.Item name="source" label="Source" rules={[{ required: true, whitespace: true, min: 3, message: 'Source is required.' }]}><Input maxLength={300} placeholder="Plan, other provider or member" /></Form.Item>
        </Form>
      </Modal>
      <Modal open={Boolean(ending)} title={ending ? `End ${KIND[ending.kind].toLowerCase()}` : ''} okText="End" confirmLoading={busy} onCancel={() => setEnding(null)} onOk={() => endForm.submit()} destroyOnHidden>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={endForm} layout="vertical" onFinish={(v) => ending && void run('end_benefit_evidence', { id: ending.id, reason: v.reason }, 'Ended')}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></Form>
      </Modal>
      <Modal open={Boolean(shown)} title="Plan of care" footer={null} onCancel={() => setShown(null)}>{shown && <dl className="bf-plan l-grid l-g12 l-m0">{PLAN.map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{shown.content[k]}</dd></div>)}</dl>}</Modal>
    </div>
  );
}
