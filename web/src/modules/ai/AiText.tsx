// A long text field of a dialog with "Write with AI" beside its label. Without AI it is the same field with its label.
import { Form, Input } from 'antd';
import type { ComponentProps } from 'react';
import { WriteWithAi } from './WriteWithAi';

type Rules = ComponentProps<typeof Form.Item>['rules'];
type Writer = Pick<ComponentProps<typeof WriteWithAi>, 'place' | 'recordId' | 'memberId' | 'around' | 'canStartEmpty'>;
export function AiText({ name, label, rules, rows = [3, 8], max = 1000, placeholder, autoFocus, field = name, ...ai }: Writer & { name: string; label: string; rules?: Rules; rows?: [number, number]; max?: number; placeholder?: string; autoFocus?: boolean; /** What the server knows the field as. */ field?: string }) {
  const must = rules?.some((r) => typeof r === 'object' && r.required === true);
  return (
    <Form.Item noStyle dependencies={[name]}>{(form) => (
      <WriteWithAi {...ai} textOnly field={field} name={label} value={(form.getFieldValue(name) as string | undefined) ?? ''} onChange={(v) => { form.setFieldValue(name, v); void form.validateFields([name]).catch(() => undefined); }} label={<span className="ai-label">{label}{!must && <span className="ant-form-item-optional">(optional)</span>}</span>}>
        <Form.Item name={name} rules={rules}><Input.TextArea aria-label={label} autoFocus={autoFocus} autoSize={{ minRows: rows[0], maxRows: rows[1] }} maxLength={max} placeholder={placeholder} /></Form.Item>
      </WriteWithAi>
    )}</Form.Item>
  );
}
