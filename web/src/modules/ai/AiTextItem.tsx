// A long staff text field of a form, with “Write with AI” on its label row. With AI off, or for the member’s own words, it is a plain field.
import { Form, Input, type FormItemProps } from 'antd';
import { WriteWithAi } from './WriteWithAi';

interface Props { name: string; label: string; memberId?: string | null; rules?: FormItemProps['rules']; extra?: string; rows?: number; maxRows?: number; maxLength?: number }

export function AiTextItem({ name, label, memberId, rules, extra, rows = 2, maxRows = 6, maxLength }: Props) {
  const form = Form.useFormInstance(); const value = Form.useWatch(name, form) as string | undefined;
  // The label stands in the button's row, so it says "(optional)" here as the form's own labels do.
  const required = rules?.some((r) => typeof r === 'object' && r.required);
  return (
    <WriteWithAi place="form" memberId={memberId} field={name} name={label} value={value ?? ''} onChange={(v) => form.setFieldValue(name, v)} label={<span>{label}{!required && <span className="ai-optional"> (optional)</span>}</span>}>
      <Form.Item name={name} rules={rules} extra={extra}><Input.TextArea aria-label={label} autoSize={{ minRows: rows, maxRows }} maxLength={maxLength} /></Form.Item>
    </WriteWithAi>
  );
}
