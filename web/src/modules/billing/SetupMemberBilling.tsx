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
    try { await api('/api/billing/member-billing/settings', { method: 'PUT', json: v }); refresh(); void message.success(v.on ? 'Member billing is on' : 'Saved · Member billing is off'); await refreshMeta(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="bl-stack">
      <Alert type="warning" showIcon title="Medi-Cal members can’t be billed" description="SupportSync blocks balances, copays, and fees for members with Medi-Cal on the date of service, and for Medi-Cal programs such as ECM and Community Supports. This can’t be turned off." />
      <Form form={form} layout="vertical" requiredMark={false} disabled={disabled}>
        <Card size="small" title="Bill members">
          <div className="cln-switch-row"><Form.Item name="on" valuePropName="checked" noStyle><Switch id="mb-on" /></Form.Item><label htmlFor="mb-on">Member billing</label></div>
          <Form.Item name="classes" label="Billable balance types" rules={[{ validator: async (_, v) => { if (on && !(v ?? []).length) throw new Error('Select at least one balance type.'); } }]}>
            <Checkbox.Group className="bl-check-col" disabled={disabled || !on} options={data.classes.map((c) => ({ value: c, label: CLASS_LABEL[c] ?? c }))} />
          </Form.Item>
        </Card>
        <Card size="small" title="Card and bank payments" className="bl-gap-top">
          <Typography.Paragraph>No card processor is connected. SupportSync stores only the processor token, never card or bank account numbers.</Typography.Paragraph>
          <Form.Item name="processor" label="Processor" extra="The test processor moves no money.">
            <Select disabled={disabled || !on} options={[{ value: 'none', label: 'None' }, { value: 'test', label: 'Test processor' }]} />
          </Form.Item>
        </Card>
        <Card size="small" title="Statements" className="bl-gap-top">
          <div className="bl-two">
            <Form.Item name="statementCycleDays" label="Statement cycle (days)" rules={[{ type: 'number', min: 1, max: 120, message: 'Enter a number from 1 to 120.' }]}><InputNumber className="ss-full" min={1} max={120} precision={0} /></Form.Item>
            <Form.Item name="minimumBalance" label="Minimum balance"><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>
          </div>
          <Form.Item name="defaultMessage" label="Default statement message"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
          <Typography.Paragraph type="secondary">Messages by aging bucket. A blank message uses the default.</Typography.Paragraph>
          {data.buckets.map((b) => <Form.Item key={b} name={['messages', b]} label={BUCKET_LABEL[b]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={600} /></Form.Item>)}
          <Form.Item name="paymentOptions" label="Payment instructions" extra="Printed on each statement"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
        </Card>
      </Form>
      {!disabled && <div><Button type="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}
    </div>
  );
}
