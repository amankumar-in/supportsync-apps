// The public address of a form: open it to everybody, copy its link, its code for a website and its QR code, and close it again. Precedents: Jotform and Typeform (Share).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { Facts, Section, Status } from '../../../ui/Page';
import { errorText, type FormRow } from '../api';
import { Loadable } from '../shared';
import { LinkBox, withQr, type Made } from '../forms/ResponseParts';
import { act } from './Extras';

interface OpenState { token: string | null; active: boolean; challenge: boolean; notice_url: string | null; owner_id: string | null; problem: string | null }
const quoted = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function OpenToAll({ form, disabled }: { form: FormRow; disabled?: boolean }) {
  const { message, modal } = App.useApp(); const { personName } = useMeta(); const client = useQueryClient(); const [editing, setEditing] = useState(false); const [made, setMade] = useState<Made | null>(null);
  const key = ['clinical', 'open-form', form.id]; const q = useQuery({ queryKey: key, queryFn: () => api<OpenState>(`/api/forms/${form.id}/open`) });
  const set = async (on: boolean, s: OpenState) => { try { client.setQueryData(key, await act<OpenState>('open_form_to_public', { form_id: form.id, on, challenge: s.challenge, owner_id: s.owner_id, notice_url: s.notice_url ?? '' })); message.success(on ? 'The form is open' : 'The form is closed'); } catch (e) { message.error(errorText(e)); } };
  const share = async (token: string) => { try { setMade(await withQr(`/web-form/${token}`)); } catch (e) { message.error(errorText(e)); } };
  const code = made ? `<iframe src="${made.url}" title="${quoted(form.name)}" width="100%" height="900" loading="lazy"></iframe>` : '';
  const copy = () => void navigator.clipboard.writeText(code).then(() => message.success('Website code copied'), () => message.error('Could not copy. Select the code and copy it.'));
  const s = q.data;
  return (
    <Section title="Public form" extra={s && !disabled && (s.active
      ? <><Button onClick={() => modal.confirm({ title: 'Close the public form?', content: 'The link, the QR code and the form on your website stop working until you open it again.', okText: 'Close form', onOk: () => set(false, s) })}>Close form</Button> <Button onClick={() => setEditing(true)}>Edit</Button> <Button onClick={() => void share(s.token!)}>Share</Button></>
      : <Button disabled={Boolean(s.problem)} onClick={() => setEditing(true)}>Open to the public</Button>)}>
      <Loadable query={q} rows={2}>
        {(d) => <Facts items={[
          ['Status', d.active && !d.problem ? <Status tone="good">Open</Status> : <><Status tone={d.active ? 'warn' : 'none'}>Closed</Status>{d.problem && <> {d.problem}</>}</>],
          ...(d.active ? [['Matched to members by', d.owner_id ? personName(d.owner_id) : ''], ['Spam protection', d.challenge ? 'On' : 'Off'], ['Privacy notice', d.notice_url ? <a href={d.notice_url} target="_blank" rel="noreferrer">{d.notice_url}</a> : 'None']] as Array<[string, React.ReactNode]> : []),
        ]} />}
      </Loadable>
      {editing && s && <OpenDialog formId={form.id} state={s} onClose={() => setEditing(false)} onSaved={(next) => { client.setQueryData(key, next); setEditing(false); message.success(s.active ? 'Public form saved' : 'The form is open'); if (!s.active && next.token) void share(next.token); }} />}
      <Modal open={Boolean(made)} title="Share public form" width={640} onCancel={() => setMade(null)} footer={<Button onClick={() => setMade(null)}>Close</Button>}>
        {made && <Form layout="vertical">
          <LinkBox made={made} />
          <Form.Item label="Code for your website"><Input.TextArea readOnly aria-label="Code for your website" value={code} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
          <Button onClick={copy}>Copy code</Button>
        </Form>}
      </Modal>
    </Section>
  );
}

function OpenDialog({ formId, state, onClose, onSaved }: { formId: string; state: OpenState; onClose: () => void; onSaved: (next: OpenState) => void }) {
  const [form] = Form.useForm<{ owner_id: string; challenge: boolean; notice_url?: string }>(); const { meta } = useMeta(); const [busy, setBusy] = useState(false); const { message } = App.useApp();
  const save = async (v: { owner_id: string; challenge: boolean; notice_url?: string }) => {
    setBusy(true);
    try { onSaved(await act<OpenState>('open_form_to_public', { form_id: formId, on: true, challenge: v.challenge, owner_id: v.owner_id, notice_url: v.notice_url?.trim() ?? '' })); }
    catch (e) { const fields = (e as { fields?: Array<{ path: string; message: string }> }).fields ?? []; if (fields.length) form.setFields(fields.map((f) => ({ name: f.path as 'owner_id', errors: [f.message] }))); else message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title={state.active ? 'Edit public form' : 'Open to the public'} okText={state.active ? 'Save' : 'Open form'} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose}>
      <Form form={form} layout="vertical" initialValues={{ owner_id: state.owner_id ?? undefined, challenge: state.challenge, notice_url: state.notice_url ?? '' }} onFinish={(v) => void save(v)}>
        {!state.active && <p>Anyone with the link can fill in this form. Responses wait under Assessments, From website, until staff match them to a member.</p>}
        <Form.Item name="owner_id" label="Who matches responses to members" rules={[{ required: true, message: 'Choose a staff member.' }]}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select" options={meta.people.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        <Form.Item name="notice_url" label="Link to your privacy notice"><Input placeholder="https://" maxLength={500} /></Form.Item>
        <Form.Item name="challenge" valuePropName="checked"><Checkbox>Spam protection</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}
