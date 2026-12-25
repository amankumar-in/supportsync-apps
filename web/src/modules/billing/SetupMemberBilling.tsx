// Member billing setup: off by default. What may be billed to a member, how they can pay, the limits of a plan, the statement's words and the sliding fee scales.
import { App, Button, Checkbox, Form, Input, InputNumber, Select, Switch } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { Fold, Section } from '../../ui/Page';
import { useBilling, useBillingRefresh } from './data';
import { BUCKET_LABEL, CLASS_LABEL, type MemberBillingSettings, type SettingsView } from './memberData';
import { FormError, Loaded, placeError, required } from './shared';
import { SetupPage } from './setupShared';
import { SlidingScales } from './SlidingFee';

export function SetupMemberBilling() {
  const { can } = useMeta(); const readOnly = !can('setup.agency');
  const query = useBilling<SettingsView>(['member-billing-settings'], '/member-billing/settings');
  return <SetupPage title="Member billing"><Loaded query={query} rows={8} title="Could not load member billing setup">{(data) => <SettingsForm data={data} readOnly={readOnly} />}</Loaded></SetupPage>;
}
function SettingsForm({ data, readOnly }: { data: SettingsView; readOnly: boolean }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const { refresh: refreshMeta } = useMeta(); const [form] = Form.useForm<MemberBillingSettings>(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const on = Form.useWatch('on', form) ?? data.settings.on; const links = Form.useWatch('payLinks', form) ?? data.settings.payLinks; const plans = Form.useWatch('memberPlans', form) ?? data.settings.memberPlans; const card = (Form.useWatch('processor', form) ?? data.settings.processor) !== 'none'; const disabled = readOnly || !data.can_edit;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null);
    try { await api('/api/billing/member-billing/settings', { method: 'PUT', json: { ...data.settings, ...v, payLinkName: v.payLinkName?.trim() ?? data.settings.payLinkName } }); refresh(); message.success(v.on ? 'Member billing is on' : 'Saved. Member billing is off.'); await refreshMeta(); } catch (e) { setError(placeError(form as never, e)); } finally { setBusy(false); }
  };
  const flip = (name: keyof MemberBillingSettings, words: string, off = !on, extra?: string) => <div className="bl-switch"><Form.Item name={name} valuePropName="checked" noStyle><Switch id={`mb-${name}`} disabled={disabled || off} /></Form.Item><label htmlFor={`mb-${name}`}>{words}{extra && <span className="bl-under">{extra}</span>}</label></div>;
  const amount = (name: keyof MemberBillingSettings, label: string, min = 0) => <Form.Item name={name} label={label} rules={[{ required: true, message: `${label} is required.` }]}><InputNumber className="ss-full" prefix="$" min={min} precision={2} /></Form.Item>;
  return (
    <div className="bl-setup-form">
      {readOnly && <p className="bl-dialog-about">{data.settings.on ? 'An administrator changes these settings.' : 'Member billing is off. An administrator turns it on here.'}</p>}
      <Form form={form} layout="vertical" disabled={disabled} initialValues={data.settings}>
        <Section title="Bill members">
          {flip('on', 'Member billing', false, 'Members are never billed for covered Medi-Cal services, regardless of these settings.')}
          {on && <Form.Item name="classes" label="What may be billed" rules={[{ required: true, type: 'array', min: 1, message: 'Choose at least one.' }]}><Checkbox.Group className="bl-check-col" options={data.classes.map((c) => ({ value: c, label: CLASS_LABEL[c] ?? c }))} /></Form.Item>}
        </Section>
        {on && <>
          <Section title="Card payments">
            <Form.Item name="processor" label="Processor" extra="Card and bank account numbers never reach SupportSync. Test mode moves no money." rules={[required('Processor')]}><Select className="bl-filter" options={[{ value: 'none', label: 'None' }, { value: 'test', label: 'Test processor' }]} /></Form.Item>
            {card && <>{flip('payLinks', 'Payment links by text', false, 'The page asks for the date of birth before it shows an amount.')}{links && <Form.Item name="payLinkName" label="Name in the text and on the page" extra="Choose one that says nothing about care." rules={[required('Name')]}><Input maxLength={60} /></Form.Item>}
              {flip('memberPlans', 'Members start payment plans on the member website')}
              <div className="bl-form-row">{amount('planMinPayment', 'Smallest payment of a plan', 0.01)}{amount('planMinTotal', 'Smallest balance for a plan')}</div><Form.Item name="planMaxMonths" label="Longest plan, in months" extra={plans ? undefined : 'These limits also apply to plans staff set up.'} rules={[{ required: true, message: 'Longest plan is required.' }]}><InputNumber min={1} max={60} precision={0} className="bl-filter" /></Form.Item></>}
          </Section>
          <Section title="Statements">
            <div className="bl-form-row"><Form.Item name="statementCycleDays" label="Days between statements" rules={[{ required: true, message: 'Days between statements is required.' }]}><InputNumber className="ss-full" min={1} max={120} precision={0} /></Form.Item>{amount('minimumBalance', 'Smallest balance for a statement')}</div>
            <Form.Item name="defaultMessage" label="Message" rules={[required('Message')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
            <Form.Item name="paymentOptions" label="How to pay" rules={[required('How to pay')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
            <Fold title="By age" summary={(() => { const n = data.buckets.filter((b) => data.settings.messages[b]?.trim()).length; return n ? `${n} of ${data.buckets.length} written` : 'The message above is used for every age'; })()}>{data.buckets.map((b) => <Form.Item key={b} name={['messages', b]} label={BUCKET_LABEL[b]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={600} /></Form.Item>)}</Fold>
          </Section>
        </>}
      </Form>
      <FormError>{error}</FormError>{!disabled && <Button type="primary" className="ss-gap-top" loading={busy} onClick={() => void save()}>Save</Button>}
      {data.settings.on && data.settings.classes.includes('sliding_fee') && <SlidingScales readOnly={readOnly} />}
    </div>
  );
}
