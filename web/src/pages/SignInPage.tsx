import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { AuthLayout } from './AuthLayout';

/** Why the person was sent back here. The codes come from the server's automatic sign-out (auth/sessions.ts). */
const SIGNED_OUT: Record<string, string> = {
  session_idle: 'For privacy, you were signed out after 30 minutes without activity. Sign in to pick up where you left off.',
  session_expired: 'For privacy, you were signed out 12 hours after signing in. Sign in again to continue.',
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
      await api('/api/auth/sign-in/email', { json: { email: values.email.trim().toLowerCase(), password: values.password } });
      client.clear();
      const next = params.get('next');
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
      <p className="ss-auth-lede">Use the work email your agency set up for you.</p>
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
      <p className="ss-auth-note">New to your agency? Your administrator will email you an invitation.</p>
    </AuthLayout>
  );
}
