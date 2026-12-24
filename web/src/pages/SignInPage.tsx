import { Alert, Button, Divider, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../lib/api';
import { askNext, signIn } from '../lib/sign-in';
import { passkeysWork, signInWithPasskey } from '../lib/passkey';
import { AuthLayout } from './AuthLayout';

/** Why the person was sent back here. The codes come from the server's automatic sign-out (auth/sessions.ts). */
const SIGNED_OUT: Record<string, string> = {
  passkey: 'Your agency signs in with passkeys. Use yours to continue.',
  session_expired: 'Your session has ended. Sign in again.',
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

  const passkey = async () => {
    setBusy(true); setError(null);
    try { if (await signInWithPasskey()) navigate(askNext(client, params.get('next')), { replace: true }); }
    catch (e) { setError(e instanceof ApiError && (e.status === 400 || e.status === 401) ? 'This passkey is not known here. Use another one, or sign in with your password.' : e instanceof Error ? e.message : 'Could not sign in.'); } finally { setBusy(false); }
  };
  const byKey = passkeysWork();

  return (
    <AuthLayout>
      <h1 className="ss-auth-title">Sign in</h1>
      {notice && !error && <Alert type="info" showIcon title={notice} className="ss-gap-bottom" />}
      {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
      {byKey && <><Button type="primary" size="large" block loading={busy} onClick={() => void passkey()}>Sign in with a passkey</Button><Divider plain>or</Divider></>}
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
        <Button type={byKey ? 'default' : 'primary'} htmlType="submit" block size="large" loading={busy}>Sign in with password</Button>
      </Form>
    </AuthLayout>
  );
}
