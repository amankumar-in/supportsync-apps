import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { AuthLayout } from './AuthLayout';

/** Why the person was sent back here. The codes come from the server's automatic sign-out (auth/sessions.ts). */
const SIGNED_OUT: Record<string, string> = {
  session_idle: 'Your session expired after 30 minutes of inactivity. Sign in again to continue.',
  session_expired: 'Your session reached its 12-hour limit. Sign in again to continue.',
};

export function SignInPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notice = SIGNED_OUT[params.get('reason') ?? ''];

  const submit = async (values: { email: string; password: string }) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ twoFactorRedirect?: boolean }>('/api/auth/sign-in/email', { json: { email: values.email.trim().toLowerCase(), password: values.password } });
      const next = params.get('next');
      // Two-step verification is on: the code is asked for on the next page.
      if (result && typeof result === 'object' && result.twoFactorRedirect) { navigate(`/sign-in/verify${next ? `?next=${encodeURIComponent(next)}` : ''}`, { replace: true }); return; }
      client.clear();
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'That email and password don’t match an account. Check them and try again.' : e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a minute, then try again.' : e instanceof Error ? e.message : 'We couldn’t sign you in. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <h1 className="ss-auth-title">Sign in</h1>
      <p className="ss-auth-lede">Sign in with your organization email address.</p>
      {notice && !error && <Alert type="info" showIcon title={notice} className="ss-gap-bottom" />}
      {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
      <Form layout="vertical" onFinish={submit} requiredMark={false} autoComplete="on" className="ss-auth-form">
        <Form.Item label="Work email" name="email" rules={[{ required: true, message: 'Enter your work email.' }, { type: 'email', message: 'Enter an email address like name@agency.org.' }]}>
          <Input autoComplete="username" inputMode="email" autoFocus size="large" placeholder="name@agency.org" />
        </Form.Item>
        <Form.Item label="Password" name="password" rules={[{ required: true, message: 'Enter your password.' }]} className="ss-auth-password">
          <Input.Password autoComplete="current-password" size="large" />
        </Form.Item>
        <div className="ss-auth-forgot-row">
          <Link to="/forgot-password" className="ss-auth-forgot">Forgot password?</Link>
        </div>
        <Button type="primary" htmlType="submit" block size="large" loading={busy}>Sign in</Button>
      </Form>
      <p className="ss-auth-note">Need an account? Ask your organization’s SupportSync administrator to send you an invitation.</p>
    </AuthLayout>
  );
}
