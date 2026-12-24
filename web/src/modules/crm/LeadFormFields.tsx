// The questions of a public lead form, as the visitor sees them. The try-out of the form shows the same.
import { Checkbox, Form, Input, InputNumber, Radio, Select } from 'antd';
import { BirthDate } from '../../platform/BirthDate';
import { DateInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { isRequired } from '../../lib/required';

export interface AskedQuestion { key: string; label: string; selfLabel?: string; otherLabel?: string; help?: string; type: string; required: boolean; hidden: boolean; param?: string; showIf?: { key: string; value: string | string[] }; once?: boolean; options?: Array<{ value: string; label: string }> }
const COMPLETE: Record<string, string> = { last_name: 'family-name', company: 'organization', job_title: 'organization-title', phone: 'tel', email: 'email', zip: 'postal-code' };

function control(q: AskedQuestion, lang: 'en' | 'es') {
  const complete = COMPLETE[q.key];
  if (q.options && q.type === 'multipicklist') return <Checkbox.Group options={q.options} className="ss-check-column" />;
  if (q.options && !q.required && q.options.length <= 4) return <Select allowClear options={q.options} showSearch={false} />;
  // Long answers do not fit side by side on a phone; they stand under each other.
  if (q.options && q.options.length <= 4 && q.options.reduce((n, o) => n + o.label.length, 0) > 30) return <Radio.Group options={q.options} className="ss-check-column" />;
  if (q.options) return q.options.length <= 4 ? <Choose options={q.options} /> : <Select allowClear={!q.required} options={q.options} showSearch={searchBox(q.options.length)} />;
  if (q.type === 'textarea') return <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} />;
  if (q.type === 'date') return /(^|_)(dob|date_of_birth)$/.test(q.key) ? <BirthDate lang={lang} /> : <DateInput />;
  if (q.type === 'number') return <InputNumber className="ss-full" />;
  return <Input maxLength={q.key === 'zip' ? 10 : 200} inputMode={q.type === 'phone' ? 'tel' : q.type === 'email' ? 'email' : q.key === 'zip' ? 'numeric' : undefined} autoComplete={complete} />;
}

/** Hooks into the form around it: a question that depends on an answer appears when that answer is chosen. */
export interface FormWords { lang: 'en' | 'es'; first: string; selfFirst?: string; otherFirst?: string; required: (label: string, choice?: boolean) => string }
const ENGLISH: FormWords = { lang: 'en', first: 'First name', required: isRequired };

export function LeadFormFields({ questions, words = ENGLISH }: { questions: AskedQuestion[]; words?: FormWords }) {
  const form = Form.useFormInstance(); const answers = Form.useWatch([], form) as Record<string, unknown> | undefined;
  const visible = (q: AskedQuestion): boolean => { if (q.hidden) return false; if (!q.showIf) return true; const given = answers?.[q.showIf.key]; const parent = questions.find((x) => x.key === q.showIf!.key); return (!parent || visible(parent)) && [q.showIf.value].flat().some((v) => (Array.isArray(given) ? given.includes(v) : given === v)); };
  // One way to reach the person is needed, whichever they like. The server refuses a form without one.
  const reach = questions.filter((q) => ['phone', 'email'].includes(q.key) && visible(q)); const either = reach.length === 2 && !reach.some((q) => q.required);
  const missing = () => ({ validator: async () => { if (either && !reach.some((q) => String(form.getFieldValue(q.key) ?? '').trim())) throw new Error('Enter a phone number or an email.'); } });
  // Who is filling out the form is asked before the first name, so that a person's two names stay together.
  const before = questions[0]?.key === 'sender' ? 1 : 0;
  // Once the sender says who they are, the questions speak to them, or about the other person.
  const sender = before ? (answers?.sender as string | undefined) : undefined; const to = <T,>(plain: T, self: T | undefined, other: T | undefined) => (!sender ? plain : ((sender === 'self' ? self : other) ?? plain));
  const firstLabel = to(words.first, words.selfFirst, words.otherFirst);
  const ask = (list: AskedQuestion[]) => list.filter(visible).map((q) => (
        <Form.Item key={q.key} name={q.key} required={either && reach.includes(q) ? true : undefined} dependencies={either && q === reach.at(-1) ? [reach[0]!.key] : undefined} label={q.type === 'boolean' ? undefined : either && q === reach[0] ? `${q.label} or ${reach[1]!.label.toLowerCase()}` : to(q.label, q.selfLabel, q.otherLabel)} valuePropName={q.type === 'boolean' ? 'checked' : 'value'} extra={q.help}
          rules={[...(either && q === reach.at(-1) ? [missing] : []), ...(q.required || (reach.length === 1 && q === reach[0]) ? [{ required: true, message: words.required(to(q.label, q.selfLabel, q.otherLabel), Boolean(q.options)) }] : []), ...(q.type === 'email' ? [{ type: 'email' as const, message: 'Enter a valid email address.' }] : [])]}>
          {q.type === 'boolean' ? <Checkbox>{q.label}</Checkbox> : control(q, words.lang)}
        </Form.Item>
      ));
  return (
    <>
      {ask(questions.slice(0, before))}
      <Form.Item name="first_name" label={firstLabel} rules={[{ required: true, whitespace: true, message: words.required(firstLabel) }]}><Input maxLength={100} autoComplete="given-name" /></Form.Item>
      {ask(questions.slice(before))}
    </>
  );
}
