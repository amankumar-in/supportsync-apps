// Writes or changes an agency consent form in English. Changed wording needs a new approval; the server decides that.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Form, Input, InputNumber, Select, Switch, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useMeta } from '../../lib/meta';
import { ApiError } from '../../lib/api';
import { act } from '../cards/data';
import { errorText } from '../clinical/api';
import type { FormView } from './data';
import { MergeEditor } from '../documents/merge/MergeEditor';
import type { Group } from '../documents/merge/model';

/** The fields a consent form may print. */
const CONSENT_FIELDS: Group[] = [{ key: 'agency', label: 'Your agency', fields: [{ path: 'agency.name', label: 'Name' }, { path: 'agency.phone', label: 'Phone' }] }, { key: 'member', label: 'Member', fields: [{ path: 'member.full_name', label: 'Full name' }] }];

interface Values {
  name: string; consent_type: string; valid_months: number | null; body: string; summary?: string; what_it_means?: string; questions: Array<{ key?: string; text: string; answers: string[]; yes: number; consent_type?: string | null }>;
  check_question?: string; check_options?: string[]; check_answer?: string; verbal_allowed: boolean; verbal_script?: string; in_use: boolean;
}

function startValues(view: FormView | null): Partial<Values> {
  if (!view) return { questions: [], verbal_allowed: false, in_use: true };
  const { form } = view; const t = form.wording.english.texts;
  const options = Object.keys(t).filter((k) => k.startsWith('check_option_')).map((k) => t[k]!);
  return {
    name: t.title, consent_type: form.consent_type, valid_months: form.valid_months, body: t.body, summary: t.summary, what_it_means: t.what_it_means, questions: form.questions.map((q) => ({ ...q })),
    check_question: t.check_question, check_options: options, check_answer: form.check_answer === null ? undefined : options[form.check_answer], verbal_allowed: form.verbal_allowed, verbal_script: t.verbal_script, in_use: form.active,
  };
}

interface Props { open: boolean; view: FormView | null; onClose: () => void; onSaved: (key: string) => void }

/** Each opening gets a new form, so nothing typed and discarded comes back. `preserve={false}` is not used: it empties the questions. */
export function FormEditor(props: Props) {
  const [round, setRound] = useState(0);
  return <Editor key={round} {...props} onClosed={() => setRound((n) => n + 1)} />;
}

function Editor({ open, view, onClose, onSaved, onClosed }: Props & { onClosed: () => void }) {
  const { picklist } = useMeta();
  const { message, modal } = App.useApp();
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = useMemo(() => startValues(view), [view]);
  const checkOptions = Form.useWatch('check_options', form) ?? [];
  const verbal = Form.useWatch('verbal_allowed', form);
  const types = (picklist('consent_type')?.options ?? []).filter((o) => o.active !== false && !/^ascmi/.test(o.value)).map((o) => ({ value: o.value, label: o.label }));
  const save = async (v: Values) => {
    setBusy(true); setProblem(null);
    try {
      const saved = await act<FormView>('save_consent_form', { form_key: view?.form.key ?? null, ...v, valid_months: v.valid_months ?? null, questions: (v.questions ?? []).map((q) => ({ ...q, key: q.key ?? '', yes: q.yes ?? 0, consent_type: q.consent_type ?? null })) });
      void message.success('Consent form saved');
      onSaved(saved.form.key);
    } catch (e) {
      setProblem(errorText(e));
      if (e instanceof ApiError) form.setFields(e.fields.filter((f) => !f.path.includes('.')).map((f) => ({ name: f.path as keyof Values, errors: [f.message] })));
    } finally { setBusy(false); }
  };
  const close = () => { if (!form.isFieldsTouched()) { onClose(); return; } modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }); };
  return (
    <Drawer open={open} onClose={close} title={view ? 'Edit consent form' : 'New consent form'} size={760} rootClassName="ss-form-drawer" destroyOnHidden afterOpenChange={(shown) => { if (!shown) onClosed(); }}
      footer={<div className="cn-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save form</Button></div>}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" initialValues={start} onFinish={(v) => void save(v)} scrollToFirstError>
        <Form.Item name="name" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={160} /></Form.Item>
        <div className="cn-two">
          <Form.Item name="consent_type" label="Consent type" rules={[{ required: true, message: 'Consent type is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={types} /></Form.Item>
          <Form.Item name="valid_months" label="Consent ends after (months)" extra="Leave empty for no end date."><InputNumber min={1} max={120} precision={0} className="ss-full" /></Form.Item>
        </div>
        <Form.Item name="body" label="Text" rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><MergeEditor groups={CONSENT_FIELDS} label="Text" /></Form.Item>

        <Typography.Title level={5}>Questions on the form</Typography.Title>
        <Form.List name="questions">
          {(items, { add, remove }) => (
            <>
              {items.map((item) => (
                <div key={item.key} className="cn-question">
                  <div className="cn-question-main">
                    <Form.Item name={[item.name, 'key']} hidden><Input /></Form.Item>
                    <Form.Item name={[item.name, 'text']} label="Question" rules={[{ required: true, whitespace: true, message: 'Question is required.' }]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={1000} /></Form.Item>
                    <div className="cn-two">
                      <Form.Item name={[item.name, 'answers']} label="Answers" rules={[{ validator: (_, v: string[] | undefined) => ((v?.length ?? 0) >= 2 ? Promise.resolve() : Promise.reject(new Error('Enter at least two answers.'))) }]}><Select mode="tags" open={false} suffixIcon={null} placeholder="Type an answer and press Enter" /></Form.Item>
                      <Form.Item noStyle shouldUpdate>{() => <Form.Item name={[item.name, 'yes']} label="Answer that means yes"><Select options={((form.getFieldValue(['questions', item.name, 'answers']) as string[] | undefined) ?? []).map((a, i) => ({ value: i, label: a }))} /></Form.Item>}</Form.Item>
                    </div>
                    <Form.Item name={[item.name, 'consent_type']} label="Records a consent of its own" tooltip="Use this when one form asks for several consents."><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={types} /></Form.Item>
                  </div>
                  <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove question" onClick={() => remove(item.name)} />
                </div>
              ))}
              <Button icon={<PlusOutlined />} className="ss-gap-bottom" onClick={() => add({ text: '', answers: ['Yes', 'No'], yes: 0 })}>Add question</Button>
            </>
          )}
        </Form.List>

        <Typography.Title level={5}>Explanation before the form</Typography.Title>
        <Form.Item name="summary" label="Summary"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} /></Form.Item>
        <Form.Item name="what_it_means" label="What signing means"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} /></Form.Item>
        <Form.Item name="check_question" label="Comprehension question"><Input maxLength={300} /></Form.Item>
        <div className="cn-two">
          <Form.Item name="check_options" label="Answer options"><Select mode="tags" open={false} suffixIcon={null} placeholder="Type an option and press Enter" /></Form.Item>
          <Form.Item name="check_answer" label="Correct answer"><Select allowClear options={checkOptions.map((o) => ({ value: o, label: o }))} /></Form.Item>
        </div>

        <Form.Item name="verbal_allowed" label="Allow verbal consent" valuePropName="checked"><Switch /></Form.Item>
        {verbal && <Form.Item name="verbal_script" label="Verbal consent script" rules={[{ required: true, whitespace: true, message: 'Verbal consent script is required.' }]}><Input.TextArea autoSize={{ minRows: 4, maxRows: 12 }} maxLength={8000} /></Form.Item>}
        <Form.Item name="in_use" label="In use" valuePropName="checked"><Switch /></Form.Item>
      </Form>
    </Drawer>
  );
}
