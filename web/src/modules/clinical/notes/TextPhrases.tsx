// Settings > Text phrases: a person's own phrases and the agency's. Precedent: Epic's SmartPhrase manager.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, Space, Typography } from 'antd';
import { useRef, useState } from 'react';
import { ApiError } from '../../../lib/api';
import { DataTable } from '../../../platform/DataTable';
import { Head, Nothing, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { BLANK } from './expand';
import { phrasesKey, type PhraseList, type TextPhrase } from './phrases';

const FIELD_NAMES: Record<string, string> = { 'member.first_name': 'First name', 'member.name': 'Full name', 'member.age': 'Age', 'member.date_of_birth': 'Date of birth', today: 'Today’s date', me: 'My name' };
type Values = { shortcut: string; body: string; shared?: boolean };

export function TextPhrases() {
  const list = useQuery({ queryKey: phrasesKey(), queryFn: () => act<PhraseList>('list_text_phrases', {}) });
  const [editing, setEditing] = useState<TextPhrase | 'new' | null>(null); const share = list.data?.can_share ?? false; const phrases = list.data?.phrases ?? [];
  return (
    <>
      <Head title="Text phrases" tab="Text phrases" actions={phrases.length > 0 && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>New text phrase</Button>} />
      <DataTable<TextPhrase>
        opens={{ run: (p) => { if (!p.shared || share) setEditing(p); } }} className="pg-rows" rowKey="id" loading={list.isPending} dataSource={phrases} pagination={false} cards={['Used by', 'Text']} locale={{ emptyText: <Nothing sign="note" title="No text phrases" action={<Button type="primary" onClick={() => setEditing('new')}>New text phrase</Button>}>Type a dot and its shortcut in a note, and the whole text is written.</Nothing> }}
        columns={[
          { title: 'Shortcut', width: 180, render: (_, p) => <strong>.{p.shortcut}</strong> }, { title: 'Text', render: (_, p) => <span className="cln-phrase-text">{p.body}</span> },
          { title: 'Used by', width: 120, render: (_, p) => (p.shared ? <Status tone="info">All staff</Status> : 'Only me') },
        ]}
      />
      {editing && <Editor phrase={editing === 'new' ? null : editing} canShare={share} fields={list.data?.fields ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

function Editor({ phrase, canShare, fields, onClose }: { phrase: TextPhrase | null; canShare: boolean; fields: string[]; onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const at = useRef<number | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['text-phrases'] });
  const save = async (v: Values) => {
    setBusy(true);
    try { await act('save_text_phrase', { ...(phrase ? { phrase_id: phrase.id } : {}), ...v, shared: Boolean(v.shared) }); await refresh(); message.success('Text phrase saved'); onClose(); } catch (e) {
      const field = e instanceof ApiError ? e.fields[0]?.path : undefined; const text = e instanceof Error ? e.message : 'Could not save.'; if (field === 'shortcut' || field === 'body') form.setFields([{ name: field, errors: [text] }]); else message.error(text);
    } finally { setBusy(false); }
  };
  const insert = (f: string) => { const body = form.getFieldValue('body') ?? ''; const i = at.current ?? body.length; const token = `${i && !/\s/.test(body[i - 1]!) ? ' ' : ''}${f === BLANK ? BLANK : `{{${f}}}`}`; form.setFieldValue('body', body.slice(0, i) + token + body.slice(i)); at.current = i + token.length; };
  const remove = () => modal.confirm({ title: `Delete .${phrase?.shortcut}?`, content: 'Notes that used it keep their text.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await act('delete_text_phrase', { phrase_id: phrase!.id }); await refresh(); onClose(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not delete.'); } } });
  return (
    <Drawer open onClose={onClose} rootClassName="ss-form-drawer" size={560} title={phrase ? `.${phrase.shortcut}` : 'New text phrase'} extra={phrase && <Button danger icon={<DeleteOutlined />} onClick={remove}>Delete</Button>}
      footer={<Space className="ss-modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space>}>
      <Form<Values> form={form} layout="vertical" onFinish={(v) => void save(v)} initialValues={{ shortcut: phrase?.shortcut ?? '', body: phrase?.body ?? '', shared: phrase?.shared ?? false }}>
        <Form.Item name="shortcut" label="Shortcut" rules={[{ required: true, message: 'Shortcut is required.' }, { pattern: /^[a-zA-Z][a-zA-Z0-9_-]{1,29}$/, message: 'Use 2 to 30 letters, digits, hyphens, or underscores. Start with a letter.' }]}><Input prefix="." maxLength={30} autoComplete="off" /></Form.Item>
        <Form.Item name="body" label="Text" rules={[{ required: true, message: 'Text is required.' }]}><Input.TextArea autoSize={{ minRows: 6, maxRows: 18 }} maxLength={5000} onSelect={(e) => { at.current = e.currentTarget.selectionStart; }} /></Form.Item>
        <div className="ss-gap-bottom"><Typography.Text type="secondary">Insert field</Typography.Text><div className="cln-phrase-fields">{fields.map((f) => <Button key={f} size="small" onClick={() => insert(f)}>{FIELD_NAMES[f] ?? f}</Button>)}<Button size="small" onClick={() => insert(BLANK)}>Blank to fill in</Button></div></div>
        {canShare && <Form.Item name="shared" valuePropName="checked"><Checkbox>All staff can use it</Checkbox></Form.Item>}
      </Form>
    </Drawer>
  );
}
