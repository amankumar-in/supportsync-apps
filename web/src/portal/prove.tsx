// "Confirm it is you", asked only before a step that could hurt on a shared phone (PORT-028, 036). It opens over the page, so what
// was typed stays; after it, the step goes on by itself. Precedent: the re-authentication sheet of banking apps and MyChart.
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { Alert, Button, Form, Input, Modal } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { papi, setProver } from './api';
import { passkeysHere } from './passkeys-here';
import { usePortal } from './context';
import { say } from './say';

interface Ways { passkey: PublicKeyCredentialRequestOptionsJSON | null; can_text: boolean }

export function ProveGate() {
  const { t } = usePortal(); const [ways, setWays] = useState<Ways | null>(null); const [strong, setStrong] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [texted, setTexted] = useState<boolean | null>(null);
  const done = useRef<((ok: boolean) => void) | null>(null); const [form] = Form.useForm<{ password?: string; code?: string }>();
  useEffect(() => setProver(async (needsStrong) => {
    setStrong(needsStrong);
    const found = await papi<Ways>('/api/portal/prove');
    setProblem(null); setTexted(null); form.resetFields(); setWays(found);
    return new Promise<boolean>((resolve) => { done.current = resolve; });
  }), [form]);
  const close = (ok: boolean) => { setWays(null); done.current?.(ok); done.current = null; };
  const send = async (body: object) => {
    setBusy(true); setProblem(null);
    try { await papi('/api/portal/prove', { json: body }); close(true); } catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };
  const touch = async () => {
    try { await send({ passkey: await startAuthentication({ optionsJSON: ways!.passkey! }) }); }
    catch (e) { if ((e as Error).name !== 'NotAllowedError' && (e as Error).name !== 'AbortError') setProblem(t.passkeyFailed); }
  };
  const submit = () => { const v = form.getFieldsValue(); if (v.code || v.password) void send(v.code ? { code: v.code } : { password: v.password }); };
  return (
    <Modal open={ways !== null} title={t.proveTitle} onCancel={() => close(false)} destroyOnHidden footer={null}>
      <p>{t.proveWhy}</p>
      {problem && <Alert className="pt-alert" type="error" showIcon title={problem} />}
      {ways?.passkey && passkeysHere() && <Button type="primary" size="large" block className="ss-gap-bottom" loading={busy} onClick={() => void touch()}>{t.passkeySignIn}</Button>}
      <Form form={form} layout="vertical" size="large" requiredMark={false} onFinish={submit}>
        <Form.Item name="password" label={t.password}><Input.Password autoComplete="current-password" /></Form.Item>
        {texted !== null && <Form.Item name="code" label={t.recoveryCode} extra={texted ? t.codeSent : t.codeNotSent}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={8} /></Form.Item>}
        <Button type={ways?.passkey ? 'default' : 'primary'} htmlType="submit" size="large" block loading={busy}>{t.proveGo}</Button>
      </Form>
      {strong && <a className="pt-link pt-gate-alt" href="/my/forgot-password" target="_blank" rel="noreferrer">{t.forgot}</a>}
      {!strong && ways?.can_text && <Button type="link" block className="pt-gate-alt" onClick={() => void papi<{ sent: boolean }>('/api/portal/prove/text', { json: {} }).then((r) => setTexted(r.sent)).catch((e: unknown) => setProblem(say(e, t)))}>{t.textMeCode}</Button>}
    </Modal>
  );
}
