// Community health worker, doula and asthma services on the member's case: how much of each limit is used, and the recommendations and plans of
// care behind them. Precedent: units used against units approved on an authorization (the panel above it on the same tab).
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Dropdown, Form, Input, InputNumber, Modal, Progress, Radio, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { formatDate, formatMoney } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import '../../styles/benefits.css';

type Key = 'chw' | 'doula' | 'asthma'; type Kind = 'recommendation' | 'chw_plan' | 'doula_additional' | 'asthma_exception';
interface Meter { key: string; label: string; used: number; limit: number | null; money?: boolean; note?: string }
interface Proof { id: string; kind: Kind; basis: 'written' | 'standing'; provider: string | null; license: string | null; from: string; to: string | null; content: Record<string, string>; ended: string | null; ended_reason: string | null; by: string }
interface Benefit { benefit: Key; label: string; pregnancy_missing: boolean; prior: number; meters: Meter[]; recommended: boolean; evidence: Proof[] }
const KIND: Record<Kind, string> = { recommendation: 'Recommendation', chw_plan: 'Plan of care', doula_additional: 'More postpartum visits', asthma_exception: 'Exception to the remediation limit' };
const EXTRA: Record<Key, Kind> = { chw: 'chw_plan', doula: 'doula_additional', asthma: 'asthma_exception' };
const PLAN: Array<[string, string]> = [['condition', 'Condition'], ['other_providers', 'Other providers involved'], ['objectives', 'Measurable objectives'], ['services', 'Services'], ['frequency', 'Frequency'], ['duration', 'Duration']];
const PRIOR: Record<Key, string> = { chw: 'Units used this year', doula: 'Regular visits used in this pregnancy', asthma: 'Remediation paid so far' };
const dates = (t: string) => t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d));

