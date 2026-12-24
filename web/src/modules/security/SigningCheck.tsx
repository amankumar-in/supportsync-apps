// Asks for the password or signing PIN when something is signed. Precedent: the signature dialog of Epic and TherapyNotes.
import { Button, Form, Input, Modal, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { answerIdentityWith } from '../../lib/identity';
import { askPasskey, passkeysWork, type PasskeyRequest } from '../../lib/passkey';
import { useMeta } from '../../lib/meta';

export function SigningCheck() {
  const { meta } = useMeta(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ secret: string }>(); const done = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => { answerIdentityWith(() => new Promise((resolve) => { done.current = resolve; setOpen(true); })); return () => answerIdentityWith(null); }, []);
  const finish = (ok: boolean) => { setOpen(false); done.current?.(ok); done.current = null; };
  const check = async ({ secret }: { secret: string }) => { setBusy(true); try { await api('/api/security/signing/check', { json: { secret } }); finish(true); } catch (e) { form.setFields([{ name: 'secret', errors: [e instanceof Error ? e.message : 'Couldn’t check your password or PIN.'] }]); } finally { setBusy(false); } };
  const [key, setKey] = useState<PasskeyRequest | null>(null);
  useEffect(() => { if (open && passkeysWork()) void api<{ passkey: PasskeyRequest | null }>('/api/security/signing/passkey').then((r) => setKey(r.passkey)).catch(() => setKey(null)); }, [open]);
  const touch = async () => { setBusy(true); try { const answer = await askPasskey(key!); if (answer) { await api('/api/security/signing/check', { json: { passkey: answer } }); finish(true); } } catch (e) { form.setFields([{ name: 'secret', errors: [e instanceof Error ? e.message : 'Couldn’t check your password or PIN.'] }]); } finally { setBusy(false); } };
  return (
    <Modal open={open} title="Confirm it is you" okText="Continue" width={400} zIndex={1200} confirmLoading={busy} onCancel={() => finish(false)} onOk={() => form.submit()} destroyOnHidden afterOpenChange={(o) => { if (o) form.getFieldInstance('secret')?.focus(); }}>
      <Typography.Paragraph>Signed in as <strong>{meta.user.name}</strong></Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={(v) => void check(v)}><Form.Item name="secret" label="Password or signing PIN" rules={[{ required: true, message: 'Password or signing PIN is required.' }]}><Input.Password autoComplete="current-password" maxLength={200} /></Form.Item></Form>
      {key && <Button onClick={() => void touch()} disabled={busy}>Use your passkey</Button>}
    </Modal>
  );
}
