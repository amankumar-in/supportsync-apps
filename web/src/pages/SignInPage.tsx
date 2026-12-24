// The one sign-in for staff, members and helpers. Where each goes is decided by the server after the password (lib/sign-in.ts).
import { startAuthentication, browserSupportsWebAuthn, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { landing, signIn } from '../lib/sign-in';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';

export function SignInPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { w } = useSignInWords();
  const known = (useLocation().state as { email?: string } | null)?.email;
  const [error, setError] = useState<'wrong' | 'tooMany' | 'locked' | 'offline' | 'failed' | 'passkeyFailed' | null>(null);
  const [busy, setBusy] = useState(false);
  // Why the person was sent back here; the codes come from the server's automatic sign-out (auth/sessions.ts).
  const notice = params.get('reason') === 'session_idle' ? w.idle : params.get('reason') === 'session_expired' ? w.ended : null;
  const say = (e: unknown) => setError(!(e instanceof ApiError) ? 'failed' : e.status === 401 ? 'wrong' : e.status === 429 ? 'tooMany' : e.code === 'LOCKED_OUT' ? 'locked' : e.status === 0 ? 'offline' : 'failed');

  const submit = async (values: { email: string; password: string }) => {
    setBusy(true); setError(null);
    try { navigate(await signIn(client, values.email, values.password, params.get('next')), { replace: true }); }
    catch (e) { say(e); }
    finally { setBusy(false); }
  };
  // Members and helpers who added a passkey on the member website. The server refuses one for anybody who works here.
  const withPasskey = async () => {
    setBusy(true); setError(null);
    try {
      const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>('/api/auth/passkey/generate-authenticate-options');
      await api('/api/auth/passkey/verify-authentication', { json: { response: await startAuthentication({ optionsJSON }) } });
      client.clear(); navigate(await landing(params.get('next')), { replace: true });
    } catch (e) { if ((e as Error).name !== 'NotAllowedError' && (e as Error).name !== 'AbortError') setError('passkeyFailed'); }
    finally { setBusy(false); }
  };

  return (
    <AuthLayout title={w.signIn} greet>
      <h1 className="ss-auth-title">{w.signIn}</h1>
      {notice && !error && <Alert type="info" showIcon title={notice} className="ss-gap-bottom" />}
      {error && <Alert type="error" showIcon title={w[error]} className="ss-gap-bottom" />}
      <Form layout="vertical" size="large" onFinish={submit} initialValues={{ email: known }} requiredMark={false} autoComplete="on" className="ss-auth-form">
        <Form.Item label={w.email} name="email" rules={[{ required: true, message: w.emailNeeded }, { type: 'email', message: w.emailBad }]}>
          <Input autoComplete="username" inputMode="email" autoFocus />
        </Form.Item>
        <Form.Item label={w.password} name="password" rules={[{ required: true, message: w.passwordNeeded }]} className="ss-auth-password">
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <div className="ss-auth-forgot-row">
          <Link to="/forgot-password" className="ss-auth-forgot">{w.forgot}</Link>
        </div>
        <Button type="primary" htmlType="submit" block loading={busy}>{w.signIn}</Button>
      </Form>
      {browserSupportsWebAuthn() && <Button size="large" block className="ss-gap-top" disabled={busy} onClick={() => void withPasskey()}>{w.passkey}</Button>}
      <p className="ss-auth-note"><Link to="/my/cant-sign-in">{w.cantSignIn}</Link></p>
    </AuthLayout>
  );
}
