// Attacks that reached nothing, such as blocked sign-ins or a port scan, entered together. They stand in the register as closed entries and start no
// notices. Precedent: bulk logging of blocked events in a security incident register (45 CFR 164.304 counts attempts as security incidents).
import { Alert, App, Button, Drawer, Form, Input, InputNumber } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';

export function LogAttempts() { const { can } = useMeta(); const [open, setOpen] = useState(false); return can('compliance.manage') ? <><Button onClick={() => setOpen(true)}>Log attempts</Button>{open && <Attempts onClose={() => setOpen(false)} />}</> : null; }

function Attempts({ onClose }: { onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null); const line = { from: agencyToday() };
  const save = async (v: { rows: unknown[] }) => { setBusy(true); setProblem(null); try { const r = await api<{ added: number }>('/api/compliance/attempts', { json: v }); void message.success(r.added === 1 ? 'Attempt logged' : `${r.added} attempts logged`); await client.invalidateQueries(); onClose(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Try again.'); } finally { setBusy(false); } };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open title="Log attempts" size={960} onClose={close} className="ss-form-drawer" footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Log attempts</Button></div>}>
      <Alert type="info" showIcon className="ss-gap-bottom" title="Log only attempts that didn’t reach member information. For anything else, use Report a concern." />
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ rows: [line] }} onValuesChange={() => setDirty(true)} onFinish={(v) => void save(v)}>
        <Form.List name="rows">{(fields, { add, remove }) => <>
          {fields.map((f, i) => (
            <div key={f.key} className="cp-attempt">
              <Form.Item name={[f.name, 'what_happened']} label="Attempts made" rules={[{ required: true, whitespace: true, message: 'Description is required.' }]}><Input maxLength={500} placeholder="Failed sign-ins from one address" /></Form.Item>
              <Form.Item name={[f.name, 'from']} label="First" rules={[{ required: true, message: 'First is required.' }]}><DateInput /></Form.Item><Form.Item name={[f.name, 'to']} label="Last"><DateInput /></Form.Item>
              <Form.Item name={[f.name, 'attempts']} label="Attempts" rules={[{ required: true, message: 'Attempts is required.' }]}><InputNumber min={1} max={100_000_000} precision={0} className="ss-full" /></Form.Item>
              {fields.length > 1 && <Button type="text" icon={<Icon name="trash" />} aria-label={`Remove line ${i + 1}`} onClick={() => remove(f.name)} />}
            </div>
          ))}
          <Button icon={<Icon name="plus" />} disabled={fields.length >= 100} onClick={() => add(line)}>Add line</Button>
        </>}</Form.List>
      </Form>
    </Drawer>
  );
}
