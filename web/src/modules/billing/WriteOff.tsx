// Asking for a write-off. Nothing changes until a second person with write-off rights approves it.
import { Alert, App, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { billingPost, useBillingRefresh } from './data';
import { errorText, money } from './shared';

export interface WriteOffTarget { claimId?: string; serviceLineId?: string; label: string; balance: number | null }

export function WriteOffModal({ target, onClose }: { target: WriteOffTarget | null; onClose: () => void }) {
  const { picklist, can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm<{ reason: string; amount?: number | null; notes?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasons = (picklist('write_off_reason')?.options ?? []).filter((o) => o.active !== false);
  const close = () => { form.resetFields(); setError(null); onClose(); };
  const submit = async () => {
    if (!target) return;
    const values = await form.validateFields();
    setBusy(true); setError(null);
    try {
      const result = await billingPost<{ message: string }>('/write-offs', {
        ...(target.serviceLineId ? { serviceLineId: target.serviceLineId } : { claimId: target.claimId }),
        ...(values.amount ? { amount: values.amount } : {}), reason: values.reason, notes: values.notes?.trim() || null,
      });
      message.success(result.message);
      refresh(); close();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(target)} title={`Ask to write off ${target?.label ?? ''}`} okText="Send for approval" okButtonProps={{ loading: busy, disabled: !can('billing.post') }} onOk={() => void submit()} onCancel={close} destroyOnHidden>
      <Alert type="info" showIcon className="ss-gap-bottom" title="A second person decides" description={`The balance${target?.balance ? ` of ${money(target.balance)}` : ''} stays as it is until someone with write-off rights approves this request. The person who asks cannot approve it.`} />
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Choose a reason.' }]}>
          <Select showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a reason" options={reasons.map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item name="amount" label="Amount" extra="Leave empty to write off the whole balance.">
          <InputNumber className="ss-full" min={0.01} max={target?.balance ?? undefined} precision={2} prefix="$" placeholder={target?.balance ? String(target.balance) : undefined} />
        </Form.Item>
        <Form.Item name="notes" label="Note for the approver" rules={[{ required: true, whitespace: true, message: 'Say what was tried before asking.' }]}>
          <Input.TextArea rows={3} maxLength={1000} showCount placeholder="What was tried, and why the balance cannot be collected" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
