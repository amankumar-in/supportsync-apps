// Settings › Password and security: a short PIN for signing notes and plans instead of the password.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { type ReactNode, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import type { RowItem } from '../../ui/Cards';

/** One row among the ways to sign in, and its dialog. */
export function useSigningPin(): { row: RowItem; dialogs: ReactNode } {
  const { message } = App.useApp(); const q = useQuery({ queryKey: ['signing-pin'], queryFn: () => api<{ pin: boolean }>('/api/security/signing') }); const [open, setOpen] = useState<'set' | 'remove' | null>(null); const [busy, setBusy] = useState(false); const [form] = Form.useForm();
  const save = async (v: { password: string; pin?: string }) => {
    setBusy(true);
    try { await api('/api/security/signing/pin', { json: { password: v.password, pin: open === 'set' ? v.pin : null } }); setOpen(null); void message.success(open === 'set' ? 'Signing PIN saved' : 'Signing PIN removed'); await q.refetch(); }
    catch (e) { const f = e instanceof ApiError ? e.fields : []; form.setFields(f.length ? f.map((x) => ({ name: x.path, errors: [x.message] })) : [{ name: 'password', errors: [e instanceof Error ? e.message : 'Could not save.'] }]); } finally { setBusy(false); }
  };
  const row: RowItem = { key: 'pin', icon: 'signature', tone: q.data?.pin ? 'good' : 'none', title: 'Signing PIN', note: q.data?.pin ? 'You can sign notes and plans with your PIN or your password.' : 'You sign notes and plans with your password.', end: <span className="l-flex l-wrap l-g16 l-end"><Button type="link" className="st-link" onClick={() => setOpen('set')}>{q.data?.pin ? 'Change PIN' : 'Set PIN'}</Button>{q.data?.pin && <Button type="link" danger className="st-link" aria-label="Remove signing PIN" onClick={() => setOpen('remove')}>Remove</Button>}</span> };
  return { row, dialogs: (
      <Modal open={Boolean(open)} title={open === 'remove' ? 'Remove signing PIN' : 'Signing PIN'} okText={open === 'remove' ? 'Remove' : 'Save'} width={400} confirmLoading={busy} onCancel={() => setOpen(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={(v) => void save(v)}>
          <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Password is required.' }]}><Input.Password autoComplete="current-password" /></Form.Item>
          {open === 'set' && <><Form.Item name="pin" label="New PIN" extra="4 to 12 digits" rules={[{ required: true, message: 'New PIN is required.' }, { pattern: /^\d{4,12}$/, message: 'Use 4 to 12 digits.' }]}><Input.Password inputMode="numeric" maxLength={12} autoComplete="off" /></Form.Item>
            <Form.Item name="again" label="Confirm PIN" dependencies={['pin']} rules={[{ required: true, message: 'Confirm PIN is required.' }, ({ getFieldValue }) => ({ validator: (_, v) => (!v || v === getFieldValue('pin') ? Promise.resolve() : Promise.reject(new Error('The PINs don’t match.'))) })]}><Input.Password inputMode="numeric" maxLength={12} autoComplete="off" /></Form.Item></>}
        </Form>
      </Modal>
  ) };
}
