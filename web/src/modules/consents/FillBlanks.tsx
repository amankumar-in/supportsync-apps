// The blanks of a consent form, asked one by one with the sentence each stands in. What the agency's records say and our proposals stand there already.
import { Alert, App, Button, Form, Input, Modal, Typography } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { errorText } from '../clinical/api';
import { LANGUAGE_NAME, type FormLanguage, type FormView } from './data';

export function FillBlanks({ view, language, onClose }: { view: FormView; language: FormLanguage | null; onClose: () => void }) {
  return <Modal open={Boolean(language)} title={`Fill in the blanks${language === 'spanish' ? ` in ${LANGUAGE_NAME.spanish}` : ''}`} width={640} footer={null} onCancel={onClose} destroyOnHidden>{language && <Ask view={view} language={language} onClose={onClose} />}</Modal>;
}

function Ask({ view, language, onClose }: { view: FormView; language: FormLanguage; onClose: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm<{ answers: string[] }>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const blanks = view.blanks[language];
  const save = async (v: { answers: string[] }) => {
    setBusy(true); setProblem(null);
    try { await act('fill_consent_blanks', { form_key: view.form.key, language, answers: blanks.map((b, i) => ({ blank: b.blank, text: v.answers[i] ?? '' })) }); void message.success('Blanks filled in'); onClose(); }
    catch (e) { setProblem(errorText(e)); if (e instanceof ApiError) form.setFields(e.fields.map((f) => { const [name, i] = f.path.split('.'); return { name: [name, Number(i)] as never, errors: [f.message] }; })); } finally { setBusy(false); }
  };
  return (
    <Form form={form} layout="vertical" initialValues={{ answers: blanks.map((b) => b.start || undefined) }} onFinish={(v) => void save(v)}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {blanks.map((b, i) => (
        <Form.Item key={b.blank} name={['answers', i]} label={b.label} extra={b.line ? `“${b.line}”` : undefined} rules={[{ required: true, whitespace: true, message: `${b.label} is required.` }]}>
          {b.date ? <DateInput /> : <Input.TextArea lang={language === 'spanish' ? 'es' : undefined} autoSize={{ minRows: 1, maxRows: 6 }} maxLength={1000} />}
        </Form.Item>
      ))}
      {language === 'spanish' && <Typography.Paragraph type="secondary">Your translator checks these words together with the rest.</Typography.Paragraph>}
      <div className="l-flex l-g8 l-end"><Button onClick={onClose}>Cancel</Button><Button type="primary" htmlType="submit" loading={busy}>Save</Button></div>
    </Form>
  );
}
