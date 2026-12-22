// Recording one dose. "Given" and "Not given" are the two answers of a medication pass; each asks only what this order needs.
// Precedent: PointClickCare eMAR (Yes, or No with a reason).
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Form, Input, InputNumber, Modal, Radio, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { formatClock, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, PicklistInput } from '../../platform/FieldInput';
import { StepDialog } from '../compliance/StepDialog';
import { INJECTED, nameOf, READINGS, type Dose, type Person } from './types';

interface Container { id: string; number: string; name: string; strength: string | null; on_hand: string; unit: string; expires_on: string | null; storage: string | null; member_id: string | null }
export interface DoseTarget { order: RecordRow; due_at: string | null; member: string; mode: 'given' | 'not_given' | 'paper' }
const required = (label: string) => [{ required: true, message: `${label} is required.` }];

export function DoseDialog({ target, communityCare, canInject, onClose }: { target: DoseTarget; communityCare: boolean; canInject: boolean; onClose: () => void }) {
  const { picklist, option } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const { order: o, mode } = target; const prn = o.schedule === 'prn'; const paper = mode === 'paper'; const outcome = Form.useWatch('outcome', form) as string | undefined; const wasted = Form.useWatch('wasted', form) as number | null; const injection = INJECTED.includes(String(o.route));
  const q = useQuery({ queryKey: ['meds', 'containers', o.id], queryFn: () => api<{ containers: Container[]; staff: Person[] }>(`/api/meds/orders/${o.id}/containers`) });
  const taken = mode === 'given' || (paper && outcome === 'caregiver'); const controlled = Boolean(o.controlled_schedule); const labels = new Map((picklist('dose_outcome')?.options ?? []).map((x) => [x.value, x.label]));
  const choices = mode === 'given' ? [...(o.method === 'family' ? [] : injection && !canInject ? ['assisted'] : ['given', 'assisted']), 'away_taken'] : paper ? ['caregiver', 'refused', 'missed', 'held', 'other'] : ['refused', 'held', 'away', 'unavailable', 'missed', 'other'];
  const first = mode === 'given' ? (o.method === 'assisted' && choices.includes('assisted') ? 'assisted' : choices[0]) : paper ? 'caregiver' : undefined;
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await api('/api/meds/doses', { json: { ...v, order_id: o.id, due_at: target.due_at, paper } }); void message.success('Dose recorded'); onClose(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } finally { setBusy(false); }
  };
  const title = paper ? 'Enter from paper log' : mode === 'given' ? 'Record dose' : 'Dose not given'; const second = <Select showSearch={{ optionFilterProp: 'label' }} options={(q.data?.staff ?? []).map((p) => ({ value: p.id, label: p.name }))} />;
  return (
    <Modal open title={title} okText="Save" okButtonProps={{ loading: busy, disabled: !q.data }} onOk={() => form.submit()} onCancel={onClose} width={560}>
      <div className="rx-about"><strong>{nameOf(o)}</strong><div>{String(o.directions ?? '')}</div><Typography.Text type="secondary">{target.member}{target.due_at ? `. Due ${formatDateTime(target.due_at)}` : ''}</Typography.Text></div>
      {Boolean(o.instructions) && <Alert type="info" title={String(o.instructions)} className="ss-gap-bottom" />}{Boolean(o.hold_when) && mode === 'given' && <Alert type="warning" showIcon title={`Hold the dose when: ${String(o.hold_when)}`} className="ss-gap-bottom" />}
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {!q.data ? <Skeleton active /> : (
        <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v) => void save(v as Record<string, unknown>)} initialValues={{ outcome: first, at: paper ? target.due_at ?? undefined : undefined, supply_id: mode === 'given' ? q.data.containers[0]?.id : undefined }}>
          <Form.Item name="outcome" label={mode === 'not_given' ? 'Why' : 'How'} rules={required(mode === 'not_given' ? 'Why' : 'How')}><Radio.Group className="rx-choices" options={choices.map((value) => ({ value, label: labels.get(value) ?? value }))} /></Form.Item>
          {prn && taken && <Form.Item name="symptoms" label="Symptoms" rules={required('Symptoms')}><Input maxLength={500} placeholder={String(o.prn_symptoms ?? '')} /></Form.Item>}
          {prn && taken && communityCare && o.prn_ability === 'neither' && !paper && <><Form.Item name="prescriber_called_at" label="Prescriber contacted" rules={required('Prescriber contacted')}><DateInput showTime /></Form.Item><Form.Item name="prescriber_directions" label="Prescriber directions" rules={required('Prescriber directions')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item></>}
          {taken && !paper && ((o.check_before as string[] | null) ?? []).length > 0 && <div className="rx-readings">{((o.check_before as string[]) ?? []).flatMap((k) => READINGS[k] ?? []).map(([key, label, unit]) => <Form.Item key={key} name={['readings', key]} label={label} rules={required(label)}><InputNumber className="ss-full" min={0} suffix={unit} /></Form.Item>)}</div>}
          {taken && injection && !paper && <Form.Item name="site" label="Body site" rules={o.route === 'injection' ? required('Body site') : []}><PicklistInput picklist="med_site" /></Form.Item>}
          {(taken || controlled) && !paper && outcome !== 'away_taken' && (q.data.containers.length > 0 || controlled) && <Form.Item name="supply_id" label="Container" rules={controlled && taken ? required('Container') : []}><Select allowClear options={q.data.containers.map((x) => ({ value: x.id, label: `${x.number}, ${Number(x.on_hand)} left${x.expires_on ? `, expires ${formatDate(x.expires_on)}` : ''}${x.member_id ? '' : ', agency stock'}` }))} notFoundContent="No container has this medication" /></Form.Item>}
          {controlled && !paper && outcome !== 'away_taken' && <Form.Item name="wasted" label="Amount wasted"><InputNumber min={0} className="ss-full" /></Form.Item>}
          {!paper && ((o.two_person === true && taken) || (controlled && Number(wasted ?? 0) > 0)) && <Form.Item name="second_id" label="Second person" extra="They confirm it from their own sign-in." rules={required('Second person')}>{second}</Form.Item>}
          {paper && <Form.Item name="given_by_name" label="Given by" rules={required('Given by')}><Input maxLength={160} placeholder="Name on the log" /></Form.Item>}
          <Form.Item name="at" label="Time" rules={paper ? required('Time') : []} extra={paper ? undefined : 'Leave empty to use the current time.'}><DateInput showTime /></Form.Item>
          <Form.Item name="reason" label={taken ? 'Reason, if early, late or a different amount' : 'Reason'} rules={taken || outcome === 'away' || !outcome ? [] : required('Reason')}><Input maxLength={500} /></Form.Item>
          {taken && <Form.Item name="amount" label="Amount, if different"><InputNumber min={0} className="ss-full" placeholder={String(Number(o.dose_amount))} suffix={option('med_unit', o.dose_unit)?.label ?? ''} /></Form.Item>}
          {!taken && <><Form.Item name="notified" label="Who was told"><Input maxLength={200} /></Form.Item><Form.Item name="observed" label="What was observed"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item></>}
        </Form>
      )}
    </Modal>
  );
}

export const EffectDialog = ({ dose, name, onClose }: { dose: Dose; name: string; onClose: () => void }) => (
  <StepDialog step={{ label: 'Record effect', warning: null, asks: [{ key: 'effect', label: `Effect of ${name} at ${formatClock(dose.at)}`, type: 'picklist', picklist: 'dose_effect', required: true }, { key: 'note', label: 'Response', type: 'textarea', required: true }], run: async (v) => { await api(`/api/meds/doses/${dose.id}/effect`, { json: v }); } }} onClose={onClose} />
);
export const CorrectDialog = ({ dose, onClose }: { dose: Dose; onClose: () => void }) => (
  <StepDialog step={{ label: 'Mark as entered in error', danger: true, warning: 'The entry stays in the record, marked as an error. Record the dose again if it was given.', asks: [{ key: 'reason', label: 'Reason', type: 'textarea', required: true }], run: async (v) => { await api(`/api/meds/doses/${dose.id}/correct`, { json: v }); } }} onClose={onClose} />
);
