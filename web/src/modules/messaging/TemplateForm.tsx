// Writing a message template or its version in another language: one panel, the words with named fields, and a count of how many texts it takes.
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Select } from 'antd';
import { useMemo, useState } from 'react';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useSaveRecord } from '../../lib/records';
import { FieldInput, PicklistInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { errorText, type MergeField, PURPOSE_HELP, PURPOSE_LABELS, type Purpose, smsCount } from './data';
import { CHANNEL_NAME, fitsChannel, type TemplateRow } from './templates';
import { WriteWithAi } from '../ai/WriteWithAi';
import { fieldGroups, WordsEditor } from './Words';

/** `record`: change it. `variantOf`: another language of it. Neither: a new one. */
/** The wording of a template, with help from the AI. The merge fields stay as typed. */
function Wording({ value, onChange, id, groups, label, about }: { value?: string; onChange?: (v: string) => void; id?: string; groups: Parameters<typeof WordsEditor>[0]['groups']; label: string; about: Record<string, string> }) {
  return <WriteWithAi place="template" field="body" name={label} value={value ?? ''} onChange={(t) => onChange?.(t)} label={null} around={() => about}><WordsEditor id={id} value={value} onChange={onChange} groups={groups} label={label} /></WriteWithAi>;
}

export interface FormStart { record?: TemplateRow; variantOf?: TemplateRow; taken?: Array<string | null>; values?: Partial<Record<'name' | 'channel' | 'purpose' | 'used_for' | 'folder' | 'subject' | 'body' | 'todo_kind', string>> }
const BODY_LABEL: Record<string, string> = { answer: 'Question', confirm: 'Confirmation', review: 'Text to read' };

export function TemplateForm({ start, fields, onClose, onSaved }: { start: FormStart; fields: MergeField[]; onClose: () => void; onSaved: (id: string) => void | Promise<void> }) {
  const { message, modal } = App.useApp(); const { picklist, option, meta } = useMeta(); const filesField = meta.objects.find((o) => o.key === 'message_template')?.fields.find((f) => f.key === 'document_ids'); const save = useSaveRecord('message_template'); const [form] = Form.useForm(); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const root = start.variantOf ?? null; const variant = Boolean(root || start.record?.variant_of_id);
  const initial = useMemo(() => start.record ?? (root ? { channel: root.channel, purpose: root.purpose, todo_kind: root.todo_kind, used_for: root.used_for, subject: root.subject, body: root.body } : { language: 'english', scope: 'team', body: '', ...start.values }), [start, root]);
  const v = { ...initial, ...(Form.useWatch([], form) ?? {}) } as Partial<TemplateRow>; const channel = v.channel ?? 'sms'; const toDo = channel === 'todo'; const push = channel === 'push'; const label = toDo ? BODY_LABEL[v.todo_kind ?? ''] ?? 'Details' : 'Message';
  // A secure notice or a sensitive matter takes only the agency's name, the link and the writer's or reader's first name (COMM-257, 259).
  const narrow = v.purpose === 'secure_prompt' || v.purpose === 'sensitive' || push;
  const groups = fieldGroups(push ? fields.filter((f) => f.key === 'agency.name') : narrow ? fields.filter((f) => /^(agency\.name|link\.|me\.|(person|member)\.(first_name|preferred_name))/.test(f.key)) : fields, { appointment: Boolean(v.used_for?.startsWith('appointment_')) }); const size = smsCount(v.body ?? '');
  const close = () => { if (dirty) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const submit = async (values: Record<string, unknown>) => {
    setProblem(null); const { _purpose, ...rest } = values as Record<string, unknown> & { _purpose?: unknown }; void _purpose;
    const input = Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, x === undefined ? null : x]));
    try {
      const saved = await save.mutateAsync({ id: start.record?.id, values: root ? { ...input, name: root.name, channel: root.channel, purpose: root.purpose, todo_kind: root.todo_kind, folder: root.folder, scope: root.scope, team_id: root.team_id, variant_of_id: root.id, active: true } : start.record ? { ...input, _version: start.record.updated_at } : { ...input, active: true } });
      message.success(root ? 'Language added' : start.record ? 'Template saved' : 'Template created'); onClose(); await onSaved(saved.id);
    } catch (e) {
      const known = e instanceof ApiError ? e.fields.filter((f) => f.path in form.getFieldsValue(true)) : []; if (known.length) { form.setFields(known.map((f) => ({ name: f.path, errors: [f.message] }))); form.scrollToField(known[0]!.path); } else setProblem(errorText(e, 'The template could not be saved.'));
    }
  };
  const uses = (picklist('template_use')?.options ?? []).filter((o) => o.active !== false && fitsChannel(o.value, channel)).map((o) => ({ value: o.value, label: o.label }));
  const action = root ? 'Add language' : start.record ? 'Save template' : 'Create template';
  return (
    <Drawer open size={720} className="ss-form-drawer" title={root ? `Add a language to ${root.name}` : start.record ? `Edit ${start.record.name}` : 'New template'} onClose={close} footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={save.isPending} onClick={() => form.submit()}>{action}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }, start.record?.approved && { tone: 'info', title: 'New wording needs approval', why: 'The approved wording stays in use until then.' }]} />
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={initial} onValuesChange={() => setDirty(true)} onFinish={(x) => void submit(x)} scrollToFirstError>
        {variant ? <Form.Item name="language" label="Language" rules={[{ required: true, message: 'Language is required.' }]}><Select disabled={Boolean(start.record)} showSearch={{ optionFilterProp: 'label' }} placeholder="Select" options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label, disabled: start.taken?.includes(o.value) }))} /></Form.Item> : <>
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
          <Form.Item name="channel" label="Channel" rules={[{ required: true, message: 'Channel is required.' }]}><Choose disabled={Boolean(start.record)} options={Object.entries(CHANNEL_NAME).map(([value, l]) => ({ value, label: l }))} /></Form.Item>
          {(channel === 'sms' || channel === 'email' || push) && <Form.Item name="used_for" label={push ? 'Shown for' : 'Sent automatically for'} rules={push ? [{ required: true, message: 'Shown for is required.' }] : []}><Select allowClear={!push} showSearch={{ optionFilterProp: 'label' }} placeholder={push ? 'Select' : 'Nothing'} options={uses} /></Form.Item>}
          {toDo ? <Form.Item name="todo_kind" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><PicklistInput picklist="todo_kind" /></Form.Item>
            : !v.used_for && !push && <Form.Item name="purpose" label="Purpose" rules={[{ required: true, message: 'Purpose is required.' }]}><Choose options={(Object.keys(PURPOSE_LABELS) as Purpose[]).map((value) => ({ value, label: PURPOSE_LABELS[value], note: PURPOSE_HELP[value] }))} /></Form.Item>}
          <Form.Item name="language" label="Language" rules={[{ required: true, message: 'Language is required.' }]}><PicklistInput picklist="language" /></Form.Item>
        </>}
        {root && <Form.Item required label={`${option('language', root.language ?? 'english')?.label ?? 'English'} wording`}><div className="msg-letter is-page">{root.subject && <b>{root.subject}</b>}<WordsEditor disabled value={root.body} groups={groups} label="Original wording" /></div></Form.Item>}
        {toDo && <Form.Item name="subject" label="Title" extra="It can show on a lock screen: no diagnosis or service name." rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={160} /></Form.Item>}
        {push && <Form.Item name="subject" label="Title" extra="It shows on a lock screen: no name of a person and nothing about care." rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={60} /></Form.Item>}
        {(channel === 'email' || channel === 'any') && <Form.Item name="subject" label="Subject" extra="It can show on a lock screen: no diagnosis or service name." rules={channel === 'email' ? [{ required: true, whitespace: true, message: 'Subject is required.' }] : []}><Input maxLength={200} /></Form.Item>}
        {(channel === 'email' || channel === 'secure' || channel === 'any') && filesField && <Form.Item name="document_ids" label="Files (optional)" extra="Added to the message when the template is used."><FieldInput field={filesField} /></Form.Item>}
        {/\b(discount|sale|special offer|free gift|promo|coupon|refer a friend|limited time|sign up today|buy now)\b/i.test(`${v.subject ?? ''} ${v.body ?? ''}`) && <Alert type="warning" showIcon className="ss-gap-bottom" title="This reads like advertising. Messages to members are about their care only." />}
        <Form.Item name="body" label={label} rules={[{ required: true, whitespace: true, message: `${label} is required.` }]} extra={push ? `${(v.body ?? '').length} of 150 characters` : !toDo && channel !== 'email' && channel !== 'secure' && size.length > 0 ? `${size.length} ${size.length === 1 ? 'character' : 'characters'}, ${size.wide ? 'accented letters or symbols shorten each part, ' : ''}${size.segments} ${size.segments === 1 ? 'text' : 'texts'}, without the agency name and the way to opt out.${size.wide ? ' Letters such as á or í halve how much fits in one text.' : ''}` : undefined}>
          {toDo ? <Input.TextArea autoSize={{ minRows: 4, maxRows: 14 }} maxLength={4000} /> : <Wording groups={groups} label={label} about={{ channel: String(channel ?? ''), purpose: String(v.purpose ?? '') }} />}
        </Form.Item>
        {!variant && (channel === 'sms' || channel === 'email' || channel === 'any') && <Form.Item name="next_allowed" valuePropName="checked" extra="Applies when the planned time falls in quiet hours. Otherwise the message is stopped and its author is told."><Checkbox>Send at next allowed time</Checkbox></Form.Item>}
        {!variant && !toDo && !push && !v.used_for && <Form.Item name="shortcut" label="Shortcut" extra="Type / and this name in a reply."><Input prefix="/" maxLength={30} /></Form.Item>}
        {!variant && !v.used_for && <><Form.Item name="folder" label="Folder"><PicklistInput picklist="template_folder" /></Form.Item><Form.Item name="scope" label="Visibility"><PicklistInput picklist="template_scope" /></Form.Item>{v.scope === 'group' && <Form.Item name="team_id" label="Team" rules={[{ required: true, message: 'Team is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select" options={meta.teams.map((x) => ({ value: x.id, label: x.name }))} /></Form.Item>}</>}
      </Form>
    </Drawer>
  );
}
