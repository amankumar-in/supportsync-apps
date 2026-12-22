// Member billing setup: off by default; an administrator switches it on and chooses which kinds of balance may be billed.
import { Alert, App, Button, Card, Checkbox, Form, Input, InputNumber, Select, Switch, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useBilling, useBillingRefresh } from './data';
import { BUCKET_LABEL, CLASS_LABEL, type SettingsView } from './memberData';
import { errorText, Loaded } from './shared';

export function SetupMemberBilling({ readOnly }: { readOnly: boolean }) {
  const query = useBilling<SettingsView>(['member-billing-settings'], '/member-billing/settings');
  return <Loaded query={query} rows={8} title="Could not load member billing setup">{(data) => <SettingsForm data={data} readOnly={readOnly} />}</Loaded>;
}

function SettingsForm({ data, readOnly }: { data: SettingsView; readOnly: boolean }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const { refresh: refreshMeta } = useMeta();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const on = Form.useWatch('on', form) as boolean | undefined;
  useEffect(() => { form.setFieldsValue(data.settings); }, [data, form]);
  const disabled = readOnly || !data.can_edit;
  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true);
    try { await api('/api/billing/member-billing/settings', { method: 'PUT', json: v }); refresh(); void message.success(v.on ? 'Member billing is on' : 'Saved. Member billing is off'); await refreshMeta(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="bl-stack">
      <Alert type="warning" showIcon title="A Medi-Cal member is never billed" description="Whatever is chosen here, SupportSync refuses a balance, copay, fee or payment against a service for a member who had Medi-Cal on the date of service, and for any Medi-Cal program such as ECM or Community Supports. There is no way to switch that off." />
      <Form form={form} layout="vertical" requiredMark={false} disabled={disabled}>
        <Card size="small" title="Bill members">
          <div className="cln-switch-row"><Form.Item name="on" valuePropName="checked" noStyle><Switch id="mb-on" /></Form.Item><label htmlFor="mb-on">Member billing is on for this agency</label></div>
          <Typography.Paragraph type="secondary" className="bl-gap-top">While it is off, nothing can be billed to a member, no payment can be taken, and the Member accounts screen is hidden.</Typography.Paragraph>
          <Form.Item name="classes" label="What the agency bills to members" rules={[{ validator: async (_, v) => { if (on && !(v ?? []).length) throw new Error('Choose at least one, or leave member billing off'); } }]}>
            <Checkbox.Group className="bl-check-col" disabled={disabled || !on} options={data.classes.map((c) => ({ value: c, label: CLASS_LABEL[c] ?? c }))} />
          </Form.Item>
        </Card>
        <Card size="small" title="Card and bank payments" className="bl-gap-top">
          <Typography.Paragraph>No card processor is connected. Connecting one needs the agency’s own merchant account and agreement with a processor; SupportSync then keeps only the processor’s token, never a card or bank account number.</Typography.Paragraph>
          <Form.Item name="processor" label="Until then" extra="The test processor moves no money and asks for no card. It lets staff try pay links, the payment log, refunds, cards on file and payment plans. Every screen says it is a test.">
            <Select disabled={disabled || !on} options={[{ value: 'none', label: 'No card payments' }, { value: 'test', label: 'Test processor (no money moves)' }]} />
          </Form.Item>
        </Card>
        <Card size="small" title="Statements" className="bl-gap-top">
          <div className="bl-two">
            <Form.Item name="statementCycleDays" label="Days between statements for one member" extra="From 1 to 120." rules={[{ type: 'number', min: 1, max: 120, message: 'From 1 to 120' }]}><InputNumber className="ss-full" min={1} max={120} precision={0} /></Form.Item>
            <Form.Item name="minimumBalance" label="No statement below this balance"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
          </div>
          <Form.Item name="defaultMessage" label="Message on every statement"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
          <Typography.Paragraph type="secondary">A message by the age of the oldest unpaid charge. Where more than one applies, the oldest wins. Leave one empty to use the message above.</Typography.Paragraph>
          {data.buckets.map((b) => <Form.Item key={b} name={['messages', b]} label={BUCKET_LABEL[b]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={600} /></Form.Item>)}
          <Form.Item name="paymentOptions" label="How a member can pay" extra="Printed on statements, for example the office address, hours and phone number."><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
        </Card>
      </Form>
      {!disabled && <div><Button type="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}
    </div>
  );
}
