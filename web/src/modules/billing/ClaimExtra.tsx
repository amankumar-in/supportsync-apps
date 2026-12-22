// Additional claim information: accident, illness and hospital dates, referral and program codes.
import { App, Alert, Button, Checkbox, Descriptions, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { errorText } from './shared';
import type { Claim } from './types';

const DATES: Array<[string, string]> = [['onset_date', 'Illness or injury date'], ['initial_treatment_date', 'First treatment date'], ['unable_from', 'Unable to work from'], ['unable_to', 'Unable to work to'], ['admitted_on', 'Hospital admission'], ['discharged_on', 'Hospital discharge']];
type Values = Record<string, string | boolean | null | undefined>;

export function ClaimExtraCard({ claim, canEdit }: { claim: Claim; canEdit: boolean }) {
  const { option } = useMeta();
  const [editing, setEditing] = useState(false);
  const c = claim as unknown as Values;
  const word = (list: string, v: unknown) => (typeof v === 'string' ? option(list, v)?.label ?? v : null);
  const items = [
    ['Related to', [word('claim_accident', c.accident_type), c.accident_state, c.accident_date ? formatDate(c.accident_date) : null].filter(Boolean).join(', ')], ...DATES.map(([k, l]) => [l, c[k] ? formatDate(c[k]) : '']),
    ['Referral number', c.referral_number], ['EPSDT', c.epsdt ? word('claim_epsdt_referral', c.epsdt_referral) ?? 'Yes' : ''], ['Special program', word('claim_special_program', c.special_program)], ['Note to the payer', c.claim_note],
  ].filter(([, v]) => v) as Array<[string, string]>;
  if (!items.length && !canEdit) return null;
  return (
    <section className="bl-extra">
      <div className="bl-row-spread"><strong>Additional information</strong>{canEdit && <Button size="small" onClick={() => setEditing(true)}>{items.length ? 'Edit' : 'Add'}</Button>}</div>
      {items.length ? <Descriptions size="small" column={{ xs: 1, md: 2, xl: 3 }} items={items.map(([label, children]) => ({ key: label, label, children }))} /> : <span className="bl-hint">None</span>}
      {editing && <ExtraDialog claim={claim} onClose={() => setEditing(false)} />}
    </section>
  );
}

function ExtraDialog({ claim, onClose }: { claim: Claim; onClose: () => void }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accident = Form.useWatch('accident_type', form); const epsdt = Form.useWatch('epsdt', form);
  const c = claim as unknown as Values;
  const opts = (k: string) => (picklist(k)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const keys = ['accident_type', 'accident_date', 'accident_state', ...DATES.map(([k]) => k), 'referral_number', 'epsdt', 'epsdt_referral', 'special_program', 'claim_note'];
  const initial = Object.fromEntries(keys.map((k) => [k, /_date$|_on$|^unable/.test(k) && c[k] ? String(c[k]).slice(0, 10) : c[k] ?? undefined]));
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true); setError(null);
    try { await act('save_claim_information', { claim_id: claim.id, ...Object.fromEntries(keys.filter((k) => k !== 'epsdt').map((k) => [k, v[k] === undefined || v[k] === '' ? null : typeof v[k] === 'string' ? String(v[k]).trim() : v[k]])), epsdt: v.epsdt === true }); void message.success('Claim saved'); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Additional information" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={640} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={initial} className="bl-extra-form">
        <Form.Item name="accident_type" label="Related to"><Select allowClear placeholder="Not an accident" options={opts('claim_accident')} /></Form.Item>
        {accident ? <Form.Item name="accident_date" label="Accident date" rules={[{ required: true, message: 'Accident date is required.' }]}><DateInput /></Form.Item> : <span />}
        {accident === 'auto' && <Form.Item name="accident_state" label="Accident state" normalize={(v?: string) => v?.toUpperCase()} rules={[{ required: true, pattern: /^[A-Z]{2}$/, message: 'Enter the two-letter state.' }]}><Input maxLength={2} /></Form.Item>}
        {DATES.map(([k, l]) => <Form.Item key={k} name={k} label={l}><DateInput /></Form.Item>)}
        <Form.Item name="referral_number" label="Referral number"><Input maxLength={50} /></Form.Item>
        <Form.Item name="special_program" label="Special program"><Select allowClear options={opts('claim_special_program')} /></Form.Item>
        <Form.Item name="epsdt" label="EPSDT" valuePropName="checked"><Checkbox>Services from an early screening visit</Checkbox></Form.Item>
        {epsdt ? <Form.Item name="epsdt_referral" label="EPSDT referral"><Select allowClear options={opts('claim_epsdt_referral')} /></Form.Item> : <span />}
        <Form.Item name="claim_note" label="Note to the payer" className="bl-extra-wide"><Input maxLength={80} showCount /></Form.Item>
      </Form>
    </Modal>
  );
}
