// Setup: which comprehensive assessment opens for a member, the exceptions by health plan, and who signs as the clinician.
// Precedent, looked at on Mobbin on 2026-12-27: Zillow's listing choices (each answer a button with its words) and Gusto's default-with-exceptions tables. What is chosen is saved at once.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Radio, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { DateInput } from '../../../platform/FieldInput';
import { count, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { MoreActions, Nothing } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { TopicArt } from './TopicArt';
import '../../../styles/interview.css';

type Use = 'own' | 'plan' | 'ask'; type Says = 'not_needed' | 'preferred' | 'required';
interface PlanRow { id: string; name: string; forms: string[]; use: Use | null; says: Says | null; confirmed_by: string | null; confirmed_on: string | null }
interface Setup { default: Use; chosen: boolean; signers: string[]; may_change: boolean; plans: PlanRow[] }
const USES: Array<{ value: Use; label: string; art: string }> = [{ value: 'own', label: 'Our assessment', art: 'home' }, { value: 'plan', label: 'The health plan’s form', art: 'known' }, { value: 'ask', label: 'Staff choose each time', art: 'goals' }];
const SAYS: Record<Says, string> = { not_needed: 'Accepts ours', preferred: 'Prefers its own form', required: 'Requires its own form' };

export function WhichAssessment() {
  const { message } = App.useApp(); const client = useQueryClient(); const { picklist } = useMeta(); const q = useQuery({ queryKey: ['assessment-setup'], queryFn: () => act<Setup>('show_assessment_setup', {}) }); const [asking, setAsking] = useState<PlanRow | null>(null); const [signers, setSigners] = useState<string[] | null>(null);
  const save = async (input: Record<string, unknown>) => { try { await act('save_assessment_setup', input); void message.success('Saved'); } catch (e) { void message.error(errorText(e)); throw e; } finally { await client.invalidateQueries({ queryKey: ['assessment-setup'] }); void client.invalidateQueries({ queryKey: ['assessment-source'] }); } };
  const quiet = (input: Record<string, unknown>) => void save(input).catch(() => undefined);
  if (q.isLoading) return <Skeleton active />; const d = q.data; if (!d) return <Nothing title="This could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing>;
  const licenses = picklist('wf_override_license')?.options ?? [];
  const named = licenses.filter((o) => d.signers.includes(o.value)).map((o) => o.label);
  return (
    <div className="iv-which" data-saves-itself>
      <section><h2 id="iv-which">When an assessment starts, open</h2>
        <Radio.Group aria-labelledby="iv-which" className="iv-uses" disabled={!d.may_change} value={d.default} onChange={(e) => quiet({ default: e.target.value })}>{USES.map((u) => <Radio key={u.value} value={u.value}><TopicArt name={u.art} /><b>{u.label}</b></Radio>)}</Radio.Group></section>
      <section><h2>Health plans with a form of their own</h2>
        {!d.plans.length && <p className="l-quiet l-m0">No health plans</p>}
        <ul className="iv-plans">{d.plans.map((p) => (
          <li key={p.id}><div><strong>{p.name}</strong><span>{p.says ? `${SAYS[p.says]}: ${p.confirmed_by}, ${formatDate(p.confirmed_on)}` : 'Its answer is not confirmed'}</span></div>
            <Select aria-label={`Assessment for ${p.name}`} disabled={!d.may_change || p.says === 'required'} value={p.says === 'required' ? 'plan' : p.use ?? 'default'} onChange={(v) => quiet({ plan: { payer_id: p.id, use: v === 'default' ? null : v, says: p.says, confirmed_by: p.confirmed_by, confirmed_on: p.confirmed_on } })} options={[{ value: 'default', label: 'Same as above' }, ...USES.map(({ value, label }) => ({ value, label }))]} />
            {d.may_change && <MoreActions label={`Actions for ${p.name}`} items={[{ key: 'says', label: 'Record what the plan says', onClick: () => setAsking(p) }]} />}</li>))}</ul></section>
      <section><h2>Who signs as the clinician</h2>
        <ul className="iv-plans"><li className="is-text"><div><strong>{count(d.signers.length, 'license type')}</strong><span>{named.length > 4 ? `${named.slice(0, 3).join(', ')} and ${named.length - 3} more` : named.join(', ')}</span></div>{d.may_change && <Button onClick={() => setSigners(d.signers)}>Change</Button>}</li></ul></section>
      {signers && <Modal open title="Who signs as the clinician" okText="Save license types" okButtonProps={{ disabled: !signers.length }} onOk={() => save({ signers }).then(() => setSigners(null), () => undefined)} onCancel={() => setSigners(null)}>
        <Checkbox.Group aria-label="License types" className="iv-signers" value={signers} onChange={setSigners} options={licenses.map((o) => ({ value: o.value, label: o.label }))} /></Modal>}
      {asking && <WhatThePlanSays plan={asking} onClose={() => setAsking(null)} onSave={async (v) => { await save({ plan: { payer_id: asking.id, use: asking.use, ...v } }); setAsking(null); }} />}
    </div>
  );
}

function WhatThePlanSays({ plan, onClose, onSave }: { plan: PlanRow; onClose: () => void; onSave: (v: Record<string, unknown>) => Promise<void> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const ok = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); try { await onSave(v); } catch { /* told already */ } finally { setBusy(false); } };
  return (
    <Modal open title={`What ${plan.name} says`} okText="Save answer" confirmLoading={busy} onOk={() => void ok()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ says: plan.says, confirmed_by: plan.confirmed_by, confirmed_on: plan.confirmed_on }}>
        <Form.Item name="says" label="The plan" rules={[{ required: true, message: 'Choose what the plan says.' }]}><Radio.Group className="cl-stack-radio" options={(Object.keys(SAYS) as Says[]).map((value) => ({ value, label: SAYS[value] }))} /></Form.Item>
        <Form.Item name="confirmed_by" label="Who said so" rules={[{ required: true, message: 'Who said so is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="confirmed_on" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>
      </Form>
    </Modal>
  );
}
