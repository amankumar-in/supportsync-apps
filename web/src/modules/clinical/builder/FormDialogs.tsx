// Dialogs shared by the form library and the builder: new form, copy, import, licence, wording.
import { UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, Modal, Select, Typography, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { cPost, errorText, type FormDetail, type FormRow } from '../api';
import { checkDefinition, tr, type FormDefinition } from '../forms-eval';
import { CATEGORY_LABELS, toKey } from './defs';

const CATEGORY_OPTIONS = [['note_template', 'Note template'], ['instrument', 'Screening tool'], ['assessment', 'Assessment'], ['consent', 'Consent'], ['intake', 'Intake'], ['other', 'Other']].map(([value, label]) => ({ value: value!, label: label! }));

function readDefinition(source: string): { definition?: FormDefinition; problems: string[] } {
  if (!source.trim()) return { problems: [] };
  let parsed: unknown;
  try { parsed = JSON.parse(source); } catch { return { problems: ['This is not a form file. It should be the file saved with “Export”.'] }; }
  const candidate = (parsed as { definition?: unknown }).definition ?? parsed;
  const definition = candidate as FormDefinition;
  if (!definition || typeof definition !== 'object' || definition.schema !== 1 || !Array.isArray(definition.pages)) return { problems: ['This file does not hold a form this version understands.'] };
  return { definition, problems: checkDefinition({ ...definition, key: /^[a-z][a-z0-9_]*$/.test(definition.key ?? '') ? definition.key : 'imported' }) };
}

/** Creates a form: empty, as a copy of another form, or from an exported file. */
export function NewFormModal({ open, onClose, onCreated, copyFrom, importing, defaultCategory }: { open: boolean; onClose: () => void; onCreated: (detail: FormDetail) => void; copyFrom?: FormRow | null; importing?: boolean; defaultCategory?: string }) {
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const [form] = Form.useForm();
  const [keyEdited, setKeyEdited] = useState(false);
  const [source, setSource] = useState('');
  const [saving, setSaving] = useState(false);
  const category = Form.useWatch('category', form);
  const read = importing ? readDefinition(source) : { problems: [] as string[] };
  useEffect(() => {
    if (!open) return;
    setKeyEdited(false); setSource('');
    form.resetFields();
    form.setFieldsValue(copyFrom ? { name: `${copyFrom.name} (our version)`, key: toKey(`${copyFrom.key}_custom`, 'form'), category: copyFrom.category, note_types: copyFrom.note_types ?? [] } : { category: defaultCategory && CATEGORY_LABELS[defaultCategory] ? defaultCategory : 'other', note_types: [] });
  }, [open, copyFrom, defaultCategory, form]);
  const loadSource = (value: string) => {
    setSource(value);
    const { definition } = readDefinition(value);
    if (definition && !form.getFieldValue('name')) { const name = tr(definition.title); form.setFieldsValue({ name, key: toKey(definition.key || name, 'form') }); }
  };
  const submit = async (values: { name: string; key: string; category: string; description?: string; note_types?: string[] }) => {
    if (importing && (!read.definition || read.problems.length)) return;
    setSaving(true);
    try {
      const detail = await cPost<FormDetail>('/forms', {
        key: values.key, name: values.name, category: values.category, description: values.description || undefined, note_types: values.category === 'note_template' ? values.note_types ?? [] : [],
        ...(copyFrom ? { copyFromId: copyFrom.id } : {}), ...(importing && read.definition ? { definition: { ...read.definition, key: values.key, title: values.name } } : {}),
      });
      message.success(copyFrom ? 'Copy made. It is yours to change.' : 'Form created.');
      onCreated(detail);
    } catch (e) { message.error(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title={copyFrom ? `Make a copy of “${copyFrom.name}”` : importing ? 'Bring in a form from a file' : 'New form'} open={open} onCancel={onClose} okText={copyFrom ? 'Make the copy' : importing ? 'Bring it in' : 'Create'} confirmLoading={saving} okButtonProps={{ disabled: importing && (!read.definition || read.problems.length > 0) }} onOk={() => form.submit()} destroyOnHidden>
      {copyFrom?.locked_content && <Alert type="info" showIcon className="clb-gap-bottom" title="The copy is your agency’s own form." description="Its wording can be changed, so it is no longer the published standard tool. Scores from the copy are kept apart from scores of the standard form." />}
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(values) => void submit(values)}>
        {importing && (
          <Form.Item label="Form file" required help={read.definition && !read.problems.length ? `Found “${tr(read.definition.title)}” with ${read.definition.pages.reduce((n, p) => n + p.sections.reduce((m, s) => m + s.fields.length, 0), 0)} questions.` : undefined}>
            <Upload accept=".json,application/json" showUploadList={false} beforeUpload={(file) => { void file.text().then(loadSource); return false; }}><Button icon={<UploadOutlined />}>Choose a file</Button></Upload>
            <Input.TextArea className="clb-gap-top clb-mono" aria-label="Or paste the contents of the file" rows={5} placeholder="Or paste the contents of an exported form file here" value={source} onChange={(e) => loadSource(e.target.value)} />
            {read.problems.length > 0 && <Alert type="error" showIcon className="clb-gap-top" title="This file cannot be brought in yet" description={<ul className="clb-list">{read.problems.slice(0, 6).map((p) => <li key={p}>{p}</li>)}</ul>} />}
          </Form.Item>
        )}
        <Form.Item name="name" label="Form name" rules={[{ required: true, message: 'Give the form a name.' }]}>
          <Input autoFocus={!importing} maxLength={120} onChange={(e) => { if (!keyEdited) form.setFieldsValue({ key: toKey(e.target.value, 'form') }); }} />
        </Form.Item>
        <Form.Item name="key" label="Short name" extra="Used in reports and exports. Lowercase letters, numbers and underscores. It cannot change after the form is published." rules={[{ required: true, message: 'Enter a short name.' }, { pattern: /^[a-z][a-z0-9_]*$/, message: 'Start with a letter; use lowercase letters, numbers and underscores.' }]}>
          <Input maxLength={60} className="clb-mono" onChange={() => setKeyEdited(true)} />
        </Form.Item>
        <Form.Item name="category" label="Kind of form" rules={[{ required: true }]}><Select options={CATEGORY_OPTIONS} /></Form.Item>
        {category === 'note_template' && (
          <Form.Item name="note_types" label="Offer this template for these kinds of note" extra="Leave empty to offer it for every kind of note.">
            <Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={(picklist('note_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
          </Form.Item>
        )}
        {!copyFrom && <Form.Item name="description" label="What it is for"><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} /></Form.Item>}
      </Form>
    </Modal>
  );
}

/** Records that a person checked the licence terms before the form is used with members. */
export function LicenseModal({ form, onClose, onDone }: { form: FormRow | null; onClose: () => void; onDone: (detail: FormDetail) => void }) {
  const { message } = App.useApp();
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => setReference(''), [form]);
  const save = async () => {
    if (!form) return;
    setSaving(true);
    try { onDone(await cPost<FormDetail>(`/forms/${form.id}/confirm-license`, { reference })); message.success('Licence recorded.'); }
    catch (e) { message.error(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title={form ? `Confirm the licence for “${form.name}”` : ''} open={Boolean(form)} onCancel={onClose} okText="I have checked the terms" confirmLoading={saving} okButtonProps={{ disabled: reference.trim().length < 3 }} onOk={() => void save()} destroyOnHidden>
      {form && (
        <div className="cl-stack-sm">
          {form.source_name && <div><Typography.Text type="secondary">Source</Typography.Text><div>{form.source_name}{form.source_edition ? `, ${form.source_edition}` : ''}</div></div>}
          <div><Typography.Text type="secondary">Terms and credit</Typography.Text><div className="cl-pre">{form.license_note || 'No terms are recorded for this form.'}</div></div>
          <label className="clb-row"><span className="clb-row-label">Where your agency’s licence or permission is recorded</span>
            <Input autoFocus maxLength={250} placeholder="For example: permission letter dated 3/4/2026, in the compliance folder" value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <Typography.Text type="secondary" className="cl-small">Your name and today’s date are stored with this confirmation.</Typography.Text>
        </div>
      )}
    </Modal>
  );
}

/** Loads the owner's wording into a standard form whose questions ship without text. */
export function LoadWordingModal({ form, onClose, onDone }: { form: FormRow | null; onClose: () => void; onDone: (detail: FormDetail) => void }) {
  const { message } = App.useApp();
  const [source, setSource] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => setSource(''), [form]);
  const read = readDefinition(source);
  const save = async () => {
    if (!form || !read.definition) return;
    setSaving(true);
    try { onDone(await cPost<FormDetail>(`/forms/${form.id}/load-wording`, { definition: read.definition })); message.success('Wording loaded. The form can now be published.'); }
    catch (e) { message.error(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title={form ? `Load the wording for “${form.name}”` : ''} open={Boolean(form)} onCancel={onClose} okText="Load the wording" confirmLoading={saving} okButtonProps={{ disabled: !read.definition }} onOk={() => void save()} destroyOnHidden width={640}>
      <div className="cl-stack-sm">
        <Typography.Paragraph>This tool ships with its questions and scoring, but without the owner’s wording. Export the form, type the licensed wording into the file, and bring the file back here. Only the wording may differ: the questions, their order, the answer values and the scoring must stay the same.</Typography.Paragraph>
        <Upload accept=".json,application/json" showUploadList={false} beforeUpload={(file) => { void file.text().then(setSource); return false; }}><Button icon={<UploadOutlined />}>Choose the file</Button></Upload>
        <Input.TextArea className="clb-mono" aria-label="Or paste the contents of the file" rows={6} placeholder="Or paste the contents of the file here" value={source} onChange={(e) => setSource(e.target.value)} />
        {source && !read.definition && <Alert type="error" showIcon title={read.problems[0] ?? 'This file cannot be read.'} />}
      </div>
    </Modal>
  );
}
