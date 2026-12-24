import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { browserSupportsWebAuthn, startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { signIn } from '../lib/sign-in';
import { AuthLayout } from './AuthLayout';

/** Why the person was sent back here. The codes come from the server's automatic sign-out (auth/sessions.ts). */
const SIGNED_OUT: Record<string, string> = {
  session_idle: 'Session expired after 30 minutes of inactivity. Sign in again.',
  session_expired: 'Session reached its 12-hour limit. Sign in again.',
};

export function SignInPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const known = (useLocation().state as { email?: string } | null)?.email;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notice = SIGNED_OUT[params.get('reason') ?? ''];

  const submit = async (values: { email: string; password: string }) => {
    setBusy(true);
    setError(null);
    try {
      navigate(await signIn(client, values.email, values.password, params.get('next')), { replace: true });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'Email or password is incorrect.' : e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait 1 minute and try again.' : e instanceof Error ? e.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  // Operators of the console may sign in with a passkey (CONS-002); the server refuses anyone else.
  const forConsole = (params.get('next') ?? '').startsWith('/console') && browserSupportsWebAuthn();
  const withPasskey = async () => {
    setBusy(true); setError(null);
    try {
      const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>('/api/auth/passkey/generate-authenticate-options');
      await api('/api/auth/passkey/verify-authentication', { json: { response: await startAuthentication({ optionsJSON }) } });
      client.clear(); navigate(params.get('next')!, { replace: true });
    } catch (e) { if ((e as Error).name !== 'NotAllowedError' && (e as Error).name !== 'AbortError') setError('That passkey did not work. Sign in with your email and password.'); }
    finally { setBusy(false); }
  };
  return (
    <AuthLayout>
      <h1 className="ss-auth-title">Sign in</h1>
      {notice && !error && <Alert type="info" showIcon title={notice} className="ss-gap-bottom" />}
      {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
      <Form layout="vertical" onFinish={submit} initialValues={{ email: known }} requiredMark={false} autoComplete="on" className="ss-auth-form">
        <Form.Item label="Work email" name="email" rules={[{ required: true, message: 'Work email is required.' }, { type: 'email', message: 'Enter a valid email address.' }]}>
          <Input autoComplete="username" inputMode="email" autoFocus size="large" placeholder="name@agency.org" />
        </Form.Item>
        <Form.Item label="Password" name="password" rules={[{ required: true, message: 'Password is required.' }]} className="ss-auth-password">
          <Input.Password autoComplete="current-password" size="large" />
        </Form.Item>
        <div className="ss-auth-forgot-row">
          <Link to="/forgot-password" className="ss-auth-forgot">Forgot password?</Link>
        </div>
        <Button type="primary" htmlType="submit" block size="large" loading={busy}>Sign in</Button>
        {forConsole && <Button block size="large" className="ss-gap-top" disabled={busy} onClick={() => void withPasskey()}>Sign in with a passkey</Button>}
      </Form>
    </AuthLayout>
  );
}
