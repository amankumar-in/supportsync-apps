// Asks for the password or signing PIN when something is signed. Precedent: the signature dialog of Epic and TherapyNotes.
import { Alert, Button, Form, Input, Modal, Radio, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { answerIdentityWith } from '../../lib/identity';
import { askPasskey, passkeysWork, type PasskeyRequest } from '../../lib/passkey';
import { askSso } from '../../lib/sso';
import { useMeta } from '../../lib/meta';

export function SigningCheck() {
  const { meta } = useMeta(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ secret: string; meaning?: string }>(); const [meaning, setMeaning] = useState(false); const done = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => { answerIdentityWith((asked) => new Promise((resolve) => { done.current = resolve; setMeaning(asked); setOpen(true); })); return () => answerIdentityWith(null); }, []);
  // One dialog at a time: the dialog that asked for the signature steps back while this one is open and returns with its answer.
  useEffect(() => { document.body.classList.toggle('ss-proving', open); return () => document.body.classList.remove('ss-proving'); }, [open]);
  const finish = (ok: boolean) => { setOpen(false); done.current?.(ok); done.current = null; };
  const check = async ({ secret, meaning: as }: { secret: string; meaning?: string }) => { setBusy(true); try { await api('/api/security/signing/check', { json: { secret, meaning: as } }); finish(true); } catch (e) { form.setFields([{ name: 'secret', errors: [e instanceof Error ? e.message : 'Couldn’t check your password or PIN.'] }]); } finally { setBusy(false); } };
  const [key, setKey] = useState<PasskeyRequest | null>(null); const [work, setWork] = useState<{ id: string; name: string } | null>(null); const [secret, setSecret] = useState(true); const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { if (!open) return; setProblem(null); void api<{ passkey: PasskeyRequest | null; sso: { id: string; name: string } | null; secret: boolean }>('/api/security/signing/passkey').then((r) => { setKey(passkeysWork() ? r.passkey : null); setWork(r.sso); setSecret(r.secret); }).catch(() => { setKey(null); setWork(null); setSecret(true); }); }, [open]);
  // The window opens straight from the click, so what is missing is looked up without waiting.
  const viaWork = async () => { const as = form.getFieldValue('meaning') as string | undefined; if (meaning && !as) { void form.validateFields(['meaning']).catch(() => undefined); return; } setBusy(true); setProblem(null); try { const a = await askSso(work!, 'again'); if (a?.ok) { if (as) await api('/api/security/signing/check', { json: { meaning: as } }); finish(true); } else if (a) setProblem(a.message); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); } };
  const touch = async () => { if (meaning && !(await form.validateFields(['meaning']).catch(() => null))) return; setBusy(true); setProblem(null); try { const answer = await askPasskey(key!); if (answer) { await api('/api/security/signing/check', { json: { passkey: answer, meaning: form.getFieldValue('meaning') as string | undefined } }); finish(true); } } catch (e) { setProblem(e instanceof Error ? e.message : 'Couldn’t check your passkey.'); } finally { setBusy(false); } };
  return (
    <Modal open={open} rootClassName="ss-prove" title="Confirm it is you" okText="Continue" footer={(_, { OkBtn, CancelBtn }) => <><CancelBtn />{secret && <OkBtn />}</>} width={400} zIndex={1200} confirmLoading={busy} onCancel={() => finish(false)} onOk={() => form.submit()} destroyOnHidden afterOpenChange={(o) => { if (o) form.getFieldInstance('secret')?.focus(); }}>
      <Typography.Paragraph>Signed in as <strong>{meta.user.name}</strong></Typography.Paragraph>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {!secret && !key && !work && <Alert type="info" showIcon title="Add a passkey in Settings, Password and security, to confirm that it is you." />}
      {(secret || meaning) && <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={(v) => void check(v)}>
        {meaning && <Form.Item name="meaning" label="I sign as" rules={[{ required: true, message: 'Choose what your signature means.' }]}><Radio.Group options={[{ value: 'author', label: 'Author' }, { value: 'reviewer', label: 'Reviewer' }, { value: 'approver', label: 'Approver' }]} /></Form.Item>}
        {secret && <Form.Item name="secret" label="Password or signing PIN" rules={[{ required: true, message: 'Password or signing PIN is required.' }]}><Input.Password autoComplete="current-password" maxLength={200} /></Form.Item>}</Form>}
      {(key || work) && <Space wrap>{key && <Button onClick={() => void touch()} disabled={busy}>Use your passkey</Button>}{work && <Button onClick={() => void viaWork()} disabled={busy}>{`Use ${work.name}`}</Button>}</Space>}
    </Modal>
  );
}
