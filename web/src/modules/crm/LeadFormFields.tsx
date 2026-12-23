// The questions of a public lead form, as the visitor sees them. The try-out of the form shows the same.
import { Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { DateInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';

export interface AskedQuestion { key: string; label: string; type: string; required: boolean; hidden: boolean; param?: string; showIf?: { key: string; value: string }; once?: boolean; options?: Array<{ value: string; label: string }> }
const COMPLETE: Record<string, string> = { last_name: 'family-name', company: 'organization', job_title: 'organization-title', phone: 'tel', email: 'email', zip: 'postal-code' };

function control(q: AskedQuestion) {
  const complete = COMPLETE[q.key];
  if (q.options && q.type === 'multipicklist') return <Checkbox.Group options={q.options} className="ss-check-column" />;
  if (q.options && !q.required && q.options.length <= 4) return <Select allowClear options={q.options} showSearch={false} />;
  if (q.options) return q.options.length <= 4 ? <Choose options={q.options} /> : <Select allowClear={!q.required} options={q.options} showSearch={searchBox(q.options.length)} />;
  if (q.type === 'textarea') return <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} />;
  if (q.type === 'date') return <DateInput />;
  if (q.type === 'number') return <InputNumber className="ss-full" />;
  return <Input maxLength={q.key === 'zip' ? 10 : 200} inputMode={q.type === 'phone' ? 'tel' : q.type === 'email' ? 'email' : q.key === 'zip' ? 'numeric' : undefined} autoComplete={complete} />;
}

/** Hooks into the form around it: a question that depends on an answer appears when that answer is chosen. */
export function LeadFormFields({ questions }: { questions: AskedQuestion[] }) {
  const form = Form.useFormInstance(); const answers = Form.useWatch([], form) as Record<string, unknown> | undefined;
  const visible = (q: AskedQuestion): boolean => { if (q.hidden) return false; if (!q.showIf) return true; const given = answers?.[q.showIf.key]; const parent = questions.find((x) => x.key === q.showIf!.key); return (!parent || visible(parent)) && (Array.isArray(given) ? given.includes(q.showIf.value) : given === q.showIf.value); };
  // One way to reach the person is needed, whichever they like. The server refuses a form without one.
  const reach = questions.filter((q) => ['phone', 'email'].includes(q.key) && visible(q)); const either = reach.length === 2 && !reach.some((q) => q.required);
  const missing = () => ({ validator: async () => { if (either && !reach.some((q) => String(form.getFieldValue(q.key) ?? '').trim())) throw new Error('Enter a phone number or an email.'); } });
  return (
    <>
      <Form.Item name="first_name" label="First name" rules={[{ required: true, whitespace: true, message: 'First name is required.' }]}><Input maxLength={100} autoComplete="given-name" /></Form.Item>
      {questions.filter(visible).map((q) => (
        <Form.Item key={q.key} name={q.key} required={either && reach.includes(q) ? true : undefined} dependencies={either && q === reach.at(-1) ? [reach[0]!.key] : undefined} label={q.type === 'boolean' ? undefined : either && q === reach[0] ? `${q.label} or ${reach[1]!.label.toLowerCase()}` : q.label} valuePropName={q.type === 'boolean' ? 'checked' : 'value'}
          rules={[...(either && q === reach.at(-1) ? [missing] : []), ...(q.required || (reach.length === 1 && q === reach[0]) ? [{ required: true, message: `${q.label} is required.` }] : []), ...(q.type === 'email' ? [{ type: 'email' as const, message: 'Enter a valid email address.' }] : [])]}>
          {q.type === 'boolean' ? <Checkbox>{q.label}</Checkbox> : control(q)}
        </Form.Item>
      ))}
    </>
  );
}