export function BenefitCard({ memberId }: { memberId: string }) {
  const { message } = App.useApp(); const q = useQuery({ queryKey: ['member-benefits', memberId], queryFn: () => act<{ benefits: Benefit[]; can_edit: boolean }>('get_member_benefits', { member_id: memberId }) });
  const [adding, setAdding] = useState<{ benefit: Key; kind: Kind } | null>(null); const [prior, setPrior] = useState<Benefit | null>(null); const [ending, setEnding] = useState<Proof | null>(null); const [shown, setShown] = useState<Proof | null>(null);
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm(); const [priorForm] = Form.useForm(); const [endForm] = Form.useForm(); const basis = Form.useWatch('basis', form);
  const run = async (name: string, input: Record<string, unknown>, done: string) => { setBusy(true); setProblem(null); try { await act(name, input); void message.success(done); setAdding(null); setPrior(null); setEnding(null); await q.refetch(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  const add = (benefit: Key, kind: Kind) => { form.resetFields(); setProblem(null); setAdding({ benefit, kind }); };
  if (!q.data?.benefits.length) return q.error ? <Alert type="error" showIcon title="Benefit limits could not be loaded." /> : null;
  const edit = q.data.can_edit;
  return (
    <>
      {q.data.benefits.map((b) => (
        <section key={b.benefit} className="bf-card" aria-label={b.label}>
          <header className="bf-head">
            <Typography.Title level={5}>{b.label}</Typography.Title>
            {edit && <Space wrap>{!b.recommended && <Button type="primary" size="small" onClick={() => add(b.benefit, 'recommendation')}>Add recommendation</Button>}
              <Dropdown trigger={['click']} menu={{ items: [...(b.recommended ? [{ key: 'recommendation', label: 'Add recommendation' }] : []), { key: EXTRA[b.benefit], label: `Add ${KIND[EXTRA[b.benefit]][0]!.toLowerCase()}${KIND[EXTRA[b.benefit]].slice(1)}` }, { key: 'prior', label: 'Record earlier use' }], onClick: ({ key }) => { if (key === 'prior') { priorForm.setFieldsValue({ amount: b.prior || undefined, source: undefined }); setProblem(null); setPrior(b); } else add(b.benefit, key as Kind); } }}><Button size="small">More</Button></Dropdown></Space>}
          </header>
          {!b.recommended && <Alert type="warning" showIcon title="No recommendation from a licensed provider" />}
          {b.pregnancy_missing && <Alert type="warning" showIcon title="No pregnancy on file. Doula visits count for one pregnancy." />}
          <ul className="bf-meters">{b.meters.map((m) => (
            <li key={m.key}><span>{dates(m.label)}</span><strong className={m.limit !== null && m.used > m.limit ? 'bf-over' : ''}>{m.money ? `${formatMoney(m.used)} of ${formatMoney(m.limit ?? 0)}` : m.limit === null ? m.used : `${m.used} of ${m.limit}`}</strong>
              {m.limit !== null && <Progress percent={Math.min(100, Math.round((m.used / m.limit) * 100))} showInfo={false} size="small" status={m.used > m.limit ? 'exception' : 'normal'} aria-label={m.label} />}{m.note && <Typography.Text type="secondary">{m.note}</Typography.Text>}</li>
          ))}</ul>
          {b.prior > 0 && <Typography.Text type="secondary">Includes earlier use: {b.benefit === 'asthma' ? formatMoney(b.prior) : b.prior}</Typography.Text>}
          {b.evidence.length > 0 && <ul className="bf-proof">{b.evidence.map((e) => (
            <li key={e.id}><div><strong>{KIND[e.kind]}</strong>{e.ended && <Tag variant="filled" className="bf-tag">Ended</Tag>}<br /><Typography.Text type="secondary">{e.basis === 'standing' ? 'Statewide standing recommendation' : `${e.provider}${e.license ? `, ${e.license}` : ''}`} · {e.to ? `${formatDate(e.from)} to ${formatDate(e.to)}` : `from ${formatDate(e.from)}`}{e.ended_reason ? ` · ${e.ended_reason}` : ''}</Typography.Text></div>
              <Space>{e.kind === 'chw_plan' && <Button size="small" type="link" onClick={() => setShown(e)}>Read plan</Button>}{edit && !e.ended && <Button size="small" type="link" onClick={() => { endForm.resetFields(); setProblem(null); setEnding(e); }}>End</Button>}</Space></li>
          ))}</ul>}
        </section>
      ))}
      <Drawer open={Boolean(adding)} title={adding ? `Add ${KIND[adding.kind][0]!.toLowerCase()}${KIND[adding.kind].slice(1)}` : ''} size={520} className="ss-form-drawer" onClose={() => setAdding(null)} destroyOnHidden
        footer={<div className="bf-foot"><Button onClick={() => setAdding(null)}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></div>}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form form={form} layout="vertical" requiredMark={false} initialValues={{ basis: 'written' }} onFinish={(v) => adding && void run('record_benefit_evidence', { member_id: memberId, ...adding, basis: v.basis ?? 'written', provider_name: v.provider_name ?? null, provider_license: v.provider_license || null, starts_on: v.starts_on, ends_on: v.ends_on || null, content: v.content ?? null }, 'Saved')}>
          {adding?.kind === 'recommendation' && adding.benefit !== 'asthma' && <Form.Item name="basis" label="Type"><Radio.Group options={[{ value: 'written', label: 'Written for this member' }, { value: 'standing', label: 'Statewide standing recommendation' }]} /></Form.Item>}
          {(basis !== 'standing' || adding?.kind !== 'recommendation') && <><Form.Item name="provider_name" label={adding?.kind === 'asthma_exception' ? 'Approved by' : 'Licensed provider'} rules={[{ required: true, whitespace: true, message: `${adding?.kind === 'asthma_exception' ? 'Approved by' : 'Licensed provider'} is required.` }]}><Input maxLength={200} /></Form.Item>
            <Form.Item name="provider_license" label={adding?.kind === 'asthma_exception' ? 'Plan reference (optional)' : 'License or NPI (optional)'}><Input maxLength={60} /></Form.Item></>}
          <div className="bf-two"><Form.Item name="starts_on" label="Start date" rules={[{ required: true, message: 'Start date is required.' }]}><DateInput /></Form.Item><Form.Item name="ends_on" label="End date (optional)"><DateInput /></Form.Item></div>
          {adding?.kind === 'chw_plan' && PLAN.map(([k, l]) => <Form.Item key={k} name={['content', k]} label={l} rules={[{ required: true, whitespace: true, message: `${l} is required.` }]}><Input.TextArea autoSize={{ minRows: k === 'frequency' || k === 'duration' ? 1 : 2, maxRows: 8 }} maxLength={4000} /></Form.Item>)}
        </Form>
      </Drawer>
      <Modal open={Boolean(prior)} title="Record earlier use" okText="Save" confirmLoading={busy} onCancel={() => setPrior(null)} onOk={() => priorForm.submit()} destroyOnHidden>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form form={priorForm} layout="vertical" requiredMark={false} onFinish={(v) => prior && void run('record_prior_benefit_use', { member_id: memberId, benefit: prior.benefit, amount: v.amount, source: v.source }, 'Earlier use saved')}>
          <Form.Item name="amount" label={prior ? PRIOR[prior.benefit] : ''} rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0} max={100000} precision={prior?.benefit === 'asthma' ? 2 : 0} prefix={prior?.benefit === 'asthma' ? '$' : undefined} className="ss-full" /></Form.Item>
          <Form.Item name="source" label="Source" rules={[{ required: true, whitespace: true, min: 3, message: 'Source is required.' }]}><Input maxLength={300} placeholder="Plan, other provider or member" /></Form.Item>
        </Form>
      </Modal>
      <Modal open={Boolean(ending)} title={ending ? `End ${KIND[ending.kind].toLowerCase()}` : ''} okText="End" confirmLoading={busy} onCancel={() => setEnding(null)} onOk={() => endForm.submit()} destroyOnHidden>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form form={endForm} layout="vertical" requiredMark={false} onFinish={(v) => ending && void run('end_benefit_evidence', { id: ending.id, reason: v.reason }, 'Ended')}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></Form>
      </Modal>
      <Modal open={Boolean(shown)} title="Plan of care" footer={null} onCancel={() => setShown(null)}>{shown && <dl className="bf-plan">{PLAN.map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{shown.content[k]}</dd></div>)}</dl>}</Modal>
    </>
  );
}
